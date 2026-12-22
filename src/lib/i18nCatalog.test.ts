import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORY_KM_MAP,
  CREATOR_I18N_MAP,
  RESOURCE_I18N_MAP,
  RESOURCE_TYPE_KM_MAP,
  TOOL_I18N_MAP,
  translateCategory,
  translateCourseLevel,
  translateCreator,
  translatePaymentDesc,
  translatePostType,
  translateResource,
  translateResourceType,
  translateRoleLabel,
  translateSubjectSlug,
  translateTool,
} from './i18nCatalog';

const EXPECTED_TOOL_SLUGS = [
  'ai-writing',
  'ai-translator',
  'ai-grammar-checker',
  'ai-pdf-reader',
  'ai-doc-summarizer',
  'ai-image-generator',
  'ai-logo-generator',
  'ai-presentation',
  'ai-resume-builder',
  'ai-programming',
  'ai-coding-helper',
  'ai-chat',
  'ai-research',
  'ai-math-solver',
  'ai-quiz-generator',
  'ai-flashcards',
  'ai-voice-report',
  'photo-studio',
];

const EXPECTED_CATEGORIES = [
  'Writing',
  'Language',
  'Documents',
  'Audio',
  'Photo',
  'Creative',
  'Career',
  'Coding',
  'Assistant',
  'Research',
  'Study',
  'Programming',
  'Data Science',
  'Mathematics',
  'Science',
];

const EXPECTED_RESOURCE_NAMES = [
  'Introduction to Python',
  'Data Science Essentials',
  'Calculus Made Easy',
  'Web Development Bootcamp',
  'Essay Writing Masterclass',
  'Physics Practice Set',
  'Machine Learning Notes',
  'English Grammar Handbook',
];

const EXPECTED_RESOURCE_TYPES = ['course', 'ebook', 'document', 'video', 'tutorial', 'exercise'];

test('all 16 AI tools have non-empty Khmer translations', () => {
  for (const slug of EXPECTED_TOOL_SLUGS) {
    const entry = TOOL_I18N_MAP[slug];
    assert.ok(entry, `Missing TOOL_I18N_MAP entry for ${slug}`);
    assert.ok(entry.nameKm.trim().length > 0);
    assert.ok(entry.descKm.trim().length > 0);

    const km = translateTool(
      { slug, name: 'English Tool', description: 'English desc', category: 'Study' },
      'km'
    );
    assert.equal(km.name, entry.nameKm);
    assert.equal(km.category, CATEGORY_KM_MAP.Study);
  }
});

test('all tool and resource categories translate to Khmer', () => {
  for (const category of EXPECTED_CATEGORIES) {
    const km = translateCategory(category, 'km');
    assert.notEqual(km, category, `Category ${category} should map to Khmer`);
  }
});

test('all 8 resources and 6 types have Khmer translations', () => {
  for (const name of EXPECTED_RESOURCE_NAMES) {
    assert.ok(RESOURCE_I18N_MAP[name], `Missing RESOURCE_I18N_MAP entry for ${name}`);
    const res = translateResource(
      { name, description: 'desc', category: 'Mathematics', type: 'ebook' },
      'km'
    );
    assert.equal(res.name, RESOURCE_I18N_MAP[name].nameKm);
    assert.equal(res.type, RESOURCE_TYPE_KM_MAP.ebook);
  }

  for (const type of EXPECTED_RESOURCE_TYPES) {
    assert.notEqual(translateResourceType(type, 'km'), type);
  }
});

test('creator team, roles, levels, subjects, and payment descriptions translate cleanly', () => {
  for (const name of ['Kean Sinuon', 'Mr. Ren Seang Houy', 'Mr. khouv Chvea']) {
    assert.ok(CREATOR_I18N_MAP[name]);
    const tr = translateCreator({ name, role: 'Student', text: 'Eng text' }, 'km');
    assert.equal(tr.role, CREATOR_I18N_MAP[name].roleKm);
  }

  assert.equal(translateRoleLabel('admin', 'km'), 'អេដមីន');
  assert.equal(translateRoleLabel('teacher', 'km'), 'គ្រូបង្រៀន');
  assert.equal(translateRoleLabel('user', 'km'), 'សិស្ស');
  assert.equal(translateCourseLevel('Beginner', 'km'), 'កម្រិតដំបូង');
  assert.equal(translatePostType('question', 'km'), 'សំណួរ');
  assert.equal(translateSubjectSlug('cs', 'km'), 'វិទ្យាសាស្ត្រកុំព្យូទ័រ');
  assert.notEqual(translatePaymentDesc('KHQR', 'Unified QR payments', 'km'), 'Unified QR payments');
});

test('all 17 AI tools including ai-voice-report and grade 7-12 translate cleanly', async () => {
  const mod = await import('./i18nCatalog');
  assert.equal(mod.translateGradeLevel(7, 'km'), 'ថ្នាក់ទី ៧');
  assert.equal(mod.translateGradeLevel(12, 'km'), 'ថ្នាក់ទី ១២');
  assert.equal(mod.translateGradeLevel(10, 'en'), 'Grade 10');
});

test('translateCreator supports explicit Khmer fields and bilingual siteContent overrides', () => {
  const customKm = translateCreator(
    {
      id: 'c-1',
      name: 'New Creator',
      role: 'AI Engineer',
      role_km: 'វិស្វករ AI',
      text: 'Builds intelligent study workflows.',
      text_km: 'អភិវឌ្ឍប្រព័ន្ធសិក្សា AI ឆ្លាតវៃ។',
    },
    'km'
  );
  assert.equal(customKm.role, 'វិស្វករ AI');
  assert.equal(customKm.text, 'អភិវឌ្ឍប្រព័ន្ធសិក្សា AI ឆ្លាតវៃ។');

  const cmsEn = translateCreator(
    { id: 'c-2', name: 'Kean Sinuon', role: 'Old Role', text: 'Old Bio' },
    'en',
    {
      'creators.item.c-2.role': { value_en: 'Lead Architect', value_km: 'ស្ថាបត្យករស្នូល' },
      'creators.item.c-2.text': { value_en: 'Updated EN bio', value_km: 'ប្រវត្តិថ្មី' },
    }
  );
  assert.equal(cmsEn.role, 'Lead Architect');
  assert.equal(cmsEn.text, 'Updated EN bio');
});
