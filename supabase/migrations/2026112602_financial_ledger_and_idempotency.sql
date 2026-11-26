-- ============================================================================
-- Migration 2026112602: Financial Integrity, Idempotency Keys,
-- Paystack Webhook Deduplication, Double-Entry Ledger & Atomic RPCs
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Idempotency Keys (Server-Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.idempotency_keys (
    key_hash text PRIMARY KEY,
    scope text NOT NULL,
    user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    request_hash text NOT NULL,
    status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'failed')),
    response_status integer,
    response_body jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_idempotency_keys_expires_at
    ON public.idempotency_keys (expires_at);

ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.idempotency_keys FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.idempotency_keys TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Paystack Webhook Event Deduplication (Server-Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.paystack_webhook_events (
    event_key text PRIMARY KEY,
    event_type text NOT NULL,
    paystack_event_id text,
    reference text,
    status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'processed', 'failed')),
    payload_hash text,
    last_error text,
    processed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_paystack_webhook_events_ref
    ON public.paystack_webhook_events (reference);

ALTER TABLE public.paystack_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.paystack_webhook_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.paystack_webhook_events TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Double-Entry Ledger & Reconciliation Tables (Server-Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ledger_accounts (
    id text PRIMARY KEY,
    account_type text NOT NULL CHECK (account_type IN (
        'user_wallet',
        'user_escrow',
        'system_escrow',
        'system_revenue',
        'system_paystack_clearing',
        'system_payout_clearing'
    )),
    user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    currency text NOT NULL DEFAULT 'GHS',
    balance numeric(18, 2) NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.ledger_accounts (id, account_type, currency, balance)
VALUES
    ('sys:escrow', 'system_escrow', 'GHS', 0),
    ('sys:revenue', 'system_revenue', 'GHS', 0),
    ('sys:paystack_clearing', 'system_paystack_clearing', 'GHS', 0),
    ('sys:payout_clearing', 'system_payout_clearing', 'GHS', 0)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ledger_entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    journal_id uuid NOT NULL,
    account_id text NOT NULL REFERENCES public.ledger_accounts(id),
    wallet_id uuid REFERENCES public.wallets(id) ON DELETE SET NULL,
    order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
    direction text NOT NULL CHECK (direction IN ('debit', 'credit')),
    amount numeric(18, 2) NOT NULL CHECK (amount > 0),
    reference text NOT NULL,
    description text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_journal
    ON public.ledger_entries (journal_id);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_account_created
    ON public.ledger_entries (account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_reference
    ON public.ledger_entries (reference);

ALTER TABLE public.ledger_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ledger_accounts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.ledger_entries FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.ledger_accounts TO service_role;
GRANT ALL ON TABLE public.ledger_entries TO service_role;

CREATE TABLE IF NOT EXISTS public.reconciliation_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    window_start timestamptz NOT NULL,
    window_end timestamptz NOT NULL,
    status text NOT NULL CHECK (status IN ('ok', 'discrepancy', 'error')),
    summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    discrepancies jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.reconciliation_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.reconciliation_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.reconciliation_runs TO service_role;

CREATE OR REPLACE FUNCTION public.post_double_entry_journal(
    p_entries jsonb,
    p_reference text,
    p_description text DEFAULT NULL,
    p_order_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_journal_id uuid := gen_random_uuid();
    v_total_debits numeric(18, 2) := 0;
    v_total_credits numeric(18, 2) := 0;
    v_entry jsonb;
    v_account_id text;
    v_account_type text;
    v_user_id uuid;
    v_wallet_id uuid;
    v_direction text;
    v_amount numeric(18, 2);
BEGIN
    IF jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) < 2 THEN
        RAISE EXCEPTION 'Double-entry journal requires at least 2 entries';
    END IF;

    FOR v_entry IN SELECT * FROM jsonb_array_elements(p_entries) LOOP
        v_direction := v_entry->>'direction';
        v_amount := round((v_entry->>'amount')::numeric, 2);
        IF v_direction NOT IN ('debit', 'credit') OR v_amount IS NULL OR v_amount <= 0 THEN
            RAISE EXCEPTION 'Invalid ledger entry direction or amount';
        END IF;
        IF v_direction = 'debit' THEN
            v_total_debits := v_total_debits + v_amount;
        ELSE
            v_total_credits := v_total_credits + v_amount;
        END IF;
    END LOOP;

    IF v_total_debits <= 0 OR v_total_debits <> v_total_credits THEN
        RAISE EXCEPTION 'Unbalanced journal (% debits <> % credits)', v_total_debits, v_total_credits;
    END IF;

    FOR v_entry IN SELECT * FROM jsonb_array_elements(p_entries) LOOP
        v_account_id := v_entry->>'account_id';
        v_account_type := COALESCE(v_entry->>'account_type', 'user_wallet');
        v_user_id := NULLIF(v_entry->>'user_id', '')::uuid;
        v_wallet_id := NULLIF(v_entry->>'wallet_id', '')::uuid;
        v_direction := v_entry->>'direction';
        v_amount := round((v_entry->>'amount')::numeric, 2);

        INSERT INTO public.ledger_accounts (id, account_type, user_id, currency, balance)
        VALUES (v_account_id, v_account_type, v_user_id, 'GHS', 0)
        ON CONFLICT (id) DO NOTHING;

        UPDATE public.ledger_accounts
        SET balance = balance + CASE WHEN v_direction = 'credit' THEN v_amount ELSE -v_amount END,
            updated_at = now()
        WHERE id = v_account_id;

        INSERT INTO public.ledger_entries (
            journal_id,
            account_id,
            wallet_id,
            order_id,
            direction,
            amount,
            reference,
            description
        ) VALUES (
            v_journal_id,
            v_account_id,
            v_wallet_id,
            p_order_id,
            v_direction,
            v_amount,
            p_reference,
            COALESCE(v_entry->>'description', p_description)
        );
    END LOOP;

    RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.post_double_entry_journal(jsonb, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.post_double_entry_journal(jsonb, text, text, uuid) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Reference Uniqueness Guards, PIN Lockout Columns & Withdrawal Status
-- ----------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_payment_ref_unique
    ON public.orders (payment_reference)
    WHERE payment_reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_paystack_tx_unique
    ON public.orders (paystack_transaction_id)
    WHERE paystack_transaction_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_subs_payment_ref_unique
    ON public.subscriptions (payment_reference)
    WHERE payment_reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_refund_requests_one_pending
    ON public.refund_requests (order_id)
    WHERE status = 'Pending';

ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS delivery_pin_attempts integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS delivery_pin_locked_until timestamptz;

ALTER TABLE public.withdrawal_requests
    ADD COLUMN IF NOT EXISTS paystack_transfer_code text,
    ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

DO $$
DECLARE
    v_conname text;
BEGIN
    SELECT c.conname INTO v_conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'withdrawal_requests'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
    LIMIT 1;

    IF v_conname IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.withdrawal_requests DROP CONSTRAINT %I', v_conname);
        ALTER TABLE public.withdrawal_requests
            ADD CONSTRAINT withdrawal_requests_status_check
            CHECK (status IN ('Pending', 'Processing', 'Approved', 'Rejected', 'Completed'));
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Hardened Atomic Financial RPCs (Service Role Only!)
-- ----------------------------------------------------------------------------

-- 5.1 Atomic Wallet Payment (validates quantity >= 1, namespaces ledger ref, posts double-entry)
CREATE OR REPLACE FUNCTION public.execute_wallet_payment(
    p_buyer_id uuid,
    p_product_id uuid,
    p_quantity int,
    p_fee_percent numeric,
    p_fee_fixed numeric,
    p_marketplace_fee numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_product RECORD;
    v_buyer_wallet RECORD;
    v_seller_wallet RECORD;
    v_unit_price numeric;
    v_subtotal numeric;
    v_total_amount numeric;
    v_seller_payout numeric;
    v_platform_fee_total numeric;
    v_order_id uuid;
    v_buyer_balance_before numeric;
    v_buyer_balance_after numeric;
    v_new_stock int;
    v_product_status text;
    v_first_uid uuid;
    v_second_uid uuid;
BEGIN
    IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 100 THEN
        RAISE EXCEPTION 'Quantity must be an integer between 1 and 100';
    END IF;

    IF p_fee_percent < 0 OR p_fee_fixed < 0 OR p_marketplace_fee < 0 THEN
        RAISE EXCEPTION 'Invalid negative fee parameter';
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = p_product_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Product not found';
    END IF;

    IF v_product.status NOT IN ('Active', 'active') THEN
        RAISE EXCEPTION 'Product is no longer available';
    END IF;

    IF v_product.seller_id = p_buyer_id THEN
        RAISE EXCEPTION 'You cannot buy your own product';
    END IF;

    IF v_product.stock_quantity IS NOT NULL AND v_product.stock_quantity < p_quantity THEN
        RAISE EXCEPTION 'Insufficient stock';
    END IF;

    v_unit_price := round(COALESCE(v_product.price, 0), 2);
    IF v_unit_price <= 0 THEN
        RAISE EXCEPTION 'Invalid product price';
    END IF;

    v_subtotal := round(v_unit_price * p_quantity, 2);
    v_total_amount := round(v_subtotal + p_marketplace_fee, 2);
    v_seller_payout := GREATEST(0, round(v_subtotal - ((v_subtotal * p_fee_percent) / 100) - p_fee_fixed, 2));
    v_platform_fee_total := round(v_total_amount - v_seller_payout, 2);

    -- Deterministic lock ordering to avoid deadlocks
    IF p_buyer_id < v_product.seller_id THEN
        v_first_uid := p_buyer_id;
        v_second_uid := v_product.seller_id;
    ELSE
        v_first_uid := v_product.seller_id;
        v_second_uid := p_buyer_id;
    END IF;

    PERFORM 1 FROM public.wallets WHERE user_id = v_first_uid FOR UPDATE;
    PERFORM 1 FROM public.wallets WHERE user_id = v_second_uid FOR UPDATE;

    SELECT * INTO v_buyer_wallet FROM public.wallets WHERE user_id = p_buyer_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Buyer wallet not found';
    END IF;

    v_buyer_balance_before := COALESCE(v_buyer_wallet.balance, 0);
    IF v_buyer_balance_before < v_total_amount THEN
        RAISE EXCEPTION 'Insufficient wallet balance. Balance: %, Required: %', v_buyer_balance_before, v_total_amount;
    END IF;

    v_buyer_balance_after := round(v_buyer_balance_before - v_total_amount, 2);

    UPDATE public.wallets
    SET balance = v_buyer_balance_after,
        updated_at = now()
    WHERE id = v_buyer_wallet.id;

    SELECT * INTO v_seller_wallet FROM public.wallets WHERE user_id = v_product.seller_id FOR UPDATE;
    IF NOT FOUND THEN
        INSERT INTO public.wallets (user_id, balance, pending_balance, currency)
        VALUES (v_product.seller_id, 0, v_seller_payout, 'GHS')
        RETURNING * INTO v_seller_wallet;
    ELSE
        UPDATE public.wallets
        SET pending_balance = round(COALESCE(pending_balance, 0) + v_seller_payout, 2),
            updated_at = now()
        WHERE id = v_seller_wallet.id;
    END IF;

    IF v_product.stock_quantity IS NOT NULL THEN
        v_new_stock := GREATEST(0, v_product.stock_quantity - p_quantity);
        v_product_status := CASE WHEN v_new_stock = 0 THEN 'Sold' ELSE v_product.status END;
        UPDATE public.products
        SET stock_quantity = v_new_stock,
            status = v_product_status,
            updated_at = now()
        WHERE id = p_product_id;
    ELSE
        UPDATE public.products
        SET status = 'Sold',
            updated_at = now()
        WHERE id = p_product_id;
    END IF;

    INSERT INTO public.orders (
        buyer_id, seller_id, product_id, quantity, unit_price, total_amount,
        platform_fee_percentage, platform_fee_fixed, platform_fee_total, seller_payout_amount,
        status, escrow_status, currency, payment_method
    ) VALUES (
        p_buyer_id, v_product.seller_id, p_product_id, p_quantity, v_unit_price, v_total_amount,
        p_fee_percent, p_fee_fixed + p_marketplace_fee, v_platform_fee_total, v_seller_payout,
        'Paid', 'Held', 'GHS', 'Wallet'
    )
    RETURNING id INTO v_order_id;

    INSERT INTO public.wallet_transactions (
        wallet_id, order_id, transaction_type, amount, balance_before, balance_after,
        status, reference, description, admin_notes
    ) VALUES (
        v_buyer_wallet.id, v_order_id, 'Debit', v_total_amount, v_buyer_balance_before, v_buyer_balance_after,
        'Completed', 'purchase:' || v_order_id::text, 'Product Purchase', 'Purchase of ' || v_product.title
    );

    -- Balanced double-entry journal: buyer wallet debit -> sys:escrow + sys:revenue credits
    PERFORM public.post_double_entry_journal(
        jsonb_build_array(
            jsonb_build_object(
                'account_id', 'wallet:' || p_buyer_id::text,
                'account_type', 'user_wallet',
                'user_id', p_buyer_id::text,
                'wallet_id', v_buyer_wallet.id::text,
                'direction', 'debit',
                'amount', v_total_amount
            ),
            jsonb_build_object(
                'account_id', 'sys:escrow',
                'account_type', 'system_escrow',
                'direction', 'credit',
                'amount', v_seller_payout
            )
        ) || CASE WHEN v_platform_fee_total > 0 THEN jsonb_build_array(
            jsonb_build_object(
                'account_id', 'sys:revenue',
                'account_type', 'system_revenue',
                'direction', 'credit',
                'amount', v_platform_fee_total
            )
        ) ELSE '[]'::jsonb END,
        'purchase:' || v_order_id::text,
        'Wallet order payment into escrow',
        v_order_id
    );

    INSERT INTO public.order_status_history (order_id, old_status, new_status, changed_by, notes)
    VALUES (v_order_id, NULL, 'Paid', p_buyer_id, 'Order paid using KART Wallet (Atomic)');

    INSERT INTO public.notifications (user_id, type, title, message, related_order_id)
    VALUES
        (p_buyer_id, 'PaymentReceived', 'Purchase Successful', 'Your payment for "' || v_product.title || '" was successful. Funds held in escrow.', v_order_id),
        (v_product.seller_id, 'OrderPlaced', 'Item Sold!', 'Your item "' || v_product.title || '" has been purchased. Please prepare for handover.', v_order_id);

    RETURN jsonb_build_object(
        'success', true,
        'order_id', v_order_id,
        'total_amount', v_total_amount,
        'new_balance', v_buyer_balance_after,
        'product_title', v_product.title,
        'seller_id', v_product.seller_id
    );
END;
$$;

-- 5.2 Atomic Escrow Release (fixes unique ref collision, blocks pending/approved refund)
CREATE OR REPLACE FUNCTION public.execute_escrow_release(
    p_order_id uuid,
    p_buyer_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order RECORD;
    v_seller_wallet RECORD;
    v_payout_amount numeric;
    v_seller_balance_before numeric;
    v_seller_balance_after numeric;
    v_seller_pending_before numeric;
    v_seller_pending_after numeric;
    v_has_refund boolean;
BEGIN
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found';
    END IF;

    IF v_order.buyer_id <> p_buyer_id THEN
        RAISE EXCEPTION 'Only the buyer can confirm delivery and release escrow';
    END IF;

    IF v_order.status NOT IN ('Paid', 'Shipped') THEN
        RAISE EXCEPTION 'Order must be Paid or Shipped. Current status: %', v_order.status;
    END IF;

    IF v_order.escrow_status <> 'Held' THEN
        RAISE EXCEPTION 'Escrow status is not Held. Current status: %', v_order.escrow_status;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.refund_requests
        WHERE order_id = p_order_id AND status IN ('Pending', 'Approved', 'pending', 'approved')
    ) INTO v_has_refund;

    IF v_has_refund OR lower(COALESCE(v_order.refund_status, 'none')) IN ('requested', 'approved', 'refunded') THEN
        RAISE EXCEPTION 'Cannot release escrow while a refund request is pending or approved';
    END IF;

    v_payout_amount := round(COALESCE(v_order.seller_payout_amount, v_order.total_amount, 0), 2);

    UPDATE public.orders
    SET status = 'Delivered',
        escrow_status = 'Released',
        escrow_released_at = now(),
        refund_status = CASE WHEN refund_status = 'Requested' THEN 'Rejected' ELSE refund_status END,
        delivery_verification_otp = NULL,
        delivery_verification_expires_at = NULL,
        delivery_otp_attempts = 0,
        delivery_pin_attempts = 0,
        updated_at = now()
    WHERE id = p_order_id;

    SELECT * INTO v_seller_wallet
    FROM public.wallets
    WHERE user_id = v_order.seller_id
    FOR UPDATE;

    IF NOT FOUND THEN
        INSERT INTO public.wallets (user_id, balance, pending_balance, currency)
        VALUES (v_order.seller_id, v_payout_amount, 0, 'GHS')
        RETURNING * INTO v_seller_wallet;
        v_seller_balance_before := 0;
        v_seller_balance_after := v_payout_amount;
    ELSE
        v_seller_balance_before := COALESCE(v_seller_wallet.balance, 0);
        v_seller_pending_before := COALESCE(v_seller_wallet.pending_balance, 0);
        v_seller_balance_after := round(v_seller_balance_before + v_payout_amount, 2);
        v_seller_pending_after := GREATEST(0, round(v_seller_pending_before - v_payout_amount, 2));

        UPDATE public.wallets
        SET balance = v_seller_balance_after,
            pending_balance = v_seller_pending_after,
            updated_at = now()
        WHERE id = v_seller_wallet.id;
    END IF;

    INSERT INTO public.wallet_transactions (
        wallet_id, order_id, transaction_type, amount, balance_before, balance_after,
        status, reference, description, admin_notes
    ) VALUES (
        v_seller_wallet.id, p_order_id, 'Credit', v_payout_amount, v_seller_balance_before, v_seller_balance_after,
        'Completed', 'escrow_release:' || p_order_id::text, 'Escrow Released', 'Escrow released upon delivery confirmation'
    )
    ON CONFLICT (reference) DO NOTHING;

    IF v_payout_amount > 0 THEN
        PERFORM public.post_double_entry_journal(
            jsonb_build_array(
                jsonb_build_object('account_id', 'sys:escrow', 'account_type', 'system_escrow', 'direction', 'debit', 'amount', v_payout_amount),
                jsonb_build_object('account_id', 'wallet:' || v_order.seller_id::text, 'account_type', 'user_wallet', 'user_id', v_order.seller_id::text, 'wallet_id', v_seller_wallet.id::text, 'direction', 'credit', 'amount', v_payout_amount)
            ),
            'escrow_release:' || p_order_id::text,
            'Escrow release to seller wallet',
            p_order_id
        );
    END IF;

    INSERT INTO public.order_status_history (order_id, old_status, new_status, changed_by, notes)
    VALUES (p_order_id, v_order.status, 'Delivered', p_buyer_id, 'Delivery confirmed by buyer, escrow released atomically');

    INSERT INTO public.notifications (user_id, type, title, message, related_order_id)
    VALUES
        (v_order.seller_id, 'EscrowReleased', 'Escrow Released', 'GHS ' || round(v_payout_amount, 2)::text || ' released to your wallet for order #' || substring(p_order_id::text from 1 for 8) || '.', p_order_id),
        (v_order.seller_id, 'DeliveryConfirmed', 'Delivery Confirmed', 'The buyer has confirmed delivery for order #' || substring(p_order_id::text from 1 for 8) || '.', p_order_id);

    RETURN jsonb_build_object(
        'success', true,
        'order_id', p_order_id,
        'payout_amount', v_payout_amount,
        'seller_id', v_order.seller_id
    );
END;
$$;

-- 5.3 Atomic Wallet Withdrawal Request
CREATE OR REPLACE FUNCTION public.execute_wallet_withdrawal(
    p_user_id uuid,
    p_amount numeric,
    p_method text,
    p_payout_details jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_wallet RECORD;
    v_balance_before numeric;
    v_balance_after numeric;
    v_pending_before numeric;
    v_pending_after numeric;
    v_request_id uuid;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Withdrawal amount must be greater than zero';
    END IF;

    SELECT * INTO v_wallet
    FROM public.wallets
    WHERE user_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet not found';
    END IF;

    v_balance_before := COALESCE(v_wallet.balance, 0);
    v_pending_before := COALESCE(v_wallet.pending_balance, 0);

    IF v_balance_before < p_amount THEN
        RAISE EXCEPTION 'Insufficient balance. Available: %, Requested: %', v_balance_before, p_amount;
    END IF;

    v_balance_after := round(v_balance_before - p_amount, 2);
    v_pending_after := round(v_pending_before + p_amount, 2);

    UPDATE public.wallets
    SET balance = v_balance_after,
        pending_balance = v_pending_after,
        updated_at = now()
    WHERE id = v_wallet.id;

    INSERT INTO public.withdrawal_requests (
        wallet_id, user_id, amount, currency, status, payout_method, payout_details
    ) VALUES (
        v_wallet.id, p_user_id, round(p_amount, 2), 'GHS', 'Pending', COALESCE(p_method, 'bank'), COALESCE(p_payout_details, '{}'::jsonb)
    )
    RETURNING id INTO v_request_id;

    INSERT INTO public.wallet_transactions (
        wallet_id, amount, transaction_type, status, balance_before, balance_after,
        reference, description, admin_notes
    ) VALUES (
        v_wallet.id, round(p_amount, 2), 'Withdrawal', 'Pending', v_balance_before, v_balance_after,
        'withdrawal:' || v_request_id::text, 'Withdrawal Request',
        'Withdrawal request #' || v_request_id::text || '. Method: ' || COALESCE(p_method, 'bank')
    );

    PERFORM public.post_double_entry_journal(
        jsonb_build_array(
            jsonb_build_object('account_id', 'wallet:' || p_user_id::text, 'account_type', 'user_wallet', 'user_id', p_user_id::text, 'wallet_id', v_wallet.id::text, 'direction', 'debit', 'amount', p_amount),
            jsonb_build_object('account_id', 'sys:payout_clearing', 'account_type', 'system_payout_clearing', 'direction', 'credit', 'amount', p_amount)
        ),
        'withdrawal:' || v_request_id::text,
        'Withdrawal funds reserved for payout',
        NULL
    );

    RETURN jsonb_build_object(
        'success', true,
        'withdrawal_request_id', v_request_id,
        'new_balance', v_balance_after,
        'pending_balance', v_pending_after
    );
END;
$$;

-- 5.4 Atomic Wallet Deposit Credit (Idempotent on reference)
CREATE OR REPLACE FUNCTION public.execute_wallet_deposit(
    p_user_id uuid,
    p_amount numeric,
    p_reference text,
    p_description text DEFAULT 'Wallet Deposit'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_wallet RECORD;
    v_tx_ref text := 'deposit:' || p_reference;
    v_balance_before numeric;
    v_balance_after numeric;
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Deposit amount must be positive';
    END IF;
    IF p_reference IS NULL OR btrim(p_reference) = '' THEN
        RAISE EXCEPTION 'Deposit reference is required';
    END IF;

    -- Check idempotency across both legacy raw reference and namespaced reference
    IF EXISTS (
        SELECT 1 FROM public.wallet_transactions
        WHERE reference IN (p_reference, v_tx_ref)
    ) THEN
        SELECT balance INTO v_balance_after FROM public.wallets WHERE user_id = p_user_id;
        RETURN jsonb_build_object(
            'success', true,
            'already_processed', true,
            'balance', COALESCE(v_balance_after, 0)
        );
    END IF;

    INSERT INTO public.wallets (user_id, balance, pending_balance, currency)
    VALUES (p_user_id, 0, 0, 'GHS')
    ON CONFLICT (user_id) DO NOTHING;

    SELECT * INTO v_wallet
    FROM public.wallets
    WHERE user_id = p_user_id
    FOR UPDATE;

    -- Re-check after lock
    IF EXISTS (
        SELECT 1 FROM public.wallet_transactions
        WHERE reference IN (p_reference, v_tx_ref)
    ) THEN
        RETURN jsonb_build_object(
            'success', true,
            'already_processed', true,
            'balance', COALESCE(v_wallet.balance, 0)
        );
    END IF;

    v_balance_before := COALESCE(v_wallet.balance, 0);
    v_balance_after := round(v_balance_before + p_amount, 2);

    UPDATE public.wallets
    SET balance = v_balance_after,
        updated_at = now()
    WHERE id = v_wallet.id;

    INSERT INTO public.wallet_transactions (
        wallet_id, transaction_type, amount, balance_before, balance_after,
        status, reference, description, admin_notes
    ) VALUES (
        v_wallet.id, 'Credit', round(p_amount, 2), v_balance_before, v_balance_after,
        'Completed', v_tx_ref, p_description, 'Paystack Deposit Ref: ' || p_reference
    );

    PERFORM public.post_double_entry_journal(
        jsonb_build_array(
            jsonb_build_object('account_id', 'sys:paystack_clearing', 'account_type', 'system_paystack_clearing', 'direction', 'debit', 'amount', p_amount),
            jsonb_build_object('account_id', 'wallet:' || p_user_id::text, 'account_type', 'user_wallet', 'user_id', p_user_id::text, 'wallet_id', v_wallet.id::text, 'direction', 'credit', 'amount', p_amount)
        ),
        v_tx_ref,
        p_description,
        NULL
    );

    INSERT INTO public.notifications (user_id, type, title, message)
    VALUES (p_user_id, 'WalletDeposit', 'Deposit Successful', 'GHS ' || round(p_amount, 2)::text || ' has been added to your KART wallet.');

    RETURN jsonb_build_object(
        'success', true,
        'already_processed', false,
        'balance', v_balance_after
    );
END;
$$;

-- 5.5 Atomic Paystack Order Fulfillment
CREATE OR REPLACE FUNCTION public.execute_paystack_order_fulfillment(
    p_order_id uuid,
    p_reference text,
    p_paystack_tx_id text,
    p_paid_amount numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order RECORD;
    v_product RECORD;
    v_seller_wallet RECORD;
    v_seller_payout numeric;
    v_fee_total numeric;
    v_new_stock int;
    v_product_status text;
BEGIN
    SELECT * INTO v_order
    FROM public.orders
    WHERE id = p_order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found';
    END IF;

    IF v_order.status = 'Paid' THEN
        RETURN jsonb_build_object(
            'success', true,
            'already_processed', true,
            'status', v_order.status,
            'product_id', v_order.product_id,
            'product_sold', false
        );
    END IF;

    IF v_order.status <> 'Pending' THEN
        RETURN jsonb_build_object(
            'success', false,
            'already_processed', false,
            'status', v_order.status
        );
    END IF;

    UPDATE public.orders
    SET status = 'Paid',
        escrow_status = 'Held',
        payment_method = 'Paystack',
        payment_reference = p_reference,
        paystack_transaction_id = NULLIF(p_paystack_tx_id, ''),
        updated_at = now()
    WHERE id = p_order_id;

    -- Lock and update product stock atomically
    SELECT * INTO v_product FROM public.products WHERE id = v_order.product_id FOR UPDATE;
    v_product_status := COALESCE(v_product.status, 'Active');
    IF FOUND THEN
        IF v_product.stock_quantity IS NOT NULL THEN
            v_new_stock := GREATEST(0, v_product.stock_quantity - COALESCE(v_order.quantity, 1));
            v_product_status := CASE WHEN v_new_stock = 0 THEN 'Sold' ELSE v_product.status END;
            UPDATE public.products
            SET stock_quantity = v_new_stock,
                status = v_product_status,
                updated_at = now()
            WHERE id = v_order.product_id;
        ELSE
            v_product_status := 'Sold';
            UPDATE public.products
            SET status = 'Sold',
                updated_at = now()
            WHERE id = v_order.product_id;
        END IF;
    END IF;

    v_seller_payout := round(COALESCE(v_order.seller_payout_amount, v_order.total_amount, 0), 2);
    v_fee_total := GREATEST(0, round(COALESCE(p_paid_amount, v_order.total_amount, 0) - v_seller_payout, 2));

    INSERT INTO public.wallets (user_id, balance, pending_balance, currency)
    VALUES (v_order.seller_id, 0, 0, 'GHS')
    ON CONFLICT (user_id) DO NOTHING;

    SELECT * INTO v_seller_wallet
    FROM public.wallets
    WHERE user_id = v_order.seller_id
    FOR UPDATE;

    UPDATE public.wallets
    SET pending_balance = round(COALESCE(pending_balance, 0) + v_seller_payout, 2),
        updated_at = now()
    WHERE id = v_seller_wallet.id;

    PERFORM public.post_double_entry_journal(
        jsonb_build_array(
            jsonb_build_object('account_id', 'sys:paystack_clearing', 'account_type', 'system_paystack_clearing', 'direction', 'debit', 'amount', COALESCE(p_paid_amount, v_order.total_amount)),
            jsonb_build_object('account_id', 'sys:escrow', 'account_type', 'system_escrow', 'direction', 'credit', 'amount', v_seller_payout)
        ) || CASE WHEN v_fee_total > 0 THEN jsonb_build_array(
            jsonb_build_object('account_id', 'sys:revenue', 'account_type', 'system_revenue', 'direction', 'credit', 'amount', v_fee_total)
        ) ELSE '[]'::jsonb END,
        'escrow_hold:' || p_order_id::text,
        'Paystack order payment held in escrow',
        p_order_id
    );

    INSERT INTO public.order_status_history (order_id, old_status, new_status, changed_by, notes)
    VALUES (p_order_id, 'Pending', 'Paid', v_order.buyer_id, 'Order paid via Paystack ref ' || p_reference);

    INSERT INTO public.notifications (user_id, type, title, message, related_order_id)
    VALUES
        (v_order.buyer_id, 'PaymentReceived', 'Payment Confirmed', 'Your payment for "' || COALESCE(v_product.title, 'your order') || '" was received and is held safely in escrow.', p_order_id),
        (v_order.seller_id, 'OrderPlaced', 'New Paid Order!', 'Your item "' || COALESCE(v_product.title, 'listing') || '" was purchased. Please prepare for delivery.', p_order_id);

    RETURN jsonb_build_object(
        'success', true,
        'already_processed', false,
        'status', 'Paid',
        'product_id', v_order.product_id,
        'product_sold', (v_product_status = 'Sold')
    );
END;
$$;

-- 5.6 Atomic Admin Order Refund
CREATE OR REPLACE FUNCTION public.execute_admin_order_refund(
    p_order_id uuid,
    p_admin_id uuid,
    p_reason text DEFAULT 'Admin escrow refund'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order RECORD;
    v_buyer_wallet RECORD;
    v_seller_wallet RECORD;
    v_refund_amount numeric;
    v_seller_pending_deduct numeric;
    v_buyer_before numeric;
    v_buyer_after numeric;
BEGIN
    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found';
    END IF;

    IF v_order.escrow_status <> 'Held' THEN
        RAISE EXCEPTION 'Escrow is already % and cannot be refunded', v_order.escrow_status;
    END IF;

    v_refund_amount := round(COALESCE(v_order.total_amount, 0), 2);
    v_seller_pending_deduct := round(COALESCE(v_order.seller_payout_amount, v_refund_amount), 2);

    UPDATE public.orders
    SET escrow_status = 'Refunded',
        status = 'Refunded',
        refund_status = 'Refunded',
        updated_at = now()
    WHERE id = p_order_id;

    UPDATE public.refund_requests
    SET status = 'Approved',
        admin_notes = COALESCE(p_reason, admin_notes),
        updated_at = now()
    WHERE order_id = p_order_id AND status = 'Pending';

    INSERT INTO public.wallets (user_id, balance, pending_balance, currency)
    VALUES (v_order.buyer_id, 0, 0, 'GHS')
    ON CONFLICT (user_id) DO NOTHING;

    SELECT * INTO v_buyer_wallet FROM public.wallets WHERE user_id = v_order.buyer_id FOR UPDATE;
    v_buyer_before := COALESCE(v_buyer_wallet.balance, 0);
    v_buyer_after := round(v_buyer_before + v_refund_amount, 2);

    UPDATE public.wallets
    SET balance = v_buyer_after,
        updated_at = now()
    WHERE id = v_buyer_wallet.id;

    SELECT * INTO v_seller_wallet FROM public.wallets WHERE user_id = v_order.seller_id FOR UPDATE;
    IF FOUND THEN
        UPDATE public.wallets
        SET pending_balance = GREATEST(0, round(COALESCE(pending_balance, 0) - v_seller_pending_deduct, 2)),
            updated_at = now()
        WHERE id = v_seller_wallet.id;
    END IF;

    INSERT INTO public.wallet_transactions (
        wallet_id, order_id, transaction_type, amount, balance_before, balance_after,
        status, reference, description, admin_notes
    ) VALUES (
        v_buyer_wallet.id, p_order_id, 'Refund', v_refund_amount, v_buyer_before, v_buyer_after,
        'Completed', 'refund:' || p_order_id::text, 'Order Escrow Refund', COALESCE(p_reason, 'Admin escrow refund')
    )
    ON CONFLICT (reference) DO NOTHING;

    PERFORM public.post_double_entry_journal(
        jsonb_build_array(
            jsonb_build_object('account_id', 'sys:escrow', 'account_type', 'system_escrow', 'direction', 'debit', 'amount', v_refund_amount),
            jsonb_build_object('account_id', 'wallet:' || v_order.buyer_id::text, 'account_type', 'user_wallet', 'user_id', v_order.buyer_id::text, 'wallet_id', v_buyer_wallet.id::text, 'direction', 'credit', 'amount', v_refund_amount)
        ),
        'refund:' || p_order_id::text,
        'Admin escrow refund to buyer wallet',
        p_order_id
    );

    INSERT INTO public.order_status_history (order_id, old_status, new_status, changed_by, notes)
    VALUES (p_order_id, v_order.status, 'Refunded', p_admin_id, COALESCE(p_reason, 'Order refunded by admin'));

    INSERT INTO public.notifications (user_id, type, title, message, related_order_id)
    VALUES
        (v_order.buyer_id, 'RefundApproved', 'Refund Processed', 'GHS ' || round(v_refund_amount, 2)::text || ' has been refunded to your KART wallet.', p_order_id),
        (v_order.seller_id, 'OrderRefunded', 'Order Refunded', 'Order #' || substring(p_order_id::text from 1 for 8) || ' was refunded to the buyer by an administrator.', p_order_id);

    RETURN jsonb_build_object(
        'success', true,
        'order_id', p_order_id,
        'refund_amount', v_refund_amount,
        'buyer_balance', v_buyer_after
    );
END;
$$;

-- 5.7 Atomic Withdrawal Claim & Finalize (Eliminates Double-Payout Races)
CREATE OR REPLACE FUNCTION public.claim_withdrawal_for_payout(
    p_request_id uuid,
    p_admin_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_req RECORD;
    v_ref text;
BEGIN
    SELECT * INTO v_req
    FROM public.withdrawal_requests
    WHERE id = p_request_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Withdrawal request not found';
    END IF;

    IF v_req.status NOT IN ('Pending', 'Processing') THEN
        RAISE EXCEPTION 'Withdrawal request is already %', v_req.status;
    END IF;

    v_ref := COALESCE(NULLIF(v_req.paystack_transfer_reference, ''), 'wd_' || replace(v_req.id::text, '-', ''));

    UPDATE public.withdrawal_requests
    SET status = 'Processing',
        admin_id = p_admin_id,
        paystack_transfer_reference = v_ref,
        claimed_at = COALESCE(claimed_at, now()),
        updated_at = now()
    WHERE id = p_request_id;

    RETURN jsonb_build_object(
        'id', v_req.id,
        'user_id', v_req.user_id,
        'wallet_id', v_req.wallet_id,
        'amount', v_req.amount,
        'payout_method', v_req.payout_method,
        'payout_details', v_req.payout_details,
        'previous_status', v_req.status,
        'transfer_reference', v_ref,
        'paystack_retry_count', COALESCE(v_req.paystack_retry_count, 0)
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_withdrawal_payout(
    p_request_id uuid,
    p_outcome text,
    p_admin_id uuid,
    p_notes text DEFAULT NULL,
    p_manual_meta jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_req RECORD;
    v_wallet RECORD;
    v_amount numeric;
    v_balance_before numeric;
    v_balance_after numeric;
    v_pending_before numeric;
    v_pending_after numeric;
BEGIN
    IF p_outcome NOT IN ('approved', 'rejected') THEN
        RAISE EXCEPTION 'Invalid payout outcome: %', p_outcome;
    END IF;

    SELECT * INTO v_req FROM public.withdrawal_requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Withdrawal request not found';
    END IF;

    IF v_req.status NOT IN ('Pending', 'Processing') THEN
        RAISE EXCEPTION 'Withdrawal request already finalized with status %', v_req.status;
    END IF;

    v_amount := round(COALESCE(v_req.amount, 0), 2);

    SELECT * INTO v_wallet FROM public.wallets WHERE id = v_req.wallet_id FOR UPDATE;
    IF NOT FOUND THEN
        SELECT * INTO v_wallet FROM public.wallets WHERE user_id = v_req.user_id FOR UPDATE;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet not found for withdrawal request';
    END IF;

    v_balance_before := COALESCE(v_wallet.balance, 0);
    v_pending_before := COALESCE(v_wallet.pending_balance, 0);

    IF p_outcome = 'approved' THEN
        v_pending_after := GREATEST(0, round(v_pending_before - v_amount, 2));

        UPDATE public.wallets
        SET pending_balance = v_pending_after,
            updated_at = now()
        WHERE id = v_wallet.id;

        UPDATE public.withdrawal_requests
        SET status = 'Approved',
            admin_id = COALESCE(p_admin_id, admin_id),
            admin_notes = COALESCE(p_notes, admin_notes),
            processing_method = COALESCE(p_manual_meta->>'processing_method', processing_method, 'paystack'),
            paystack_transfer_reference = COALESCE(p_manual_meta->>'transfer_reference', paystack_transfer_reference),
            paystack_transfer_code = COALESCE(p_manual_meta->>'transfer_code', paystack_transfer_code),
            manual_reference = COALESCE(p_manual_meta->>'manual_reference', manual_reference),
            manual_transaction_id = COALESCE(p_manual_meta->>'manual_transaction_id', manual_transaction_id),
            manual_receipt_url = COALESCE(p_manual_meta->>'manual_receipt_url', manual_receipt_url),
            manual_notes = COALESCE(p_manual_meta->>'manual_notes', manual_notes),
            updated_at = now()
        WHERE id = p_request_id
        RETURNING * INTO v_req;

        UPDATE public.wallet_transactions
        SET status = 'Completed',
            admin_notes = COALESCE(p_notes, admin_notes)
        WHERE reference IN ('withdrawal:' || p_request_id::text, p_request_id::text);

        INSERT INTO public.notifications (user_id, type, title, message)
        VALUES (v_req.user_id, 'WithdrawalApproved', 'Withdrawal Approved', 'Your withdrawal of GHS ' || round(v_amount, 2)::text || ' has been processed.');
    ELSE
        v_balance_after := round(v_balance_before + v_amount, 2);
        v_pending_after := GREATEST(0, round(v_pending_before - v_amount, 2));

        UPDATE public.wallets
        SET balance = v_balance_after,
            pending_balance = v_pending_after,
            updated_at = now()
        WHERE id = v_wallet.id;

        UPDATE public.withdrawal_requests
        SET status = 'Rejected',
            admin_id = COALESCE(p_admin_id, admin_id),
            admin_notes = COALESCE(p_notes, admin_notes),
            updated_at = now()
        WHERE id = p_request_id
        RETURNING * INTO v_req;

        UPDATE public.wallet_transactions
        SET status = 'Failed',
            admin_notes = COALESCE(p_notes, admin_notes)
        WHERE reference IN ('withdrawal:' || p_request_id::text, p_request_id::text);

        PERFORM public.post_double_entry_journal(
            jsonb_build_array(
                jsonb_build_object('account_id', 'sys:payout_clearing', 'account_type', 'system_payout_clearing', 'direction', 'debit', 'amount', v_amount),
                jsonb_build_object('account_id', 'wallet:' || v_req.user_id::text, 'account_type', 'user_wallet', 'user_id', v_req.user_id::text, 'wallet_id', v_wallet.id::text, 'direction', 'credit', 'amount', v_amount)
            ),
            'withdrawal_refund:' || p_request_id::text,
            'Rejected withdrawal restored to user wallet',
            NULL
        );

        INSERT INTO public.notifications (user_id, type, title, message)
        VALUES (v_req.user_id, 'WithdrawalRejected', 'Withdrawal Rejected', 'Your withdrawal of GHS ' || round(v_amount, 2)::text || ' was rejected and funds were returned to your wallet.');
    END IF;

    RETURN to_jsonb(v_req);
END;
$$;

-- 5.8 Atomic Delivery Verification Attempt Tracker (Separates PIN vs OTP!)
CREATE OR REPLACE FUNCTION public.increment_delivery_verification_attempts(
    p_order_id uuid,
    p_kind text,
    p_max_attempts integer DEFAULT 5
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_order RECORD;
    v_attempts integer;
    v_locked boolean := false;
BEGIN
    SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Order not found';
    END IF;

    IF p_kind = 'pin' THEN
        IF v_order.delivery_pin_locked_until IS NOT NULL AND v_order.delivery_pin_locked_until > now() THEN
            RETURN jsonb_build_object(
                'locked', true,
                'attempts', COALESCE(v_order.delivery_pin_attempts, 0),
                'remaining', 0,
                'locked_until', v_order.delivery_pin_locked_until
            );
        END IF;

        v_attempts := COALESCE(v_order.delivery_pin_attempts, 0) + 1;
        v_locked := v_attempts >= p_max_attempts;

        UPDATE public.orders
        SET delivery_pin_attempts = v_attempts,
            delivery_pin_locked_until = CASE WHEN v_locked THEN now() + interval '15 minutes' ELSE NULL END,
            updated_at = now()
        WHERE id = p_order_id;
    ELSE
        v_attempts := COALESCE(v_order.delivery_otp_attempts, 0) + 1;
        v_locked := v_attempts >= p_max_attempts;

        UPDATE public.orders
        SET delivery_otp_attempts = v_attempts,
            updated_at = now()
        WHERE id = p_order_id;
    END IF;

    RETURN jsonb_build_object(
        'locked', v_locked,
        'attempts', v_attempts,
        'remaining', GREATEST(0, p_max_attempts - v_attempts)
    );
END;
$$;

-- Lock down ALL financial SECURITY DEFINER RPCs to service_role only!
REVOKE ALL ON FUNCTION public.execute_wallet_payment(uuid, uuid, int, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_wallet_payment(uuid, uuid, int, numeric, numeric, numeric) TO service_role;

REVOKE ALL ON FUNCTION public.execute_escrow_release(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_escrow_release(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.execute_wallet_withdrawal(uuid, numeric, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_wallet_withdrawal(uuid, numeric, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.execute_wallet_deposit(uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_wallet_deposit(uuid, numeric, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.execute_paystack_order_fulfillment(uuid, text, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_paystack_order_fulfillment(uuid, text, text, numeric) TO service_role;

REVOKE ALL ON FUNCTION public.execute_admin_order_refund(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_admin_order_refund(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.claim_withdrawal_for_payout(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_withdrawal_for_payout(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.finalize_withdrawal_payout(uuid, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_withdrawal_payout(uuid, text, uuid, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.increment_delivery_verification_attempts(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_delivery_verification_attempts(uuid, text, integer) TO service_role;
