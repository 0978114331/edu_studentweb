import enJson from '../../Languages/en.json';
import kmJson from '../../Languages/km.json';
import type { Language } from '@/context/LanguageContext';

export type DashboardTranslations = typeof enJson;

const dictionaries: Record<Language, DashboardTranslations> = {
  en: enJson,
  km: kmJson,
};

export function getDashboardDict(lang: Language): DashboardTranslations {
  return dictionaries[lang] ?? dictionaries.km;
}

export function formatTemplate(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template;
  let result = template;
  for (const [key, value] of Object.entries(vars)) {
    result = result.split(`{${key}}`).join(String(value));
  }
  return result;
}
