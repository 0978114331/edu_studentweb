-- Step 1 (Egress Optimization): Enable Supabase Realtime publication on payment & alert tables.
-- Keeps all existing RLS policies intact so clients only receive rows allowed by RLS.
-- Safe and idempotent to re-run multiple times.

DO $$
DECLARE
  tbl text;
  target_tables text[] := ARRAY['payments', 'admin_alerts', 'manual_verification_cases', 'profiles'];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY target_tables LOOP
      IF to_regclass('public.' || tbl) IS NOT NULL
         AND NOT EXISTS (
           SELECT 1
           FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = tbl
         ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
      END IF;
    END LOOP;
  END IF;
END
$$;
