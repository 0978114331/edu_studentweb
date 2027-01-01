/*
# EDU Platform — Hero Slides Image & Video (20 MB) Storage Bucket Migration

1. Provisions `hero-slides` public Supabase Storage bucket with:
   - `file_size_limit = 20971520` (20 MB for MP4 H.264 videos; 2 MB enforced for JPG/PNG/WebP images)
   - `allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4']`
2. Configures public read and Admin-only insert/update/delete policies.
3. Seeds `site_content` row `('hero', 'slides', '[]', '[]')`.
*/

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'hero-slides',
  'hero-slides',
  true,
  20971520,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4']
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = 20971520,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4'];

DROP POLICY IF EXISTS "hero_slides_public_read" ON storage.objects;
CREATE POLICY "hero_slides_public_read"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'hero-slides');

DROP POLICY IF EXISTS "hero_slides_admin_insert" ON storage.objects;
CREATE POLICY "hero_slides_admin_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'hero-slides' AND public.is_admin());

DROP POLICY IF EXISTS "hero_slides_admin_update" ON storage.objects;
CREATE POLICY "hero_slides_admin_update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'hero-slides' AND public.is_admin())
  WITH CHECK (bucket_id = 'hero-slides' AND public.is_admin());

DROP POLICY IF EXISTS "hero_slides_admin_delete" ON storage.objects;
CREATE POLICY "hero_slides_admin_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'hero-slides' AND public.is_admin());

INSERT INTO public.site_content (section, key, value_en, value_km)
VALUES ('hero', 'slides', '[]', '[]')
ON CONFLICT (section, key) DO NOTHING;
