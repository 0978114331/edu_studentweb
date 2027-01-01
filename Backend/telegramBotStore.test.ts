import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSafeTelegramBotSnapshot,
  maskSecretToken,
  processTelegramWebhookUpdate,
  saveTelegramBotSettings,
  syncTelegramCommandsAndWebhook,
  verifyTelegramWebhookSecretHeader,
} from './telegramBotStore';

test('maskSecretToken hides middle of bot tokens safely', () => {
  assert.equal(maskSecretToken(''), null);
  assert.equal(maskSecretToken('short'), '••••••••');
  assert.equal(maskSecretToken('123456:ABCDEF_secret_9876'), '1234••••9876');
});

test('saveTelegramBotSettings never returns raw botToken in snapshot', () => {
  const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const prevSnapshot = getSafeTelegramBotSnapshot();
  delete process.env.TELEGRAM_WEBHOOK_SECRET;

  const snap = saveTelegramBotSettings({
    botToken: '99887766:AAbbCCddEEffGGhhIIjj',
    webhookSecret: 'hook-secret-123',
    config: {
      botName: 'EDU Test Bot',
      botUsername: '@edu_test_bot',
      menuColumns: 2,
    },
  });

  assert.equal(snap.config.botName, 'EDU Test Bot');
  assert.equal(snap.tokenConfigured, true);
  assert.equal(snap.tokenPreview, '9988••••IIjj');
  assert.equal(JSON.stringify(snap).includes('AAbbCCddEEffGGhh'), false);
  assert.equal(verifyTelegramWebhookSecretHeader('hook-secret-123'), true);
  assert.equal(verifyTelegramWebhookSecretHeader('wrong-secret'), false);

  const cleared = saveTelegramBotSettings({
    clearBotToken: true,
    clearWebhookSecret: true,
    config: prevSnapshot.config,
  });
  assert.equal(getSafeTelegramBotSnapshot().config.botName, prevSnapshot.config.botName);
  assert.equal(cleared.webhookSecretConfigured, Boolean(prevSecret));

  if (prevSecret) process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
});

test('saveTelegramBotSettings rejects invalid webhook secret characters cleanly', () => {
  assert.throws(
    () =>
      saveTelegramBotSettings({
        webhookSecret: 'ID: 9051876956',
      }),
    /Webhook Secret/i
  );
});

test('processTelegramWebhookUpdate dispatches authorized admin /pending, /find, /confirm commands and pay_ok callback', async () => {
  const prevSnapshot = getSafeTelegramBotSnapshot();
  const prevAdminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID;
  const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const originalFetch = globalThis.fetch;

  process.env.TELEGRAM_ADMIN_CHAT_ID = '555000111';
  delete process.env.TELEGRAM_WEBHOOK_SECRET;

  saveTelegramBotSettings({
    botToken: '11223344:AAbbCCddEEffGGhhIIjjKK',
    adminChatId: '555000111',
    config: {
      ...prevSnapshot.config,
      enabled: true,
    },
  });

  const apiCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === 'string' ? input : input.toString();
    const method = urlStr.split('/').pop() || '';
    let parsedBody: Record<string, unknown> = {};
    if (typeof init?.body === 'string') {
      parsedBody = JSON.parse(init.body) as Record<string, unknown>;
    }
    apiCalls.push({ method, body: parsedBody });
    if (method === 'getMe') {
      return new Response(JSON.stringify({ ok: true, result: { username: 'edu_admin_bot' } }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), { status: 200 });
  }) as typeof fetch;

  try {
    // 1. syncTelegramCommandsAndWebhook persists webhookSecret even when botToken is unchanged
    const syncRes = await syncTelegramCommandsAndWebhook({
      webhookUrl: 'https://edu.example.com/api/telegram/webhook',
      webhookSecret: 'persisted-secret-99',
    });
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.commandsSynced, true);
    assert.equal(syncRes.webhookSynced, true);
    assert.equal(verifyTelegramWebhookSecretHeader('persisted-secret-99'), true);

    // 2. Unauthorized user cannot invoke pay_ok callback
    const deniedOutcome = await processTelegramWebhookUpdate({
      callback_query: {
        id: 'cb-denied',
        data: 'pay_ok:EDU-OLD-1',
        from: { id: 999999, username: 'intruder' },
        message: { message_id: 10, chat: { id: 999999 } },
      },
    });
    assert.equal(deniedOutcome.matchedType, 'payment_review_denied');

    // 3. Authorized admin invokes /find and /confirm for an hours-old order
    const seenCommands: Array<{ command: string; query: string }> = [];
    const findOutcome = await processTelegramWebhookUpdate(
      {
        message: {
          message_id: 11,
          chat: { id: 555000111 },
          from: { id: 555000111, username: 'admin_boss' },
          text: '/find oldbuyer@example.com',
        },
      },
      {
        onAdminCommand: async ({ command, query }) => {
          seenCommands.push({ command, query });
          return {
            ok: true,
            text: 'Found EDU-OLD-1 ($5.00)',
            inlineKeyboard: [[{ text: 'Confirm', callbackData: 'pay_ok:EDU-OLD-1' }]],
          };
        },
      }
    );
    assert.equal(findOutcome.matchedType, 'admin_find');
    assert.deepEqual(seenCommands[0], { command: 'find', query: 'oldbuyer@example.com' });

    const confirmOutcome = await processTelegramWebhookUpdate(
      {
        message: {
          message_id: 12,
          chat: { id: 555000111 },
          from: { id: 555000111, username: 'admin_boss' },
          text: '/confirm EDU-OLD-1',
        },
      },
      {
        onAdminCommand: async ({ command, query }) => {
          seenCommands.push({ command, query });
          return { ok: true, text: `Confirmed ${query}` };
        },
      }
    );
    assert.equal(confirmOutcome.matchedType, 'admin_confirm');
    assert.deepEqual(seenCommands[1], { command: 'confirm', query: 'EDU-OLD-1' });

    // 4. Authorized admin taps pay_ok:EDU-OLD-1 inline button
    let approvedId = '';
    const cbOutcome = await processTelegramWebhookUpdate(
      {
        callback_query: {
          id: 'cb-ok',
          data: 'pay_ok:EDU-OLD-1',
          from: { id: 555000111, username: 'admin_boss' },
          message: { message_id: 13, chat: { id: 555000111 }, text: 'Order EDU-OLD-1' },
        },
      },
      {
        onPaymentReviewAction: async ({ action, caseId }) => {
          if (action === 'approve') approvedId = caseId;
          return { ok: true, message: `Confirmed ${caseId}` };
        },
      }
    );
    assert.equal(cbOutcome.matchedType, 'payment_approve');
    assert.equal(approvedId, 'EDU-OLD-1');
    assert.equal(apiCalls.some((c) => c.method === 'editMessageText'), true);
  } finally {
    globalThis.fetch = originalFetch;
    saveTelegramBotSettings({
      clearBotToken: true,
      clearWebhookSecret: true,
      adminChatId: '',
      config: prevSnapshot.config,
    });
    if (prevAdminChatId !== undefined) process.env.TELEGRAM_ADMIN_CHAT_ID = prevAdminChatId;
    else delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    if (prevSecret !== undefined) process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
    else delete process.env.TELEGRAM_WEBHOOK_SECRET;
  }
});

