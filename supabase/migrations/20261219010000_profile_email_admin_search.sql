/*
# EDU Platform — Profile Email Sync & Admin Email Search RPC

1. Adds `email` column to `public.profiles` with a functional lowercase index `idx_profiles_email_lower`.
2. Backfills existing `public.profiles.email` from `auth.users.email`.
3. Updates `public.handle_new_user()` so future signups store the user's lowercase email automatically.
4. Creates `public.get_admin_users()` (`SECURITY DEFINER`) returning all profiles ordered newest-first with guaranteed non-null `email` joined from `auth.users`, restricted strictly to `public.is_admin()`.
*/

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email text;

CREATE INDEX IF NOT EXISTS idx_profiles_email_lower ON public.profiles (lower(email));

UPDATE public.profiles p
SET email = lower(u.email)
FROM auth.users u
WHERE p.id = u.id
  AND u.email IS NOT NULL
  AND (p.email IS NULL OR btrim(p.email) = '');

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    lower(NEW.email),
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'avatar_url'
  )
  ON CONFLICT (id) DO UPDATE SET
    email = COALESCE(EXCLUDED.email, public.profiles.email),
    full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name),
    avatar_url = COALESCE(NULLIF(EXCLUDED.avatar_url, ''), public.profiles.avatar_url);
  RETURN NEW;
END;
$$;

DROP FUNCTION IF EXISTS public.get_admin_users();
CREATE OR REPLACE FUNCTION public.get_admin_users()
RETURNS TABLE (
  id uuid,
  email text,
  full_name text,
  avatar_url text,
  plan text,
  role text,
  pro_expires_at timestamptz,
  pro_daily_limit integer,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Access denied: admin only';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    COALESCE(NULLIF(lower(p.email), ''), lower(u.email)) AS email,
    p.full_name,
    p.avatar_url,
    p.plan,
    p.role,
    p.pro_expires_at,
    p.pro_daily_limit,
    p.created_at
  FROM public.profiles p
  LEFT JOIN auth.users u ON u.id = p.id
  ORDER BY p.created_at DESC;
END;
$$;
