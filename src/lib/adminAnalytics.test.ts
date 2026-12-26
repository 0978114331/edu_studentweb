import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAdminAnalytics } from './adminAnalytics';
import type { AITool, Profile, UsageLog } from './supabase';
import type { CommunityPost, CourseItem } from './lmsEngine';

const sampleTools: AITool[] = [
  {
    id: 't1',
    name: 'AI Math Solver',
    slug: 'ai-math-solver',
    description: null,
    icon: 'Calculator',
    category: 'Study',
    is_pro: false,
    usage_limit_free: 10,
    price: 0,
    rating: 4.8,
    reviews_count: 10,
    created_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 't2',
    name: 'AI Chat Assistant',
    slug: 'ai-chat',
    description: null,
    icon: 'MessageSquare',
    category: 'Assistant',
    is_pro: false,
    usage_limit_free: 20,
    price: 0,
    rating: 4.9,
    reviews_count: 20,
    created_at: '2026-01-01T00:00:00Z',
  },
];

const sampleProfiles: Profile[] = [
  { id: 'u1', full_name: 'Student A', avatar_url: null, plan: 'free', role: 'user', created_at: '2026-01-01T00:00:00Z' },
  { id: 'u2', full_name: 'Student B', avatar_url: null, plan: 'pro', role: 'user', created_at: '2026-01-01T00:00:00Z' },
  { id: 'u3', full_name: 'Admin', avatar_url: null, plan: 'pro', role: 'admin', created_at: '2026-01-01T00:00:00Z' },
];

const sampleCourses: CourseItem[] = [
  {
    id: 'c1',
    slug: 'math-12',
    subject: 'math',
    level: 'Advanced',
    titleEn: 'Calculus',
    titleKm: 'គណិត',
    descriptionEn: '',
    descriptionKm: '',
    teacherId: 'u3',
    teacherName: 'Teacher',
    isPremium: false,
    featured: true,
    rating: 4.9,
    enrolledCount: 120,
    lessons: [],
    quiz: [],
  },
  {
    id: 'c2',
    slug: 'eng-1',
    subject: 'english',
    level: 'Beginner',
    titleEn: 'English',
    titleKm: 'អង់គ្លេស',
    descriptionEn: '',
    descriptionKm: '',
    teacherId: 'u3',
    teacherName: 'Teacher',
    isPremium: false,
    featured: false,
    rating: 4.7,
    enrolledCount: 45,
    lessons: [],
    quiz: [],
  },
];

const samplePosts: CommunityPost[] = [
  {
    id: 'p1',
    authorId: 'u1',
    authorName: 'Student A',
    authorRole: 'user',
    type: 'question',
    subject: 'math',
    title: 'Help',
    content: 'How to integrate?',
    likes: ['u2', 'u3'],
    savedBy: [],
    comments: [{ id: 'cm1', authorId: 'u2', authorName: 'Student B', authorRole: 'user', content: 'Try substitution', createdAt: '2026-12-13T00:00:00Z' }],
    reportsCount: 0,
    status: 'active',
    createdAt: '2026-12-13T00:00:00Z',
  },
];

test('computeAdminAnalytics aggregates most reached tool, category, daily series, and pro share', () => {
  const ref = new Date('2026-12-13T12:00:00');
  const usageLogs: UsageLog[] = [
    { id: '1', user_id: 'u1', tool_id: 't1', created_at: '2026-12-13T08:00:00' },
    { id: '2', user_id: 'u1', tool_id: 't1', created_at: '2026-12-13T09:00:00' },
    { id: '3', user_id: 'u2', tool_id: 't1', created_at: '2026-12-12T08:00:00' },
    { id: '4', user_id: 'u2', tool_id: 't2', created_at: '2026-12-10T08:00:00' },
    { id: '5', user_id: 'u2', tool_id: 't1', created_at: '2026-11-01T08:00:00' },
  ];

  const summary = computeAdminAnalytics({
    usageLogs,
    tools: sampleTools,
    profiles: sampleProfiles,
    courses: sampleCourses,
    posts: samplePosts,
    referenceDate: ref,
    days: 7,
  });

  assert.equal(summary.totalUsage, 5);
  assert.equal(summary.usageToday, 2);
  assert.equal(summary.usageLast7Days, 4);
  assert.equal(summary.dailySeries.length, 7);
  assert.equal(summary.mostReachedTool?.toolId, 't1');
  assert.equal(summary.mostReachedTool?.count, 4);
  assert.equal(summary.mostReachedTool?.sharePercent, 80);
  assert.equal(summary.mostReachedCategory?.category, 'Study');
  assert.equal(summary.topCourses[0].id, 'c1');
  assert.equal(summary.proUsersCount, 2);
  assert.equal(summary.freeUsersCount, 1);
  assert.equal(summary.proRatePercent, 67);
  assert.equal(summary.totalCommunityEngagement, 3);
});

test('buildAiNetworkTopology connects Users -> EDU AI Core -> Top Tools & Photo Studio', async () => {
  const { buildAiNetworkTopology } = await import('./adminAnalytics');
  const summary = computeAdminAnalytics({
    usageLogs: [
      { id: '1', user_id: 'u1', tool_id: 't1', created_at: '2026-12-13T08:00:00' },
      { id: '2', user_id: 'u2', tool_id: 't2', created_at: '2026-12-13T09:00:00' },
    ],
    tools: sampleTools,
    profiles: sampleProfiles,
    courses: sampleCourses,
    posts: samplePosts,
    referenceDate: new Date('2026-12-13T12:00:00'),
  });

  const net = buildAiNetworkTopology(summary, sampleTools);
  assert.equal(net.nodes.filter((n) => n.group === 'users').length, 2);
  assert.equal(net.nodes.filter((n) => n.group === 'core').length, 1);
  assert.equal(net.nodes.filter((n) => n.group === 'tools').length, 4);
  assert.equal(net.edges.length, 6);
  assert.ok(net.nodes.some((n) => n.id === 'tool-photo-studio'));

  const wideNet = buildAiNetworkTopology(summary, sampleTools, { maxTools: 6 });
  assert.equal(wideNet.nodes.filter((n) => n.group === 'tools').length, 6);
  assert.equal(wideNet.edges.length, 8);
});

test('computeMeteredUsageBreakdown separates metered AI runs from standard chat runs', async () => {
  const { computeMeteredUsageBreakdown } = await import('./adminAnalytics');
  const extendedTools: AITool[] = [
    ...sampleTools,
    { ...sampleTools[0], id: 't-ps', slug: 'photo-studio', name: '4x6 AI Photo Studio' },
    { ...sampleTools[0], id: 't-img', slug: 'ai-image-generator', name: 'AI Image Generator' },
    { ...sampleTools[0], id: 't-voice', slug: 'ai-voice-report', name: 'AI Voice Report' },
  ];
  const logs: UsageLog[] = [
    { id: '1', user_id: 'u1', tool_id: 't-ps', created_at: '2026-12-14T08:00:00' },
    { id: '2', user_id: 'u1', tool_id: 't-ps', created_at: '2026-12-14T09:00:00' },
    { id: '3', user_id: 'u1', tool_id: 't-img', created_at: '2026-12-14T10:00:00' },
    { id: '4', user_id: 'u2', tool_id: 't-voice', created_at: '2026-12-14T11:00:00' },
    { id: '5', user_id: 'u2', tool_id: 't1', created_at: '2026-12-14T12:00:00' },
  ];

  const breakdown = computeMeteredUsageBreakdown(logs, extendedTools);
  assert.equal(breakdown.photoStudioRuns, 2);
  assert.equal(breakdown.imageGenRuns, 1);
  assert.equal(breakdown.voiceReportRuns, 1);
  assert.equal(breakdown.totalMeteredRuns, 4);
  assert.equal(breakdown.standardChatRuns, 1);
  assert.equal(breakdown.meteredSharePercent, 80);
});

test('rolloverMonthlyArchives archives closed prior months and leaves current month fresh', async () => {
  const { filterLogsByMonth, getMonthKey, rolloverMonthlyArchives } = await import('./adminAnalytics');
  const logs: UsageLog[] = [
    { id: '1', user_id: 'u1', tool_id: 't1', created_at: '2026-11-15T08:00:00' },
    { id: '2', user_id: 'u2', tool_id: 't2', created_at: '2026-11-20T09:00:00' },
    { id: '3', user_id: 'u1', tool_id: 't1', created_at: '2026-12-03T10:00:00' },
  ];
  const purchases = [
    { user_id: 'u2', amount: 9, status: 'completed', created_at: '2026-11-20T09:00:00' },
    { user_id: 'u1', amount: 79, status: 'completed', created_at: '2026-12-05T10:00:00' },
  ];

  const res = rolloverMonthlyArchives({
    usageLogs: logs,
    purchases,
    tools: sampleTools,
    existingArchives: [],
    currentMonthKey: '2026-12',
    now: new Date('2026-12-14T12:00:00'),
  });

  assert.equal(res.changed, true);
  assert.equal(res.archives.length, 1);
  assert.equal(res.archives[0].monthKey, '2026-11');
  assert.equal(res.archives[0].totalUsage, 2);
  assert.equal(res.archives[0].revenue, 9);
  assert.equal(res.archives[0].activeUsersCount, 2);

  assert.equal(getMonthKey(new Date('2026-12-14T12:00:00')), '2026-12');
  assert.equal(filterLogsByMonth(logs, '2026-12').length, 1);
});

test('computeSalesAndYearOverview aggregates monthly, yearly, and MoM sales metrics accurately', async () => {
  const { computeSalesAndYearOverview } = await import('./adminAnalytics');
  const ref = new Date('2026-12-15T10:00:00');
  const purchases = [
    { user_id: 'u1', amount: 9, status: 'completed', created_at: '2026-11-10T08:00:00' },
    { user_id: 'u2', amount: 18, status: 'completed', created_at: '2026-12-02T08:00:00' },
    { user_id: 'u4', amount: 12, status: 'completed', created_at: '2026-12-15T09:30:00' },
    { user_id: 'u3', amount: 50, status: 'pending', created_at: '2026-12-05T08:00:00' },
    { user_id: 'u1', amount: 79, status: 'completed', created_at: '2025-12-20T08:00:00' },
  ];
  const usageLogs: UsageLog[] = [
    { id: 'l1', user_id: 'u1', tool_id: 't1', created_at: '2026-12-15T08:00:00' },
    { id: 'l2', user_id: 'u2', tool_id: 't2', created_at: '2026-12-14T08:00:00' },
  ];

  const overview = computeSalesAndYearOverview({
    purchases,
    usageLogs,
    referenceDate: ref,
    year: 2026,
    activeMonthKey: '2026-12',
  });

  assert.equal(overview.todayKey, '2026-12-15');
  assert.equal(overview.todayRevenue, 12);
  assert.equal(overview.todayPurchasesCount, 1);
  assert.equal(overview.monthRevenue, 30);
  assert.equal(overview.monthPurchasesCount, 2);
  assert.equal(overview.prevMonthRevenue, 9);
  assert.equal(Math.round(overview.monthGrowthPercent ?? 0), 233);
  assert.equal(overview.yearRevenue, 39);
  assert.equal(overview.yearPurchasesCount, 3);
  assert.equal(overview.allTimeRevenue, 118);
  assert.equal(overview.monthlySeries.length, 12);
  assert.equal(overview.monthlySeries[11].revenue, 30);
  assert.equal(overview.monthlySeries[11].usageCount, 2);
  assert.equal(overview.monthlySeries[11].activeUsersCount, 2);
  assert.equal(overview.peakMonth?.monthKey, '2026-12');
});

test('computeDailyAiToolInsights identifies daily top AI tool and monthly tool rankings', async () => {
  const { computeDailyAiToolInsights } = await import('./adminAnalytics');
  const ref = new Date('2026-12-15T12:00:00');
  const usageLogs: UsageLog[] = [
    { id: '1', user_id: 'u1', tool_id: 't2', created_at: '2026-12-15T08:00:00' },
    { id: '2', user_id: 'u2', tool_id: 't2', created_at: '2026-12-15T09:00:00' },
    { id: '3', user_id: 'u1', tool_id: 't1', created_at: '2026-12-15T10:00:00' },
    { id: '4', user_id: 'u3', tool_id: 't1', created_at: '2026-12-14T11:00:00' },
    { id: '5', user_id: 'u3', tool_id: 't1', created_at: '2026-12-14T12:00:00' },
  ];

  const insights = computeDailyAiToolInsights({
    usageLogs,
    tools: sampleTools,
    referenceDate: ref,
    days: 7,
  });

  assert.equal(insights.activeUsersToday, 2);
  assert.equal(insights.activeUsersLast7Days, 3);
  assert.equal(insights.topToolToday?.toolId, 't2');
  assert.equal(insights.topToolToday?.count, 2);
  assert.equal(insights.dailyLatestFirst[0].dateKey, '2026-12-15');
  assert.equal(insights.dailyLatestFirst[0].topToolId, 't2');
  assert.equal(insights.dailyLatestFirst[1].dateKey, '2026-12-14');
  assert.equal(insights.dailyLatestFirst[1].topToolId, 't1');
  assert.equal(insights.monthlyToolRanking[0].toolId, 't1');
  assert.equal(insights.monthlyToolRanking[0].count, 3);
});

test('computeSalesAndYearOverview tracks todayRevenue and mergePurchasesAndPayments deduplicates and normalizes', async () => {
  const {
    computeSalesAndYearOverview,
    mergePurchasesAndPayments,
    computeUserPurchaseTotals,
  } = await import('./adminAnalytics');

  const ref = new Date('2026-12-24T15:00:00Z');
  const merged = mergePurchasesAndPayments({
    purchases: [
      {
        id: 'pur-1',
        user_id: 'u1',
        item_type: 'plan',
        item_id: null,
        amount: 9,
        currency: 'USD',
        payment_method: 'Visa',
        status: 'completed',
        card_last4: '4242',
        invoice_number: 'INV-100',
        created_at: '2026-12-24T10:00:00Z',
      },
    ],
    adminPayments: [
      // Duplicate of pur-1 by close timestamp + user + amount
      {
        id: 'pay-dup',
        uniquePaymentId: 'EDU-DUP-1',
        userId: 'u1',
        userEmail: 'studenta@example.com',
        amountUsd: 9,
        currency: 'USD',
        method: 'Visa',
        status: 'paid',
        createdAt: '2026-12-24T10:00:45Z',
      },
      // Paid KHR topup (40,000 KHR = $10.00)
      {
        id: 'pay-khr',
        uniquePaymentId: 'EDU-KHR-1',
        userId: 'u2',
        userEmail: 'studentb@example.com',
        amountUsd: 40000,
        currency: 'KHR',
        credits: 200,
        method: 'KHQR',
        status: 'paid',
        createdAt: '2026-12-24T12:00:00Z',
      },
      // Pending payment should be excluded
      {
        id: 'pay-pending',
        uniquePaymentId: 'EDU-PEND-1',
        userId: 'u2',
        amountUsd: 50,
        currency: 'USD',
        method: 'ABA Pay',
        status: 'pending',
        createdAt: '2026-12-24T13:00:00Z',
      },
    ],
    invoiceOverrides: {
      'pur-1': { amount: 12 },
    },
  });

  assert.equal(merged.length, 2);
  const overview = computeSalesAndYearOverview({
    purchases: merged,
    usageLogs: [],
    referenceDate: ref,
    year: 2026,
    activeMonthKey: '2026-12',
  });
  assert.equal(overview.todayRevenue, 22);
  assert.equal(overview.todayPurchasesCount, 2);

  const profilesWithEmails: Profile[] = sampleProfiles.map((p, idx) => ({
    ...p,
    email: idx === 0 ? 'studenta@example.com' : idx === 1 ? 'studentb@example.com' : 'admin@example.com',
  }));
  const totals = computeUserPurchaseTotals(merged, profilesWithEmails);
  assert.equal(totals.byUserId.get('u1')?.totalSpentUsd, 12);
  assert.equal(totals.byUserId.get('u2')?.totalSpentUsd, 10);
  assert.equal(totals.byEmail.get('studentb@example.com')?.completedOrders, 1);
});
