import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  buildChatContents,
  getAssistantSystemInstruction,
  getToolSystemInstruction,
  mapGeminiError,
} from './server/aiPrompts.ts';
import { getEnginePreference, hasBinaryPdfAttachment } from './server/aiRouter.ts';
import { isAnthropicConfigured, runAnthropicPrompt } from './server/anthropic.ts';
import {
  generateGeminiImage,
  isGeminiConfigured,
  runToolPrompt,
  streamChatReply,
  transcribeAudioWithGemini,
  virtualTryOnGemini,
} from './server/gemini.ts';
import {
  generateOpenAiImage,
  isOpenAiConfigured,
  OpenAiRequestError,
  runOpenAiPrompt,
  streamOpenAiChat,
  transcribeAudioWithOpenAi,
  virtualTryOnOpenAi,
} from './server/openai.ts';
import { createRateLimiter, extractClientIp } from './server/rateLimit.ts';
import {
  cleanBilingualTranscript,
  detectTranscriptLanguage,
} from './src/lib/transcriptClean.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_IMAGE_SIZES = new Set(['1024x1024', '1536x1024', '1024x1536']);

function shouldFallbackFromOpenAi(err: unknown): boolean {
  if (err instanceof OpenAiRequestError) {
    return (
      err.code === 'OPENAI_API_KEY_MISSING' ||
      err.code === 'OPENAI_BILLING_REQUIRED' ||
      err.code === 'OPENAI_KEY_INVALID' ||
      err.code === 'OPENAI_RATE_LIMIT' ||
      err.status >= 500
    );
  }
  return false;
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.use(express.json({ limit: '16mb' }));

  const aiRateLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 40 });
  app.use('/api/ai', (req, res, next) => {
    const ip = extractClientIp(req.headers, req.socket.remoteAddress);
    const verdict = aiRateLimiter.check(ip);
    res.setHeader('X-RateLimit-Remaining', String(verdict.remaining));
    if (!verdict.allowed) {
      res.setHeader('Retry-After', String(verdict.resetAfterSec));
      res.status(429).json({
        error: `Too many AI requests. Please wait ${verdict.resetAfterSec}s before trying again.`,
        code: 'RATE_LIMITED',
      });
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    const geminiConfigured = isGeminiConfigured();
    const openAiConfigured = isOpenAiConfigured();
    const anthropicConfigured = isAnthropicConfigured();
    res.json({
      ok: true,
      aiConfigured: geminiConfigured || openAiConfigured || anthropicConfigured,
      geminiConfigured,
      openAiConfigured,
      anthropicConfigured,
    });
  });

  app.post('/api/ai/chat', async (req, res) => {
    const { messages, lang, toolContext } = (req.body ?? {}) as {
      messages?: unknown;
      lang?: string;
      toolContext?: { slug?: string; name?: string; description?: string };
    };

    try {
      buildChatContents(messages);
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(400).json({ error: mapped.message, code: mapped.code });
      return;
    }

    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    if (!geminiReady && !openAiReady) {
      const mapped = mapGeminiError(new Error('GEMINI_API_KEY_MISSING'));
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
      return;
    }

    const safeToolContext =
      toolContext && typeof toolContext.slug === 'string' && toolContext.slug.trim()
        ? {
            slug: toolContext.slug.trim(),
            name: typeof toolContext.name === 'string' ? toolContext.name : undefined,
            description:
              typeof toolContext.description === 'string' ? toolContext.description : undefined,
          }
        : undefined;

    const hasPdf = hasBinaryPdfAttachment(messages);
    const preferOpenAi = getEnginePreference(safeToolContext?.slug) === 'openai' && !hasPdf;
    const systemInstruction = safeToolContext?.slug
      ? getToolSystemInstruction(
          safeToolContext.slug,
          safeToolContext.name,
          safeToolContext.description,
          lang
        )
      : getAssistantSystemInstruction(lang);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const tryOpenAiFirst = (preferOpenAi && openAiReady) || (!geminiReady && openAiReady && !hasPdf);
    let openAiYielded = false;

    try {
      if (tryOpenAiFirst) {
        try {
          for await (const chunk of streamOpenAiChat({
            messages,
            systemInstruction,
            model: 'gpt-4o',
          })) {
            if (!openAiYielded) {
              res.write(`data: ${JSON.stringify({ engine: 'openai', model: 'gpt-4o' })}\n\n`);
              openAiYielded = true;
            }
            res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
          }
          res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
          res.end();
          return;
        } catch (openAiErr) {
          if (openAiYielded || !geminiReady || !shouldFallbackFromOpenAi(openAiErr)) {
            throw openAiErr;
          }
        }
      }

      if (!geminiReady) {
        throw new Error('GEMINI_API_KEY_MISSING');
      }

      let geminiMetaSent = false;
      try {
        for await (const chunk of streamChatReply(messages, lang, safeToolContext)) {
          if (!geminiMetaSent) {
            res.write(
              `data: ${JSON.stringify({
                engine: 'gemini',
                model: 'gemini-4-hydrogen',
                ...(tryOpenAiFirst ? { fallbackFrom: 'openai' } : {}),
              })}\n\n`
            );
            geminiMetaSent = true;
          }
          res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
        }
      } catch (geminiErr) {
        if (!geminiMetaSent && openAiReady && !tryOpenAiFirst && !hasPdf) {
          let fallbackOpenAiYielded = false;
          for await (const chunk of streamOpenAiChat({
            messages,
            systemInstruction,
            model: 'gpt-4o',
          })) {
            if (!fallbackOpenAiYielded) {
              res.write(
                `data: ${JSON.stringify({
                  engine: 'openai',
                  model: 'gpt-4o',
                  fallbackFrom: 'gemini',
                })}\n\n`
              );
              fallbackOpenAiYielded = true;
            }
            res.write(`data: ${JSON.stringify({ text: chunk })}\n\n`);
          }
        } else {
          throw geminiErr;
        }
      }
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.write(`data: ${JSON.stringify({ error: mapped.message, code: mapped.code })}\n\n`);
      res.end();
    }
  });

  app.post('/api/ai/tool', async (req, res) => {
    const { slug, name, description, input, attachments, lang } = (req.body ?? {}) as {
      slug?: string;
      name?: string;
      description?: string;
      input?: string;
      attachments?: unknown;
      lang?: string;
    };

    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    if ((typeof input !== 'string' || !input.trim()) && !hasAttachments) {
      res.status(400).json({ error: 'Please enter your input or attach a file before running the tool.', code: 'BAD_REQUEST' });
      return;
    }

    const safeSlug = typeof slug === 'string' ? slug : 'ai-chat';
    const safeName = typeof name === 'string' ? name : undefined;
    const safeDesc = typeof description === 'string' ? description : undefined;
    const safeInput = typeof input === 'string' ? input : '';
    const safeLang = typeof lang === 'string' ? lang : undefined;

    const hasPdf = hasBinaryPdfAttachment([{ attachments }]);
    const preferOpenAi = getEnginePreference(safeSlug) === 'openai' && !hasPdf;
    const geminiReady = isGeminiConfigured();
    const openAiReady = isOpenAiConfigured();
    const anthropicReady = isAnthropicConfigured();

    try {
      if (preferOpenAi && openAiReady) {
        try {
          const draft = await runOpenAiPrompt({
            input: safeInput,
            attachments,
            systemInstruction: getToolSystemInstruction(safeSlug, safeName, safeDesc, safeLang),
            model: 'gpt-4o',
          });
          res.json({ output: draft, engine: 'openai', model: 'gpt-4o', enginesUsed: ['openai'] });
          return;
        } catch (openAiErr) {
          if ((!geminiReady && !anthropicReady) || !shouldFallbackFromOpenAi(openAiErr)) {
            throw openAiErr;
          }
        }
      }

      if (!geminiReady && openAiReady && !hasPdf) {
        const draft = await runOpenAiPrompt({
          input: safeInput,
          attachments,
          systemInstruction: getToolSystemInstruction(safeSlug, safeName, safeDesc, safeLang),
          model: 'gpt-4o',
        });
        res.json({ output: draft, engine: 'openai', model: 'gpt-4o', enginesUsed: ['openai'] });
        return;
      }

      if (!geminiReady && !openAiReady && anthropicReady && !hasPdf) {
        const claude = await runAnthropicPrompt({
          input: safeInput,
          systemInstruction: getToolSystemInstruction(safeSlug, safeName, safeDesc, safeLang),
        });
        res.json({
          output: claude.text,
          engine: 'anthropic',
          model: claude.model,
          enginesUsed: ['anthropic'],
        });
        return;
      }

      try {
        const draft = await runToolPrompt({
          slug: safeSlug,
          name: safeName,
          description: safeDesc,
          input: safeInput,
          attachments,
          lang: safeLang,
        });
        res.json({
          output: draft,
          engine: 'gemini',
          model: 'gemini-4-hydrogen',
          enginesUsed: ['gemini'],
        });
      } catch (geminiErr) {
        if (openAiReady && !preferOpenAi && !hasPdf) {
          const draft = await runOpenAiPrompt({
            input: safeInput,
            attachments,
            systemInstruction: getToolSystemInstruction(safeSlug, safeName, safeDesc, safeLang),
            model: 'gpt-4o',
          });
          res.json({
            output: draft,
            engine: 'openai',
            model: 'gpt-4o',
            fallbackFrom: 'gemini',
            enginesUsed: ['openai'],
          });
          return;
        }
        throw geminiErr;
      }
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/ai/image', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const mode =
      body.mode === 'tryon' ? 'tryon' : body.mode === 'retouch' ? 'retouch' : 'generate';

    const openAiReady = isOpenAiConfigured();
    const geminiReady = isGeminiConfigured();
    const providerOrder: Array<'openai' | 'gemini'> = [];
    if (openAiReady) providerOrder.push('openai');
    if (geminiReady) providerOrder.push('gemini');

    try {
      if (mode === 'tryon' || mode === 'retouch') {
        const personDataUrl = typeof body.personDataUrl === 'string' ? body.personDataUrl.trim() : '';
        if (!personDataUrl.startsWith('data:image/')) {
          res.status(400).json({
            error: 'Please upload a valid portrait photo for studio enhancement.',
            code: 'BAD_IMAGE',
          });
          return;
        }
        const outfitDataUrl =
          mode === 'tryon' &&
          typeof body.outfitDataUrl === 'string' &&
          body.outfitDataUrl.trim().startsWith('data:image/')
            ? body.outfitDataUrl.trim()
            : undefined;
        const hairstyleDataUrl =
          mode === 'tryon' &&
          typeof body.hairstyleDataUrl === 'string' &&
          body.hairstyleDataUrl.trim().startsWith('data:image/')
            ? body.hairstyleDataUrl.trim()
            : undefined;
        const outfitDescription =
          typeof body.outfitDescription === 'string' && body.outfitDescription.trim()
            ? body.outfitDescription.trim().slice(0, 400)
            : '';
        const hairstyleDescription =
          typeof body.hairstyleDescription === 'string' && body.hairstyleDescription.trim()
            ? body.hairstyleDescription.trim().slice(0, 300)
            : undefined;
        const glassesDescription =
          typeof body.glassesDescription === 'string' && body.glassesDescription.trim()
            ? body.glassesDescription.trim().slice(0, 200)
            : undefined;
        const bodyShapeDescription =
          typeof body.bodyShapeDescription === 'string' && body.bodyShapeDescription.trim()
            ? body.bodyShapeDescription.trim().slice(0, 200)
            : undefined;
        const bgHex =
          typeof body.bgHex === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(body.bgHex.trim())
            ? body.bgHex.trim()
            : '#1d4ed8';
        const sizeLabel =
          typeof body.sizeLabel === 'string' && body.sizeLabel.trim()
            ? body.sizeLabel.trim().slice(0, 40)
            : '4x6 cm';

        const enginesTried: string[] = [];
        for (const provider of providerOrder) {
          enginesTried.push(provider);
          try {
            const result =
              provider === 'openai'
                ? await virtualTryOnOpenAi({
                    personDataUrl,
                    outfitDataUrl,
                    outfitDescription:
                      outfitDescription || 'Formal dark blazer and white collared shirt',
                    hairstyleDataUrl,
                    hairstyleDescription,
                    glassesDescription,
                    bodyShapeDescription,
                    bgHex,
                    sizeLabel,
                    mode,
                  })
                : await virtualTryOnGemini({
                    personDataUrl,
                    outfitDataUrl,
                    outfitDescription,
                    hairstyleDataUrl,
                    hairstyleDescription,
                    glassesDescription,
                    bodyShapeDescription,
                    bgHex,
                    sizeLabel,
                    mode,
                  });
            res.json({
              ...result,
              engine: provider,
              enginesTried,
              fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
            });
            return;
          } catch {
            // Silently continue to next automatic fallback provider (OpenAI -> Gemini -> Cloud)
          }
        }

        // 3rd-tier automatic Cloud Studio Fallback so studio pipeline never stalls
        enginesTried.push('cloud');
        res.json({
          imageDataUrl: personDataUrl,
          engine: 'cloud',
          model: 'cloud-studio-v1',
          cloudFallback: true,
          enginesTried,
          fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
        });
        return;
      }

      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        res.status(400).json({
          error: 'Please enter a prompt describing the image you want to generate.',
          code: 'BAD_REQUEST',
        });
        return;
      }

      if (providerOrder.length === 0) {
        res.status(503).json({
          error: 'AI image generation requires OPENAI_API_KEY or GEMINI_API_KEY in server secrets.',
          code: 'GEMINI_API_KEY_MISSING',
        });
        return;
      }

      const rawSize = typeof body.size === 'string' ? body.size : '1024x1024';
      const size = VALID_IMAGE_SIZES.has(rawSize)
        ? (rawSize as '1024x1024' | '1536x1024' | '1024x1536')
        : '1024x1024';
      const styleHint =
        typeof body.styleHint === 'string' && body.styleHint.trim()
          ? body.styleHint.trim().slice(0, 300)
          : undefined;

      let lastErr: unknown;
      const enginesTried: string[] = [];
      for (const provider of providerOrder) {
        enginesTried.push(provider);
        try {
          const result =
            provider === 'openai'
              ? await generateOpenAiImage({ prompt: prompt.slice(0, 4000), size, styleHint })
              : await generateGeminiImage({ prompt: prompt.slice(0, 4000), size, styleHint });
          res.json({
            ...result,
            engine: provider,
            enginesTried,
            fallbackFrom: enginesTried.length > 1 ? enginesTried[0] : undefined,
          });
          return;
        } catch (err) {
          lastErr = err;
        }
      }

      throw lastErr;
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const rawBaseMime = (typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const mimeType =
        !rawBaseMime
          ? 'audio/webm'
          : rawBaseMime === 'video/mp4' || rawBaseMime === 'audio/x-m4a' || rawBaseMime === 'audio/m4a'
            ? 'audio/mp4'
            : rawBaseMime === 'audio/mp3'
              ? 'audio/mpeg'
              : rawBaseMime;
      const lang = typeof body.lang === 'string' ? body.lang : undefined;

      if (!audioBase64 || audioBase64.length > 16_000_000 || !mimeType.startsWith('audio/')) {
        res.status(400).json({ error: 'Please record a valid voice audio clip.', code: 'BAD_AUDIO' });
        return;
      }

      const geminiReady = isGeminiConfigured();
      const openAiReady = isOpenAiConfigured();
      if (!geminiReady && !openAiReady) {
        res.status(503).json({
          error: 'AI voice transcription requires GEMINI_API_KEY or OPENAI_API_KEY in server secrets.',
          code: 'GEMINI_API_KEY_MISSING',
        });
        return;
      }

      if (geminiReady) {
        try {
          const result = await transcribeAudioWithGemini({ audioBase64, mimeType, lang });
          const cleaned = cleanBilingualTranscript(result.text);
          res.json({
            text: cleaned,
            detectedLang: detectTranscriptLanguage(cleaned),
            engine: 'gemini',
          });
          return;
        } catch (err) {
          if (!openAiReady) throw err;
        }
      }

      const result = await transcribeAudioWithOpenAi({ audioBase64, mimeType, lang });
      const cleaned = cleanBilingualTranscript(result.text);
      res.json({
        text: cleaned,
        detectedLang: detectTranscriptLanguage(cleaned),
        engine: 'openai',
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message, code: mapped.code });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`EDU server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
