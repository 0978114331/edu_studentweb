import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  CalendarDays,
  CalendarRange,
  CaseUpper,
  Check,
  Copy,
  GraduationCap,
  Landmark,
  Pause,
  Percent,
  Play,
  ReceiptText,
  RotateCcw,
  Ruler,
  Timer,
  TicketPercent,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useLang } from '@/context/LanguageContext';

export type MoreEverydayToolId =
  | 'percentage'
  | 'unit-converter'
  | 'date-calculator'
  | 'age-calculator'
  | 'tip-splitter'
  | 'discount-calculator'
  | 'loan-estimator'
  | 'grade-average'
  | 'pomodoro'
  | 'text-case';

interface MoreEverydayToolDialogProps {
  tool: MoreEverydayToolId;
  onClose: () => void;
}

const TOOL_META: Record<MoreEverydayToolId, [string, string, LucideIcon]> = {
  percentage: ['Percentage Calculator', 'គណនាភាគរយ', Percent],
  'unit-converter': ['Unit Converter', 'បម្លែងឯកតា', Ruler],
  'date-calculator': ['Date Calculator', 'គណនាកាលបរិច្ឆេទ', CalendarDays],
  'age-calculator': ['Age Calculator', 'គណនាអាយុ', CalendarRange],
  'tip-splitter': ['Tip & Bill Splitter', 'ចែករំលែកវិក្កយបត្រ', ReceiptText],
  'discount-calculator': ['Discount Calculator', 'គណនាតម្លៃបញ្ចុះ', TicketPercent],
  'loan-estimator': ['Loan Payment Estimator', 'ប៉ាន់ស្មានការបង់ប្រាក់កម្ចី', Landmark],
  'grade-average': ['Grade Average', 'មធ្យមភាគពិន្ទុ', GraduationCap],
  pomodoro: ['Focus Timer', 'កម្មវិធីកំណត់ពេលផ្តោតអារម្មណ៍', Timer],
  'text-case': ['Text Case Converter', 'បម្លែងអក្សរធំ និងតូច', CaseUpper],
};

function localDateInput(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatNumber(value: number, isKm: boolean) {
  return new Intl.NumberFormat(isKm ? 'km-KH' : 'en-US', { maximumFractionDigits: 6 }).format(value);
}

function NumberField({
  label,
  value,
  onChange,
  min,
  step = 'any',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
  step?: string;
}) {
  return (
    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">
      {label}
      <input
        type="number"
        min={min}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="input mt-1.5"
      />
    </label>
  );
}

function DateField({
  label,
  value,
  onChange,
  max,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max?: string;
}) {
  return (
    <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">
      {label}
      <input
        type="date"
        value={value}
        max={max}
        onChange={(event) => onChange(event.target.value)}
        className="input mt-1.5"
      />
    </label>
  );
}

function ResultCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-brand-50 p-4 dark:bg-brand-950/40">
      <p className="text-xs font-semibold text-brand-700 dark:text-brand-300">{label}</p>
      <p className="mt-1 text-2xl font-extrabold text-slate-900 dark:text-white">{value}</p>
    </div>
  );
}

function PercentageCalculator({ isKm }: { isKm: boolean }) {
  const [percent, setPercent] = useState('15');
  const [amount, setAmount] = useState('100');
  const value = Number(percent) * Number(amount) / 100;
  const ready = percent !== '' && amount !== '' && Number.isFinite(value);
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-500 dark:text-slate-400">
        {isKm ? 'គណនាភាគរយនៃចំនួនណាមួយបានភ្លាមៗ។' : 'Find a percentage of any amount.'}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <NumberField label={isKm ? 'ភាគរយ (%)' : 'Percent (%)'} value={percent} onChange={setPercent} min={0} />
        <NumberField label={isKm ? 'ចំនួនសរុប' : 'Amount'} value={amount} onChange={setAmount} />
      </div>
      {ready && <ResultCard label={isKm ? 'លទ្ធផល' : 'Result'} value={formatNumber(value, isKm)} />}
    </div>
  );
}

type UnitCategory = 'length' | 'weight' | 'temperature';

const UNIT_OPTIONS: Record<UnitCategory, { value: string; label: string; factor?: number }[]> = {
  length: [
    { value: 'mm', label: 'Millimeters (mm)', factor: 0.001 },
    { value: 'cm', label: 'Centimeters (cm)', factor: 0.01 },
    { value: 'm', label: 'Meters (m)', factor: 1 },
    { value: 'km', label: 'Kilometers (km)', factor: 1000 },
    { value: 'in', label: 'Inches (in)', factor: 0.0254 },
    { value: 'ft', label: 'Feet (ft)', factor: 0.3048 },
  ],
  weight: [
    { value: 'g', label: 'Grams (g)', factor: 0.001 },
    { value: 'kg', label: 'Kilograms (kg)', factor: 1 },
    { value: 'oz', label: 'Ounces (oz)', factor: 0.028349523125 },
    { value: 'lb', label: 'Pounds (lb)', factor: 0.45359237 },
  ],
  temperature: [
    { value: 'C', label: 'Celsius (°C)' },
    { value: 'F', label: 'Fahrenheit (°F)' },
    { value: 'K', label: 'Kelvin (K)' },
  ],
};

function temperatureToCelsius(value: number, unit: string) {
  if (unit === 'F') return (value - 32) * 5 / 9;
  if (unit === 'K') return value - 273.15;
  return value;
}

function celsiusToTemperature(value: number, unit: string) {
  if (unit === 'F') return value * 9 / 5 + 32;
  if (unit === 'K') return value + 273.15;
  return value;
}

function UnitConverter({ isKm }: { isKm: boolean }) {
  const [category, setCategory] = useState<UnitCategory>('length');
  const [amount, setAmount] = useState('1');
  const options = UNIT_OPTIONS[category];
  const [from, setFrom] = useState('m');
  const [to, setTo] = useState('km');

  function changeCategory(value: UnitCategory) {
    setCategory(value);
    setFrom(UNIT_OPTIONS[value][0].value);
    setTo(UNIT_OPTIONS[value][1]?.value ?? UNIT_OPTIONS[value][0].value);
  }

  const input = Number(amount);
  const ready = amount !== '' && Number.isFinite(input);
  let converted = input;
  if (category === 'temperature') {
    converted = celsiusToTemperature(temperatureToCelsius(input, from), to);
  } else {
    const fromFactor = options.find((unit) => unit.value === from)?.factor ?? 1;
    const toFactor = options.find((unit) => unit.value === to)?.factor ?? 1;
    converted = input * fromFactor / toFactor;
  }

  const categories: { value: UnitCategory; label: string }[] = [
    { value: 'length', label: isKm ? 'ប្រវែង' : 'Length' },
    { value: 'weight', label: isKm ? 'ទម្ងន់' : 'Weight' },
    { value: 'temperature', label: isKm ? 'សីតុណ្ហភាព' : 'Temperature' },
  ];

  return (
    <div className="space-y-4">
      <label className="block text-sm font-semibold">
        {isKm ? 'ប្រភេទឯកតា' : 'Unit type'}
        <select value={category} onChange={(event) => changeCategory(event.target.value as UnitCategory)} className="input mt-1.5">
          {categories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <NumberField label={isKm ? 'ចំនួន' : 'Amount'} value={amount} onChange={setAmount} />
      <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
        <label className="block text-sm font-semibold">
          {isKm ? 'ពី' : 'From'}
          <select value={from} onChange={(event) => setFrom(event.target.value)} className="input mt-1.5">
            {options.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
          </select>
        </label>
        <ArrowLeftRight className="mb-3 h-4 w-4 text-slate-400" />
        <label className="block text-sm font-semibold">
          {isKm ? 'ទៅ' : 'To'}
          <select value={to} onChange={(event) => setTo(event.target.value)} className="input mt-1.5">
            {options.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
          </select>
        </label>
      </div>
      {ready && <ResultCard label={isKm ? 'លទ្ធផល' : 'Converted value'} value={`${formatNumber(converted, isKm)} ${to}`} />}
    </div>
  );
}

function DateCalculator({ isKm }: { isKm: boolean }) {
  const [date, setDate] = useState(localDateInput(new Date()));
  const [days, setDays] = useState('30');
  const [operation, setOperation] = useState<'add' | 'subtract'>('add');
  const result = date && days !== '' && Number.isFinite(Number(days)) ? new Date(`${date}T00:00:00`) : null;
  if (result && !Number.isNaN(result.getTime())) {
    result.setDate(result.getDate() + (operation === 'add' ? 1 : -1) * Number(days));
  }
  const label = operation === 'add' ? (isKm ? 'បន្ទាប់ពីថ្ងៃ' : 'Date after') : (isKm ? 'មុនថ្ងៃ' : 'Date before');
  return (
    <div className="space-y-4">
      <DateField label={isKm ? 'កាលបរិច្ឆេទចាប់ផ្តើម' : 'Start date'} value={date} onChange={setDate} />
      <div className="grid grid-cols-2 gap-3">
        <NumberField label={isKm ? 'ចំនួនថ្ងៃ' : 'Number of days'} value={days} onChange={setDays} min={0} step="1" />
        <label className="block text-sm font-semibold">
          {isKm ? 'សកម្មភាព' : 'Action'}
          <select value={operation} onChange={(event) => setOperation(event.target.value as typeof operation)} className="input mt-1.5">
            <option value="add">{isKm ? 'បូកថ្ងៃ' : 'Add days'}</option>
            <option value="subtract">{isKm ? 'ដកថ្ងៃ' : 'Subtract days'}</option>
          </select>
        </label>
      </div>
      {result && !Number.isNaN(result.getTime()) && (
        <ResultCard label={label} value={result.toLocaleDateString(isKm ? 'km-KH' : 'en-US', { dateStyle: 'long' })} />
      )}
    </div>
  );
}

function AgeCalculator({ isKm }: { isKm: boolean }) {
  const [birthDate, setBirthDate] = useState('');
  const today = new Date();
  const birth = birthDate ? new Date(`${birthDate}T00:00:00`) : null;
  let age: { years: number; months: number; days: number } | null = null;
  if (birth && !Number.isNaN(birth.getTime()) && birth <= today) {
    let years = today.getFullYear() - birth.getFullYear();
    let months = today.getMonth() - birth.getMonth();
    let days = today.getDate() - birth.getDate();
    if (days < 0) {
      months -= 1;
      days += new Date(today.getFullYear(), today.getMonth(), 0).getDate();
    }
    if (months < 0) {
      years -= 1;
      months += 12;
    }
    age = { years, months, days };
  }

  return (
    <div className="space-y-4">
      <DateField label={isKm ? 'ថ្ងៃខែឆ្នាំកំណើត' : 'Date of birth'} value={birthDate} onChange={setBirthDate} max={localDateInput(today)} />
      {age && (
        <ResultCard
          label={isKm ? 'អាយុបច្ចុប្បន្ន' : 'Your age'}
          value={isKm
            ? `${age.years} ឆ្នាំ ${age.months} ខែ ${age.days} ថ្ងៃ`
            : `${age.years} years, ${age.months} months, ${age.days} days`}
        />
      )}
      {birthDate && !age && (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
          {isKm ? 'សូមបញ្ចូលថ្ងៃកំណើតដែលត្រឹមត្រូវ។' : 'Enter a valid birth date that is not in the future.'}
        </p>
      )}
    </div>
  );
}

function TipSplitter({ isKm }: { isKm: boolean }) {
  const [bill, setBill] = useState('50');
  const [tip, setTip] = useState('10');
  const [people, setPeople] = useState('2');
  const totalBill = Number(bill);
  const tipPercent = Number(tip);
  const personCount = Number(people);
  const valid =
    bill !== '' &&
    tip !== '' &&
    people !== '' &&
    totalBill >= 0 &&
    tipPercent >= 0 &&
    Number.isInteger(personCount) &&
    personCount >= 1;
  const tipAmount = totalBill * tipPercent / 100;
  const perPerson = (totalBill + tipAmount) / personCount;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <NumberField label={isKm ? 'ចំនួនវិក្កយបត្រ' : 'Bill amount'} value={bill} onChange={setBill} min={0} />
        <NumberField label={isKm ? 'ប្រាក់ធីប (%)' : 'Tip (%)'} value={tip} onChange={setTip} min={0} />
        <NumberField label={isKm ? 'ចំនួនមនុស្ស' : 'People'} value={people} onChange={setPeople} min={1} step="1" />
      </div>
      {valid && (
        <>
          <ResultCard label={isKm ? 'សរុបក្នុងម្នាក់' : 'Per person'} value={formatNumber(perPerson, isKm)} />
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {isKm ? 'ប្រាក់ធីបសរុប' : 'Total tip'}: {formatNumber(tipAmount, isKm)} · {isKm ? 'វិក្កយបត្រសរុប' : 'Total bill'}: {formatNumber(totalBill + tipAmount, isKm)}
          </p>
        </>
      )}
    </div>
  );
}

function DiscountCalculator({ isKm }: { isKm: boolean }) {
  const [price, setPrice] = useState('100');
  const [discount, setDiscount] = useState('20');
  const original = Number(price);
  const rate = Number(discount);
  const valid = price !== '' && discount !== '' && original >= 0 && rate >= 0 && rate <= 100;
  const saved = original * rate / 100;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <NumberField label={isKm ? 'តម្លៃដើម' : 'Original price'} value={price} onChange={setPrice} min={0} />
        <NumberField label={isKm ? 'បញ្ចុះ (%)' : 'Discount (%)'} value={discount} onChange={setDiscount} min={0} />
      </div>
      {valid ? (
        <>
          <ResultCard label={isKm ? 'តម្លៃក្រោយបញ្ចុះ' : 'Sale price'} value={formatNumber(original - saved, isKm)} />
          <p className="text-sm font-medium text-emerald-600 dark:text-emerald-400">
            {isKm ? 'អ្នកសន្សំបាន' : 'You save'} {formatNumber(saved, isKm)}
          </p>
        </>
      ) : (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
          {isKm ? 'ភាគរយបញ្ចុះត្រូវតែចន្លោះពី ០ ដល់ ១០០។' : 'Discount must be between 0 and 100%.'}
        </p>
      )}
    </div>
  );
}

function LoanEstimator({ isKm }: { isKm: boolean }) {
  const [principal, setPrincipal] = useState('10000');
  const [annualRate, setAnnualRate] = useState('5');
  const [months, setMonths] = useState('36');
  const amount = Number(principal);
  const rate = Number(annualRate);
  const term = Number(months);
  const valid = principal !== '' && annualRate !== '' && months !== '' && amount > 0 && rate >= 0 && term > 0;
  const monthlyRate = rate / 1200;
  const payment = valid
    ? monthlyRate === 0
      ? amount / term
      : amount * monthlyRate / (1 - (1 + monthlyRate) ** -term)
    : 0;
  const total = payment * term;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <NumberField label={isKm ? 'ចំនួនប្រាក់កម្ចី' : 'Loan amount'} value={principal} onChange={setPrincipal} min={0} />
        <NumberField label={isKm ? 'ការប្រាក់ប្រចាំឆ្នាំ (%)' : 'Annual interest (%)'} value={annualRate} onChange={setAnnualRate} min={0} />
        <NumberField label={isKm ? 'រយៈពេល (ខែ)' : 'Term (months)'} value={months} onChange={setMonths} min={1} step="1" />
      </div>
      {valid ? (
        <>
          <ResultCard label={isKm ? 'បង់ប្រចាំខែ (ប៉ាន់ស្មាន)' : 'Estimated monthly payment'} value={formatNumber(payment, isKm)} />
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {isKm ? 'ការប្រាក់សរុប' : 'Estimated total interest'}: {formatNumber(total - amount, isKm)}
          </p>
          <p className="text-xs text-slate-400">
            {isKm ? 'ការប៉ាន់ស្មាននេះមិនរាប់បញ្ចូលថ្លៃសេវា ឬពន្ធទេ។' : 'Estimate only; fees and taxes are not included.'}
          </p>
        </>
      ) : (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
          {isKm ? 'សូមបញ្ចូលចំនួនប្រាក់ រយៈពេល និងអត្រាការប្រាក់ត្រឹមត្រូវ។' : 'Enter a positive loan amount and term, with a non-negative rate.'}
        </p>
      )}
    </div>
  );
}

function GradeAverage({ isKm }: { isKm: boolean }) {
  const [scoresText, setScoresText] = useState('');
  const scores = scoresText
    .split(/[\s,;]+/u)
    .filter(Boolean)
    .map(Number);
  const valid = scores.length > 0 && scores.every((score) => Number.isFinite(score) && score >= 0 && score <= 100);
  const average = valid ? scores.reduce((sum, score) => sum + score, 0) / scores.length : 0;
  const grade = average >= 90 ? 'A' : average >= 80 ? 'B' : average >= 70 ? 'C' : average >= 60 ? 'D' : 'F';

  return (
    <div className="space-y-4">
      <label className="block text-sm font-semibold">
        {isKm ? 'ពិន្ទុ (បំបែកដោយក្បៀស ឬដកឃ្លា)' : 'Scores (separate with commas or spaces)'}
        <textarea
          value={scoresText}
          onChange={(event) => setScoresText(event.target.value)}
          rows={3}
          placeholder="85, 92, 78"
          className="input mt-1.5 resize-y"
        />
      </label>
      {valid ? (
        <div className="grid grid-cols-2 gap-3">
          <ResultCard label={isKm ? 'មធ្យមភាគ' : 'Average'} value={`${formatNumber(average, isKm)}%`} />
          <ResultCard label={isKm ? 'កម្រិតពិន្ទុ' : 'Letter grade'} value={grade} />
        </div>
      ) : scoresText.trim() ? (
        <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
          {isKm ? 'ពិន្ទុនីមួយៗត្រូវតែចន្លោះពី ០ ដល់ ១០០។' : 'Each score must be a number from 0 to 100.'}
        </p>
      ) : null}
      <p className="text-xs text-slate-400">
        {isKm ? 'កម្រិត៖ A ≥ 90 · B ≥ 80 · C ≥ 70 · D ≥ 60' : 'Scale: A ≥ 90 · B ≥ 80 · C ≥ 70 · D ≥ 60'}
      </p>
    </div>
  );
}

function FocusTimer({ isKm }: { isKm: boolean }) {
  const [isBreak, setIsBreak] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;
    const intervalId = window.setInterval(() => {
      setSecondsLeft((current) => Math.max(current - 1, 0));
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [running]);

  useEffect(() => {
    if (secondsLeft === 0) setRunning(false);
  }, [secondsLeft]);

  function selectMode(breakMode: boolean) {
    setIsBreak(breakMode);
    setSecondsLeft((breakMode ? 5 : 25) * 60);
    setRunning(false);
  }

  const time = `${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')}`;
  const complete = secondsLeft === 0;

  return (
    <div className="space-y-5 text-center">
      <div className="flex justify-center gap-2">
        <button type="button" aria-pressed={!isBreak} onClick={() => selectMode(false)} className={`rounded-xl px-3 py-2 text-sm font-semibold ${!isBreak ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
          {isKm ? 'ផ្តោត ២៥ នាទី' : 'Focus · 25 min'}
        </button>
        <button type="button" aria-pressed={isBreak} onClick={() => selectMode(true)} className={`rounded-xl px-3 py-2 text-sm font-semibold ${isBreak ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
          {isKm ? 'សម្រាក ៥ នាទី' : 'Break · 5 min'}
        </button>
      </div>
      <div className="text-6xl font-extrabold tabular-nums tracking-tight text-slate-900 dark:text-white" aria-live="polite">
        {time}
      </div>
      <p className="text-sm text-slate-500 dark:text-slate-400">
        {complete
          ? isKm ? 'ចប់ហើយ! សម្រាកបន្តិច។' : 'Session complete. Take a short break.'
          : isKm ? 'បិទការរំខាន ហើយផ្តោតលើកិច្ចការមួយ។' : 'Minimize distractions and focus on one task.'}
      </p>
      <div className="flex justify-center gap-2">
        <button type="button" onClick={() => setRunning((value) => !value)} disabled={complete} className="btn-primary min-w-32 justify-center disabled:opacity-50">
          {running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {running ? isKm ? 'ផ្អាក' : 'Pause' : isKm ? 'ចាប់ផ្តើម' : 'Start'}
        </button>
        <button type="button" onClick={() => { setRunning(false); setSecondsLeft((isBreak ? 5 : 25) * 60); }} className="btn-outline" aria-label={isKm ? 'កំណត់ឡើងវិញ' : 'Reset timer'}>
          <RotateCcw className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function TextCaseConverter({ isKm }: { isKm: boolean }) {
  const { lang } = useLang();
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'upper' | 'lower' | 'title' | 'sentence'>('title');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const output = mode === 'upper'
    ? text.toLocaleUpperCase(lang)
    : mode === 'lower'
      ? text.toLocaleLowerCase(lang)
      : mode === 'sentence'
        ? text.toLocaleLowerCase(lang).replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_match, prefix: string, letter: string) => prefix + letter.toLocaleUpperCase(lang))
        : text.toLocaleLowerCase(lang).replace(/(^|[\s\p{P}])(\p{L})/gu, (_match, prefix: string, letter: string) => prefix + letter.toLocaleUpperCase(lang));

  async function copyOutput() {
    try {
      await navigator.clipboard.writeText(output);
      setCopied(true);
      setError('');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(isKm ? 'មិនអាចចម្លងអត្ថបទបានទេ។' : 'Could not copy the text. Check clipboard permissions.');
    }
  }

  const modes: { value: typeof mode; label: string }[] = [
    { value: 'upper', label: isKm ? 'អក្សរធំ' : 'UPPERCASE' },
    { value: 'lower', label: isKm ? 'អក្សរតូច' : 'lowercase' },
    { value: 'title', label: isKm ? 'ដើមពាក្យធំ' : 'Title Case' },
    { value: 'sentence', label: isKm ? 'ដើមប្រយោគធំ' : 'Sentence case' },
  ];

  return (
    <div className="space-y-4">
      <label className="block text-sm font-semibold">
        {isKm ? 'អត្ថបទរបស់អ្នក' : 'Your text'}
        <textarea value={text} onChange={(event) => setText(event.target.value)} rows={4} className="input mt-1.5 resize-y" placeholder={isKm ? 'វាយ ឬបិទភ្ជាប់អត្ថបទ...' : 'Type or paste text...'} />
      </label>
      <div className="flex flex-wrap gap-2">
        {modes.map((item) => (
          <button key={item.value} type="button" aria-pressed={mode === item.value} onClick={() => setMode(item.value)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${mode === item.value ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>
            {item.label}
          </button>
        ))}
      </div>
      <label className="block text-sm font-semibold">
        {isKm ? 'លទ្ធផល' : 'Converted text'}
        <textarea readOnly value={output} rows={4} className="input mt-1.5 resize-y" />
      </label>
      {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
      <button type="button" onClick={copyOutput} disabled={!output} className="btn-primary w-full disabled:opacity-50">
        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {copied ? isKm ? 'បានចម្លង!' : 'Copied!' : isKm ? 'ចម្លងលទ្ធផល' : 'Copy result'}
      </button>
    </div>
  );
}

function ToolContent({ tool, isKm }: { tool: MoreEverydayToolId; isKm: boolean }) {
  switch (tool) {
    case 'percentage':
      return <PercentageCalculator isKm={isKm} />;
    case 'unit-converter':
      return <UnitConverter isKm={isKm} />;
    case 'date-calculator':
      return <DateCalculator isKm={isKm} />;
    case 'age-calculator':
      return <AgeCalculator isKm={isKm} />;
    case 'tip-splitter':
      return <TipSplitter isKm={isKm} />;
    case 'discount-calculator':
      return <DiscountCalculator isKm={isKm} />;
    case 'loan-estimator':
      return <LoanEstimator isKm={isKm} />;
    case 'grade-average':
      return <GradeAverage isKm={isKm} />;
    case 'pomodoro':
      return <FocusTimer isKm={isKm} />;
    case 'text-case':
      return <TextCaseConverter isKm={isKm} />;
  }
}

export default function MoreEverydayToolDialog({ tool, onClose }: MoreEverydayToolDialogProps) {
  const { lang } = useLang();
  const isKm = lang === 'km';
  const [titleEn, titleKm, Icon] = TOOL_META[tool];

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="more-tool-title"
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:p-7"
      >
        <div className="mb-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400">
              <Icon className="h-5 w-5" />
            </div>
            <h2 id="more-tool-title" className="text-xl font-extrabold text-slate-900 dark:text-white">
              {isKm ? titleKm : titleEn}
            </h2>
          </div>
          <button type="button" onClick={onClose} className="btn-ghost !p-2" aria-label={isKm ? 'បិទ' : 'Close'}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <ToolContent tool={tool} isKm={isKm} />
        <p className="mt-5 border-t border-slate-100 pt-3 text-center text-[11px] text-slate-400 dark:border-slate-800">
          {isKm ? 'ឧបករណ៍នេះដំណើរការនៅលើឧបករណ៍របស់អ្នក។' : 'This tool works directly in your browser.'}
        </p>
      </section>
    </div>
  );
}
