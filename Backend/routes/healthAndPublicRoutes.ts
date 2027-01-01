import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { Router } from 'express';
import {
  getPublicSettingsForCaller,
  verifyCallerIdentity,
} from '../adminSettingsStore.ts';
import { RATE_LIMIT_TIERS } from '../../Server/config/securityConfig.ts';
import { parseHeroSlidesJson } from '../heroSlidesServer.ts';
import {
  inspectMediaLink,
  proxyMediaThumbnail,
  streamMediaDownload,
} from '../mediaDownloaderService.ts';
import { createTieredRateLimitMiddleware } from '../../Server/middleware/rateLimiter.ts';
import { isAnthropicConfigured } from '../anthropic.ts';
import { isGeminiConfigured } from '../gemini.ts';
import { isOpenAiConfigured } from '../openai.ts';
import {
  getBakongDiagnostics,
  getGatewayReadiness,
  resolvePayWayReturnUrl,
} from '../paymentGateway.ts';
import { getCachedPublicSiteStats } from '../statsStore.ts';
import { pushSystemAndTelegramAlert } from '../systemAlertsStore.ts';
import {
  getBankReceivingInfo,
  hasConfiguredWebhookSecret,
} from '../walletStore.ts';

export function createHealthAndPublicRouter(): Router {
  const router = Router();

  const publicReadLimiter = createTieredRateLimitMiddleware({ tier: RATE_LIMIT_TIERS.publicRead });
  const contactLimiter = createTieredRateLimitMiddleware({ tier: RATE_LIMIT_TIERS.contact });
  const mediaInspectLimiter = createTieredRateLimitMiddleware({ tier: RATE_LIMIT_TIERS.mediaInspect });
  const mediaDownloadLimiter = createTieredRateLimitMiddleware({ tier: RATE_LIMIT_TIERS.mediaDownload });

  const heroDataRoot = process.env.VERCEL
    ? '/tmp/edu-data'
    : path.join(process.cwd(), '.data');
  const heroSlidesFilePath = path.join(heroDataRoot, 'hero-slides.json');
  const heroMediaDir = path.join(heroDataRoot, 'hero-media');

  router.get('/api/health', (_req, res) => {
    const geminiConfigured = isGeminiConfigured();
    const openAiConfigured = isOpenAiConfigured();
    const anthropicConfigured = isAnthropicConfigured();
    const gatewayReadiness = getGatewayReadiness();
    const bakongDiagnostics = getBakongDiagnostics();
    res.json({
      ok: true,
      aiConfigured: geminiConfigured || openAiConfigured || anthropicConfigured,
      geminiConfigured,
      openAiConfigured,
      anthropicConfigured,
      paymentProvider: gatewayReadiness.provider,
      paymentGatewayConfigured: gatewayReadiness.configured,
      paymentMissingEnvVars: gatewayReadiness.missingEnvVars,
      paymentGatewayMessage: gatewayReadiness.message,
      bakongAccountIdValid: bakongDiagnostics.accountIdValid,
      bakongMerchantNameAscii: bakongDiagnostics.merchantNameAscii,
      bakongMerchantCityAscii: bakongDiagnostics.merchantCityAscii,
      bakongEnvironment: bakongDiagnostics.environment,
      bakongBaseUrlHost: bakongDiagnostics.baseUrlHost,
      bakongCurrency: bakongDiagnostics.currency,
      bakongCurrencyCode: bakongDiagnostics.currencyCode,
      bakongSupportedCurrencies: bakongDiagnostics.supportedCurrencies,
      bakongAccountInfoPresent: bakongDiagnostics.accountInformationPresent,
      bakongAcquiringBankPresent: bakongDiagnostics.acquiringBankPresent,
      bakongSampleQrHasTag29Sub01: bakongDiagnostics.sampleQrHasTag29Sub01,
      bakongSampleQrHasTag29Sub02: bakongDiagnostics.sampleQrHasTag29Sub02,
      bakongSampleQrHasTag99: bakongDiagnostics.sampleQrHasTag99,
      paywayCallbackPath: '/api/payments/payway/callback',
      paywayReturnUrlConfigured: Boolean(resolvePayWayReturnUrl()),
      webhookSecretConfigured: hasConfiguredWebhookSecret(),
      googleClientConfigured: Boolean((process.env.VITE_GOOGLE_CLIENT_ID || '').trim()),
    });
  });

  router.get('/api/stats', publicReadLimiter, async (_req, res) => {
    try {
      const payload = await getCachedPublicSiteStats();
      res.setHeader('Cache-Control', 'public, s-maxage=30, max-age=30, stale-while-revalidate=60');
      res.json(payload);
    } catch {
      res.status(500).json({ configured: false, stats: null, cached: false });
    }
  });

  router.get('/api/tools/settings', publicReadLimiter, async (req, res) => {
    try {
      const publicSettings = await getPublicSettingsForCaller(req.headers);
      res.setHeader('Cache-Control', 'no-store');
      res.json(publicSettings);
    } catch {
      res.status(500).json({ error: 'Failed to load tool settings.', code: 'INTERNAL_ERROR' });
    }
  });

  router.get('/api/wallet/bank-info', publicReadLimiter, (_req, res) => {
    try {
      res.json({ ok: true, bankInfo: getBankReceivingInfo() });
    } catch {
      res.status(503).json({ ok: false, error: 'Unable to load bank details.' });
    }
  });

  router.get('/api/hero-slides', publicReadLimiter, (_req, res) => {
    try {
      let slides: ReturnType<typeof parseHeroSlidesJson> = [];
      if (fs.existsSync(heroSlidesFilePath)) {
        const raw = fs.readFileSync(heroSlidesFilePath, 'utf8');
        slides = parseHeroSlidesJson(raw);
      }
      res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
      res.json({ ok: true, slides });
    } catch {
      res.json({ ok: true, slides: [] });
    }
  });

  function handleServeHeroMedia(req: import('express').Request, res: import('express').Response) {
    try {
      const requested = path.basename(String(req.params.fileName || ''));
      if (!/^[a-zA-Z0-9._-]+\.(?:jpg|jpeg|png|webp|mp4)$/i.test(requested)) {
        res.status(404).end();
        return;
      }
      const targetPath = path.resolve(heroMediaDir, requested);
      if (!targetPath.startsWith(`${path.resolve(heroMediaDir)}${path.sep}`) || !fs.existsSync(targetPath)) {
        res.status(404).end();
        return;
      }
      const stat = fs.statSync(targetPath);
      const ext = path.extname(requested).toLowerCase();
      const contentType =
        ext === '.mp4'
          ? 'video/mp4'
          : ext === '.png'
            ? 'image/png'
            : ext === '.webp'
              ? 'image/webp'
              : 'image/jpeg';

      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');

      const range = req.headers.range;
      if (range && ext === '.mp4') {
        const match = /^bytes=(\d+)-(\d*)$/.exec(range.trim());
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
          if (start >= 0 && end >= start && end < stat.size) {
            res.status(206);
            res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
            res.setHeader('Content-Length', String(end - start + 1));
            fs.createReadStream(targetPath, { start, end }).pipe(res);
            return;
          }
        }
      }

      res.setHeader('Content-Length', String(stat.size));
      fs.createReadStream(targetPath).pipe(res);
    } catch {
      if (!res.headersSent) res.status(404).end();
    }
  }

  router.get('/api/hero-slides/media/:fileName', handleServeHeroMedia);
  router.get('/api/hero-media/:fileName', handleServeHeroMedia);

  router.post('/api/media/inspect', mediaInspectLimiter, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    const result = await inspectMediaLink(rawUrl);
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(result);
  });

  router.get('/api/media/download', mediaDownloadLimiter, async (req, res) => {
    await streamMediaDownload(
      {
        rawUrl: typeof req.query.url === 'string' ? req.query.url : '',
        mode: typeof req.query.mode === 'string' ? req.query.mode : undefined,
        quality: typeof req.query.quality === 'string' ? req.query.quality : undefined,
        audioFormat: typeof req.query.audioFormat === 'string' ? req.query.audioFormat : undefined,
        title: typeof req.query.title === 'string' ? req.query.title : undefined,
      },
      res
    );
  });

  router.get('/api/media/thumbnail', mediaInspectLimiter, async (req, res) => {
    await proxyMediaThumbnail(
      typeof req.query.url === 'string' ? req.query.url : '',
      typeof req.query.title === 'string' ? req.query.title : undefined,
      res
    );
  });

  router.post('/api/contact', contactLimiter, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 100) : '';
    const email = typeof body.email === 'string' ? body.email.trim().slice(0, 140) : '';
    const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1200) : '';
    if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 2) {
      res.status(400).json({ ok: false, error: 'Please fill in valid name, email, and message.' });
      return;
    }
    const pushed = await pushSystemAndTelegramAlert({
      category: 'user_feedback',
      severity: 'info',
      title: 'សារទំនាក់ទំនង / មតិពីអ្នកប្រើប្រាស់',
      message,
      userEmail: email,
      userName: name,
      source: 'Contact Form',
    });
    res.json({ ok: true, telegramDelivered: pushed.telegramDelivered });
  });

  router.post('/api/alerts/event', contactLimiter, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const eventType = typeof body.eventType === 'string' ? body.eventType.trim() : '';
    const caller = await verifyCallerIdentity(req.headers);

    if (eventType === 'signup' || eventType === 'signin') {
      const rawEmail = typeof body.email === 'string' ? body.email.trim().slice(0, 140) : '';
      const rawName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 100) : '';
      const provider = typeof body.provider === 'string' ? body.provider.trim().slice(0, 40) : 'Email';
      if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
        res.status(400).json({ ok: false, error: 'Valid email is required.' });
        return;
      }
      if (eventType === 'signin' && !caller.authenticated) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const isNew = eventType === 'signup';
      const pushed = await pushSystemAndTelegramAlert({
        category: isNew ? 'new_user' : 'user_activity',
        severity: 'info',
        title: isNew ? 'មានអ្នកចុះឈ្មោះថ្មី (New Signup)' : 'អ្នកប្រើប្រាស់ចូលប្រើប្រព័ន្ធ (User Login)',
        message: isNew
          ? `សមាជិកថ្មីទើបចុះឈ្មោះតាម ${provider}`
          : `បានចូលប្រើប្រាស់វេទិកា EDU (${provider})`,
        userEmail: rawEmail,
        userName: rawName || undefined,
        source: isNew ? 'Auth Signup' : 'Auth Session',
        dedupeKey: `${eventType}:${rawEmail.toLowerCase()}`,
        dedupeWindowMs: isNew ? 24 * 60 * 60_000 : 30 * 60_000,
      });
      res.json({ ok: true, recorded: pushed.recorded, telegramDelivered: pushed.telegramDelivered });
      return;
    }

    if (eventType === 'system_error') {
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : 'Runtime System Error';
      const message = typeof body.message === 'string' ? body.message.trim().slice(0, 600) : '';
      const source = typeof body.source === 'string' ? body.source.trim().slice(0, 60) : 'Web Client';
      if (!message) {
        res.status(400).json({ ok: false, error: 'message is required.' });
        return;
      }
      const pushed = await pushSystemAndTelegramAlert({
        category: 'system_error',
        severity: 'critical',
        title,
        message,
        userEmail: typeof body.email === 'string' ? body.email.trim().slice(0, 140) : undefined,
        source,
        dedupeKey: `client-err:${title}:${source}`,
        dedupeWindowMs: 60_000,
      });
      res.json({ ok: true, recorded: pushed.recorded, telegramDelivered: pushed.telegramDelivered });
      return;
    }

    res.status(400).json({ ok: false, error: 'Unsupported eventType.' });
  });

  return router;
}
