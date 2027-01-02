import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  BadgePercent,
  CalendarDays,
  CalendarRange,
  CaseUpper,
  ChevronDown,
  GraduationCap,
  Landmark,
  Lock,
  Percent,
  ReceiptText,
  Ruler,
  Timer,
  TicketPercent,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useLang } from '@/context/LanguageContext';
import { useToolPermissions } from '@/lib/useToolPermissions';
import MoreEverydayToolDialog, { type MoreEverydayToolId } from './MoreEverydayToolDialog';

type ToolCard = {
  id: MoreEverydayToolId;
  titleEn: string;
  titleKm: string;
  descriptionEn: string;
  descriptionKm: string;
  icon: LucideIcon;
  tone: string;
};

const MORE_TOOLS: ToolCard[] = [
  {
    id: 'percentage',
    titleEn: 'Percentage Calculator',
    titleKm: 'គណនាភាគរយ',
    descriptionEn: 'Work out a percentage or compare two amounts.',
    descriptionKm: 'គណនាភាគរយ ឬប្រៀបធៀបចំនួនពីរ។',
    icon: Percent,
    tone: 'bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400',
  },
  {
    id: 'unit-converter',
    titleEn: 'Unit Converter',
    titleKm: 'បម្លែងឯកតា',
    descriptionEn: 'Convert common lengths, weights, and temperatures.',
    descriptionKm: 'បម្លែងប្រវែង ទម្ងន់ និងសីតុណ្ហភាព។',
    icon: Ruler,
    tone: 'bg-teal-50 text-teal-600 dark:bg-teal-950/50 dark:text-teal-400',
  },
  {
    id: 'date-calculator',
    titleEn: 'Date Calculator',
    titleKm: 'គណនាកាលបរិច្ឆេទ',
    descriptionEn: 'Find a date after adding or subtracting days.',
    descriptionKm: 'រកកាលបរិច្ឆេទដោយបូក ឬដកចំនួនថ្ងៃ។',
    icon: CalendarDays,
    tone: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400',
  },
  {
    id: 'age-calculator',
    titleEn: 'Age Calculator',
    titleKm: 'គណនាអាយុ',
    descriptionEn: 'See your age in years, months, and days.',
    descriptionKm: 'មើលអាយុជាឆ្នាំ ខែ និងថ្ងៃ។',
    icon: CalendarRange,
    tone: 'bg-pink-50 text-pink-600 dark:bg-pink-950/50 dark:text-pink-400',
  },
  {
    id: 'tip-splitter',
    titleEn: 'Tip & Bill Splitter',
    titleKm: 'ចែករំលែកវិក្កយបត្រ',
    descriptionEn: 'Calculate a tip and split the total fairly.',
    descriptionKm: 'គណនាប្រាក់ធីប និងចែកវិក្កយបត្រតាមចំនួនមនុស្ស។',
    icon: ReceiptText,
    tone: 'bg-orange-50 text-orange-600 dark:bg-orange-950/50 dark:text-orange-400',
  },
  {
    id: 'discount-calculator',
    titleEn: 'Discount Calculator',
    titleKm: 'គណនាតម្លៃបញ្ចុះ',
    descriptionEn: 'Quickly see the sale price and how much you save.',
    descriptionKm: 'គណនាតម្លៃក្រោយបញ្ចុះ និងចំនួនប្រាក់ដែលសន្សំបាន។',
    icon: TicketPercent,
    tone: 'bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-400',
  },
  {
    id: 'loan-estimator',
    titleEn: 'Loan Payment Estimator',
    titleKm: 'ប៉ាន់ស្មានការបង់ប្រាក់កម្ចី',
    descriptionEn: 'Estimate monthly payments and total interest.',
    descriptionKm: 'ប៉ាន់ស្មានការបង់ប្រចាំខែ និងការប្រាក់សរុប។',
    icon: Landmark,
    tone: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  },
  {
    id: 'grade-average',
    titleEn: 'Grade Average',
    titleKm: 'មធ្យមភាគពិន្ទុ',
    descriptionEn: 'Average assignment or exam scores in seconds.',
    descriptionKm: 'គណនាមធ្យមភាគពិន្ទុកិច្ចការ ឬប្រឡងបានភ្លាមៗ។',
    icon: GraduationCap,
    tone: 'bg-violet-50 text-violet-600 dark:bg-violet-950/50 dark:text-violet-400',
  },
  {
    id: 'pomodoro',
    titleEn: 'Focus Timer',
    titleKm: 'កម្មវិធីកំណត់ពេលផ្តោតអារម្មណ៍',
    descriptionEn: 'Use focused study and short break sessions.',
    descriptionKm: 'រៀនដោយផ្តោតអារម្មណ៍ និងសម្រាកខ្លីៗតាមពេលកំណត់។',
    icon: Timer,
    tone: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400',
  },
  {
    id: 'text-case',
    titleEn: 'Text Case Converter',
    titleKm: 'បម្លែងអក្សរធំ និងតូច',
    descriptionEn: 'Switch text between uppercase, lowercase, and title case.',
    descriptionKm: 'បម្លែងអត្ថបទជាអក្សរធំ អក្សរតូច ឬអក្សរដើមពាក្យធំ។',
    icon: CaseUpper,
    tone: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400',
  },
];

const EXTRA_TOOL_IDS = new Set<MoreEverydayToolId>(MORE_TOOLS.map((t) => t.id));

export default function MoreEverydayTools() {
  const { lang } = useLang();
  const { profile } = useAuth();
  const { isVisibleInCatalog, canAccessTool, resolveToolPlan, getQuotaParamsForTool } = useToolPermissions();
  const [searchParams, setSearchParams] = useSearchParams();
  const isKm = lang === 'km';
  const [expanded, setExpanded] = useState(false);
  const [activeTool, setActiveTool] = useState<MoreEverydayToolId | null>(null);
  const [accessNotice, setAccessNotice] = useState<string | null>(null);

  const visibleTools = useMemo(
    () => MORE_TOOLS.filter((tool) => isVisibleInCatalog(tool.id)),
    [isVisibleInCatalog]
  );

  const isPrivilegedUser = profile?.plan === 'pro' || profile?.role === 'admin';

  const handleOpenTool = (toolId: MoreEverydayToolId) => {
    setAccessNotice(null);
    if (!canAccessTool(toolId)) {
      setAccessNotice(
        isKm
          ? 'ឧបករណ៍នេះត្រូវបានបិទបណ្តោះអាសន្នដោយ Admin។'
          : 'This tool is currently disabled by Admin.'
      );
      return;
    }
    const quota = getQuotaParamsForTool(toolId);
    const effectiveLimit = quota.adminToolLimit ?? quota.adminDefaultLimit;
    if (effectiveLimit === 0 && profile?.role !== 'admin') {
      setAccessNotice(
        isKm
          ? 'ឧបករណ៍នេះត្រូវបានកំណត់កម្រិតប្រើប្រាស់ប្រចាំថ្ងៃស្មើ 0 ដោយ Admin។'
          : 'Daily usage limit for this tool is currently set to 0 by Admin.'
      );
      return;
    }
    const plan = resolveToolPlan({ slug: toolId, is_pro: false, price: 0 });
    if (plan.is_pro && !isPrivilegedUser) {
      setAccessNotice(
        isKm
          ? 'ឧបករណ៍នេះត្រូវការគម្រោង Pro។ សូមដំឡើងទៅ Pro នៅក្នុង Dashboard របស់អ្នក។'
          : 'This tool requires a Pro plan. Upgrade to Pro in your Dashboard to unlock it.'
      );
      return;
    }
    setActiveTool(toolId);
  };

  useEffect(() => {
    const requested = searchParams.get('open') as MoreEverydayToolId | null;
    if (!requested || !EXTRA_TOOL_IDS.has(requested)) return;
    if (!isVisibleInCatalog(requested)) return;
    setExpanded(true);
    handleOpenTool(requested);
  }, [searchParams, isVisibleInCatalog]);

  if (visibleTools.length === 0) return null;

  return (
    <div className="mt-5 border-t border-slate-200/80 pt-4 dark:border-slate-800">
      <button
        type="button"
        onClick={() => setExpanded((current) => !current)}
        aria-expanded={expanded}
        aria-controls="more-everyday-tools"
        className="mx-auto flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-bold text-brand-700 transition hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-950/40"
      >
        <BadgePercent className="h-4 w-4" />
        {expanded
          ? isKm
            ? 'បិទឧបករណ៍បន្ថែម'
            : 'Hide extra tools'
          : isKm
            ? `មើលឧបករណ៍មានប្រយោជន៍ ${visibleTools.length} បន្ថែម`
            : `Explore ${visibleTools.length} more helpful tools`}
        <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} />
      </button>

      {accessNotice && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
        >
          <span>{accessNotice}</span>
          <Link
            to={profile ? '/dashboard?tab=topup' : '/login'}
            className="rounded-lg bg-brand-600 px-3 py-1.5 text-white hover:bg-brand-700 transition"
          >
            {profile ? (isKm ? 'ដំឡើង Pro' : 'Upgrade to Pro') : isKm ? 'ចូលគណនី' : 'Sign in'}
          </Link>
        </div>
      )}

      {expanded && (
        <div id="more-everyday-tools" className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {visibleTools.map((tool) => {
            const Icon = tool.icon;
            const plan = resolveToolPlan({ slug: tool.id, is_pro: false, price: 0 });
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => handleOpenTool(tool.id)}
                className="group flex min-h-36 flex-col rounded-2xl border border-slate-200/80 bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-brand-700 sm:p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className={`grid h-9 w-9 place-items-center rounded-xl ${tool.tone}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  {plan.is_pro ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                      <Lock className="h-2.5 w-2.5" />
                      PRO
                    </span>
                  ) : (
                    <ArrowUpRight className="h-4 w-4 text-slate-400 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand-600" />
                  )}
                </div>
                <h3 className="mt-3 text-sm font-bold text-slate-900 dark:text-slate-100">
                  {isKm ? tool.titleKm : tool.titleEn}
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  {isKm ? tool.descriptionKm : tool.descriptionEn}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {activeTool && (
        <MoreEverydayToolDialog
          tool={activeTool}
          onClose={() => {
            setActiveTool(null);
            if (searchParams.has('open')) {
              const next = new URLSearchParams(searchParams);
              next.delete('open');
              setSearchParams(next, { replace: true });
            }
          }}
        />
      )}
    </div>
  );
}

