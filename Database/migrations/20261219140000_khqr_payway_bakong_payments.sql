-- Additive, non-destructive migration for Cambodia KHQR, ABA PayWay & Bakong Open API payments.
-- Safe to run multiple times; does NOT drop, reset, or overwrite existing tables or data.

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS tran_id text,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'sandbox',
  ADD COLUMN IF NOT EXISTS qr_string text,
  ADD COLUMN IF NOT EXISTS checkout_url text,
  ADD COLUMN IF NOT EXISTS qr_md5 text,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS gateway_ref text;

UPDATE public.payments
SET tran_id = unique_payment_id
WHERE tran_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_tran_id_unique
  ON public.payments (tran_id);

CREATE INDEX IF NOT EXISTS idx_payments_qr_md5
  ON public.payments (qr_md5)
  WHERE qr_md5 IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payments_currency_check'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_currency_check CHECK (currency IN ('USD', 'KHR'));
  END IF;
END $$;

-- Atomic, idempotent payment settlement RPC (server/service-role only).
-- Uses row-level lock (FOR UPDATE) on payments + profiles to prevent double-crediting
-- under duplicate webhooks or concurrent status polls.
CREATE OR REPLACE FUNCTION public.settle_payment_atomic(
  p_tran_id text,
  p_verified_status text,
  p_paid_amount numeric,
  p_paid_currency text,
  p_gateway_ref text DEFAULT NULL,
  p_webhook_payload jsonb DEFAULT NULL,
  p_rate integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_payment record;
  v_profile record;
  v_new_credit integer;
  v_new_balance numeric(12,2);
  v_expected_currency text;
  v_actual_currency text;
  v_tx record;
BEGIN
  SELECT * INTO v_payment
  FROM public.payments
  WHERE tran_id = p_tran_id OR unique_payment_id = p_tran_id
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'PAYMENT_NOT_FOUND',
      'status', 404
    );
  END IF;

  SELECT credit, balance INTO v_profile
  FROM public.profiles
  WHERE id = v_payment.user_id
  FOR UPDATE;

  -- Idempotency: if already PAID or FAILED, return immediately without crediting again.
  IF v_payment.status IN ('paid', 'failed') THEN
    INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
    VALUES (
      'webhook_duplicate',
      COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
      v_payment.user_id,
      'Duplicate callback blocked for ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' (already ' || v_payment.status || ').'
    );

    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', true,
      'code', 'DUPLICATE_BLOCKED',
      'paymentStatus', UPPER(v_payment.status),
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00),
      'creditsAdded', 0
    );
  END IF;

  IF UPPER(COALESCE(p_verified_status, '')) = 'FAILED' THEN
    UPDATE public.payments
    SET status = 'failed',
        gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
        webhook_payload = COALESCE(p_webhook_payload, webhook_payload),
        webhook_verified_at = now()
    WHERE id = v_payment.id;

    INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
    VALUES (
      'payment_failed',
      COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
      v_payment.user_id,
      'Payment ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' failed verification.'
    );

    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', false,
      'code', 'FAILED_RECORDED',
      'paymentStatus', 'FAILED',
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00),
      'creditsAdded', 0
    );
  END IF;

  v_expected_currency := UPPER(COALESCE(v_payment.currency, 'USD'));
  v_actual_currency := UPPER(COALESCE(p_paid_currency, v_expected_currency));

  IF p_paid_amount IS NULL
     OR ABS(ROUND(p_paid_amount::numeric, 2) - ROUND(v_payment.amount_usd::numeric, 2)) > 0.01
     OR v_actual_currency <> v_expected_currency THEN
    UPDATE public.payments
    SET status = 'failed',
        gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
        webhook_payload = COALESCE(p_webhook_payload, jsonb_build_object('rejectedReason', 'amount_or_currency_mismatch')),
        webhook_verified_at = now()
    WHERE id = v_payment.id;

    INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
    VALUES (
      'payment_failed',
      COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
      v_payment.user_id,
      'Payment ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' failed: amount/currency mismatch.'
    );

    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', false,
      'code', 'FAILED_RECORDED',
      'paymentStatus', 'FAILED',
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00),
      'creditsAdded', 0
    );
  END IF;

  v_new_credit := COALESCE(v_profile.credit, 0) + v_payment.credits;
  v_new_balance := ROUND((v_new_credit::numeric / GREATEST(p_rate, 1)::numeric), 2);

  UPDATE public.payments
  SET status = 'paid',
      gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
      webhook_payload = COALESCE(p_webhook_payload, webhook_payload),
      webhook_verified_at = now()
  WHERE id = v_payment.id;

  UPDATE public.profiles
  SET credit = v_new_credit,
      balance = v_new_balance
  WHERE id = v_payment.user_id;

  INSERT INTO public.transactions (user_id, type, description, credit_delta, amount_usd)
  VALUES (
    v_payment.user_id,
    'topup',
    'Top up $' || TO_CHAR(v_payment.amount_usd, 'FM999999990.00') || ' (' || v_payment.method || ')',
    v_payment.credits,
    v_payment.amount_usd
  )
  RETURNING * INTO v_tx;

  INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
  VALUES (
    'payment_success',
    COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
    v_payment.user_id,
    'Verified payment ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' (+' || v_payment.credits || ' Credit).'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'alreadyProcessed', false,
    'code', 'CREDITED',
    'paymentStatus', 'PAID',
    'credit', v_new_credit,
    'balance', v_new_balance,
    'creditsAdded', v_payment.credits,
    'transaction', to_jsonb(v_tx)
  );
END;
$$;
