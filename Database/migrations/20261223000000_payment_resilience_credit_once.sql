-- Resilient QR Payment Fallback, Idempotent credit_once, and Manual Verification Cases
-- Strictly additive & idempotent migration (safe to re-run in Supabase SQL Editor).

-- 1. Extend public.payments with verification tracking & reconciliation columns
ALTER TABLE IF EXISTS public.payments
  ADD COLUMN IF NOT EXISTS verified_by text,
  ADD COLUMN IF NOT EXISTS event_id text,
  ADD COLUMN IF NOT EXISTS reference_code text,
  ADD COLUMN IF NOT EXISTS manual_case_id text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Backfill updated_at for existing rows if null
UPDATE public.payments
SET updated_at = COALESCE(updated_at, webhook_verified_at, created_at, now())
WHERE updated_at IS NULL;

-- Extend status CHECK constraint to allow verifying_manual, credited, expired
-- while keeping legacy lowercase values (pending, paid, failed) valid.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'payments'
      AND c.conname = 'payments_status_check'
  ) THEN
    ALTER TABLE public.payments DROP CONSTRAINT payments_status_check;
  END IF;

  IF to_regclass('public.payments') IS NOT NULL THEN
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_status_check
      CHECK (
        status IN (
          'pending',
          'verifying_manual',
          'paid',
          'credited',
          'failed',
          'expired'
        )
      );
  END IF;
END
$$;

-- Enforce idempotency / uniqueness on provider+reference_code and event_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_provider_reference_code_unique
  ON public.payments (provider, LOWER(reference_code))
  WHERE reference_code IS NOT NULL AND reference_code <> '' AND status IN ('paid', 'credited');

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_event_id_unique
  ON public.payments (event_id)
  WHERE event_id IS NOT NULL AND event_id <> '';

CREATE INDEX IF NOT EXISTS idx_payments_reconcile_status_created
  ON public.payments (status, created_at DESC)
  WHERE status IN ('pending', 'verifying_manual');

-- 2. Webhook / Verification Event Idempotency Ledger
CREATE TABLE IF NOT EXISTS public.payment_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'bakong',
  event_id text NOT NULL,
  tran_id text,
  reference_code text,
  status text NOT NULL DEFAULT 'processed',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_webhook_events_provider_event_unique
  ON public.payment_webhook_events (provider, event_id);

ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.payment_webhook_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.payment_webhook_events TO service_role;

-- 3. Manual Verification Cases table
CREATE TABLE IF NOT EXISTS public.manual_verification_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id text NOT NULL UNIQUE,
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  tran_id text NOT NULL,
  user_id uuid NOT NULL,
  provider text NOT NULL DEFAULT 'bakong',
  reference_code text,
  receipt_url text,
  receipt_mime text,
  receipt_size integer,
  notes text,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'approved', 'rejected')),
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_manual_cases_provider_ref_unique
  ON public.manual_verification_cases (provider, LOWER(reference_code))
  WHERE reference_code IS NOT NULL AND reference_code <> '' AND status <> 'rejected';

CREATE INDEX IF NOT EXISTS idx_manual_cases_tran_id
  ON public.manual_verification_cases (tran_id);

CREATE INDEX IF NOT EXISTS idx_manual_cases_user_id
  ON public.manual_verification_cases (user_id, created_at DESC);

ALTER TABLE public.manual_verification_cases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own manual verification cases" ON public.manual_verification_cases;
CREATE POLICY "Users read own manual verification cases"
  ON public.manual_verification_cases
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON TABLE public.manual_verification_cases FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.manual_verification_cases TO authenticated;
GRANT ALL ON TABLE public.manual_verification_cases TO service_role;

-- 4. Atomic, idempotent credit_once(...) RPC with FOR UPDATE row locking
-- Guarantees webhooks, active verify, manual verification, admin approval,
-- and background reconciliation can never double-credit a user.
CREATE OR REPLACE FUNCTION public.credit_once(
  p_tran_id text,
  p_verified_status text,
  p_paid_amount numeric,
  p_paid_currency text,
  p_gateway_ref text DEFAULT NULL,
  p_webhook_payload jsonb DEFAULT NULL,
  p_rate integer DEFAULT 20,
  p_verified_by text DEFAULT 'WEBHOOK',
  p_event_id text DEFAULT NULL,
  p_reference_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_profile record;
  v_expected_currency text;
  v_actual_currency text;
  v_new_credit integer;
  v_new_balance numeric(12, 2);
  v_tx record;
  v_lookup text := BTRIM(COALESCE(p_tran_id, ''));
  v_provider text;
  v_clean_event_id text := NULLIF(BTRIM(COALESCE(p_event_id, '')), '');
  v_clean_ref_code text := NULLIF(BTRIM(COALESCE(p_reference_code, p_gateway_ref, '')), '');
  v_verified_by text := COALESCE(NULLIF(UPPER(BTRIM(COALESCE(p_verified_by, ''))), ''), 'WEBHOOK');
BEGIN
  -- Lock target payment row first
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

  v_provider := LOWER(COALESCE(v_payment.provider, 'bakong'));

  -- Lock user profile row before checking/updating balance
  SELECT credit, balance INTO v_profile
  FROM public.profiles
  WHERE id = v_payment.user_id
  FOR UPDATE;

  -- Check event_id idempotency before anything else
  IF v_clean_event_id IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.payment_webhook_events
      WHERE provider = v_provider AND event_id = v_clean_event_id
    ) THEN
      RETURN jsonb_build_object(
        'ok', true,
        'alreadyProcessed', true,
        'code', 'DUPLICATE_BLOCKED',
        'paymentStatus', UPPER(v_payment.status),
        'verifiedBy', v_payment.verified_by,
        'credit', COALESCE(v_profile.credit, 0),
        'balance', COALESCE(v_profile.balance, 0.00),
        'creditsAdded', 0
      );
    END IF;
  END IF;

  -- Already terminal (paid / credited / failed) -> return idempotent success
  IF v_payment.status IN ('paid', 'credited', 'failed') THEN
    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', true,
      'code', 'DUPLICATE_BLOCKED',
      'paymentStatus', CASE WHEN v_payment.status IN ('paid', 'credited') THEN 'CREDITED' ELSE 'FAILED' END,
      'verifiedBy', v_payment.verified_by,
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00),
      'creditsAdded', 0
    );
  END IF;

  -- Handle explicit FAILED outcome
  IF UPPER(COALESCE(p_verified_status, '')) = 'FAILED' THEN
    UPDATE public.payments
    SET status = 'failed',
        verified_by = v_verified_by,
        event_id = COALESCE(v_clean_event_id, event_id),
        reference_code = COALESCE(v_clean_ref_code, reference_code),
        gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
        webhook_payload = COALESCE(p_webhook_payload, webhook_payload),
        webhook_verified_at = now(),
        updated_at = now()
    WHERE id = v_payment.id;

    IF v_clean_event_id IS NOT NULL THEN
      INSERT INTO public.payment_webhook_events (provider, event_id, tran_id, reference_code, status)
      VALUES (v_provider, v_clean_event_id, COALESCE(v_payment.tran_id, v_payment.unique_payment_id), v_clean_ref_code, 'failed')
      ON CONFLICT (provider, event_id) DO NOTHING;
    END IF;

    INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
    VALUES (
      'payment_failed',
      COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
      v_payment.user_id,
      'Payment ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' failed verification (' || v_verified_by || ').'
    );

    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', false,
      'code', 'FAILED_RECORDED',
      'paymentStatus', 'FAILED',
      'verifiedBy', v_verified_by,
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
        verified_by = v_verified_by,
        gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
        webhook_payload = COALESCE(p_webhook_payload, jsonb_build_object('rejectedReason', 'amount_or_currency_mismatch')),
        webhook_verified_at = now(),
        updated_at = now()
    WHERE id = v_payment.id;

    INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
    VALUES (
      'payment_failed',
      COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
      v_payment.user_id,
      'Payment ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' failed: amount/currency mismatch (' || v_verified_by || ').'
    );

    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', false,
      'code', 'FAILED_RECORDED',
      'paymentStatus', 'FAILED',
      'verifiedBy', v_verified_by,
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00),
      'creditsAdded', 0
    );
  END IF;

  v_new_credit := COALESCE(v_profile.credit, 0) + v_payment.credits;
  v_new_balance := ROUND((v_new_credit::numeric / GREATEST(p_rate, 1)::numeric), 2);

  BEGIN
    -- Record event_id uniquely before crediting
    IF v_clean_event_id IS NOT NULL THEN
      INSERT INTO public.payment_webhook_events (provider, event_id, tran_id, reference_code, status)
      VALUES (v_provider, v_clean_event_id, COALESCE(v_payment.tran_id, v_payment.unique_payment_id), v_clean_ref_code, 'credited');
    END IF;

    -- Transition to 'paid' (legacy compatible) while tracking verified_by & reference_code.
    -- Partial unique indexes guard qr_md5, gateway_ref, event_id, and (provider, reference_code).
    UPDATE public.payments
    SET status = 'paid',
        verified_by = v_verified_by,
        event_id = COALESCE(v_clean_event_id, event_id),
        reference_code = COALESCE(v_clean_ref_code, reference_code),
        gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
        webhook_payload = COALESCE(p_webhook_payload, webhook_payload),
        webhook_verified_at = now(),
        updated_at = now()
    WHERE id = v_payment.id
      AND status IN ('pending', 'verifying_manual', 'expired');

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'ok', true,
        'alreadyProcessed', true,
        'code', 'DUPLICATE_BLOCKED',
        'paymentStatus', 'CREDITED',
        'verifiedBy', v_payment.verified_by,
        'credit', COALESCE(v_profile.credit, 0),
        'balance', COALESCE(v_profile.balance, 0.00),
        'creditsAdded', 0
      );
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', true,
      'code', 'DUPLICATE_BLOCKED',
      'paymentStatus', 'CREDITED',
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00),
      'creditsAdded', 0
    );
  END;

  UPDATE public.profiles
  SET credit = v_new_credit,
      balance = v_new_balance
  WHERE id = v_payment.user_id;

  -- Close any open manual verification case for this payment
  UPDATE public.manual_verification_cases
  SET status = 'approved',
      reviewed_by = v_verified_by,
      reviewed_at = now(),
      updated_at = now()
  WHERE tran_id = COALESCE(v_payment.tran_id, v_payment.unique_payment_id)
    AND status = 'open';

  INSERT INTO public.transactions (user_id, type, description, credit_delta, amount_usd)
  VALUES (
    v_payment.user_id,
    'topup',
    'Top up ' ||
      CASE
        WHEN v_expected_currency = 'KHR' THEN TO_CHAR(v_payment.amount_usd, 'FM999999990') || ' KHR'
        ELSE '$' || TO_CHAR(v_payment.amount_usd, 'FM999999990.00')
      END || ' (' || v_payment.method || ' · ' || v_verified_by || ')',
    v_payment.credits,
    v_payment.amount_usd
  )
  RETURNING * INTO v_tx;

  INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
  VALUES (
    'payment_success',
    COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
    v_payment.user_id,
    'Verified payment ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' (+' || v_payment.credits || ' Credit) via ' || v_verified_by || '.'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'alreadyProcessed', false,
    'code', 'CREDITED',
    'paymentStatus', 'CREDITED',
    'verifiedBy', v_verified_by,
    'credit', v_new_credit,
    'balance', v_new_balance,
    'creditsAdded', v_payment.credits,
    'transaction', to_jsonb(v_tx)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.credit_once(text, text, numeric, text, text, jsonb, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_once(text, text, numeric, text, text, jsonb, integer, text, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
