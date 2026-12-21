-- Idempotent additive migration ensuring public.payments matches KHQR create/status endpoints
-- and public.settle_payment_atomic is locked down to service_role with lowercase MD5 + 23505 handling.
-- Safe to run multiple times; does NOT drop, truncate, or reset existing data.

-- 1. Ensure public.payments table exists with the exact columns used by server/walletStore.ts
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  unique_payment_id text NOT NULL UNIQUE,
  tran_id text,
  amount_usd numeric(12,2) NOT NULL CHECK (amount_usd > 0),
  currency text NOT NULL DEFAULT 'USD',
  provider text NOT NULL DEFAULT 'bakong',
  qr_string text,
  checkout_url text,
  qr_md5 text,
  expires_at timestamptz,
  gateway_ref text,
  credits integer NOT NULL CHECK (credits > 0),
  method text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  webhook_payload jsonb,
  webhook_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Add any missing columns on older databases without altering existing data
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS tran_id text,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'bakong',
  ADD COLUMN IF NOT EXISTS qr_string text,
  ADD COLUMN IF NOT EXISTS checkout_url text,
  ADD COLUMN IF NOT EXISTS qr_md5 text,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS gateway_ref text,
  ADD COLUMN IF NOT EXISTS webhook_payload jsonb,
  ADD COLUMN IF NOT EXISTS webhook_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- 3. Backfill tran_id and normalize existing qr_md5 hashes to lowercase
UPDATE public.payments
SET tran_id = unique_payment_id
WHERE tran_id IS NULL OR BTRIM(tran_id) = '';

UPDATE public.payments
SET qr_md5 = LOWER(BTRIM(qr_md5))
WHERE qr_md5 IS NOT NULL AND qr_md5 <> LOWER(BTRIM(qr_md5));

-- 4. Ensure indexes & idempotency constraints exist
CREATE INDEX IF NOT EXISTS idx_payments_user_created
  ON public.payments (user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_tran_id_unique
  ON public.payments (tran_id);

CREATE INDEX IF NOT EXISTS idx_payments_qr_md5
  ON public.payments (qr_md5)
  WHERE qr_md5 IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_paid_qr_md5_unique
  ON public.payments (qr_md5)
  WHERE qr_md5 IS NOT NULL AND status = 'paid';

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_paid_gateway_ref_unique
  ON public.payments (gateway_ref)
  WHERE gateway_ref IS NOT NULL AND status = 'paid';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'payments_currency_check'
  ) THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_currency_check CHECK (currency IN ('USD', 'KHR'));
  END IF;
END $$;

-- 5. RLS: read-only for owner/admin; server inserts/updates require SUPABASE_SERVICE_ROLE_KEY
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own payments" ON public.payments;
CREATE POLICY "Users can view own payments"
  ON public.payments FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins can view all payments" ON public.payments;
CREATE POLICY "Admins can view all payments"
  ON public.payments FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- 6. Atomic idempotent settlement RPC (handles 23505 unique_violation, exact cent matching, lowercase MD5)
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
SET search_path = public
AS $$
DECLARE
  v_payment record;
  v_profile record;
  v_new_credit integer;
  v_new_balance numeric(12,2);
  v_expected_currency text;
  v_actual_currency text;
  v_tx record;
  v_lookup text := BTRIM(COALESCE(p_tran_id, ''));
BEGIN
  SELECT * INTO v_payment
  FROM public.payments
  WHERE tran_id = v_lookup
     OR unique_payment_id = v_lookup
     OR (qr_md5 IS NOT NULL AND qr_md5 = LOWER(v_lookup))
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

  IF v_payment.status IN ('paid', 'failed') THEN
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
     OR v_actual_currency <> v_expected_currency
     OR (v_expected_currency = 'KHR' AND ABS(ROUND(p_paid_amount::numeric, 0) - ROUND(v_payment.amount_usd::numeric, 0)) > 1)
     OR (v_expected_currency <> 'KHR' AND ABS(ROUND(p_paid_amount::numeric, 2) - ROUND(v_payment.amount_usd::numeric, 2)) > 0.005) THEN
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

  BEGIN
    UPDATE public.payments
    SET status = 'paid',
        gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
        webhook_payload = COALESCE(p_webhook_payload, webhook_payload),
        webhook_verified_at = now()
    WHERE id = v_payment.id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', true,
      'code', 'DUPLICATE_BLOCKED',
      'paymentStatus', 'PAID',
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00),
      'creditsAdded', 0
    );
  END;

  UPDATE public.profiles
  SET credit = v_new_credit,
      balance = v_new_balance
  WHERE id = v_payment.user_id;

  INSERT INTO public.transactions (user_id, type, description, credit_delta, amount_usd)
  VALUES (
    v_payment.user_id,
    'topup',
    'Top up ' ||
      CASE
        WHEN v_expected_currency = 'KHR' THEN TO_CHAR(v_payment.amount_usd, 'FM999999990') || ' KHR'
        ELSE '$' || TO_CHAR(v_payment.amount_usd, 'FM999999990.00')
      END || ' (' || v_payment.method || ')',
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

-- Restrict atomic settlement RPC strictly to server-side service_role
REVOKE ALL ON FUNCTION public.settle_payment_atomic(text, text, numeric, text, text, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_payment_atomic(text, text, numeric, text, text, jsonb, integer) TO service_role;

-- Refresh PostgREST schema cache so newly added columns/functions are visible immediately
NOTIFY pgrst, 'reload schema';
