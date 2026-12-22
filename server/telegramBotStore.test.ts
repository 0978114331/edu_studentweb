import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSafeTelegramBotSnapshot,
  maskSecretToken,
  saveTelegramBotSettings,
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
