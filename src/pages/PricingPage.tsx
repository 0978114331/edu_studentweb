import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Crown, Zap, Star, Shield } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import PaymentModal from '@/components/PaymentModal';
import InvoiceModal from '@/components/InvoiceModal';
import type { Purchase } from '@/lib/supabase';
import type { BillingCycle } from '@/lib/subscriptionEngine';
import { translatePaymentDesc } from '@/lib/i18nCatalog';

const PLANS = [
  {
    nameKey: 'pricing.guest',
    price: '$0',
    period: '',
    descKey: 'pricing.guestDesc',
    featuresKey: 'pricing.guestFeatures',
    ctaKey: 'pricing.browseTools',
    to: '/tools',
    highlighted: false,
  },
  {
    nameKey: 'pricing.free',
    price: '$0',
    period: '/month',
    descKey: 'pricing.freeDesc',
    featuresKey: 'pricing.freeFeatures',
    ctaKey: 'pricing.signUpFree',
    to: '/signup',
    highlighted: true,
  },
  {
    nameKey: 'pricing.pro',
    price: '$9',
    period: '/month',
    descKey: 'pricing.proDesc',
    featuresKey: 'pricing.proFeatures',
    ctaKey: 'pricing.upgradeToPro',
    to: '/dashboard',
    highlighted: false,
    pro: true,
  },
];

const PAYMENTS = [
  { name: 'ABA Pay', desc: 'Cambodian mobile banking' },
  { name: 'KHQR', desc: 'Unified QR payments' },
  { name: 'Visa', desc: 'Credit / debit cards' },
  { name: 'MasterCard', desc: 'Credit / debit cards' },
  { name: 'PayPal', desc: 'Global digital wallet' },
  { name: 'Stripe', desc: 'Secure card payments' },
];

export default function PricingPage() {
  const { session, profile } = useAuth();
  const { lang, t } = useLang();
  const { get: c } = useSiteContent();
  const [selected, setSelected] = useState<string | null>(null);
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('1m');
  const [showPayment, setShowPayment] = useState(false);
  const [latestPurchase, setLatestPurchase] = useState<Purchase | null>(null);
  const isKm = lang === 'km';

  const proAmount = billingCycle === '1y' ? 79 : 9;
  const proPlanMonths: 1 | 12 = billingCycle === '1y' ? 12 : 1;
  const proLabel =
    billingCycle === '1y'
      ? isKm
        ? 'ផែនការ Pro (១ ឆ្នាំ — ១២ ខែ)'
        : 'Pro Plan (1 Year — 12 Months)'
      : isKm
        ? 'ផែនការ Pro (១ ខែ)'
        : 'Pro Plan (1 Month)';

  return (
    <div className="pt-16 min-h-screen pb-16">
      <div className="section py-12">
        <div className="text-center max-w-2xl mx-auto">
          <div className="inline-flex items-center gap-2 glass rounded-lg px-3.5 py-1.5 text-xs font-semibold mb-4">
            <Crown className="w-4 h-4 text-brand-500" />
            <span>{c('pricing', 'badge', t('pricing.badge'))}</span>
          </div>
          <h1 className="text-4xl font-extrabold">{c('pricing', 'title', t('pricing.title'))}</h1>
          <p className="text-slate-500 dark:text-slate-400 mt-3">
            {c('pricing', 'subtitle', t('pricing.subtitle'))}
          </p>

          {/* 1 Month vs 1 Year Billing Cycle Switcher */}
          <div className="mt-7 inline-flex items-center rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 shadow-sm">
            <button
              type="button"
              onClick={() => setBillingCycle('1m')}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition ${
                billingCycle === '1m'
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {isKm ? '១ ខែ ($9)' : '1 Month ($9)'}
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle('1y')}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition flex items-center gap-1.5 ${
                billingCycle === '1y'
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span>{isKm ? '១ ឆ្នាំ ($79)' : '1 Year ($79)'}</span>
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                  billingCycle === '1y'
                    ? 'bg-white/20 text-white'
                    : 'bg-accent-100 dark:bg-accent-950/60 text-accent-700 dark:text-accent-300'
                }`}
              >
                {isKm ? 'សន្សំ 27%' : 'Save 27%'}
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-12 max-w-5xl mx-auto">
          {PLANS.map((plan) => {
            const displayPrice = plan.pro ? `$${proAmount}` : plan.price;
            const displayPeriod = plan.pro
              ? billingCycle === '1y'
                ? isKm
                  ? '/ឆ្នាំ'
                  : '/year'
                : isKm
                  ? '/ខែ'
                  : '/month'
              : plan.period === '/month'
                ? isKm
                  ? '/ខែ'
                  : '/month'
                : plan.period;

            return (
              <div
                key={plan.nameKey}
                className={`rounded-2xl p-6 flex flex-col ${
                  plan.highlighted
                    ? 'bg-gradient-to-br from-brand-600 to-brand-700 text-white shadow-xl shadow-brand-600/30 md:scale-105'
                    : plan.pro
                      ? 'glass-strong border-2 border-accent-500/40'
                      : 'glass'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  {plan.pro && <Crown className="w-5 h-5 text-accent-500" />}
                  <h3 className="text-lg font-bold">
                    {c('pricing', `${plan.nameKey.split('.')[1]}.name`, t(plan.nameKey))}
                  </h3>
                  {plan.highlighted && <span className="badge bg-white/20 text-white">{t('pricing.popular')}</span>}
                </div>
                <p className={`text-sm ${plan.highlighted ? 'text-white/80' : 'text-slate-500 dark:text-slate-400'}`}>
                  {c('pricing', `${plan.nameKey.split('.')[1]}.desc`, t(plan.descKey))}
                </p>
                <div className="mt-4 flex items-baseline gap-1">
                  <span className="text-4xl font-extrabold tabular-nums">{displayPrice}</span>
                  <span className={`text-sm ${plan.highlighted ? 'text-white/70' : 'text-slate-500'}`}>
                    {displayPeriod}
                  </span>
                </div>
                {plan.pro && billingCycle === '1y' && (
                  <p className="text-xs font-semibold text-accent-600 dark:text-accent-400 mt-1 tabular-nums">
                    {isKm ? 'ស្មើត្រឹម $6.58/ខែ (សុពលភាព ១២ ខែ)' : 'Equivalent to $6.58/mo · Billed annually'}
                  </p>
                )}
                <ul className="space-y-2 mt-6 flex-1">
                  {c('pricing', `${plan.nameKey.split('.')[1]}.features`, t(plan.featuresKey))
                    .split(', ')
                    .map((f: string) => (
                      <li key={f} className="flex items-start gap-2 text-sm">
                        <Check
                          className={`w-4 h-4 shrink-0 mt-0.5 ${plan.highlighted ? 'text-white' : 'text-accent-500'}`}
                        />
                        {f}
                      </li>
                    ))}
                </ul>
                {plan.pro && session ? (
                  <button
                    type="button"
                    onClick={() => setShowPayment(true)}
                    className={`btn w-full mt-6 ${plan.highlighted ? 'bg-white text-brand-700 hover:bg-white/90' : 'btn-accent'}`}
                  >
                    {profile?.plan === 'pro'
                      ? isKm
                        ? `បន្តសុពលភាព (${billingCycle === '1y' ? '១ ឆ្នាំ' : '១ ខែ'})`
                        : `Extend Pro (${billingCycle === '1y' ? '1 Year' : '1 Month'})`
                      : t(plan.ctaKey)}
                  </button>
                ) : (
                  <Link
                    to={plan.to}
                    className={`btn w-full mt-6 ${
                      plan.highlighted
                        ? 'bg-white text-brand-700 hover:bg-white/90'
                        : plan.pro
                          ? 'btn-accent'
                          : 'btn-outline'
                    }`}
                  >
                    {plan.nameKey === 'pricing.pro' && profile?.plan === 'pro'
                      ? t('pricing.currentPlan')
                      : t(plan.ctaKey)}
                  </Link>
                )}
              </div>
            );
          })}
        </div>

        {/* Payment methods */}
        <div className="mt-16">
          <div className="text-center mb-8">
            <h2 className="text-2xl font-extrabold">{t('pricing.payments')}</h2>
            <p className="text-slate-500 dark:text-slate-400 mt-2">
              {t('pricing.paymentsDesc')}
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 max-w-4xl mx-auto">
            {PAYMENTS.map((p) => (
              <button
                key={p.name}
                onClick={() => setSelected(selected === p.name ? null : p.name)}
                className={`card p-4 text-center transition ${
                  selected === p.name ? 'ring-2 ring-brand-500' : ''
                }`}
              >
                <div className="font-semibold text-sm">{p.name}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {translatePaymentDesc(p.name, p.desc, lang)}
                </div>
              </button>
            ))}
          </div>
          {selected && (
            <div className="text-center mt-6">
              {session ? (
                <button type="button" onClick={() => setShowPayment(true)} className="btn-primary">
                  {t('pricing.continueWith')} {selected} (${proAmount})
                </button>
              ) : (
                <Link to="/signup" className="btn-primary">
                  {t('pricing.continueWith')} {selected}
                </Link>
              )}
              <p className="text-xs text-slate-400 mt-2">
                {t('pricing.demoNote')}
              </p>
            </div>
          )}
        </div>

        {showPayment && (
          <PaymentModal
            open={showPayment}
            onClose={() => setShowPayment(false)}
            itemType="plan"
            itemId={null}
            itemName={proLabel}
            amount={proAmount}
            billingCycle={billingCycle}
            planMonths={proPlanMonths}
            onPurchaseComplete={(purchase) => setLatestPurchase(purchase)}
          />
        )}

        <InvoiceModal
          open={Boolean(latestPurchase)}
          onClose={() => setLatestPurchase(null)}
          purchase={latestPurchase}
          customerName={profile?.full_name || session?.user?.email}
          customerEmail={session?.user?.email}
          itemName={proLabel}
        />

        {/* Trust badges */}
        <div className="mt-16 grid grid-cols-1 sm:grid-cols-3 gap-6 max-w-3xl mx-auto">
          {[
            { icon: Shield, title: t('pricing.trustSecure'), desc: t('pricing.trustSecureDesc') },
            { icon: Zap, title: t('pricing.trustInstant'), desc: t('pricing.trustInstantDesc') },
            { icon: Star, title: t('pricing.trustCancel'), desc: t('pricing.trustCancelDesc') },
          ].map((tr) => (
            <div key={tr.title} className="card p-5 text-center">
              <div className="grid place-items-center w-10 h-10 rounded-xl bg-gradient-to-br from-brand-500/15 to-accent-500/15 text-brand-600 dark:text-brand-400 mx-auto mb-3">
                <tr.icon className="w-5 h-5" />
              </div>
              <div className="font-semibold text-sm">{tr.title}</div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">{tr.desc}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
