import process from 'node:process';
import { Router } from 'express';
import {
  buildTelegramReplyPayload,
  normalizeTelegramBotConfig,
  validateTelegramWebhookSecret,
} from '../../Frontend/lib/telegramBot.ts';
import {
  getAuthoritativeAdminSettings,
  isCallerAuthorizedAdmin,
  verifyCallerIdentity,
} from '../adminSettingsStore.ts';
import { isAnthropicConfigured, runAnthropicPrompt } from '../anthropic.ts';
import { RATE_LIMIT_TIERS } from '../../Server/config/securityConfig.ts';
import { isGeminiConfigured, runToolPrompt } from '../gemini.ts';
import { createTieredRateLimitMiddleware } from '../../Server/middleware/rateLimiter.ts';
import { runResilientTextEngines, type CollabEngine } from '../multiAiCollab.ts';
import { isOpenAiConfigured, runOpenAiPrompt } from '../openai.ts';
import { publishPaymentEvent } from '../paymentEvents.ts';
import { pushSystemAndTelegramAlert } from '../systemAlertsStore.ts';
import {
  detectRecentTelegramChats,
  getSafeTelegramBotSnapshot,
  hydrateTelegramConfigFromSupabase,
  processTelegramWebhookUpdate,
  saveTelegramBotSettings,
  sendAdminTelegramAlert,
  syncTelegramCommandsAndWebhook,
  syncTelegramConfigToSupabase,
  verifyTelegramWebhookSecretHeader,
} from '../telegramBotStore.ts';
import { emitUserNotificationEvent, safeHttpStatus } from '../utils/httpUtils.ts';
import {
  approveManualVerificationCase,
  confirmAdminPurchaseById,
  confirmPendingPaymentByAdmin,
  getAdminPaymentsAndAlertsAsync,
  getCreditPerUsd,
  getUserNotificationsForCaller,
  markUserNotificationsRead,
  rejectManualVerificationCase,
  rejectPendingPaymentByAdmin,
  type UserNotificationRecord,
} from '../walletStore.ts';

export function createTelegramRouter(isProd: boolean): Router {
  const router = Router();
  const telegramLimiter = createTieredRateLimitMiddleware({
    tier: RATE_LIMIT_TIERS.admin,
    skip: (req) => req.path === '/api/telegram/webhook',
  });

  router.use('/api/telegram', telegramLimiter);

  router.get('/api/telegram/config', async (req, res) => {
    try {
      await hydrateTelegramConfigFromSupabase();
      const auth = await isCallerAuthorizedAdmin(req.headers);
      const snapshot = getSafeTelegramBotSnapshot();
      if (!auth.ok) {
        res.json({
          ok: true,
          canEditServer: false,
          config: {
            ...snapshot.config,
            autoReplies: [],
            adminAlerts: {
              ...snapshot.config.adminAlerts,
              adminChatId: '',
            },
          },
          tokenConfigured: snapshot.tokenConfigured,
          webhookSecretConfigured: snapshot.webhookSecretConfigured,
          webhookSecretValid: snapshot.webhookSecretValid,
          adminChatIdConfigured: snapshot.adminChatIdConfigured,
          activeAdminChatId: '',
          tokenPreview: null,
          recentLogs: [],
          recentChats: [],
        });
        return;
      }
      res.json({
        ok: true,
        canEditServer: true,
        ...snapshot,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to load Telegram configuration right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load Telegram configuration.',
      });
    }
  });

  router.get('/api/telegram/user-notifications', async (req, res) => {
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const emailHeader = req.headers['x-user-email'];
      const callerEmail = caller.email || (Array.isArray(emailHeader) ? emailHeader[0] : emailHeader) || null;
      const adminCheck = await isCallerAuthorizedAdmin(req.headers);
      res.json(
        getUserNotificationsForCaller({
          userId: caller.userId,
          email: callerEmail,
          includeAllAdminHistory: adminCheck.ok,
        })
      );
    } catch (err) {
      res.status(503).json({
        ok: false,
        notifications: [],
        unreadCount: 0,
        error: isProd
          ? 'Unable to load notifications right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to load notifications.',
      });
    }
  });

  router.post('/api/telegram/user-notifications/read', async (req, res) => {
    try {
      const caller = await verifyCallerIdentity(req.headers);
      if (!caller.authenticated || !caller.userId) {
        res.status(401).json({ ok: false, error: 'Authentication required.' });
        return;
      }
      const emailHeader = req.headers['x-user-email'];
      const callerEmail = caller.email || (Array.isArray(emailHeader) ? emailHeader[0] : emailHeader) || null;
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const notificationIds = Array.isArray(body.notificationIds)
        ? body.notificationIds.filter((id): id is string => typeof id === 'string')
        : undefined;
      const adminCheck = await isCallerAuthorizedAdmin(req.headers);
      const result = await markUserNotificationsRead({
        userId: caller.userId,
        email: callerEmail,
        notificationIds,
        includeAllAdminHistory: adminCheck.ok,
      });
      res.json(result);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to mark notifications read right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to mark notifications read.',
      });
    }
  });

  router.post('/api/telegram/config', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({
          ok: false,
          code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
          error: auth.error,
        });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const rawSecret = typeof body.webhookSecret === 'string' ? body.webhookSecret : undefined;
      if (rawSecret && rawSecret.trim()) {
        const secretCheck = validateTelegramWebhookSecret(rawSecret);
        if (!secretCheck.valid) {
          res.status(400).json({
            ok: false,
            code: 'INVALID_WEBHOOK_SECRET',
            error: secretCheck.reasonKm || secretCheck.reasonEn,
          });
          return;
        }
      }

      const saved = saveTelegramBotSettings({
        config: body.config,
        botToken: typeof body.botToken === 'string' ? body.botToken : undefined,
        clearBotToken: body.clearBotToken === true,
        webhookSecret: rawSecret,
        clearWebhookSecret: body.clearWebhookSecret === true,
      });
      if (auth.caller.bearerToken) {
        await syncTelegramConfigToSupabase(saved.config, auth.caller.bearerToken);
      }
      res.json({ ok: true, canEditServer: true, ...saved });
    } catch (err) {
      res.status(400).json({
        ok: false,
        code: 'INVALID_TELEGRAM_CONFIG',
        error: err instanceof Error ? err.message : 'Unable to save Telegram Bot settings.',
      });
    }
  });

  router.post('/api/telegram/sync-commands', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({
          ok: false,
          code: auth.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN',
          error: auth.error,
        });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const webhookUrl = typeof body.webhookUrl === 'string' ? body.webhookUrl.trim() : undefined;
      const botToken = typeof body.botToken === 'string' ? body.botToken : undefined;
      const webhookSecret = typeof body.webhookSecret === 'string' ? body.webhookSecret : undefined;
      const syncResult = await syncTelegramCommandsAndWebhook({ webhookUrl, botToken, webhookSecret });
      const snap = getSafeTelegramBotSnapshot();
      res.status(syncResult.ok ? 200 : 400).json({
        ...syncResult,
        tokenConfigured: snap.tokenConfigured,
        tokenPreview: snap.tokenPreview,
        webhookSecretConfigured: snap.webhookSecretConfigured,
        webhookSecretValid: snap.webhookSecretValid,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to sync Telegram commands right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to sync Telegram commands.',
      });
    }
  });

  router.post('/api/telegram/detect-chat', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const result = await detectRecentTelegramChats({
        botToken: typeof body.botToken === 'string' ? body.botToken : undefined,
        lang: body.lang === 'en' ? 'en' : 'km',
      });
      const snap = getSafeTelegramBotSnapshot();
      res.status(result.ok ? 200 : 400).json({
        ...result,
        tokenConfigured: snap.tokenConfigured,
        tokenPreview: snap.tokenPreview,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to detect Telegram chats right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to detect Telegram chats.',
      });
    }
  });

  router.post('/api/telegram/test-alert', async (req, res) => {
    try {
      const auth = await isCallerAuthorizedAdmin(req.headers);
      if (!auth.ok) {
        res.status(safeHttpStatus(auth.status, 403)).json({ ok: false, error: auth.error });
        return;
      }
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const overrideChatId = typeof body.chatId === 'string' ? body.chatId.trim() : undefined;
      const overrideToken = typeof body.botToken === 'string' ? body.botToken.trim() : undefined;
      const lang = body.lang === 'en' ? 'en' : 'km';
      const testMsg =
        lang === 'km'
          ? '✅ ការតភ្ជាប់ Telegram Alert របស់ EDU ដំណើរការជោគជ័យ! រាល់សមាជិកថ្មី មតិ User និងបញ្ហា System នឹងផ្ញើមកទីនេះដោយស្វ័យប្រវត្តិ។'
          : '✅ EDU Telegram Admin Alerts are active! New users, feedback, and system issues will arrive here.';

      if (overrideChatId || overrideToken) {
        const directRes = await sendAdminTelegramAlert({
          text: testMsg,
          chatId: overrideChatId,
          botToken: overrideToken,
          lang,
        });
        if (directRes.ok && overrideToken) {
          const cur = getSafeTelegramBotSnapshot();
          saveTelegramBotSettings({
            botToken: overrideToken,
            ...(overrideChatId
              ? {
                  config: {
                    ...cur.config,
                    adminAlerts: {
                      ...cur.config.adminAlerts,
                      adminChatId: overrideChatId,
                    },
                  },
                }
              : {}),
          });
        }
        const snap = getSafeTelegramBotSnapshot();
        res.status(directRes.ok ? 200 : 400).json({
          ...directRes,
          recorded: false,
          tokenConfigured: snap.tokenConfigured,
          tokenPreview: snap.tokenPreview,
          adminChatIdConfigured: Boolean(snap.config.adminAlerts.adminChatId),
        });
        return;
      }

      const pushed = await pushSystemAndTelegramAlert({
        category: 'user_activity',
        severity: 'info',
        title: lang === 'km' ? 'សាកល្បងប្រព័ន្ធ Telegram Alert' : 'Telegram Alert System Test',
        message: testMsg,
        source: 'Admin Telegram Studio',
        bypassCategoryToggle: true,
      });
      const snap = getSafeTelegramBotSnapshot();
      res.status(pushed.telegramDelivered ? 200 : 400).json({
        ok: pushed.telegramDelivered,
        delivered: pushed.telegramDelivered,
        entry: pushed.entry,
        tokenConfigured: snap.tokenConfigured,
        tokenPreview: snap.tokenPreview,
        adminChatIdConfigured: Boolean(snap.config.adminAlerts.adminChatId),
        error: pushed.telegramDelivered
          ? undefined
          : 'សូមបញ្ចូល Bot Token និង Admin Chat ID ឱ្យបានត្រឹមត្រូវជាមុនសិន។',
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to send Telegram test alert right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to send Telegram test alert.',
      });
    }
  });

  router.post('/api/telegram/test', async (req, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const auth = body.config ? await isCallerAuthorizedAdmin(req.headers) : { ok: false };
      const snapshot = getSafeTelegramBotSnapshot();
      const effectiveConfig =
        auth.ok && body.config ? normalizeTelegramBotConfig(body.config) : snapshot.config;
      const text = typeof body.text === 'string' ? body.text : undefined;
      const callbackData = typeof body.callbackData === 'string' ? body.callbackData : undefined;
      const lang = body.lang === 'en' ? 'en' : body.lang === 'km' ? 'km' : effectiveConfig.defaultLang;
      const baseUrl = (process.env.APP_URL || '').trim() || undefined;

      const reply = buildTelegramReplyPayload(effectiveConfig, {
        text,
        callbackData,
        baseUrl,
        lang,
      });

      if (reply.shouldCallAi && text && !callbackData) {
        try {
          const settings = await getAuthoritativeAdminSettings();
          const available: CollabEngine[] = [];
          if (settings.enabledEngines.gemini && isGeminiConfigured()) available.push('gemini');
          if (settings.enabledEngines.openai && isOpenAiConfigured()) available.push('openai');
          if (settings.enabledEngines.anthropic && isAnthropicConfigured()) available.push('anthropic');
          if (available.length > 0) {
            const result = await runResilientTextEngines({
              order: available,
              systemInstruction:
                'Answer clearly and concisely like a helpful Telegram educational bot.',
              input: `You are ${effectiveConfig.botName}, a concise, friendly EDU Telegram study assistant. Reply in ${lang === 'km' ? 'Khmer' : 'English'} (under 120 words).\n\nStudent message: ${text}`,
              runners: {
                gemini: async (sys, textInput) => ({
                  text: await runToolPrompt({
                    slug: 'ai-chat',
                    name: 'Telegram Bot',
                    description: sys,
                    input: textInput,
                    lang,
                  }),
                }),
                openai: async (sys, textInput) => ({
                  text: await runOpenAiPrompt({
                    input: textInput,
                    systemInstruction: sys,
                    model: 'gpt-4o',
                  }),
                }),
                anthropic: async (sys, textInput) => {
                  const out = await runAnthropicPrompt({
                    input: textInput,
                    systemInstruction: sys,
                  });
                  return { text: out.text, model: out.model };
                },
              },
            });
            if (result.text && result.text.trim()) {
              reply.text = result.text.trim();
            }
          }
        } catch {
          // Keep clean fallback text
        }
      }

      res.json({ ok: true, reply });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to process Telegram bot test right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to process Telegram bot test.',
      });
    }
  });

  router.post('/api/telegram/webhook', async (req, res) => {
    try {
      if (!verifyTelegramWebhookSecretHeader(req.headers['x-telegram-bot-api-secret-token'])) {
        res.status(401).json({ ok: false, code: 'INVALID_TELEGRAM_SECRET', error: 'Invalid webhook secret.' });
        return;
      }
      const update = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const baseUrl = (process.env.APP_URL || '').trim() || undefined;
      const outcome = await processTelegramWebhookUpdate(update, {
        baseUrl,
        onPaymentReviewAction: async ({ action, caseId, actor, reason }) => {
          if (action === 'approve') {
            let approved:
              | {
                  userId: string;
                  tranId: string;
                  caseId: string | null;
                  amountUsd: number;
                  currency: 'USD' | 'KHR';
                  creditsAdded: number;
                  newBalance: number;
                  newCredit: number;
                  plan?: 'free' | 'pro';
                  proExpiresAt?: string | null;
                  alreadyProcessed: boolean;
                  notification: UserNotificationRecord | null;
                }
              | null = null;
            const resAction = await approveManualVerificationCase({
              caseId,
              actor,
              channel: 'telegram_bot',
              allowReconfirmRejected: true,
            });
            if (resAction.ok) {
              approved = resAction;
            } else if (resAction.code === 'CASE_NOT_FOUND') {
              const payRes = await confirmPendingPaymentByAdmin({
                tranId: caseId,
                actor,
                channel: 'telegram_bot',
                allowReconfirmFailed: true,
              });
              if (!payRes.ok) {
                return { ok: false, message: payRes.error };
              }
              approved = payRes;
            } else {
              return { ok: false, message: resAction.error };
            }

            const now = new Date().toISOString();
            publishPaymentEvent({
              type: 'payment_approved',
              userId: approved.userId,
              tranId: approved.tranId,
              caseId: approved.caseId,
              amountUsd: approved.amountUsd,
              currency: approved.currency,
              credits: approved.creditsAdded,
              creditsAdded: approved.creditsAdded,
              newBalance: approved.newBalance,
              newCredit: approved.newCredit,
              plan: approved.plan,
              proExpiresAt: approved.proExpiresAt,
              verifiedBy: actor,
              updatedAt: now,
            });
            if (approved.caseId) {
              publishPaymentEvent({
                type: 'manual_case_resolved',
                caseId: approved.caseId,
                tranId: approved.tranId,
                status: 'approved',
                actor,
                channel: 'telegram_bot',
                creditsAdded: approved.creditsAdded,
                reason: null,
                resolvedAt: now,
              });
            }
            try {
              publishPaymentEvent({
                type: 'payments_updated',
                action: 'updated',
                tranId: approved.tranId,
                userId: approved.userId,
                updatedAt: now,
              });
              publishPaymentEvent({
                type: 'wallet_updated',
                userId: approved.userId,
                userEmail: '',
                credit: approved.newCredit,
                balance: approved.newBalance,
                creditPerUsd: getCreditPerUsd(),
                plan: approved.plan,
                proExpiresAt: approved.proExpiresAt,
                updatedAt: now,
              });
            } catch {
              // Non-blocking SSE broadcast
            }
            emitUserNotificationEvent(approved.notification);
            return {
              ok: true,
              message: approved.alreadyProcessed
                ? `${caseId} (${approved.tranId}) was already confirmed.`
                : `Confirmed ${caseId} (${approved.tranId}). Credited ${approved.creditsAdded} Cr.`,
            };
          }

          let rejected:
            | {
                userId: string;
                tranId: string;
                caseId: string | null;
                amountUsd: number;
                currency: 'USD' | 'KHR';
                credits: number;
                reason: string;
                notification: UserNotificationRecord | null;
              }
            | null = null;
          const resAction = await rejectManualVerificationCase({
            caseId,
            actor,
            channel: 'telegram_bot',
            reason: reason || 'Rejected via Telegram Admin',
          });
          if (resAction.ok) {
            rejected = resAction;
          } else if (resAction.code === 'CASE_NOT_FOUND') {
            const payRes = await rejectPendingPaymentByAdmin({
              tranId: caseId,
              actor,
              channel: 'telegram_bot',
              reason: reason || 'Rejected via Telegram Admin',
            });
            if (!payRes.ok) {
              return { ok: false, message: payRes.error };
            }
            rejected = payRes;
          } else {
            return { ok: false, message: resAction.error };
          }

          const now = new Date().toISOString();
          publishPaymentEvent({
            type: 'payment_rejected',
            userId: rejected.userId,
            tranId: rejected.tranId,
            caseId: rejected.caseId,
            amountUsd: rejected.amountUsd,
            currency: rejected.currency,
            credits: rejected.credits,
            rejectedReason: rejected.reason,
            verifiedBy: actor,
            updatedAt: now,
          });
          if (rejected.caseId) {
            publishPaymentEvent({
              type: 'manual_case_resolved',
              caseId: rejected.caseId,
              tranId: rejected.tranId,
              status: 'rejected',
              actor,
              channel: 'telegram_bot',
              creditsAdded: 0,
              reason: rejected.reason,
              resolvedAt: now,
            });
          }
          try {
            publishPaymentEvent({
              type: 'payments_updated',
              action: 'updated',
              tranId: rejected.tranId,
              userId: rejected.userId,
              updatedAt: now,
            });
          } catch {
            // Non-blocking SSE broadcast
          }
          emitUserNotificationEvent(rejected.notification);
          return {
            ok: true,
            message: `Rejected ${caseId} (${rejected.tranId}): ${rejected.reason}`,
          };
        },
        onAdminCommand: async ({ command, query, actor }) => {
          if (command === 'confirm') {
            const target = query.trim();
            if (!target) {
              return { ok: false, text: 'Usage: /confirm <tranId or invoiceNumber>' };
            }
            const resConfirm = await confirmAdminPurchaseById({
              purchaseId: target,
              invoiceNumber: target,
              actor,
            });
            if (!resConfirm.ok) {
              return { ok: false, text: `⚠️ ${resConfirm.error}` };
            }
            const now = new Date().toISOString();
            try {
              publishPaymentEvent({
                type: 'payment_approved',
                userId: resConfirm.userId,
                tranId: target,
                caseId: null,
                amountUsd: 0,
                currency: 'USD',
                credits: resConfirm.creditsAdded,
                creditsAdded: resConfirm.creditsAdded,
                newBalance: resConfirm.newBalance,
                newCredit: resConfirm.newCredit,
                plan: resConfirm.plan,
                proExpiresAt: resConfirm.proExpiresAt,
                verifiedBy: actor,
                updatedAt: now,
              });
              publishPaymentEvent({
                type: 'payments_updated',
                action: 'updated',
                tranId: target,
                userId: resConfirm.userId,
                updatedAt: now,
              });
              publishPaymentEvent({
                type: 'wallet_updated',
                userId: resConfirm.userId,
                userEmail: '',
                credit: resConfirm.newCredit,
                balance: resConfirm.newBalance,
                creditPerUsd: getCreditPerUsd(),
                plan: resConfirm.plan,
                proExpiresAt: resConfirm.proExpiresAt,
                updatedAt: now,
              });
            } catch {
              // Non-blocking SSE broadcast
            }
            return {
              ok: true,
              text: resConfirm.alreadyProcessed
                ? `✅ Order ${target} was already confirmed (Current balance: ${resConfirm.newCredit} CR).`
                : `✅ Confirmed ${target}! Added +${resConfirm.creditsAdded} CR (New balance: ${resConfirm.newCredit} CR).`,
            };
          }

          const data = await getAdminPaymentsAndAlertsAsync({ reconcile: false });
          const allPayments = data.payments || [];
          if (command === 'pending') {
            const pendingList = allPayments
              .filter((p) => p.status !== 'paid' && p.status !== 'credited')
              .slice(0, 8);
            if (pendingList.length === 0) {
              return { ok: true, text: '✅ No unconfirmed or pending orders right now.' };
            }
            const lines = pendingList.map((p, idx) => {
              const amt =
                p.currency === 'KHR'
                  ? `${Math.round(p.amountUsd).toLocaleString()} KHR`
                  : `$${Number(p.amountUsd || 0).toFixed(2)}`;
              const tag = p.isExpired ? 'expired' : p.status;
              return `${idx + 1}. #${p.tran_id} · ${amt} (+${p.credits} CR)\n   ${p.userEmail || p.userName} [${tag}] · ${String(p.createdAt || '').slice(0, 16).replace('T', ' ')}`;
            });
            const inlineKeyboard = pendingList.map((p) => [
              {
                text: `✅ Confirm #${p.tran_id.slice(0, 18)}`,
                callback_data: `pay_ok:${p.tran_id}`.slice(0, 64),
              },
            ]);
            return {
              ok: true,
              text: `🕒 Unconfirmed Orders (${pendingList.length}):\n\n${lines.join('\n\n')}`,
              inlineKeyboard,
            };
          }

          const q = query.trim().toLowerCase();
          if (!q) {
            return { ok: false, text: 'Usage: /find <email, name, invoice, or tranId>' };
          }
          const matches = allPayments
            .filter((p) =>
              [
                p.tran_id,
                p.uniquePaymentId,
                p.invoiceNumber,
                p.userEmail,
                p.userName,
                p.referenceCode,
              ]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(q))
            )
            .slice(0, 8);
          if (matches.length === 0) {
            return { ok: true, text: `No orders matched "${query.trim()}".` };
          }
          const lines = matches.map((p, idx) => {
            const amt =
              p.currency === 'KHR'
                ? `${Math.round(p.amountUsd).toLocaleString()} KHR`
                : `$${Number(p.amountUsd || 0).toFixed(2)}`;
            const tag = p.status === 'paid' || p.status === 'credited' ? 'paid' : p.isExpired ? 'expired' : p.status;
            return `${idx + 1}. #${p.tran_id} · ${amt} (+${p.credits} CR)\n   ${p.userEmail || p.userName} [${tag}] · ${String(p.createdAt || '').slice(0, 16).replace('T', ' ')}`;
          });
          const inlineKeyboard = matches
            .filter((p) => p.status !== 'paid' && p.status !== 'credited')
            .map((p) => [
              {
                text: `✅ Confirm #${p.tran_id.slice(0, 18)}`,
                callback_data: `pay_ok:${p.tran_id}`.slice(0, 64),
              },
            ]);
          return {
            ok: true,
            text: `🔎 Results for "${query.trim()}" (${matches.length}):\n\n${lines.join('\n\n')}`,
            ...(inlineKeyboard.length > 0 ? { inlineKeyboard } : {}),
          };
        },
        aiResponder: async (promptText) => {
          const settings = await getAuthoritativeAdminSettings();
          const available: CollabEngine[] = [];
          if (settings.enabledEngines.gemini && isGeminiConfigured()) available.push('gemini');
          if (settings.enabledEngines.openai && isOpenAiConfigured()) available.push('openai');
          if (settings.enabledEngines.anthropic && isAnthropicConfigured()) available.push('anthropic');
          if (available.length === 0) return null;
          const result = await runResilientTextEngines({
            order: available,
            systemInstruction: 'Concise, polite EDU Assistant Telegram Bot.',
            input: `You are EDU Assistant Telegram Bot. Answer this student clearly in their language (under 140 words):\n\n${promptText}`,
            runners: {
              gemini: async (sys, textInput) => ({
                text: await runToolPrompt({
                  slug: 'ai-chat',
                  name: 'Telegram Bot',
                  description: sys,
                  input: textInput,
                }),
              }),
              openai: async (sys, textInput) => ({
                text: await runOpenAiPrompt({
                  input: textInput,
                  systemInstruction: sys,
                  model: 'gpt-4o',
                }),
              }),
              anthropic: async (sys, textInput) => {
                const out = await runAnthropicPrompt({
                  input: textInput,
                  systemInstruction: sys,
                });
                return { text: out.text, model: out.model };
              },
            },
          });
          return result.text || null;
        },
      });
      res.json(outcome);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: isProd
          ? 'Unable to process Telegram webhook right now.'
          : err instanceof Error
            ? err.message
            : 'Unable to process Telegram webhook.',
      });
    }
  });

  return router;
}
