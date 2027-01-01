-- Additive, non-destructive migration enforcing unique paid Bakong MD5 and transaction hash
-- so a single KHQR payment can never double-credit even under concurrent webhooks or polls.

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_paid_qr_md5_unique
  ON public.payments (qr_md5)
  WHERE qr_md5 IS NOT NULL AND status = 'paid';

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_paid_gateway_ref_unique
  ON public.payments (gateway_ref)
  WHERE gateway_ref IS NOT NULL AND status = 'paid';
