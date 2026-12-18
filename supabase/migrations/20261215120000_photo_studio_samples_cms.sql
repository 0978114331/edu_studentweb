-- EDU 4x6 AI Photo Studio CMS: Male/Female Sample Portraits, Network Card Defaults & Storage
INSERT INTO public.site_content (section, key, value_en, value_km)
VALUES
  ('photo_studio', 'sampleMale', '/assets/photo-studio/sample-portrait-man.jpg', '/assets/photo-studio/sample-portrait-man.jpg'),
  ('photo_studio', 'sampleFemale', '/assets/photo-studio/sample-portrait-woman.jpg', '/assets/photo-studio/sample-portrait-woman.jpg'),
  ('photo_studio', 'networkDefaults', '{"defaultSampleGender":"female","defaultOutfitId":null,"defaultHairstyleId":"none","defaultGlassesId":"none","defaultBgHex":"#1d4ed8"}', '{"defaultSampleGender":"female","defaultOutfitId":null,"defaultHairstyleId":"none","defaultGlassesId":"none","defaultBgHex":"#1d4ed8"}'),
  ('photo_studio', 'customTemplates', '[]', '[]')
ON CONFLICT (section, key) DO NOTHING;

INSERT INTO storage.buckets (id, name, public)
VALUES ('photo-studio-assets', 'photo-studio-assets', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "photo_studio_assets_public_read" ON storage.objects;
CREATE POLICY "photo_studio_assets_public_read"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'photo-studio-assets');

DROP POLICY IF EXISTS "photo_studio_assets_admin_write" ON storage.objects;
CREATE POLICY "photo_studio_assets_admin_write"
  ON storage.objects FOR ALL
  TO authenticated
  USING (bucket_id = 'photo-studio-assets' AND public.is_admin())
  WITH CHECK (bucket_id = 'photo-studio-assets' AND public.is_admin());
