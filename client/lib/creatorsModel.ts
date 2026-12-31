import type { SiteContentRow, Testimonial } from './supabase';

export interface CreatorPalette {
  gradient: string;
  ringConic: string;
  glow: string;
  badgeBorder: string;
  badgeText: string;
}

export const CREATOR_PALETTES: readonly CreatorPalette[] = [
  {
    gradient: 'linear-gradient(135deg, #06b6d4 0%, #2563eb 100%)',
    ringConic: 'conic-gradient(from 0deg, #38bdf8, #818cf8, #06b6d4, #38bdf8)',
    glow: 'rgba(56, 189, 248, 0.45)',
    badgeBorder: '#38bdf8',
    badgeText: '#38bdf8',
  },
  {
    gradient: 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)',
    ringConic: 'conic-gradient(from 0deg, #c084fc, #f472b6, #818cf8, #c084fc)',
    glow: 'rgba(192, 132, 252, 0.45)',
    badgeBorder: '#c084fc',
    badgeText: '#c084fc',
  },
  {
    gradient: 'linear-gradient(135deg, #14b8a6 0%, #0ea5e9 100%)',
    ringConic: 'conic-gradient(from 0deg, #2dd4bf, #38bdf8, #10b981, #2dd4bf)',
    glow: 'rgba(45, 212, 191, 0.45)',
    badgeBorder: '#2dd4bf',
    badgeText: '#2dd4bf',
  },
  {
    gradient: 'linear-gradient(135deg, #f97316 0%, #ef4444 100%)',
    ringConic: 'conic-gradient(from 0deg, #fb923c, #f43f5e, #fbbf24, #fb923c)',
    glow: 'rgba(251, 146, 60, 0.45)',
    badgeBorder: '#fb923c',
    badgeText: '#fb923c',
  },
  {
    gradient: 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
    ringConic: 'conic-gradient(from 0deg, #818cf8, #38bdf8, #a78bfa, #818cf8)',
    glow: 'rgba(129, 140, 248, 0.45)',
    badgeBorder: '#818cf8',
    badgeText: '#818cf8',
  },
];

export function getCreatorPalette(index: number): CreatorPalette {
  const safeIndex = ((index % CREATOR_PALETTES.length) + CREATOR_PALETTES.length) % CREATOR_PALETTES.length;
  return CREATOR_PALETTES[safeIndex];
}

export function getCreatorInitials(name?: string | null): string {
  const raw = String(name ?? '').trim();
  if (!raw) return 'ED';
  const cleaned = raw.replace(/^(mr|mrs|ms|miss|dr|prof)\.?\s+/i, '').trim() || raw;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function sanitizeCreatorHttpUrl(raw?: string | null): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export interface CreatorSocialLinks {
  photo: string | null;
  portfolio: string | null;
  facebook: string | null;
  telegram: string | null;
  github: string | null;
}

export function resolveCreatorLinks(
  member: Partial<Testimonial> & { id?: string },
  siteContent?: Record<string, Pick<SiteContentRow, 'value_en' | 'value_km'>>
): CreatorSocialLinks {
  const id = member.id?.trim();
  const cmsPhoto = id ? siteContent?.[`creators.item.${id}.photo`]?.value_en : undefined;
  const cmsPortfolio = id ? siteContent?.[`creators.item.${id}.portfolio`]?.value_en : undefined;
  const cmsFacebook = id ? siteContent?.[`creators.item.${id}.facebook`]?.value_en : undefined;
  const cmsTelegram = id ? siteContent?.[`creators.item.${id}.telegram`]?.value_en : undefined;
  const cmsGithub = id ? siteContent?.[`creators.item.${id}.github`]?.value_en : undefined;

  return {
    photo: sanitizeCreatorHttpUrl(member.avatar_url || cmsPhoto),
    portfolio: sanitizeCreatorHttpUrl(member.portfolio_url || cmsPortfolio),
    facebook: sanitizeCreatorHttpUrl(member.facebook_url || cmsFacebook),
    telegram: sanitizeCreatorHttpUrl(member.telegram_url || cmsTelegram),
    github: sanitizeCreatorHttpUrl(member.github_url || cmsGithub),
  };
}

export function wrapCreatorIndex(current: number, delta: number, total: number): number {
  if (total <= 0) return 0;
  return (((current + delta) % total) + total) % total;
}
