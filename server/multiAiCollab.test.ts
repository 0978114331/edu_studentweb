import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildResilientProviderOrder,
  collaborateMeetingReportSynthesis,
  collaborateTranscriptRepair,
  runResilientTextEngines,
} from './multiAiCollab.ts';
import { cleanBilingualTranscript } from '../src/lib/transcriptClean.ts';

test('buildResilientProviderOrder prioritizes preferred engine and preserves remaining configured engines', () => {
  const order = buildResilientProviderOrder('gemini', {
    gemini: true,
    openai: true,
    anthropic: true,
  });
  assert.deepEqual(order, ['gemini', 'openai', 'anthropic']);

  const withoutGemini = buildResilientProviderOrder('gemini', {
    gemini: false,
    openai: true,
    anthropic: true,
  });
  assert.deepEqual(withoutGemini, ['openai', 'anthropic']);
});

test('runResilientTextEngines automatically fails over across OpenAI -> Gemini -> Claude', async () => {
  const calls: string[] = [];
  const res = await runResilientTextEngines({
    order: ['openai', 'gemini', 'anthropic'],
    systemInstruction: 'sys',
    input: 'hello',
    runners: {
      openai: async () => {
        calls.push('openai');
        throw new Error('OpenAI timeout');
      },
      gemini: async () => {
        calls.push('gemini');
        throw new Error('Gemini 503');
      },
      anthropic: async () => {
        calls.push('anthropic');
        return { text: 'Recovered by Claude', model: 'claude-sonnet-4' };
      },
    },
  });

  assert.deepEqual(calls, ['openai', 'gemini', 'anthropic']);
  assert.equal(res.engine, 'anthropic');
  assert.equal(res.fallbackFrom, 'openai');
  assert.equal(res.text, 'Recovered by Claude');
});

test('collaborateTranscriptRepair merges ASR drafts with Claude verification and falls back cleanly on error', async () => {
  const repaired = await collaborateTranscriptRepair({
    primaryTranscript: 'សួ ស្តី កិច្ច ប្រ ជុំ',
    primaryEngine: 'gemini',
    secondaryTranscript: 'សួស្តី កិច្ចប្រជុំ quarterly budget',
    secondaryEngine: 'openai',
    lang: 'km',
    status: { gemini: true, openai: true, anthropic: true },
    cleanFallback: cleanBilingualTranscript,
    runners: {
      anthropic: async (_sys, input) => {
        assert.ok(input.includes('GEMINI'));
        assert.ok(input.includes('OPENAI'));
        return { text: 'សួស្តី កិច្ចប្រជុំ quarterly budget បានចាប់ផ្តើម។' };
      },
    },
  });

  assert.equal(repaired.text, 'សួស្តី កិច្ចប្រជុំ quarterly budget បានចាប់ផ្តើម។');
  assert.deepEqual(repaired.enginesUsed, ['gemini', 'openai', 'anthropic']);

  // Fallback gracefully if Claude & OpenAI review fail
  const fallback = await collaborateTranscriptRepair({
    primaryTranscript: 'រ បា យ កា រ ណ៍',
    primaryEngine: 'gemini',
    status: { gemini: true, openai: false, anthropic: true },
    cleanFallback: cleanBilingualTranscript,
    runners: {
      anthropic: async () => {
        throw new Error('Anthropic offline');
      },
    },
  });
  assert.equal(fallback.text, 'របាយការណ៍');
  assert.deepEqual(fallback.enginesUsed, ['gemini']);
});

test('collaborateMeetingReportSynthesis drafts on primary engine and refines on distinct engine', async () => {
  const result = await collaborateMeetingReportSynthesis({
    input: 'Meeting notes about curriculum update',
    systemInstruction: 'Write report',
    preferredEngine: 'gemini',
    status: { gemini: true, openai: true, anthropic: true },
    runners: {
      gemini: async () => ({ text: '### Executive Summary\nInitial draft text here.', model: 'gemini-4' }),
      anthropic: async (_sys, reviewPrompt) => {
        assert.ok(reviewPrompt.includes('Initial draft text here.'));
        return {
          text: '### Executive Summary\nVerified and refined bilingual meeting summary.',
          model: 'claude-sonnet-4',
        };
      },
    },
  });

  assert.equal(result.primaryEngine, 'gemini');
  assert.deepEqual(result.enginesUsed, ['gemini', 'anthropic']);
  assert.ok(result.text.includes('Verified and refined bilingual meeting summary.'));
});
