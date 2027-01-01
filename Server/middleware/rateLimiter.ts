import type express from 'express';
import type { RateLimitTierConfig } from '../config/securityConfig.ts';
import { createDistributedRateLimiter } from '../../Backend/rateLimit.ts';

export interface RateLimitMiddlewareOptions {
  tier: RateLimitTierConfig;
  skip?: (req: express.Request) => boolean;
}

export function createTieredRateLimitMiddleware({
  tier,
  skip,
}: RateLimitMiddlewareOptions): express.RequestHandler {
  const limiter = createDistributedRateLimiter({
    id: tier.id,
    windowMs: tier.windowMs,
    maxRequests: tier.maxRequests,
    ipBurstMaxRequests: tier.ipBurstMaxRequests,
  });

  return async (req, res, next) => {
    if (skip?.(req)) {
      next();
      return;
    }

    try {
      const verdict = await limiter.checkRequest({
        headers: req.headers,
        remoteAddress: req.socket?.remoteAddress,
      });

      res.setHeader('X-RateLimit-Limit', String(verdict.limit));
      res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
      res.setHeader('X-RateLimit-Reset', String(verdict.resetAfterSec));

      if (!verdict.allowed) {
        res.setHeader('Retry-After', String(verdict.resetAfterSec));
        res.status(429).json({
          ok: false,
          code: 'RATE_LIMITED',
          error: `${tier.errorMessage} (${verdict.resetAfterSec}s)`,
        });
        return;
      }
      next();
    } catch {
      // Fail open on unexpected limiter error so valid user traffic is never blocked
      next();
    }
  };
}
