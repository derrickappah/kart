-- Migration: Mobile Backend Security & Handover Features
-- Date: 2026-11-25
-- Adds:
--   1. public.mobile_auth_codes (server-only PKCE single-use OAuth exchange table)
--   2. public.user_blocks (user blocking table + RLS + messaging/follow enforcement)
--   3. public.delivery_qr_nonces (server-only single-use QR handover nonces)
--   4. Ensures orders.refund_status exists for atomic escrow release compatibility

-- ============================================================================
-- 1. Mobile OAuth PKCE Single-Use Auth Codes (Server-Only)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.mobile_auth_codes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code_hash text NOT NULL UNIQUE,
    code_challenge text,
    code_challenge_method text NOT NULL DEFAULT 'S256' CHECK (code_challenge_method = 'S256'),
    state text,
    access_token text,
    refresh_token text,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    user_email text,
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mobile_auth_codes_expires_at
    ON public.mobile_auth_codes(expires_at);

CREATE INDEX IF NOT EXISTS idx_mobile_auth_codes_user_id
    ON public.mobile_auth_codes(user_id);

-- Strict server-only access: RLS enabled with NO policies for anon/authenticated,
-- and table privileges revoked from non-service roles.
ALTER TABLE public.mobile_auth_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mobile_auth_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.mobile_auth_codes TO service_role;


-- ============================================================================
-- 2. User Blocking Table, RLS Policies & Messaging/Follow Enforcement
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_blocks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    reason text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_blocks_blocker_blocked_unique UNIQUE (blocker_id, blocked_id),
    CONSTRAINT user_blocks_no_self_block CHECK (blocker_id <> blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocker_id
    ON public.user_blocks(blocker_id);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked_id
    ON public.user_blocks(blocked_id);

ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view their own blocks" ON public.user_blocks;
CREATE POLICY "Users can view their own blocks"
    ON public.user_blocks
    FOR SELECT
    TO authenticated
    USING (blocker_id = auth.uid());

DROP POLICY IF EXISTS "Users can create their own blocks" ON public.user_blocks;
CREATE POLICY "Users can create their own blocks"
    ON public.user_blocks
    FOR INSERT
    TO authenticated
    WITH CHECK (blocker_id = auth.uid() AND blocker_id <> blocked_id);

DROP POLICY IF EXISTS "Users can delete their own blocks" ON public.user_blocks;
CREATE POLICY "Users can delete their own blocks"
    ON public.user_blocks
    FOR DELETE
    TO authenticated
    USING (blocker_id = auth.uid());

-- Helper function (SECURITY DEFINER) to check bidirectional block status without
-- exposing who blocked whom through user_blocks RLS.
CREATE OR REPLACE FUNCTION public.is_user_blocked_between(p_user_a uuid, p_user_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.user_blocks
        WHERE (blocker_id = p_user_a AND blocked_id = p_user_b)
           OR (blocker_id = p_user_b AND blocked_id = p_user_a)
    );
$$;

REVOKE ALL ON FUNCTION public.is_user_blocked_between(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_user_blocked_between(uuid, uuid) TO authenticated, service_role;

-- Enforce block checks on conversations INSERT (RLS + BEFORE INSERT trigger)
DROP POLICY IF EXISTS "Users can create conversations" ON public.conversations;
CREATE POLICY "Users can create conversations"
    ON public.conversations
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = ANY(participants)
        AND NOT EXISTS (
            SELECT 1
            FROM unnest(participants) AS other_id
            WHERE other_id <> auth.uid()
              AND public.is_user_blocked_between(auth.uid(), other_id)
        )
    );

CREATE OR REPLACE FUNCTION public.enforce_conversation_block_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM unnest(NEW.participants) AS p1
        CROSS JOIN unnest(NEW.participants) AS p2
        WHERE p1 <> p2
          AND EXISTS (
              SELECT 1
              FROM public.user_blocks ub
              WHERE ub.blocker_id = p1 AND ub.blocked_id = p2
          )
    ) THEN
        RAISE EXCEPTION 'You cannot message this user.'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_conversation_block_check ON public.conversations;
CREATE TRIGGER trg_enforce_conversation_block_check
    BEFORE INSERT ON public.conversations
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_conversation_block_check();

-- Enforce block checks on messages INSERT (RLS + BEFORE INSERT trigger)
DROP POLICY IF EXISTS "Users can send messages" ON public.messages;
CREATE POLICY "Users can send messages"
    ON public.messages
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = sender_id
        AND EXISTS (
            SELECT 1
            FROM public.conversations c
            WHERE c.id = messages.conversation_id
              AND auth.uid() = ANY(c.participants)
              AND NOT EXISTS (
                  SELECT 1
                  FROM unnest(c.participants) AS other_id
                  WHERE other_id <> auth.uid()
                    AND public.is_user_blocked_between(auth.uid(), other_id)
              )
        )
    );

CREATE OR REPLACE FUNCTION public.enforce_message_block_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_participants uuid[];
BEGIN
    SELECT participants
    INTO v_participants
    FROM public.conversations
    WHERE id = NEW.conversation_id;

    IF v_participants IS NOT NULL AND EXISTS (
        SELECT 1
        FROM unnest(v_participants) AS other_id
        WHERE other_id <> NEW.sender_id
          AND public.is_user_blocked_between(NEW.sender_id, other_id)
    ) THEN
        RAISE EXCEPTION 'You cannot message this user.'
            USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_block_check ON public.messages;
CREATE TRIGGER trg_enforce_message_block_check
    BEFORE INSERT ON public.messages
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_message_block_check();

-- Enforce block checks on follows INSERT (RLS)
DROP POLICY IF EXISTS "Users can follow others" ON public.follows;
CREATE POLICY "Users can follow others"
    ON public.follows
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = follower_id
        AND NOT public.is_user_blocked_between(follower_id, following_id)
    );


-- ============================================================================
-- 3. Delivery QR Handover Nonces (Server-Only Single-Use Replay Protection)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.delivery_qr_nonces (
    nonce text PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    seller_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    used_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_delivery_qr_nonces_order_id
    ON public.delivery_qr_nonces(order_id);

CREATE INDEX IF NOT EXISTS idx_delivery_qr_nonces_expires_at
    ON public.delivery_qr_nonces(expires_at);

ALTER TABLE public.delivery_qr_nonces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.delivery_qr_nonces FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.delivery_qr_nonces TO service_role;


-- ============================================================================
-- 4. Ensure orders.refund_status column exists (matches execute_escrow_release)
-- ============================================================================
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS refund_status text DEFAULT 'None';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.table_constraints
        WHERE table_schema = 'public'
          AND table_name = 'orders'
          AND constraint_name = 'orders_refund_status_check'
    ) THEN
        ALTER TABLE public.orders
            ADD CONSTRAINT orders_refund_status_check
            CHECK (refund_status IN (
                'None', 'Requested', 'Refunded', 'Rejected',
                'none', 'requested', 'refunded', 'rejected'
            ));
    END IF;
END $$;
