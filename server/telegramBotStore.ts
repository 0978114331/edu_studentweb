import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {
  DEFAULT_TELEGRAM_BOT_CONFIG,
  buildTelegramReplyPayload,
  checkTelegramAutoReplyQuota,
  detectTelegramBotSelfChatWarning,
  formatTelegramApiFailureMessage,
  normalizeTelegramAdminChatId,
  normalizeTelegramBotConfig,
  normalizeTelegramBotTokenInput,
  validateTelegramWebhookSecret,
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

export interface TelegramDetectedChat {
  chatId: string;
  username?: string;
  firstName?: string;
  seenAt: string;
}

interface StoredTelegramBotState {
  config: TelegramBotConfig;
  botTokenOverride?: string;
  webhookSecretOverride?: string;
  recentLogs: TelegramActivityEntry[];
  recentChats?: TelegramDetectedChat[];
  dailyChatUsage?: Record<string, TelegramDailyUsageEntry>;
  userChatLinks?: Record<string, string>;
}

export interface SafeTelegramBotSnapshot {
  config: TelegramBotConfig;
  tokenConfigured: boolean;
  tokenPreview: string | null;
  webhookSecretConfigured: boolean;
  webhookSecretValid: boolean;
  adminChatIdConfigured: boolean;
  activeAdminChatId: string;
  recentLogs: TelegramActivityEntry[];
  recentChats: TelegramDetectedChat[];
}

let cachedState: StoredTelegramBotState | null = null;
let lastSupabaseConfigFetchMs = 0;

function getSupabaseEnv(): { url: string; anonKey: string } | null {
  const url = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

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
      const rawLinks =
        raw.userChatLinks && typeof raw.userChatLinks === 'object' ? raw.userChatLinks : {};
      const cleanLinks: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawLinks)) {
        if (typeof v === 'string' && v.trim()) {
          cleanLinks[k.trim().toLowerCase()] = v.trim();
        }
      }
      cachedState = {
        config: normalizeTelegramBotConfig(raw.config),
        botTokenOverride: typeof raw.botTokenOverride === 'string' ? raw.botTokenOverride.trim() : undefined,
        webhookSecretOverride:
          typeof raw.webhookSecretOverride === 'string' ? raw.webhookSecretOverride.trim() : undefined,
        recentLogs: Array.isArray(raw.recentLogs) ? raw.recentLogs.slice(0, 25) : [],
        recentChats: Array.isArray(raw.recentChats) ? raw.recentChats.slice(0, 10) : [],
        dailyChatUsage:
          raw.dailyChatUsage && typeof raw.dailyChatUsage === 'object' ? raw.dailyChatUsage : {},
        userChatLinks: cleanLinks,
      };
      return cachedState;
    }
  } catch {
    // Fallback to clean defaults
  }
  cachedState = {
    config: normalizeTelegramBotConfig(DEFAULT_TELEGRAM_BOT_CONFIG),
    recentLogs: [],
    recentChats: [],
    userChatLinks: {},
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

export function resolveActiveAdminChatId(): string {
  const stateChatId = normalizeTelegramAdminChatId(loadState().config.adminAlerts?.adminChatId);
  if (stateChatId) return stateChatId;
  return normalizeTelegramAdminChatId(process.env.TELEGRAM_ADMIN_CHAT_ID);
}

export function getSafeTelegramBotSnapshot(): SafeTelegramBotSnapshot {
  const state = loadState();
  const activeToken = resolveActiveTelegramToken();
  const activeSecret = resolveActiveTelegramWebhookSecret();
  const secretCheck = validateTelegramWebhookSecret(activeSecret);
  const activeAdminChatId = resolveActiveAdminChatId();
  const normalizedConfig = normalizeTelegramBotConfig(state.config);
  if (!normalizedConfig.adminAlerts.adminChatId && activeAdminChatId) {
    normalizedConfig.adminAlerts.adminChatId = activeAdminChatId;
  }
  return {
    config: normalizedConfig,
    tokenConfigured: Boolean(activeToken),
    tokenPreview: maskSecretToken(activeToken),
    webhookSecretConfigured: Boolean(activeSecret),
    webhookSecretValid: secretCheck.valid,
    adminChatIdConfigured: Boolean(activeAdminChatId),
    activeAdminChatId,
    recentLogs: state.recentLogs.slice(0, 20),
    recentChats: (state.recentChats || []).slice(0, 10),
  };
}

export async function hydrateTelegramConfigFromSupabase(force = false): Promise<void> {
  const supa = getSupabaseEnv();
  if (!supa) return;
  const now = Date.now();
  if (!force && now - lastSupabaseConfigFetchMs < 15_000) return;
  lastSupabaseConfigFetchMs = now;

  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const readKey = serviceKey || supa.anonKey;

  try {
    const headers = {
      apikey: readKey,
      Authorization: `Bearer ${readKey}`,
    };
    const [cfgRes, linksRes] = await Promise.all([
      fetch(
        `${supa.url}/rest/v1/site_content?section=eq.admin&key=eq.telegram_config&select=value_en&limit=1`,
        { headers, signal: AbortSignal.timeout(2500) }
      ),
      serviceKey
        ? fetch(
            `${supa.url}/rest/v1/site_content?section=eq.admin&key=eq.telegram_user_links&select=value_en&limit=1`,
            { headers, signal: AbortSignal.timeout(2500) }
          ).catch(() => null)
        : Promise.resolve(null),
    ]);

    let nextState = loadState();
    let changed = false;

    if (cfgRes.ok) {
      const rows = (await cfgRes.json()) as Array<{ value_en?: string }>;
      const rawJson = rows?.[0]?.value_en;
      if (rawJson) {
        const remoteConfig = normalizeTelegramBotConfig(JSON.parse(rawJson) as unknown);
        const localMs = Date.parse(nextState.config.updatedAt || '');
        const remoteMs = Date.parse(remoteConfig.updatedAt || '');
        if (Number.isFinite(remoteMs) && (!Number.isFinite(localMs) || remoteMs > localMs)) {
          nextState = { ...nextState, config: remoteConfig };
          changed = true;
        }
      }
    }

    if (linksRes && linksRes.ok) {
      const rows = (await linksRes.json()) as Array<{ value_en?: string }>;
      const rawLinksJson = rows?.[0]?.value_en;
      if (rawLinksJson) {
        const parsedLinks = JSON.parse(rawLinksJson) as Record<string, unknown>;
        if (parsedLinks && typeof parsedLinks === 'object') {
          const mergedLinks = { ...(nextState.userChatLinks ?? {}) };
          for (const [k, v] of Object.entries(parsedLinks)) {
            if (typeof v === 'string' && v.trim()) {
              const normKey = k.trim().toLowerCase();
              if (!mergedLinks[normKey]) {
                mergedLinks[normKey] = v.trim();
                changed = true;
              }
            }
          }
          if (changed) {
            nextState = { ...nextState, userChatLinks: mergedLinks };
          }
        }
      }
    }

    if (changed) {
      persistState(nextState);
    }
  } catch {
    // Non-fatal mirror read
  }
}

export async function syncTelegramConfigToSupabase(
  config: TelegramBotConfig,
  bearerToken: string
): Promise<void> {
  const supa = getSupabaseEnv();
  if (!supa || !bearerToken) return;
  try {
    // Strictly persist non-secret UI/menu/alert preferences (never tokens or secrets)
    const serialized = JSON.stringify(normalizeTelegramBotConfig(config));
    await fetch(`${supa.url}/rest/v1/site_content?on_conflict=section,key`, {
      method: 'POST',
      headers: {
        apikey: supa.anonKey,
        Authorization: `Bearer ${bearerToken}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify([
        {
          section: 'admin',
          key: 'telegram_config',
          value_en: serialized,
          value_km: serialized,
        },
      ]),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Local file/in-memory store remains authoritative
  }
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
    nextToken = normalizeTelegramBotTokenInput(input.botToken).slice(0, 160);
  }

  let nextSecret = current.webhookSecretOverride;
  if (input.clearWebhookSecret) {
    nextSecret = undefined;
  } else if (typeof input.webhookSecret === 'string' && input.webhookSecret.trim()) {
    const check = validateTelegramWebhookSecret(input.webhookSecret);
    if (!check.valid) {
      throw new Error(check.reasonEn || 'Webhook Secret contains invalid characters.');
    }
    nextSecret = check.normalized.slice(0, 120);
  } else if (nextSecret && !validateTelegramWebhookSecret(nextSecret).valid) {
    // Clean up any previously stored invalid secret automatically when config is re-saved
    nextSecret = undefined;
  }

  const nextState: StoredTelegramBotState = {
    config: nextConfig,
    botTokenOverride: nextToken,
    webhookSecretOverride: nextSecret,
    recentLogs: current.recentLogs,
    recentChats: current.recentChats ?? [],
    dailyChatUsage: current.dailyChatUsage ?? {},
    userChatLinks: current.userChatLinks ?? {},
  };
  persistState(nextState);
  return getSafeTelegramBotSnapshot();
}

export function linkUserTelegramChat(params: {
  chatId: string;
  email?: string | null;
  userId?: string | null;
}): { ok: boolean; chatId: string; keys: string[] } {
  const cleanChatId = normalizeTelegramAdminChatId(params.chatId);
  if (!cleanChatId) return { ok: false, chatId: '', keys: [] };
  const state = loadState();
  const nextLinks = { ...(state.userChatLinks ?? {}) };
  const keys: string[] = [];
  const cleanEmail = typeof params.email === 'string' ? params.email.trim().toLowerCase() : '';
  const cleanUserId = typeof params.userId === 'string' ? params.userId.trim() : '';
  if (cleanEmail && cleanEmail.includes('@')) {
    nextLinks[cleanEmail] = cleanChatId;
    keys.push(cleanEmail);
  }
  if (cleanUserId) {
    const uidKey = `uid:${cleanUserId.toLowerCase()}`;
    nextLinks[uidKey] = cleanChatId;
    keys.push(uidKey);
  }
  if (keys.length === 0) return { ok: false, chatId: '', keys: [] };
  persistState({ ...state, userChatLinks: nextLinks });

  const supa = getSupabaseEnv();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (supa && serviceKey) {
    const serialized = JSON.stringify(nextLinks);
    fetch(`${supa.url}/rest/v1/site_content?on_conflict=section,key`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify([
        {
          section: 'admin',
          key: 'telegram_user_links',
          value_en: serialized,
          value_km: serialized,
        },
      ]),
      signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
  }

  return { ok: true, chatId: cleanChatId, keys };
}

export function getLinkedUserTelegramChatId(params: {
  email?: string | null;
  userId?: string | null;
}): string | null {
  const state = loadState();
  const links = state.userChatLinks ?? {};
  const cleanUserId = typeof params.userId === 'string' ? params.userId.trim().toLowerCase() : '';
  if (cleanUserId && links[`uid:${cleanUserId}`]) {
    return links[`uid:${cleanUserId}`];
  }
  const cleanEmail = typeof params.email === 'string' ? params.email.trim().toLowerCase() : '';
  if (cleanEmail && links[cleanEmail]) {
    return links[cleanEmail];
  }
  return null;
}

export async function sendUserTelegramNotification(options: {
  userId?: string | null;
  email?: string | null;
  chatId?: string | null;
  text: string;
}): Promise<{ ok: boolean; delivered: boolean; chatId?: string; reason?: string }> {
  await hydrateTelegramConfigFromSupabase();
  const token = resolveActiveTelegramToken();
  if (!token) {
    return { ok: false, delivered: false, reason: 'bot_token_missing' };
  }
  const targetChatId =
    normalizeTelegramAdminChatId(options.chatId || '') ||
    getLinkedUserTelegramChatId({ userId: options.userId, email: options.email });
  if (!targetChatId) {
    return { ok: false, delivered: false, reason: 'user_chat_not_linked' };
  }
  if (detectTelegramBotSelfChatWarning(token, targetChatId, false)) {
    return { ok: false, delivered: false, reason: 'self_chat' };
  }
  const res = await callTelegramBotApi(token, 'sendMessage', {
    chat_id: targetChatId,
    text: options.text.slice(0, 4000),
    disable_web_page_preview: true,
  }).catch(() => ({ ok: false }));
  return {
    ok: Boolean(res.ok),
    delivered: Boolean(res.ok),
    chatId: targetChatId,
  };
}

export function verifyTelegramWebhookSecretHeader(headerVal: unknown): boolean {
  const expected = resolveActiveTelegramWebhookSecret();
  if (!expected || !validateTelegramWebhookSecret(expected).valid) return true;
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

function recordDetectedChat(chat: TelegramDetectedChat): void {
  const state = loadState();
  const prev = state.recentChats || [];
  const filtered = prev.filter((c) => c.chatId !== chat.chatId);
  persistState({
    ...state,
    recentChats: [chat, ...filtered].slice(0, 10),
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

function inferFallbackCallbackForPath(internalPath?: string): string {
  if (!internalPath) return 'menu_home';
  if (internalPath.includes('courses')) return 'menu_courses';
  if (internalPath.includes('tool')) return 'menu_toolai';
  if (internalPath.includes('pricing')) return 'menu_pricing';
  if (internalPath.includes('analytics')) return 'menu_analysis';
  if (internalPath.includes('assistant')) return 'menu_tutor';
  if (internalPath.includes('contact')) return 'menu_support';
  return 'menu_home';
}

function toTelegramApiKeyboard(rows: TelegramInlineButton[][]): {
  inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>>;
} {
  return {
    inline_keyboard: rows.map((row) =>
      row.map((btn) => {
        // Telegram Bot API strictly requires https:// for inline keyboard url buttons
        if (btn.url && btn.url.startsWith('https://')) {
          return { text: btn.text, url: btn.url };
        }
        return {
          text: btn.text,
          callback_data: btn.callback_data || inferFallbackCallbackForPath(btn.internalPath),
        };
      })
    ),
  };
}

export async function callTelegramBotApi(
  token: string,
  method:
    | 'sendMessage'
    | 'answerCallbackQuery'
    | 'setMyCommands'
    | 'setWebhook'
    | 'getMe'
    | 'getUpdates'
    | 'editMessageReplyMarkup'
    | 'editMessageCaption'
    | 'editMessageText',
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
    signal: AbortSignal.timeout(8000),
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

export async function sendAdminTelegramAlert(options: {
  text: string;
  chatId?: string;
  botToken?: string;
  lang?: 'km' | 'en';
}): Promise<{ ok: boolean; delivered: boolean; error?: string }> {
  await hydrateTelegramConfigFromSupabase();
  const isKm = options.lang !== 'en';
  const token = normalizeTelegramBotTokenInput(options.botToken) || resolveActiveTelegramToken();
  if (!token) {
    return {
      ok: false,
      delivered: false,
      error: isKm
        ? 'មិនទាន់មាន Bot Token ទេ — សូមបិទភ្ជាប់ Bot Token ពី @BotFather ក្នុងប្រអប់ខាងលើសិន។'
        : 'Telegram Bot Token is not configured yet.',
    };
  }
  const targetChatId = normalizeTelegramAdminChatId(options.chatId || resolveActiveAdminChatId());
  if (!targetChatId) {
    return {
      ok: false,
      delivered: false,
      error: isKm
        ? 'មិនទាន់មាន Admin Chat ID ទេ — សូមបើក Bot ក្នុង Telegram ចុច /start រួចចុច «រក Chat ID ស្វ័យប្រវត្តិ» ឬបញ្ចូលលេខ Chat ID គណនីផ្ទាល់ខ្លួនរបស់អ្នក។'
        : 'Admin Telegram Chat ID is not configured yet. Open your bot, send /start, and click Detect Chat.',
    };
  }

  const selfBotWarn = detectTelegramBotSelfChatWarning(token, targetChatId, isKm);
  if (selfBotWarn) {
    return {
      ok: false,
      delivered: false,
      error: selfBotWarn,
    };
  }

  const res = await callTelegramBotApi(token, 'sendMessage', {
    chat_id: targetChatId,
    text: options.text.slice(0, 4000),
    disable_web_page_preview: true,
  }).catch((err: unknown) => ({
    ok: false,
    description: err instanceof Error ? err.message : 'Failed to call Telegram API',
  }));

  if (!res.ok) {
    return {
      ok: false,
      delivered: false,
      error: formatTelegramApiFailureMessage(res.description, isKm),
    };
  }
  return { ok: true, delivered: true };
}

export interface TelegramPaymentInlineKeyboard {
  inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>>;
}

export function buildPaymentReviewKeyboard(
  caseId: string,
  lang: 'km' | 'en' = 'km'
): TelegramPaymentInlineKeyboard {
  const safeId = caseId.trim().slice(0, 48);
  return {
    inline_keyboard: [
      [
        {
          text: lang === 'km' ? '✅ អនុម័ត (Approve)' : '✅ Approve Payment',
          callback_data: `pay_ok:${safeId}`.slice(0, 64),
        },
        {
          text: lang === 'km' ? '❌ បដិសេធ (Reject)' : '❌ Reject',
          callback_data: `pay_no:${safeId}`.slice(0, 64),
        },
      ],
    ],
  };
}

const TELEGRAM_REJECT_REASONS: Record<string, { labelKm: string; labelEn: string; reason: string }> = {
  unclear: {
    labelKm: 'រូបភាពមិនច្បាស់',
    labelEn: 'Unclear receipt',
    reason: 'Receipt image is unclear or unreadable. Please upload a clearer photo.',
  },
  amt: {
    labelKm: 'ចំនួនប្រាក់មិនត្រូវ',
    labelEn: 'Wrong amount',
    reason: 'Transferred amount does not match the order total.',
  },
  dup: {
    labelKm: 'វិក្កយបត្រស្ទួន',
    labelEn: 'Duplicate receipt',
    reason: 'This receipt was already submitted or used for another order.',
  },
  notrx: {
    labelKm: 'រកមិនឃើញប្រតិបត្តិការ',
    labelEn: 'Not found in bank',
    reason: 'No matching bank transaction was found yet. Please double-check your transfer.',
  },
};

function buildPaymentRejectReasonKeyboard(
  caseId: string,
  lang: 'km' | 'en' = 'km'
): TelegramPaymentInlineKeyboard {
  const safeId = caseId.trim().slice(0, 44);
  return {
    inline_keyboard: [
      [
        {
          text: lang === 'km' ? TELEGRAM_REJECT_REASONS.unclear.labelKm : TELEGRAM_REJECT_REASONS.unclear.labelEn,
          callback_data: `pay_nr:${safeId}:unclear`.slice(0, 64),
        },
        {
          text: lang === 'km' ? TELEGRAM_REJECT_REASONS.amt.labelKm : TELEGRAM_REJECT_REASONS.amt.labelEn,
          callback_data: `pay_nr:${safeId}:amt`.slice(0, 64),
        },
      ],
      [
        {
          text: lang === 'km' ? TELEGRAM_REJECT_REASONS.dup.labelKm : TELEGRAM_REJECT_REASONS.dup.labelEn,
          callback_data: `pay_nr:${safeId}:dup`.slice(0, 64),
        },
        {
          text: lang === 'km' ? TELEGRAM_REJECT_REASONS.notrx.labelKm : TELEGRAM_REJECT_REASONS.notrx.labelEn,
          callback_data: `pay_nr:${safeId}:notrx`.slice(0, 64),
        },
      ],
      [
        {
          text: lang === 'km' ? '↩️ ត្រឡប់ក្រោយ' : '↩️ Cancel',
          callback_data: `pay_nc:${safeId}`.slice(0, 64),
        },
      ],
    ],
  };
}

export async function sendAdminTelegramPhoto(options: {
  buffer: Buffer;
  mime: string;
  fileName: string;
  caption: string;
  replyMarkup?: TelegramPaymentInlineKeyboard;
  chatId?: string;
  botToken?: string;
  lang?: 'km' | 'en';
}): Promise<{
  ok: boolean;
  delivered: boolean;
  error?: string;
  chatId?: string;
  messageId?: number;
  hasPhoto?: boolean;
}> {
  await hydrateTelegramConfigFromSupabase();
  const isKm = options.lang !== 'en';
  const token = normalizeTelegramBotTokenInput(options.botToken) || resolveActiveTelegramToken();
  if (!token) {
    return {
      ok: false,
      delivered: false,
      error: isKm
        ? 'មិនទាន់មាន Bot Token ទេ — សូមបិទភ្ជាប់ Bot Token ពី @BotFather ក្នុងប្រអប់ខាងលើសិន។'
        : 'Telegram Bot Token is not configured yet.',
    };
  }
  const targetChatId = normalizeTelegramAdminChatId(options.chatId || resolveActiveAdminChatId());
  if (!targetChatId) {
    return {
      ok: false,
      delivered: false,
      error: isKm
        ? 'មិនទាន់មាន Admin Chat ID ទេ។'
        : 'Admin Telegram Chat ID is not configured yet.',
    };
  }

  const selfBotWarn = detectTelegramBotSelfChatWarning(token, targetChatId, isKm);
  if (selfBotWarn) {
    return { ok: false, delivered: false, error: selfBotWarn };
  }

  try {
    const form = new FormData();
    form.append('chat_id', targetChatId);
    form.append('caption', options.caption.slice(0, 1020));
    if (options.replyMarkup) {
      form.append('reply_markup', JSON.stringify(options.replyMarkup));
    }
    const safeMime =
      options.mime === 'image/png' || options.mime === 'image/webp' ? options.mime : 'image/jpeg';
    const safeName = (options.fileName || 'receipt.jpg').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
    const blob = new Blob([new Uint8Array(options.buffer)], { type: safeMime });
    form.append('photo', blob, safeName);

    const url = `https://api.telegram.org/bot${encodeURIComponent(token.trim())}/sendPhoto`;
    const resp = await fetch(url, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number; chat?: { id?: number | string } };
    };
    if (!resp.ok || !data.ok) {
      return {
        ok: false,
        delivered: false,
        error: formatTelegramApiFailureMessage(data.description || `HTTP ${resp.status}`, isKm),
      };
    }
    const messageId =
      typeof data.result?.message_id === 'number' ? data.result.message_id : undefined;
    const resolvedChatId =
      data.result?.chat?.id !== undefined ? String(data.result.chat.id) : targetChatId;
    return { ok: true, delivered: true, chatId: resolvedChatId, messageId, hasPhoto: true };
  } catch (err: unknown) {
    return {
      ok: false,
      delivered: false,
      error: err instanceof Error ? err.message : 'Failed to send photo to Telegram',
    };
  }
}

export async function sendAdminTelegramAlertWithMarkup(options: {
  text: string;
  replyMarkup?: TelegramPaymentInlineKeyboard;
  chatId?: string;
  botToken?: string;
  lang?: 'km' | 'en';
}): Promise<{
  ok: boolean;
  delivered: boolean;
  error?: string;
  chatId?: string;
  messageId?: number;
  hasPhoto?: boolean;
}> {
  await hydrateTelegramConfigFromSupabase();
  const isKm = options.lang !== 'en';
  const token = normalizeTelegramBotTokenInput(options.botToken) || resolveActiveTelegramToken();
  if (!token) {
    return { ok: false, delivered: false, error: 'Telegram Bot Token is not configured yet.' };
  }
  const targetChatId = normalizeTelegramAdminChatId(options.chatId || resolveActiveAdminChatId());
  if (!targetChatId) {
    return { ok: false, delivered: false, error: 'Admin Telegram Chat ID is not configured yet.' };
  }
  const selfBotWarn = detectTelegramBotSelfChatWarning(token, targetChatId, isKm);
  if (selfBotWarn) {
    return { ok: false, delivered: false, error: selfBotWarn };
  }
  const res = await callTelegramBotApi(token, 'sendMessage', {
    chat_id: targetChatId,
    text: options.text.slice(0, 4000),
    disable_web_page_preview: true,
    ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
  }).catch((err: unknown) => ({
    ok: false,
    description: err instanceof Error ? err.message : 'Failed to call Telegram API',
  }));
  if (!res.ok) {
    return { ok: false, delivered: false, error: formatTelegramApiFailureMessage(res.description, isKm) };
  }
  const rawResult = (res as { result?: { message_id?: number; chat?: { id?: number | string } } }).result;
  const messageId = typeof rawResult?.message_id === 'number' ? rawResult.message_id : undefined;
  const resolvedChatId =
    rawResult?.chat?.id !== undefined ? String(rawResult.chat.id) : targetChatId;
  return { ok: true, delivered: true, chatId: resolvedChatId, messageId, hasPhoto: false };
}

export async function updateTelegramPaymentReviewMessage(options: {
  chatId?: string | null;
  messageId?: number | null;
  hasPhoto?: boolean;
  originalCaption?: string | null;
  status: 'approved' | 'rejected';
  caseId: string;
  tranId: string;
  actor: string;
  channel: string;
  creditsAdded?: number;
  reason?: string | null;
  botToken?: string;
}): Promise<{ ok: boolean; updated: boolean; error?: string }> {
  await hydrateTelegramConfigFromSupabase();
  const token = normalizeTelegramBotTokenInput(options.botToken) || resolveActiveTelegramToken();
  const targetChatId = normalizeTelegramAdminChatId(options.chatId || '');
  const messageId =
    typeof options.messageId === 'number' && Number.isFinite(options.messageId) && options.messageId > 0
      ? options.messageId
      : 0;
  if (!token || !targetChatId || !messageId) {
    return { ok: false, updated: false, error: 'Missing Telegram message metadata or bot token.' };
  }

  const sourceLabel = options.channel === 'telegram_bot' ? 'Telegram Bot' : 'Admin Website';
  const statusLine =
    options.status === 'approved'
      ? `✅ APPROVED via ${sourceLabel} by ${options.actor}${
          typeof options.creditsAdded === 'number' && options.creditsAdded > 0
            ? ` (+${options.creditsAdded.toLocaleString()} Credits)`
            : ''
        }`
      : `❌ REJECTED via ${sourceLabel} by ${options.actor}${
          options.reason ? `\nReason: ${options.reason}` : ''
        }`;

  const base = (options.originalCaption || `Case: ${options.caseId}\nOrder: ${options.tranId}`).trim();
  const maxLen = options.hasPhoto ? 1020 : 4000;
  const combined = `${base}\n\n${statusLine}`.slice(0, maxLen);

  const editMethod = options.hasPhoto ? 'editMessageCaption' : 'editMessageText';
  const editPayload = options.hasPhoto
    ? {
        chat_id: targetChatId,
        message_id: messageId,
        caption: combined,
        reply_markup: { inline_keyboard: [] },
      }
    : {
        chat_id: targetChatId,
        message_id: messageId,
        text: combined,
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [] },
      };

  const editRes = await callTelegramBotApi(token, editMethod, editPayload).catch((err: unknown) => ({
    ok: false,
    description: err instanceof Error ? err.message : 'Failed to edit Telegram message',
  }));
  if (editRes.ok) {
    return { ok: true, updated: true };
  }

  // Fallback: always try to clear the inline buttons even if caption/text edit fails
  const markupRes = await callTelegramBotApi(token, 'editMessageReplyMarkup', {
    chat_id: targetChatId,
    message_id: messageId,
    reply_markup: { inline_keyboard: [] },
  }).catch(() => ({ ok: false, description: editRes.description }));

  return {
    ok: Boolean(markupRes.ok),
    updated: Boolean(markupRes.ok),
    error: markupRes.ok ? undefined : editRes.description,
  };
}

export async function detectRecentTelegramChats(options?: {
  botToken?: string;
  lang?: 'km' | 'en';
}): Promise<{
  ok: boolean;
  chats: TelegramDetectedChat[];
  botUsername?: string;
  note?: string;
}> {
  const isKm = options?.lang !== 'en';
  const snapshot = getSafeTelegramBotSnapshot();
  const chatsMap = new Map<string, TelegramDetectedChat>();
  for (const existing of snapshot.recentChats) {
    chatsMap.set(existing.chatId, existing);
  }

  const overrideToken = normalizeTelegramBotTokenInput(options?.botToken);
  const token = overrideToken || resolveActiveTelegramToken();
  if (!token) {
    return {
      ok: false,
      chats: Array.from(chatsMap.values()),
      note: isKm
        ? 'មិនទាន់មាន Bot Token ទេ — សូមបិទភ្ជាប់ Bot Token ពី @BotFather ក្នុងប្រអប់ខាងលើសិន។'
        : 'Bot Token is not configured yet.',
    };
  }

  let botUsername = snapshot.config.botUsername;
  const meRes = await callTelegramBotApi(token, 'getMe', {}).catch(() => null);
  if (meRes && !meRes.ok) {
    return {
      ok: false,
      chats: Array.from(chatsMap.values()),
      note: formatTelegramApiFailureMessage(meRes.description, isKm),
    };
  }
  if (meRes?.ok && meRes.result && typeof (meRes.result as { username?: unknown }).username === 'string') {
    botUsername = (meRes.result as { username: string }).username;
    if (overrideToken || botUsername !== snapshot.config.botUsername) {
      saveTelegramBotSettings({
        botToken: overrideToken || undefined,
        config: { ...snapshot.config, botUsername },
      });
    }
  } else if (overrideToken && meRes?.ok) {
    saveTelegramBotSettings({ botToken: overrideToken });
  }

  // Try getUpdates when webhook is not active; ignore Telegram 409 conflict cleanly
  const updRes = await callTelegramBotApi(token, 'getUpdates', { limit: 15, timeout: 0 }).catch(() => null);
  let conflictWebhookActive = false;
  if (updRes?.ok && Array.isArray(updRes.result)) {
    for (const item of updRes.result as Array<Record<string, unknown>>) {
      const msg = (item.message || (item.callback_query as Record<string, unknown> | undefined)?.message) as
        | Record<string, unknown>
        | undefined;
      const chat = msg?.chat as Record<string, unknown> | undefined;
      const from = msg?.from as Record<string, unknown> | undefined;
      const chatId = chat?.id;
      if (typeof chatId === 'number' || typeof chatId === 'string') {
        const entry: TelegramDetectedChat = {
          chatId: String(chatId),
          username: typeof from?.username === 'string' ? `@${from.username}` : undefined,
          firstName: typeof from?.first_name === 'string' ? from.first_name : undefined,
          seenAt: new Date().toISOString(),
        };
        chatsMap.set(entry.chatId, entry);
        recordDetectedChat(entry);
      }
    }
  } else if (updRes?.description && /webhook/i.test(updRes.description)) {
    conflictWebhookActive = true;
  }

  return {
    ok: true,
    chats: Array.from(chatsMap.values()).slice(0, 10),
    botUsername,
    note:
      chatsMap.size === 0 && conflictWebhookActive
        ? isKm
          ? 'Webhook កំពុងដំណើរការ — សូមបើក Bot ក្នុង Telegram ហើយផ្ញើ /start រួចចុចម្តងទៀត។'
          : 'Webhook is active — open your bot in Telegram and send /start, then click Refresh.'
        : undefined,
  };
}

export async function syncTelegramCommandsAndWebhook(options: {
  webhookUrl?: string;
  botToken?: string;
  webhookSecret?: string;
}): Promise<{
  ok: boolean;
  commandsSynced: boolean;
  webhookSynced: boolean;
  botUsername?: string;
  webhookNote?: string;
  error?: string;
}> {
  const overrideToken = normalizeTelegramBotTokenInput(options.botToken);
  const token = overrideToken || resolveActiveTelegramToken();
  const state = loadState();
  const lang = state.config.defaultLang;
  const isKm = lang === 'km';
  if (!token) {
    return {
      ok: false,
      commandsSynced: false,
      webhookSynced: false,
      error: isKm
        ? 'សូមបញ្ចូល Bot Token ពី @BotFather ជាមុនសិន មុននឹងចុច Sync។'
        : 'Please add your Telegram Bot Token first before syncing with Telegram.',
    };
  }

  const commands = [
    { command: 'start', description: isKm ? 'បើកម៉ឺនុយដើម EDU' : 'Open EDU Main Menu' },
    { command: 'menu', description: isKm ? 'បង្ហាញប៊ូតុងម៉ឺនុយ' : 'Show Interactive Menu' },
    { command: 'courses', description: isKm ? 'មេរៀនសិក្សា EDU' : 'Browse Courses' },
    { command: 'toolai', description: isKm ? 'ឧបករណ៍ AI ១៦+' : 'Launch AI Tools' },
    { command: 'pricing', description: isKm ? 'គម្រោង & បញ្ចូល Credit' : 'Plans & Credit Top-Up' },
    { command: 'analytics', description: isKm ? 'វិភាគការប្រើប្រាស់' : 'Usage Analytics' },
    { command: 'tutor', description: isKm ? 'សួរ AI Tutor' : 'Ask AI Tutor' },
    { command: 'contact', description: isKm ? 'ទំនាក់ទំនង Admin' : 'Contact Support' },
    { command: 'help', description: isKm ? 'ជំនួយ និងបញ្ជីមុខងារ' : 'Help & Bot Commands' },
  ];

  const cmdRes = await callTelegramBotApi(token, 'setMyCommands', { commands });
  if (!cmdRes.ok) {
    return {
      ok: false,
      commandsSynced: false,
      webhookSynced: false,
      error: formatTelegramApiFailureMessage(cmdRes.description, isKm),
    };
  }

  let webhookSynced = false;
  let webhookNote: string | undefined;
  const cleanWebhook = (options.webhookUrl || '').trim();
  if (cleanWebhook) {
    try {
      const parsed = new URL(cleanWebhook);
      if (parsed.protocol === 'https:') {
        const rawSecret =
          typeof options.webhookSecret === 'string' && options.webhookSecret.trim()
            ? options.webhookSecret
            : resolveActiveTelegramWebhookSecret();
        const secretCheck = validateTelegramWebhookSecret(rawSecret);
        if (!secretCheck.valid) {
          return {
            ok: false,
            commandsSynced: true,
            webhookSynced: false,
            error: isKm ? secretCheck.reasonKm : secretCheck.reasonEn,
          };
        }

        const whPayload: Record<string, unknown> = {
          url: parsed.toString(),
          allowed_updates: ['message', 'callback_query'],
        };
        if (secretCheck.normalized) whPayload.secret_token = secretCheck.normalized;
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
      } else {
        webhookNote = isKm
          ? 'បាន Sync ប៊ូតុង Menu ជោគជ័យ! (នៅ Local HTTP មិនទាន់ភ្ជាប់ Webhook ២-ផ្លូវទេ — វាត្រូវការ URL https:// ពេល Host — ប៉ុន្តែ Send Test Alert & Admin Alerts ដំណើរការធម្មតា)'
          : 'Bot menu synced! (Webhook requires a public https:// domain when hosted, while Send Test Alert & Admin Alerts already work locally.)';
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

  if (overrideToken || (meUsername && meUsername !== state.config.botUsername)) {
    saveTelegramBotSettings({
      botToken: overrideToken || undefined,
      webhookSecret:
        typeof options.webhookSecret === 'string' && options.webhookSecret.trim()
          ? options.webhookSecret
          : undefined,
      config: meUsername ? { ...state.config, botUsername: meUsername } : undefined,
    });
  }

  return {
    ok: true,
    commandsSynced: true,
    webhookSynced,
    botUsername: meUsername,
    webhookNote,
  };
}

export async function processTelegramWebhookUpdate(
  update: Record<string, unknown>,
  options: {
    baseUrl?: string;
    aiResponder?: (promptText: string) => Promise<string | null>;
    onPaymentReviewAction?: (params: {
      action: 'approve' | 'reject';
      caseId: string;
      actor: string;
      reason?: string;
    }) => Promise<{ ok: boolean; message: string }>;
  }
): Promise<{
  ok: boolean;
  handled: boolean;
  delivered: boolean;
  matchedType?: string;
}> {
  const snapshot = getSafeTelegramBotSnapshot();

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

  recordDetectedChat({
    chatId: String(chatId),
    username: typeof fromObj?.username === 'string' ? `@${fromObj.username}` : undefined,
    firstName: typeof fromObj?.first_name === 'string' ? fromObj.first_name : undefined,
    seenAt: new Date().toISOString(),
  });

  const incomingText = typeof messageObj?.text === 'string' ? messageObj.text : '';
  const callbackData = typeof callbackQuery?.data === 'string' ? callbackQuery.data : '';
  const callbackQueryId = typeof callbackQuery?.id === 'string' ? callbackQuery.id : '';
  const callbackMessageId =
    typeof messageObj?.message_id === 'number' ? messageObj.message_id : undefined;

  // Handle admin payment receipt review actions strictly authorized to the configured admin chat ID
  if (
    callbackData.startsWith('pay_ok:') ||
    callbackData.startsWith('pay_no:') ||
    callbackData.startsWith('pay_nr:') ||
    callbackData.startsWith('pay_nc:')
  ) {
    const token = resolveActiveTelegramToken();
    const activeAdminChatId = normalizeTelegramAdminChatId(resolveActiveAdminChatId());
    const callerChatId = normalizeTelegramAdminChatId(String(chatId));
    const isKm = snapshot.config.defaultLang !== 'en';
    const chatStr = String(chatId);
    const chatIdMask = chatStr.length > 4 ? `••${chatStr.slice(-4)}` : chatStr;

    if (!activeAdminChatId || callerChatId !== activeAdminChatId) {
      if (token && callbackQueryId) {
        await callTelegramBotApi(token, 'answerCallbackQuery', {
          callback_query_id: callbackQueryId,
          text: isKm ? 'សម្រាប់តែ Admin ប៉ុណ្ណោះ!' : 'Unauthorized: Admin only.',
          show_alert: true,
        }).catch(() => null);
      }
      recordTelegramActivity({
        chatIdMask,
        senderLabel: senderLabel.slice(0, 40),
        incomingPreview: `[Denied] ${callbackData}`.slice(0, 80),
        matchedType: 'payment_review_denied',
        delivered: false,
      });
      return { ok: true, handled: true, delivered: false, matchedType: 'payment_review_denied' };
    }

    if (callbackData.startsWith('pay_no:')) {
      const caseId = callbackData.slice('pay_no:'.length).trim();
      if (token && callbackQueryId) {
        await callTelegramBotApi(token, 'answerCallbackQuery', {
          callback_query_id: callbackQueryId,
          text: isKm ? 'ជ្រើសរើសមូលហេតុបដិសេធ' : 'Select a rejection reason',
        }).catch(() => null);
      }
      if (token && callbackMessageId) {
        await callTelegramBotApi(token, 'editMessageReplyMarkup', {
          chat_id: chatId,
          message_id: callbackMessageId,
          reply_markup: buildPaymentRejectReasonKeyboard(caseId, isKm ? 'km' : 'en'),
        }).catch(() => null);
      }
      return { ok: true, handled: true, delivered: true, matchedType: 'payment_reject_menu' };
    }

    if (callbackData.startsWith('pay_nc:')) {
      const caseId = callbackData.slice('pay_nc:'.length).trim();
      if (token && callbackQueryId) {
        await callTelegramBotApi(token, 'answerCallbackQuery', {
          callback_query_id: callbackQueryId,
        }).catch(() => null);
      }
      if (token && callbackMessageId) {
        await callTelegramBotApi(token, 'editMessageReplyMarkup', {
          chat_id: chatId,
          message_id: callbackMessageId,
          reply_markup: buildPaymentReviewKeyboard(caseId, isKm ? 'km' : 'en'),
        }).catch(() => null);
      }
      return { ok: true, handled: true, delivered: true, matchedType: 'payment_review_cancel' };
    }

    const isApprove = callbackData.startsWith('pay_ok:');
    let caseId = '';
    let reason: string | undefined;
    if (isApprove) {
      caseId = callbackData.slice('pay_ok:'.length).trim();
    } else {
      const parts = callbackData.slice('pay_nr:'.length).split(':');
      caseId = (parts[0] || '').trim();
      const reasonCode = (parts[1] || 'unclear').trim();
      reason = TELEGRAM_REJECT_REASONS[reasonCode]?.reason || TELEGRAM_REJECT_REASONS.unclear.reason;
    }

    let actionResult = {
      ok: false,
      message: isKm ? 'មិនអាចដំណើរការករណីនេះបានទេ។' : 'Unable to process this payment case.',
    };
    if (options.onPaymentReviewAction && caseId) {
      try {
        actionResult = await options.onPaymentReviewAction({
          action: isApprove ? 'approve' : 'reject',
          caseId,
          actor: senderLabel.slice(0, 80) || 'telegram_admin',
          reason,
        });
      } catch (err) {
        actionResult = {
          ok: false,
          message: err instanceof Error ? err.message : 'Action failed.',
        };
      }
    }

    let delivered = false;
    if (token) {
      if (callbackQueryId) {
        await callTelegramBotApi(token, 'answerCallbackQuery', {
          callback_query_id: callbackQueryId,
          text: actionResult.message.slice(0, 180),
          show_alert: !actionResult.ok,
        }).catch(() => null);
      }
      if (actionResult.ok && callbackMessageId) {
        const msgObj = (callbackQuery as { message?: { caption?: string; text?: string; photo?: unknown[] } }).message;
        const hasPhoto = Boolean(msgObj && (Array.isArray(msgObj.photo) || typeof msgObj.caption === 'string'));
        const baseText = (msgObj?.caption || msgObj?.text || `Case: ${caseId}`).trim();
        const badgeLine = isApprove ? `✅ ${actionResult.message}` : `❌ ${actionResult.message}`;
        const updatedBody = `${baseText}\n\n${badgeLine}`.slice(0, hasPhoto ? 1020 : 4000);
        const editRes = await callTelegramBotApi(
          token,
          hasPhoto ? 'editMessageCaption' : 'editMessageText',
          hasPhoto
            ? {
                chat_id: chatId,
                message_id: callbackMessageId,
                caption: updatedBody,
                reply_markup: { inline_keyboard: [] },
              }
            : {
                chat_id: chatId,
                message_id: callbackMessageId,
                text: updatedBody,
                disable_web_page_preview: true,
                reply_markup: { inline_keyboard: [] },
              }
        ).catch(() => ({ ok: false }));
        if (!editRes.ok) {
          await callTelegramBotApi(token, 'editMessageReplyMarkup', {
            chat_id: chatId,
            message_id: callbackMessageId,
            reply_markup: { inline_keyboard: [] },
          }).catch(() => null);
        }
      }
      const badge = actionResult.ok ? (isApprove ? '✅' : '❌') : '⚠️';
      const sendRes = await callTelegramBotApi(token, 'sendMessage', {
        chat_id: chatId,
        text: `${badge} ${actionResult.message}`,
        ...(callbackMessageId ? { reply_to_message_id: callbackMessageId } : {}),
      }).catch(() => ({ ok: false }));
      delivered = Boolean(sendRes.ok);
    }

    recordTelegramActivity({
      chatIdMask,
      senderLabel: senderLabel.slice(0, 40),
      incomingPreview: `[Payment ${isApprove ? 'Approve' : 'Reject'}] ${caseId}`.slice(0, 80),
      matchedType: isApprove ? 'payment_approve' : 'payment_reject',
      delivered,
    });
    return {
      ok: true,
      handled: true,
      delivered,
      matchedType: isApprove ? 'payment_approve' : 'payment_reject',
    };
  }

  if (
    incomingText &&
    (/^\/link\s+/i.test(incomingText.trim()) ||
      /^\/start\s+link_/i.test(incomingText.trim()) ||
      /^\/start\s+\S+@\S+\.\S+/i.test(incomingText.trim()))
  ) {
    const trimmedCmd = incomingText.trim();
    let rawEmail = '';
    if (/^\/start\s+link_/i.test(trimmedCmd)) {
      const encoded = trimmedCmd.replace(/^\/start\s+link_/i, '').trim();
      try {
        const decoded = Buffer.from(encoded, 'base64url').toString('utf8').trim();
        if (decoded.includes('@')) rawEmail = decoded.toLowerCase();
      } catch {
        // Fallback if plain email passed after link_
        if (encoded.includes('@')) rawEmail = encoded.toLowerCase();
      }
    } else if (/^\/link\s+/i.test(trimmedCmd)) {
      rawEmail = trimmedCmd.replace(/^\/link\s+/i, '').trim().toLowerCase();
    } else {
      rawEmail = trimmedCmd.replace(/^\/start\s+/i, '').trim().toLowerCase();
    }

    const isKm = snapshot.config.defaultLang !== 'en';
    const token = resolveActiveTelegramToken();
    const chatStr = String(chatId);
    const chatIdMask = chatStr.length > 4 ? `••${chatStr.slice(-4)}` : chatStr;
    const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail);

    if (looksLikeEmail) {
      linkUserTelegramChat({ chatId: chatStr, email: rawEmail });
      let delivered = false;
      if (token) {
        const replyText = isKm
          ? `✅ ភ្ជាប់គណនី Telegram ជោគជ័យ!\nអ៊ីមែល៖ ${rawEmail}\nChat ID៖ ${chatStr}\n\nរាល់ការអនុម័ត ឬបដិសេធការបញ្ចូល Credit របស់អ្នក នឹងផ្ញើជូនដំណឹងមកទីនេះដោយស្វ័យប្រវត្តិ។`
          : `✅ Telegram account linked successfully!\nEmail: ${rawEmail}\nChat ID: ${chatStr}\n\nYou will automatically receive payment & Credit approval notifications here.`;
        const sendRes = await callTelegramBotApi(token, 'sendMessage', {
          chat_id: chatId,
          text: replyText,
        }).catch(() => ({ ok: false }));
        delivered = Boolean(sendRes.ok);
      }
      recordTelegramActivity({
        chatIdMask,
        senderLabel: senderLabel.slice(0, 40),
        incomingPreview: `/link ${rawEmail}`.slice(0, 80),
        matchedType: 'user_link',
        delivered,
      });
      return { ok: true, handled: true, delivered, matchedType: 'user_link' };
    }
  }

  if (!snapshot.config.enabled) {
    return { ok: true, handled: false, delivered: false };
  }

  const resolvedEnvBaseUrl =
    (options.baseUrl || '').trim() ||
    (process.env.APP_URL || '').trim() ||
    (process.env.PUBLIC_APP_URL || '').trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`
      : process.env.VERCEL_URL
        ? `https://${process.env.VERCEL_URL.trim()}`
        : undefined);

  const built = buildTelegramReplyPayload(snapshot.config, {
    text: incomingText,
    callbackData,
    baseUrl: resolvedEnvBaseUrl,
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
