/*
# Fix edu_user_memories Default UUID for Cross-Device Account/Email Sync

Ensures edu_user_memories always generates a UUID primary key automatically even on instances
previously initialized with `id text PRIMARY KEY` (without DEFAULT).
*/

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'edu_user_memories'
      AND column_name = 'id'
      AND data_type = 'text'
  ) THEN
    ALTER TABLE public.edu_user_memories
      ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
  ELSIF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'edu_user_memories'
      AND column_name = 'id'
  ) THEN
    ALTER TABLE public.edu_user_memories
      ALTER COLUMN id SET DEFAULT gen_random_uuid();
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_edu_user_memories_user_tool
  ON public.edu_user_memories(user_id, tool_slug);
