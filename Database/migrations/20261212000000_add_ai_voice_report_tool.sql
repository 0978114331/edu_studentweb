/*
# EDU Platform — Seed AI Voice Report Summarizer

Adds the `ai-voice-report` tool (`Audio` category) so live Supabase databases
include the Voice Report Summarizer tool alongside the initial 16 tools.
*/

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
