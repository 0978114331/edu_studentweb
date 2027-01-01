import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Coins, Crown, QrCode } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';
import {
  buildTopUpCheckoutUrl,
  DEFAULT_CREDITS_PER_USD,
  resolvePricingConfig,
  type ResolvedPricingPlan,
} from '@/lib/pricingConfig';
import type { BillingCycle } from '@/lib/subscriptionEngine';
import { fetchWalletTools } from '@/lib/walletApi';

export default function PricingPage() {
  const { session, profile } = useAuth();
  const { lang, t } = useLang();
  const { content } = useSiteContent();
  const navigate = useNavigate();
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('1m');
  const [creditPerUsd, setCreditPerUsd] = useState(DEFAULT_CREDITS_PER_USD);
  const isKm = lang === 'km';

  useEffect(() => {
    let active = true;
    const syncRate = () => {
      fetchWalletTools()
        .then((res) => {
          if (active && res.creditPerUsd) {
            setCreditPerUsd(res.creditPerUsd);
          }
        })
        .catch(() => {
          // Use default conversion rate gracefully
        });
    };
    syncRate();
    window.addEventListener('edu-tool-settings-updated', syncRate);
    window.addEventListener('edu-site-content-updated', syncRate);
    window.addEventListener('edu-wallet-updated', syncRate);
    return () => {
      active = false;
      window.removeEventListener('edu-tool-settings-updated', syncRate);
      window.removeEventListener('edu-site-content-updated', syncRate);
      window.removeEventListener('edu-wallet-updated', syncRate);
    };
  }, []);

  const pricing = resolvePricingConfig(content, lang, billingCycle, creditPerUsd);

  function handleSelectPlan(plan: ResolvedPricingPlan) {
    if (plan.isPro) {
      const planTitle =
        billingCycle === '1y'
          ? `${plan.name} (${isKm ? '១ ឆ្នាំ' : '1 Year'})`
          : `${plan.name} (${isKm ? '១ ខែ' : '1 Month'})`;
      const checkoutUrl = buildTopUpCheckoutUrl({
        amountUsd: plan.priceUsd,
        billingCycle,
        credits: plan.credits,
        planName: planTitle,
      });
      if (session) {
        navigate(checkoutUrl);
      } else {
        navigate(`/login?redirect=${encodeURIComponent(checkoutUrl)}`);
      }
      return;
    }

    if (plan.id === 'free') {
      navigate(session ? '/dashboard?tab=account' : '/signup');
      return;
    }

    navigate('/tools');
  }

  return (
    <div className="pt-16 min-h-screen pb-24 md:pb-16 bg-transparent">
      <div className="section py-12">
        <div className="text-center max-w-2xl mx-auto">
          <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 mb-4 shadow-xs">
            <Crown className="w-4 h-4 text-brand-500" />
            <span>{pricing.badge}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white text-balance">
            {pricing.title}
          </h1>
          <p className="text-slate-600 dark:text-slate-400 mt-3 leading-relaxed">
            {pricing.subtitle}
          </p>

          {/* 1 Month vs 1 Year Billing Cycle Switcher */}
          <div className="mt-7 inline-flex flex-wrap items-center justify-center gap-1 max-w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 shadow-sm">
            <button
              type="button"
              data-testid="pricing-cycle-1m"
              onClick={() => setBillingCycle('1m')}
              className={`px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition tabular-nums ${
                billingCycle === '1m'
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {isKm
                ? `១ ខែ ($${pricing.proPrice1m} · ${pricing.proCredits1m.toLocaleString()} Credits)`
                : `1 Month ($${pricing.proPrice1m} · ${pricing.proCredits1m.toLocaleString()} Credits)`}
            </button>
            <button
              type="button"
              data-testid="pricing-cycle-1y"
              onClick={() => setBillingCycle('1y')}
              className={`px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap transition flex items-center gap-1.5 tabular-nums ${
                billingCycle === '1y'
                  ? 'bg-brand-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span>
                {isKm
                  ? `១ ឆ្នាំ ($${pricing.proPrice1y} · ${pricing.proCredits1y.toLocaleString()} Credits)`
                  : `1 Year ($${pricing.proPrice1y} · ${pricing.proCredits1y.toLocaleString()} Credits)`}
              </span>
              {pricing.saveLabel && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                    billingCycle === '1y'
                      ? 'bg-white/20 text-white'
                      : 'bg-accent-100 dark:bg-accent-950/60 text-accent-700 dark:text-accent-300'
                  }`}
                >
                  {pricing.saveLabel}
                </span>
              )}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-12 max-w-5xl mx-auto items-stretch">
          {pricing.plans.map((plan) => {
            const equivalentMonthly = (pricing.proPrice1y / 12).toFixed(2);
            const isCurrentPro = plan.isPro && profile?.plan === 'pro';
            return (
              <article
                key={plan.id}
                data-testid={`pricing-card-${plan.id}`}
                className={`rounded-2xl p-6 sm:p-7 flex flex-col transition ${
                  plan.highlighted
                    ? 'bg-gradient-to-br from-brand-600 to-brand-700 text-white shadow-xl shadow-brand-600/25 md:scale-[1.03]'
                    : plan.isPro
                      ? 'bg-white dark:bg-slate-900 border-2 border-accent-500/45 shadow-lg shadow-accent-500/10'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    {plan.isPro && <Crown className="w-5 h-5 text-accent-500 shrink-0" />}
                    <h2 className="text-lg font-extrabold truncate">{plan.name}</h2>
                  </div>
                  {plan.highlighted && (
                    <span className="rounded-md bg-white/20 px-2 py-0.5 text-[11px] font-bold text-white shrink-0">
                      {t('pricing.popular')}
                    </span>
                  )}
                </div>

                <p
                  className={`text-sm leading-relaxed mt-1 ${
                    plan.highlighted ? 'text-white/85' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {plan.description}
                </p>

                <div className="mt-5 flex items-baseline gap-1.5">
                  <span className="text-4xl font-extrabold tabular-nums">{plan.priceLabel}</span>
                  {plan.periodLabel && (
                    <span
                      className={`text-sm ${
                        plan.highlighted ? 'text-white/75' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {plan.periodLabel}
                    </span>
                  )}
                </div>

                {plan.isPro && billingCycle === '1y' && (
                  <p className="text-xs font-semibold text-accent-600 dark:text-accent-400 mt-1 tabular-nums">
                    {isKm
                      ? `ស្មើត្រឹម $${equivalentMonthly}/ខែ (សុពលភាព ១២ ខែ)`
                      : `Equivalent to $${equivalentMonthly}/mo · Billed annually`}
                  </p>
                )}

                {/* Clear Credit Allocation Summary */}
                <div
                  data-testid={`pricing-credits-${plan.id}`}
                  className={`mt-4 flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold tabular-nums ${
                    plan.highlighted
                      ? 'bg-white/15 text-white border border-white/20'
                      : plan.isPro
                        ? 'bg-accent-50 dark:bg-accent-950/40 text-accent-700 dark:text-accent-300 border border-accent-200/80 dark:border-accent-800/70'
                        : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700'
                  }`}
                >
                  <Coins className="w-4 h-4 shrink-0" />
                  <span>{plan.creditLabel}</span>
                </div>

                <ul className="space-y-2.5 mt-6 flex-1">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5 text-sm leading-snug">
                      <Check
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          plan.highlighted ? 'text-white' : 'text-accent-500'
                        }`}
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-7">
                  {plan.isPro ? (
                    <button
                      type="button"
                      data-testid="pricing-pro-checkout-btn"
                      onClick={() => handleSelectPlan(plan)}
                      className="btn-accent w-full min-h-[44px] flex items-center justify-center gap-2 font-bold"
                    >
                      <QrCode className="w-4 h-4 shrink-0" />
                      <span>
                        {isCurrentPro
                          ? isKm
                            ? `បន្ថែម Credit & បន្តសុពលភាព (${billingCycle === '1y' ? '១ ឆ្នាំ' : '១ ខែ'})`
                            : `Top Up Credits & Extend (${billingCycle === '1y' ? '1 Year' : '1 Month'})`
                          : plan.ctaLabel}
                      </span>
                    </button>
                  ) : (
                    <Link
                      to={plan.id === 'free' ? (session ? '/dashboard?tab=account' : '/signup') : '/tools'}
                      data-testid={`pricing-cta-${plan.id}`}
                      className={`btn w-full min-h-[44px] ${
                        plan.highlighted
                          ? 'bg-white text-brand-700 hover:bg-white/90 font-bold'
                          : 'btn-outline'
                      }`}
                    >
                      {plan.id === 'free' && session
                        ? isKm
                          ? 'ចូលផ្ទាំងគ្រប់គ្រង'
                          : 'Open Dashboard'
                        : plan.ctaLabel}
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
