import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const TEST_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TEST_PNG_DATA_URI = `data:image/png;base64,${TEST_PNG_BASE64}`;

interface MockDb {
  payments: Map<string, Record<string, unknown>>;
  manualCases: Map<string, Record<string, unknown>>;
  alerts: Array<Record<string, unknown>>;
  simulateMissingPaymentColumns: boolean;
  hideManualCasesTable: boolean;
  fetchCalls: Array<{ method: string; url: string; body?: unknown }>;
}

const origCwd = process.cwd();
const origFetch = globalThis.fetch;
const origSupaUrl = process.env.SUPABASE_URL;
const origSupaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const origViteSupaUrl = process.env.VITE_SUPABASE_URL;

let tmpDir = '';
let db: MockDb;
let walletStore: typeof import('./walletStore.ts');

function resetMockDb(): MockDb {
  return {
    payments: new Map(),
    manualCases: new Map(),
    alerts: [],
    simulateMissingPaymentColumns: false,
    hideManualCasesTable: false,
    fetchCalls: [],
  };
}

function wipeLocalLedger() {
  const ledgerPath = path.join(tmpDir, '.data', 'wallet-ledger.json');
  if (fs.existsSync(ledgerPath)) {
    fs.rmSync(ledgerPath, { force: true });
  }
}

function installMockFetch() {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    const parsed = new URL(rawUrl);
    const bodyText = typeof init?.body === 'string' ? init.body : undefined;
    const parsedBody = bodyText ? JSON.parse(bodyText) : undefined;
    db.fetchCalls.push({ method, url: parsed.pathname + parsed.search, body: parsedBody });

    const jsonResp = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    if (parsed.pathname === '/rest/v1/payments') {
      if (method === 'POST') {
        const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
        for (const row of rows as Array<Record<string, unknown>>) {
          if (db.simulateMissingPaymentColumns && ('manual_case_id' in row || 'reference_code' in row)) {
            return new Response(
              JSON.stringify({
                code: 'PGRST204',
                message: "Could not find the 'manual_case_id' column of 'payments' in the schema cache",
              }),
              { status: 400, headers: { 'Content-Type': 'application/json' } }
            );
          }
          const key = String(row.unique_payment_id || row.tran_id || '');
          const prev = db.payments.get(key) ?? {};
          db.payments.set(key, { ...prev, ...row });
        }
        return new Response(null, { status: 201 });
      }
      if (method === 'GET') {
        let rows = Array.from(db.payments.values());
        const eqFilter = (param: string, field: string) => {
          const val = parsed.searchParams.get(param);
          if (val?.startsWith('eq.')) {
            const expected = decodeURIComponent(val.slice(3));
            rows = rows.filter((r) => String(r[field] ?? '') === expected);
          }
        };
        eqFilter('user_id', 'user_id');
        eqFilter('tran_id', 'tran_id');
        eqFilter('unique_payment_id', 'unique_payment_id');
        eqFilter('qr_md5', 'qr_md5');
        if (parsed.searchParams.get('manual_case_id')) {
          if (db.simulateMissingPaymentColumns) {
            return jsonResp({ code: '42703', message: 'column payments.manual_case_id does not exist' }, 400);
          }
          eqFilter('manual_case_id', 'manual_case_id');
        }
        if (parsed.searchParams.get('status')) {
          eqFilter('status', 'status');
        }
        rows.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
        const limitParam = Number(parsed.searchParams.get('limit') || '100');
        return jsonResp(rows.slice(0, Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 100));
      }
    }

    if (parsed.pathname === '/rest/v1/manual_verification_cases') {
      if (db.hideManualCasesTable) {
        return jsonResp({ code: 'PGRST205', message: 'Table not found' }, 404);
      }
      if (method === 'POST') {
        const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
        for (const row of rows as Array<Record<string, unknown>>) {
          const key = String(row.case_id || '');
          const prev = db.manualCases.get(key) ?? {};
          db.manualCases.set(key, { ...prev, ...row });
        }
        return new Response(null, { status: 201 });
      }
      if (method === 'GET') {
        let rows = Array.from(db.manualCases.values());
        const caseIdVal = parsed.searchParams.get('case_id');
        if (caseIdVal?.startsWith('eq.')) {
          const expected = decodeURIComponent(caseIdVal.slice(3));
          rows = rows.filter((r) => String(r.case_id ?? '') === expected);
        }
        return jsonResp(rows);
      }
    }

    if (parsed.pathname === '/rest/v1/admin_alerts') {
      if (method === 'POST') {
        const rows = Array.isArray(parsedBody) ? parsedBody : [parsedBody];
        for (const row of rows as Array<Record<string, unknown>>) {
          db.alerts.push(row);
        }
        return new Response(null, { status: 201 });
      }
      if (method === 'GET') {
        return jsonResp(db.alerts);
      }
    }

    if (parsed.pathname === '/rest/v1/profiles') {
      return jsonResp([]);
    }
    if (parsed.pathname === '/rest/v1/transactions') {
      return jsonResp([]);
    }
    if (parsed.pathname.startsWith('/rest/v1/rpc/')) {
      return jsonResp({ code: 'PGRST202', message: 'RPC not mocked' }, 404);
    }

    return jsonResp([]);
  }) as typeof fetch;
}

describe('manual verification cross-instance Supabase sync', () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-case-sync-'));
    process.chdir(tmpDir);
    process.env.SUPABASE_URL = 'https://mock-supabase.local';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock-service-role-key';
    delete process.env.VITE_SUPABASE_URL;
    db = resetMockDb();
    installMockFetch();
    walletStore = await import('./walletStore.ts');
  });

  after(() => {
    globalThis.fetch = origFetch;
    process.chdir(origCwd);
    if (origSupaUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = origSupaUrl;
    if (origSupaKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = origSupaKey;
    if (origViteSupaUrl === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = origViteSupaUrl;
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('mirrors manual submission to payments, manual_verification_cases, and admin_alerts, then approves from a cold ledger', async () => {
    db = resetMockDb();
    wipeLocalLedger();

    const userId = '11111111-1111-4111-8111-111111111111';
    const created = await walletStore.createPendingPayment({
      userId,
      amountUsd: 5,
      currency: 'USD',
      method: 'KHQR',
      accountName: 'PHY SOPHEAK',
      email: 'sopheakphy939@gmail.com',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const submitRes = await walletStore.submitManualVerificationForOwner({
      userId,
      tranId: created.payment.tranId,
      referenceCode: 'ABA-REF-1001',
      receiptImageData: TEST_PNG_DATA_URI,
      receiptFileName: 'receipt.png',
      receiptMimeType: 'image/png',
      notes: 'Paid via ABA',
      providerChecker: async () => ({ status: 'pending' }),
    });
    assert.equal(submitRes.ok, true);
    assert.equal(submitRes.code, 'VERIFYING_MANUAL');

    const storedPay = db.payments.get(created.payment.tranId);
    assert.ok(storedPay, 'payment row should be mirrored to Supabase');
    assert.equal(storedPay.status, 'verifying_manual');
    const caseId = String(storedPay.manual_case_id || '');
    assert.ok(caseId, 'manual_case_id should be mirrored');

    const storedCase = db.manualCases.get(caseId);
    assert.ok(storedCase, 'manual_verification_cases row should be mirrored');
    assert.equal(storedCase.status, 'open');
    assert.equal(storedCase.receipt_url, TEST_PNG_DATA_URI);
    assert.ok(
      db.alerts.some((a) => a.type === 'manual_verification' && a.payment_id === created.payment.tranId),
      'manual_verification alert should be mirrored to admin_alerts'
    );

    // Simulate a completely different cold Vercel serverless instance
    wipeLocalLedger();

    const receiptImg = await walletStore.getManualCaseReceiptImageAsync(caseId);
    assert.ok(receiptImg, 'receipt image should hydrate from Supabase');
    assert.equal(receiptImg.mime, 'image/png');

    // Wipe again before approve so approve MUST hydrate from Supabase
    wipeLocalLedger();

    const approveRes = await walletStore.approveManualVerificationCase({
      caseId,
      actor: 'admin@edukh.test',
      channel: 'admin_dashboard',
    });
    assert.equal(approveRes.ok, true);
    if (!approveRes.ok) return;
    assert.equal(approveRes.tranId, created.payment.tranId);
    assert.equal(approveRes.alreadyProcessed, false);
    assert.ok(approveRes.creditsAdded > 0);
    assert.equal(db.manualCases.get(caseId)?.status, 'approved');
    assert.equal(db.payments.get(created.payment.tranId)?.status, 'paid');

    // Cold user instance checks wallet summary -> must see credited in recentPaymentUpdates
    wipeLocalLedger();
    const summary = await walletStore.getWalletSummaryAsync({
      userId,
      accountName: 'PHY SOPHEAK',
      email: 'sopheakphy939@gmail.com',
    });
    const update = summary.recentPaymentUpdates.find((u) => u.tranId === created.payment.tranId);
    assert.ok(update, 'credited payment update should hydrate into recentPaymentUpdates');
    assert.equal(update.status, 'credited');
    assert.equal(update.manualCaseId, caseId);
  });

  it('falls back to core payment columns on PGRST204 and approves via payments.webhook_payload.manualMeta when manual_verification_cases is missing', async () => {
    db = resetMockDb();
    db.simulateMissingPaymentColumns = true;
    db.hideManualCasesTable = true;
    wipeLocalLedger();

    const userId = '22222222-2222-4222-8222-222222222222';
    const created = await walletStore.createPendingPayment({
      userId,
      amountUsd: 10,
      currency: 'USD',
      method: 'KHQR',
      accountName: 'Test Student',
      email: 'student2@edukh.test',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const submitRes = await walletStore.submitManualVerificationForOwner({
      userId,
      tranId: created.payment.tranId,
      referenceCode: 'BAKONG-REF-2002',
      notes: 'Sent transfer',
      providerChecker: async () => ({ status: 'pending' }),
    });
    assert.equal(submitRes.ok, true);

    const storedPay = db.payments.get(created.payment.tranId);
    assert.ok(storedPay, 'fallback core payment mirror should succeed on PGRST204');
    assert.equal(storedPay.status, 'verifying_manual');
    const webhookPayload = storedPay.webhook_payload as Record<string, unknown>;
    const manualMeta = webhookPayload?.manualMeta as Record<string, unknown>;
    const caseId = String(manualMeta?.manualCaseId || '');
    assert.ok(caseId, 'manualMeta.manualCaseId should be persisted in webhook_payload');

    wipeLocalLedger();

    const approveRes = await walletStore.approveManualVerificationCase({
      caseId,
      actor: 'admin@edukh.test',
      channel: 'admin_dashboard',
    });
    assert.equal(approveRes.ok, true);
    if (!approveRes.ok) return;
    assert.equal(approveRes.tranId, created.payment.tranId);
    assert.equal(db.payments.get(created.payment.tranId)?.status, 'paid');
  });

  it('hydrates and rejects a manual case from a cold ledger and surfaces failed status to the user', async () => {
    db = resetMockDb();
    wipeLocalLedger();

    const userId = '33333333-3333-4333-8333-333333333333';
    const created = await walletStore.createPendingPayment({
      userId,
      amountUsd: 5,
      currency: 'USD',
      method: 'KHQR',
      accountName: 'Reject Test',
      email: 'reject@edukh.test',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;

    const submitRes = await walletStore.submitManualVerificationForOwner({
      userId,
      tranId: created.payment.tranId,
      referenceCode: 'REF-REJECT-3003',
      notes: 'Blurry screenshot',
      providerChecker: async () => ({ status: 'pending' }),
    });
    assert.equal(submitRes.ok, true);
    const caseId = String(db.payments.get(created.payment.tranId)?.manual_case_id || '');
    assert.ok(caseId);

    wipeLocalLedger();
    const rejectRes = await walletStore.rejectManualVerificationCase({
      caseId,
      actor: 'admin@edukh.test',
      channel: 'admin_dashboard',
      reason: 'Receipt amount does not match',
    });
    assert.equal(rejectRes.ok, true);
    assert.equal(db.manualCases.get(caseId)?.status, 'rejected');
    assert.equal(db.payments.get(created.payment.tranId)?.status, 'failed');

    wipeLocalLedger();
    const summary = await walletStore.getWalletSummaryAsync({
      userId,
      accountName: 'Reject Test',
      email: 'reject@edukh.test',
    });
    const update = summary.recentPaymentUpdates.find((u) => u.tranId === created.payment.tranId);
    assert.ok(update, 'failed update should hydrate into recentPaymentUpdates');
    assert.equal(update.status, 'failed');
    assert.equal(update.rejectedReason, 'Receipt amount does not match');
  });
});
