import { formatDailyLimitMessage, getToolStatusBundle } from './toolStatusMessages.ts';

export function getToolStarterPrompts(slug: string, isKm: boolean): string[] {
  if (isKm) {
    switch (slug) {
      case 'ai-programming':
      case 'ai-coding-helper':
        return [
          'សរសេរកូដ HTML និង CSS បង្កើតកាតប្រវត្តិរូបស្អាតមួយ',
          'សរសេរ Function Python សម្រាប់បញ្ច្រាសអក្សរ និងពន្យល់ជំហាន',
          'សរសេរកូដ JavaScript បង្កើតម៉ាស៊ីនគិតលេខសាមញ្ញមួយ',
          'ជួយពិនិត្យ និងកែលម្អកូដរបស់ខ្ញុំឱ្យស្អាត និងលឿនជាងមុន',
        ];
      case 'ai-translator':
        return [
          'បកប្រែទៅជាភាសាខ្មែរ៖ "Education is the most powerful weapon to change the world."',
          'បកប្រែអត្ថបទខ្មែរទៅជាភាសាអង់គ្លេសផ្លូវការសម្រាប់ដាក់ពាក្យការងារ',
          'ពន្យល់ភាពខុសគ្នារវាងពាក្យ "Affect" និង "Effect" ជាភាសាខ្មែរ',
          'បកប្រែប្រយោគខាងក្រោមជាភាសាខ្មែរធម្មជាតិ និងងាយយល់',
        ];
      case 'ai-math-solver':
        return [
          'ដោះស្រាយសមីការ: 2x + 5 = 15 ដោយបង្ហាញជំហានលម្អិត',
          'គណនាដេរីវេនៃ f(x) = 3x² + 4x - 7 តាមជំហាន',
          'ពន្យល់ទ្រឹស្តីបទពីតាគ័រ ជាមួយឧទាហរណ៍ងាយយល់',
          'ដោះស្រាយប្រព័ន្ធសមីការ: x + y = 10 និង 2x - y = 5',
        ];
      case 'ai-research':
      case 'ai-doc-summarizer':
      case 'ai-pdf-reader':
        return [
          'សង្ខេបឯកសារ ឬរូបភាពដែលខ្ញុំភ្ជាប់ជាចំណុចសំខាន់ៗ',
          'រៀបចំគម្រោងស្រាវជ្រាវអំពីផលប៉ះពាល់នៃ AI ក្នុងការសិក្សា',
          'ដកស្រង់គំនិតសំខាន់ៗ និងពាក្យគន្លឹះពីអត្ថបទនេះ',
          'បង្កើតសំណួរស្រាវជ្រាវ ៥ ចំណុចសម្រាប់ប្រធានបទបច្ចេកវិទ្យា',
        ];
      case 'ai-voice-report':
        return [];
      case 'ai-quiz-generator':
      case 'ai-flashcards':
        return [
          'បង្កើតសំណួរប្រឡង ៥ សំណួរ អំពី HTML & CSS ព្រមទាំងចម្លើយ',
          'បង្កើត Flashcards ៦ សន្លឹក អំពីវាក្យសព្ទ IT សំខាន់ៗ',
          'បង្កើតលំហាត់គណិតវិទ្យា ៥ លំហាត់ កម្រិតមធ្យម ព្រមទាំងដំណោះស្រាយ',
          'បម្លែងកំណត់ត្រាមេរៀនរបស់ខ្ញុំទៅជាសំណួរត្រៀមប្រឡង',
        ];
      case 'ai-presentation':
        return [
          'បង្កើតស្លាយបទបង្ហាញ ៦ ស្លាយ អំពីសារៈសំខាន់នៃ AI ក្នុងការអប់រំ',
          'បង្កើតស្លាយបទបង្ហាញ ៥ ស្លាយ អំពីគម្រោងអាជីវកម្មឌីជីថលសម្រាប់សិស្ស',
          'បង្កើតស្លាយការពារនិក្ខេបបទ ៧ ស្លាយ ដែលមានលំដាប់ច្បាស់លាស់',
          'សង្ខេបអត្ថបទដែលខ្ញុំភ្ជាប់ទៅជាស្លាយបទបង្ហាញ ៥ ស្លាយ',
        ];
      case 'ai-image-generator':
      case 'ai-logo-generator':
        return [
          'រចនារូបភាពសិស្សកំពុងសិក្សាជាមួយបច្ចេកវិទ្យាទំនើប ពន្លឺស្អាត',
          'បង្កើតឡូហ្គោទំនើប និងសាមញ្ញសម្រាប់ក្លឹបបច្ចេកវិទ្យានិស្សិត EDU',
          'គូររូបភាពស្ថាបត្យកម្មខ្មែរទំនើបលាយបុរាណពេលថ្ងៃលិច កម្រិត 4K',
          'រចនារូបភាពវិទ្យាសាស្ត្រអំពីប្រព័ន្ធព្រះអាទិត្យសម្រាប់បទបង្ហាញ',
        ];
      default:
        return [
          'ជួយពន្យល់គំនិតសំខាន់ៗអំពីប្រធានបទនេះឱ្យមានលំដាប់ស្អាត',
          'បង្កើតគំរូការងារ និងជំហានអនុវត្តជាក់ស្តែងសម្រាប់សិស្ស',
          'ពិនិត្យ និងកែលម្អអត្ថបទ ឬកិច្ចការដែលខ្ញុំភ្ជាប់មកជាមួយ',
          'សង្ខេបខ្លឹមសារមេរៀននេះជាចំណុចងាយចងចាំ',
        ];
    }
  }

  switch (slug) {
    case 'ai-programming':
    case 'ai-coding-helper':
      return [
        'Build a clean responsive HTML & CSS student profile card',
        'Write a Python function to reverse a string with edge cases',
        'Create a simple JavaScript counter you can preview live',
        'Review my attached code or screenshot and suggest fixes',
      ];
    case 'ai-translator':
      return [
        'Translate to natural Khmer: "Learning with AI makes studying faster."',
        'Translate a formal cover letter from Khmer to professional English',
        'Compare the meaning of two similar English academic phrases in Khmer',
        'Polish my bilingual paragraph for clarity and natural tone',
      ];
    case 'ai-math-solver':
      return [
        'Solve 2x + 5 = 15 step by step',
        'Find the derivative of f(x) = 3x² + 4x - 7 clearly',
        'Explain the Pythagorean theorem with a worked example',
        'Solve the attached math problem image step by step',
      ];
    case 'ai-research':
    case 'ai-doc-summarizer':
    case 'ai-pdf-reader':
      return [
        'Summarize the attached PDF or notes into key takeaways',
        'Create a structured research outline on AI in education',
        'Extract key definitions, themes, and questions from this text',
        'Compare pros and cons of two study approaches in a clean summary',
      ];
    case 'ai-voice-report':
      return [];
    case 'ai-quiz-generator':
    case 'ai-flashcards':
      return [
        'Generate a 5-question multiple choice quiz on web basics with answers',
        'Turn my study topic into 6 clean Q&A flashcards',
        'Create a quick practice test from the file I attached',
        'Generate intermediate JavaScript practice questions with explanations',
      ];
    case 'ai-presentation':
      return [
        'Create a 6-slide presentation on Artificial Intelligence in Education',
        'Build a 5-slide student startup pitch deck with speaker notes',
        'Design a 7-slide thesis defense structure for a computer science project',
        'Turn my attached notes into a clean 5-slide visual presentation',
      ];
    case 'ai-image-generator':
    case 'ai-logo-generator':
      return [
        'A futuristic library filled with glowing holographic study screens, cinematic lighting',
        'Minimalist modern geometric logo for a student tech club called EDU',
        'Clean scientific illustration of plant photosynthesis for a classroom slide',
        'Warm studio illustration of university students collaborating on laptops',
      ];
    default:
      return [
        'Break down this topic into clear headings and bullet points',
        'Give me a practical step-by-step example I can follow today',
        'Review and improve the document or image I attached',
        'Summarize the main concepts into an easy study guide',
      ];
  }
}

function detectAiProviderFromError(
  upper: string,
  meta?: unknown
): 'anthropic' | 'openai' | 'gemini' | undefined {
  const metaCode =
    meta && typeof meta === 'object' && 'code' in meta && typeof (meta as { code?: unknown }).code === 'string'
      ? (meta as { code: string }).code.toUpperCase()
      : '';
  const metaEngine =
    meta && typeof meta === 'object' && 'engine' in meta && typeof (meta as { engine?: unknown }).engine === 'string'
      ? (meta as { engine: string }).engine.toLowerCase()
      : '';

  if (
    metaEngine === 'anthropic' ||
    metaCode.startsWith('ANTHROPIC_') ||
    upper.includes('ANTHROPIC') ||
    upper.includes('CLAUDE')
  ) {
    return 'anthropic';
  }
  if (
    metaEngine === 'openai' ||
    metaCode.startsWith('OPENAI_') ||
    upper.includes('OPENAI')
  ) {
    return 'openai';
  }
  if (
    metaEngine === 'gemini' ||
    metaCode.startsWith('GEMINI_') ||
    upper.includes('GEMINI')
  ) {
    return 'gemini';
  }
  return undefined;
}

export function formatFriendlyAiError(
  rawMessage: string,
  isKm: boolean,
  meta?: { code?: string; engine?: string } | unknown
): string {
  const upper = rawMessage.toUpperCase();
  const metaCode =
    meta && typeof meta === 'object' && 'code' in meta && typeof (meta as { code?: unknown }).code === 'string'
      ? (meta as { code: string }).code.toUpperCase()
      : '';
  const provider = detectAiProviderFromError(`${upper} ${metaCode}`, meta);
  const providerKm =
    provider === 'anthropic'
      ? 'Claude (Cloud)'
      : provider === 'openai'
        ? 'OpenAI'
        : provider === 'gemini'
          ? 'Gemini'
          : '';
  const providerEn =
    provider === 'anthropic'
      ? 'Claude (Anthropic)'
      : provider === 'openai'
        ? 'OpenAI'
        : provider === 'gemini'
          ? 'Gemini'
          : '';

  const statusCopy = getToolStatusBundle(isKm ? 'km' : 'en');

  if (
    metaCode === 'TOOL_DISABLED' ||
    upper.includes('TOOL_DISABLED') ||
    upper.includes('CURRENTLY DISABLED BY THE ADMINISTRATOR')
  ) {
    return statusCopy.disabled.message;
  }

  if (metaCode === 'INSUFFICIENT_CREDIT' || upper.includes('INSUFFICIENT_CREDIT')) {
    return statusCopy.outOfCredits.message;
  }

  if (metaCode === 'AUTH_REQUIRED' || upper.includes('AUTH_REQUIRED')) {
    return isKm
      ? 'សូមចូលគណនីជាមុនសិន ទើបអាចប្រើឧបករណ៍ Pro និងគិត Credit បាន។'
      : 'Please sign in to use Pro AI tools and credits.';
  }

  if (
    metaCode === 'DAILY_LIMIT_REACHED' ||
    upper.includes('DAILY_LIMIT_REACHED') ||
    upper.includes('DAILY USAGE LIMIT')
  ) {
    const used =
      meta && typeof meta === 'object' && 'used' in meta && typeof (meta as { used?: unknown }).used === 'number'
        ? (meta as { used: number }).used
        : 0;
    const limit =
      meta && typeof meta === 'object' && 'limit' in meta && typeof (meta as { limit?: unknown }).limit === 'number'
        ? (meta as { limit: number }).limit
        : 0;
    if (limit > 0) {
      return formatDailyLimitMessage(isKm ? 'km' : 'en', used, limit);
    }
    return isKm
      ? 'អ្នកបានប្រើ Tool នេះគ្រប់កំណត់សម្រាប់ថ្ងៃនេះហើយ។ សូមរង់ចាំថ្ងៃស្អែក។'
      : 'You have reached your daily limit for this tool today. Please try again tomorrow.';
  }

  if (
    metaCode === 'OPENAI_ORG_VERIFICATION_REQUIRED' ||
    upper.includes('VERIFY ORGANIZATION') ||
    upper.includes('ORGANIZATION VERIFICATION') ||
    upper.includes('MUST BE VERIFIED') ||
    upper.includes('DO NOT HAVE ACCESS TO MODEL') ||
    upper.includes('DOES NOT HAVE ACCESS TO MODEL') ||
    (upper.includes('GPT-IMAGE-1') &&
      (upper.includes('DOES NOT EXIST') || upper.includes('DO NOT HAVE ACCESS')))
  ) {
    return isKm
      ? 'OpenAI បដិសេធសិទ្ធិ (403) សម្រាប់ gpt-image-1។ ប្រសិនបើអ្នកបានផ្ទៀងផ្ទាត់អត្តសញ្ញាណ (Approved) និងបន្ថែម $5 Credits រួចហើយ សូមចូល platform.openai.com/api-keys បង្កើត «API Key ថ្មី» នៅក្នុង Verified Organization រួចយក Key ថ្មីមកជំនួសក្នុង Settings > Secrets (AI Studio) និង Vercel Environment Variables (រួច Redeploy) និងពិនិត្យ Project > Limits ឱ្យប្រាកដថា gpt-image-1 បើកដំណើរការ។ (នៅ Photo Studio អ្នកនៅតែអាចប្រើ «ផ្តាច់ Background ដោយ AI» និងប្តូរពណ៌/ឈុតបានធម្មតា!)'
      : 'OpenAI returned 403 access denied for gpt-image-1. If you already completed Verify Organization (Approved) and added $5 credits, generate a fresh API key at platform.openai.com/api-keys inside your verified organization, replace OPENAI_API_KEY in AI Studio Secrets & Vercel Environment Variables (then redeploy), and verify Project > Limits allows gpt-image-1. On-device AI Background Removal and studio templates still work right now!';
  }

  if (upper.includes('ENDPOINT IS UNAVAILABLE')) {
    return isKm
      ? 'មិនអាចភ្ជាប់ទៅ API ម៉ាស៊ីនមេនៅលើ Preview នេះបានទេ។ សូម Refresh ទំព័រ ឬពិនិត្យការកំណត់ Server Deployment។'
      : rawMessage;
  }

  if (
    metaCode === 'NO_AI_ENGINE_ENABLED' ||
    upper.includes('NO_AI_ENGINE_ENABLED') ||
    upper.includes('NO AI ENGINE IS CURRENTLY ENABLED')
  ) {
    return isKm
      ? 'មិនទាន់មានម៉ាស៊ីន AI ណាមួយត្រូវបានបើកដំណើរការទេ។ សូមចូលទៅកាន់ Admin Dashboard > ការកំណត់ AI ដើម្បីបើក Gemini, OpenAI ឬ Claude។'
      : 'No AI engine is currently enabled. Please enable Gemini, OpenAI, or Claude in Admin Settings.';
  }

  if (
    metaCode === 'PDF_REQUIRES_VISION_ENGINE' ||
    upper.includes('PDF_REQUIRES_VISION_ENGINE') ||
    upper.includes('PDF ATTACHMENTS REQUIRE GEMINI')
  ) {
    return isKm
      ? 'ការអានឯកសារ PDF ផ្ទាល់តម្រូវឱ្យបើកប្រើ Gemini ឬ Claude ក្នុង Admin Settings។ បើប្រើតែ OpenAI សូម Copy អត្ថបទ ឬថតរូបភាព (Screenshot) ភ្ជាប់ជំនួស។'
      : 'PDF attachments require Gemini or Claude to be configured and enabled in Admin Settings.';
  }

  if (
    metaCode === 'ANTHROPIC_OVERLOADED' ||
    upper.includes('ANTHROPIC_OVERLOADED') ||
    upper.includes('CLAUDE API IS TEMPORARILY BUSY') ||
    (provider === 'anthropic' && (upper.includes('OVERLOADED') || upper.includes('HIGH DEMAND') || upper.includes('TEMPORARILY BUSY')))
  ) {
    return isKm
      ? 'ម៉ាស៊ីនមេ «Claude (Cloud)» កំពុងមមាញឹកបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច រួចចុច «ព្យាយាមម្តងទៀត»។'
      : 'Claude (Anthropic) API is temporarily busy. Please wait a moment and try again.';
  }

  if (
    metaCode === 'ANTHROPIC_API_KEY_MISSING' ||
    metaCode === 'ANTHROPIC_KEY_INVALID' ||
    upper.includes('ANTHROPIC_API_KEY') ||
    upper.includes('ANTHROPIC_KEY_INVALID') ||
    (provider === 'anthropic' && (upper.includes('KEY') || upper.includes('PERMISSION_DENIED')))
  ) {
    return isKm
      ? 'មិនទាន់បានភ្ជាប់ ANTHROPIC_API_KEY ឬ API Key របស់ «Claude (Cloud)» មិនត្រឹមត្រូវ។ សូមពិនិត្យ Settings > Secrets ឬ Environment Variables នៅលើម៉ាស៊ីនមេ រួច Deploy ឡើងវិញ។'
      : 'ANTHROPIC_API_KEY is missing or invalid for Claude (Anthropic). Please check Settings > Secrets or server Environment Variables and redeploy.';
  }

  if (
    metaCode === 'ANTHROPIC_BILLING_REQUIRED' ||
    upper.includes('ANTHROPIC_BILLING_REQUIRED') ||
    upper.includes('CREDIT BALANCE') ||
    (provider === 'anthropic' && (upper.includes('BILLING') || upper.includes('CREDITS')))
  ) {
    return isKm
      ? 'គណនី «Claude (Cloud)» (Anthropic) ត្រូវការបន្ថែម Credits ជាមុនសិននៅ console.anthropic.com (Plans & Billing) ទើបអាចដំណើរការបាន។'
      : 'Your Claude (Anthropic) API account needs billing credits at console.anthropic.com to run this request.';
  }

  if (
    metaCode === 'OPENAI_BILLING_REQUIRED' ||
    upper.includes('OPENAI_BILLING_REQUIRED') ||
    (provider === 'openai' && (upper.includes('BILLING') || upper.includes('CREDITS') || upper.includes('INSUFFICIENT_QUOTA')))
  ) {
    return isKm
      ? 'គណនី «OpenAI» ត្រូវការបន្ថែម Credits ជាមុនសិននៅ platform.openai.com/settings/organization/billing ទើបអាចដំណើរការបាន។'
      : 'Your OpenAI API account needs billing credits at platform.openai.com to run this request.';
  }

  if (
    metaCode === 'EMPTY_RESPONSE' ||
    metaCode === 'ANTHROPIC_EMPTY' ||
    metaCode === 'OPENAI_EMPTY' ||
    metaCode === 'GEMINI_EMPTY' ||
    upper.includes('RETURNED AN EMPTY') ||
    upper.includes('RETURNED NO TEXT') ||
    upper.includes('EMPTY STREAM') ||
    upper === 'EMPTY_RESPONSE'
  ) {
    if (provider) {
      return isKm
        ? `ម៉ាស៊ីន «${providerKm}» មិនបានផ្ញើចម្លើយត្រឡប់មកវិញទេ។ សូមចុច «ព្យាយាមម្តងទៀត» ឬពិនិត្យ API Key និង Credits របស់ ${providerKm}។`
        : `${providerEn} returned an empty response. Please click Retry or verify your ${providerEn} API key and credits.`;
    }
    return isKm
      ? 'ម៉ាស៊ីន AI មិនបានផ្ញើចម្លើយត្រឡប់មកវិញទេ។ សូមចុច «ព្យាយាមម្តងទៀត» ឬពិនិត្យ API Key របស់ម៉ាស៊ីនដែលបានបើក។'
      : 'The AI engine returned an empty response. Please click Retry or verify the active engine API key.';
  }

  if (
    metaCode === 'ANTHROPIC_RATE_LIMIT' ||
    metaCode === 'OPENAI_RATE_LIMIT' ||
    metaCode === 'RESOURCE_EXHAUSTED' ||
    upper.includes('RATE LIMIT') ||
    upper.includes('QUOTA') ||
    upper.includes('RESOURCE_EXHAUSTED')
  ) {
    const secMatch = rawMessage.match(/(\d+)\s*s/i);
    const waitEn = secMatch ? `~${secMatch[1]}s` : 'about 1 minute';
    const waitKm = secMatch ? `ប្រហែល ${secMatch[1]} វិនាទី` : 'ប្រហែល ១ នាទី';

    if (isKm) {
      return provider
        ? `កូតាប្រើប្រាស់របស់ «${providerKm}» ដល់កម្រិតបណ្តោះអាសន្នហើយ (Rate Limit / Quota)។ សូមរង់ចាំ ${waitKm} រួចចុច «ព្យាយាមម្តងទៀត» ឬពិនិត្យ Billing/Quota របស់ ${providerKm} នៅក្នុង Settings > Secrets។`
        : `កូតាប្រើប្រាស់ AI ដល់កម្រិតបណ្តោះអាសន្នហើយ (Rate Limit / Quota)។ សូមរង់ចាំ ${waitKm} រួចចុច «ព្យាយាមម្តងទៀត» ឬពិនិត្យ Billing/Quota នៅក្នុង Settings > Secrets។`;
    }
    return provider
      ? `${providerEn} rate limit or quota reached. Please wait ${waitEn} and click Retry, or check ${providerEn} billing/quota in Settings > Secrets.`
      : `AI rate limit or quota reached. Please wait ${waitEn} and click Retry, or check billing/quota in Settings > Secrets.`;
  }

  if (upper.includes('BILLING') || upper.includes('CREDITS')) {
    return isKm
      ? provider
        ? `គណនី «${providerKm}» ត្រូវការបន្ថែម Credits នៅលើ Billing Dashboard ជាមុនសិន ទើបអាចដំណើរការបាន។`
        : 'គណនី API Key ត្រូវការបន្ថែម Credits នៅលើ Billing Dashboard ជាមុនសិន ទើបអាចដំណើរការបាន។'
      : provider
        ? `Your ${providerEn} API key needs billing credits added before requests can run.`
        : 'Your AI API key needs billing credits added before requests can run.';
  }

  if (
    metaCode === 'OPENAI_API_KEY_MISSING' ||
    metaCode === 'OPENAI_KEY_INVALID' ||
    upper.includes('OPENAI_API_KEY') ||
    upper.includes('OPENAI KEY') ||
    (provider === 'openai' && (upper.includes('KEY') || upper.includes('PERMISSION_DENIED')))
  ) {
    return isKm
      ? 'មិនទាន់បានភ្ជាប់ OPENAI_API_KEY ឬ Key របស់ «OpenAI» មិនត្រឹមត្រូវ។ សូមពិនិត្យក្នុង Settings > Secrets (AI Studio) ឬ Environment Variables (Vercel) រួច Deploy ឡើងវិញ។'
      : 'OPENAI_API_KEY is missing or invalid for OpenAI. Please check Settings > Secrets or Vercel Environment Variables and redeploy.';
  }

  if (
    metaCode === 'GEMINI_API_KEY_MISSING' ||
    metaCode === 'API_KEY_INVALID' ||
    upper.includes('NOT CONFIGURED') ||
    upper.includes('GEMINI_API_KEY') ||
    (provider === 'gemini' && (upper.includes('KEY') || upper.includes('PERMISSION_DENIED')))
  ) {
    if (provider === 'gemini') {
      return isKm
        ? 'API Key របស់ «Gemini» មិនទាន់បានភ្ជាប់ ឬមិនត្រឹមត្រូវ។ សូមពិនិត្យ GEMINI_API_KEY ក្នុង Settings > Secrets ឬ Environment Variables។'
        : rawMessage;
    }
    return isKm
      ? 'មិនទាន់បានភ្ជាប់ API Key ទេ។ សូមបញ្ចូល GEMINI_API_KEY, OPENAI_API_KEY ឬ ANTHROPIC_API_KEY ក្នុង Environment Variables រួច Deploy ឡើងវិញ។'
      : rawMessage;
  }

  if (
    metaCode.endsWith('_TIMEOUT') ||
    upper.includes('504') ||
    upper.includes('TIMED OUT') ||
    upper.includes('GATEWAY TIMEOUT')
  ) {
    return isKm
      ? provider
        ? `ការភ្ជាប់ទៅ «${providerKm}» ចំណាយពេលយូរពេក (Timeout)។ សូមសាកល្បងសួរខ្លីៗជាងនេះ ឬចុច «ព្យាយាមម្តងទៀត»។`
        : 'ការភ្ជាប់ទៅ AI ចំណាយពេលយូរពេក (Timeout)។ សូមសាកល្បងសួរខ្លីៗជាងនេះ ឬចុច «ព្យាយាមម្តងទៀត»។'
      : provider
        ? `The ${providerEn} request timed out over the network. Please try a shorter prompt or click Retry.`
        : 'The AI request timed out over the network. Please try a shorter prompt or click Retry.';
  }

  if (
    metaCode === 'SERVICE_UNAVAILABLE' ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('TEMPORARILY BUSY') ||
    upper.includes('SERVICE_UNAVAILABLE') ||
    upper.includes('OVERLOADED') ||
    upper.includes('HTTP 503') ||
    upper.includes('(503)')
  ) {
    return isKm
      ? provider
        ? `ម៉ាស៊ីនមេ «${providerKm}» កំពុងមានអ្នកប្រើច្រើនបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច រួចចុច «ព្យាយាមម្តងទៀត»។`
        : 'ម៉ាស៊ីនមេ AI កំពុងមានអ្នកប្រើច្រើនបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច រួចចុច «ព្យាយាមម្តងទៀត»។'
      : provider
        ? `${providerEn} server is temporarily busy due to high demand. Please wait a moment and try again.`
        : rawMessage;
  }

  if (upper.includes('REQUEST FAILED (500)') || upper.includes('INTERNAL_ERROR') || upper.includes('(500)')) {
    return isKm
      ? provider
        ? `ម៉ាស៊ីនមេ «${providerKm}» ជួបបញ្ហាបណ្តោះអាសន្ន (500)។ សូមចុច «ព្យាយាមម្តងទៀត» ឬពិនិត្យ API Key របស់ ${providerKm}។`
        : 'ម៉ាស៊ីនមេ AI ជួបបញ្ហាបណ្តោះអាសន្ន (500)។ សូមចុច «ព្យាយាមម្តងទៀត» ឬពិនិត្យការភ្ជាប់ API Keys នៅលើម៉ាស៊ីនមេ។'
      : provider
        ? `${providerEn} encountered a temporary server error (500). Please click Retry or verify your ${providerEn} API key.`
        : 'The AI server encountered a temporary error (500). Please click Retry or verify your server API configuration.';
  }

  if (provider && !upper.includes('CLAUDE') && !upper.includes('ANTHROPIC') && !upper.includes('OPENAI') && !upper.includes('GEMINI')) {
    return `[${isKm ? providerKm : providerEn}] ${rawMessage}`;
  }

  return rawMessage;
}
