-- Strictly additive distributed API rate-limiting store for serverless & Express backends.
-- Protects sensitive endpoints (auth, payments, AI, admin, public forms) across Vercel isolates.

CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  bucket_key text PRIMARY KEY,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_api_rate_limits_updated_at
  ON public.api_rate_limits (updated_at);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.api_rate_limits TO service_role;

CREATE OR REPLACE FUNCTION public.check_api_rate_limit(
  p_bucket_key text,
  p_window_ms integer,
  p_max_requests integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_window interval := make_interval(secs => GREATEST(1, COALESCE(p_window_ms, 60000)) / 1000.0);
  v_max integer := GREATEST(1, COALESCE(p_max_requests, 60));
  v_row public.api_rate_limits%ROWTYPE;
  v_allowed boolean := true;
  v_remaining integer := 0;
  v_reset_sec integer := GREATEST(1, CEIL(GREATEST(1, COALESCE(p_window_ms, 60000)) / 1000.0)::integer);
BEGIN
  IF p_bucket_key IS NULL OR length(trim(p_bucket_key)) = 0 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'reset_after_sec', v_reset_sec,
      'count', v_max
    );
  END IF;

  INSERT INTO public.api_rate_limits AS rl (bucket_key, window_started_at, request_count, updated_at)
  VALUES (p_bucket_key, v_now, 1, v_now)
  ON CONFLICT (bucket_key) DO UPDATE
  SET
    window_started_at = CASE
      WHEN rl.window_started_at + v_window <= v_now THEN v_now
      ELSE rl.window_started_at
    END,
    request_count = CASE
      WHEN rl.window_started_at + v_window <= v_now THEN 1
      WHEN rl.request_count < v_max THEN rl.request_count + 1
      ELSE rl.request_count
    END,
    updated_at = v_now
  RETURNING * INTO v_row;

  IF v_row.window_started_at = v_now AND v_row.request_count = 1 THEN
    v_allowed := true;
    v_remaining := GREATEST(0, v_max - 1);
  ELSIF v_row.request_count >= v_max AND v_row.updated_at = v_now THEN
    -- Determine whether this call actually incremented into the last allowed slot or was capped
    -- Re-check strictly by comparing request_count with v_max after window check
    v_allowed := (v_row.request_count <= v_max);
    v_remaining := GREATEST(0, v_max - v_row.request_count);
    v_reset_sec := GREATEST(1, CEIL(EXTRACT(EPOCH FROM ((v_row.window_started_at + v_window) - v_now)))::integer);
  ELSE
    v_allowed := true;
    v_remaining := GREATEST(0, v_max - v_row.request_count);
    v_reset_sec := GREATEST(1, CEIL(EXTRACT(EPOCH FROM ((v_row.window_started_at + v_window) - v_now)))::integer);
  END IF;

  -- Lightweight probabilistic cleanup of expired buckets (> 2 hours old)
  IF random() < 0.01 THEN
    DELETE FROM public.api_rate_limits
    WHERE updated_at < (v_now - interval '2 hours');
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'remaining', v_remaining,
    'reset_after_sec', v_reset_sec,
    'count', v_row.request_count
  );
END;
$$;

-- Fix: use a two-step UPSERT/check so requests at count == v_max are blocked accurately on the (v_max + 1)th request.
CREATE OR REPLACE FUNCTION public.check_api_rate_limit(
  p_bucket_key text,
  p_window_ms integer,
  p_max_requests integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_window interval := make_interval(secs => GREATEST(1, COALESCE(p_window_ms, 60000)) / 1000.0);
  v_max integer := GREATEST(1, COALESCE(p_max_requests, 60));
  v_row public.api_rate_limits%ROWTYPE;
  v_allowed boolean := true;
  v_remaining integer := 0;
  v_reset_sec integer := GREATEST(1, CEIL(GREATEST(1, COALESCE(p_window_ms, 60000)) / 1000.0)::integer);
BEGIN
  IF p_bucket_key IS NULL OR length(trim(p_bucket_key)) = 0 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'reset_after_sec', v_reset_sec,
      'count', v_max
    );
  END IF;

  INSERT INTO public.api_rate_limits (bucket_key, window_started_at, request_count, updated_at)
  VALUES (p_bucket_key, v_now, 0, v_now)
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT * INTO v_row
  FROM public.api_rate_limits
  WHERE bucket_key = p_bucket_key
  FOR UPDATE;

  IF v_row.window_started_at + v_window <= v_now THEN
    UPDATE public.api_rate_limits
    SET window_started_at = v_now,
        request_count = 1,
        updated_at = v_now
    WHERE bucket_key = p_bucket_key
    RETURNING * INTO v_row;

    v_allowed := true;
    v_remaining := GREATEST(0, v_max - 1);
  ELSIF v_row.request_count >= v_max THEN
    UPDATE public.api_rate_limits
    SET updated_at = v_now
    WHERE bucket_key = p_bucket_key;

    v_allowed := false;
    v_remaining := 0;
    v_reset_sec := GREATEST(1, CEIL(EXTRACT(EPOCH FROM ((v_row.window_started_at + v_window) - v_now)))::integer);
  ELSE
    UPDATE public.api_rate_limits
    SET request_count = v_row.request_count + 1,
        updated_at = v_now
    WHERE bucket_key = p_bucket_key
    RETURNING * INTO v_row;

    v_allowed := true;
    v_remaining := GREATEST(0, v_max - v_row.request_count);
    v_reset_sec := GREATEST(1, CEIL(EXTRACT(EPOCH FROM ((v_row.window_started_at + v_window) - v_now)))::integer);
  END IF;

  IF random() < 0.01 THEN
    DELETE FROM public.api_rate_limits
    WHERE updated_at < (v_now - interval '2 hours');
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'remaining', v_remaining,
    'reset_after_sec', v_reset_sec,
    'count', v_row.request_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_api_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_api_rate_limit(text, integer, integer) TO service_role;
