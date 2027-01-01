import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  claimPersistedUserPaymentEvent,
  createEmptyAdminSnapshotState,
  detectAdminIncomingEvents,
  detectUserPaymentTransitions,
  formatAlertAmount,
  resetNotifiedPaymentEventsForTests,
  shouldNotifyPaymentEvent,
} from './paymentSoundAlerts';

describe('paymentSoundAlerts pure detectors', () => {
  beforeEach(() => {
    resetNotifiedPaymentEventsForTests();
  });

  it('does not alert on initial admin snapshot hydration', () => {
    const { nextState, events } = detectAdminIncomingEvents(createEmptyAdminSnapshotState(), {
      payments: [{ id: 'p1', uniquePaymentId: 'EDU1', status: 'pending', userName: 'Sokha', amountUsd: 5, credits: 100 }],
      manualCases: [
        { caseId: 'CASE-1', tranId: 'EDU1', status: 'open', userName: 'Sokha', amountUsd: 5, credits: 100 },
      ],
    });
    assert.equal(nextState.initialized, true);
    assert.equal(events.length, 0);
  });

  it('alerts admin loudly when a user submits a new manual receipt case on an existing payment', () => {
    const initial = detectAdminIncomingEvents(createEmptyAdminSnapshotState(), {
      payments: [{ id: 'p1', uniquePaymentId: 'EDU1', status: 'pending', userName: 'Dara', amountUsd: 10, credits: 200 }],
      manualCases: [],
    }).nextState;

    const second = detectAdminIncomingEvents(initial, {
      payments: [
        { id: 'p1', uniquePaymentId: 'EDU1', status: 'verifying_manual', userName: 'Dara', amountUsd: 10, credits: 200 },
      ],
      manualCases: [
        {
          caseId: 'CASE-99',
          tranId: 'EDU1',
          status: 'open',
          userName: 'Dara',
          amountUsd: 10,
          currency: 'USD',
          credits: 200,
          hasReceiptImage: true,
          createdAt: '2026-12-24T01:00:00.000Z',
        },
      ],
    });

    assert.equal(second.events.length, 1);
    assert.equal(second.events[0].kind, 'manual_case_submitted');
    assert.equal(second.events[0].id, 'CASE-99');
    assert.equal(second.events[0].hasReceiptImage, true);
    assert.equal(second.events[0].createdAt, '2026-12-24T01:00:00.000Z');
  });

  it('detects user payment confirmation and rejection transitions only once from waiting states (including offline return balance)', () => {
    const init = detectUserPaymentTransitions(null, [
      { tranId: 'EDU10', status: 'verifying_manual', amountUsd: 5, credits: 100 },
      { tranId: 'EDU11', status: 'pending', amountUsd: 1, credits: 20 },
      { tranId: 'EDU12', status: 'credited', amountUsd: 2, credits: 40 },
    ]);
    assert.equal(init.events.length, 0);

    // Simulate user coming back online after admin approved EDU10 and rejected EDU11
    const next = detectUserPaymentTransitions(init.nextStatuses, [
      {
        tranId: 'EDU10',
        status: 'credited',
        amountUsd: 5,
        credits: 100,
        verifiedBy: 'admin_dashboard',
        newBalance: 15,
        newCredit: 300,
        updatedAt: '2026-12-24T02:00:00.000Z',
      },
      { tranId: 'EDU11', status: 'failed', amountUsd: 1, credits: 20, rejectedReason: 'Unclear receipt' },
      { tranId: 'EDU12', status: 'credited', amountUsd: 2, credits: 40 },
    ]);

    assert.equal(next.events.length, 2);
    assert.equal(next.events[0].kind, 'confirmed');
    assert.equal(next.events[0].tranId, 'EDU10');
    assert.equal(next.events[0].newBalance, 15);
    assert.equal(next.events[0].newCredit, 300);
    assert.equal(next.events[1].kind, 'rejected');
    assert.equal(next.events[1].rejectedReason, 'Unclear receipt');
  });

  it('deduplicates repeated event keys (in-memory & persisted fallback) and formats USD/KHR amounts cleanly', () => {
    assert.equal(shouldNotifyPaymentEvent('user-confirmed:EDU1'), true);
    assert.equal(shouldNotifyPaymentEvent('user-confirmed:EDU1'), false);
    assert.equal(claimPersistedUserPaymentEvent('u-1', 'user-confirmed:EDU9'), true);
    assert.equal(claimPersistedUserPaymentEvent('u-1', 'user-confirmed:EDU9'), false);
    assert.equal(formatAlertAmount(5, 'USD'), '$5.00');
    assert.equal(formatAlertAmount(4100, 'KHR'), '4,100 KHR');
  });
});
