import type { AITool } from './supabase';

export interface CatalogToolMeta {
  name: string;
  slug: string;
  description: string;
  icon: string;
  category: string;
  is_pro: boolean;
  usage_limit_free: number;
  price: number;
  rating: number;
  reviews_count: number;
}

const FALLBACK_ID_PREFIX = '00000000-0000-4000-8000-';
const DEFAULT_CREATED_AT = '2026-07-22T08:00:00.000Z';

export const BUILT_IN_TOOL_METAS: CatalogToolMeta[] = [
  { name: 'AI Writing', slug: 'ai-writing', description: 'Generate essays, articles, and creative content with AI.', icon: 'PenLine', category: 'Writing', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.7, reviews_count: 320 },
  { name: 'AI Translator', slug: 'ai-translator', description: 'Translate text between dozens of languages instantly.', icon: 'Languages', category: 'Language', is_pro: false, usage_limit_free: 15, price: 0, rating: 4.6, reviews_count: 210 },
  { name: 'AI Grammar Checker', slug: 'ai-grammar-checker', description: 'Fix grammar, spelling, and style in your writing.', icon: 'SpellCheck', category: 'Writing', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.8, reviews_count: 410 },
  { name: 'AI PDF Reader', slug: 'ai-pdf-reader', description: 'Extract and understand content from PDF documents.', icon: 'FileText', category: 'Documents', is_pro: true, usage_limit_free: 3, price: 4.99, rating: 4.5, reviews_count: 150 },
  { name: 'AI Document Summarizer', slug: 'ai-doc-summarizer', description: 'Summarize long documents into key points.', icon: 'ScrollText', category: 'Documents', is_pro: true, usage_limit_free: 3, price: 4.99, rating: 4.6, reviews_count: 180 },
  { name: 'AI Image Generator', slug: 'ai-image-generator', description: 'Create stunning images from text prompts.', icon: 'Image', category: 'Creative', is_pro: true, usage_limit_free: 2, price: 5.99, rating: 4.4, reviews_count: 260 },
  { name: 'AI Logo Generator', slug: 'ai-logo-generator', description: 'Design professional logos in seconds.', icon: 'Palette', category: 'Creative', is_pro: true, usage_limit_free: 2, price: 5.99, rating: 4.3, reviews_count: 120 },
  { name: 'AI Presentation Generator', slug: 'ai-presentation', description: 'Build slide decks from a topic outline.', icon: 'Presentation', category: 'Creative', is_pro: true, usage_limit_free: 2, price: 5.99, rating: 4.5, reviews_count: 90 },
  { name: 'CV Builder', slug: 'ai-resume-builder', description: 'Create a clean, print-ready A4 CV for free without AI.', icon: 'Briefcase', category: 'Career', is_pro: false, usage_limit_free: 0, price: 0, rating: 4.7, reviews_count: 300 },
  { name: 'AI Programming Assistant', slug: 'ai-programming', description: 'Get help writing and debugging code.', icon: 'Code2', category: 'Coding', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.9, reviews_count: 820 },
  { name: 'AI Coding Helper', slug: 'ai-coding-helper', description: 'Explain snippets and suggest improvements.', icon: 'Braces', category: 'Coding', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.8, reviews_count: 540 },
  { name: 'AI Chat Assistant', slug: 'ai-chat', description: 'Conversational AI for any question.', icon: 'MessageSquare', category: 'Assistant', is_pro: false, usage_limit_free: 20, price: 0, rating: 4.8, reviews_count: 1200 },
  { name: 'AI Research Assistant', slug: 'ai-research', description: 'Find and organize research sources.', icon: 'Search', category: 'Research', is_pro: true, usage_limit_free: 3, price: 4.99, rating: 4.5, reviews_count: 140 },
  { name: 'AI Math Solver', slug: 'ai-math-solver', description: 'Solve equations and explain steps.', icon: 'Calculator', category: 'Study', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.7, reviews_count: 610 },
  { name: 'AI Quiz Generator', slug: 'ai-quiz-generator', description: 'Create quizzes from any topic.', icon: 'ListChecks', category: 'Study', is_pro: false, usage_limit_free: 8, price: 0, rating: 4.6, reviews_count: 230 },
  { name: 'AI Flashcard Generator', slug: 'ai-flashcards', description: 'Turn notes into study flashcards.', icon: 'Layers', category: 'Study', is_pro: false, usage_limit_free: 8, price: 0, rating: 4.5, reviews_count: 190 },
  { name: 'AI Voice Report Summarizer', slug: 'ai-voice-report', description: 'Record or upload voice audio to transcribe and summarize into clean structured reports.', icon: 'Mic', category: 'Audio', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.9, reviews_count: 145 },
  { name: '4x6 AI Photo Studio', slug: 'photo-studio', description: 'Create 4x6 ID photos with AI background removal, outfits, eyeglasses, and print sheets.', icon: 'Camera', category: 'Photo', is_pro: true, usage_limit_free: 0, price: 0.05, rating: 4.9, reviews_count: 290 },
];

function makeFallbackUuid(index: number): string {
  return `${FALLBACK_ID_PREFIX}${String(index + 1).padStart(12, '0')}`;
}

export const BUILT_IN_CATALOG_TOOLS: AITool[] = BUILT_IN_TOOL_METAS.map((meta, idx) => ({
  id: makeFallbackUuid(idx),
  name: meta.name,
  slug: meta.slug,
  description: meta.description,
  icon: meta.icon,
  category: meta.category,
  is_pro: meta.is_pro,
  usage_limit_free: meta.usage_limit_free,
  price: meta.price,
  rating: meta.rating,
  reviews_count: meta.reviews_count,
  created_at: DEFAULT_CREATED_AT,
}));

export const DEFAULT_HOME_TOOL_SLUGS: string[] = [
  'ai-programming',
  'ai-grammar-checker',
  'ai-math-solver',
  'ai-doc-summarizer',
  'ai-writing',
  'ai-coding-helper',
  'ai-chat',
  'ai-quiz-generator',
  'ai-flashcards',
  'ai-research',
  'ai-image-generator',
  'ai-voice-report',
];

const BUILT_IN_SLUG_SET = new Set(BUILT_IN_TOOL_METAS.map((m) => m.slug));

export function isBuiltInCatalogSlug(slug: string): boolean {
  return BUILT_IN_SLUG_SET.has(slug);
}

export function isCatalogFallbackId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(FALLBACK_ID_PREFIX);
}

export function findFallbackCatalogToolBySlug(slug: string): AITool | null {
  return BUILT_IN_CATALOG_TOOLS.find((tool) => tool.slug === slug) ?? null;
}

export function findMissingCatalogTools(remoteTools: AITool[]): AITool[] {
  const existingSlugs = new Set(remoteTools.map((tool) => tool.slug));
  return BUILT_IN_CATALOG_TOOLS.filter((tool) => !existingSlugs.has(tool.slug));
}

export interface MergeToolsOptions {
  category?: string;
  filterPro?: 'all' | 'free' | 'pro';
  sort?: 'rating' | 'name' | 'newest';
  limit?: number;
}

export function mergeToolsWithCatalog(
  remoteTools: AITool[],
  options: MergeToolsOptions = {}
): AITool[] {
  const { category = '', filterPro = 'all', sort = 'rating', limit } = options;

  const missing = findMissingCatalogTools(remoteTools).filter((tool) => {
    if (category && tool.category !== category) return false;
    if (filterPro === 'free' && tool.is_pro) return false;
    if (filterPro === 'pro' && !tool.is_pro) return false;
    return true;
  });

  if (missing.length === 0) {
    return typeof limit === 'number' ? remoteTools.slice(0, limit) : remoteTools;
  }

  const combined = [...remoteTools, ...missing];
  combined.sort((a, b) => {
    if (sort === 'name') {
      return a.name.localeCompare(b.name);
    }
    if (sort === 'newest') {
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    }
    return Number(b.rating) - Number(a.rating);
  });

  return typeof limit === 'number' ? combined.slice(0, limit) : combined;
}
