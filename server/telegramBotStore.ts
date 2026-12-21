import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {
  DEFAULT_TELEGRAM_BOT_CONFIG,
  buildTelegramReplyPayload,
  checkTelegramAutoReplyQuota,
  normalizeTelegramBotConfig,
  type TelegramBotConfig,
  type TelegramDailyUsageEntry,
  type TelegramInlineButton,
} from '../src/lib/telegramBot.ts';

const DATA_DIR = process.env.VERCEL
  ? path.resolve(os.tmpdir(), 'edu-data')
  : path.resolve(process.cwd(), '.data');
const BOT_FILE_PATH = path.resolve(DATA_DIR, 'telegram-bot-config.json');

export interface TelegramActivityEntry {
  id: string;
  timestamp: string;
  chatIdMask: string;
  senderLabel: string;
  incomingPreview: string;
  matchedType: string;
  delivered: boolean;
}

interface StoredTelegramBotState {
  config: TelegramBotConfig;
  botTokenOverride?: string;
  webhookSecretOverride?: string;
  recentLogs: TelegramActivityEntry[];
  dailyChatUsage?: Record<string, TelegramDailyUsageEntry>;
}

export interface SafeTelegramBotSnapshot {
  config: TelegramBotConfig;
  tokenConfigured: boolean;
  tokenPreview: string | null;
  webhookSecretConfigured: boolean;
  recentLogs: TelegramActivityEntry[];
}

let cachedState: StoredTelegramBotState | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function maskSecretToken(token: string | undefined | null): string | null {
  const clean = typeof token === 'string' ? token.trim() : '';
  if (!clean) return null;
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function loadState(): StoredTelegramBotState {
  if (cachedState) return cachedState;
  try {
    if (fs.existsSync(BOT_FILE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(BOT_FILE_PATH, 'utf8')) as Partial<StoredTelegramBotState>;
      cachedState = {
        config: normalizeTelegramBotConfig(raw.config),
        botTokenOverride: typeof raw.botTokenOverride === 'string' ? raw.botTokenOverride.trim() : undefined,
        webhookSecretOverride:
          typeof raw.webhookSecretOverride === 'string' ? raw.webhookSecretOverride.trim() : undefined,
        recentLogs: Array.isArray(raw.recentLogs) ? raw.recentLogs.slice(0, 25) : [],
        dailyChatUsage:
          raw.dailyChatUsage && typeof raw.dailyChatUsage === 'object' ? raw.dailyChatUsage : {},
      };
      return cachedState;
    }
  } catch {
    // Fallback to clean defaults
  }
  cachedState = {
    config: normalizeTelegramBotConfig(DEFAULT_TELEGRAM_BOT_CONFIG),
    recentLogs: [],
  };
  return cachedState;
}

function persistState(state: StoredTelegramBotState): void {
  cachedState = state;
  try {
    ensureDataDir();
    fs.writeFileSync(BOT_FILE_PATH, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // In-memory state persists on read-only serverless filesystems
  }
}

export function resolveActiveTelegramToken(): string {
  const envToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (envToken) return envToken;
  return (loadState().botTokenOverride || '').trim();
}

export function resolveActiveTelegramWebhookSecret(): string {
  const envSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (envSecret) return envSecret;
  return (loadState().webhookSecretOverride || '').trim();
}

export function getSafeTelegramBotSnapshot(): SafeTelegramBotSnapshot {
  const state = loadState();
  const activeToken = resolveActiveTelegramToken();
  const activeSecret = resolveActiveTelegramWebhookSecret();
  return {
    config: normalizeTelegramBotConfig(state.config),
    tokenConfigured: Boolean(activeToken),
    tokenPreview: maskSecretToken(activeToken),
    webhookSecretConfigured: Boolean(activeSecret),
    recentLogs: state.recentLogs.slice(0, 20),
  };
}

export function saveTelegramBotSettings(input: {
  config?: unknown;
  botToken?: string;
  clearBotToken?: boolean;
  webhookSecret?: string;
  clearWebhookSecret?: boolean;
}): SafeTelegramBotSnapshot {
  const current = loadState();
  const nextConfig = input.config
    ? normalizeTelegramBotConfig({
        ...((input.config as Record<string, unknown>) || {}),
        updatedAt: new Date().toISOString(),
      })
    : current.config;

  let nextToken = current.botTokenOverride;
  if (input.clearBotToken) {
    nextToken = undefined;
  } else if (typeof input.botToken === 'string' && input.botToken.trim()) {
    nextToken = input.botToken.trim().slice(0, 120);
  }

  let nextSecret = current.webhookSecretOverride;
  if (input.clearWebhookSecret) {
    nextSecret = undefined;
  } else if (typeof input.webhookSecret === 'string' && input.webhookSecret.trim()) {
    nextSecret = input.webhookSecret.trim().slice(0, 120);
  }

  const nextState: StoredTelegramBotState = {
    config: nextConfig,
    botTokenOverride: nextToken,
    webhookSecretOverride: nextSecret,
    recentLogs: current.recentLogs,
    dailyChatUsage: current.dailyChatUsage ?? {},
  };
  persistState(nextState);
  return getSafeTelegramBotSnapshot();
}

export function verifyTelegramWebhookSecretHeader(headerVal: unknown): boolean {
  const expected = resolveActiveTelegramWebhookSecret();
  if (!expected) return true;
  const provided = typeof headerVal === 'string' ? headerVal.trim() : '';
  if (!provided) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function recordTelegramActivity(entry: Omit<TelegramActivityEntry, 'id' | 'timestamp'>): void {
  const state = loadState();
  const nextEntry: TelegramActivityEntry = {
    id: `tg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  const nextLogs = [nextEntry, ...state.recentLogs].slice(0, 25);
  persistState({
    ...state,
    recentLogs: nextLogs,
  });
}

function incrementDailyChatUsage(chatKey: string, dateKey: string): void {
  const state = loadState();
  const prevMap = state.dailyChatUsage ?? {};
  const pruned: Record<string, TelegramDailyUsageEntry> = {};
  for (const [k, v] of Object.entries(prevMap)) {
    if (v && v.date === dateKey) {
      pruned[k] = v;
    }
  }
  const existing = pruned[chatKey];
  pruned[chatKey] = {
    date: dateKey,
    count: (existing ? existing.count : 0) + 1,
  };
  persistState({
    ...state,
    dailyChatUsage: pruned,
  });
}

function toTelegramApiKeyboard(rows: TelegramInlineButton[][]): {
  inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>>;
} {
  return {
    inline_keyboard: rows.map((row) =>
      row.map((btn) => {
        if (btn.url) return { text: btn.text, url: btn.url };
        return { text: btn.text, callback_data: btn.callback_data || 'menu_home' };
      })
    ),
  };
}

export async function callTelegramBotApi(
  token: string,
  method: 'sendMessage' | 'answerCallbackQuery' | 'setMyCommands' | 'setWebhook' | 'getMe',
  payload: Record<string, unknown>
): Promise<{ ok: boolean; result?: unknown; description?: string }> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return { ok: false, description: 'Telegram Bot Token is not configured.' };
  }
  const url = `https://api.telegram.org/bot${encodeURIComponent(cleanToken)}/${method}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    result?: unknown;
    description?: string;
  };
  return {
    ok: Boolean(resp.ok && data.ok),
    result: data.result,
    description: data.description || (!resp.ok ? `HTTP ${resp.status}` : undefined),
  };
}

export async function syncTelegramCommandsAndWebhook(options: {
  webhookUrl?: string;
}): Promise<{
  ok: boolean;
  commandsSynced: boolean;
  webhookSynced: boolean;
  botUsername?: string;
  error?: string;
}> {
  const token = resolveActiveTelegramToken();
  if (!token) {
    return {
      ok: false,
      commandsSynced: false,
      webhookSynced: false,
      error: 'Please add your Telegram Bot Token first before syncing with Telegram.',
    };
  }

  const state = loadState();
  const lang = state.config.defaultLang;
  const commands = [
    { command: 'start', description: lang === 'km' ? 'បើកម៉ឺនុយដើម EDU' : 'Open EDU Main Menu' },
    { command: 'menu', description: lang === 'km' ? 'បង្ហាញប៊ូតុងម៉ឺនុយ' : 'Show Interactive Menu' },
    { command: 'help', description: lang === 'km' ? 'ជំនួយ និងបញ្ជីមុខងារ' : 'Help & Bot Commands' },
  ];

  const cmdRes = await callTelegramBotApi(token, 'setMyCommands', { commands });
  if (!cmdRes.ok) {
    return {
      ok: false,
      commandsSynced: false,
      webhookSynced: false,
      error: cmdRes.description || 'Telegram setMyCommands failed.',
    };
  }

  let webhookSynced = false;
  const cleanWebhook = (options.webhookUrl || '').trim();
  if (cleanWebhook) {
    try {
      const parsed = new URL(cleanWebhook);
      if (parsed.protocol === 'https:') {
        const secret = resolveActiveTelegramWebhookSecret();
        const whPayload: Record<string, unknown> = {
          url: parsed.toString(),
          allowed_updates: ['message', 'callback_query'],
        };
        if (secret) whPayload.secret_token = secret;
        const whRes = await callTelegramBotApi(token, 'setWebhook', whPayload);
        webhookSynced = whRes.ok;
        if (!whRes.ok) {
          return {
            ok: false,
            commandsSynced: true,
            webhookSynced: false,
            error: whRes.description || 'Telegram setWebhook failed.',
          };
        }
      }
    } catch {
      return {
        ok: false,
        commandsSynced: true,
        webhookSynced: false,
        error: 'Webhook URL must be a valid HTTPS URL.',
      };
    }
  }

  const meRes = await callTelegramBotApi(token, 'getMe', {});
  const meUsername =
    meRes.ok && meRes.result && typeof (meRes.result as { username?: unknown }).username === 'string'
      ? (meRes.result as { username: string }).username
      : undefined;

  if (meUsername && meUsername !== state.config.botUsername) {
    saveTelegramBotSettings({
      config: { ...state.config, botUsername: meUsername },
    });
  }

  return {
    ok: true,
    commandsSynced: true,
    webhookSynced,
    botUsername: meUsername,
  };
}

export async function processTelegramWebhookUpdate(
  update: Record<string, unknown>,
  options: {
    baseUrl?: string;
    aiResponder?: (promptText: string) => Promise<string | null>;
  }
): Promise<{
  ok: boolean;
  handled: boolean;
  delivered: boolean;
  matchedType?: string;
}> {
  const snapshot = getSafeTelegramBotSnapshot();
  if (!snapshot.config.enabled) {
    return { ok: true, handled: false, delivered: false };
  }

  const callbackQuery =
    update.callback_query && typeof update.callback_query === 'object'
      ? (update.callback_query as Record<string, unknown>)
      : null;
  const messageObj =
    callbackQuery?.message && typeof callbackQuery.message === 'object'
      ? (callbackQuery.message as Record<string, unknown>)
      : update.message && typeof update.message === 'object'
        ? (update.message as Record<string, unknown>)
        : null;

  const chatObj =
    messageObj?.chat && typeof messageObj.chat === 'object'
      ? (messageObj.chat as Record<string, unknown>)
      : null;
  const chatId = chatObj?.id;
  if (typeof chatId !== 'number' && typeof chatId !== 'string') {
    return { ok: true, handled: false, delivered: false };
  }

  const fromObj =
    (callbackQuery?.from || messageObj?.from) && typeof (callbackQuery?.from || messageObj?.from) === 'object'
      ? ((callbackQuery?.from || messageObj?.from) as Record<string, unknown>)
      : null;
  const senderLabel =
    (typeof fromObj?.username === 'string' && `@${fromObj.username}`) ||
    (typeof fromObj?.first_name === 'string' && fromObj.first_name) ||
    'Student';

  const incomingText = typeof messageObj?.text === 'string' ? messageObj.text : '';
  const callbackData = typeof callbackQuery?.data === 'string' ? callbackQuery.data : '';
  const callbackQueryId = typeof callbackQuery?.id === 'string' ? callbackQuery.id : '';

  const built = buildTelegramReplyPayload(snapshot.config, {
    text: incomingText,
    callbackData,
    baseUrl: options.baseUrl,
  });

  const dateKey = new Date().toISOString().slice(0, 10);
  const chatKey = String(chatId);
  const isWelcomeCommand = built.matchedType === 'welcome';
  const quota = checkTelegramAutoReplyQuota(
    loadState().dailyChatUsage,
    chatKey,
    snapshot.config.maxAutoRepliesPerDay,
    dateKey
  );

  let finalText = built.text;
  let finalMatchedType = built.matchedType;
  if (!isWelcomeCommand && !quota.allowed) {
    finalMatchedType = 'quota_limit';
    finalText =
      snapshot.config.defaultLang === 'km'
        ? `⏳ អ្នកបានប្រើកម្រិតឆ្លើយតបស្វ័យប្រវត្តិ (${quota.limit} ដង/ថ្ងៃ) អស់ហើយសម្រាប់ថ្ងៃនេះ។ សូមប្រើប៊ូតុងម៉ឺនុយខាងក្រោម ឬសាកល្បងម្តងទៀតថ្ងៃស្អែក!`
        : `⏳ You have reached today's auto-reply limit (${quota.limit} replies/day). Please use the menu buttons below or try again tomorrow.`;
  } else {
    if (!isWelcomeCommand) {
      incrementDailyChatUsage(chatKey, dateKey);
    }
    if (built.shouldCallAi && incomingText && !callbackData && options.aiResponder) {
      try {
        const aiText = await options.aiResponder(incomingText);
        if (aiText && aiText.trim()) {
          finalText = aiText.trim().slice(0, 3500);
        }
      } catch {
        // Fallback safely to static menu message
      }
    }
  }

  const token = resolveActiveTelegramToken();
  let delivered = false;
  if (token) {
    if (callbackQueryId) {
      await callTelegramBotApi(token, 'answerCallbackQuery', {
        callback_query_id: callbackQueryId,
      }).catch(() => null);
    }
    const sendRes = await callTelegramBotApi(token, 'sendMessage', {
      chat_id: chatId,
      text: finalText,
      reply_markup: toTelegramApiKeyboard(built.inlineKeyboard),
    }).catch(() => ({ ok: false }));
    delivered = Boolean(sendRes.ok);
  }

  const chatStr = String(chatId);
  const chatIdMask = chatStr.length > 4 ? `••${chatStr.slice(-4)}` : chatStr;
  recordTelegramActivity({
    chatIdMask,
    senderLabel: senderLabel.slice(0, 40),
    incomingPreview: (callbackData ? `[Button] ${callbackData}` : incomingText || '/start').slice(0, 80),
    matchedType: finalMatchedType,
    delivered,
  });

  return {
    ok: true,
    handled: true,
    delivered,
    matchedType: finalMatchedType,
  };
}
