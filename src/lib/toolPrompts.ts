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
        return [
          'សង្ខេបកំណត់ត្រាសំឡេងនេះជារបាយការណ៍ផ្លូវការ៖ "ថ្ងៃនេះក្រុមការងារបានពិភាក្សាអំពីគម្រោងកម្មវិធីសិក្សា EDU។ សេចក្តីសម្រេច៖ សុភាពនឹងបញ្ចប់ UI ថ្ងៃសុក្រ ហើយដារ៉ានឹងសាកល្បងប្រព័ន្ធ AI នៅថ្ងៃចន្ទ។"',
          'ដកស្រង់សេចក្តីសម្រេច និង Action Items ពីសំឡេងបាឋកថា៖ "សប្តាហ៍ក្រោយយើងនឹងមានប្រឡងពាក់កណ្តាលឆមាសលើមេរៀនទី ១ ដល់ទី ៤។ សិស្សត្រូវដាក់កិច្ចការ PDF មុនម៉ោង ៥ ល្ងាចថ្ងៃព្រហស្បតិ៍។"',
          'រៀបចំរបាយការណ៍សិក្សាសង្ខេបជាភាសាខ្មែរ និងអង់គ្លេសពីកំណត់ត្រាសំឡេង៖ "ការប្រជុំថ្ងៃនេះផ្តោតលើការបង្កើនល្បឿនគេហទំព័រ និងបន្ថែមមុខងារថតសំឡេងសម្រាប់សិស្ស។"',
          'បំប្លែងសំឡេងបង្រៀនរបស់គ្រូទៅជាចំណុចមេរៀនងាយទន្ទេញ៖ "រស្មីសំយោគមានពីរដំណាក់កាលសំខាន់ៗ គឺប្រតិកម្មពន្លឺ និងវដ្តកាល់វិន ដែលបំប្លែងពន្លឺព្រះអាទិត្យទៅជាថាមពលគីមី។"',
        ];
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
      return [
        'Summarize this voice note into an Executive Summary, Key Points, and Action Items: "Team standup: Sopheap will finish the mobile UI by Friday, Dara will verify AI audio transcription on Monday, and launch is scheduled for next Wednesday."',
        'Turn this lecture recording transcript into structured study notes: "Photosynthesis occurs in chloroplasts in two main stages: light-dependent reactions in thylakoids and the Calvin cycle in the stroma."',
        'Extract decisions, deadlines, and owners from this meeting note: "Budget approved for $1,200 cloud hosting. Marketing assets due May 15. Weekly review every Tuesday at 9 AM."',
        'Create a bilingual Khmer & English summary report from this class announcement: "Midterm covers Chapters 1 to 4. Submit your PDF project before Thursday 5 PM."',
      ];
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

export function formatFriendlyAiError(rawMessage: string, isKm: boolean): string {
  const upper = rawMessage.toUpperCase();

  if (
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

  if (upper.includes('PDF ATTACHMENTS REQUIRE GEMINI')) {
    return isKm
      ? 'ការអានឯកសារ PDF ផ្ទាល់តម្រូវឱ្យមាន GEMINI_API_KEY។ បើប្រើតែ OpenAI សូម Copy អត្ថបទ ឬថតរូបភាព (Screenshot) ភ្ជាប់ជំនួស។'
      : rawMessage;
  }

  if (
    upper.includes('RATE LIMIT') ||
    upper.includes('QUOTA') ||
    upper.includes('RESOURCE_EXHAUSTED')
  ) {
    const secMatch = rawMessage.match(/(\d+)\s*s/i);
    const waitEn = secMatch ? `~${secMatch[1]}s` : 'about 1 minute';
    const waitKm = secMatch ? `ប្រហែល ${secMatch[1]} វិនាទី` : 'ប្រហែល ១ នាទី';

    if (isKm) {
      return `កូតាប្រើប្រាស់ AI ដល់កម្រិតបណ្តោះអាសន្នហើយ (Rate Limit / Quota)។ សូមរង់ចាំ ${waitKm} រួចចុច «ព្យាយាមម្តងទៀត» ឬពិនិត្យ Billing/Quota នៅក្នុង Settings > Secrets។`;
    }
    return `AI rate limit or quota reached. Please wait ${waitEn} and click Retry, or check billing/quota in Settings > Secrets.`;
  }

  if (upper.includes('BILLING') || upper.includes('CREDITS')) {
    return isKm
      ? 'គណនី OpenAI API Key របស់អ្នកត្រូវការបន្ថែម Credits នៅលើ platform.openai.com > Billing ជាមុនសិន ទើបអាចបង្កើតរូបភាព ឬប្រើ OpenAI បាន (ហើយត្រូវចាំ ២-៥ នាទី ឬបង្កើត Key ថ្មីបើទើបបង់លុយ)។'
      : 'Your OpenAI API key needs billing credits added at platform.openai.com/settings/organization/billing before image requests can run.';
  }

  if (upper.includes('OPENAI_API_KEY') || upper.includes('OPENAI KEY')) {
    return isKm
      ? 'មិនទាន់បានភ្ជាប់ OPENAI_API_KEY ឬ Key មិនត្រឹមត្រូវ។ សូមពិនិត្យក្នុង Settings > Secrets (AI Studio) ឬ Environment Variables (Vercel) រួច Deploy ឡើងវិញ។'
      : 'OPENAI_API_KEY is missing or invalid. Please check Settings > Secrets or Vercel Environment Variables and redeploy.';
  }

  if (upper.includes('NOT CONFIGURED') || upper.includes('GEMINI_API_KEY')) {
    return isKm
      ? 'មិនទាន់បានភ្ជាប់ API Key ទេ។ សូមបញ្ចូល GEMINI_API_KEY ឬ OPENAI_API_KEY ក្នុង Settings > Secrets (ឬ Vercel Environment Variables) រួច Deploy ឡើងវិញ។'
      : rawMessage;
  }

  if (
    upper.includes('HIGH DEMAND') ||
    upper.includes('TEMPORARILY BUSY') ||
    upper.includes('SERVICE_UNAVAILABLE') ||
    upper.includes('HTTP 503') ||
    upper.includes('(503)')
  ) {
    return isKm
      ? 'ម៉ាស៊ីនមេ AI កំពុងមានអ្នកប្រើច្រើនបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច រួចចុច «ព្យាយាមម្តងទៀត»។'
      : rawMessage;
  }

  return rawMessage;
}
