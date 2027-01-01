export type ToolStatusLang = 'km' | 'en';

export interface ToolStatusDisabledCopy {
  title: string;
  message: string;
  ok: string;
  switchTool: string;
}

export interface ToolStatusOutOfCreditsCopy {
  title: string;
  message: string;
  topUp: string;
  close: string;
}

export interface ToolStatusDailyLimitCopy {
  title: string;
  message: string;
  ok: string;
  viewLimits: string;
}

export interface ToolStatusAiErrorCopy {
  title: string;
  message: string;
  retry: string;
  close: string;
}

export interface ToolStatusLocaleBundle {
  disabled: ToolStatusDisabledCopy;
  outOfCredits: ToolStatusOutOfCreditsCopy;
  dailyLimit: ToolStatusDailyLimitCopy;
  aiError: ToolStatusAiErrorCopy;
}

export const TOOL_STATUS_MESSAGES: Record<ToolStatusLang, ToolStatusLocaleBundle> = {
  km: {
    disabled: {
      title: 'មុខងារត្រូវបានផ្អាក',
      message: 'Admin បានបិទមុខងារនេះបណ្ដោះអាសន្ន។ (មិនកាត់ Credit)',
      ok: 'យល់ព្រម',
      switchTool: 'ប្ដូរ Tool',
    },
    outOfCredits: {
      title: 'Credit មិនគ្រប់គ្រាន់',
      message: 'Credit របស់អ្នកអស់ហើយ។ សូមបញ្ចូលបន្ថែមដើម្បីបន្តប្រើ។',
      topUp: 'បញ្ចូល Credit',
      close: 'បិទ',
    },
    dailyLimit: {
      title: 'គ្រប់កំណត់ប្រចាំថ្ងៃ',
      message: 'អ្នកបានប្រើ Tool នេះ {used}/{limit} ដងសម្រាប់ថ្ងៃនេះ។ សូមរង់ចាំថ្ងៃស្អែក។',
      ok: 'យល់ព្រម',
      viewLimits: 'មើលកំណត់',
    },
    aiError: {
      title: 'សេវា AI មានបញ្ហាបណ្ដោះអាសន្ន',
      message: 'ប្រព័ន្ធ AI មិនអាចឆ្លើយតបបានឥឡូវនេះទេ។ សូមព្យាយាមម្ដងទៀត។ (មិនកាត់ Credit)',
      retry: 'ព្យាយាមម្ដងទៀត',
      close: 'បិទ',
    },
  },
  en: {
    disabled: {
      title: 'Feature Paused',
      message: 'Admin temporarily disabled this feature. (No credits deducted)',
      ok: 'OK',
      switchTool: 'Switch Tool',
    },
    outOfCredits: {
      title: 'Out of Credits',
      message: 'You have run out of credits. Top up to continue.',
      topUp: 'Top Up Credits',
      close: 'Close',
    },
    dailyLimit: {
      title: 'Daily Limit Reached',
      message: 'You used this tool {used}/{limit} times today. Please try again tomorrow.',
      ok: 'OK',
      viewLimits: 'View Limits',
    },
    aiError: {
      title: 'AI Service Temporary Issue',
      message: 'The AI service cannot respond right now. Please try again. (No credits deducted)',
      retry: 'Try Again',
      close: 'Close',
    },
  },
};

export function toToolStatusDict(lang: ToolStatusLang): Record<string, string> {
  const bundle = TOOL_STATUS_MESSAGES[lang] ?? TOOL_STATUS_MESSAGES.km;
  return {
    'toolStatus.disabled.title': bundle.disabled.title,
    'toolStatus.disabled.message': bundle.disabled.message,
    'toolStatus.disabled.ok': bundle.disabled.ok,
    'toolStatus.disabled.switchTool': bundle.disabled.switchTool,
    'toolStatus.outOfCredits.title': bundle.outOfCredits.title,
    'toolStatus.outOfCredits.message': bundle.outOfCredits.message,
    'toolStatus.outOfCredits.topUp': bundle.outOfCredits.topUp,
    'toolStatus.outOfCredits.close': bundle.outOfCredits.close,
    'toolStatus.dailyLimit.title': bundle.dailyLimit.title,
    'toolStatus.dailyLimit.message': bundle.dailyLimit.message,
    'toolStatus.dailyLimit.ok': bundle.dailyLimit.ok,
    'toolStatus.dailyLimit.viewLimits': bundle.dailyLimit.viewLimits,
    'toolStatus.aiError.title': bundle.aiError.title,
    'toolStatus.aiError.message': bundle.aiError.message,
    'toolStatus.aiError.retry': bundle.aiError.retry,
    'toolStatus.aiError.close': bundle.aiError.close,
  };
}

export function getToolStatusBundle(lang: ToolStatusLang | string | null | undefined): ToolStatusLocaleBundle {
  return lang === 'en' ? TOOL_STATUS_MESSAGES.en : TOOL_STATUS_MESSAGES.km;
}

export function formatDailyLimitMessage(
  lang: ToolStatusLang | string | null | undefined,
  used: number,
  limit: number
): string {
  const template = getToolStatusBundle(lang).dailyLimit.message;
  return template
    .split('{used}')
    .join(String(Math.max(0, Math.round(used))))
    .split('{limit}')
    .join(String(Math.max(0, Math.round(limit))));
}
