import type { Language } from '@/context/LanguageContext';
import type { CommunityComment, CommunityPost, LessonType, SubjectSlug } from '@/lib/lmsEngine';
import type { AITool, Resource, SiteContentRow, Testimonial } from '@/lib/supabase';

interface BiText {
  nameKm: string;
  descKm: string;
}

export const TOOL_I18N_MAP: Record<string, BiText> = {
  'ai-writing': {
    nameKm: 'ជំនួយការសរសេរអត្ថបទ AI',
    descKm: 'បង្កើតអត្ថបទ Essay អត្ថបទសិក្សា និងមាតិកាច្នៃប្រឌិតជាមួយ AI។',
  },
  'ai-translator': {
    nameKm: 'អ្នកបកប្រែភាសា AI',
    descKm: 'បកប្រែអត្ថបទរវាងភាសាខ្មែរ អង់គ្លេស និងភាសាជាច្រើនទៀតភ្លាមៗ។',
  },
  'ai-grammar-checker': {
    nameKm: 'ពិនិត្យវេយ្យាករណ៍ AI',
    descKm: 'កែតម្រូវវេយ្យាករណ៍ អក្ខរាវិរុទ្ធ និងរបៀបសរសេរឱ្យកាន់តែស្អាត។',
  },
  'ai-pdf-reader': {
    nameKm: 'អាន និងវិភាគឯកសារ PDF',
    descKm: 'ស្រង់យកខ្លឹមសារ និងពន្យល់មេរៀនពីឯកសារ PDF បានឆាប់រហ័ស។',
  },
  'ai-doc-summarizer': {
    nameKm: 'សង្ខេបឯកសារ AI',
    descKm: 'សង្ខេបឯកសារវែងៗ ទៅជាចំណុចសំខាន់ៗ ងាយស្រួលទន្ទេញ និងអាន។',
  },
  'ai-image-generator': {
    nameKm: 'បង្កើតរូបភាព AI',
    descKm: 'បង្កើតរូបភាពស្អាតៗ និងរូបភាពមេរៀនតាមការពិពណ៌នាអក្សរ។',
  },
  'ai-logo-generator': {
    nameKm: 'រចនាឡូហ្គោ AI',
    descKm: 'រចនាឡូហ្គោវិជ្ជាជីវៈ និងស្លាកសញ្ញាស្អាតៗ ក្នុងរយៈពេលប៉ុន្មានវិនាទី។',
  },
  'ai-presentation': {
    nameKm: 'បង្កើតស្លាយបទបង្ហាញ AI',
    descKm: 'បង្កើតស្លាយ Slide Deck និង PDF បទបង្ហាញពីប្រធានបទណាមួយ។',
  },
  'ai-resume-builder': {
    nameKm: 'បង្កើត CV / ប្រវត្តិរូប',
    descKm: 'រៀបចំប្រវត្តិរូបសង្ខេប (CV) ស្អាត និងបោះពុម្ពជា PDF ដោយឥតគិតថ្លៃ មិនប្រើ AI។',
  },
  'ai-programming': {
    nameKm: 'ជំនួយការសរសេរកូដ AI',
    descKm: 'ជួយសរសេរ កែបញ្ហា (Debug) និងពន្យល់កូដកម្មវិធីតាមជំហាន។',
  },
  'ai-coding-helper': {
    nameKm: 'អ្នកណែនាំកូដ AI',
    descKm: 'ពន្យល់កូដខ្លីៗ និងណែនាំវិធីកែលម្អកូដឱ្យកាន់តែប្រសើរ។',
  },
  'ai-chat': {
    nameKm: 'ជំនួយការឆាត AI',
    descKm: 'សន្ទនាសួរចម្លើយជាមួយ AI អំពីមេរៀន ឬសំណួរទូទៅ។',
  },
  'ai-research': {
    nameKm: 'ជំនួយការស្រាវជ្រាវ AI',
    descKm: 'ស្វែងរក និងរៀបចំឯកសារយោងសម្រាប់សារណា និងការស្រាវជ្រាវ។',
  },
  'ai-math-solver': {
    nameKm: 'ដោះស្រាយគណិតវិទ្យា AI',
    descKm: 'ដោះស្រាយសមីការ លំហាត់គណិតវិទ្យា និងពន្យល់គ្រប់ជំហានច្បាស់លាស់។',
  },
  'ai-quiz-generator': {
    nameKm: 'បង្កើតលំហាត់ Quiz AI',
    descKm: 'បង្កើតសំណួរសាកល្បង MCQ និងតេស្តពីប្រធានបទណាមួយ។',
  },
  'ai-flashcards': {
    nameKm: 'បង្កើតកាតរំលឹកមេរៀន AI',
    descKm: 'បម្លែងកំណត់ត្រាសិក្សា ទៅជាកាត Flashcards ងាយចងចាំ។',
  },
  'ai-voice-report': {
    nameKm: 'សង្ខេបរបាយការណ៍ពីសំឡេង AI',
    descKm: 'ថត ឬផ្ទុកឯកសារសំឡេង ដើម្បីបំប្លែងជាអត្ថបទ និងសង្ខេបជារបាយការណ៍ស្អាតៗភ្លាមៗ។',
  },
  'photo-studio': {
    nameKm: 'ស្ទូឌីយោរូបថត 4x6 AI',
    descKm: 'បង្កើតរូបថត 4x6 ផ្តាច់ Background ប្តូរឈុតអាវផ្លូវការ វែនតា និងទាញយកព្រីន។',
  },
  'video-downloader': {
    nameKm: 'ទាញយកវីដេអូ & ចម្រៀង',
    descKm: 'ស្រង់តំណភ្ជាប់វីដេអូ/សំឡេង ឬទាញយកវីដេអូ ចម្រៀង និង Cover ពី YouTube, Facebook, TikTok, Instagram និង Spotify។',
  },
  'qr-code': {
    nameKm: 'បង្កើត QR Code',
    descKm: 'បង្កើត QR code សម្រាប់តំណភ្ជាប់ សារ ឬ Wi-Fi និងកែពណ៌តាមចិត្ត។',
  },
  'image-to-pdf': {
    nameKm: 'រូបភាពទៅជា PDF',
    descKm: 'បញ្ចូលរូបភាពជាមួយគ្នាទៅជា PDF និងដាក់ឈ្មោះឯកសារងាយស្រួលស្វែងរក។',
  },
  'merge-pdf': {
    nameKm: 'បញ្ចូលឯកសារ PDF',
    descKm: 'បញ្ចូលកំណត់ត្រា និងឯកសារមេរៀនទៅក្នុងឯកសារតែមួយ។',
  },
  'image-compressor': {
    nameKm: 'បង្រួមទំហំរូបភាព',
    descKm: 'បង្រួមទំហំរូបភាពសម្រាប់ចែករំលែក ផ្ទុកឡើង ឬសន្សំទំហំ។',
  },
  'word-counter': {
    nameKm: 'រាប់ចំនួនពាក្យ',
    descKm: 'ពិនិត្យចំនួនពាក្យ និងតួអក្សរក្នុងអត្ថបទ ឬកិច្ចការរបស់អ្នក។',
  },
  percentage: {
    nameKm: 'គណនាភាគរយ',
    descKm: 'គណនាភាគរយ ឬប្រៀបធៀបចំនួនពីរ។',
  },
  'unit-converter': {
    nameKm: 'បម្លែងឯកតា',
    descKm: 'បម្លែងប្រវែង ទម្ងន់ និងសីតុណ្ហភាព។',
  },
  'date-calculator': {
    nameKm: 'គណនាកាលបរិច្ឆេទ',
    descKm: 'រកកាលបរិច្ឆេទដោយបូក ឬដកចំនួនថ្ងៃ។',
  },
  'age-calculator': {
    nameKm: 'គណនាអាយុ',
    descKm: 'មើលអាយុជាឆ្នាំ ខែ និងថ្ងៃ។',
  },
  'tip-splitter': {
    nameKm: 'ចែករំលែកវិក្កយបត្រ',
    descKm: 'គណនាប្រាក់ធីប និងចែកវិក្កយបត្រតាមចំនួនមនុស្ស។',
  },
  'discount-calculator': {
    nameKm: 'គណនាតម្លៃបញ្ចុះ',
    descKm: 'គណនាតម្លៃក្រោយបញ្ចុះ និងចំនួនប្រាក់ដែលសន្សំបាន។',
  },
  'loan-estimator': {
    nameKm: 'ប៉ាន់ស្មានការបង់ប្រាក់កម្ចី',
    descKm: 'ប៉ាន់ស្មានការបង់ប្រចាំខែ និងការប្រាក់សរុប។',
  },
  'grade-average': {
    nameKm: 'មធ្យមភាគពិន្ទុ',
    descKm: 'គណនាមធ្យមភាគពិន្ទុកិច្ចការ ឬប្រឡងបានភ្លាមៗ។',
  },
  pomodoro: {
    nameKm: 'កម្មវិធីកំណត់ពេលផ្តោតអារម្មណ៍',
    descKm: 'រៀនដោយផ្តោតអារម្មណ៍ និងសម្រាកខ្លីៗតាមពេលកំណត់។',
  },
  'text-case': {
    nameKm: 'បម្លែងអក្សរធំ និងតូច',
    descKm: 'បម្លែងអត្ថបទជាអក្សរធំ អក្សរតូច ឬអក្សរដើមពាក្យធំ។',
  },
};

export const RESOURCE_I18N_MAP: Record<string, BiText> = {
  'Introduction to Python': {
    nameKm: 'មូលដ្ឋានគ្រឹះភាសាកម្មវិធី Python',
    descKm: 'សិក្សាគោលការណ៍គ្រឹះនៃការសរសេរកូដ Python ចាប់ពីដំបូង។',
  },
  'Data Science Essentials': {
    nameKm: 'មូលដ្ឋានវិទ្យាសាស្ត្រទិន្នន័យ (Data Science)',
    descKm: 'ស្វែងយល់ពីការវិភាគទិន្នន័យ និងការបង្ហាញក្រាហ្វិកទិន្នន័យ។',
  },
  'Calculus Made Easy': {
    nameKm: 'កាល់គុលងាយស្រួលយល់',
    descKm: 'សេចក្តីណែនាំច្បាស់លាស់អំពីដេរីវេ និងអាំងតេក្រាល។',
  },
  'Web Development Bootcamp': {
    nameKm: 'វគ្គសិក្សាអភិវឌ្ឍន៍គេហទំព័រ (Web Dev)',
    descKm: 'រៀនបង្កើតគេហទំព័រទំនើបពីដំបូងរហូតដល់ចេះប្រើការ។',
  },
  'Essay Writing Masterclass': {
    nameKm: 'ជំនាញសរសេរ Essay សិក្សា',
    descKm: 'ពង្រឹងជំនាញសរសេរអត្ថបទវិភាគ និងសំណេរអាហារូបករណ៍។',
  },
  'Physics Practice Set': {
    nameKm: 'កម្រងលំហាត់រូបវិទ្យា ១០០ លំហាត់',
    descKm: 'លំហាត់រូបវិទ្យា ១០០ សំណួរ ព្រមទាំងចម្លើយដោះស្រាយតាមជំហាន។',
  },
  'Machine Learning Notes': {
    nameKm: 'ឯកសារសង្ខេប Machine Learning',
    descKm: 'ឯកសារទ្រឹស្តី Machine Learning ពេញលេញសម្រាប់អ្នកស្រាវជ្រាវ។',
  },
  'English Grammar Handbook': {
    nameKm: 'សៀវភៅដៃវេយ្យាករណ៍ភាសាអង់គ្លេស',
    descKm: 'ឯកសារយោងពេញលេញសម្រាប់ក្បួនវេយ្យាករណ៍ភាសាអង់គ្លេសគ្រប់កម្រិត។',
  },
};

export const CATEGORY_KM_MAP: Record<string, string> = {
  Writing: 'ការសរសេរ',
  Language: 'ភាសា',
  Documents: 'ឯកសារ',
  Creative: 'ច្នៃប្រឌិត',
  Career: 'អាជីព',
  Coding: 'សរសេរកូដ',
  Assistant: 'ជំនួយការ',
  Research: 'ស្រាវជ្រាវ',
  Study: 'ការសិក្សា',
  Programming: 'សរសេរកម្មវិធី',
  'Data Science': 'វិទ្យាសាស្ត្រទិន្នន័យ',
  Mathematics: 'គណិតវិទ្យា',
  Science: 'វិទ្យាសាស្ត្រ',
  Audio: 'សំឡេង & របាយការណ៍',
  Photo: 'រូបថត 4x6',
  Everyday: 'ឧបករណ៍ប្រចាំថ្ងៃ',
  General: 'ទូទៅ',
};

export const RESOURCE_TYPE_KM_MAP: Record<string, string> = {
  course: 'វគ្គសិក្សា',
  ebook: 'សៀវភៅអេឡិចត្រូនិក',
  document: 'ឯកសារ',
  video: 'វីដេអូ',
  tutorial: 'មេរៀនណែនាំ',
  exercise: 'លំហាត់',
};

export const CREATOR_I18N_MAP: Record<string, { roleKm: string; textKm: string }> = {
  'Kean Sinuon': {
    roleKm: 'និស្សិត IT · Full-Stack & Cloud',
    textKm: 'រចនាស្ថាបត្យកម្មឧបករណ៍សិក្សា ប្រព័ន្ធការងារសិស្ស និងជំនួយការសិក្សា AI យ៉ាងរលូន។',
  },
  'Mr. Ren Seang Houy': {
    roleKm: 'និស្សិត UI/UX Design · រចនាផលិតផល',
    textKm: 'រចនាផ្ទៃកម្មវិធី Web App ទំនើប ស្អាត និងងាយស្រួលប្រើប្រាស់សម្រាប់អ្នកសិក្សាខ្មែរ និងអង់គ្លេស។',
  },
  'Mr. khouv Chvea': {
    roleKm: 'និស្សិតវិទ្យាសាស្ត្រកុំព្យូទ័រ · អ្នកអភិវឌ្ឍន៍ស្នូល',
    textKm: 'អភិវឌ្ឍប្រព័ន្ធស្នូល ការតភ្ជាប់បច្ចេកវិទ្យា AI និងរចនាសម្ព័ន្ធវេទិកា EDU ឱ្យដើរលឿន និងមានស្ថេរភាព។',
  },
};

const LEVEL_KM_MAP: Record<string, string> = {
  Beginner: 'កម្រិតដំបូង',
  Intermediate: 'កម្រិតមធ្យម',
  Advanced: 'កម្រិតខ្ពស់',
};

const POST_TYPE_KM_MAP: Record<string, string> = {
  question: 'សំណួរ',
  knowledge: 'ចំណេះដឹង',
  resource: 'ធនធាន',
};

const POST_TYPE_EN_MAP: Record<string, string> = {
  question: 'Question',
  knowledge: 'Knowledge',
  resource: 'Resource',
};

const SUBJECT_KM_MAP: Record<SubjectSlug | 'general', string> = {
  math: 'គណិតវិទ្យា',
  english: 'ភាសាអង់គ្លេស',
  science: 'វិទ្យាសាស្ត្រ',
  cs: 'វិទ្យាសាស្ត្រកុំព្យូទ័រ',
  history: 'ប្រវត្តិវិទ្យា',
  khmer: 'ភាសាខ្មែរ',
  general: 'ទូទៅ',
};

const SUBJECT_EN_MAP: Record<SubjectSlug | 'general', string> = {
  math: 'Math',
  english: 'English',
  science: 'Science',
  cs: 'Computer Science',
  history: 'History',
  khmer: 'Khmer',
  general: 'General',
};

const PAYMENT_DESC_KM_MAP: Record<string, string> = {
  'ABA Pay': 'ធនាគារចល័តនៅកម្ពុជា',
  KHQR: 'ស្កេន QR បង់ប្រាក់គ្រប់ធនាគារ',
  Visa: 'កាតឥណទាន / កាតឥណពន្ធ',
  MasterCard: 'កាតឥណទាន / កាតឥណពន្ធ',
  PayPal: 'កាបូបលុយឌីជីថលអន្តរជាតិ',
  Stripe: 'ការទូទាត់តាមកាតប្រកបដោយសុវត្ថិភាព',
};

export function translateTool(tool: Pick<AITool, 'slug' | 'name' | 'description' | 'category'>, lang: Language) {
  if (lang !== 'km') {
    return {
      name: tool.name,
      description: tool.description ?? '',
      category: tool.category,
    };
  }
  const hit = TOOL_I18N_MAP[tool.slug];
  return {
    name: hit?.nameKm ?? tool.name,
    description: hit?.descKm ?? tool.description ?? '',
    category: CATEGORY_KM_MAP[tool.category] ?? tool.category,
  };
}

export function translateResource(resource: Pick<Resource, 'name' | 'description' | 'category' | 'type'>, lang: Language) {
  if (lang !== 'km') {
    return {
      name: resource.name,
      description: resource.description ?? '',
      category: resource.category ?? '',
      type: resource.type,
    };
  }
  const hit = RESOURCE_I18N_MAP[resource.name];
  return {
    name: hit?.nameKm ?? resource.name,
    description: hit?.descKm ?? resource.description ?? '',
    category: CATEGORY_KM_MAP[resource.category ?? ''] ?? resource.category ?? '',
    type: RESOURCE_TYPE_KM_MAP[resource.type] ?? resource.type,
  };
}

export function translateCategory(category: string, lang: Language): string {
  if (lang !== 'km') return category;
  return CATEGORY_KM_MAP[category] ?? category;
}

export function translateResourceType(type: string, lang: Language): string {
  if (lang !== 'km') return type;
  return RESOURCE_TYPE_KM_MAP[type] ?? type;
}

export function translateCreator(
  member: Pick<Testimonial, 'name' | 'role' | 'text' | 'role_km' | 'text_km'> & { id?: string },
  lang: Language,
  siteContent?: Record<string, Pick<SiteContentRow, 'value_en' | 'value_km'>>
) {
  const cmsRole = member.id ? siteContent?.[`creators.item.${member.id}.role`] : undefined;
  const cmsText = member.id ? siteContent?.[`creators.item.${member.id}.text`] : undefined;
  if (lang !== 'km') {
    return {
      role: cmsRole?.value_en?.trim() || member.role || 'Developer',
      text: cmsText?.value_en?.trim() || member.text,
    };
  }
  const hit = CREATOR_I18N_MAP[member.name];
  return {
    role:
      member.role_km?.trim() ||
      cmsRole?.value_km?.trim() ||
      hit?.roleKm ||
      member.role ||
      'អ្នកអភិវឌ្ឍន៍',
    text:
      member.text_km?.trim() ||
      cmsText?.value_km?.trim() ||
      hit?.textKm ||
      member.text,
  };
}

export function translateCourseLevel(level: string, lang: Language): string {
  if (lang !== 'km') return level;
  return LEVEL_KM_MAP[level] ?? level;
}

export function translateLessonType(type: LessonType | string, lang: Language): string {
  if (lang !== 'km') return type;
  if (type === 'video') return 'វីដេអូ';
  if (type === 'pdf') return 'ឯកសារ PDF';
  return 'អត្ថបទ';
}

export function translateSubjectSlug(subject: SubjectSlug | 'general' | string, lang: Language): string {
  if (lang === 'km') {
    return SUBJECT_KM_MAP[subject as SubjectSlug | 'general'] ?? subject;
  }
  return SUBJECT_EN_MAP[subject as SubjectSlug | 'general'] ?? subject;
}

export function translatePostType(type: CommunityPost['type'] | string, lang: Language): string {
  if (lang === 'km') return POST_TYPE_KM_MAP[type] ?? type;
  return POST_TYPE_EN_MAP[type] ?? type;
}

export function translateCommunityPost(
  post: Pick<CommunityPost, 'title' | 'content' | 'titleKm' | 'contentKm'>,
  lang: Language
) {
  if (lang === 'km') {
    return {
      title: post.titleKm ?? post.title,
      content: post.contentKm ?? post.content,
    };
  }
  return {
    title: post.title,
    content: post.content,
  };
}

export function translateCommunityComment(
  comment: Pick<CommunityComment, 'content' | 'contentKm'>,
  lang: Language
): string {
  if (lang === 'km') return comment.contentKm ?? comment.content;
  return comment.content;
}

export function translateRoleLabel(role: string | null | undefined, lang: Language): string {
  if (lang === 'km') {
    if (role === 'admin') return 'អេដមីន';
    if (role === 'teacher') return 'គ្រូបង្រៀន';
    return 'សិស្ស';
  }
  if (role === 'admin') return 'Admin';
  if (role === 'teacher') return 'Teacher';
  return 'Student';
}

export function translatePaymentDesc(name: string, fallbackEn: string, lang: Language): string {
  if (lang !== 'km') return fallbackEn;
  return PAYMENT_DESC_KM_MAP[name] ?? fallbackEn;
}

const KM_DIGITS = ['០', '១', '២', '៣', '៤', '៥', '៦', '៧', '៨', '៩'];
export function toKhmerNumber(num: number): string {
  return String(num)
    .split('')
    .map((ch) => (ch >= '0' && ch <= '9' ? KM_DIGITS[Number(ch)] : ch))
    .join('');
}

export function translateGradeLevel(grade: number | undefined, lang: Language): string {
  if (!grade) return '';
  if (lang === 'km') return `ថ្នាក់ទី ${toKhmerNumber(grade)}`;
  return `Grade ${grade}`;
}
