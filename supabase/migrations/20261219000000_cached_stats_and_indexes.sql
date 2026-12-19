/*
# EDU Platform — High-Traffic Performance Indexes & Cached Public Site Stats

## Overview
1. Adds composite and descending indexes across core tables (`profiles`, `ai_tools`, `resources`, `edu_courses`, `usage_logs`, `purchases`) so sorting, analytics, and status queries stay fast as traffic grows.
2. Creates a singleton `public.site_stats_cache` table (readable by anon/authenticated).
3. Upgrades `public.get_site_stats()` with a 30-second TTL cache so repeated page views return cached metrics instead of executing full table counts on every load, while also counting live `courses` and `lessons` from `edu_courses`.
*/

CREATE INDEX IF NOT EXISTS idx_profiles_created_at ON public.profiles (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_role_plan ON public.profiles (role, plan);
CREATE INDEX IF NOT EXISTS idx_ai_tools_created_at ON public.ai_tools (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resources_created_at ON public.resources (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_edu_courses_created_at ON public.edu_courses (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_logs_tool_created ON public.usage_logs (tool_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_completed_status ON public.purchases (status, amount) WHERE status = 'completed';

CREATE TABLE IF NOT EXISTS public.site_stats_cache (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  tools integer NOT NULL DEFAULT 0,
  resources integer NOT NULL DEFAULT 0,
  courses integer NOT NULL DEFAULT 0,
  lessons integer NOT NULL DEFAULT 0,
  students integer NOT NULL DEFAULT 0,
  purchases integer NOT NULL DEFAULT 0,
  revenue numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.site_stats_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "site_stats_cache_public_read" ON public.site_stats_cache;
CREATE POLICY "site_stats_cache_public_read" ON public.site_stats_cache
  FOR SELECT TO anon, authenticated USING (true);

CREATE OR REPLACE FUNCTION public.get_site_stats()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cached_row public.site_stats_cache%ROWTYPE;
  v_tools integer;
  v_resources integer;
  v_courses integer;
  v_lessons integer;
  v_students integer;
  v_purchases integer;
  v_revenue numeric;
BEGIN
  SELECT * INTO cached_row FROM public.site_stats_cache WHERE id = 1;
  IF FOUND AND cached_row.updated_at > now() - interval '30 seconds' THEN
    RETURN jsonb_build_object(
      'tools', cached_row.tools,
      'resources', cached_row.resources,
      'courses', cached_row.courses,
      'lessons', cached_row.lessons,
      'students', cached_row.students,
      'purchases', cached_row.purchases,
      'revenue', cached_row.revenue,
      'cached_at', cached_row.updated_at
    );
  END IF;

  SELECT count(*)::integer INTO v_tools FROM public.ai_tools;
  SELECT count(*)::integer INTO v_resources FROM public.resources;
  SELECT
    count(*)::integer,
    coalesce(sum(CASE WHEN jsonb_typeof(lessons) = 'array' THEN jsonb_array_length(lessons) ELSE 0 END), 0)::integer
  INTO v_courses, v_lessons
  FROM public.edu_courses;
  SELECT count(*)::integer INTO v_students FROM public.profiles;
  SELECT count(*)::integer, coalesce(sum(amount), 0)
  INTO v_purchases, v_revenue
  FROM public.purchases WHERE status = 'completed';

  INSERT INTO public.site_stats_cache (id, tools, resources, courses, lessons, students, purchases, revenue, updated_at)
  VALUES (1, v_tools, v_resources, v_courses, v_lessons, v_students, v_purchases, v_revenue, now())
  ON CONFLICT (id) DO UPDATE SET
    tools = EXCLUDED.tools,
    resources = EXCLUDED.resources,
    courses = EXCLUDED.courses,
    lessons = EXCLUDED.lessons,
    students = EXCLUDED.students,
    purchases = EXCLUDED.purchases,
    revenue = EXCLUDED.revenue,
    updated_at = EXCLUDED.updated_at;

  RETURN jsonb_build_object(
    'tools', v_tools,
    'resources', v_resources,
    'courses', v_courses,
    'lessons', v_lessons,
    'students', v_students,
    'purchases', v_purchases,
    'revenue', v_revenue,
    'cached_at', now()
  );
END;
$$;
