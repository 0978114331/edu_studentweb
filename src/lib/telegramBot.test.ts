import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TELEGRAM_BOT_CONFIG,
  buildTelegramMainMenuKeyboard,
  buildTelegramReplyPayload,
  checkTelegramAutoReplyQuota,
  detectTelegramBotSelfChatWarning,
  formatTelegramApiFailureMessage,
  normalizeTelegramAdminChatId,
  normalizeTelegramBotConfig,
  normalizeTelegramBotTokenInput,
  sanitizeBotLinkPath,
  validateTelegramWebhookSecret,
} from './telegramBot';

test('normalizeTelegramBotConfig sanitizes unsafe links and preserves menu buttons', () => {
  const normalized = normalizeTelegramBotConfig({
    botName: '  EDU Study Bot  ',
    botUsername: '@edu_bot_test',
    maxAutoRepliesPerDay: 25,
    menuColumns: 1,
    menuButtons: [
      {
        id: 'b1',
        emoji: '🎓',
        labelKm: 'មេរៀន',
        labelEn: 'Courses',
        callbackData: 'menu_courses',
        actionType: 'link',
        replyTextKm: 'បើកមេរៀន',
        replyTextEn: 'Open courses',
        linkPath: 'javascript:alert(1)',
      },
      {
        id: 'b2',
        emoji: '🤖',
        labelKm: 'AI',
        labelEn: 'AI Tools',
        callbackData: 'menu_ai',
        actionType: 'link',
        replyTextKm: 'បើក AI',
        replyTextEn: 'Open AI',
        linkPath: '/toolai',
      },
    ],
  });

  assert.equal(normalized.botName, 'EDU Study Bot');
  assert.equal(normalized.botUsername, 'edu_bot_test');
  assert.equal(normalized.maxAutoRepliesPerDay, 25);
  assert.equal(normalized.menuColumns, 1);
  assert.equal(normalized.menuButtons[0].linkPath, undefined);
  assert.equal(normalized.menuButtons[1].linkPath, '/toolai');
  assert.equal(sanitizeBotLinkPath('data:text/html,xss'), undefined);
});

test('buildTelegramMainMenuKeyboard chunks inline buttons according to menuColumns', () => {
  const twoColRows = buildTelegramMainMenuKeyboard(DEFAULT_TELEGRAM_BOT_CONFIG, {
    baseUrl: 'https://edu.example.com',
    lang: 'km',
  });
  assert.equal(twoColRows.length, 3);
  assert.equal(twoColRows[0].length, 2);
});

test('buildTelegramReplyPayload handles /start, callback menu selection, and keyword rules', () => {
  const startReply = buildTelegramMainMenuKeyboard(DEFAULT_TELEGRAM_BOT_CONFIG);
  assert.ok(startReply.length >= 2);

  const welcome = buildTelegramReplyPayload(DEFAULT_TELEGRAM_BOT_CONFIG, {
    text: '/start',
    lang: 'km',
  });
  assert.equal(welcome.matchedType, 'welcome');
  assert.ok(welcome.inlineKeyboard.length >= 2);

  const menuReply = buildTelegramReplyPayload(DEFAULT_TELEGRAM_BOT_CONFIG, {
    callbackData: 'menu_pricing',
    baseUrl: 'https://edu.example.com',
    lang: 'km',
  });
  assert.equal(menuReply.matchedType, 'menu');
  assert.ok(menuReply.text.includes('Credit'));
  assert.equal(menuReply.inlineKeyboard[0][0].url, 'https://edu.example.com/pricing');

  const ruleReply = buildTelegramReplyPayload(DEFAULT_TELEGRAM_BOT_CONFIG, {
    text: 'តើតម្លៃប៉ុន្មាន?',
    lang: 'km',
  });
  assert.equal(ruleReply.matchedType, 'rule');
  assert.ok(ruleReply.text.includes('$1.00 = 20 Credit'));
});

test('checkTelegramAutoReplyQuota enforces per-day auto-reply cap and allows 0 unlimited', () => {
  const usage = {
    '12345': { date: '2026-12-21', count: 5 },
  };
  const unlimited = checkTelegramAutoReplyQuota(usage, '12345', 0, '2026-12-21');
  assert.equal(unlimited.allowed, true);
  assert.equal(unlimited.remaining, null);

  const blocked = checkTelegramAutoReplyQuota(usage, '12345', 5, '2026-12-21');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);

  const nextDay = checkTelegramAutoReplyQuota(usage, '12345', 5, '2026-12-22');
  assert.equal(nextDay.allowed, true);
  assert.equal(nextDay.usedToday, 0);
  assert.equal(nextDay.remaining, 5);
});

test('validateTelegramWebhookSecret rejects Chat ID prefixes and spaces cleanly', () => {
  const invalidColon = validateTelegramWebhookSecret('ID: 9051876956');
  assert.equal(invalidColon.valid, false);
  assert.ok(invalidColon.reasonKm && invalidColon.reasonEn);

  const emptyAllowed = validateTelegramWebhookSecret('   ');
  assert.equal(emptyAllowed.valid, true);
  assert.equal(emptyAllowed.normalized, '');

  const validToken = validateTelegramWebhookSecret(' edu_secret-2026 ');
  assert.equal(validToken.valid, true);
  assert.equal(validToken.normalized, 'edu_secret-2026');
});

test('normalizeTelegramAdminChatId strips ID prefixes cleanly', () => {
  assert.equal(normalizeTelegramAdminChatId('ID: 9051876956'), '9051876956');
  assert.equal(normalizeTelegramAdminChatId('chat_id: -100123456789'), '-100123456789');
  assert.equal(normalizeTelegramAdminChatId(' @edu_admin '), '@edu_admin');
});

test('normalizeTelegramBotTokenInput extracts raw token from BotFather copy-paste text', () => {
  assert.equal(
    normalizeTelegramBotTokenInput(
      'Use this token to access the HTTP API:\n123456789:AAH1234567890abcdefghijklmnop'
    ),
    '123456789:AAH1234567890abcdefghijklmnop'
  );
  assert.equal(
    normalizeTelegramBotTokenInput('  "987654321:BBx_tokenValue1234567890"  '),
    '987654321:BBx_tokenValue1234567890'
  );
});

test('formatTelegramApiFailureMessage gives actionable Khmer and English hints', () => {
  assert.match(formatTelegramApiFailureMessage('Bad Request: chat not found', true), /\/start/);
  assert.match(formatTelegramApiFailureMessage('Bad Request: chat not found', false), /\/start/);
  assert.match(
    formatTelegramApiFailureMessage("Forbidden: bots can't send messages to bots", true),
    /Chat ID/
  );
  assert.match(formatTelegramApiFailureMessage('Unauthorized', true), /Bot Token/);
});

test('detectTelegramBotSelfChatWarning catches using the Bot ID as Admin Chat ID', () => {
  const token = '9051876956:AAErPpfL_exampleTokenValue12345';
  const warn = detectTelegramBotSelfChatWarning(token, 'ID: 9051876956', true);
  assert.ok(warn);
  assert.match(warn, /9051876956/);
  assert.equal(detectTelegramBotSelfChatWarning(token, '741852963', true), null);
});

test('DEFAULT_TELEGRAM_BOT_CONFIG buttons carry working link actions, #contact support route, and 20 Credits/USD', () => {
  const main = buildTelegramMainMenuKeyboard(DEFAULT_TELEGRAM_BOT_CONFIG, {
    baseUrl: 'https://edu.example.com',
    lang: 'km',
  });
  const flat = main.flat();
  assert.equal(flat.length, 6);
  assert.equal(flat[0].url, 'https://edu.example.com/courses');
  assert.equal(flat[1].url, 'https://edu.example.com/toolai');
  assert.equal(flat[2].url, 'https://edu.example.com/pricing');
  assert.equal(flat[3].url, 'https://edu.example.com/analytics');
  assert.equal(flat[4].url, 'https://edu.example.com/assistant');
  assert.equal(flat[5].url, 'https://edu.example.com/#contact');

  for (const cmd of ['/courses', '/toolai', '/pricing', '/analytics', '/tutor', '/contact']) {
    const res = buildTelegramReplyPayload(DEFAULT_TELEGRAM_BOT_CONFIG, {
      text: cmd,
      baseUrl: 'https://edu.example.com',
      lang: 'km',
    });
    assert.equal(res.matchedType, 'menu', `Expected ${cmd} to resolve to a menu payload`);
    assert.ok(res.inlineKeyboard[0]?.[0]?.url?.startsWith('https://edu.example.com/'));
  }

  const migrated = normalizeTelegramBotConfig({
    ...DEFAULT_TELEGRAM_BOT_CONFIG,
    autoReplies: [
      {
        id: 'rule_price',
        keyword: 'តម្លៃ',
        matchMode: 'contains',
        replyKm: '💎 អត្រាបញ្ចូល Credit គឺ $1.00 = 100 Credit។',
        replyEn: '💎 Standard rate is $1.00 = 100 Credits.',
        attachMainMenu: true,
      },
    ],
  });
  assert.match(migrated.autoReplies[0].replyKm, /\$1\.00 = 20 Credit/);
  assert.match(migrated.autoReplies[0].replyEn, /\$1\.00 = 20 Credits/);
});
