import type { IncomingMessage, ServerResponse } from 'node:http';
import { getToolSystemInstruction, mapGeminiError } from '../_lib/aiPrompts';
import {
  hasBinaryPdfAttachment,
  hasCodingIntent,
  resolvePreferredEngine,
  resolveProviderOrder,
} from '../_lib/aiRouter';
import { isAnthropicConfigured, runAnthropicPrompt } from '../_lib/anthropic';
import { isGeminiConfigured, runToolPrompt } from '../_lib/gemini';
import {
  collaborateMeetingReportSynthesis,
  runResilientTextEngines,
} from '../_lib/multiAiCollab';
import { verifyCallerIdentity } from '../_lib/adminSettingsStore';
import { isOpenAiConfigured, runOpenAiPrompt } from '../_lib/openai';
import { assertToolEnabledForRequest } from '../_lib/toolPermissions';
import {
  checkUserProCreditsForTool,
  consumeProToolAtomically,
  getServerToolBySlug,
} from '../_lib/walletStore';

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (Buffer.isBuffer(preParsed)) {
    const rawBuf = preParsed.toString('utf8').trim();
    return rawBuf ? (JSON.parse(rawBuf) as Record<string, unknown>) : {};
  }
  if (preParsed && typeof preParsed === 'object') {
    return preParsed as Record<string, unknown>;
  }
  if (typeof preParsed === 'string' && preParsed.trim()) {
    return JSON.parse(preParsed) as Record<string, unknown>;
  }

  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let singleEngineHint: 'openai' | 'gemini' | 'anthropic' | undefined;
  try {
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      sendJson(res, 405, { error: 'Method Not Allowed', code: 'METHOD_NOT_ALLOWED' });
      return;
    }

    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBody(req);
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON request body.', code: 'BAD_REQUEST' });
      return;
    }

    const hasAttachments = Array.isArray(body.attachments) && body.attachments.length > 0;
    if ((typeof body.input !== 'string' || !body.input.trim()) && !hasAttachments) {
      sendJson(res, 400, {
        error: 'Please enter your input or attach a file before running the tool.',
        code: 'BAD_REQUEST',
      });
      return;
    }

    const slug = typeof body.slug === 'string' ? body.slug : 'ai-chat';
    const perm = await assertToolEnabledForRequest(req, slug);
    if (!perm.allowed) {
      sendJson(res, perm.status, { error: perm.error, code: perm.code });
      return;
    }
    const name = typeof body.name === 'string' ? body.name : undefined;
    const description = typeof body.description === 'string' ? body.description : undefined;
    const input = typeof body.input === 'string' ? body.input : '';
    const lang = typeof body.lang === 'string' ? body.lang : undefined;

    const hasPdf = hasBinaryPdfAttachment([{ attachments: body.attachments }]);
    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    const anthropicReady = isAnthropicConfigured();

    if (!geminiReady && !openAiReady && !anthropicReady) {
      const mapped = mapGeminiError(new Error('GEMINI_API_KEY_MISSING'));
      sendJson(res, mapped.status, { error: mapped.message, code: mapped.code });
      return;
    }

    const isCoding = hasCodingIntent(input, slug);
    const order = resolveProviderOrder({
      slug,
      settings: perm.settings,
      configured: { gemini: geminiReady, openai: openAiReady, anthropic: anthropicReady },
      hasPdf,
      isCoding,
    });
    if (order.length === 1) {
      singleEngineHint = order[0];
    }

    if (order.length === 0) {
      sendJson(res, hasPdf ? 400 : 503, {
        error: hasPdf
          ? 'PDF attachments require Gemini or Claude to be configured and enabled in Admin Settings.'
          : 'No AI engine is currently enabled. Please enable Gemini, OpenAI, or Claude in Admin Settings.',
        code: hasPdf ? 'PDF_REQUIRES_VISION_ENGINE' : 'NO_AI_ENGINE_ENABLED',
      });
      return;
    }

    const proDef = getServerToolBySlug(slug, perm.settings);
    const caller =
      proDef?.is_pro && proDef.cost > 0
        ? await verifyCallerIdentity(req.headers as Record<string, string | string[] | undefined>)
        : null;
    const creditCheck = await checkUserProCreditsForTool({
      userId: caller?.userId,
      toolSlug: slug,
      accountName: caller?.accountName,
      email: caller?.email,
      settings: perm.settings,
    });
    if (!creditCheck.ok) {
      sendJson(res, creditCheck.status, {
        error: creditCheck.error,
        code: creditCheck.code,
        required: creditCheck.required,
        credit: creditCheck.credit,
        balance: creditCheck.balance,
        toolName: creditCheck.toolName,
        toolSlug: creditCheck.toolSlug,
      });
      return;
    }

    let clientDisconnected = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
      }
    });

    const settleProToolCredits = async (outputText: string) => {
      if (!outputText.trim()) {
        throw new Error('AI returned an empty output.');
      }
      if (!creditCheck.requiresCredits || !caller?.userId) {
        return { ok: true as const, wallet: undefined };
      }
      if (clientDisconnected || req.aborted || req.destroyed) {
        return { ok: false as const, aborted: true as const };
      }
      const consumed = await consumeProToolAtomically({
        userId: caller.userId,
        toolSlug: slug,
        accountName: caller.accountName,
        email: caller.email,
        settings: perm.settings,
      });
      if (!consumed.ok) {
        return {
          ok: false as const,
          aborted: false as const,
          status: consumed.status,
          payload: {
            error: consumed.error,
            code: consumed.code,
            required: consumed.required,
            credit: consumed.credit,
            balance: consumed.balance,
            toolName: consumed.toolName,
            toolSlug: slug,
          },
        };
      }
      return {
        ok: true as const,
        wallet: {
          charged: consumed.charged,
          credit: consumed.credit,
          balance: consumed.balance,
          creditPerUsd: consumed.creditPerUsd,
          toolSlug: consumed.tool.slug,
        },
      };
    };

    const enabled = perm.settings.enabledEngines;
    const systemInstruction = getToolSystemInstruction(slug, name, description, lang);
    const status = {
      gemini: geminiReady && enabled.gemini !== false,
      openai: openAiReady && !hasPdf && enabled.openai !== false,
      anthropic: anthropicReady && enabled.anthropic !== false,
    };

    const runners = {
      openai: async (sys: string, textInput: string) => ({
        text: await runOpenAiPrompt({
          input: textInput,
          attachments: body.attachments,
          systemInstruction: sys,
          model: 'gpt-4o',
        }),
        model: 'gpt-4o',
      }),
      gemini: async (sys: string, textInput: string) => ({
        text: await runToolPrompt({
          slug,
          name,
          description: sys,
          input: textInput,
          attachments: body.attachments,
          lang,
        }),
        model: 'gemini-4-hydrogen',
      }),
      anthropic: async (sys: string, textInput: string) => {
        const out = await runAnthropicPrompt({
          input: textInput,
          attachments: body.attachments,
          systemInstruction: sys,
        });
        return { text: out.text, model: out.model };
      },
    };

    const preferredEngine = resolvePreferredEngine({
      slug,
      settings: perm.settings,
      hasPdf,
      isCoding,
    });

    if (slug === 'ai-voice-report' && !hasAttachments && perm.settings.autoFailover !== false) {
      const collab = await collaborateMeetingReportSynthesis({
        input,
        systemInstruction,
        preferredEngine,
        status,
        runners,
      });
      const settled = await settleProToolCredits(collab.text);
      if (!settled.ok) {
        if (!settled.aborted) {
          sendJson(res, settled.status, settled.payload);
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }
      sendJson(res, 200, {
        output: collab.text,
        engine: collab.primaryEngine,
        model: collab.model,
        enginesUsed: collab.enginesUsed,
        ...(collab.fallbackFrom ? { fallbackFrom: collab.fallbackFrom } : {}),
        ...(settled.wallet ? { wallet: settled.wallet } : {}),
      });
      return;
    }

    const result = await runResilientTextEngines({
      order,
      systemInstruction,
      input,
      runners,
    });
    const settled = await settleProToolCredits(result.text);
    if (!settled.ok) {
      if (!settled.aborted) {
        sendJson(res, settled.status, settled.payload);
      } else if (!res.writableEnded) {
        res.end();
      }
      return;
    }
    sendJson(res, 200, {
      output: result.text,
      engine: result.engine,
      model: result.model,
      enginesUsed: [result.engine],
      ...(result.fallbackFrom ? { fallbackFrom: result.fallbackFrom } : {}),
      ...(settled.wallet ? { wallet: settled.wallet } : {}),
    });
  } catch (err) {
    const mapped = mapGeminiError(
      err,
      (err as { engine?: 'openai' | 'gemini' | 'anthropic' } | null)?.engine ?? singleEngineHint
    );
    if (!res.headersSent) {
      sendJson(res, mapped.status, {
        error: mapped.message,
        code: mapped.code,
        ...(mapped.engine ? { engine: mapped.engine } : {}),
      });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
}
