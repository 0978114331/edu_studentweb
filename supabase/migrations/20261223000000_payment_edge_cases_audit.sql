-- Idempotent additive migration for USD edge-case settlement (underpayment / overpayment review)
-- and Admin manual grant audit logging.
-- Safe to run multiple times in Supabase Dashboard -> SQL Editor.

-- 1. Admin audit log table for manual Pro & Credit adjustments
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  target_user_id text NOT NULL,
  target_email text,
  action text NOT NULL DEFAULT 'manual_grant',
  plan text,
  pro_expires_at timestamptz,
  credit_delta integer NOT NULL DEFAULT 0,
  preserve_usd boolean NOT NULL DEFAULT false,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created
  ON public.admin_audit_logs (created_at DESC);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view audit logs" ON public.admin_audit_logs;
CREATE POLICY "Admins can view audit logs"
  ON public.admin_audit_logs FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- 2. Expand admin_alerts.type check constraint if needed while preserving existing types
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.admin_alerts'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%payment_success%'
  LOOP
    EXECUTE format('ALTER TABLE public.admin_alerts DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.admin_alerts
    ADD CONSTRAINT admin_alerts_type_check
    CHECK (type IN (
      'payment_success',
      'payment_failed',
      'webhook_duplicate',
      'payment_partial',
      'payment_review',
      'admin_manual_grant'
    ));
END $$;

-- 3. Update settle_payment_atomic so underpayments remain pending (PARTIAL) and overpayments flag review (UNDER_REVIEW)
CREATE OR REPLACE FUNCTION public.settle_payment_atomic(
  p_tran_id text,
  p_verified_status text,
  p_paid_amount numeric,
  p_paid_currency text,
  p_gateway_ref text DEFAULT NULL,
  p_webhook_payload jsonb DEFAULT NULL,
  p_rate integer DEFAULT 20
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
  v_expected_amt numeric;
  v_paid_amt numeric;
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

  IF p_paid_amount IS NULL OR v_actual_currency <> v_expected_currency THEN
    UPDATE public.payments
    SET status = 'failed',
        gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
        webhook_payload = COALESCE(p_webhook_payload, jsonb_build_object('rejectedReason', 'currency_mismatch')),
        webhook_verified_at = now()
    WHERE id = v_payment.id;

    INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
    VALUES (
      'payment_failed',
      COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
      v_payment.user_id,
      'Payment ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' failed: currency mismatch.'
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

  v_expected_amt := CASE WHEN v_expected_currency = 'KHR' THEN ROUND(v_payment.amount_usd::numeric, 0) ELSE ROUND(v_payment.amount_usd::numeric, 2) END;
  v_paid_amt := CASE WHEN v_expected_currency = 'KHR' THEN ROUND(p_paid_amount::numeric, 0) ELSE ROUND(p_paid_amount::numeric, 2) END;

  -- Underpayment: keep pending, do not unlock
  IF (v_expected_currency = 'KHR' AND v_paid_amt < v_expected_amt - 100)
     OR (v_expected_currency <> 'KHR' AND v_paid_amt < v_expected_amt - 0.005) THEN
    UPDATE public.payments
    SET status = 'pending',
        gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
        webhook_payload = COALESCE(p_webhook_payload, jsonb_build_object('webhookStatus', 'partial_underpayment', 'paidAmount', v_paid_amt, 'expectedAmount', v_expected_amt)),
        webhook_verified_at = now()
    WHERE id = v_payment.id;

    INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
    VALUES (
      'payment_partial',
      COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
      v_payment.user_id,
      '[UNDERPAYMENT] ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' paid ' || v_paid_amt::text || ' of ' || v_expected_amt::text
    );

    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', false,
      'code', 'PENDING',
      'paymentStatus', 'PARTIAL',
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00),
      'creditsAdded', 0
    );
  END IF;

  -- Overpayment: keep pending and flag for Admin review
  IF (v_expected_currency = 'KHR' AND v_paid_amt > v_expected_amt + 100)
     OR (v_expected_currency <> 'KHR' AND v_paid_amt > v_expected_amt + 0.005) THEN
    UPDATE public.payments
    SET status = 'pending',
        gateway_ref = COALESCE(p_gateway_ref, gateway_ref),
        webhook_payload = COALESCE(p_webhook_payload, jsonb_build_object('webhookStatus', 'overpayment_review', 'paidAmount', v_paid_amt, 'expectedAmount', v_expected_amt)),
        webhook_verified_at = now()
    WHERE id = v_payment.id;

    INSERT INTO public.admin_alerts (type, payment_id, user_id, message)
    VALUES (
      'payment_review',
      COALESCE(v_payment.tran_id, v_payment.unique_payment_id),
      v_payment.user_id,
      '[OVERPAYMENT_REVIEW] ' || COALESCE(v_payment.tran_id, v_payment.unique_payment_id) || ' paid ' || v_paid_amt::text || ' vs ' || v_expected_amt::text
    );

    RETURN jsonb_build_object(
      'ok', true,
      'alreadyProcessed', false,
      'code', 'PENDING',
      'paymentStatus', 'UNDER_REVIEW',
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

REVOKE ALL ON FUNCTION public.settle_payment_atomic(text, text, numeric, text, text, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_payment_atomic(text, text, numeric, text, text, jsonb, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
