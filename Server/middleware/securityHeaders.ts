import type express from 'express';
import {
  CONTENT_SECURITY_POLICY_DIRECTIVES,
  isAiStudioPreviewOrigin,
  isLocalDevOrigin,
} from '../../Backend/security.ts';

function buildAllowedCorsOrigins(isProd: boolean): Set<string> {
  const allowedCorsOrigins = new Set<string>();
  const candidates = [
    process.env.APP_URL,
    process.env.VITE_APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    ...(isProd ? [] : ['http://localhost:3000', 'http://127.0.0.1:3000']),
  ];
  for (const rawOrigin of candidates) {
    if (typeof rawOrigin === 'string' && rawOrigin.trim()) {
      try {
        allowedCorsOrigins.add(new URL(rawOrigin.trim()).origin);
      } catch {
        // Ignore malformed env origin
      }
    }
  }
  return allowedCorsOrigins;
}

export function createSecurityHeadersMiddleware(isProd: boolean): express.RequestHandler {
  const allowedCorsOrigins = buildAllowedCorsOrigins(isProd);
  const devCsp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: https://accounts.google.com https://apis.google.com https://www.gstatic.com https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' ws: wss: https://*.supabase.co wss://*.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com https://storage.googleapis.com https://api.openai.com https://generativelanguage.googleapis.com https://api.anthropic.com https://api-bakong.nbc.gov.kh https://checkout-sandbox.payway.com.kh https://checkout.payway.com.kh https://api.telegram.org https://accounts.google.com https://www.googleapis.com https://cdn.jsdelivr.net",
    "frame-src 'self' https://accounts.google.com https://www.youtube-nocookie.com https://www.youtube.com https://www.tiktok.com https://www.facebook.com https://www.instagram.com https://open.spotify.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com https://makersuite.google.com https://*.googleusercontent.com https://*.usercontent.goog https://*.google.com https://*.run.app",
  ].join('; ');

  const prodCsp = [
    "default-src 'self'",
    "script-src 'self' 'sha256-OrcwgLqoAvtFOo3SmZdxwyw/8/5t0ieLuTfCxheIhfM=' 'wasm-unsafe-eval' blob: https://accounts.google.com https://apis.google.com https://www.gstatic.com https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' ws: wss: https://*.supabase.co wss://*.supabase.co https://fonts.googleapis.com https://fonts.gstatic.com https://storage.googleapis.com https://api.openai.com https://generativelanguage.googleapis.com https://api.anthropic.com https://api-bakong.nbc.gov.kh https://checkout-sandbox.payway.com.kh https://checkout.payway.com.kh https://api.telegram.org https://accounts.google.com https://www.googleapis.com https://cdn.jsdelivr.net",
    "frame-src 'self' https://accounts.google.com https://www.youtube-nocookie.com https://www.youtube.com https://www.tiktok.com https://www.facebook.com https://www.instagram.com https://open.spotify.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com https://makersuite.google.com https://*.googleusercontent.com https://*.usercontent.goog https://*.google.com https://*.run.app",
  ].join('; ');

  return (req, res, next) => {
    const activeCsp = isProd ? prodCsp : devCsp || CONTENT_SECURITY_POLICY_DIRECTIVES;
    res.setHeader('Content-Security-Policy', activeCsp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');

    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    // Default API responses to no-store so dynamic/authenticated responses are never cached at CDN/browser
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }

    const originHeader = req.headers.origin;
    const isOriginAllowed =
      typeof originHeader === 'string' &&
      (allowedCorsOrigins.has(originHeader) ||
        (!isProd && isLocalDevOrigin(originHeader)) ||
        isAiStudioPreviewOrigin(originHeader));

    if (typeof originHeader === 'string' && isOriginAllowed) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, x-admin-code, x-user-name, x-user-email, x-webhook-signature, x-telegram-bot-api-secret-token'
      );
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    } else if (req.method === 'OPTIONS' && req.path.startsWith('/api/')) {
      res.status(403).json({ ok: false, code: 'CORS_FORBIDDEN', error: 'Origin not allowed.' });
      return;
    }

    next();
  };
}
