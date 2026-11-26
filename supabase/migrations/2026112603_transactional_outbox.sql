-- ============================================================================
-- Migration 2026112603: Transactional Outbox (Replaces pg_net Trigger Bottleneck)
-- ============================================================================

-- 1. Remove synchronous pg_net HTTP webhook bottleneck on notifications
DROP TRIGGER IF EXISTS on_notification_created ON public.notifications;
DROP FUNCTION IF EXISTS public.notify_push_service_on_insert();

-- 2. Transactional Outbox Table (Server-Only)
CREATE TABLE IF NOT EXISTS public.outbox_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    aggregate_type text NOT NULL,
    aggregate_id text NOT NULL,
    event_type text NOT NULL,
    dedupe_key text UNIQUE,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'dead_letter')),
    attempts integer NOT NULL DEFAULT 0,
    max_attempts integer NOT NULL DEFAULT 6,
    available_at timestamptz NOT NULL DEFAULT now(),
    locked_at timestamptz,
    locked_by text,
    last_error text,
    processed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_outbox_claim
    ON public.outbox_events (available_at ASC, id ASC)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_outbox_processing_stale
    ON public.outbox_events (locked_at ASC)
    WHERE status = 'processing';

CREATE INDEX IF NOT EXISTS idx_outbox_dead_letter
    ON public.outbox_events (created_at DESC)
    WHERE status = 'dead_letter';

ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.outbox_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.outbox_events TO service_role;

-- 3. Outbox Claim / Complete / Fail RPCs (FOR UPDATE SKIP LOCKED)
CREATE OR REPLACE FUNCTION public.claim_outbox_batch(
    p_worker_id text,
    p_batch_size integer DEFAULT 100,
    p_event_types text[] DEFAULT NULL
)
RETURNS SETOF public.outbox_events
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_limit integer := GREATEST(1, LEAST(COALESCE(p_batch_size, 100), 500));
BEGIN
    -- Reclaim stale processing locks older than 5 minutes
    UPDATE public.outbox_events
    SET status = 'pending',
        locked_at = NULL,
        locked_by = NULL
    WHERE status = 'processing'
      AND locked_at < now() - interval '5 minutes';

    RETURN QUERY
    WITH picked AS (
        SELECT o.id
        FROM public.outbox_events o
        WHERE o.status = 'pending'
          AND o.available_at <= now()
          AND (p_event_types IS NULL OR cardinality(p_event_types) = 0 OR o.event_type = ANY(p_event_types))
        ORDER BY o.available_at ASC, o.id ASC
        LIMIT v_limit
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.outbox_events o
    SET status = 'processing',
        locked_at = now(),
        locked_by = p_worker_id,
        attempts = o.attempts + 1
    FROM picked
    WHERE o.id = picked.id
    RETURNING o.*;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_outbox_event(p_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    UPDATE public.outbox_events
    SET status = 'completed',
        processed_at = now(),
        locked_at = NULL,
        locked_by = NULL,
        last_error = NULL
    WHERE id = p_id;
$$;

CREATE OR REPLACE FUNCTION public.fail_outbox_event(
    p_id uuid,
    p_error text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row RECORD;
    v_backoff_sec integer;
BEGIN
    SELECT attempts, max_attempts INTO v_row
    FROM public.outbox_events
    WHERE id = p_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    IF v_row.attempts >= v_row.max_attempts THEN
        UPDATE public.outbox_events
        SET status = 'dead_letter',
            last_error = left(COALESCE(p_error, 'Unknown worker error'), 1000),
            locked_at = NULL,
            locked_by = NULL
        WHERE id = p_id;
    ELSE
        v_backoff_sec := LEAST(3600, (power(2, LEAST(v_row.attempts, 8))::integer) * 15);
        UPDATE public.outbox_events
        SET status = 'pending',
            available_at = now() + make_interval(secs => v_backoff_sec),
            last_error = left(COALESCE(p_error, 'Unknown worker error'), 1000),
            locked_at = NULL,
            locked_by = NULL
        WHERE id = p_id;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_outbox_batch(text, integer, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_outbox_batch(text, integer, text[]) TO service_role;

REVOKE ALL ON FUNCTION public.complete_outbox_event(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_outbox_event(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.fail_outbox_event(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_outbox_event(uuid, text) TO service_role;

-- 4. Notification Insert -> Outbox Trigger
CREATE OR REPLACE FUNCTION public.enqueue_notification_outbox()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    INSERT INTO public.outbox_events (
        aggregate_type,
        aggregate_id,
        event_type,
        dedupe_key,
        payload,
        max_attempts
    ) VALUES (
        'notification',
        NEW.id::text,
        'push.dispatch',
        'push:notif:' || NEW.id::text,
        jsonb_build_object(
            'notification_id', NEW.id,
            'user_id', NEW.user_id,
            'type', NEW.type,
            'title', NEW.title,
            'message', NEW.message,
            'related_order_id', NEW.related_order_id,
            'created_at', NEW.created_at
        ),
        6
    )
    ON CONFLICT (dedupe_key) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_outbox ON public.notifications;
CREATE TRIGGER trg_notifications_outbox
    AFTER INSERT ON public.notifications
    FOR EACH ROW
    EXECUTE FUNCTION public.enqueue_notification_outbox();

-- 5. Product Changes -> Search Index & Feed Cache Outbox Trigger
-- Fires ONLY on catalog/visibility columns (never on batched views_count/shares_count/likes_count updates!)
CREATE OR REPLACE FUNCTION public.enqueue_product_outbox()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_epoch text := to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS');
BEGIN
    IF TG_OP = 'DELETE' THEN
        INSERT INTO public.outbox_events (
            aggregate_type, aggregate_id, event_type, dedupe_key, payload, max_attempts
        ) VALUES (
            'product', OLD.id::text, 'search.product.delete',
            'search:delete:' || OLD.id::text || ':' || v_epoch,
            jsonb_build_object('product_id', OLD.id, 'campus', OLD.campus, 'category', OLD.category),
            8
        )
        ON CONFLICT (dedupe_key) DO NOTHING;

        INSERT INTO public.outbox_events (
            aggregate_type, aggregate_id, event_type, dedupe_key, payload, max_attempts
        ) VALUES (
            'product', OLD.id::text, 'feed.invalidate',
            'feed:inv:' || OLD.id::text || ':' || v_epoch,
            jsonb_build_object('product_id', OLD.id, 'campus', OLD.campus, 'category', OLD.category),
            5
        )
        ON CONFLICT (dedupe_key) DO NOTHING;

        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.title IS NOT DISTINCT FROM OLD.title
           AND NEW.description IS NOT DISTINCT FROM OLD.description
           AND NEW.price IS NOT DISTINCT FROM OLD.price
           AND NEW.category IS NOT DISTINCT FROM OLD.category
           AND NEW.condition IS NOT DISTINCT FROM OLD.condition
           AND NEW.campus IS NOT DISTINCT FROM OLD.campus
           AND NEW.status IS NOT DISTINCT FROM OLD.status
           AND NEW.image_url IS NOT DISTINCT FROM OLD.image_url
           AND NEW.images IS NOT DISTINCT FROM OLD.images
           AND NEW.is_boosted IS NOT DISTINCT FROM OLD.is_boosted
           AND NEW.is_featured IS NOT DISTINCT FROM OLD.is_featured THEN
            RETURN NEW;
        END IF;
    END IF;

    INSERT INTO public.outbox_events (
        aggregate_type, aggregate_id, event_type, dedupe_key, payload, max_attempts
    ) VALUES (
        'product', NEW.id::text, 'search.product.upsert',
        'search:upsert:' || NEW.id::text || ':' || v_epoch,
        jsonb_build_object(
            'product_id', NEW.id,
            'status', NEW.status,
            'campus', NEW.campus,
            'category', NEW.category
        ),
        8
    )
    ON CONFLICT (dedupe_key) DO NOTHING;

    INSERT INTO public.outbox_events (
        aggregate_type, aggregate_id, event_type, dedupe_key, payload, max_attempts
    ) VALUES (
        'product', NEW.id::text, 'feed.invalidate',
        'feed:inv:' || NEW.id::text || ':' || v_epoch,
        jsonb_build_object('product_id', NEW.id, 'campus', NEW.campus, 'category', NEW.category),
        5
    )
    ON CONFLICT (dedupe_key) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_search_outbox ON public.products;
CREATE TRIGGER trg_products_search_outbox
    AFTER INSERT OR UPDATE OR DELETE ON public.products
    FOR EACH ROW
    EXECUTE FUNCTION public.enqueue_product_outbox();
