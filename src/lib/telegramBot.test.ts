import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TELEGRAM_BOT_CONFIG,
  buildTelegramMainMenuKeyboard,
  buildTelegramReplyPayload,
  normalizeTelegramBotConfig,
  sanitizeBotLinkPath,
} from './telegramBot';

test('normalizeTelegramBotConfig sanitizes unsafe links and preserves menu buttons', () => {
  const normalized = normalizeTelegramBotConfig({
    botName: '  EDU Study Bot  ',
    botUsername: '@edu_bot_test',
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
  const startReply = buildTelegramReplyPayload(DEFAULT_TELEGRAM_BOT_CONFIG, {
    text: '/start',
    lang: 'km',
  });
  assert.equal(startReply.matchedType, 'welcome');
  assert.ok(startReply.inlineKeyboard.length >= 2);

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
  assert.ok(ruleReply.text.includes('$1.00 = 100 Credit'));
});
