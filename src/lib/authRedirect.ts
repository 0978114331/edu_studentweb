export const CANONICAL_APP_ORIGIN = 'https://edusup.vercel.app';
export const LEGACY_VERCEL_HOSTS = new Set(['edu-student-8acd.vercel.app']);

function isProjectVercelPreviewHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return (
    /-school-ms-s-projects\.vercel\.app$/i.test(lower) ||
    /^edu-student-8acd-.*\.vercel\.app$/i.test(lower) ||
    /^edusup-.*\.vercel\.app$/i.test(lower)
  );
}

export function shouldUseDirectGoogleGis(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (!lower) return false;
  if (/^ais-(dev|pre)-/i.test(lower)) return false;
  if (LEGACY_VERCEL_HOSTS.has(lower)) return false;
  if (isProjectVercelPreviewHost(lower)) return false;
  return true;
}

export function resolveCanonicalOrigin(origin?: string): string {
  const raw = (origin ?? (typeof window !== 'undefined' ? window.location.origin : '')).replace(
    /\/+$/,
    ''
  );
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (LEGACY_VERCEL_HOSTS.has(host) || isProjectVercelPreviewHost(host)) {
      return CANONICAL_APP_ORIGIN;
    }
    return parsed.origin;
  } catch {
    return raw;
  }
}

export function resolveLegacyRedirectTarget(href: string): string | null {
  try {
    const parsed = new URL(href);
    if (!LEGACY_VERCEL_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    return `${CANONICAL_APP_ORIGIN}${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

export function getHomeRedirectUrl(origin?: string): string {
  const base = resolveCanonicalOrigin(origin);
  return base ? `${base}/` : '/';
}

export function getOAuthRedirectUrl(origin?: string): string {
  return getHomeRedirectUrl(origin);
}

export function resolvePostAuthPath(): string {
  return '/';
}

export function resolvePostSignOutPath(): string {
  return '/';
}

export function parseOAuthCallbackError(
  search: string,
  hash: string,
  lang: 'en' | 'km'
): string | null {
  const queryParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const rawError =
    queryParams.get('error_description') ||
    hashParams.get('error_description') ||
    queryParams.get('error') ||
    hashParams.get('error') ||
    '';

  const clean = rawError.trim();
  if (!clean) return null;

  const lower = clean.toLowerCase();
  if (lower.includes('origin_mismatch') || lower.includes('redirect') || lower.includes('uri')) {
    return lang === 'km'
      ? 'Google OAuth មិនទាន់បានអនុញ្ញាត Link ថ្មីនេះនៅក្នុង Google Cloud Console / Supabase Redirect URLs ទេ។ សូមប្រើ Email ឬបន្ថែម Domain ថ្មីជាមុន។'
      : 'Google OAuth origin/redirect URL is not registered yet in Google Cloud Console or Supabase URL Configuration. Please register this domain or sign in with email.';
  }

  return clean;
}

export function isChunkLoadFailure(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
    msg
  );
}
