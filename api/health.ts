import type { IncomingMessage, ServerResponse } from 'node:http';
import { isAnthropicConfigured } from './_lib/anthropic';
import { isGeminiConfigured } from './_lib/gemini';
import { isOpenAiConfigured } from './_lib/openai';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  const geminiConfigured = isGeminiConfigured();
  const openAiConfigured = isOpenAiConfigured();
  const anthropicConfigured = isAnthropicConfigured();

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      ok: true,
      aiConfigured: geminiConfigured || openAiConfigured || anthropicConfigured,
      geminiConfigured,
      openAiConfigured,
      anthropicConfigured,
    })
  );
}
