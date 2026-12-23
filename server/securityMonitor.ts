import { pushSystemAndTelegramAlert } from './systemAlertsStore.ts';

export interface RequestThreatInput {
  method: string;
  path: string;
  rawUrl: string;
  queryString?: string;
  bodyText?: string;
  userAgent?: string;
  ip?: string;
}

export type RequestThreatVerdict =
  | { detected: false }
  | {
      detected: true;
      threatType: string;
      reason: string;
      dedupeKey: string;
    };

const SENSITIVE_PROBE_PATHS = [
  '/\\.env',
  '/\\.git',
  '/\\.svn',
  '/\\.hg',
  '/\\.aws',
  '/\\.ssh',
  '/\\.htaccess',
  '/\\.htpasswd',
  '/wp-admin',
  '/wp-login\\.php',
  '/wp-content',
  '/xmlrpc\\.php',
  '/phpmyadmin',
  '/pma\\b',
  '/adminer',
  '/cgi-bin/',
  '/actuator',
  '/server-status',
  '/config\\.php',
  '/backup\\.(?:zip|sql|tar|gz)',
  '/dump\\.sql',
  '/db\\.sql',
  '/etc/passwd',
  '/proc/self/environ',
  '/vendor/phpunit',
];

const SENSITIVE_PROBE_RE = new RegExp(`(?:${SENSITIVE_PROBE_PATHS.join('|')})`, 'i');
const PATH_TRAVERSAL_RE = /(?:\.\.[/\\]|%2e%2e(?:%2f|%5c|\/|\\))/i;
const SQLI_RE =
  /(?:\bunion\s+(?:all\s+)?select\b|(?:'|%27)\s*(?:or|and)\s+['"]?\d+['"]?\s*=\s*['"]?\d+|\b(?:waitfor\s+delay|pg_sleep|benchmark|sleep)\s*\(|;\s*(?:drop|alter|truncate)\s+table\b)/i;
const XSS_RE =
  /(?:<script[\s>]|javascript\s*:|\bon(?:error|load)\s*=\s*['"]?(?:alert|prompt|confirm|fetch|eval))/i;
const RCE_JNDI_RE =
  /(?:\$\{jndi:(?:ldap|rmi|dns|ldaps):|(?:;|\|\||&&)\s*(?:cat\s+\/etc\/passwd|wget\s+https?:|curl\s+https?:|nc\s+-e|bash\s+-i)\b)/i;

const authFailureBuckets = new Map<string, number[]>();

function isAiContentEndpoint(path: string): boolean {
  return path.startsWith('/api/ai/');
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function inspectRequestForThreat(input: RequestThreatInput): RequestThreatVerdict {
  const pathOnly = (input.path || '/').split('?')[0] || '/';
  const rawUrl = input.rawUrl || pathOnly;
  const decodedUrl = safeDecode(rawUrl);
  const queryPart = input.queryString || '';
  const decodedQuery = safeDecode(queryPart);

  // 1. Sensitive file / scanner / CMS exploit probing
  if (SENSITIVE_PROBE_RE.test(pathOnly) || SENSITIVE_PROBE_RE.test(decodedUrl)) {
    return {
      detected: true,
      threatType: 'Scanner / Sensitive Path Probe',
      reason: `Blocked suspicious probe to ${pathOnly.slice(0, 120)}`,
      dedupeKey: `sec:probe:${input.ip || 'unknown'}:${pathOnly.slice(0, 60)}`,
    };
  }

  // 2. Directory / path traversal
  if (PATH_TRAVERSAL_RE.test(rawUrl) || PATH_TRAVERSAL_RE.test(decodedUrl)) {
    return {
      detected: true,
      threatType: 'Path Traversal Attempt',
      reason: `Blocked path traversal sequence on ${pathOnly.slice(0, 120)}`,
      dedupeKey: `sec:traversal:${input.ip || 'unknown'}:${pathOnly.slice(0, 60)}`,
    };
  }

  // 3. JNDI / Log4Shell / Command Injection across URL or non-AI payloads
  const bodyToScan = !isAiContentEndpoint(pathOnly) ? input.bodyText || '' : '';
  const urlAndQuery = `${decodedUrl} ${decodedQuery}`;

  if (RCE_JNDI_RE.test(urlAndQuery) || (bodyToScan && RCE_JNDI_RE.test(bodyToScan))) {
    return {
      detected: true,
      threatType: 'RCE / JNDI Exploit Payload',
      reason: `Blocked command/JNDI injection pattern on ${pathOnly.slice(0, 120)}`,
      dedupeKey: `sec:rce:${input.ip || 'unknown'}:${pathOnly.slice(0, 60)}`,
    };
  }

  // 4. SQL Injection in URL/query or sensitive non-AI JSON bodies
  if (SQLI_RE.test(decodedQuery) || SQLI_RE.test(decodedUrl) || (bodyToScan && SQLI_RE.test(bodyToScan))) {
    return {
      detected: true,
      threatType: 'SQL Injection Attempt',
      reason: `Blocked SQL injection signature on ${pathOnly.slice(0, 120)}`,
      dedupeKey: `sec:sqli:${input.ip || 'unknown'}:${pathOnly.slice(0, 60)}`,
    };
  }

  // 5. XSS payload in URL/query or sensitive non-AI JSON bodies
  if (XSS_RE.test(decodedQuery) || XSS_RE.test(decodedUrl) || (bodyToScan && XSS_RE.test(bodyToScan))) {
    return {
      detected: true,
      threatType: 'XSS Exploit Attempt',
      reason: `Blocked script/XSS payload on ${pathOnly.slice(0, 120)}`,
      dedupeKey: `sec:xss:${input.ip || 'unknown'}:${pathOnly.slice(0, 60)}`,
    };
  }

  return { detected: false };
}

export async function reportSecurityAlert(input: {
  title: string;
  message: string;
  source?: string;
  dedupeKey?: string;
  dedupeWindowMs?: number;
  userEmail?: string;
}): Promise<void> {
  await pushSystemAndTelegramAlert({
    category: 'security_alert',
    severity: 'critical',
    title: input.title,
    message: input.message,
    userEmail: input.userEmail,
    source: input.source || 'Security WAF Monitor',
    dedupeKey: input.dedupeKey,
    dedupeWindowMs: input.dedupeWindowMs ?? 30_000,
  }).catch(() => undefined);
}

export function trackAuthOrAbuseStatus(input: {
  ip: string;
  path: string;
  status: number;
  detail?: string;
  immediate?: boolean;
}): boolean {
  const now = Date.now();
  const windowMs = 60_000;
  const key = input.ip || 'unknown';
  const prev = (authFailureBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  prev.push(now);
  authFailureBuckets.set(key, prev);

  if (authFailureBuckets.size > 500) {
    const oldest = authFailureBuckets.keys().next().value;
    if (oldest) authFailureBuckets.delete(oldest);
  }

  const hitBurst = prev.length >= 5;
  if (input.immediate || hitBurst) {
    const title = input.immediate
      ? `សង្ស័យការលួចចូល / Invalid Secret (${input.path})`
      : `ការសាកល្បងវាយប្រហារផ្ទួនៗ (${prev.length}x HTTP ${input.status})`;
    const msg = `${input.detail || `HTTP ${input.status} burst`} · IP: ${key} · Path: ${input.path}`;
    void reportSecurityAlert({
      title,
      message: msg,
      source: 'Security Auth Guard',
      dedupeKey: `sec:auth:${key}:${input.immediate ? input.path : 'burst'}`,
      dedupeWindowMs: 45_000,
    });
    return true;
  }

  return false;
}

export function resetSecurityMonitorForTests(): void {
  authFailureBuckets.clear();
}
