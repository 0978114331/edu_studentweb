import express from 'express';
import { PAYLOAD_LIMITS } from '../config/securityConfig.ts';
import { sanitizeClientError } from '../../Backend/security.ts';
import { pushSystemAndTelegramAlert } from '../../Backend/systemAlertsStore.ts';
import type { RawBodyRequest } from '../../Backend/types/http.ts';

export function captureWebhookRawBody(
  req: express.Request,
  _res: express.Response,
  buf: Buffer
): void {
  const reqUrl = req.originalUrl || req.url || '';
  if (reqUrl.startsWith('/api/payments/webhook') || reqUrl.startsWith('/api/webhooks/')) {
    (req as RawBodyRequest).rawBody = Buffer.from(buf);
  }
}

export function createTieredJsonBodyMiddleware(): express.RequestHandler {
  const aiParser = express.json({
    limit: PAYLOAD_LIMITS.aiJson,
    verify: captureWebhookRawBody,
  });
  const publicParser = express.json({
    limit: PAYLOAD_LIMITS.publicJson,
    verify: captureWebhookRawBody,
  });
  const defaultParser = express.json({
    limit: PAYLOAD_LIMITS.defaultJson,
    verify: captureWebhookRawBody,
  });

  return (req, res, next) => {
    const reqPath = req.path || '';
    if (
      reqPath.startsWith('/api/ai/') ||
      reqPath === '/api/admin/hero-slides/upload' ||
      reqPath.includes('/manual-verify')
    ) {
      aiParser(req, res, next);
      return;
    }
    if (reqPath === '/api/contact' || reqPath === '/api/alerts/event') {
      publicParser(req, res, next);
      return;
    }
    defaultParser(req, res, next);
  };
}

export function createGlobalErrorMiddleware(isProd: boolean): express.ErrorRequestHandler {
  return (
    err: Error & { status?: number; statusCode?: number; type?: string },
    req,
    res,
    next
  ) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const isJsonSyntaxError =
      err instanceof SyntaxError &&
      (err.status === 400 || err.statusCode === 400 || err.type === 'entity.parse.failed');

    const status = isJsonSyntaxError
      ? 400
      : err.type === 'entity.too.large'
        ? 413
        : Number(err.status || err.statusCode) || 500;

    const isApiRoute = req.originalUrl.startsWith('/api');
    if (status >= 500) {
      void pushSystemAndTelegramAlert({
        category: 'system_error',
        severity: 'critical',
        title: `Server 500 Error (${req.method} ${req.originalUrl})`,
        message: err.message || 'Unhandled server error',
        source: 'Express Error Middleware',
        dedupeKey: `srv500:${req.originalUrl}`,
        dedupeWindowMs: 60_000,
      });
    }

    if (isApiRoute || isJsonSyntaxError) {
      res.status(status).json({
        ok: false,
        code: isJsonSyntaxError
          ? 'MALFORMED_JSON'
          : status === 413
            ? 'PAYLOAD_TOO_LARGE'
            : 'INTERNAL_ERROR',
        error: isJsonSyntaxError
          ? 'Malformed JSON request body.'
          : status === 413
            ? 'Request payload exceeds size limit.'
            : status >= 500
              ? 'Internal server error.'
              : isProd
                ? sanitizeClientError(err, 'Request failed.')
                : err.message || 'Request failed.',
      });
      return;
    }

    next(err);
  };
}
