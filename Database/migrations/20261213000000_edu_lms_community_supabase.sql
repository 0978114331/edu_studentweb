/*
# EDU Platform — Complete LMS, Community, Teacher Role & Banner/Footer CMS Migration

## Overview
1. Allows `profiles.role` to accept `'teacher'` alongside `'user'` and `'admin'`, and adds `public.is_teacher_or_admin()`.
2. Idempotently ensures `ai-voice-report` exists in `ai_tools`.
3. Creates `edu_courses` for persisting courses, lessons, and quizzes to Supabase.
4. Creates `edu_community_posts` for persisting community discussions, likes, comments, saves, and moderation status to Supabase.
5. Seeds editable `banner` and `footer` copy rows into `site_content` for Admin CMS management.
*/

-- 1. Upgrade profiles.role constraint to support 'teacher'
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('user', 'teacher', 'admin'));

CREATE OR REPLACE FUNCTION public.is_teacher_or_admin()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('teacher', 'admin')
  );
$$;

-- 2. Idempotent seed of AI Voice Report Summarizer
INSERT INTO ai_tools (name, slug, description, icon, category, is_pro, usage_limit_free, price, rating, reviews_count)
VALUES (
  'AI Voice Report Summarizer',
  'ai-voice-report',
  'Record or upload voice audio to transcribe and summarize into clean structured reports.',
  'Mic',
  'Audio',
  false,
  10,
  0,
  4.9,
  145
)
ON CONFLICT (slug) DO NOTHING;

-- 3. edu_courses table for Admin & Teacher LMS management
CREATE TABLE IF NOT EXISTS edu_courses (
  id text PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  subject text NOT NULL,
  grade_level integer,
  level text NOT NULL DEFAULT 'Beginner' CHECK (level IN ('Beginner', 'Intermediate', 'Advanced')),
  title_en text NOT NULL,
  title_km text NOT NULL,
  description_en text NOT NULL DEFAULT '',
  description_km text NOT NULL DEFAULT '',
  cover_url text,
  teacher_id text NOT NULL,
  teacher_name text NOT NULL,
  is_premium boolean NOT NULL DEFAULT false,
  featured boolean NOT NULL DEFAULT false,
  rating numeric NOT NULL DEFAULT 5.0,
  enrolled_count integer NOT NULL DEFAULT 0,
  lessons jsonb NOT NULL DEFAULT '[]'::jsonb,
  quiz jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE edu_courses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "edu_courses_read" ON edu_courses;
CREATE POLICY "edu_courses_read" ON edu_courses FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "edu_courses_write_insert" ON edu_courses;
CREATE POLICY "edu_courses_write_insert" ON edu_courses FOR INSERT
  TO authenticated WITH CHECK (public.is_teacher_or_admin());

DROP POLICY IF EXISTS "edu_courses_write_update" ON edu_courses;
CREATE POLICY "edu_courses_write_update" ON edu_courses FOR UPDATE
  TO authenticated
  USING (public.is_admin() OR (public.is_teacher_or_admin() AND teacher_id = auth.uid()::text))
  WITH CHECK (public.is_admin() OR (public.is_teacher_or_admin() AND teacher_id = auth.uid()::text));

DROP POLICY IF EXISTS "edu_courses_write_delete" ON edu_courses;
CREATE POLICY "edu_courses_write_delete" ON edu_courses FOR DELETE
  TO authenticated
  USING (public.is_admin() OR (public.is_teacher_or_admin() AND teacher_id = auth.uid()::text));

CREATE INDEX IF NOT EXISTS idx_edu_courses_subject ON edu_courses(subject);

-- 4. edu_community_posts table for community discussions & moderation
CREATE TABLE IF NOT EXISTS edu_community_posts (
  id text PRIMARY KEY,
  author_id text NOT NULL,
  author_name text NOT NULL,
  author_role text NOT NULL DEFAULT 'user',
  type text NOT NULL DEFAULT 'question' CHECK (type IN ('question', 'knowledge', 'resource')),
  subject text NOT NULL DEFAULT 'general',
  title text NOT NULL,
  title_km text,
  content text NOT NULL,
  content_km text,
  likes jsonb NOT NULL DEFAULT '[]'::jsonb,
  saved_by jsonb NOT NULL DEFAULT '[]'::jsonb,
  comments jsonb NOT NULL DEFAULT '[]'::jsonb,
  reports_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE edu_community_posts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "edu_community_posts_read" ON edu_community_posts;
CREATE POLICY "edu_community_posts_read" ON edu_community_posts FOR SELECT
  TO anon, authenticated
  USING (status = 'active' OR public.is_admin() OR author_id = auth.uid()::text);

DROP POLICY IF EXISTS "edu_community_posts_insert" ON edu_community_posts;
CREATE POLICY "edu_community_posts_insert" ON edu_community_posts FOR INSERT
  TO authenticated WITH CHECK (auth.uid()::text = author_id OR public.is_admin());

DROP POLICY IF EXISTS "edu_community_posts_update" ON edu_community_posts;
CREATE POLICY "edu_community_posts_update" ON edu_community_posts FOR UPDATE
  TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "edu_community_posts_delete" ON edu_community_posts;
CREATE POLICY "edu_community_posts_delete" ON edu_community_posts FOR DELETE
  TO authenticated USING (public.is_admin() OR author_id = auth.uid()::text);

CREATE INDEX IF NOT EXISTS idx_edu_community_posts_created ON edu_community_posts(created_at DESC);

-- 5. Admin Analytics SELECT policies on usage_logs & purchases
DROP POLICY IF EXISTS "usage_logs_admin_select" ON usage_logs;
CREATE POLICY "usage_logs_admin_select" ON usage_logs FOR SELECT
  TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "purchases_admin_select" ON purchases;
CREATE POLICY "purchases_admin_select" ON purchases FOR SELECT
  TO authenticated USING (public.is_admin());

-- 6. Seed editable Banner, Footer & Student Dashboard CMS copy into site_content
INSERT INTO site_content (section, key, value_en, value_km) VALUES
('banner', 'title', 'Learn with EDU. Grow Every Day.', 'រៀនជាមួយ EDU អភិវឌ្ឍជំនាញជារៀងរាល់ថ្ងៃ'),
('banner', 'subtitle', 'Smart AI Learning Platform for Students & Teachers', 'វេទិកាសិក្សា AI ដ៏ឆ្លាតវៃសម្រាប់សិស្ស និងគ្រូបង្រៀន'),
('footer', 'tagline', 'Smart AI education platform helping students study faster with bilingual tools, courses, and an interactive tutor.', 'វេទិកាអប់រំ AI ដ៏ឆ្លាតវៃ ជួយសិស្សរៀនលឿនជាងមុនជាមួយឧបករណ៍ វគ្គសិក្សា និងគ្រូជំនួយ AI ពីរភាសា។'),
('footer', 'rights', 'All rights reserved.', 'រក្សាសិទ្ធិគ្រប់យ៉ាង។'),
('footer', 'built', 'Built for Khmer & Global Learners', 'បង្កើតឡើងសម្រាប់អ្នកសិក្សាខ្មែរ និងសកល'),
('dashboard', 'welcome', 'Welcome back', 'សូមស្វាគមន៍ត្រឡប់មកវិញ'),
('dashboard', 'noticeTitle', 'New Study Sprint Open', 'ដំណឹងថ្មី៖ វគ្គត្រៀមប្រឡងជាមួយ AI បានបើកហើយ'),
('dashboard', 'noticeBody', 'Try AI Math Solver, Voice Report, or Grade 12 courses right from your dashboard.', 'សាកល្បងដោះស្រាយលំហាត់គណិត សង្ខេបសំឡេង ឬរៀនមេរៀនថ្នាក់ទី១២ ដោយផ្ទាល់ពីផ្ទាំងរបស់អ្នក។'),
('dashboard', 'upgradeBanner', 'Unlock unlimited AI', 'ដោះសោការប្រើប្រាស់ AI ឥតដែនកំណត់'),
('dashboard', 'upgradeDesc', 'Upgrade to Pro for unlimited usage, premium tools, and priority support.', 'អាន់គ្រេតទៅ Pro ដើម្បីប្រើឧបករណ៍ AI ពិសេសទាំងអស់ និងគាំទ្រអាទិភាព។')
ON CONFLICT (section, key) DO NOTHING;

-- 7. Seed 4x6 AI Photo Studio in ai_tools for Admin limit management & analytics
INSERT INTO ai_tools (name, slug, description, icon, category, is_pro, usage_limit_free, price, rating, reviews_count)
VALUES (
  '4x6 AI Photo Studio',
  'photo-studio',
  'Create 4x6 ID photos with AI background removal, outfits, eyeglasses, and print sheets.',
  'Camera',
  'Photo',
  false,
  5,
  0,
  4.9,
  290
)
ON CONFLICT (slug) DO NOTHING;

-- 8. Cross-device persistent per-account, per-tool AI conversation & image memory
CREATE TABLE IF NOT EXISTS edu_user_memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool_slug text NOT NULL,
  messages jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, tool_slug)
);
ALTER TABLE edu_user_memories ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "edu_user_memories_select_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_select_own" ON edu_user_memories FOR SELECT
  TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "edu_user_memories_insert_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_insert_own" ON edu_user_memories FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "edu_user_memories_update_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_update_own" ON edu_user_memories FOR UPDATE
  TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "edu_user_memories_delete_own" ON edu_user_memories;
CREATE POLICY "edu_user_memories_delete_own" ON edu_user_memories FOR DELETE
  TO authenticated USING (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_edu_user_memories_user_tool ON edu_user_memories(user_id, tool_slug);

