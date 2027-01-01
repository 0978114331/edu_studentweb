import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ROUTE_TIMEOUTS_MS } from './config/securityConfig.ts';
import {
  createGlobalErrorMiddleware,
  createTieredJsonBodyMiddleware,
} from './middleware/requestGuards.ts';
import { createSecurityHeadersMiddleware } from './middleware/securityHeaders.ts';
import { attachLiveTranscribeWebSocket } from './liveTranscribeWs.ts';
import { isLiveGatewayConfigured } from '../Backend/paymentGateway.ts';
import { createAdminRouter } from '../Backend/routes/adminRoutes.ts';
import { createAiRouter } from '../Backend/routes/aiRoutes.ts';
import { createHealthAndPublicRouter } from '../Backend/routes/healthAndPublicRoutes.ts';
import { createTelegramRouter } from '../Backend/routes/telegramRoutes.ts';
import { createWalletAndPaymentRouter } from '../Backend/routes/walletAndPaymentRoutes.ts';
import { reconcilePendingBakongPayments } from '../Backend/walletStore.ts';
import { setNoCacheHeaders } from '../Backend/webhookService.ts';
import { createRequestTimeoutMiddleware } from '../Backend/utils/httpUtils.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Core security headers, CORS whitelist, and API no-store defaults
  app.use(createSecurityHeadersMiddleware(isProd));

  // Route-scoped JSON payload size limits + webhook rawBody capture
  app.use(createTieredJsonBodyMiddleware());

  // Bounded request timeout protection for non-streaming routes
  app.use('/api', createRequestTimeoutMiddleware(ROUTE_TIMEOUTS_MS.standard));

  // Modular API routers
  app.use(createHealthAndPublicRouter());
  app.use(createAiRouter());
  app.use(createWalletAndPaymentRouter(isProd));
  app.use(createAdminRouter(isProd));
  app.use(createTelegramRouter(isProd));

  // Scoped JSON-only 404 handler for unknown /api/* routes
  app.use('/api', (req, res) => {
    res.status(404).json({
      ok: false,
      code: 'API_NOT_FOUND',
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // Global sanitized JSON error handler (malformed JSON, payload limits, 500s)
  app.use(createGlobalErrorMiddleware(isProd));

  // Never serve index.html (text/html) for missing hashed JS/CSS/WASM module assets
  app.use((req, res, next) => {
    const reqPath = req.path || '';
    if (/^\/assets\/[^/]+\.(?:js|mjs|css|wasm|map)$/i.test(reqPath)) {
      const publicRoot = path.resolve(__dirname, '..', 'Public');
      const distRoot = path.resolve(__dirname, '..', 'dist');
      const publicFile = path.resolve(publicRoot, `.${reqPath}`);
      const distFile = path.resolve(distRoot, `.${reqPath}`);
      const inPublic = publicFile.startsWith(`${publicRoot}${path.sep}`) && fs.existsSync(publicFile);
      const inDist = distFile.startsWith(`${distRoot}${path.sep}`) && fs.existsSync(distFile);
      if (!inPublic && !inDist) {
        res.status(404).type('text/plain').send('Asset not found.');
        return;
      }
    }
    next();
  });

  if (!isProd) {
    app.get('/sw.js', (_req, res) => {
      setNoCacheHeaders(res);
      res
        .status(200)
        .type('application/javascript')
        .send(
          `self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',(e)=>{e.waitUntil(caches.keys().then((ks)=>Promise.all(ks.map((k)=>caches.delete(k)))).then(()=>self.registration.unregister()));});`
        );
    });

    app.get('/@vite/client', (_req, res) => {
      setNoCacheHeaders(res);
      res
        .status(200)
        .type('application/javascript')
        .send(`import "/node_modules/vite/dist/client/env.mjs";
const sheetsMap = new Map();
if (typeof document !== "undefined") {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    const id = el.getAttribute("data-vite-dev-id");
    if (id) sheetsMap.set(id, el);
  });
}
export function updateStyle(id, content) {
  if (typeof document === "undefined") return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, '..', 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'sw.js') {
            setNoCacheHeaders(res);
          } else if (base === 'index.html') {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('/{*splat}', (req, res) => {
      if (/\.(?:js|mjs|css|wasm|map)$/i.test(req.path || '')) {
        res.status(404).type('text/plain').send('Asset not found.');
        return;
      }
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const httpServer = createServer(app);
  attachLiveTranscribeWebSocket(httpServer);

  function startPayWayReconciliationWorker() {
    if (!isLiveGatewayConfigured()) return;
    let inFlight = false;
    const timer = setInterval(async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        await reconcilePendingBakongPayments({ maxChecks: 5 });
      } catch {
        // Non-fatal background worker
      } finally {
        inFlight = false;
      }
    }, 30_000);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`EDU server listening on http://0.0.0.0:${port}`);
    startPayWayReconciliationWorker();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
