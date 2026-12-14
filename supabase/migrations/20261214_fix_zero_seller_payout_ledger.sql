-- Fix zero-amount sys:escrow ledger leg when seller_payout_amount = 0
-- (e.g., low-priced items where subtotal <= platform fixed/percentage fee).
-- post_double_entry_journal rejects any leg with amount <= 0, which previously
-- caused execute_paystack_order_fulfillment and execute_wallet_order_payment
-- to roll back even after Paystack payment succeeded.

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

    IF v_seller_payout > 0 THEN
        UPDATE public.wallets
        SET pending_balance = round(COALESCE(pending_balance, 0) + v_seller_payout, 2),
            updated_at = now()
        WHERE id = v_seller_wallet.id;
    END IF;

    PERFORM public.post_double_entry_journal(
        jsonb_build_array(
            jsonb_build_object(
                'account_id', 'sys:paystack_clearing',
                'account_type', 'system_paystack_clearing',
                'direction', 'debit',
                'amount', COALESCE(p_paid_amount, v_order.total_amount)
            )
        )
        || CASE WHEN v_seller_payout > 0 THEN jsonb_build_array(
            jsonb_build_object(
                'account_id', 'sys:escrow',
                'account_type', 'system_escrow',
                'direction', 'credit',
                'amount', v_seller_payout
            )
        ) ELSE '[]'::jsonb END
        || CASE WHEN v_fee_total > 0 THEN jsonb_build_array(
            jsonb_build_object(
                'account_id', 'sys:revenue',
                'account_type', 'system_revenue',
                'direction', 'credit',
                'amount', v_fee_total
            )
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

REVOKE ALL ON FUNCTION public.execute_paystack_order_fulfillment(uuid, text, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_paystack_order_fulfillment(uuid, text, text, numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.execute_wallet_order_payment(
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
    ELSIF v_seller_payout > 0 THEN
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

    -- Balanced double-entry journal: buyer wallet debit -> sys:escrow (if > 0) + sys:revenue (if > 0) credits
    PERFORM public.post_double_entry_journal(
        jsonb_build_array(
            jsonb_build_object(
                'account_id', 'wallet:' || p_buyer_id::text,
                'account_type', 'user_wallet',
                'user_id', p_buyer_id::text,
                'wallet_id', v_buyer_wallet.id::text,
                'direction', 'debit',
                'amount', v_total_amount
            )
        )
        || CASE WHEN v_seller_payout > 0 THEN jsonb_build_array(
            jsonb_build_object(
                'account_id', 'sys:escrow',
                'account_type', 'system_escrow',
                'direction', 'credit',
                'amount', v_seller_payout
            )
        ) ELSE '[]'::jsonb END
        || CASE WHEN v_platform_fee_total > 0 THEN jsonb_build_array(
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

REVOKE ALL ON FUNCTION public.execute_wallet_order_payment(uuid, uuid, int, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.execute_wallet_order_payment(uuid, uuid, int, numeric, numeric, numeric) TO service_role;
