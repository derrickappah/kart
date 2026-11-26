-- ============================================================================
-- Migration 2026112604: Time-Range Partitioning (*_v2), Ephemeral Record Archival
-- & Scheduled pg_cron Automation
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Range-Partitioned High-Growth Tables (*_v2)
-- Zero-Downtime Cutover Runbook (when backfilling historical rows):
--   BEGIN;
--     INSERT INTO public.messages_v2 SELECT * FROM public.messages ON CONFLICT DO NOTHING;
--     ALTER TABLE public.messages RENAME TO messages_legacy;
--     ALTER TABLE public.messages_v2 RENAME TO messages;
--     -- Reattach Realtime / triggers / FK references during brief maintenance lock
--   COMMIT;
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.messages_v2 (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
    conversation_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    content text NOT NULL,
    is_read boolean DEFAULT false,
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX IF NOT EXISTS idx_messages_v2_conv_keyset
    ON public.messages_v2 (conversation_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS public.ad_campaigns_v2 (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    advertisement_id uuid NOT NULL,
    event_type text NOT NULL CHECK (event_type IN ('view', 'click')),
    user_id uuid,
    created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX IF NOT EXISTS idx_ad_campaigns_v2_ad_created
    ON public.ad_campaigns_v2 (advertisement_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.notifications_v2 (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    message text NOT NULL,
    related_order_id uuid,
    is_read boolean DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX IF NOT EXISTS idx_notifications_v2_user_keyset
    ON public.notifications_v2 (user_id, created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS public.wallet_transactions_v2 (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    wallet_id uuid NOT NULL,
    order_id uuid,
    transaction_type text NOT NULL,
    amount numeric(18, 2) NOT NULL,
    balance_before numeric(18, 2),
    balance_after numeric(18, 2),
    status text NOT NULL DEFAULT 'Completed',
    reference text,
    description text,
    admin_notes text,
    created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
    PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_v2_wallet_keyset
    ON public.wallet_transactions_v2 (wallet_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_v2_reference
    ON public.wallet_transactions_v2 (reference);

-- ----------------------------------------------------------------------------
-- 2. Partition Provisioner (Monthly for messages/ads/notifications, Quarterly for ledger)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_time_partitions(p_months_ahead integer DEFAULT 3)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_created integer := 0;
    v_month_start date;
    v_month_end date;
    v_q_start date;
    v_q_end date;
    v_suffix text;
    v_q_suffix text;
    i integer;
BEGIN
    -- Monthly partitions: previous month through +p_months_ahead
    FOR i IN -1..GREATEST(1, p_months_ahead) LOOP
        v_month_start := date_trunc('month', now())::date + make_interval(months => i);
        v_month_end := v_month_start + interval '1 month';
        v_suffix := to_char(v_month_start, 'YYYY_MM');

        IF to_regclass('public.messages_v2_' || v_suffix) IS NULL THEN
            EXECUTE format(
                'CREATE TABLE IF NOT EXISTS public.messages_v2_%s PARTITION OF public.messages_v2 FOR VALUES FROM (%L) TO (%L)',
                v_suffix, v_month_start::timestamptz, v_month_end::timestamptz
            );
            v_created := v_created + 1;
        END IF;

        IF to_regclass('public.ad_campaigns_v2_' || v_suffix) IS NULL THEN
            EXECUTE format(
                'CREATE TABLE IF NOT EXISTS public.ad_campaigns_v2_%s PARTITION OF public.ad_campaigns_v2 FOR VALUES FROM (%L) TO (%L)',
                v_suffix, v_month_start::timestamptz, v_month_end::timestamptz
            );
            v_created := v_created + 1;
        END IF;

        IF to_regclass('public.notifications_v2_' || v_suffix) IS NULL THEN
            EXECUTE format(
                'CREATE TABLE IF NOT EXISTS public.notifications_v2_%s PARTITION OF public.notifications_v2 FOR VALUES FROM (%L) TO (%L)',
                v_suffix, v_month_start::timestamptz, v_month_end::timestamptz
            );
            v_created := v_created + 1;
        END IF;
    END LOOP;

    -- Quarterly partitions for wallet_transactions_v2: current quarter + 2 ahead
    FOR i IN 0..2 LOOP
        v_q_start := date_trunc('quarter', now())::date + make_interval(months => i * 3);
        v_q_end := v_q_start + interval '3 months';
        v_q_suffix := to_char(v_q_start, 'YYYY_"q"Q');

        IF to_regclass('public.wallet_transactions_v2_' || v_q_suffix) IS NULL THEN
            EXECUTE format(
                'CREATE TABLE IF NOT EXISTS public.wallet_transactions_v2_%s PARTITION OF public.wallet_transactions_v2 FOR VALUES FROM (%L) TO (%L)',
                v_q_suffix, v_q_start::timestamptz, v_q_end::timestamptz
            );
            v_created := v_created + 1;
        END IF;
    END LOOP;

    RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_time_partitions(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_time_partitions(integer) TO service_role;

SELECT public.ensure_time_partitions(3);

-- ----------------------------------------------------------------------------
-- 3. Bounded Ephemeral Data & Read-Notification Purge Job
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_expired_ephemeral_records(p_batch_limit integer DEFAULT 10000)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_lim integer := GREATEST(100, LEAST(COALESCE(p_batch_limit, 10000), 50000));
    v_qr integer := 0;
    v_mobile integer := 0;
    v_email_otp integer := 0;
    v_phone_otp integer := 0;
    v_notifs integer := 0;
    v_outbox integer := 0;
    v_idem integer := 0;
    v_webhooks integer := 0;
BEGIN
    WITH del AS (
        SELECT nonce FROM public.delivery_qr_nonces
        WHERE expires_at < now() - interval '1 day'
        LIMIT v_lim
    )
    DELETE FROM public.delivery_qr_nonces t USING del WHERE t.nonce = del.nonce;
    GET DIAGNOSTICS v_qr = ROW_COUNT;

    WITH del AS (
        SELECT id FROM public.mobile_auth_codes
        WHERE expires_at < now() - interval '1 hour'
        LIMIT v_lim
    )
    DELETE FROM public.mobile_auth_codes t USING del WHERE t.id = del.id;
    GET DIAGNOSTICS v_mobile = ROW_COUNT;

    WITH del AS (
        SELECT id FROM public.email_verifications
        WHERE expires_at < now() - interval '1 day'
        LIMIT v_lim
    )
    DELETE FROM public.email_verifications t USING del WHERE t.id = del.id;
    GET DIAGNOSTICS v_email_otp = ROW_COUNT;

    WITH del AS (
        SELECT id FROM public.phone_verifications
        WHERE expires_at < now() - interval '1 day'
        LIMIT v_lim
    )
    DELETE FROM public.phone_verifications t USING del WHERE t.id = del.id;
    GET DIAGNOSTICS v_phone_otp = ROW_COUNT;

    WITH del AS (
        SELECT id FROM public.notifications
        WHERE is_read = true AND created_at < now() - interval '90 days'
        LIMIT v_lim
    )
    DELETE FROM public.notifications t USING del WHERE t.id = del.id;
    GET DIAGNOSTICS v_notifs = ROW_COUNT;

    WITH del AS (
        SELECT id FROM public.outbox_events
        WHERE status = 'completed' AND processed_at < now() - interval '7 days'
        LIMIT v_lim
    )
    DELETE FROM public.outbox_events t USING del WHERE t.id = del.id;
    GET DIAGNOSTICS v_outbox = ROW_COUNT;

    WITH del AS (
        SELECT key_hash FROM public.idempotency_keys
        WHERE expires_at < now()
        LIMIT v_lim
    )
    DELETE FROM public.idempotency_keys t USING del WHERE t.key_hash = del.key_hash;
    GET DIAGNOSTICS v_idem = ROW_COUNT;

    WITH del AS (
        SELECT event_key FROM public.paystack_webhook_events
        WHERE status = 'processed' AND created_at < now() - interval '90 days'
        LIMIT v_lim
    )
    DELETE FROM public.paystack_webhook_events t USING del WHERE t.event_key = del.event_key;
    GET DIAGNOSTICS v_webhooks = ROW_COUNT;

    RETURN jsonb_build_object(
        'delivery_qr_nonces', v_qr,
        'mobile_auth_codes', v_mobile,
        'email_verifications', v_email_otp,
        'phone_verifications', v_phone_otp,
        'notifications', v_notifs,
        'outbox_events', v_outbox,
        'idempotency_keys', v_idem,
        'paystack_webhook_events', v_webhooks
    );
END;
$$;

REVOKE ALL ON FUNCTION public.purge_expired_ephemeral_records(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_ephemeral_records(integer) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Guarded pg_cron Jobs (Runs automatically when pg_cron is installed)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'kart_expire_promotions') THEN
            PERFORM cron.schedule('kart_expire_promotions', '*/5 * * * *', 'SELECT public.expire_completed_promotions();');
        END IF;

        IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'kart_purge_ephemeral') THEN
            PERFORM cron.schedule('kart_purge_ephemeral', '0 3 * * *', 'SELECT public.purge_expired_ephemeral_records(10000);');
        END IF;

        IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'kart_ensure_partitions') THEN
            PERFORM cron.schedule('kart_ensure_partitions', '0 1 1 * *', 'SELECT public.ensure_time_partitions(3);');
        END IF;

        IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'kart_reconcile_follows') THEN
            PERFORM cron.schedule('kart_reconcile_follows', '0 4 * * *', 'SELECT public.reconcile_profile_follow_counts();');
        END IF;
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron scheduling skipped: %', SQLERRM;
END $$;
