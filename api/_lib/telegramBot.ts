export type TelegramMenuActionType = 'reply' | 'link' | 'ai_prompt';

export interface TelegramMenuButton {
  id: string;
  emoji: string;
  labelKm: string;
  labelEn: string;
  callbackData: string;
  actionType: TelegramMenuActionType;
  replyTextKm: string;
  replyTextEn: string;
  linkPath?: string;
}

export interface TelegramAutoReplyRule {
  id: string;
  keyword: string;
  matchMode: 'contains' | 'exact';
  replyKm: string;
  replyEn: string;
  attachMainMenu: boolean;
}

export interface TelegramAdminAlertsConfig {
  enabled: boolean;
  adminChatId: string;
  notifyOnNewUser: boolean;
  notifyOnFeedback: boolean;
  notifyOnSystemError: boolean;
  notifyOnUserActivity: boolean;
}

export interface TelegramBotConfig {
  enabled: boolean;
  botName: string;
  botUsername: string;
  defaultLang: 'km' | 'en';
  welcomeMessageKm: string;
  welcomeMessageEn: string;
  aiFallbackEnabled: boolean;
  maxAutoRepliesPerDay: number;
  menuColumns: 1 | 2;
  menuButtons: TelegramMenuButton[];
  autoReplies: TelegramAutoReplyRule[];
  adminAlerts: TelegramAdminAlertsConfig;
  updatedAt: string;
}

export interface TelegramDailyUsageEntry {
  date: string;
  count: number;
}

export interface TelegramInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
  internalPath?: string;
}

export interface TelegramBuiltReply {
  text: string;
  inlineKeyboard: TelegramInlineButton[][];
  matchedType: 'welcome' | 'menu' | 'rule' | 'ai_fallback' | 'default' | 'quota_limit';
  matchedLabel?: string;
  shouldCallAi?: boolean;
}

export const DEFAULT_TELEGRAM_BOT_CONFIG: TelegramBotConfig = {
  enabled: true,
  botName: 'EDU assistant',
  botUsername: 'edukh_ai_bot',
  defaultLang: 'km',
  welcomeMessageKm:
    'សួស្តី! សូមស្វាគមន៍មកកាន់ EDU assistant 🎓\nសូមជ្រើសរើសម៉ឺនុយខាងក្រោម ឬវាយសំណួររបស់អ្នកមកកាន់ខ្ញុំ៖',
  welcomeMessageEn:
    'Welcome to EDU assistant 🎓\nChoose a menu option below or send me your study question anytime:',
  aiFallbackEnabled: true,
  maxAutoRepliesPerDay: 0,
  menuColumns: 2,
  menuButtons: [
    {
      id: 'btn_courses',
      emoji: '📚',
      labelKm: 'មេរៀនសិក្សា',
      labelEn: 'Courses',
      callbackData: 'menu_courses',
      actionType: 'link',
      replyTextKm:
        '📚 មេរៀនសិក្សារបស់ EDU គ្របដណ្តប់ គណិតវិទ្យា អង់គ្លេស កូដ និងជំនាញឌីជីថល។\nចូលទៅកាន់ទំព័រមេរៀនដើម្បីចាប់ផ្តើមរៀនឥឡូវនេះ!',
      replyTextEn:
        '📚 Explore EDU interactive courses across Math, English, Coding, and Digital Skills.',
      linkPath: '/courses',
    },
    {
      id: 'btn_toolai',
      emoji: '🤖',
      labelKm: 'ឧបករណ៍ AI',
      labelEn: 'AI Tools',
      callbackData: 'menu_toolai',
      actionType: 'link',
      replyTextKm:
        '🤖 ប្រព័ន្ធ EDU មានឧបករណ៍ AI ជំនួយការសិក្សា ១៦+ ប្រភេទ (សរសេរអត្ថបទ បកប្រែខ្មែរ-អង់គ្លេស ដោះស្រាយលំហាត់ និងថតរូប AI)។',
      replyTextEn:
        '🤖 Access 16+ EDU AI tools for essays, Khmer-English translation, step-by-step math solving, and Photo Studio.',
      linkPath: '/toolai',
    },
    {
      id: 'btn_pricing',
      emoji: '💳',
      labelKm: 'គម្រោង & Credit',
      labelEn: 'Plans & Credit',
      callbackData: 'menu_pricing',
      actionType: 'link',
      replyTextKm:
        '💳 គម្រោង Pro និងការបញ្ចូល Credit អាចទូទាត់រហ័សតាម ABA Pay, KHQR, Wing ឬ Visa ($1.00 = 20 Credit · 1 Credit = $0.05)។',
      replyTextEn:
        '💳 Upgrade to Pro or top up Credits quickly via ABA Pay, KHQR, Wing, or Visa ($1.00 = 20 Credits · 1 Credit = $0.05).',
      linkPath: '/pricing',
    },
    {
      id: 'btn_analysis',
      emoji: '📊',
      labelKm: 'វិភាគការប្រើប្រាស់',
      labelEn: 'Analytics',
      callbackData: 'menu_analysis',
      actionType: 'link',
      replyTextKm:
        '📊 ពិនិត្យមើលរបាយការណ៍ប្រើប្រាស់ Credit សរុប និងឧបករណ៍ AI របស់អ្នកក្នុងទំព័រ Analysis។',
      replyTextEn:
        '📊 Track your real-time credit usage, spend telemetry, and AI tool activity in EDU Analytics.',
      linkPath: '/analytics',
    },
    {
      id: 'btn_tutor',
      emoji: '✨',
      labelKm: 'សួរ AI Tutor',
      labelEn: 'Ask AI Tutor',
      callbackData: 'menu_tutor',
      actionType: 'link',
      replyTextKm:
        '✨ សូមផ្ញើសំណួរមេរៀន ឬលំហាត់របស់អ្នកមកឥឡូវនេះ — ប្រព័ន្ធ AI Tutor នឹងជួយឆ្លើយតបភ្លាមៗ!',
      replyTextEn:
        '✨ Send your study question or homework prompt now — AI Tutor is ready to help!',
      linkPath: '/assistant',
    },
    {
      id: 'btn_support',
      emoji: '📞',
      labelKm: 'ទំនាក់ទំនង Admin',
      labelEn: 'Contact Support',
      callbackData: 'menu_support',
      actionType: 'link',
      replyTextKm:
        '📞 ត្រូវការជំនួយបញ្ចូល Credit ឬប្រើប្រាស់គណនី? សូមផ្ញើសារ ឬអ៊ីមែលមកក្រុមការងារ EDU ផ្ទាល់។',
      replyTextEn:
        '📞 Need help with Credits or your account? Send a message here or reach out to the EDU team.',
      linkPath: '/#contact',
    },
  ],
  autoReplies: [
    {
      id: 'rule_price',
      keyword: 'តម្លៃ',
      matchMode: 'contains',
      replyKm:
        '💎 អត្រាបញ្ចូល Credit គឺ $1.00 = 20 Credit (1 Credit = $0.05)។ អ្នកអាចពិនិត្យកញ្ចប់គម្រោង Pro នៅទំព័រ Pricing បាន។',
      replyEn: '💎 Standard rate is $1.00 = 20 Credits (1 Credit = $0.05). Check the Pricing page for Pro plans.',
      attachMainMenu: true,
    },
    {
      id: 'rule_credit',
      keyword: 'credit',
      matchMode: 'contains',
      replyKm:
        '🪙 អ្នកអាចបញ្ចូល Credit តាម KHQR / ABA Pay / Wing និងតាមដានប្រវត្តិ Credit ក្នុង Dashboard របស់អ្នក។',
      replyEn:
        '🪙 You can top up Credits via KHQR, ABA Pay, or Wing and track every transaction in your Dashboard.',
      attachMainMenu: true,
    },
    {
      id: 'rule_help',
      keyword: 'ជំនួយ',
      matchMode: 'contains',
      replyKm:
        '🙋‍♂️ សូមចុចលើប៊ូតុងម៉ឺនុយខាងក្រោមដើម្បីបើកមេរៀន ឧបករណ៍ AI ឬទាក់ទងក្រុមការងារ EDU។',
      replyEn:
        '🙋‍♂️ Use the menu buttons below to browse courses, launch AI tools, or contact EDU support.',
      attachMainMenu: true,
    },
  ],
  adminAlerts: {
    enabled: true,
    adminChatId: '',
    notifyOnNewUser: true,
    notifyOnFeedback: true,
    notifyOnSystemError: true,
    notifyOnUserActivity: true,
  },
  updatedAt: '2026-12-21T00:00:00.000Z',
};

const TELEGRAM_WEBHOOK_SECRET_RE = /^[A-Za-z0-9_-]{1,256}$/;

export function validateTelegramWebhookSecret(secret: unknown): {
  valid: boolean;
  normalized: string;
  reasonKm?: string;
  reasonEn?: string;
} {
  if (typeof secret !== 'string') {
    return { valid: true, normalized: '' };
  }
  const clean = secret.trim();
  if (!clean) {
    return { valid: true, normalized: '' };
  }
  if (!TELEGRAM_WEBHOOK_SECRET_RE.test(clean)) {
    return {
      valid: false,
      normalized: clean,
      reasonKm:
        'Webhook Secret អាចប្រើបានតែអក្សរ A-Z, a-z, 0-9, _ និង - ប៉ុណ្ណោះ (ហាមមានដកឃ្លា ឬសញ្ញា :)។ ប្រសិនបើជា Chat ID សូមបញ្ចូលក្នុងប្រអប់ Admin Chat ID វិញ ឬទុក Webhook Secret ទទេ។',
      reasonEn:
        'Webhook Secret may only contain A-Z, a-z, 0-9, _ and - (no spaces or colons). Put Chat IDs in Admin Alert Chat ID instead, or leave Webhook Secret blank.',
    };
  }
  return { valid: true, normalized: clean };
}

export function normalizeTelegramAdminChatId(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  let raw = String(value).trim();
  if (!raw) return '';
  raw = raw.replace(/^(?:chat_?id|user_?id|id)\s*[:=]\s*/i, '').trim();
  if (/^-?\d{4,20}$/.test(raw)) return raw;
  if (/^@[a-zA-Z0-9_]{3,64}$/.test(raw)) return raw;
  return raw.replace(/\s+/g, '').slice(0, 64);
}

function sanitizeString(value: unknown, fallback: string, maxLen: number): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

export function sanitizeBotLinkPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed.slice(0, 160);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 260);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function sanitizeCallbackData(value: unknown, fallbackIndex: number): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return cleaned || `menu_item_${fallbackIndex + 1}`;
}

const DEFAULT_LINK_PATHS_BY_ID: Record<string, string> = {
  btn_courses: '/courses',
  btn_toolai: '/toolai',
  btn_pricing: '/pricing',
  btn_analysis: '/analytics',
  btn_tutor: '/assistant',
  btn_support: '/#contact',
};

function migrateLegacyCreditCopy(text: string): string {
  return text.replace(/\$1\.00\s*=\s*100\s*(Credit|Credits)/gi, (_match, unit: string) => `$1.00 = 20 ${unit}`);
}

export function normalizeTelegramBotConfig(input: unknown): TelegramBotConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const defaults = DEFAULT_TELEGRAM_BOT_CONFIG;

  const rawButtons = Array.isArray(raw.menuButtons) ? raw.menuButtons : defaults.menuButtons;
  const seenCallbacks = new Set<string>();
  const menuButtons: TelegramMenuButton[] = rawButtons
    .slice(0, 12)
    .map((item, idx) => {
      const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      let callbackData = sanitizeCallbackData(row.callbackData, idx);
      while (seenCallbacks.has(callbackData)) {
        callbackData = `${callbackData.slice(0, 40)}_${idx}`;
      }
      seenCallbacks.add(callbackData);
      const id = sanitizeString(row.id, `btn_${idx + 1}`, 48);
      const explicitLink = sanitizeBotLinkPath(row.linkPath);
      const hasExplicitLinkKey = Object.prototype.hasOwnProperty.call(row, 'linkPath');
      const resolvedLink =
        explicitLink ?? (!hasExplicitLinkKey ? DEFAULT_LINK_PATHS_BY_ID[id] : undefined);
      const actionType: TelegramMenuActionType =
        row.actionType === 'link' || row.actionType === 'ai_prompt' ? row.actionType : 'reply';

      return {
        id,
        emoji: sanitizeString(row.emoji, '📌', 8),
        labelKm: sanitizeString(row.labelKm, `ម៉ឺនុយ ${idx + 1}`, 40),
        labelEn: sanitizeString(row.labelEn, `Menu ${idx + 1}`, 40),
        callbackData,
        actionType,
        replyTextKm: migrateLegacyCreditCopy(
          sanitizeString(row.replyTextKm, 'សូមអរគុណសម្រាប់ការជ្រើសរើសម៉ឺនុយនេះ។', 600)
        ),
        replyTextEn: migrateLegacyCreditCopy(
          sanitizeString(row.replyTextEn, 'Thank you for choosing this menu option.', 600)
        ),
        linkPath: resolvedLink,
      };
    });

  const rawRules = Array.isArray(raw.autoReplies) ? raw.autoReplies : defaults.autoReplies;
  const autoReplies: TelegramAutoReplyRule[] = rawRules
    .slice(0, 20)
    .map((item, idx) => {
      const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        id: sanitizeString(row.id, `rule_${idx + 1}`, 48),
        keyword: sanitizeString(row.keyword, `keyword_${idx + 1}`, 60),
        matchMode: row.matchMode === 'exact' ? 'exact' : 'contains',
        replyKm: migrateLegacyCreditCopy(
          sanitizeString(row.replyKm, 'សូមអរគុណសម្រាប់សាររបស់អ្នក។', 600)
        ),
        replyEn: migrateLegacyCreditCopy(
          sanitizeString(row.replyEn, 'Thank you for your message.', 600)
        ),
        attachMainMenu: row.attachMainMenu !== false,
      };
    });

  const rawAlerts =
    raw.adminAlerts && typeof raw.adminAlerts === 'object'
      ? (raw.adminAlerts as Record<string, unknown>)
      : {};

  return {
    enabled: raw.enabled !== false,
    botName: sanitizeString(raw.botName, defaults.botName, 60),
    botUsername: sanitizeString(raw.botUsername, defaults.botUsername, 48).replace(/^@/, ''),
    defaultLang: raw.defaultLang === 'en' ? 'en' : 'km',
    welcomeMessageKm: sanitizeString(raw.welcomeMessageKm, defaults.welcomeMessageKm, 800),
    welcomeMessageEn: sanitizeString(raw.welcomeMessageEn, defaults.welcomeMessageEn, 800),
    aiFallbackEnabled: raw.aiFallbackEnabled !== false,
    maxAutoRepliesPerDay:
      typeof raw.maxAutoRepliesPerDay === 'number' && Number.isFinite(raw.maxAutoRepliesPerDay)
        ? Math.max(0, Math.min(500, Math.floor(raw.maxAutoRepliesPerDay)))
        : defaults.maxAutoRepliesPerDay,
    menuColumns: raw.menuColumns === 1 ? 1 : 2,
    menuButtons: menuButtons.length > 0 ? menuButtons : defaults.menuButtons,
    autoReplies,
    adminAlerts: {
      enabled: rawAlerts.enabled !== false,
      adminChatId: normalizeTelegramAdminChatId(rawAlerts.adminChatId),
      notifyOnNewUser: rawAlerts.notifyOnNewUser !== false,
      notifyOnFeedback: rawAlerts.notifyOnFeedback !== false,
      notifyOnSystemError: rawAlerts.notifyOnSystemError !== false,
      notifyOnUserActivity: rawAlerts.notifyOnUserActivity !== false,
    },
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt.trim()
        : new Date().toISOString(),
  };
}

export function checkTelegramAutoReplyQuota(
  usageMap: Record<string, TelegramDailyUsageEntry> | undefined,
  chatKey: string,
  maxAutoRepliesPerDay: number,
  dateKey = new Date().toISOString().slice(0, 10)
): { allowed: boolean; usedToday: number; limit: number; remaining: number | null } {
  const limit = Math.max(0, Math.floor(Number(maxAutoRepliesPerDay) || 0));
  const current = usageMap?.[chatKey];
  const usedToday = current && current.date === dateKey ? Math.max(0, Math.floor(current.count || 0)) : 0;
  if (limit === 0) {
    return { allowed: true, usedToday, limit: 0, remaining: null };
  }
  return {
    allowed: usedToday < limit,
    usedToday,
    limit,
    remaining: Math.max(0, limit - usedToday),
  };
}

export function resolveTelegramAbsoluteUrl(linkPath: string | undefined, baseUrl?: string): string | undefined {
  if (!linkPath) return undefined;
  if (linkPath.startsWith('https://') || linkPath.startsWith('http://')) {
    return linkPath;
  }
  if (!baseUrl) return undefined;
  try {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const parsed = new URL(`${cleanBase}${linkPath}`);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function buildTelegramMainMenuKeyboard(
  config: TelegramBotConfig,
  options?: { baseUrl?: string; lang?: 'km' | 'en' }
): TelegramInlineButton[][] {
  const lang = options?.lang ?? config.defaultLang;
  const cols = config.menuColumns === 1 ? 1 : 2;
  const buttons: TelegramInlineButton[] = config.menuButtons.map((btn) => {
    const label = `${btn.emoji ? `${btn.emoji} ` : ''}${lang === 'km' ? btn.labelKm : btn.labelEn}`.trim();
    if (btn.actionType === 'link') {
      const resolvedUrl = resolveTelegramAbsoluteUrl(btn.linkPath, options?.baseUrl);
      if (resolvedUrl) {
        return {
          text: label,
          url: resolvedUrl,
          internalPath: btn.linkPath,
        };
      }
      if (btn.linkPath) {
        return {
          text: label,
          callback_data: btn.callbackData,
          internalPath: btn.linkPath,
        };
      }
    }
    return {
      text: label,
      callback_data: btn.callbackData,
      internalPath: btn.linkPath,
    };
  });

  const rows: TelegramInlineButton[][] = [];
  for (let i = 0; i < buttons.length; i += cols) {
    rows.push(buttons.slice(i, i + cols));
  }
  return rows;
}

export function buildTelegramReplyPayload(
  rawConfig: TelegramBotConfig,
  options: {
    text?: string;
    callbackData?: string;
    baseUrl?: string;
    lang?: 'km' | 'en';
  }
): TelegramBuiltReply {
  const config = normalizeTelegramBotConfig(rawConfig);
  const lang = options.lang ?? config.defaultLang;
  const callbackData = (options.callbackData || '').trim();
  const text = (options.text || '').trim();
  const lowerText = text.toLowerCase();
  const mainKeyboard = buildTelegramMainMenuKeyboard(config, {
    baseUrl: options.baseUrl,
    lang,
  });

  const homeRow: TelegramInlineButton[] = [
    {
      text: lang === 'km' ? '🏠 ម៉ឺនុយដើម' : '🏠 Main Menu',
      callback_data: 'menu_home',
    },
  ];

  // 1. Handle callback queries from inline buttons
  if (callbackData) {
    if (callbackData === 'menu_home') {
      return {
        text: lang === 'km' ? config.welcomeMessageKm : config.welcomeMessageEn,
        inlineKeyboard: mainKeyboard,
        matchedType: 'welcome',
      };
    }

    const btn = config.menuButtons.find((item) => item.callbackData === callbackData);
    if (btn) {
      const replyBody = lang === 'km' ? btn.replyTextKm : btn.replyTextEn;
      const urlBtn: TelegramInlineButton[] = [];
      const absUrl = resolveTelegramAbsoluteUrl(btn.linkPath, options.baseUrl);
      if (btn.linkPath && absUrl) {
        urlBtn.push({
          text: lang === 'km' ? '🔗 បើកក្នុង EDU Website' : '🔗 Open on EDU',
          url: absUrl,
          internalPath: btn.linkPath,
        });
      } else if (btn.linkPath) {
        urlBtn.push({
          text: lang === 'km' ? `🔗 បើក ${btn.linkPath}` : `🔗 Open ${btn.linkPath}`,
          internalPath: btn.linkPath,
          callback_data: 'menu_home',
        });
      }
      return {
        text: replyBody,
        inlineKeyboard: urlBtn.length > 0 ? [urlBtn, homeRow] : [homeRow],
        matchedType: 'menu',
        matchedLabel: lang === 'km' ? btn.labelKm : btn.labelEn,
        shouldCallAi: btn.actionType === 'ai_prompt' || btn.callbackData === 'menu_tutor',
      };
    }
  }

  // 2. Handle /start, /menu, or greeting commands
  if (
    !text ||
    lowerText === '/start' ||
    lowerText.startsWith('/start ') ||
    lowerText === '/menu' ||
    lowerText === 'menu' ||
    text === 'ម៉ឺនុយ'
  ) {
    return {
      text: lang === 'km' ? config.welcomeMessageKm : config.welcomeMessageEn,
      inlineKeyboard: mainKeyboard,
      matchedType: 'welcome',
    };
  }

  // 3. Handle /help command
  if (lowerText === '/help' || lowerText === 'help') {
    const commandLines = config.menuButtons
      .map((b) => `• ${b.emoji} ${lang === 'km' ? b.labelKm : b.labelEn}`)
      .join('\n');
    return {
      text:
        lang === 'km'
          ? `📌 មុខងារ និងបញ្ជីម៉ឺនុយរបស់ ${config.botName}៖\n${commandLines}`
          : `📌 ${config.botName} available menu commands:\n${commandLines}`,
      inlineKeyboard: mainKeyboard,
      matchedType: 'welcome',
    };
  }

  // 4. Handle menu button label, slash command, or common aliases clicked/typed directly
  const SLASH_ALIASES: Record<string, string> = {
    '/courses': 'menu_courses',
    '/course': 'menu_courses',
    '/toolai': 'menu_toolai',
    '/tools': 'menu_toolai',
    '/tool': 'menu_toolai',
    '/pricing': 'menu_pricing',
    '/price': 'menu_pricing',
    '/plans': 'menu_pricing',
    '/analytics': 'menu_analysis',
    '/analysis': 'menu_analysis',
    '/tutor': 'menu_tutor',
    '/assistant': 'menu_tutor',
    '/ask': 'menu_tutor',
    '/ai': 'menu_tutor',
    '/support': 'menu_support',
    '/contact': 'menu_support',
  };
  const aliasTargetCallback = SLASH_ALIASES[lowerText];
  const labelMatchedBtn = config.menuButtons.find((btn) => {
    if (aliasTargetCallback && btn.callbackData === aliasTargetCallback) return true;
    const lKm = btn.labelKm.toLowerCase();
    const lEn = btn.labelEn.toLowerCase();
    const cleanPathCmd = btn.linkPath?.startsWith('/') ? `/${btn.linkPath.slice(1).split('#')[0]}` : '';
    return (
      lowerText === lKm ||
      lowerText === lEn ||
      lowerText === `/${btn.callbackData.replace(/^menu_/, '')}` ||
      (cleanPathCmd.length > 1 && lowerText === cleanPathCmd)
    );
  });
  if (labelMatchedBtn) {
    return buildTelegramReplyPayload(config, {
      callbackData: labelMatchedBtn.callbackData,
      baseUrl: options.baseUrl,
      lang,
    });
  }

  // 5. Handle custom auto-reply keyword rules
  const matchedRule = config.autoReplies.find((rule) => {
    const kw = rule.keyword.trim().toLowerCase();
    if (!kw) return false;
    return rule.matchMode === 'exact' ? lowerText === kw : lowerText.includes(kw);
  });
  if (matchedRule) {
    return {
      text: lang === 'km' ? matchedRule.replyKm : matchedRule.replyEn,
      inlineKeyboard: matchedRule.attachMainMenu ? mainKeyboard : [homeRow],
      matchedType: 'rule',
      matchedLabel: matchedRule.keyword,
    };
  }

  // 6. AI fallback flag or helpful default response with menu
  return {
    text:
      lang === 'km'
        ? `🤖 ខ្ញុំបានទទួលសារ៖ "${text.slice(0, 120)}"\nសូមជ្រើសរើសម៉ឺនុយខាងក្រោមដើម្បីទទួលបានព័ត៌មានរហ័ស ឬបន្តសន្ទនាជាមួយ AI Tutor។`
        : `🤖 Received: "${text.slice(0, 120)}"\nSelect an option from the menu below or continue chatting with AI Tutor.`,
    inlineKeyboard: mainKeyboard,
    matchedType: config.aiFallbackEnabled ? 'ai_fallback' : 'default',
    shouldCallAi: config.aiFallbackEnabled,
  };
}

export function normalizeTelegramBotTokenInput(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!trimmed) return '';
  const match = trimmed.match(/\b\d{6,15}:[A-Za-z0-9_-]{20,}\b/);
  return match ? match[0] : trimmed.slice(0, 160);
}

export function extractTelegramBotIdFromToken(botToken: unknown): string {
  const normalized = normalizeTelegramBotTokenInput(botToken);
  if (!normalized) return '';
  const match = normalized.match(/^(\d{6,15}):/);
  return match ? match[1] : '';
}

export function detectTelegramBotSelfChatWarning(
  botTokenOrId: unknown,
  chatIdInput: unknown,
  isKm = true
): string | null {
  const normalizedChatId = normalizeTelegramAdminChatId(chatIdInput);
  if (!normalizedChatId) return null;
  const rawTokenOrId =
    typeof botTokenOrId === 'string' && /^\d{6,15}$/.test(botTokenOrId.trim())
      ? botTokenOrId.trim()
      : extractTelegramBotIdFromToken(botTokenOrId);
  if (!rawTokenOrId || normalizedChatId !== rawTokenOrId) return null;
  return isKm
    ? `លេខ ${rawTokenOrId} គឺជា ID របស់ Bot ខ្លួនឯង! Bot Telegram មិនអាចផ្ញើសារចូលខ្លួនឯងបានទេ — សូមបើក Bot ក្នុង Telegram រួចចុច /start ហើយចុច «រក Chat ID ស្វ័យប្រវត្តិ» ដើម្បីទាញយកលេខ Chat ID គណនីផ្ទាល់ខ្លួនរបស់អ្នក។`
    : `ID ${rawTokenOrId} is the Bot's own ID! A Telegram Bot cannot message itself — open your bot in Telegram, press /start, then click Detect Chat to get your personal Telegram account Chat ID.`;
}

export function formatTelegramApiFailureMessage(rawError: string | undefined, isKm = true): string {
  const msg = (rawError || '').trim();
  if (!msg) {
    return isKm
      ? 'មិនអាចភ្ជាប់ទៅ Telegram Bot API បានទេ។'
      : 'Unable to reach Telegram Bot API.';
  }
  if (/bots can't send messages to bots/i.test(msg)) {
    return isKm
      ? 'លេខ ID ដែលអ្នកបញ្ចូលគឺជា ID របស់ Bot ខ្លួនឯង! Telegram មិនអនុញ្ញាតឱ្យ Bot ផ្ញើសារចូល Bot ទេ — សូមប្រើលេខ Chat ID គណនី Telegram ផ្ទាល់ខ្លួនរបស់អ្នកវិញ (ចុច /start ក្នុង Bot រួចចុច «រក Chat ID ស្វ័យប្រវត្តិ»)។'
      : 'Telegram rejected this ID because bots cannot send messages to bots — use your personal Telegram account Chat ID (press /start in the bot and click Detect Chat).';
  }
  if (/chat not found|bot was blocked|user is deactivated|chat_id is empty/i.test(msg)) {
    return isKm
      ? 'Bot មិនទាន់អាចផ្ញើសារចូល Chat ID នេះបានទេ — សូមបើក Bot របស់អ្នកក្នុង Telegram រួចចុច /start យ៉ាងតិច ១ ដងសិន! (Chat ID ត្រឹមត្រូវគឺជាលេខផ្ទាល់ខ្លួន មិនមែនលេខ Bot ទេ)'
      : 'Telegram returned "chat not found" — open your bot in Telegram and send /start at least once before testing.';
  }
  if (/unauthorized|\b401\b|\b404\b|^not found$/i.test(msg)) {
    return isKm
      ? 'Bot Token មិនត្រឹមត្រូវទេ — សូមចម្លង API Token ពេញពី @BotFather ម្តងទៀត (ទម្រង់ 123456789:ABC...)។'
      : 'Invalid Bot Token — please copy the full API token from @BotFather (e.g. 123456789:ABC...).';
  }
  return msg;
}

