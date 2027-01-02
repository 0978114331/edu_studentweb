import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as healthMod from '../api/health';
import * as chatMod from '../api/ai/chat';
import * as toolMod from '../api/ai/tool';
import * as imageMod from '../api/ai/image';
import * as transcribeMod from '../api/ai/transcribe';
import * as statsMod from '../api/stats';
import * as serverPrompts from './aiPrompts.ts';
import * as apiPrompts from '../api/_lib/aiPrompts';
import * as serverRouter from './aiRouter.ts';
import * as apiRouter from '../api/_lib/aiRouter';
import * as apiSettingsStore from '../api/_lib/adminSettingsStore';
import * as apiWalletStore from '../api/_lib/walletStore';

type NodeHandler = (req: http.IncomingMessage, res: http.ServerResponse) => Promise<void>;

function resolveHandler(mod: unknown): NodeHandler {
  if (typeof mod === 'function') return mod as NodeHandler;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const inner = (mod as { default: unknown }).default;
    if (typeof inner === 'function') return inner as NodeHandler;
    if (inner && typeof inner === 'object' && 'default' in inner) {
      const deep = (inner as { default: unknown }).default;
      if (typeof deep === 'function') return deep as NodeHandler;
    }
  }
  throw new TypeError('Could not resolve default handler export');
}

const healthHandler = resolveHandler(healthMod);
const chatHandler = resolveHandler(chatMod);
const toolHandler = resolveHandler(toolMod);
const imageHandler = resolveHandler(imageMod);
const transcribeHandler = resolveHandler(transcribeMod);
const statsHandler = resolveHandler(statsMod);

async function invokeHandler(
  handler: NodeHandler,
  method: string,
  body?: unknown
): Promise<{ status: number; json: unknown }> {
  const server = http.createServer((req, res) => {
    handler(req, res).catch((err) => {
      res.statusCode = 500;
      res.end(String(err));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, {
      method,
      headers: {
        Connection: 'close',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return {
      status: res.status,
      json: text ? JSON.parse(text) : null,
    };
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('Vercel /api/health handler returns ok JSON with provider booleans on GET and 405 on POST', async () => {
  const ok = await invokeHandler(healthHandler, 'GET');
  assert.equal(ok.status, 200);
  const body = ok.json as {
    ok: boolean;
    aiConfigured: boolean;
    geminiConfigured: boolean;
    openAiConfigured: boolean;
    anthropicConfigured: boolean;
  };
  assert.equal(body.ok, true);
  assert.equal(typeof body.aiConfigured, 'boolean');
  assert.equal(typeof body.geminiConfigured, 'boolean');
  assert.equal(typeof body.openAiConfigured, 'boolean');
  assert.equal(typeof body.anthropicConfigured, 'boolean');

  const wrong = await invokeHandler(healthHandler, 'POST');
  assert.equal(wrong.status, 405);
});

test('Vercel /api/ai/chat handler enforces POST, validates empty payload, and detects missing API keys', async () => {
  const wrong = await invokeHandler(chatHandler, 'GET');
  assert.equal(wrong.status, 405);

  const badRes = await invokeHandler(chatHandler, 'POST', { messages: [] });
  assert.equal(badRes.status, 400);

  const prevGemini = process.env.GEMINI_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const prevAnthropic = process.env.ANTHROPIC_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const missingKeyRes = await invokeHandler(chatHandler, 'POST', {
      messages: [{ role: 'user', content: 'Hello' }],
    });
    assert.equal(missingKeyRes.status, 503);
  } finally {
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevOpenAi !== undefined) process.env.OPENAI_API_KEY = prevOpenAi;
    if (prevAnthropic !== undefined) process.env.ANTHROPIC_API_KEY = prevAnthropic;
  }
});

test('Vercel /api/ai/tool handler enforces POST and validates empty input cleanly', async () => {
  const wrong = await invokeHandler(toolHandler, 'GET');
  assert.equal(wrong.status, 405);

  const badRes = await invokeHandler(toolHandler, 'POST', {
    slug: 'ai-programming',
    input: '   ',
  });
  assert.equal(badRes.status, 400);
});

test('Vercel /api/ai/image handler enforces POST, missing keys check, and request validation', async () => {
  const wrong = await invokeHandler(imageHandler, 'GET');
  assert.equal(wrong.status, 405);

  const prevOpenAi = process.env.OPENAI_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const missing = await invokeHandler(imageHandler, 'POST', { mode: 'generate', prompt: 'A sunset' });
    assert.equal(missing.status, 503);

    process.env.OPENAI_API_KEY = 'sk-test-placeholder';
    const emptyPrompt = await invokeHandler(imageHandler, 'POST', { mode: 'generate', prompt: '  ' });
    assert.equal(emptyPrompt.status, 400);

    const badTryOn = await invokeHandler(imageHandler, 'POST', {
      mode: 'tryon',
      personDataUrl: 'not-a-data-url',
    });
    assert.equal(badTryOn.status, 400);

    const badRetouch = await invokeHandler(imageHandler, 'POST', {
      mode: 'retouch',
      personDataUrl: 'invalid',
    });
    assert.equal(badRetouch.status, 400);
  } finally {
    if (prevOpenAi === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = prevOpenAi;
    }
    if (prevGemini === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevGemini;
    }
  }
});

test('Vercel /api/ai/transcribe enforces POST, codec-aware audio validation, and API key checks', async () => {
  const wrong = await invokeHandler(transcribeHandler, 'GET');
  assert.equal(wrong.status, 405);

  const badAudio = await invokeHandler(transcribeHandler, 'POST', {
    audioBase64: '',
    mimeType: 'audio/webm',
  });
  assert.equal(badAudio.status, 400);

  const badMime = await invokeHandler(transcribeHandler, 'POST', {
    audioBase64: 'AAAA',
    mimeType: 'text/plain',
  });
  assert.equal(badMime.status, 400);

  const prevGemini = process.env.GEMINI_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const missing = await invokeHandler(transcribeHandler, 'POST', {
      audioBase64: 'AAAA',
      mimeType: 'audio/webm',
    });
    assert.equal(missing.status, 503);

    // iOS Safari video/mp4 or m4a with codec suffix must normalize to audio/mp4 and reach 503 (not 400 BAD_AUDIO)
    const iosMime = await invokeHandler(transcribeHandler, 'POST', {
      audioBase64: 'AAAA',
      mimeType: 'video/mp4;codecs=avc1',
    });
    assert.equal(iosMime.status, 503);

    const m4aMime = await invokeHandler(transcribeHandler, 'POST', {
      audioBase64: 'AAAA',
      mimeType: 'audio/x-m4a;codecs=mp4a.40.2',
    });
    assert.equal(m4aMime.status, 503);
  } finally {
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevOpenAi !== undefined) process.env.OPENAI_API_KEY = prevOpenAi;
  }
});

test('Server and Vercel AI prompt helpers produce identical outputs', () => {
  const sampleMsgs = [
    { role: 'user', content: 'Hi', attachments: [{ name: 'a.png', mimeType: 'image/png', kind: 'image', data: 'abc' }] },
    { role: 'assistant', content: 'Hello' },
    { role: 'user', content: 'Next' },
  ];
  assert.deepEqual(apiPrompts.buildChatContents(sampleMsgs), serverPrompts.buildChatContents(sampleMsgs));
  assert.equal(
    apiPrompts.getToolSystemInstruction('ai-programming', 'Code', 'Desc', 'km'),
    serverPrompts.getToolSystemInstruction('ai-programming', 'Code', 'Desc', 'km')
  );
  assert.deepEqual(
    apiPrompts.mapGeminiError(new Error('GEMINI_API_KEY_MISSING')),
    serverPrompts.mapGeminiError(new Error('GEMINI_API_KEY_MISSING'))
  );
  assert.deepEqual(
    apiRouter.resolveProviderOrder({
      slug: 'ai-writing',
      configured: { gemini: true, openai: true, anthropic: true },
      settings: { defaultAiEngine: 'anthropic', autoFailover: true },
    }),
    serverRouter.resolveProviderOrder({
      slug: 'ai-writing',
      configured: { gemini: true, openai: true, anthropic: true },
      settings: { defaultAiEngine: 'anthropic', autoFailover: true },
    })
  );
});

test('Vercel /api/stats handler responds on GET cleanly and rejects POST with 405', async () => {
  const ok = await invokeHandler(statsHandler, 'GET');
  assert.equal(ok.status, 200);
  const body = ok.json as { configured: boolean; stats: unknown; cached: boolean };
  assert.equal(typeof body.configured, 'boolean');
  assert.equal(typeof body.cached, 'boolean');

  const wrong = await invokeHandler(statsHandler, 'POST');
  assert.equal(wrong.status, 405);
});

test('Vercel /api/ai/chat and /api/ai/tool execute cleanly when only Claude (Anthropic) is configured', async () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const prevAnthropic = process.env.ANTHROPIC_API_KEY;
  const origFetch = globalThis.fetch;

  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test-mock';

  try {
    // 1. Test /api/ai/chat SSE stream with Claude-only response
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith('http://127.0.0.1:')) {
        return origFetch(target, init);
      }
      assert.match(target, /api\.anthropic\.com\/v1\/messages/);
      const ssePayload = [
        'event: content_block_delta',
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"```html\\n<div>Card</div>\\n```"}}',
        '',
        'event: message_stop',
        'data: {"type":"message_stop"}',
        '',
      ].join('\n');
      return new Response(ssePayload, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    const chatServer = http.createServer((req, res) => {
      chatHandler(req, res).catch((err) => {
        res.statusCode = 500;
        res.end(String(err));
      });
    });
    await new Promise<void>((resolve) => chatServer.listen(0, '127.0.0.1', resolve));
    const chatAddr = chatServer.address();
    const chatPort = typeof chatAddr === 'object' && chatAddr ? chatAddr.port : 0;

    try {
      const chatRes = await origFetch(`http://127.0.0.1:${chatPort}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Connection: 'close' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'Write an HTML card' }],
          lang: 'km',
        }),
      });
      assert.equal(chatRes.status, 200);
      const sseBody = await chatRes.text();
      assert.match(sseBody, /"engine":"anthropic"/);
      assert.match(sseBody, /<div>Card<\/div>/);
      assert.match(sseBody, /"done":true/);
    } finally {
      chatServer.closeAllConnections?.();
      await new Promise<void>((resolve) => chatServer.close(() => resolve()));
    }

    // 2. Test /api/ai/tool JSON execution with Claude-only response
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith('http://127.0.0.1:')) {
        return origFetch(target, init);
      }
      assert.match(target, /api\.anthropic\.com\/v1\/messages/);
      return new Response(
        JSON.stringify({
          model: 'claude-sonnet-4-5-20250929',
          content: [{ type: 'text', text: 'Complete runnable code from Claude.' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const toolRes = await invokeHandler(toolHandler, 'POST', {
      slug: 'ai-programming',
      input: 'Build a counter button in React',
      lang: 'en',
    });
    assert.equal(toolRes.status, 200);
    const toolBody = toolRes.json as { output: string; engine: string };
    assert.equal(toolBody.engine, 'anthropic');
    assert.equal(toolBody.output, 'Complete runnable code from Claude.');
  } finally {
    globalThis.fetch = origFetch;
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
    if (prevAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevAnthropic;
  }
});

test('Vercel /api/ai/image requires authentication for Pro tool access when API key is configured', async () => {
  const prevOpenAi = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'sk-test-dummy-key';
  try {
    const res = await invokeHandler(imageHandler, 'POST', {
      prompt: 'A minimalist university emblem',
      aspectRatio: '1:1',
    });
    assert.equal(res.status, 401);
    const body = res.json as { code?: string };
    assert.equal(body.code, 'AUTHENTICATION_REQUIRED');
  } finally {
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
  }
});

test('Vercel /api/ai/tool enforces Admin Pro/Credit overrides and deducts configured Credit/Use on success', async () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevOpenAi = process.env.OPENAI_API_KEY;
  const prevAnthropic = process.env.ANTHROPIC_API_KEY;
  const origFetch = globalThis.fetch;

  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test-mock';
  apiSettingsStore.resetServerStoreForTests();
  apiWalletStore.resetWalletStoreForTests();

  const invokeWithAuth = async (body: unknown, token?: string) => {
    const srv = http.createServer((req, res) => {
      toolHandler(req, res).catch((err) => {
        res.statusCode = 500;
        res.end(String(err));
      });
    });
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const addr = srv.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      const r = await origFetch(`http://127.0.0.1:${port}/`, {
        method: 'POST',
        headers: {
          Connection: 'close',
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      const text = await r.text();
      return { status: r.status, json: text ? JSON.parse(text) : null };
    } finally {
      srv.closeAllConnections?.();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  };

  try {
    apiSettingsStore.saveLocalAdminSettings({
      toolPlanOverrides: {
        'ai-programming': { is_pro: true, cost: 3, price: 0.15 },
      },
      updatedAt: new Date().toISOString(),
    });

    await apiWalletStore.adminManageUserProAndCreditsInStore({
      adminId: 'user-admin-1',
      userId: 'user-vercel-credits',
      email: 'vercelcredits@example.com',
      creditMode: 'set',
      creditAmount: 5,
      plan: 'free',
    });

    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
      const target = String(url);
      if (target.startsWith('http://127.0.0.1:')) {
        return origFetch(target, init);
      }
      return new Response(
        JSON.stringify({
          model: 'claude-sonnet-4-5-20250929',
          content: [{ type: 'text', text: 'Synced tool output.' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const guestDenied = await invokeWithAuth({ slug: 'ai-programming', input: 'Hello' });
    assert.equal(guestDenied.status, 401);
    assert.equal((guestDenied.json as { code?: string }).code, 'AUTHENTICATION_REQUIRED');

    const okRun = await invokeWithAuth(
      { slug: 'ai-programming', input: 'Write Python code' },
      'mock-access-token-user-vercel-credits'
    );
    assert.equal(okRun.status, 200);
    const okBody = okRun.json as {
      output?: string;
      wallet?: { charged?: number; credit?: number };
    };
    assert.equal(okBody.output, 'Synced tool output.');
    assert.equal(okBody.wallet?.charged, 3);
    assert.equal(okBody.wallet?.credit, 2);

    // Next call with 2 credits remaining (tool costs 3) must reject cleanly with 403 INSUFFICIENT_CREDIT
    const lowDenied = await invokeWithAuth(
      { slug: 'ai-programming', input: 'Write another script' },
      'mock-access-token-user-vercel-credits'
    );
    assert.equal(lowDenied.status, 403);
    assert.equal((lowDenied.json as { code?: string }).code, 'INSUFFICIENT_CREDIT');

    // Toggle tool to Free -> succeeds with 0 credit deduction
    apiSettingsStore.saveLocalAdminSettings({
      toolPlanOverrides: {
        'ai-programming': { is_pro: false, cost: 0, price: 0 },
      },
      updatedAt: new Date().toISOString(),
    });
    const freeRun = await invokeWithAuth(
      { slug: 'ai-programming', input: 'Write free script' },
      'mock-access-token-user-vercel-credits'
    );
    assert.equal(freeRun.status, 200);
    assert.equal((freeRun.json as { wallet?: unknown }).wallet, undefined);
  } finally {
    globalThis.fetch = origFetch;
    apiSettingsStore.resetServerStoreForTests();
    apiWalletStore.resetWalletStoreForTests();
    if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGemini;
    if (prevOpenAi === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOpenAi;
    if (prevAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = prevAnthropic;
  }
});


