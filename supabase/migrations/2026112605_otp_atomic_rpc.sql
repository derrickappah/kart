-- ============================================================================
-- Migration 2026112605: Atomic Row-Locked OTP Verification RPC
-- Eliminates check-then-increment brute-force races and enforces expiry first
-- ============================================================================

CREATE OR REPLACE FUNCTION public.verify_user_otp(
    p_kind text,
    p_user_id uuid,
    p_otp text,
    p_expected_email text DEFAULT NULL,
    p_max_attempts integer DEFAULT 5
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_record RECORD;
    v_attempts integer;
    v_remaining integer;
    v_clean_otp text := btrim(COALESCE(p_otp, ''));
BEGIN
    IF p_kind NOT IN ('email', 'phone') THEN
        RAISE EXCEPTION 'Invalid OTP kind';
    END IF;

    IF v_clean_otp = '' THEN
        RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'OTP is required');
    END IF;

    IF p_kind = 'email' THEN
        SELECT * INTO v_record
        FROM public.email_verifications
        WHERE user_id = p_user_id
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE;

        IF NOT FOUND THEN
            RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'No verification code requested or session expired.');
        END IF;

        IF p_expected_email IS NOT NULL AND lower(COALESCE(v_record.email, '')) <> lower(p_expected_email) THEN
            DELETE FROM public.email_verifications WHERE id = v_record.id;
            RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Verification code does not match your current email.');
        END IF;

        IF v_record.expires_at < now() THEN
            DELETE FROM public.email_verifications WHERE id = v_record.id;
            RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Verification code has expired');
        END IF;

        IF COALESCE(v_record.attempts, 0) >= p_max_attempts THEN
            DELETE FROM public.email_verifications WHERE id = v_record.id;
            RETURN jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many incorrect attempts. Please request a new verification code.');
        END IF;

        IF v_record.otp <> v_clean_otp THEN
            v_attempts := COALESCE(v_record.attempts, 0) + 1;
            v_remaining := GREATEST(0, p_max_attempts - v_attempts);

            IF v_attempts >= p_max_attempts THEN
                DELETE FROM public.email_verifications WHERE id = v_record.id;
                RETURN jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many incorrect attempts. Please request a new verification code.');
            END IF;

            UPDATE public.email_verifications
            SET attempts = v_attempts
            WHERE id = v_record.id;

            RETURN jsonb_build_object(
                'ok', false,
                'status', 400,
                'error', format('Invalid verification code. %s attempts remaining.', v_remaining)
            );
        END IF;

        UPDATE public.profiles
        SET email_verified = true,
            updated_at = now()
        WHERE id = p_user_id;

        DELETE FROM public.email_verifications WHERE user_id = p_user_id;

        RETURN jsonb_build_object('ok', true, 'status', 200, 'email', v_record.email);
    ELSE
        SELECT * INTO v_record
        FROM public.phone_verifications
        WHERE user_id = p_user_id
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE;

        IF NOT FOUND THEN
            RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'No verification code requested or session expired.');
        END IF;

        IF v_record.expires_at < now() THEN
            DELETE FROM public.phone_verifications WHERE id = v_record.id;
            RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Verification code has expired');
        END IF;

        IF COALESCE(v_record.attempts, 0) >= p_max_attempts THEN
            DELETE FROM public.phone_verifications WHERE id = v_record.id;
            RETURN jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many incorrect attempts. Please request a new verification code.');
        END IF;

        IF v_record.otp <> v_clean_otp THEN
            v_attempts := COALESCE(v_record.attempts, 0) + 1;
            v_remaining := GREATEST(0, p_max_attempts - v_attempts);

            IF v_attempts >= p_max_attempts THEN
                DELETE FROM public.phone_verifications WHERE id = v_record.id;
                RETURN jsonb_build_object('ok', false, 'status', 429, 'error', 'Too many incorrect attempts. Please request a new verification code.');
            END IF;

            UPDATE public.phone_verifications
            SET attempts = v_attempts
            WHERE id = v_record.id;

            RETURN jsonb_build_object(
                'ok', false,
                'status', 400,
                'error', format('Invalid verification code. %s attempts remaining.', v_remaining)
            );
        END IF;

        UPDATE public.profiles
        SET phone = v_record.phone,
            phone_verified = true,
            updated_at = now()
        WHERE id = p_user_id;

        DELETE FROM public.phone_verifications WHERE user_id = p_user_id;

        RETURN jsonb_build_object('ok', true, 'status', 200, 'phone', v_record.phone);
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.verify_user_otp(text, uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_user_otp(text, uuid, text, text, integer) TO service_role;
