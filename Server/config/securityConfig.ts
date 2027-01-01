export interface RateLimitTierConfig {
  id: string;
  windowMs: number;
  maxRequests: number;
  ipBurstMaxRequests: number;
  errorMessage: string;
}

export const PAYLOAD_LIMITS = {
  /** Tight default JSON body limit for metadata, auth, wallet, payments, and admin routes */
  defaultJson: '256kb',
  /** Strict JSON body limit for public contact & alert event endpoints */
  publicJson: '64kb',
  /** Elevated JSON limit ONLY for AI routes handling base64 audio/images/PDFs */
  aiJson: '16mb',
  /** Form-urlencoded limit for payment gateway callbacks & webhooks */
  webhookUrlEncoded: '1mb',
  /** Raw upload limit for admin hero slide images/videos (<= 20 MB video + overhead) */
  heroRawUpload: '21mb',
} as const;

export const ROUTE_TIMEOUTS_MS = {
  standard: 25_000,
  ai: 58_000,
  media: 90_000,
} as const;

export const RATE_LIMIT_TIERS = {
  auth: {
    id: 'auth',
    windowMs: 60_000,
    maxRequests: 15,
    ipBurstMaxRequests: 30,
    errorMessage: 'Too many authentication attempts. Please wait before trying again.',
  },
  payments: {
    id: 'payments',
    windowMs: 60_000,
    maxRequests: 45,
    ipBurstMaxRequests: 90,
    errorMessage: 'Too many payment requests. Please wait before trying again.',
  },
  wallet: {
    id: 'wallet',
    windowMs: 60_000,
    maxRequests: 60,
    ipBurstMaxRequests: 120,
    errorMessage: 'Too many wallet requests. Please wait before trying again.',
  },
  ai: {
    id: 'ai',
    windowMs: 60_000,
    maxRequests: 35,
    ipBurstMaxRequests: 70,
    errorMessage: 'Too many AI requests. Please wait before trying again.',
  },
  admin: {
    id: 'admin',
    windowMs: 60_000,
    maxRequests: 90,
    ipBurstMaxRequests: 150,
    errorMessage: 'Too many admin requests. Please slow down briefly.',
  },
  contact: {
    id: 'contact',
    windowMs: 60_000,
    maxRequests: 10,
    ipBurstMaxRequests: 20,
    errorMessage: 'Too many messages or alerts submitted. Please wait a moment.',
  },
  mediaInspect: {
    id: 'media_inspect',
    windowMs: 60_000,
    maxRequests: 30,
    ipBurstMaxRequests: 60,
    errorMessage: 'Too many media requests. Please wait a moment.',
  },
  mediaDownload: {
    id: 'media_download',
    windowMs: 60_000,
    maxRequests: 15,
    ipBurstMaxRequests: 30,
    errorMessage: 'Too many download requests. Please wait a moment.',
  },
  publicRead: {
    id: 'public_read',
    windowMs: 60_000,
    maxRequests: 120,
    ipBurstMaxRequests: 200,
    errorMessage: 'Too many requests. Please wait a moment.',
  },
} as const satisfies Record<string, RateLimitTierConfig>;
