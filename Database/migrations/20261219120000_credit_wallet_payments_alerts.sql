-- Additive, non-destructive migration for Credit Wallet, Payments, Verified Webhooks, and Admin Alerts.
-- Safe to run multiple times; does NOT drop, reset, or overwrite existing tables or data.

-- 1. Extend public.profiles with wallet & preference columns (additive ALTER TABLE)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS credit integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS balance numeric(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'km',
  ADD COLUMN IF NOT EXISTS theme text NOT NULL DEFAULT 'dark',
  ADD COLUMN IF NOT EXISTS notifications_enabled boolean NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_language_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_language_check CHECK (language IN ('km', 'en'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_theme_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_theme_check CHECK (theme IN ('dark', 'light'));
  END IF;
END $$;

-- 2. Credit transactions ledger
CREATE TABLE IF NOT EXISTS public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('topup', 'tool_use', 'admin_adjust')),
  description text NOT NULL,
  credit_delta integer NOT NULL,
  amount_usd numeric(12,2),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_created
  ON public.transactions (user_id, created_at DESC);

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own transactions" ON public.transactions;
CREATE POLICY "Users can view own transactions"
  ON public.transactions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Admins can view all transactions" ON public.transactions;
CREATE POLICY "Admins can view all transactions"
  ON public.transactions FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- 3. Authoritative server tools table (for credit cost lookup)
CREATE TABLE IF NOT EXISTS public.tools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_pro boolean NOT NULL DEFAULT false,
  cost integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.tools ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view active tools" ON public.tools;
CREATE POLICY "Anyone can view active tools"
  ON public.tools FOR SELECT
  USING (active = true);

INSERT INTO public.tools (slug, name, description, is_pro, cost, active)
VALUES
  ('ai-writing', 'AI Writing', 'Generate essays, articles, and creative content with AI.', false, 0, true),
  ('ai-translator', 'AI Translator', 'Translate text between dozens of languages instantly.', false, 0, true),
  ('ai-grammar-checker', 'AI Grammar Checker', 'Fix grammar, spelling, and style in your writing.', false, 0, true),
  ('ai-resume-builder', 'AI Resume Builder', 'Craft a polished resume with AI guidance.', false, 0, true),
  ('ai-programming', 'AI Programming Assistant', 'Get help writing and debugging code.', false, 0, true),
  ('ai-coding-helper', 'AI Coding Helper', 'Explain snippets and suggest improvements.', false, 0, true),
  ('ai-chat', 'AI Chat Assistant', 'Conversational AI for any question.', false, 0, true),
  ('ai-math-solver', 'AI Math Solver', 'Solve equations and explain steps.', false, 0, true),
  ('ai-quiz-generator', 'AI Quiz Generator', 'Create quizzes from any topic.', false, 0, true),
  ('ai-flashcards', 'AI Flashcard Generator', 'Turn notes into study flashcards.', false, 0, true),
  ('ai-voice-report', 'AI Voice Report Summarizer', 'Transcribe and summarize voice audio into clean reports.', false, 0, true),
  ('photo-studio', '4x6 AI Photo Studio', 'Create 4x6 ID photos with AI background removal and outfits.', false, 0, true),
  ('ai-pdf-reader', 'AI PDF Reader', 'Extract and understand content from PDF documents.', true, 10, true),
  ('ai-doc-summarizer', 'AI Document Summarizer', 'Summarize long documents into key points.', true, 10, true),
  ('ai-image-generator', 'AI Image Generator', 'Create stunning images from text prompts.', true, 20, true),
  ('ai-logo-generator', 'AI Logo Generator', 'Design professional logos in seconds.', true, 20, true),
  ('ai-presentation', 'AI Presentation Generator', 'Build slide decks from a topic outline.', true, 15, true),
  ('ai-research', 'AI Research Assistant', 'Find and organize research sources.', true, 10, true)
ON CONFLICT (slug) DO NOTHING;

-- 4. Payments table (pending -> paid/failed via verified idempotent webhook)
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  unique_payment_id text NOT NULL UNIQUE,
  amount_usd numeric(12,2) NOT NULL CHECK (amount_usd > 0),
  credits integer NOT NULL CHECK (credits > 0),
  method text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  webhook_payload jsonb,
  webhook_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_user_created
  ON public.payments (user_id, created_at DESC);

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

-- 5. Admin alerts table (payment_success, payment_failed, webhook_duplicate)
CREATE TABLE IF NOT EXISTS public.admin_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type text NOT NULL CHECK (type IN ('payment_success', 'payment_failed', 'webhook_duplicate')),
  payment_id text NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  message text NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_alerts_created
  ON public.admin_alerts (created_at DESC);

ALTER TABLE public.admin_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can view admin alerts" ON public.admin_alerts;
CREATE POLICY "Admins can view admin alerts"
  ON public.admin_alerts FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

DROP POLICY IF EXISTS "Admins can update admin alerts" ON public.admin_alerts;
CREATE POLICY "Admins can update admin alerts"
  ON public.admin_alerts FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- 6. Atomic Pro Tool Deduction RPC (server/service-role or authenticated user)
CREATE OR REPLACE FUNCTION public.use_pro_tool_atomic(
  p_user_id uuid,
  p_tool_slug text,
  p_rate integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_tool record;
  v_profile record;
  v_new_credit integer;
  v_new_balance numeric(12,2);
  v_tx record;
BEGIN
  SELECT * INTO v_tool
  FROM public.tools
  WHERE slug = p_tool_slug AND active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'TOOL_NOT_FOUND');
  END IF;

  IF NOT v_tool.is_pro OR v_tool.cost <= 0 THEN
    SELECT credit, balance INTO v_profile FROM public.profiles WHERE id = p_user_id;
    RETURN jsonb_build_object(
      'ok', true,
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00),
      'charged', 0
    );
  END IF;

  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'USER_NOT_FOUND');
  END IF;

  IF COALESCE(v_profile.credit, 0) < v_tool.cost THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INSUFFICIENT_CREDIT',
      'required', v_tool.cost,
      'credit', COALESCE(v_profile.credit, 0),
      'balance', COALESCE(v_profile.balance, 0.00)
    );
  END IF;

  v_new_credit := v_profile.credit - v_tool.cost;
  v_new_balance := ROUND((v_new_credit::numeric / GREATEST(p_rate, 1)::numeric), 2);

  UPDATE public.profiles
  SET credit = v_new_credit,
      balance = v_new_balance
  WHERE id = p_user_id;

  INSERT INTO public.transactions (user_id, type, description, credit_delta, amount_usd)
  VALUES (p_user_id, 'tool_use', 'Used ' || v_tool.name, -v_tool.cost, NULL)
  RETURNING * INTO v_tx;

  RETURN jsonb_build_object(
    'ok', true,
    'credit', v_new_credit,
    'balance', v_new_balance,
    'charged', v_tool.cost,
    'transaction', to_jsonb(v_tx)
  );
END;
$$;
