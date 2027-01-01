import type { IncomingMessage, ServerResponse } from 'node:http';
import process from 'node:process';

const PRODUCTION_ORIGINS = [
  'https://edusup.vercel.app',
  'https://www.edusup.vercel.app',
  'https://edu-student-8acd.vercel.app',
];

function normalizeOriginUrl(raw: string | undefined | null): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getAllowedOrigins(reqHost?: string | null): Set<string> {
  const origins = new Set<string>(PRODUCTION_ORIGINS);

  const envCandidates = [
    process.env.APP_URL,
    process.env.VITE_APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : undefined,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
  ];
  for (const candidate of envCandidates) {
    const norm = normalizeOriginUrl(candidate);
    if (norm) origins.add(norm);
  }

  const hostNorm = normalizeOriginUrl(reqHost);
  if (hostNorm) origins.add(hostNorm);

  if (process.env.CORS_ALLOWED_ORIGINS) {
    for (const part of process.env.CORS_ALLOWED_ORIGINS.split(',')) {
      const norm = normalizeOriginUrl(part);
      if (norm) origins.add(norm);
    }
  }

  return origins;
}

export function isLocalDevOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function isAiStudioPreviewOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host.endsWith('.run.app') || host.endsWith('.aistudio.google.com');
  } catch {
    return false;
  }
}

export function resolveAllowedCorsOrigin(
  originHeader: string | string[] | undefined,
  reqHost?: string | string[] | undefined
): string | null {
  const rawOrigin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  const normalized = normalizeOriginUrl(rawOrigin);
  if (!normalized) return null;

  const rawHost = Array.isArray(reqHost) ? reqHost[0] : reqHost;
  const allowed = getAllowedOrigins(rawHost);
  if (allowed.has(normalized)) return normalized;

  if (process.env.NODE_ENV !== 'production' && isLocalDevOrigin(normalized)) {
    return normalized;
  }
  if (isAiStudioPreviewOrigin(normalized)) {
    return normalized;
  }
  return null;
}

export const CONTENT_SECURITY_POLICY_DIRECTIVES = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com https://makersuite.google.com https://*.googleusercontent.com https://*.usercontent.goog https://*.google.com https://*.run.app",
  "form-action 'self' https://checkout-sandbox.payway.com.kh https://checkout.payway.com.kh",
  "script-src 'self' 'wasm-unsafe-eval' blob: https://accounts.google.com https://apis.google.com https://www.gstatic.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "connect-src 'self' ws: wss: https://*.supabase.co wss://*.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com https://accounts.google.com https://www.googleapis.com https://storage.googleapis.com https://generativelanguage.googleapis.com https://api.openai.com https://api.anthropic.com https://api-bakong.nbc.gov.kh https://sit-api-bakong.nbc.gov.kh https://checkout-sandbox.payway.com.kh https://checkout.payway.com.kh https://api.telegram.org https://cdn.jsdelivr.net",
  "frame-src 'self' https://accounts.google.com https://checkout-sandbox.payway.com.kh https://checkout.payway.com.kh",
  "worker-src 'self' blob:",
].join('; ');

export function applySecurityHeaders(
  res: ServerResponse,
  options?: { isApiRoute?: boolean; noStore?: boolean; isProd?: boolean }
): void {
  const isProd = options?.isProd ?? process.env.NODE_ENV === 'production';
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');

  if (isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  if (!options?.isApiRoute && isProd) {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY_DIRECTIVES);
  }

  if (options?.noStore) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
}

export function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin;
  const host = req.headers.host;
  const allowedOrigin = resolveAllowedCorsOrigin(origin, host);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, X-User-Name, X-User-Email, X-Admin-Code, X-Webhook-Signature, X-Telegram-Bot-Api-Secret-Token'
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    return true;
  }
  if (origin) {
    res.setHeader('Vary', 'Origin');
  }
  return false;
}

export function isWebhookBypassPath(urlOrPath: string): boolean {
  const clean = String(urlOrPath || '').split('?')[0].toLowerCase();
  return (
    clean.startsWith('/api/payments/webhook') ||
    clean.startsWith('/api/payments/payway/callback') ||
    clean.startsWith('/api/webhooks/') ||
    clean.startsWith('/api/telegram/webhook')
  );
}

export function sanitizeClientError(err: unknown, fallback = 'An unexpected server error occurred.'): string {
  if (!(err instanceof Error)) return fallback;
  const msg = String(err.message || '').trim();
  if (!msg) return fallback;
  // Strip filesystem paths, stack traces, SQL table/constraint internals, and secret keys
  if (
    /\/app\/|\/Users\/|C:\\|at\s+\S+\s+\(|postgres|sqlstate|pg_|column\s+"|relation\s+"|service_role|sk-[a-zA-Z0-9]|AIza[0-9A-Za-z_-]{10}/i.test(
      msg
    )
  ) {
    return fallback;
  }
  return msg.slice(0, 240);
}
