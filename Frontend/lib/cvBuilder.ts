export type Experience = {
  id: string;
  role: string;
  company: string;
  location: string;
  start: string;
  end: string;
  description: string;
};

export type Education = {
  id: string;
  degree: string;
  school: string;
  location: string;
  start: string;
  end: string;
  details: string;
};

export type Project = {
  id: string;
  name: string;
  role: string;
  link: string;
  description: string;
};

export type LanguageSkill = {
  id: string;
  name: string;
  level: string;
};

export type CVData = {
  name: string;
  title: string;
  email: string;
  phone: string;
  location: string;
  website: string;
  linkedin: string;
  summary: string;
  skills: string;
  languages: LanguageSkill[];
  experience: Experience[];
  education: Education[];
  projects: Project[];
};

export type Template = 'modern' | 'minimal' | 'classic' | 'creative' | 'executive' | 'sidebar';
export type CvFont = 'template' | 'inter' | 'arial' | 'georgia' | 'verdana';

export interface CvDraftState {
  version: 1;
  data: CVData;
  photoUrl: string | null;
  template: Template;
  accent: string;
  font: CvFont;
  fontSize: number;
  updatedAt: string;
}

export const CV_STORAGE_KEY = 'edu_cv_builder_draft_v1';

export const CV_TEMPLATES: Template[] = [
  'modern',
  'minimal',
  'classic',
  'creative',
  'executive',
  'sidebar',
];

export const CV_FONT_OPTIONS: { id: Exclude<CvFont, 'template'>; css: string }[] = [
  { id: 'inter', css: "'Inter', 'Kantumruy Pro', 'Noto Sans Khmer', sans-serif" },
  { id: 'arial', css: "Arial, 'Kantumruy Pro', 'Noto Sans Khmer', sans-serif" },
  { id: 'georgia', css: "Georgia, 'Kantumruy Pro', 'Noto Sans Khmer', serif" },
  { id: 'verdana', css: "Verdana, 'Kantumruy Pro', 'Noto Sans Khmer', sans-serif" },
];

export const CV_PALETTE = [
  { name: 'Indigo', value: '#4f46e5' },
  { name: 'Ocean', value: '#0e7490' },
  { name: 'Forest', value: '#15803d' },
  { name: 'Rose', value: '#e11d48' },
  { name: 'Amber', value: '#b45309' },
] as const;

export function isCvFont(value: string): value is CvFont {
  return value === 'template' || CV_FONT_OPTIONS.some((option) => option.id === value);
}

export function isCvTemplate(value: unknown): value is Template {
  return typeof value === 'string' && CV_TEMPLATES.includes(value as Template);
}

export function createCvEntryId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export const INITIAL_CV_DATA_EN: CVData = {
  name: 'Sophea Chan',
  title: 'Product Designer',
  email: 'sophea.chan@email.com',
  phone: '+855 12 345 678',
  location: 'Phnom Penh, Cambodia',
  website: 'sopheachan.design',
  linkedin: 'linkedin.com/in/sopheachan',
  summary:
    'Thoughtful product designer with 5+ years of experience creating digital experiences that feel simple, useful, and human. I bring research, strategy, and craft together to help teams solve the right problems.',
  skills: 'Product design, User research, Figma, Prototyping, Design systems, Workshop facilitation',
  languages: [
    { id: 'lang-1', name: 'Khmer', level: 'Native' },
    { id: 'lang-2', name: 'English', level: 'Fluent' },
  ],
  experience: [
    {
      id: 'exp-1',
      role: 'Senior Product Designer',
      company: 'Mekong Digital',
      location: 'Phnom Penh, Cambodia',
      start: '2022',
      end: 'Present',
      description:
        'Led product design from discovery to delivery for a mobile banking experience used by 80,000+ customers. Built a shared design system that helped the team ship new features 30% faster.',
    },
    {
      id: 'exp-2',
      role: 'Product Designer',
      company: 'Brightside Studio',
      location: 'Phnom Penh, Cambodia',
      start: '2020',
      end: '2022',
      description:
        'Partnered with product and engineering to redesign the onboarding journey, increasing new-user activation by 24%. Turned customer interviews into clear product opportunities.',
    },
  ],
  education: [
    {
      id: 'edu-1',
      degree: 'B.A. Interaction Design',
      school: 'Royal University of Phnom Penh',
      location: 'Phnom Penh, Cambodia',
      start: '2016',
      end: '2020',
      details: 'Graduated with honors · Design Club mentor',
    },
  ],
  projects: [
    {
      id: 'project-1',
      name: 'Everyday Finance',
      role: 'Personal project',
      link: 'everydayfinance.app',
      description:
        'A friendly budgeting app concept that makes everyday money decisions feel a little less overwhelming.',
    },
  ],
};

export const INITIAL_CV_DATA_KM: CVData = {
  name: 'សុភា ចាន់',
  title: 'អ្នករចនាផលិតផលឌីជីថល',
  email: 'sophea.chan@email.com',
  phone: '+855 12 345 678',
  location: 'ភ្នំពេញ, កម្ពុជា',
  website: 'sopheachan.design',
  linkedin: 'linkedin.com/in/sopheachan',
  summary:
    'អ្នករចនាផលិតផលឌីជីថលដែលមានបទពិសោធន៍ជាង ៥ ឆ្នាំ ក្នុងការបង្កើតកម្មវិធីដែលងាយស្រួលប្រើ មានប្រសិទ្ធភាព និងឆ្លើយតបនឹងតម្រូវការអ្នកប្រើប្រាស់ពិតប្រាកដ។',
  skills: 'រចនា UI/UX, ស្រាវជ្រាវអ្នកប្រើប្រាស់, Figma, Prototyping, Design System',
  languages: [
    { id: 'lang-1', name: 'ភាសាខ្មែរ', level: 'ភាសាកំណើត' },
    { id: 'lang-2', name: 'ភាសាអង់គ្លេស', level: 'ស្ទាត់ជំនាញ' },
  ],
  experience: [
    {
      id: 'exp-1',
      role: 'អ្នករចនាផលិតផលជាន់ខ្ពស់',
      company: 'Mekong Digital',
      location: 'ភ្នំពេញ, កម្ពុជា',
      start: '2022',
      end: 'បច្ចុប្បន្ន',
      description:
        'ដឹកនាំការរចនាកម្មវិធីធនាគារចល័តសម្រាប់អតិថិជនជាង ៨០,០០០ នាក់ និងបង្កើត Design System ដើម្បីបង្កើនល្បឿនអភិវឌ្ឍន៍ផលិតផលបាន ៣០%។',
    },
    {
      id: 'exp-2',
      role: 'អ្នករចនាផលិតផល',
      company: 'Brightside Studio',
      location: 'ភ្នំពេញ, កម្ពុជា',
      start: '2020',
      end: '2022',
      description:
        'សហការជាមួយក្រុមផលិតផល និងវិស្វកម្ម ដើម្បីកែលម្អលំហូរចុះឈ្មោះអ្នកប្រើថ្មី កើនឡើង ២៤%។',
    },
  ],
  education: [
    {
      id: 'edu-1',
      degree: 'បរិញ្ញាបត្ររចនាអន្តរកម្ម',
      school: 'សាកលវិទ្យាល័យភូមិន្ទភ្នំពេញ',
      location: 'ភ្នំពេញ, កម្ពុជា',
      start: '2016',
      end: '2020',
      details: 'បញ្ចប់ការសិក្សាដោយកិត្តិយស · អ្នកណែនាំក្លឹបរចនា',
    },
  ],
  projects: [
    {
      id: 'project-1',
      name: 'Everyday Finance',
      role: 'គម្រោងផ្ទាល់ខ្លួន',
      link: 'everydayfinance.app',
      description: 'កម្មវិធីគ្រប់គ្រងចំណូលចំណាយប្រចាំថ្ងៃដែលសាមញ្ញ និងងាយយល់។',
    },
  ],
};

export function createSampleCvData(lang: 'en' | 'km' = 'en'): CVData {
  const src = lang === 'km' ? INITIAL_CV_DATA_KM : INITIAL_CV_DATA_EN;
  return {
    ...src,
    languages: src.languages.map((item) => ({ ...item })),
    experience: src.experience.map((item) => ({ ...item })),
    education: src.education.map((item) => ({ ...item })),
    projects: src.projects.map((item) => ({ ...item })),
  };
}

export function createEmptyCvData(): CVData {
  return {
    name: '',
    title: '',
    email: '',
    phone: '',
    location: '',
    website: '',
    linkedin: '',
    summary: '',
    skills: '',
    languages: [],
    experience: [],
    education: [],
    projects: [],
  };
}

export function parseCvSkills(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of String(raw || '').split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

export function moveCvEntry<T>(list: T[], index: number, direction: 'up' | 'down'): T[] {
  if (index < 0 || index >= list.length) return list;
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= list.length) return list;
  const copyList = [...list];
  const [moved] = copyList.splice(index, 1);
  copyList.splice(target, 0, moved);
  return copyList;
}

function asCleanString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeId(value: unknown, fallbackPrefix: string, index: number): string {
  return typeof value === 'string' && value.trim() ? value.trim() : `${fallbackPrefix}-${index + 1}`;
}

export function normalizeCvData(raw: unknown): CVData {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rawExp = Array.isArray(obj.experience) ? obj.experience : [];
  const rawEdu = Array.isArray(obj.education) ? obj.education : [];
  const rawProjects = Array.isArray(obj.projects) ? obj.projects : [];
  const rawLangs = Array.isArray(obj.languages) ? obj.languages : [];

  return {
    name: asCleanString(obj.name),
    title: asCleanString(obj.title),
    email: asCleanString(obj.email),
    phone: asCleanString(obj.phone),
    location: asCleanString(obj.location),
    website: asCleanString(obj.website),
    linkedin: asCleanString(obj.linkedin),
    summary: asCleanString(obj.summary),
    skills: asCleanString(obj.skills),
    languages: rawLangs
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item, idx) => ({
        id: normalizeId(item.id, 'lang', idx),
        name: asCleanString(item.name),
        level: asCleanString(item.level),
      })),
    experience: rawExp
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item, idx) => ({
        id: normalizeId(item.id, 'exp', idx),
        role: asCleanString(item.role),
        company: asCleanString(item.company),
        location: asCleanString(item.location),
        start: asCleanString(item.start),
        end: asCleanString(item.end),
        description: asCleanString(item.description),
      })),
    education: rawEdu
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item, idx) => ({
        id: normalizeId(item.id, 'edu', idx),
        degree: asCleanString(item.degree),
        school: asCleanString(item.school),
        location: asCleanString(item.location),
        start: asCleanString(item.start),
        end: asCleanString(item.end),
        details: asCleanString(item.details),
      })),
    projects: rawProjects
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item, idx) => ({
        id: normalizeId(item.id, 'project', idx),
        name: asCleanString(item.name),
        role: asCleanString(item.role),
        link: asCleanString(item.link),
        description: asCleanString(item.description),
      })),
  };
}

export function sanitizeHexColor(value: unknown, fallback = CV_PALETTE[0].value): string {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) {
    return value.trim().toLowerCase();
  }
  return fallback;
}

export function normalizeCvPhotoUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.startsWith('data:image/')) return trimmed;
  return null;
}

export function normalizeCvDraft(raw: unknown): CvDraftState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  // Support both wrapped CvDraftState ({ version, data, template, ... }) and raw CVData JSON
  const hasDraftWrapper = 'data' in obj && obj.data && typeof obj.data === 'object';
  const dataSource = hasDraftWrapper ? obj.data : obj;
  const hasAnyCvField =
    hasDraftWrapper ||
    ['name', 'title', 'email', 'experience', 'education', 'skills', 'summary', 'projects'].some(
      (key) => key in obj
    );
  if (!hasAnyCvField) return null;

  const rawFontSize = Number(obj.fontSize);
  const clampedFontSize = Number.isFinite(rawFontSize)
    ? Math.min(13, Math.max(9, Math.round(rawFontSize)))
    : 11;

  return {
    version: 1,
    data: normalizeCvData(dataSource),
    photoUrl: normalizeCvPhotoUrl(obj.photoUrl),
    template: isCvTemplate(obj.template) ? obj.template : 'modern',
    accent: sanitizeHexColor(obj.accent),
    font: typeof obj.font === 'string' && isCvFont(obj.font) ? obj.font : 'template',
    fontSize: clampedFontSize,
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : new Date().toISOString(),
  };
}

export function parseCvDraftFromJson(rawJson: string | null | undefined): CvDraftState | null {
  if (!rawJson || !rawJson.trim()) return null;
  try {
    return normalizeCvDraft(JSON.parse(rawJson));
  } catch {
    return null;
  }
}

export function serializeCvDraft(state: {
  data: CVData;
  photoUrl: string | null;
  template: Template;
  accent: string;
  font: CvFont;
  fontSize: number;
}): string {
  const payload: CvDraftState = {
    version: 1,
    data: normalizeCvData(state.data),
    photoUrl: normalizeCvPhotoUrl(state.photoUrl),
    template: isCvTemplate(state.template) ? state.template : 'modern',
    accent: sanitizeHexColor(state.accent),
    font: isCvFont(state.font) ? state.font : 'template',
    fontSize: Math.min(13, Math.max(9, Math.round(state.fontSize || 11))),
    updatedAt: new Date().toISOString(),
  };
  return JSON.stringify(payload, null, 2);
}

export function loadCvDraftFromStorage(): CvDraftState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CV_STORAGE_KEY);
    return parseCvDraftFromJson(raw);
  } catch {
    return null;
  }
}

export function saveCvDraftToStorage(state: {
  data: CVData;
  photoUrl: string | null;
  template: Template;
  accent: string;
  font: CvFont;
  fontSize: number;
}): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(CV_STORAGE_KEY, serializeCvDraft(state));
    return true;
  } catch {
    // If large base64 photo overflows localStorage quota, still persist all text/layout data
    try {
      window.localStorage.setItem(
        CV_STORAGE_KEY,
        serializeCvDraft({
          ...state,
          photoUrl: null,
        })
      );
      return true;
    } catch {
      return false;
    }
  }
}
