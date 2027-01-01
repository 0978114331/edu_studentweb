/*
# EDU Platform — 4x6 Photo Studio Templates, Gender Samples & Storage Bucket Migration

1. Ensures `public.is_admin()` exists safely.
2. Creates `edu_studio_templates` table for Male/Female sample portraits, real outfits, hairstyles, and glasses.
3. Seeds `site_content` row `('photo_studio', 'customTemplates', '[]', '[]')` safely.
4. Provisions `studio-assets` public Supabase Storage bucket for direct image uploads from Admin Dashboard.
*/

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

CREATE TABLE IF NOT EXISTS edu_studio_templates (
  id text PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('portrait', 'outfit', 'hairstyle', 'glasses')),
  gender text NOT NULL DEFAULT 'unisex' CHECK (gender IN ('male', 'female', 'unisex')),
  label_en text NOT NULL,
  label_km text NOT NULL DEFAULT '',
  image_url text NOT NULL,
  description text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE edu_studio_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "edu_studio_templates_read" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_read" ON edu_studio_templates FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "edu_studio_templates_admin_insert" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_admin_insert" ON edu_studio_templates FOR INSERT
  TO authenticated WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "edu_studio_templates_admin_update" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_admin_update" ON edu_studio_templates FOR UPDATE
  TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "edu_studio_templates_admin_delete" ON edu_studio_templates;
CREATE POLICY "edu_studio_templates_admin_delete" ON edu_studio_templates FOR DELETE
  TO authenticated USING (public.is_admin());

CREATE INDEX IF NOT EXISTS idx_edu_studio_templates_cat ON edu_studio_templates(category, gender);

INSERT INTO site_content (section, key, value_en, value_km)
VALUES ('photo_studio', 'customTemplates', '[]', '[]')
ON CONFLICT (section, key) DO NOTHING;

-- Supabase Storage bucket for Admin-uploaded portraits, outfits, hairstyles, and glasses
INSERT INTO storage.buckets (id, name, public)
VALUES ('studio-assets', 'studio-assets', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "studio_assets_public_read" ON storage.objects;
CREATE POLICY "studio_assets_public_read" ON storage.objects FOR SELECT
  TO anon, authenticated USING (bucket_id = 'studio-assets');

DROP POLICY IF EXISTS "studio_assets_admin_insert" ON storage.objects;
CREATE POLICY "studio_assets_admin_insert" ON storage.objects FOR INSERT
  TO authenticated WITH CHECK (bucket_id = 'studio-assets' AND public.is_admin());

DROP POLICY IF EXISTS "studio_assets_admin_update" ON storage.objects;
CREATE POLICY "studio_assets_admin_update" ON storage.objects FOR UPDATE
  TO authenticated USING (bucket_id = 'studio-assets' AND public.is_admin());

DROP POLICY IF EXISTS "studio_assets_admin_delete" ON storage.objects;
CREATE POLICY "studio_assets_admin_delete" ON storage.objects FOR DELETE
  TO authenticated USING (bucket_id = 'studio-assets' AND public.is_admin());
