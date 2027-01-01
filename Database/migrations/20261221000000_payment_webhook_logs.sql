-- Additive, non-destructive migration for Payment Webhook Audit Logs.
-- Safe to run multiple times; does NOT drop, reset, or alter existing tables or data.

CREATE TABLE IF NOT EXISTS public.payment_webhook_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'payway',
  tran_id text,
  event_type text NOT NULL DEFAULT 'webhook',
  signature_valid boolean,
  outcome text NOT NULL DEFAULT 'received',
  http_status integer,
  sanitized_payload jsonb,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_logs_created
  ON public.payment_webhook_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_webhook_logs_tran_id_created
  ON public.payment_webhook_logs (tran_id, created_at DESC)
  WHERE tran_id IS NOT NULL;

ALTER TABLE public.payment_webhook_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view payment webhook logs" ON public.payment_webhook_logs;
CREATE POLICY "Admins can view payment webhook logs"
  ON public.payment_webhook_logs FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );
