import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChatContents,
  buildGeminiParts,
  detectGroundingMode,
  extractGroundingLinksMarkdown,
  extractResponseText,
  getAssistantSystemInstruction,
  getToolSystemInstruction,
  isRateLimitOrTransientError,
  mapGeminiError,
} from './aiPrompts.ts';
import {
  getEnginePreference,
  hasBinaryPdfAttachment,
  isImageGenerationTool,
} from './aiRouter.ts';
import process from 'node:process';
import {
  buildOpenAiMessages,
  generateOpenAiImage,
  OpenAiRequestError,
  parseOpenAiErrorPayload,
} from './openai.ts';

test('buildChatContents converts user and assistant turns and merges consecutive roles', () => {
  const contents = buildChatContents([
    { role: 'assistant', content: 'Leading greeting should be trimmed' },
    { role: 'user', content: 'Hi' },
    { role: 'user', content: 'How are you?' },
    { role: 'assistant', content: 'I am doing well!' },
    { role: 'user', content: 'Explain photosynthesis' },
  ]);

  assert.equal(contents.length, 3);
  assert.deepEqual(contents[0], { role: 'user', parts: [{ text: 'Hi' }, { text: 'How are you?' }] });
  assert.deepEqual(contents[1], { role: 'model', parts: [{ text: 'I am doing well!' }] });
  assert.deepEqual(contents[2], { role: 'user', parts: [{ text: 'Explain photosynthesis' }] });
});

test('buildGeminiParts supports image inlineData, PDF inlineData, and text attachments', () => {
  const parts = buildGeminiParts('', [
    { name: 'photo.png', mimeType: 'image/png', kind: 'image', data: 'abc123' },
    { name: 'script.py', mimeType: 'text/plain', kind: 'text', data: 'print(1)' },
  ]);

  assert.equal(parts.length, 3);
  assert.deepEqual(parts[0], { inlineData: { mimeType: 'image/png', data: 'abc123' } });
  assert.match((parts[1] as { text: string }).text, /script\.py/);
  assert.match((parts[2] as { text: string }).text, /analyze/i);
});

test('buildChatContents throws on empty or invalid messages', () => {
  assert.throws(() => buildChatContents([]), /message or attach/);
  assert.throws(() => buildChatContents([{ role: 'user', content: '   ' }]), /message or attach/);
  assert.throws(() => buildChatContents('not-an-array'), /array/);
});

test('getToolSystemInstruction returns specialized instructions for known tools and fallback for custom tools', () => {
  const mathPrompt = getToolSystemInstruction('ai-math-solver');
  assert.match(mathPrompt, /step by step/i);

  const customPrompt = getToolSystemInstruction('custom-tool', 'Biology Helper', 'Explains cell biology', 'km');
  assert.match(customPrompt, /Biology Helper/);
  assert.match(customPrompt, /Explains cell biology/);
  assert.match(customPrompt, /Khmer/i);
});

test('getAssistantSystemInstruction includes language and step-by-step math formatting guidance', () => {
  const kmPrompt = getAssistantSystemInstruction('km');
  assert.match(kmPrompt, /Khmer/);
  assert.match(kmPrompt, /\$\$/);
  assert.match(kmPrompt, /NEVER wrap math/i);

  const mathPrompt = getToolSystemInstruction('ai-math-solver');
  assert.match(mathPrompt, /\$\$/);
  assert.match(mathPrompt, /STRICTLY NEVER use programming syntax/i);
});

test('mapGeminiError maps missing key, invalid key, quota, and generic errors cleanly', () => {
  const missing = mapGeminiError(new Error('GEMINI_API_KEY_MISSING'));
  assert.equal(missing.status, 503);
  assert.equal(missing.code, 'GEMINI_API_KEY_MISSING');
  assert.match(missing.message, /Settings > Secrets/);

  const invalid = mapGeminiError(Object.assign(new Error('API_KEY_INVALID'), { status: 400 }));
  assert.equal(invalid.status, 400);
  assert.equal(invalid.code, 'API_KEY_INVALID');

  const quota = mapGeminiError(Object.assign(new Error('RESOURCE_EXHAUSTED'), { status: 429 }));
  assert.equal(quota.status, 429);
  assert.equal(quota.code, 'RESOURCE_EXHAUSTED');

  const generic = mapGeminiError(new Error('Network timeout'));
  assert.equal(generic.status, 500);
  assert.equal(generic.message, 'Network timeout');
});

test('extractResponseText reads chunk.text or filters non-thought candidate parts', () => {
  assert.equal(extractResponseText({ text: 'Hello!' }), 'Hello!');
  assert.equal(
    extractResponseText({
      candidates: [
        {
          content: {
            parts: [
              { text: 'internal reasoning', thought: true },
              { text: 'Final answer' },
            ],
          },
        },
      ],
    }),
    'Final answer'
  );
});

test('mapGeminiError unwraps nested 503 high-demand JSON payloads cleanly', () => {
  const nested = JSON.stringify({
    error: {
      message: JSON.stringify({
        error: {
          code: 503,
          message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.',
          status: 'UNAVAILABLE',
        },
      }),
      code: 503,
      status: 'Service Unavailable',
    },
  });

  const mapped = mapGeminiError(new Error(nested));
  assert.equal(mapped.status, 503);
  assert.equal(mapped.code, 'SERVICE_UNAVAILABLE');
  assert.doesNotMatch(mapped.message, /^\{/);
  assert.match(mapped.message, /high demand/i);
});

test('buildChatContents trims older inlineData attachments while keeping recent two turns', () => {
  const contents = buildChatContents([
    {
      role: 'user',
      content: 'Turn 1',
      attachments: [{ name: 'old.png', mimeType: 'image/png', kind: 'image', data: 'OLD' }],
    },
    { role: 'assistant', content: 'Answer 1' },
    {
      role: 'user',
      content: 'Turn 2',
      attachments: [{ name: 'mid.png', mimeType: 'image/png', kind: 'image', data: 'MID' }],
    },
    { role: 'assistant', content: 'Answer 2' },
    {
      role: 'user',
      content: 'Turn 3',
      attachments: [{ name: 'new.png', mimeType: 'image/png', kind: 'image', data: 'NEW' }],
    },
  ]);

  const firstParts = contents[0].parts;
  assert.ok(!firstParts.some((p) => 'inlineData' in p), 'Oldest turn inlineData should be pruned');
  assert.ok(contents[2].parts.some((p) => 'inlineData' in p), 'Second latest turn should keep inlineData');
  assert.ok(contents[4].parts.some((p) => 'inlineData' in p), 'Latest turn should keep inlineData');
});

test('isRateLimitOrTransientError recognizes 429, quota, and 503 errors', () => {
  assert.equal(isRateLimitOrTransientError(Object.assign(new Error('quota exceeded'), { status: 429 })), true);
  assert.equal(isRateLimitOrTransientError(new Error('RESOURCE_EXHAUSTED: Please retry in 12s')), true);
  assert.equal(isRateLimitOrTransientError(Object.assign(new Error('Bad Request'), { status: 400 })), false);

  const mapped = mapGeminiError(new Error('Quota exceeded. Please retry in 18.2s.'));
  assert.equal(mapped.status, 429);
  assert.match(mapped.message, /19s/);
});


test('getEnginePreference routes coding to Claude, Math/Presentation/Image to OpenAI, and others to Gemini', () => {
  assert.equal(getEnginePreference('ai-math-solver'), 'openai');
  assert.equal(getEnginePreference('ai-presentation'), 'openai');
  assert.equal(getEnginePreference('ai-image-generator'), 'openai');
  assert.equal(getEnginePreference('ai-logo-generator'), 'openai');
  assert.equal(getEnginePreference('ai-writing'), 'gemini');
  assert.equal(getEnginePreference('ai-programming'), 'anthropic');
  assert.equal(getEnginePreference('ai-coding-helper'), 'anthropic');
  assert.equal(getEnginePreference('ai-chat', true), 'anthropic');
  assert.equal(getEnginePreference(undefined), 'gemini');

  assert.equal(isImageGenerationTool('ai-image-generator'), true);
  assert.equal(isImageGenerationTool('ai-logo-generator'), true);
  assert.equal(isImageGenerationTool('ai-math-solver'), false);
});

test('hasBinaryPdfAttachment detects PDF attachments only', () => {
  assert.equal(
    hasBinaryPdfAttachment([
      { role: 'user', content: 'hi', attachments: [{ kind: 'image', mimeType: 'image/png', data: 'x' }] },
    ]),
    false
  );
  assert.equal(
    hasBinaryPdfAttachment([
      { role: 'user', content: 'hi', attachments: [{ kind: 'pdf', mimeType: 'application/pdf', data: 'x' }] },
    ]),
    true
  );
});

test('mapGeminiError preserves OpenAiRequestError status and billing/missing-key codes', () => {
  const billing = mapGeminiError(
    new OpenAiRequestError('Need billing credits', 402, 'OPENAI_BILLING_REQUIRED')
  );
  assert.equal(billing.status, 402);
  assert.equal(billing.code, 'OPENAI_BILLING_REQUIRED');
  assert.match(billing.message, /credits/i);

  const missing = mapGeminiError(
    new OpenAiRequestError('Missing OPENAI_API_KEY', 503, 'OPENAI_API_KEY_MISSING')
  );
  assert.equal(missing.status, 503);
  assert.equal(missing.code, 'OPENAI_API_KEY_MISSING');
});

test('detectGroundingMode distinguishes maps, search, and non-grounded tools cleanly', () => {
  assert.equal(
    detectGroundingMode([{ role: 'user', content: 'Where is Royal University of Phnom Penh on Google Maps?' }]),
    'maps'
  );
  assert.equal(
    detectGroundingMode([{ role: 'user', content: 'ទីតាំងសាលារៀននៅជិតខ្ញុំ' }]),
    'maps'
  );
  assert.equal(
    detectGroundingMode([{ role: 'user', content: 'Give me official Python documentation links' }]),
    'search'
  );
  assert.equal(
    detectGroundingMode([{ role: 'user', content: 'Write an HTML profile card with CSS' }]),
    'none'
  );
  assert.equal(
    detectGroundingMode([{ role: 'user', content: 'Analyze photosynthesis trends' }], 'ai-research'),
    'search'
  );
  assert.equal(
    detectGroundingMode([{ role: 'user', content: 'Run this snippet' }], 'code-runner'),
    'none'
  );
  assert.equal(
    detectGroundingMode([{ role: 'user', content: 'Summarize transcript' }], 'ai-voice-report'),
    'none'
  );
});

test('extractGroundingLinksMarkdown deduplicates and excludes URLs already present in reply', () => {
  const md = extractGroundingLinksMarkdown(
    [
      { web: { uri: 'https://example.com/already', title: 'Already In Text' } },
      { web: { uri: 'https://python.org/docs', title: 'Python [Official] Docs' } },
      { maps: { uri: 'https://maps.google.com/?cid=123', title: 'Phnom Penh Library' } },
      { web: { uri: 'https://python.org/docs', title: 'Duplicate' } },
    ],
    'Check https://example.com/already for details.',
    'en'
  );
  assert.doesNotMatch(md, /already/);
  assert.match(md, /\[Python Official Docs\]\(https:\/\/python\.org\/docs\)/);
  assert.match(md, /\[Phnom Penh Library\]\(https:\/\/maps\.google\.com\/\?cid=123\)/);
});


test('getToolSystemInstruction includes specialized Voice Report Summarizer guidance', () => {
  const voicePrompt = getToolSystemInstruction('ai-voice-report', undefined, undefined, 'km');
  assert.match(voicePrompt, /Executive Summary/);
  assert.match(voicePrompt, /Action Items/);
});

test('parseOpenAiErrorPayload maps gpt-image-1 verification and model_not_found errors cleanly', () => {
  const unverified = parseOpenAiErrorPayload(
    404,
    JSON.stringify({
      error: { message: "The model 'gpt-image-1' does not exist.", code: 'model_not_found' },
    })
  );
  assert.equal(unverified.status, 403);
  assert.equal(unverified.code, 'OPENAI_ORG_VERIFICATION_REQUIRED');
  const mappedUnverified = mapGeminiError(unverified);
  assert.equal(mappedUnverified.status, 403);
  assert.equal(mappedUnverified.code, 'OPENAI_ORG_VERIFICATION_REQUIRED');
  assert.match(mappedUnverified.message, /Verify Organization/i);

  const otherModel = parseOpenAiErrorPayload(
    404,
    JSON.stringify({
      error: { message: "The model 'custom-xyz' does not exist.", code: 'model_not_found' },
    })
  );
  assert.equal(otherModel.code, 'OPENAI_MODEL_NOT_FOUND');

  const quotaZero = parseOpenAiErrorPayload(
    429,
    JSON.stringify({
      error: {
        message: 'You exceeded your current quota, please check your plan and billing details.',
        code: 'insufficient_quota',
      },
    })
  );
  assert.equal(quotaZero.status, 402);
  assert.equal(quotaZero.code, 'OPENAI_BILLING_REQUIRED');

  const pdfErr = mapGeminiError(
    new OpenAiRequestError('PDF attachments require GEMINI_API_KEY.', 400, 'PDF_REQUIRES_GEMINI')
  );
  assert.equal(pdfErr.status, 400);
  assert.equal(pdfErr.code, 'PDF_REQUIRES_GEMINI');
});

test('buildOpenAiMessages keeps text-only turns as string content and preserves image turns', () => {
  const msgs = buildOpenAiMessages(
    [
      { role: 'user', content: 'Hello OpenAI' },
      {
        role: 'user',
        content: 'Describe this photo',
        attachments: [{ name: 'pic.png', mimeType: 'image/png', kind: 'image', data: 'abc' }],
      },
    ],
    'System prompt'
  );
  assert.equal(msgs[1].content, 'Hello OpenAI');
  assert.ok(Array.isArray(msgs[2].content));
});

test('generateOpenAiImage omits response_format and preserves first meaningful org-verification error', async () => {
  const prevKey = process.env.OPENAI_API_KEY;
  const origFetch = globalThis.fetch;
  process.env.OPENAI_API_KEY = 'sk-test-mock-key';

  const seenBodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    seenBodies.push(parsed);
    if (parsed.model === 'gpt-image-1') {
      return new Response(
        JSON.stringify({
          error: {
            message: 'Your organization must be verified to use the model `gpt-image-1`.',
          },
        }),
        { status: 403 }
      );
    }
    return new Response(
      JSON.stringify({
        error: { message: 'Model unavailable in this tier', code: 'model_not_found' },
      }),
      { status: 404 }
    );
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => generateOpenAiImage({ prompt: 'Solar system diagram' }),
      (err: unknown) =>
        err instanceof OpenAiRequestError && err.code === 'OPENAI_ORG_VERIFICATION_REQUIRED'
    );
    assert.equal(seenBodies.length, 7);
    assert.deepEqual(
      seenBodies.map((b) => b.model),
      [
        'gpt-image-2.5-flare',
        'gpt-image-2.5-sunburst',
        'gpt-image-1.5',
        'gpt-image-1',
        'gpt-image-1-mini',
        'dall-e-3',
        'dall-e-2',
      ]
    );
    for (const body of seenBodies) {
      assert.equal('response_format' in body, false);
    }
  } finally {
    globalThis.fetch = origFetch;
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevKey;
  }
});

test('system prompts enforce Zero-Thai script guard and containsThaiScript detects Thai characters', async () => {
  const { containsThaiScript } = await import('./aiPrompts.ts');
  const kmAssistant = getAssistantSystemInstruction('km');
  const voiceTool = getToolSystemInstruction('ai-voice-report', undefined, undefined, 'km');
  assert.match(kmAssistant, /NEVER output Thai script/i);
  assert.match(voiceTool, /NEVER output Thai script/i);
  assert.equal(containsThaiScript('សួស្តី'), false);
  assert.equal(containsThaiScript('Hello EDU'), false);
  assert.equal(containsThaiScript('สวัสดี'), true);
});

test('mapGeminiError preserves Anthropic overloaded/billing codes cleanly', async () => {
  const { AnthropicRequestError } = await import('./anthropic.ts');
  const overloaded = mapGeminiError(
    new AnthropicRequestError('Anthropic servers overloaded', 529, 'ANTHROPIC_OVERLOADED')
  );
  assert.equal(overloaded.status, 529);
  assert.equal(overloaded.code, 'ANTHROPIC_OVERLOADED');

  const billing = mapGeminiError(
    new AnthropicRequestError('Credits exhausted', 402, 'ANTHROPIC_BILLING_REQUIRED')
  );
  assert.equal(billing.status, 402);
  assert.equal(billing.code, 'ANTHROPIC_BILLING_REQUIRED');
  assert.equal(billing.engine, 'anthropic');
  assert.match(billing.message, /Claude/i);
});

test('mapGeminiError attributes 429, 503, empty response, and invalid key to explicit engine hints', () => {
  const claudeQuota = mapGeminiError(
    Object.assign(new Error('Rate limit reached'), { status: 429 }),
    'anthropic'
  );
  assert.equal(claudeQuota.status, 429);
  assert.equal(claudeQuota.engine, 'anthropic');
  assert.match(claudeQuota.message, /Claude/i);

  const openAiBusy = mapGeminiError(
    Object.assign(new Error('Service temporarily unavailable'), { status: 503 }),
    'openai'
  );
  assert.equal(openAiBusy.status, 503);
  assert.equal(openAiBusy.engine, 'openai');
  assert.match(openAiBusy.message, /OpenAI/i);

  const geminiInvalid = mapGeminiError(
    Object.assign(new Error('API_KEY_INVALID'), { status: 400 }),
    'gemini'
  );
  assert.equal(geminiInvalid.status, 400);
  assert.equal(geminiInvalid.engine, 'gemini');
  assert.match(geminiInvalid.message, /Gemini/i);

  const claudeEmpty = mapGeminiError(new Error('anthropic returned no text.'), 'anthropic');
  assert.equal(claudeEmpty.status, 502);
  assert.equal(claudeEmpty.code, 'ANTHROPIC_EMPTY');
  assert.equal(claudeEmpty.engine, 'anthropic');
  assert.match(claudeEmpty.message, /Claude/i);
});

