import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Play, Eye, Code2, Loader2, RefreshCw } from 'lucide-react';
import {
  highlightLine,
  isBrowserRunnableLanguage,
  type SyntaxTokenType,
} from '@/lib/syntaxHighlight';
import { runAiTool } from '@/lib/aiClient';
import { useLang } from '@/context/LanguageContext';

const TOKEN_CLASSES: Record<SyntaxTokenType, string> = {
  keyword: 'text-violet-400 font-medium',
  string: 'text-emerald-400',
  comment: 'text-slate-500 italic',
  number: 'text-amber-300',
  tag: 'text-sky-400',
  attr: 'text-cyan-300',
  function: 'text-blue-300',
  operator: 'text-rose-300',
  plain: 'text-slate-100',
};

function buildJsSandboxDoc(code: string, runId: string): string {
  const escaped = JSON.stringify(code);
  return `<!doctype html>
<html>
<body>
<script>
(function() {
  var logs = [];
  function send(type, payload) {
    parent.postMessage({ source: 'edu-code-runner', runId: ${JSON.stringify(runId)}, type: type, payload: payload }, '*');
  }
  function fmt(v) {
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v, null, 2); } catch (e) { return String(v); }
  }
  console.log = function() {
    var line = Array.prototype.slice.call(arguments).map(fmt).join(' ');
    logs.push(line);
  };
  console.warn = console.log;
  console.info = console.log;
  console.error = function() {
    var line = 'Error: ' + Array.prototype.slice.call(arguments).map(fmt).join(' ');
    logs.push(line);
  };
  try {
    var code = ${escaped};
    var result = (new Function(code))();
    if (result !== undefined && logs.length === 0) {
      logs.push(fmt(result));
    }
    send('result', logs.join('\\n') || '(Executed with no console output)');
  } catch (err) {
    send('error', err && err.message ? err.message : String(err));
  }
})();
</script>
</body>
</html>`;
}

function buildHtmlPreviewDoc(code: string, language: string): string {
  const trimmed = code.trim();
  const isSvg = language.toLowerCase() === 'svg' || trimmed.toLowerCase().startsWith('<svg');
  if (isSvg) {
    return `<!doctype html>
<html>
<head><style>body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #ffffff; padding: 16px; box-sizing: border-box; }</style></head>
<body>${code}</body>
</html>`;
  }
  if (/<!doctype|<html/i.test(trimmed)) {
    return code;
  }
  return `<!doctype html>
<html>
<head><style>body { font-family: system-ui, sans-serif; margin: 16px; background: #ffffff; color: #0f172a; }</style></head>
<body>${code}</body>
</html>`;
}

function buildCssPreviewDoc(cssCode: string): string {
  return `<!doctype html>
<html>
<head>
<style>
body { font-family: system-ui, sans-serif; padding: 20px; margin: 0; background: #f8fafc; color: #0f172a; }
${cssCode}
</style>
</head>
<body>
  <div class="card box container wrapper">
    <h1>Heading Preview</h1>
    <p>Sample paragraph showing your CSS styles applied cleanly.</p>
    <button class="btn button primary">Sample Button</button>
  </div>
</body>
</html>`;
}

export default function CodeBlock({
  language,
  code,
}: {
  language: string;
  code: string;
}) {
  const { lang, t } = useLang();
  const isKm = lang === 'km';
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'code' | 'preview'>('code');
  const [running, setRunning] = useState(false);
  const [runOutput, setRunOutput] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [sandboxSrcDoc, setSandboxSrcDoc] = useState<string | null>(null);
  const runIdRef = useRef<string>('');

  const mode = isBrowserRunnableLanguage(language);
  const isWebPreview = mode === 'html' || mode === 'css' || mode === 'js';
  const lines = code.split('\n');

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      const data = event.data as {
        source?: string;
        runId?: string;
        type?: string;
        payload?: string;
      } | null;
      if (!data || data.source !== 'edu-code-runner' || data.runId !== runIdRef.current) {
        return;
      }
      setRunning(false);
      if (data.type === 'error') {
        setRunError(data.payload || 'Execution error');
      } else {
        setRunOutput(data.payload || '');
      }
    }
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  }

  async function executeCode() {
    setActiveTab('preview');
    setRunOutput(null);
    setRunError(null);
    setSandboxSrcDoc(null);

    if (mode === 'html') {
      setSandboxSrcDoc(buildHtmlPreviewDoc(code, language));
      return;
    }

    if (mode === 'css') {
      setSandboxSrcDoc(buildCssPreviewDoc(code));
      return;
    }

    if (mode === 'js') {
      const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      runIdRef.current = runId;
      setRunning(true);
      setSandboxSrcDoc(buildJsSandboxDoc(code, runId));
      return;
    }

    setRunning(true);
    try {
      const output = await runAiTool({
        slug: 'code-runner',
        input: `Language: ${language || 'text'}\n\nCode:\n\`\`\`${language}\n${code}\n\`\`\``,
        lang,
      });
      setRunOutput(output);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : 'Unable to run code.');
    } finally {
      setRunning(false);
    }
  }

  function handleSelectPreview() {
    if (activeTab === 'preview') return;
    executeCode();
  }

  return (
    <div className="my-3 w-full max-w-full min-w-0 rounded-xl overflow-hidden border border-slate-800 bg-slate-950 text-slate-100 shadow-soft">
      {/* Code Header with In-Place Segmented Preview | Code Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 bg-slate-900/90 border-b border-slate-800 min-w-0">
        <div className="flex items-center gap-2 min-w-0 max-w-full">
          <span className="text-xs font-mono font-medium text-slate-400 uppercase tracking-wide whitespace-nowrap shrink-0">
            {language || 'code'}
          </span>

          <div
            role="tablist"
            aria-label={isKm ? 'របៀបមើលកូដ' : 'Code view mode'}
            className="inline-flex items-center rounded-lg bg-slate-950/90 p-0.5 border border-slate-800 max-w-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'preview'}
              onClick={handleSelectPreview}
              className={`inline-flex items-center gap-1 rounded-md px-2 sm:px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'preview'
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {running ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : isWebPreview ? (
                <Eye className="w-3 h-3" />
              ) : (
                <Play className="w-3 h-3" />
              )}
              <span>{isWebPreview ? t('code.preview') : isKm ? 'ដំណើរការ' : 'Run'}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'code'}
              onClick={() => setActiveTab('code')}
              className={`inline-flex items-center gap-1 rounded-md px-2 sm:px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'code'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Code2 className="w-3 h-3" />
              <span>{t('code.code')}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeTab === 'preview' && (
            <button
              type="button"
              onClick={executeCode}
              disabled={running}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors"
              aria-label={isKm ? 'ដំណើរការឡើងវិញ' : 'Re-run'}
              title={isKm ? 'ដំណើរការឡើងវិញ' : 'Re-run'}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${running ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            aria-label={isKm ? 'ចម្លងកូដ' : 'Copy code'}
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400">{isKm ? 'បានចម្លង' : 'Copied'}</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>{isKm ? 'ចម្លង' : 'Copy'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* In-Place Body Swap: Code vs Preview */}
      {activeTab === 'code' ? (
        <div className="w-full max-w-full overflow-x-auto p-3 sm:p-4 font-mono text-[12px] sm:text-[13px] leading-6">
          <table className="w-max min-w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => {
                const tokens = highlightLine(line, language);
                return (
                  <tr key={idx} className="hover:bg-white/[0.03]">
                    <td className="select-none pr-3 sm:pr-4 text-right text-xs text-slate-600 tabular-nums whitespace-nowrap min-w-[2.25rem] align-top">
                      {idx + 1}
                    </td>
                    <td className="whitespace-pre align-top">
                      {tokens.map((tok, tIdx) => (
                        <span key={tIdx} className={TOKEN_CLASSES[tok.type]}>
                          {tok.value}
                        </span>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-slate-900/70">
          {(mode === 'html' || mode === 'css') && sandboxSrcDoc !== null && (
            <div className="bg-white">
              <iframe
                title="Live Preview"
                sandbox="allow-scripts"
                srcDoc={sandboxSrcDoc}
                className="w-full h-72 border-0"
              />
            </div>
          )}

          {mode === 'js' && sandboxSrcDoc !== null && (
            <iframe
              title="JavaScript Sandbox Runner"
              sandbox="allow-scripts"
              srcDoc={sandboxSrcDoc}
              className="hidden"
            />
          )}

          {running && (
            <div className="px-4 py-6 text-xs text-slate-300 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-brand-400" />
              <span>{isKm ? 'កំពុងដំណើរការ...' : 'Running preview...'}</span>
            </div>
          )}

          {runError && (
            <div className="px-4 py-4 text-xs font-mono text-rose-300 bg-rose-950/30">
              {runError}
            </div>
          )}

          {runOutput !== null && !running && (
            <pre className="px-4 py-4 text-xs font-mono text-emerald-300 whitespace-pre-wrap overflow-x-auto leading-relaxed min-h-[5rem]">
              {runOutput}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
