-- ============================================================================
-- Migration 2026112601: Indexes, Full-Text Search, Keyset Pagination,
-- Denormalized Counters, Write-Behind Batch RPCs & RLS/Schema Fixes
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Ensure expected columns exist on products & push_subscriptions
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS stock_quantity integer,
    ADD COLUMN IF NOT EXISTS search_vector tsvector,
    ADD COLUMN IF NOT EXISTS campus_normalized text;

-- Reconcile dual push_subscriptions migration conflict cleanly
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    token_type text NOT NULL DEFAULT 'web',
    platform text NOT NULL DEFAULT 'web',
    token text,
    subscription_data jsonb DEFAULT '{}'::jsonb,
    device_info jsonb DEFAULT '{}'::jsonb,
    is_active boolean DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.push_subscriptions
    ADD COLUMN IF NOT EXISTS token_type text DEFAULT 'web',
    ADD COLUMN IF NOT EXISTS platform text DEFAULT 'web',
    ADD COLUMN IF NOT EXISTS token text,
    ADD COLUMN IF NOT EXISTS subscription_data jsonb DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS device_info jsonb DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'push_subscriptions' AND column_name = 'endpoint'
    ) THEN
        UPDATE public.push_subscriptions
        SET token = COALESCE(token, endpoint),
            subscription_data = CASE
                WHEN (subscription_data IS NULL OR subscription_data = '{}'::jsonb) AND endpoint IS NOT NULL
                THEN jsonb_build_object('endpoint', endpoint, 'keys', COALESCE(keys, '{}'::jsonb))
                ELSE subscription_data
            END
        WHERE token IS NULL AND endpoint IS NOT NULL;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_push_subs_user_token_unique
    ON public.push_subscriptions (user_id, token)
    WHERE token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_push_subs_user_active
    ON public.push_subscriptions (user_id, is_active);

-- ----------------------------------------------------------------------------
-- 2. Composite Keyset Pagination & Hot-Path Indexes
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_products_active_keyset
    ON public.products (created_at DESC, id DESC)
    WHERE status = 'Active';

CREATE INDEX IF NOT EXISTS idx_products_campus_cat_keyset
    ON public.products (campus_normalized, category, created_at DESC, id DESC)
    WHERE status = 'Active';

CREATE INDEX IF NOT EXISTS idx_products_price_asc_keyset
    ON public.products (price ASC, id ASC)
    WHERE status = 'Active';

CREATE INDEX IF NOT EXISTS idx_products_price_desc_keyset
    ON public.products (price DESC, id DESC)
    WHERE status = 'Active';

CREATE INDEX IF NOT EXISTS idx_products_seller_created
    ON public.products (seller_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_products_search_vector
    ON public.products USING GIN (search_vector);

CREATE INDEX IF NOT EXISTS idx_orders_buyer_keyset
    ON public.orders (buyer_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_orders_seller_keyset
    ON public.orders (seller_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_orders_created_keyset
    ON public.orders (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_conv_keyset
    ON public.messages (conversation_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_messages_unread_partial
    ON public.messages (conversation_id, sender_id)
    WHERE is_read IS DISTINCT FROM true;

CREATE INDEX IF NOT EXISTS idx_notifications_user_keyset
    ON public.notifications (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_unread_partial
    ON public.notifications (user_id)
    WHERE is_read = false;

CREATE INDEX IF NOT EXISTS idx_wallet_tx_wallet_keyset
    ON public.wallet_transactions (wallet_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_conversations_participants_gin
    ON public.conversations USING GIN (participants);

CREATE INDEX IF NOT EXISTS idx_profiles_email_lower
    ON public.profiles (lower(email));

CREATE INDEX IF NOT EXISTS idx_reviews_product_keyset
    ON public.reviews (product_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_reviews_seller_keyset
    ON public.reviews (seller_id, created_at DESC, id DESC);

-- ----------------------------------------------------------------------------
-- 3. Postgres Full-Text Search Vector Trigger & Keyset Search RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_product_search_vector()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.campus_normalized := NULLIF(lower(btrim(COALESCE(NEW.campus, ''))), '');
    NEW.search_vector :=
        setweight(to_tsvector('english', COALESCE(NEW.title, '')), 'A') ||
        setweight(to_tsvector('english', COALESCE(NEW.category, '')), 'B') ||
        setweight(to_tsvector('english', COALESCE(NEW.campus, '')), 'B') ||
        setweight(to_tsvector('english', COALESCE(NEW.condition, '')), 'C') ||
        setweight(to_tsvector('english', COALESCE(NEW.description, '')), 'D');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_products_search_vector ON public.products;
CREATE TRIGGER trg_products_search_vector
    BEFORE INSERT OR UPDATE OF title, description, category, campus, condition
    ON public.products
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_product_search_vector();

-- Backfill existing products lacking search_vector
UPDATE public.products
SET campus_normalized = NULLIF(lower(btrim(COALESCE(campus, ''))), ''),
    search_vector =
        setweight(to_tsvector('english', COALESCE(title, '')), 'A') ||
        setweight(to_tsvector('english', COALESCE(category, '')), 'B') ||
        setweight(to_tsvector('english', COALESCE(campus, '')), 'B') ||
        setweight(to_tsvector('english', COALESCE(condition, '')), 'C') ||
        setweight(to_tsvector('english', COALESCE(description, '')), 'D')
WHERE search_vector IS NULL;

-- Full-text + exact filter + keyset pagination fallback RPC (zero ILIKE/OFFSET)
CREATE OR REPLACE FUNCTION public.search_products_fts(
    p_query text DEFAULT NULL,
    p_campus text DEFAULT NULL,
    p_categories text[] DEFAULT NULL,
    p_conditions text[] DEFAULT NULL,
    p_min_price numeric DEFAULT NULL,
    p_max_price numeric DEFAULT NULL,
    p_sort text DEFAULT 'newest',
    p_cursor_ts timestamptz DEFAULT NULL,
    p_cursor_id uuid DEFAULT NULL,
    p_cursor_price numeric DEFAULT NULL,
    p_limit integer DEFAULT 12
)
RETURNS TABLE (
    id uuid,
    title text,
    price numeric,
    image_url text,
    images text[],
    condition text,
    campus text,
    category text,
    seller_id uuid,
    is_boosted boolean,
    is_featured boolean,
    status text,
    created_at timestamptz,
    views_count integer,
    likes_count integer,
    rank real
)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
    v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 12), 50));
    v_query text := NULLIF(btrim(COALESCE(p_query, '')), '');
    v_campus text := NULLIF(lower(btrim(COALESCE(p_campus, ''))), '');
    v_tsquery tsquery := NULL;
BEGIN
    IF v_query IS NOT NULL THEN
        v_tsquery := websearch_to_tsquery('english', left(v_query, 160));
    END IF;

    RETURN QUERY
    SELECT
        p.id,
        p.title,
        p.price,
        p.image_url,
        p.images,
        p.condition,
        p.campus,
        p.category,
        p.seller_id,
        p.is_boosted,
        p.is_featured,
        p.status,
        p.created_at,
        COALESCE(p.views_count, 0) AS views_count,
        COALESCE(p.likes_count, 0) AS likes_count,
        CASE WHEN v_tsquery IS NOT NULL THEN ts_rank_cd(p.search_vector, v_tsquery) ELSE 0::real END AS rank
    FROM public.products p
    WHERE p.status = 'Active'
      AND (v_tsquery IS NULL OR p.search_vector @@ v_tsquery)
      AND (v_campus IS NULL OR p.campus_normalized = v_campus OR p.campus_normalized LIKE v_campus || '%')
      AND (p_categories IS NULL OR cardinality(p_categories) = 0 OR p.category = ANY(p_categories))
      AND (p_conditions IS NULL OR cardinality(p_conditions) = 0 OR p.condition = ANY(p_conditions))
      AND (p_min_price IS NULL OR p.price >= p_min_price)
      AND (p_max_price IS NULL OR p.price <= p_max_price)
      AND (
          CASE COALESCE(p_sort, 'newest')
              WHEN 'oldest' THEN
                  p_cursor_ts IS NULL OR (p.created_at, p.id) > (p_cursor_ts, p_cursor_id)
              WHEN 'price-low' THEN
                  p_cursor_price IS NULL OR (p.price, p.id) > (p_cursor_price, p_cursor_id)
              WHEN 'price-high' THEN
                  p_cursor_price IS NULL OR (p.price, p.id) < (p_cursor_price, p_cursor_id)
              ELSE
                  p_cursor_ts IS NULL OR (p.created_at, p.id) < (p_cursor_ts, p_cursor_id)
          END
      )
    ORDER BY
        CASE WHEN COALESCE(p_sort, 'newest') = 'newest' AND v_tsquery IS NOT NULL THEN ts_rank_cd(p.search_vector, v_tsquery) END DESC NULLS LAST,
        CASE WHEN COALESCE(p_sort, 'newest') = 'oldest' THEN p.created_at END ASC NULLS LAST,
        CASE WHEN COALESCE(p_sort, 'newest') = 'oldest' THEN p.id END ASC NULLS LAST,
        CASE WHEN COALESCE(p_sort, 'newest') = 'price-low' THEN p.price END ASC NULLS LAST,
        CASE WHEN COALESCE(p_sort, 'newest') = 'price-low' THEN p.id END ASC NULLS LAST,
        CASE WHEN COALESCE(p_sort, 'newest') = 'price-high' THEN p.price END DESC NULLS LAST,
        CASE WHEN COALESCE(p_sort, 'newest') = 'price-high' THEN p.id END DESC NULLS LAST,
        p.created_at DESC,
        p.id DESC
    LIMIT v_limit + 1;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Denormalized Profile Follow Counts
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS followers_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS following_count integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.sync_profile_follow_counts()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE public.profiles
        SET followers_count = COALESCE(followers_count, 0) + 1
        WHERE id = NEW.following_id;

        UPDATE public.profiles
        SET following_count = COALESCE(following_count, 0) + 1
        WHERE id = NEW.follower_id;
        RETURN NEW;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE public.profiles
        SET followers_count = GREATEST(0, COALESCE(followers_count, 0) - 1)
        WHERE id = OLD.following_id;

        UPDATE public.profiles
        SET following_count = GREATEST(0, COALESCE(following_count, 0) - 1)
        WHERE id = OLD.follower_id;
        RETURN OLD;
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_profile_follow_counts ON public.follows;
CREATE TRIGGER trg_sync_profile_follow_counts
    AFTER INSERT OR DELETE ON public.follows
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_profile_follow_counts();

CREATE OR REPLACE FUNCTION public.reconcile_profile_follow_counts()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.profiles p
    SET followers_count = COALESCE(f_in.cnt, 0),
        following_count = COALESCE(f_out.cnt, 0)
    FROM (SELECT id FROM public.profiles) base
    LEFT JOIN (
        SELECT following_id AS uid, count(*)::integer AS cnt
        FROM public.follows
        GROUP BY following_id
    ) f_in ON f_in.uid = base.id
    LEFT JOIN (
        SELECT follower_id AS uid, count(*)::integer AS cnt
        FROM public.follows
        GROUP BY follower_id
    ) f_out ON f_out.uid = base.id
    WHERE p.id = base.id
      AND (p.followers_count IS DISTINCT FROM COALESCE(f_in.cnt, 0)
           OR p.following_count IS DISTINCT FROM COALESCE(f_out.cnt, 0));
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_profile_follow_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_profile_follow_counts() TO service_role;

SELECT public.reconcile_profile_follow_counts();

-- ----------------------------------------------------------------------------
-- 5. Denormalized Conversation Last Message & O(1) Unread Read State
-- ----------------------------------------------------------------------------
ALTER TABLE public.conversations
    ADD COLUMN IF NOT EXISTS last_message_id uuid,
    ADD COLUMN IF NOT EXISTS last_message_preview text,
    ADD COLUMN IF NOT EXISTS last_message_sender_id uuid,
    ADD COLUMN IF NOT EXISTS last_message_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_conversations_last_message_at
    ON public.conversations (COALESCE(last_message_at, updated_at, created_at) DESC, id DESC);

CREATE TABLE IF NOT EXISTS public.conversation_read_state (
    conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    unread_count integer NOT NULL DEFAULT 0,
    last_read_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (conversation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_conv_read_state_user_unread
    ON public.conversation_read_state (user_id)
    WHERE unread_count > 0;

ALTER TABLE public.conversation_read_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own conversation read state" ON public.conversation_read_state;
CREATE POLICY "Users can view their own conversation read state"
    ON public.conversation_read_state
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.sync_conversation_on_message_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_participants uuid[];
    v_recipient uuid;
    v_preview text;
BEGIN
    v_preview := left(COALESCE(NEW.content, ''), 180);

    UPDATE public.conversations
    SET last_message_id = NEW.id,
        last_message_preview = v_preview,
        last_message_sender_id = NEW.sender_id,
        last_message_at = NEW.created_at,
        updated_at = GREATEST(COALESCE(updated_at, NEW.created_at), NEW.created_at)
    WHERE id = NEW.conversation_id
    RETURNING participants INTO v_participants;

    IF v_participants IS NOT NULL THEN
        FOREACH v_recipient IN ARRAY v_participants LOOP
            IF v_recipient IS NOT NULL AND v_recipient <> NEW.sender_id THEN
                INSERT INTO public.conversation_read_state (conversation_id, user_id, unread_count, updated_at)
                VALUES (NEW.conversation_id, v_recipient, 1, now())
                ON CONFLICT (conversation_id, user_id) DO UPDATE
                SET unread_count = public.conversation_read_state.unread_count + 1,
                    updated_at = now();
            END IF;
        END LOOP;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_messages_conversation_state ON public.messages;
CREATE TRIGGER trg_messages_conversation_state
    AFTER INSERT ON public.messages
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_conversation_on_message_insert();

CREATE OR REPLACE FUNCTION public.mark_conversation_read(
    p_conversation_id uuid,
    p_user_id uuid
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_updated integer := 0;
BEGIN
    UPDATE public.messages
    SET is_read = true
    WHERE conversation_id = p_conversation_id
      AND sender_id <> p_user_id
      AND is_read IS DISTINCT FROM true;

    GET DIAGNOSTICS v_updated = ROW_COUNT;

    INSERT INTO public.conversation_read_state (conversation_id, user_id, unread_count, last_read_at, updated_at)
    VALUES (p_conversation_id, p_user_id, 0, now(), now())
    ON CONFLICT (conversation_id, user_id) DO UPDATE
    SET unread_count = 0,
        last_read_at = now(),
        updated_at = now();

    RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_conversation_read(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid, uuid) TO service_role;

-- Backfill unread state for active unread rows safely
INSERT INTO public.conversation_read_state (conversation_id, user_id, unread_count, updated_at)
SELECT
    m.conversation_id,
    p_uid,
    COUNT(*)::integer,
    now()
FROM public.messages m
JOIN public.conversations c ON c.id = m.conversation_id
CROSS JOIN LATERAL unnest(c.participants) AS p_uid
WHERE m.is_read IS DISTINCT FROM true
  AND p_uid <> m.sender_id
GROUP BY m.conversation_id, p_uid
ON CONFLICT (conversation_id, user_id) DO UPDATE
SET unread_count = EXCLUDED.unread_count,
    updated_at = now();

-- ----------------------------------------------------------------------------
-- 6. Write-Behind Batched Counter Flush RPCs (Zero Hot-Row Locks)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ad_daily_stats (
    advertisement_id uuid NOT NULL REFERENCES public.advertisements(id) ON DELETE CASCADE,
    stat_date date NOT NULL,
    views integer NOT NULL DEFAULT 0,
    clicks integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (advertisement_id, stat_date)
);

ALTER TABLE public.ad_daily_stats ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Sellers can read own ad daily stats" ON public.ad_daily_stats;
CREATE POLICY "Sellers can read own ad daily stats"
    ON public.ad_daily_stats
    FOR SELECT
    TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.advertisements a
            WHERE a.id = ad_daily_stats.advertisement_id
              AND a.seller_id = auth.uid()
        )
    );

CREATE OR REPLACE FUNCTION public.flush_product_counters(
    p_product_ids uuid[],
    p_view_deltas integer[],
    p_share_deltas integer[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_updated integer := 0;
BEGIN
    UPDATE public.products p
    SET views_count = COALESCE(p.views_count, 0) + GREATEST(0, COALESCE(u.vd, 0)),
        shares_count = COALESCE(p.shares_count, 0) + GREATEST(0, COALESCE(u.sd, 0))
    FROM unnest(p_product_ids, p_view_deltas, p_share_deltas) AS u(id, vd, sd)
    WHERE p.id = u.id
      AND (COALESCE(u.vd, 0) > 0 OR COALESCE(u.sd, 0) > 0);

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.flush_ad_counters(
    p_ad_ids uuid[],
    p_view_deltas integer[],
    p_click_deltas integer[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_updated integer := 0;
BEGIN
    UPDATE public.advertisements a
    SET views = COALESCE(a.views, 0) + GREATEST(0, COALESCE(u.vd, 0)),
        clicks = COALESCE(a.clicks, 0) + GREATEST(0, COALESCE(u.cd, 0)),
        updated_at = now()
    FROM unnest(p_ad_ids, p_view_deltas, p_click_deltas) AS u(id, vd, cd)
    WHERE a.id = u.id
      AND (COALESCE(u.vd, 0) > 0 OR COALESCE(u.cd, 0) > 0);

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.flush_ad_daily_stats(
    p_ad_ids uuid[],
    p_dates date[],
    p_view_deltas integer[],
    p_click_deltas integer[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_updated integer := 0;
BEGIN
    INSERT INTO public.ad_daily_stats (advertisement_id, stat_date, views, clicks, updated_at)
    SELECT
        u.id,
        u.dt,
        GREATEST(0, COALESCE(u.vd, 0)),
        GREATEST(0, COALESCE(u.cd, 0)),
        now()
    FROM unnest(p_ad_ids, p_dates, p_view_deltas, p_click_deltas) AS u(id, dt, vd, cd)
    JOIN public.advertisements a ON a.id = u.id
    WHERE COALESCE(u.vd, 0) > 0 OR COALESCE(u.cd, 0) > 0
    ON CONFLICT (advertisement_id, stat_date) DO UPDATE
    SET views = public.ad_daily_stats.views + EXCLUDED.views,
        clicks = public.ad_daily_stats.clicks + EXCLUDED.clicks,
        updated_at = now();

    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.flush_product_counters(uuid[], integer[], integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flush_product_counters(uuid[], integer[], integer[]) TO service_role;

REVOKE ALL ON FUNCTION public.flush_ad_counters(uuid[], integer[], integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flush_ad_counters(uuid[], integer[], integer[]) TO service_role;

REVOKE ALL ON FUNCTION public.flush_ad_daily_stats(uuid[], date[], integer[], integer[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flush_ad_daily_stats(uuid[], date[], integer[], integer[]) TO service_role;

-- ----------------------------------------------------------------------------
-- 7. Fast SQL Admin Dashboard KPI Aggregation RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_dashboard_kpis()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_result jsonb;
BEGIN
    SELECT jsonb_build_object(
        'users', (
            SELECT jsonb_build_object(
                'total', COUNT(*),
                'active', COUNT(*) FILTER (WHERE COALESCE(banned, false) = false),
                'banned', COUNT(*) FILTER (WHERE COALESCE(banned, false) = true),
                'admins', COUNT(*) FILTER (WHERE COALESCE(is_admin, false) = true),
                'verified', COUNT(*) FILTER (WHERE COALESCE(is_verified, false) = true)
            )
            FROM public.profiles
        ),
        'products', (
            SELECT jsonb_build_object(
                'total', COUNT(*),
                'active', COUNT(*) FILTER (WHERE status = 'Active'),
                'pending', COUNT(*) FILTER (WHERE status = 'Pending'),
                'banned', COUNT(*) FILTER (WHERE status = 'Banned'),
                'sold', COUNT(*) FILTER (WHERE status = 'Sold')
            )
            FROM public.products
        ),
        'orders', (
            SELECT jsonb_build_object(
                'total', COUNT(*),
                'heldCount', COUNT(*) FILTER (WHERE escrow_status = 'Held'),
                'releasedCount', COUNT(*) FILTER (WHERE escrow_status = 'Released'),
                'refundedCount', COUNT(*) FILTER (WHERE escrow_status = 'Refunded'),
                'pendingRefunds', COUNT(*) FILTER (WHERE refund_status = 'Requested'),
                'totalRevenue', COALESCE(SUM(total_amount) FILTER (WHERE status IN ('Paid', 'Delivered', 'Completed')), 0),
                'totalVolume', COALESCE(SUM(total_amount), 0),
                'escrowAmount', COALESCE(SUM(total_amount) FILTER (WHERE status = 'Paid' AND escrow_status = 'Held'), 0)
            )
            FROM public.orders
        ),
        'subscriptions', (
            SELECT jsonb_build_object(
                'active', COUNT(*) FILTER (WHERE status = 'Active'),
                'total', COUNT(*)
            )
            FROM public.subscriptions
        ),
        'verifications', (
            SELECT jsonb_build_object(
                'total', COUNT(*),
                'pending', COUNT(*) FILTER (WHERE status = 'Pending'),
                'approved', COUNT(*) FILTER (WHERE status = 'Approved'),
                'rejected', COUNT(*) FILTER (WHERE status = 'Rejected')
            )
            FROM public.verification_requests
        ),
        'reports', (
            SELECT jsonb_build_object(
                'total', COUNT(*),
                'pending', COUNT(*) FILTER (WHERE status = 'Pending'),
                'resolved', COUNT(*) FILTER (WHERE status = 'Resolved'),
                'dismissed', COUNT(*) FILTER (WHERE status = 'Dismissed')
            )
            FROM public.reports
        ),
        'withdrawals', (
            SELECT jsonb_build_object(
                'total', COUNT(*),
                'pending', COUNT(*) FILTER (WHERE status = 'Pending'),
                'processing', COUNT(*) FILTER (WHERE status = 'Processing'),
                'approved', COUNT(*) FILTER (WHERE status = 'Approved'),
                'rejected', COUNT(*) FILTER (WHERE status = 'Rejected'),
                'totalAmount', COALESCE(SUM(amount), 0),
                'pendingAmount', COALESCE(SUM(amount) FILTER (WHERE status = 'Pending'), 0)
            )
            FROM public.withdrawal_requests
        )
    ) INTO v_result;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_dashboard_kpis() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_kpis() TO service_role;

-- ----------------------------------------------------------------------------
-- 8. Fix Broken 20260829_fix_otp_rls.sql + Storage RLS Hardening
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "System can manage email verifications" ON public.email_verifications;
DROP POLICY IF EXISTS "System can manage phone verifications" ON public.phone_verifications;
ALTER TABLE public.email_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.phone_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated users can update product images" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete product images" ON storage.objects;

CREATE POLICY "Owners can update their product images"
    ON storage.objects FOR UPDATE
    TO authenticated
    USING (
        bucket_id = 'products'
        AND (
            (storage.foldername(name))[1] = auth.uid()::text
            OR name LIKE (auth.uid()::text || '-%')
        )
    );

CREATE POLICY "Owners can delete their product images"
    ON storage.objects FOR DELETE
    TO authenticated
    USING (
        bucket_id = 'products'
        AND (
            (storage.foldername(name))[1] = auth.uid()::text
            OR name LIKE (auth.uid()::text || '-%')
        )
    );
