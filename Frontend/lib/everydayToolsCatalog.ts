import type { AITool } from './supabase';

export interface EverydayToolMeta {
  slug: string;
  name: string;
  nameKm: string;
  description: string;
  descriptionKm: string;
  icon: string;
  category: 'Everyday';
  tone: string;
  group: 'primary' | 'extra';
  route: string;
  isModal: boolean;
  rating: number;
}

const EVERYDAY_FALLBACK_OFFSET = 1000;
const FALLBACK_ID_PREFIX = '00000000-0000-4000-8000-';
const DEFAULT_CREATED_AT = '2026-07-22T08:00:00.000Z';

export const EVERYDAY_TOOLS_CATALOG: readonly EverydayToolMeta[] = [
  {
    slug: 'video-downloader',
    name: 'Video & Audio Downloader',
    nameKm: 'ទាញយកវីដេអូ & ចម្រៀង',
    description: 'Extract video/audio links or save clips and cover artwork from YouTube, Facebook, TikTok, Instagram & Spotify.',
    descriptionKm: 'ស្រង់តំណភ្ជាប់វីដេអូ/សំឡេង ឬទាញយកវីដេអូ ចម្រៀង និង Cover ពី YouTube, Facebook, TikTok, Instagram និង Spotify។',
    icon: 'Download',
    category: 'Everyday',
    tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400',
    group: 'primary',
    route: '/video-downloader',
    isModal: false,
    rating: 4.9,
  },
  {
    slug: 'qr-code',
    name: 'QR Code Maker',
    nameKm: 'បង្កើត QR Code',
    description: 'Create a QR code for a link, message, or Wi-Fi and customize its colors.',
    descriptionKm: 'បង្កើត QR code សម្រាប់តំណភ្ជាប់ សារ ឬ Wi-Fi និងកែពណ៌តាមចិត្ត។',
    icon: 'QrCode',
    category: 'Everyday',
    tone: 'bg-cyan-50 text-cyan-600 dark:bg-cyan-950/50 dark:text-cyan-400',
    group: 'primary',
    route: '/toolmore#qr-code-studio',
    isModal: false,
    rating: 4.8,
  },
  {
    slug: 'image-to-pdf',
    name: 'Image to PDF',
    nameKm: 'រូបភាពទៅជា PDF',
    description: 'Combine photos into a PDF and choose a file name that is easy to find.',
    descriptionKm: 'បញ្ចូលរូបភាពជាមួយគ្នាទៅជា PDF និងដាក់ឈ្មោះឯកសារងាយស្រួលស្វែងរក។',
    icon: 'FileImage',
    category: 'Everyday',
    tone: 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400',
    group: 'primary',
    route: '/toolmore?open=image-to-pdf',
    isModal: true,
    rating: 4.8,
  },
  {
    slug: 'merge-pdf',
    name: 'Merge PDF Files',
    nameKm: 'បញ្ចូលឯកសារ PDF',
    description: 'Bring class notes and handouts together in one organized document.',
    descriptionKm: 'បញ្ចូលកំណត់ត្រា និងឯកសារមេរៀនទៅក្នុងឯកសារតែមួយ។',
    icon: 'Files',
    category: 'Everyday',
    tone: 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400',
    group: 'primary',
    route: '/toolmore?open=merge-pdf',
    isModal: true,
    rating: 4.8,
  },
  {
    slug: 'image-compressor',
    name: 'Image Compressor',
    nameKm: 'បង្រួមទំហំរូបភាព',
    description: 'Make image files smaller for sharing, uploading, or saving space.',
    descriptionKm: 'បង្រួមទំហំរូបភាពសម្រាប់ចែករំលែក ផ្ទុកឡើង ឬសន្សំទំហំ។',
    icon: 'Image',
    category: 'Everyday',
    tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
    group: 'primary',
    route: '/toolmore?open=image-compressor',
    isModal: true,
    rating: 4.7,
  },
  {
    slug: 'word-counter',
    name: 'Word Counter',
    nameKm: 'រាប់ចំនួនពាក្យ',
    description: 'Quickly check words and characters in an essay or assignment.',
    descriptionKm: 'ពិនិត្យចំនួនពាក្យ និងតួអក្សរក្នុងអត្ថបទ ឬកិច្ចការរបស់អ្នក។',
    icon: 'Type',
    category: 'Everyday',
    tone: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400',
    group: 'primary',
    route: '/toolmore?open=word-counter',
    isModal: true,
    rating: 4.7,
  },
  {
    slug: 'percentage',
    name: 'Percentage Calculator',
    nameKm: 'គណនាភាគរយ',
    description: 'Work out a percentage or compare two amounts.',
    descriptionKm: 'គណនាភាគរយ ឬប្រៀបធៀបចំនួនពីរ។',
    icon: 'Percent',
    category: 'Everyday',
    tone: 'bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400',
    group: 'extra',
    route: '/toolmore?open=percentage',
    isModal: true,
    rating: 4.7,
  },
  {
    slug: 'unit-converter',
    name: 'Unit Converter',
    nameKm: 'បម្លែងឯកតា',
    description: 'Convert common lengths, weights, and temperatures.',
    descriptionKm: 'បម្លែងប្រវែង ទម្ងន់ និងសីតុណ្ហភាព។',
    icon: 'Ruler',
    category: 'Everyday',
    tone: 'bg-teal-50 text-teal-600 dark:bg-teal-950/50 dark:text-teal-400',
    group: 'extra',
    route: '/toolmore?open=unit-converter',
    isModal: true,
    rating: 4.7,
  },
  {
    slug: 'date-calculator',
    name: 'Date Calculator',
    nameKm: 'គណនាកាលបរិច្ឆេទ',
    description: 'Find a date after adding or subtracting days.',
    descriptionKm: 'រកកាលបរិច្ឆេទដោយបូក ឬដកចំនួនថ្ងៃ។',
    icon: 'CalendarDays',
    category: 'Everyday',
    tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
    group: 'extra',
    route: '/toolmore?open=date-calculator',
    isModal: true,
    rating: 4.6,
  },
  {
    slug: 'age-calculator',
    name: 'Age Calculator',
    nameKm: 'គណនាអាយុ',
    description: 'See your age in years, months, and days.',
    descriptionKm: 'មើលអាយុជាឆ្នាំ ខែ និងថ្ងៃ។',
    icon: 'CalendarRange',
    category: 'Everyday',
    tone: 'bg-pink-50 text-pink-600 dark:bg-pink-950/50 dark:text-pink-400',
    group: 'extra',
    route: '/toolmore?open=age-calculator',
    isModal: true,
    rating: 4.6,
  },
  {
    slug: 'tip-splitter',
    name: 'Tip & Bill Splitter',
    nameKm: 'ចែករំលែកវិក្កយបត្រ',
    description: 'Calculate a tip and split the total fairly.',
    descriptionKm: 'គណនាប្រាក់ធីប និងចែកវិក្កយបត្រតាមចំនួនមនុស្ស។',
    icon: 'ReceiptText',
    category: 'Everyday',
    tone: 'bg-orange-50 text-orange-600 dark:bg-orange-950/50 dark:text-orange-400',
    group: 'extra',
    route: '/toolmore?open=tip-splitter',
    isModal: true,
    rating: 4.6,
  },
  {
    slug: 'discount-calculator',
    name: 'Discount Calculator',
    nameKm: 'គណនាតម្លៃបញ្ចុះ',
    description: 'Quickly see the sale price and how much you save.',
    descriptionKm: 'គណនាតម្លៃក្រោយបញ្ចុះ និងចំនួនប្រាក់ដែលសន្សំបាន។',
    icon: 'TicketPercent',
    category: 'Everyday',
    tone: 'bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400',
    group: 'extra',
    route: '/toolmore?open=discount-calculator',
    isModal: true,
    rating: 4.6,
  },
  {
    slug: 'loan-estimator',
    name: 'Loan Payment Estimator',
    nameKm: 'ប៉ាន់ស្មានការបង់ប្រាក់កម្ចី',
    description: 'Estimate monthly payments and total interest.',
    descriptionKm: 'ប៉ាន់ស្មានការបង់ប្រចាំខែ និងការប្រាក់សរុប។',
    icon: 'Landmark',
    category: 'Everyday',
    tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    group: 'extra',
    route: '/toolmore?open=loan-estimator',
    isModal: true,
    rating: 4.6,
  },
  {
    slug: 'grade-average',
    name: 'Grade Average',
    nameKm: 'មធ្យមភាគពិន្ទុ',
    description: 'Average assignment or exam scores in seconds.',
    descriptionKm: 'គណនាមធ្យមភាគពិន្ទុកិច្ចការ ឬប្រឡងបានភ្លាមៗ។',
    icon: 'GraduationCap',
    category: 'Everyday',
    tone: 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400',
    group: 'extra',
    route: '/toolmore?open=grade-average',
    isModal: true,
    rating: 4.7,
  },
  {
    slug: 'pomodoro',
    name: 'Focus Timer',
    nameKm: 'កម្មវិធីកំណត់ពេលផ្តោតអារម្មណ៍',
    description: 'Use focused study and short break sessions.',
    descriptionKm: 'រៀនដោយផ្តោតអារម្មណ៍ និងសម្រាកខ្លីៗតាមពេលកំណត់។',
    icon: 'Timer',
    category: 'Everyday',
    tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
    group: 'extra',
    route: '/toolmore?open=pomodoro',
    isModal: true,
    rating: 4.8,
  },
  {
    slug: 'text-case',
    name: 'Text Case Converter',
    nameKm: 'បម្លែងអក្សរធំ និងតូច',
    description: 'Switch text between uppercase, lowercase, and title case.',
    descriptionKm: 'បម្លែងអត្ថបទជាអក្សរធំ អក្សរតូច ឬអក្សរដើមពាក្យធំ។',
    icon: 'CaseUpper',
    category: 'Everyday',
    tone: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400',
    group: 'extra',
    route: '/toolmore?open=text-case',
    isModal: true,
    rating: 4.6,
  },
];

const EVERYDAY_TOOL_MAP = new Map<string, EverydayToolMeta>(
  EVERYDAY_TOOLS_CATALOG.map((item) => [item.slug, item])
);

export function isEverydayToolSlug(slug: string | null | undefined): boolean {
  if (!slug) return false;
  return EVERYDAY_TOOL_MAP.has(slug.trim());
}

export function findEverydayToolBySlug(slug: string | null | undefined): EverydayToolMeta | null {
  if (!slug) return null;
  return EVERYDAY_TOOL_MAP.get(slug.trim()) ?? null;
}

export function getEverydayToolsAsCatalogAiTools(): AITool[] {
  return EVERYDAY_TOOLS_CATALOG.map((item, idx) => ({
    id: `${FALLBACK_ID_PREFIX}${String(EVERYDAY_FALLBACK_OFFSET + idx + 1).padStart(12, '0')}`,
    name: item.name,
    slug: item.slug,
    description: item.description,
    icon: item.icon,
    category: item.category,
    is_pro: false,
    usage_limit_free: 0,
    price: 0,
    rating: item.rating,
    reviews_count: 100,
    created_at: DEFAULT_CREATED_AT,
  }));
}

export function mergeAdminManageableTools(
  aiTools: AITool[],
  deletedSlugs: string[] = []
): AITool[] {
  const deletedSet = new Set(deletedSlugs);
  const existingSlugs = new Set(aiTools.map((tool) => tool.slug));
  const missingEveryday = getEverydayToolsAsCatalogAiTools().filter(
    (tool) => !existingSlugs.has(tool.slug) && !deletedSet.has(tool.slug)
  );
  return [...aiTools, ...missingEveryday];
}

export function resolveEverydayToolRoute(slug: string): string {
  return EVERYDAY_TOOL_MAP.get(slug)?.route ?? '/toolmore';
}
