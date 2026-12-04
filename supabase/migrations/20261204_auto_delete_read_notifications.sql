-- ============================================================================
-- Migration 20261204: Auto-delete read notifications after 24 hours
-- ============================================================================

-- 1. Track when a notification was read
ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS read_at timestamptz;

DO $$
BEGIN
    IF to_regclass('public.notifications_v2') IS NOT NULL THEN
        ALTER TABLE public.notifications_v2
            ADD COLUMN IF NOT EXISTS read_at timestamptz;
    END IF;
END $$;

-- Backfill already-read notifications so they expire 24 hours after this migration
UPDATE public.notifications
SET read_at = timezone('utc', now())
WHERE is_read = true AND read_at IS NULL;

-- Partial index for fast cleanup and read-time filtering
CREATE INDEX IF NOT EXISTS idx_notifications_read_at
    ON public.notifications (read_at)
    WHERE is_read = true AND read_at IS NOT NULL;

-- 2. Automatically stamp read_at whenever is_read becomes true (covers Web, Android, API)
CREATE OR REPLACE FUNCTION public.set_notification_read_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.is_read = true THEN
        IF (TG_OP = 'INSERT' OR OLD.is_read IS DISTINCT FROM true) AND NEW.read_at IS NULL THEN
            NEW.read_at := timezone('utc', now());
        END IF;
    ELSE
        NEW.read_at := NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_set_read_at ON public.notifications;
CREATE TRIGGER trg_notifications_set_read_at
    BEFORE INSERT OR UPDATE OF is_read, read_at ON public.notifications
    FOR EACH ROW
    EXECUTE FUNCTION public.set_notification_read_at();

-- 3. Batched purge function for notifications read more than 24 hours ago
CREATE OR REPLACE FUNCTION public.purge_expired_read_notifications(p_batch_limit integer DEFAULT 5000)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_lim integer := GREATEST(100, LEAST(COALESCE(p_batch_limit, 5000), 50000));
    v_deleted integer := 0;
BEGIN
    WITH expired AS (
        SELECT id
        FROM public.notifications
        WHERE is_read = true
          AND COALESCE(read_at, created_at) <= timezone('utc', now()) - interval '24 hours'
        LIMIT v_lim
    )
    DELETE FROM public.notifications n
    USING expired
    WHERE n.id = expired.id;

    GET DIAGNOSTICS v_deleted = ROW_COUNT;
    RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.purge_expired_read_notifications(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_read_notifications(integer) TO service_role;

-- 4. Schedule hourly pg_cron job when pg_cron is installed
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'kart_purge_read_notifications') THEN
            PERFORM cron.schedule(
                'kart_purge_read_notifications',
                '0 * * * *',
                'SELECT public.purge_expired_read_notifications(5000);'
            );
        END IF;
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_cron scheduling skipped: %', SQLERRM;
END $$;
