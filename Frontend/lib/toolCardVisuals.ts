import type { Language } from '../context/LanguageContext';
import type { AITool } from './supabase';
import { translateTool } from './i18nCatalog';

export interface CompactToolVisual {
  titleEn: string;
  titleKm: string;
  tone: string;
}

const COMPACT_TOOL_VISUALS: Record<string, CompactToolVisual> = {
  'ai-programming': {
    titleEn: 'Programming',
    titleKm: 'សរសេរកូដ',
    tone: 'bg-brand-600 text-white dark:bg-brand-600 dark:text-white',
  },
  'ai-grammar-checker': {
    titleEn: 'Grammar AI',
    titleKm: 'វេយ្យាករណ៍ AI',
    tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400',
  },
  'ai-math-solver': {
    titleEn: 'Math Solver',
    titleKm: 'ដោះស្រាយគណិត',
    tone: 'bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300',
  },
  'ai-doc-summarizer': {
    titleEn: 'Study Notes',
    titleKm: 'សង្ខេប PDF',
    tone: 'bg-blue-100/80 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  },
  'ai-pdf-reader': {
    titleEn: 'PDF Reader',
    titleKm: 'អាន PDF AI',
    tone: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  },
  'ai-translator': {
    titleEn: 'Translator AI',
    titleKm: 'បកប្រែ AI',
    tone: 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400',
  },
  'ai-writing': {
    titleEn: 'AI Writing',
    titleKm: 'សរសេរអត្ថបទ AI',
    tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400',
  },
  'ai-coding-helper': {
    titleEn: 'Code Helper',
    titleKm: 'ជំនួយកូដ AI',
    tone: 'bg-sky-100/80 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  },
  'ai-chat': {
    titleEn: 'AI Chat',
    titleKm: 'ឆាត AI',
    tone: 'bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400',
  },
  'ai-quiz-generator': {
    titleEn: 'Quiz Maker',
    titleKm: 'បង្កើត Quiz',
    tone: 'bg-brand-100/80 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300',
  },
  'ai-flashcards': {
    titleEn: 'Flashcards',
    titleKm: 'កាតរំលឹក',
    tone: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  },
  'ai-research': {
    titleEn: 'Research AI',
    titleKm: 'ស្រាវជ្រាវ AI',
    tone: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  },
  'ai-presentation': {
    titleEn: 'Slides AI',
    titleKm: 'បង្កើតស្លាយ AI',
    tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400',
  },
  'ai-image-generator': {
    titleEn: 'Image AI',
    titleKm: 'បង្កើតរូប AI',
    tone: 'bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400',
  },
  'ai-logo-generator': {
    titleEn: 'Logo AI',
    titleKm: 'រចនាឡូហ្គោ AI',
    tone: 'bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-400',
  },
  'ai-resume-builder': {
    titleEn: 'CV Builder',
    titleKm: 'បង្កើត CV AI',
    tone: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  },
  'ai-voice-report': {
    titleEn: 'Voice Report',
    titleKm: 'របាយការណ៍សំឡេង',
    tone: 'bg-sky-100/70 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  },
  'photo-studio': {
    titleEn: '4x6 Studio',
    titleKm: 'រូបថត 4x6 AI',
    tone: 'bg-blue-600 text-white dark:bg-blue-600 dark:text-white',
  },
};

const DEFAULT_MOBILE_TONE =
  'bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400';

export function getCompactToolDisplay(
  tool: Pick<AITool, 'slug' | 'name' | 'description' | 'category'>,
  lang: Language
): { title: string; tone: string } {
  const curated = COMPACT_TOOL_VISUALS[tool.slug];
  if (curated) {
    return {
      title: lang === 'km' ? curated.titleKm : curated.titleEn,
      tone: curated.tone,
    };
  }
  const tr = translateTool(tool, lang);
  return {
    title: tr.name,
    tone: DEFAULT_MOBILE_TONE,
  };
}
