import type { Session, AuthChangeEvent } from '@supabase/supabase-js';
import type {
  AITool,
  Favorite,
  Profile,
  Purchase,
  Resource,
  SiteContentRow,
  SiteStats,
  Testimonial,
  UsageLog,
} from './supabase';
import { isSubscriptionExpired } from './subscriptionEngine';

const STORAGE_KEY = 'edu_mock_db_v1';
const SESSION_KEY = 'edu_mock_session_v1';

interface MockUserRecord {
  id: string;
  email: string;
  password: string;
}

interface UserMemoryRecord {
  id: string;
  user_id: string;
  tool_slug: string;
  messages: unknown[];
  updated_at: string;
}

interface MockDatabase {
  users: MockUserRecord[];
  profiles: Profile[];
  ai_tools: AITool[];
  resources: Resource[];
  favorites: Favorite[];
  usage_logs: UsageLog[];
  purchases: Purchase[];
  testimonials: Testimonial[];
  site_content: SiteContentRow[];
  edu_user_memories: UserMemoryRecord[];
  admin_code: string;
}

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const now = () => new Date().toISOString();

function createInitialDb(): MockDatabase {
  const baseTime = '2026-07-22T08:00:00.000Z';

  const ai_tools: AITool[] = [
    { id: 'tool-1', name: 'AI Writing', slug: 'ai-writing', description: 'Generate essays, articles, and creative content with AI.', icon: 'PenLine', category: 'Writing', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.7, reviews_count: 320, created_at: baseTime },
    { id: 'tool-2', name: 'AI Translator', slug: 'ai-translator', description: 'Translate text between dozens of languages instantly.', icon: 'Languages', category: 'Language', is_pro: false, usage_limit_free: 15, price: 0, rating: 4.6, reviews_count: 210, created_at: baseTime },
    { id: 'tool-3', name: 'AI Grammar Checker', slug: 'ai-grammar-checker', description: 'Fix grammar, spelling, and style in your writing.', icon: 'SpellCheck', category: 'Writing', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.8, reviews_count: 410, created_at: baseTime },
    { id: 'tool-4', name: 'AI PDF Reader', slug: 'ai-pdf-reader', description: 'Extract and understand content from PDF documents.', icon: 'FileText', category: 'Documents', is_pro: true, usage_limit_free: 3, price: 4.99, rating: 4.5, reviews_count: 150, created_at: baseTime },
    { id: 'tool-5', name: 'AI Document Summarizer', slug: 'ai-doc-summarizer', description: 'Summarize long documents into key points.', icon: 'ScrollText', category: 'Documents', is_pro: true, usage_limit_free: 3, price: 4.99, rating: 4.6, reviews_count: 180, created_at: baseTime },
    { id: 'tool-6', name: 'AI Image Generator', slug: 'ai-image-generator', description: 'Create stunning images from text prompts.', icon: 'Image', category: 'Creative', is_pro: true, usage_limit_free: 2, price: 5.99, rating: 4.4, reviews_count: 260, created_at: baseTime },
    { id: 'tool-7', name: 'AI Logo Generator', slug: 'ai-logo-generator', description: 'Design professional logos in seconds.', icon: 'Palette', category: 'Creative', is_pro: true, usage_limit_free: 2, price: 5.99, rating: 4.3, reviews_count: 120, created_at: baseTime },
    { id: 'tool-8', name: 'AI Presentation Generator', slug: 'ai-presentation', description: 'Build slide decks from a topic outline.', icon: 'Presentation', category: 'Creative', is_pro: true, usage_limit_free: 2, price: 5.99, rating: 4.5, reviews_count: 90, created_at: baseTime },
    { id: 'tool-9', name: 'CV Builder', slug: 'ai-resume-builder', description: 'Create a clean, print-ready A4 CV for free without AI.', icon: 'Briefcase', category: 'Career', is_pro: false, usage_limit_free: 0, price: 0, rating: 4.7, reviews_count: 300, created_at: baseTime },
    { id: 'tool-10', name: 'AI Programming Assistant', slug: 'ai-programming', description: 'Get help writing and debugging code.', icon: 'Code2', category: 'Coding', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.9, reviews_count: 820, created_at: baseTime },
    { id: 'tool-11', name: 'AI Coding Helper', slug: 'ai-coding-helper', description: 'Explain snippets and suggest improvements.', icon: 'Braces', category: 'Coding', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.8, reviews_count: 540, created_at: baseTime },
    { id: 'tool-12', name: 'AI Chat Assistant', slug: 'ai-chat', description: 'Conversational AI for any question.', icon: 'MessageSquare', category: 'Assistant', is_pro: false, usage_limit_free: 20, price: 0, rating: 4.8, reviews_count: 1200, created_at: baseTime },
    { id: 'tool-13', name: 'AI Research Assistant', slug: 'ai-research', description: 'Find and organize research sources.', icon: 'Search', category: 'Research', is_pro: true, usage_limit_free: 3, price: 4.99, rating: 4.5, reviews_count: 140, created_at: baseTime },
    { id: 'tool-14', name: 'AI Math Solver', slug: 'ai-math-solver', description: 'Solve equations and explain steps.', icon: 'Calculator', category: 'Study', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.7, reviews_count: 610, created_at: baseTime },
    { id: 'tool-15', name: 'AI Quiz Generator', slug: 'ai-quiz-generator', description: 'Create quizzes from any topic.', icon: 'ListChecks', category: 'Study', is_pro: false, usage_limit_free: 8, price: 0, rating: 4.6, reviews_count: 230, created_at: baseTime },
    { id: 'tool-16', name: 'AI Flashcard Generator', slug: 'ai-flashcards', description: 'Turn notes into study flashcards.', icon: 'Layers', category: 'Study', is_pro: false, usage_limit_free: 8, price: 0, rating: 4.5, reviews_count: 190, created_at: baseTime },
    { id: 'tool-17', name: 'AI Voice Report Summarizer', slug: 'ai-voice-report', description: 'Record or upload voice audio to transcribe and summarize into clean structured reports.', icon: 'Mic', category: 'Audio', is_pro: false, usage_limit_free: 10, price: 0, rating: 4.9, reviews_count: 145, created_at: baseTime },
    { id: 'tool-18', name: '4x6 AI Photo Studio', slug: 'photo-studio', description: 'Create 4x6 ID photos with AI background removal, outfits, eyeglasses, and print sheets.', icon: 'Camera', category: 'Photo', is_pro: true, usage_limit_free: 0, price: 0.05, rating: 4.9, reviews_count: 290, created_at: baseTime },
  ];

  const resources: Resource[] = [
    { id: 'res-1', name: 'Introduction to Python', description: 'Learn the fundamentals of Python programming.', type: 'course', category: 'Programming', image_url: 'https://images.pexels.com/photos/1181271/pexels-photo-1181271.jpeg?auto=compress&cs=tinysrgb&w=600', content_url: null, is_premium: false, rating: 4.8, created_at: baseTime },
    { id: 'res-2', name: 'Data Science Essentials', description: 'Master the basics of data analysis and visualization.', type: 'course', category: 'Data Science', image_url: 'https://images.pexels.com/photos/5905702/pexels-photo-5905702.jpeg?auto=compress&cs=tinysrgb&w=600', content_url: null, is_premium: true, rating: 4.7, created_at: baseTime },
    { id: 'res-3', name: 'Calculus Made Easy', description: 'A clear introduction to differential and integral calculus.', type: 'ebook', category: 'Mathematics', image_url: 'https://images.pexels.com/photos/6386075/pexels-photo-6386075.jpeg?auto=compress&cs=tinysrgb&w=600', content_url: null, is_premium: false, rating: 4.6, created_at: baseTime },
    { id: 'res-4', name: 'Web Development Bootcamp', description: 'Build modern websites from scratch.', type: 'video', category: 'Programming', image_url: 'https://images.pexels.com/photos/270404/pexels-photo-270404.jpeg?auto=compress&cs=tinysrgb&w=600', content_url: null, is_premium: true, rating: 4.9, created_at: baseTime },
    { id: 'res-5', name: 'Essay Writing Masterclass', description: 'Improve your academic writing skills.', type: 'tutorial', category: 'Writing', image_url: 'https://images.pexels.com/photos/261909/pexels-photo-261909.jpeg?auto=compress&cs=tinysrgb&w=600', content_url: null, is_premium: false, rating: 4.5, created_at: baseTime },
    { id: 'res-6', name: 'Physics Practice Set', description: '100 problems with step-by-step solutions.', type: 'exercise', category: 'Science', image_url: 'https://images.pexels.com/photos/60022/pexels-photo-60022.jpeg?auto=compress&cs=tinysrgb&w=600', content_url: null, is_premium: false, rating: 4.4, created_at: baseTime },
    { id: 'res-7', name: 'Machine Learning Notes', description: 'Comprehensive ML theory document.', type: 'document', category: 'Data Science', image_url: 'https://images.pexels.com/photos/8386440/pexels-photo-8386440.jpeg?auto=compress&cs=tinysrgb&w=600', content_url: null, is_premium: true, rating: 4.7, created_at: baseTime },
    { id: 'res-8', name: 'English Grammar Handbook', description: 'Complete reference for English grammar rules.', type: 'ebook', category: 'Language', image_url: 'https://images.pexels.com/photos/256541/pexels-photo-256541.jpeg?auto=compress&cs=tinysrgb&w=600', content_url: null, is_premium: false, rating: 4.6, created_at: baseTime },
  ];

  const testimonials: Testimonial[] = [
    {
      id: 'test-1',
      name: 'Kean Sinuon',
      role: 'IT Student · Full-Stack & Cloud',
      role_km: 'និស្សិត IT · Full-Stack & Cloud',
      avatar_url: null,
      text: 'Architecting fast learning tools, student workflows, and seamless AI study assistants.',
      text_km: 'រចនាស្ថាបត្យកម្មឧបករណ៍សិក្សា ប្រព័ន្ធការងារសិស្ស និងជំនួយការសិក្សា AI យ៉ាងរលូន។',
      rating: 5,
      created_at: baseTime,
    },
    {
      id: 'test-2',
      name: 'Mr. Ren Seang Houy',
      role: 'UI/UX Design Student · Product Design',
      role_km: 'និស្សិត UI/UX Design · រចនាផលិតផល',
      avatar_url: null,
      text: 'Designing clean, modern web app interfaces and accessible experiences for Khmer and English learners.',
      text_km: 'រចនាផ្ទៃកម្មវិធី Web App ទំនើប ស្អាត និងងាយស្រួលប្រើប្រាស់សម្រាប់អ្នកសិក្សាខ្មែរ និងអង់គ្លេស។',
      rating: 5,
      created_at: baseTime,
    },
    {
      id: 'test-3',
      name: 'Mr. khouv Chvea',
      role: 'Computer Science Student · Core Developer',
      role_km: 'និស្សិតវិទ្យាសាស្ត្រកុំព្យូទ័រ · អ្នកអភិវឌ្ឍន៍ស្នូល',
      avatar_url: null,
      text: 'Building reliable core systems, AI integrations, and responsive platform architecture for EDU.',
      text_km: 'អភិវឌ្ឍប្រព័ន្ធស្នូល ការតភ្ជាប់បច្ចេកវិទ្យា AI និងរចនាសម្ព័ន្ធវេទិកា EDU ឱ្យដើរលឿន និងមានស្ថេរភាព។',
      rating: 5,
      created_at: baseTime,
    },
  ];

  const contentEntries: Array<[string, string, string, string]> = [
    ['hero', 'badge', 'AI-powered education for everyone', 'អប់រំដោយ AI សម្រាប់ទាំងអស់គ្នា'],
    ['hero', 'title', 'Learn smarter with', 'រៀនឱ្យឆ្លាតជាមួយ'],
    ['hero', 'title.highlight', 'AI-powered tools', 'ឧបករណ៍ដែលដំណើរការដោយ AI'],
    ['hero', 'subtitle', 'Access 16+ AI tools, thousands of educational resources, and a personal AI assistant — all in one platform built for students.', 'ចូលប្រើឧបករណ៍ AI ជាង ១៦ ប្រភេទ ធនធានអប់រំជាច្រើន និងជំនួយការ AI ផ្ទាល់ខ្លួន — ទាំងអស់ក្នុងវេទិកាមួយដែលបង្កើតសម្រាប់សិស្ស។'],
    ['hero', 'search.placeholder', 'Search tools, resources, courses...', 'ស្វែងរកឧបករណ៍ ធនធាន វគ្គសិក្សា...'],
    ['hero', 'search.button', 'Search', 'ស្វែងរក'],
    ['hero', 'cta.primary', 'Explore AI Tools', 'ស្វែងរកឧបករណ៍ AI'],
    ['hero', 'cta.secondary', 'Browse Resources', 'មើលធនធាន'],
    ['stats', 'tools', 'AI Tools', 'ឧបករណ៍ AI'],
    ['stats', 'resources', 'Resources', 'ធនធាន'],
    ['stats', 'students', 'Students', 'សិស្ស'],
    ['stats', 'countries', 'Countries', 'ប្រទេស'],
    ['features', 'title', 'Why choose EDU?', 'ហេតុអ្វីជ្រើសរើស EDU?'],
    ['features', 'desc', 'Everything you need to learn faster and smarter', 'អ្វីៗទាំងអស់ដែលអ្នកត្រូវការដើម្បីរៀនលឿន និងឆ្លាតជាងមុន'],
    ['features', 'aiLearning.title', 'AI-Powered Learning', 'ការរៀនដោយ AI'],
    ['features', 'aiLearning.desc', '16+ specialized AI tools to help you study, write, code, and research.', 'ឧបករណ៍ AI ជាង ១៦ ប្រភេទ ដែលជួយឲ្យអ្នកសិក្សា សរសេរ កូដ និងស្រាវជ្រាវ។'],
    ['features', 'resources.title', 'Rich Resources', 'ធនធានសម្បូរបែប'],
    ['features', 'resources.desc', 'Courses, e-books, videos, and exercises — all in one place.', 'វគ្គសិក្សា សៀវភៅអេឡិចត្រូនិក វីដេអូ និងលំហាត់ — ទាំងអស់ក្នុងមួយកន្លែង។'],
    ['features', 'fast.title', 'Fast & Reliable', 'លឿន និងទៀងទាត់'],
    ['features', 'fast.desc', 'Optimized for speed with instant AI responses and smooth UX.', 'បង្កើនប្រសិទ្ធភាពភាពលឿន ជាមួយការឆ្លើយតប AI ភ្លាមៗ និង UX រលូន។'],
    ['features', 'secure.title', 'Secure & Private', 'សុវត្ថិភាព និងឯកជន'],
    ['features', 'secure.desc', 'Row-level security, JWT auth, and encrypted data storage.', 'សុវត្ថិភាពកម្រិតជួរ ការផ្ទៀងផ្ទាត់ JWT និងការរក្សាទុកទិន្នន័យដោយអ៊ីនគ្រីប។'],
    ['features', 'multilang.title', 'Multi-language Ready', 'គាំទ្រច្រើនភាសា'],
    ['features', 'multilang.desc', 'Designed for Khmer, English, Thai, and Vietnamese support.', 'រចនាសម្ព័ន្ធសម្រាប់ខ្មែរ អង់គ្លេស ថៃ និងវៀតណាម។'],
    ['features', 'pro.title', 'Pro Experience', 'បទពិសោធន៍ Pro'],
    ['features', 'pro.desc', 'Unlock unlimited usage, premium tools, and priority support.', 'ដោះស្រាយការប្រើមិនកំណត់ ឧបករណ៍ពិសេស និងគាំទ្រអាទិភាព។'],
    ['faq', 'q1', 'What is EDU?', 'EDU ជាអ្វី?'],
    ['faq', 'a1', 'EDU is an all-in-one AI-powered education platform where students can learn, access educational resources, and use powerful AI tools.', 'EDU ជាវេទិកាអប់រំដែលមាន AI ទាំងអស់ក្នុងមួយ ដែលសិស្សអាចរៀន ចូលប្រើធនធានអប់រំ និងប្រើឧបករណ៍ AI ដែលមានឥទ្ធិពល។'],
    ['faq', 'q2', 'Is EDU free to use?', 'តើ EDU ប្រើដោយឥតគិតទេឬ?'],
    ['faq', 'a2', 'Yes! The Free plan gives you limited daily AI usage and access to free educational content. Upgrade to Pro for unlimited usage and premium features.', 'បាទ! ផែនការដោយឥតគិតឲ្យអ្នកប្រើ AI កំណត់ប្រចាំថ្ងៃ និងចូលប្រើមាតិកាអប់រំដោយឥតគិត។ អាន់គ្រេតទៅ Pro សម្រាប់ការប្រើមិនកំណត់ និងមុខងារពិសេស។'],
    ['faq', 'q3', 'What is included in the Pro plan?', 'តើផែនការ Pro មានអ្វីខ្លះ?'],
    ['faq', 'a3', 'Pro includes unlimited AI usage, premium tools and courses, faster responses, priority support, cloud history, and advanced features.', 'Pro រួមមានការប្រើ AI មិនកំណត់ ឧបករណ៍ និងវគ្គសិក្សាពិសេស ការឆ្លើយតបលឿន គាំទ្រអាទិភាព ប្រវត្តិក្នុងពពក និងមុខងារកម្រិតខ្ពស់។'],
    ['faq', 'q4', 'Can I cancel my subscription anytime?', 'តើអាចបោះបង់ការត្រិតត្រូវបាននៅពេលណាឬ?'],
    ['faq', 'a4', 'Absolutely. You can cancel your Pro subscription at any time and continue using Free plan features.', 'បាទជាក់ជាក។ អ្នកអាចបោះបង់ការត្រិតត្រូវ Pro នៅពេលណាក៏បាន និងបន្តប្រើមុខងារផែនការដោយឥតគិត។'],
    ['faq', 'q5', 'Do I need to create an account?', 'តើត្រូវបង្កើតគណនីទេ?'],
    ['faq', 'a5', 'Guests can browse tools and view resources. To use AI tools and save favorites, create a free account.', 'ភ្ញៀវអាចមើលឧបករណ៍ និងធនធានបាន។ ដើម្បីប្រើឧបករណ៍ AI និងរក្សាទុកចំណូលចិត្ត សូមបង្កើតគណនីដោយឥតគិត។'],
    ['faq', 'q6', 'Which payment methods are supported?', 'តើគាំទ្រវិធីបង់ប្រាក់អ្វីខ្លះ?'],
    ['faq', 'a6', 'We support ABA Pay, KHQR, Visa/MasterCard, PayPal, and Stripe for secure upgrades.', 'យើងគាំទ្រ ABA Pay, KHQR, Visa/MasterCard, PayPal, និង Stripe សម្រាប់ការអាន់គ្រេតសុវត្ថិភាព។'],
    ['contact', 'title', 'Get in touch', 'ទាក់ទងមកយើង'],
    ['contact', 'desc', "Have questions? We'd love to hear from you.", 'មានសំណួរ? យើងចង់ឮពីអ្នក។'],
    ['contact', 'email', 'Khouvchvea123@gmail.com', 'Khouvchvea123@gmail.com'],
    ['contact', 'phone', '+855 97 8114 331', '+855 97 8114 331'],
    ['contact', 'address', 'Phnom Penh, Cambodia', 'ភ្នំពេញ ប្រទេសកម្ពុជា'],
    ['pricing', 'title', 'Choose your plan', 'ជ្រើសរើសផែនការរបស់អ្នក'],
    ['pricing', 'subtitle', "Start free, upgrade when you're ready. No hidden fees, cancel anytime.", 'ចាប់ផ្តើមដោយឥតគិត អាន់គ្រេតនៅពេលអ្នកត្រៀមខ្លួន។ មិនមានថ្លៃបន្ថែម បោះបង់នៅពេលណាក៏បាន។'],
    ['pricing', 'badge', 'Simple, transparent pricing', 'តម្លៃសាមញ្ញ ជាក់ស្តែង'],
    ['pricing', 'guest.name', 'Guest', 'ភ្ញៀវ'],
    ['pricing', 'guest.desc', 'For curious visitors', 'សម្រាប់ភ្ញៀវដែលចង់ដឹង'],
    ['pricing', 'guest.features', 'Browse AI tools, View educational resources, Read testimonials', 'មើលឧបករណ៍ AI, មើលធនធានអប់រំ, អានមតិសិស្ស'],
    ['pricing', 'free.name', 'Free', 'ដោយឥតគិត'],
    ['pricing', 'free.desc', 'For students starting out', 'សម្រាប់សិស្សដែលទើបចាប់ផ្តើម'],
    ['pricing', 'free.features', 'Limited AI usage per day, Access free educational content, Save favorites, Personal dashboard, Community access', 'ការប្រើ AI កំណត់ប្រចាំថ្ងៃ, ចូលប្រើមាតិកាដោយឥតគិត, រក្សាទុកចំណូលចិត្ត, ផ្ទាំងគ្រប់គ្រងផ្ទាល់ខ្លួន, ចូលប្រើសហគមន៍'],
    ['pricing', 'pro.name', 'Pro', 'Pro'],
    ['pricing', 'pro.desc', 'For serious learners', 'សម្រាប់អ្នករៀនពិតជា'],
    ['pricing', 'pro.features', 'Unlimited AI usage, All premium AI tools, Premium courses & resources, Faster AI response times, Priority support, Cloud history, Advanced features', 'ការប្រើ AI មិនកំណត់, ឧបករណ៍ AI ពិសេសទាំងអស់, វគ្គសិក្សា និងធនធានពិសេស, ការឆ្លើយតប AI លឿន, គាំទ្រអាទិភាព, ប្រវត្តិក្នុងពពក, មុខងារកម្រិតខ្ពស់'],
    ['banner', 'title', 'Learn with EDU. Grow Every Day.', 'រៀនជាមួយ EDU អភិវឌ្ឍជំនាញជារៀងរាល់ថ្ងៃ'],
    ['banner', 'subtitle', 'Smart AI Learning Platform for Students & Teachers', 'វេទិកាសិក្សា AI ដ៏ឆ្លាតវៃសម្រាប់សិស្ស និងគ្រូបង្រៀន'],
    ['footer', 'tagline', 'Smart AI education platform helping students study faster with bilingual tools, courses, and an interactive tutor.', 'វេទិកាអប់រំ AI ដ៏ឆ្លាតវៃ ជួយសិស្សរៀនលឿនជាងមុនជាមួយឧបករណ៍ វគ្គសិក្សា និងគ្រូជំនួយ AI ពីរភាសា។'],
    ['footer', 'rights', 'All rights reserved.', 'រក្សាសិទ្ធិគ្រប់យ៉ាង។'],
    ['footer', 'built', 'Built for Khmer & Global Learners', 'បង្កើតឡើងសម្រាប់អ្នកសិក្សាខ្មែរ និងសកល'],
    ['dashboard', 'welcome', 'Welcome back', 'សូមស្វាគមន៍ត្រឡប់មកវិញ'],
    ['dashboard', 'noticeTitle', 'New Study Sprint Open', 'ដំណឹងថ្មី៖ វគ្គត្រៀមប្រឡងជាមួយ AI បានបើកហើយ'],
    ['dashboard', 'noticeBody', 'Try AI Math Solver, Voice Report, or Grade 12 courses right from your dashboard.', 'សាកល្បងដោះស្រាយលំហាត់គណិត សង្ខេបសំឡេង ឬរៀនមេរៀនថ្នាក់ទី១២ ដោយផ្ទាល់ពីផ្ទាំងរបស់អ្នក។'],
    ['dashboard', 'upgradeBanner', 'Unlock unlimited AI', 'ដោះសោការប្រើប្រាស់ AI ឥតដែនកំណត់'],
    ['dashboard', 'upgradeDesc', 'Upgrade to Pro for unlimited usage, premium tools, and priority support.', 'អាន់គ្រេតទៅ Pro ដើម្បីប្រើឧបករណ៍ AI ពិសេសទាំងអស់ និងគាំទ្រអាទិភាព។'],
    ['invoice', 'qrUrl', 'https://ais-pre-zafk3wtbe5ddlzptioku3n-886495721821.asia-southeast1.run.app', 'https://ais-pre-zafk3wtbe5ddlzptioku3n-886495721821.asia-southeast1.run.app'],
    ['invoice', 'bankInfo', 'ABA Bank / KHQR · EDU Digital Account', 'ABA Bank / KHQR · គណនី EDU Digital'],
    ['invoice', 'supportContact', 'Khouvchvea123@gmail.com · +855 97 8114 331', 'Khouvchvea123@gmail.com · +855 97 8114 331'],
    ['invoice', 'terms', 'Instant digital activation upon payment. Valid through the expiry date stated.', 'បើកដំណើរការភ្លាមៗបន្ទាប់ពីបង់ប្រាក់ និងមានសុពលភាពដល់ថ្ងៃផុតកំណត់ខាងលើ។'],
    ['photo_studio', 'customTemplates', '[]', '[]'],
  ];

  const site_content: SiteContentRow[] = contentEntries.map(([section, key, value_en, value_km], idx) => ({
    id: `sc-${idx + 1}`,
    section,
    key,
    value_en,
    value_km,
    updated_at: baseTime,
  }));

  const users: MockUserRecord[] = [
    { id: 'user-student-1', email: 'student@edu.app', password: 'password123' },
    { id: 'user-teacher-1', email: 'teacher@edu.app', password: 'password123' },
    { id: 'user-admin-1', email: 'admin@edu.app', password: 'password123' },
  ];

  const profiles: Profile[] = [
    { id: 'user-student-1', email: 'student@edu.app', full_name: 'Sopheap Ly', avatar_url: null, plan: 'free', role: 'user', created_at: baseTime },
    { id: 'user-teacher-1', email: 'teacher@edu.app', full_name: 'Mr. Khouv Chvea', avatar_url: null, plan: 'pro', role: 'teacher', created_at: baseTime },
    { id: 'user-admin-1', email: 'admin@edu.app', full_name: 'EDU Admin', avatar_url: null, plan: 'pro', role: 'admin', created_at: baseTime },
  ];

  const dayOffsetIso = (daysAgo: number) =>
    new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString();

  const usage_logs: UsageLog[] = [
    { id: 'log-1', user_id: 'user-student-1', tool_id: 'tool-14', created_at: dayOffsetIso(6) },
    { id: 'log-2', user_id: 'user-student-1', tool_id: 'tool-14', created_at: dayOffsetIso(5) },
    { id: 'log-3', user_id: 'user-teacher-1', tool_id: 'tool-12', created_at: dayOffsetIso(5) },
    { id: 'log-4', user_id: 'user-student-1', tool_id: 'tool-2', created_at: dayOffsetIso(4) },
    { id: 'log-5', user_id: 'user-student-1', tool_id: 'tool-14', created_at: dayOffsetIso(3) },
    { id: 'log-6', user_id: 'user-admin-1', tool_id: 'tool-10', created_at: dayOffsetIso(3) },
    { id: 'log-7', user_id: 'user-teacher-1', tool_id: 'tool-15', created_at: dayOffsetIso(2) },
    { id: 'log-8', user_id: 'user-student-1', tool_id: 'tool-14', created_at: dayOffsetIso(2) },
    { id: 'log-9', user_id: 'user-student-1', tool_id: 'tool-1', created_at: dayOffsetIso(1) },
    { id: 'log-10', user_id: 'user-teacher-1', tool_id: 'tool-12', created_at: dayOffsetIso(1) },
    { id: 'log-11', user_id: 'user-student-1', tool_id: 'tool-14', created_at: dayOffsetIso(0) },
    { id: 'log-12', user_id: 'user-admin-1', tool_id: 'tool-17', created_at: dayOffsetIso(0) },
  ];

  const purchases: Purchase[] = [
    {
      id: 'pur-demo-101',
      user_id: 'user-teacher-1',
      item_type: 'plan',
      item_id: null,
      amount: 19.99,
      currency: 'USD',
      payment_method: 'khqr',
      card_last4: null,
      status: 'completed',
      billing_cycle: '1y',
      plan_months: 12,
      invoice_number: 'INV-2026-EDU101',
      expires_at: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
      created_at: dayOffsetIso(2),
    },
  ];

  return {
    users,
    profiles,
    ai_tools,
    resources,
    favorites: [],
    usage_logs,
    purchases,
    testimonials,
    site_content,
    edu_user_memories: [],
    admin_code: 'EDU-ADMIN-2026',
  };
}

let memoryFallbackDb: MockDatabase | null = null;
let memoryFallbackSession: Session | null = null;

function loadDb(): MockDatabase {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MockDatabase;
      const seedDb = createInitialDb();
      const existingSlugs = new Set((parsed.ai_tools ?? []).map((t) => t.slug));
      const missingTools = seedDb.ai_tools.filter((t) => !existingSlugs.has(t.slug));
      const existingContentKeys = new Set(
        (parsed.site_content ?? []).map((c) => `${c.section}.${c.key}`)
      );
      const missingContent = seedDb.site_content.filter(
        (c) => !existingContentKeys.has(`${c.section}.${c.key}`)
      );
      let changed = false;
      if (!Array.isArray(parsed.edu_user_memories)) {
        parsed.edu_user_memories = [];
        changed = true;
      }
      if (Array.isArray(parsed.profiles)) {
        const userEmailById = new Map(
          (parsed.users ?? []).map((u) => [u.id, u.email.toLowerCase()])
        );
        parsed.profiles = parsed.profiles.map((p) => {
          let nextProfile = p;
          if (!p.email) {
            const matchedEmail = userEmailById.get(p.id);
            if (matchedEmail) {
              changed = true;
              nextProfile = { ...nextProfile, email: matchedEmail };
            }
          }
          if (isSubscriptionExpired(nextProfile)) {
            changed = true;
            return { ...nextProfile, plan: 'free' };
          }
          return nextProfile;
        });
      }
      if (missingTools.length > 0 || missingContent.length > 0 || changed) {
        parsed.ai_tools = [...(parsed.ai_tools ?? []), ...missingTools];
        parsed.site_content = [...(parsed.site_content ?? []), ...missingContent];
        saveDb(parsed);
      }
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  if (!memoryFallbackDb) {
    memoryFallbackDb = createInitialDb();
    saveDb(memoryFallbackDb);
  }
  return memoryFallbackDb;
}

function saveDb(db: MockDatabase) {
  memoryFallbackDb = db;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // ignore storage errors
  }
}

function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) return JSON.parse(raw) as Session;
  } catch {
    // ignore
  }
  return memoryFallbackSession;
}

function saveSession(session: Session | null) {
  memoryFallbackSession = session;
  try {
    if (session) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
  } catch {
    // ignore
  }
}

function makeSession(user: MockUserRecord, fullName?: string | null): Session {
  return {
    access_token: `mock-access-token-${user.id}`,
    refresh_token: `mock-refresh-token-${user.id}`,
    expires_in: 3600,
    token_type: 'bearer',
    user: {
      id: user.id,
      email: user.email,
      aud: 'authenticated',
      role: 'authenticated',
      app_metadata: { provider: 'email' },
      user_metadata: { full_name: fullName ?? '' },
      created_at: now(),
    },
  };
}

type TableName = 'profiles' | 'ai_tools' | 'resources' | 'favorites' | 'usage_logs' | 'purchases' | 'testimonials' | 'site_content' | 'edu_user_memories';

interface QueryResult<T = unknown> {
  data: T | null;
  error: { message: string } | null;
  count?: number | null;
}

class MockQueryBuilder implements PromiseLike<QueryResult<unknown>> {
  private table: TableName;
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private selectCols = '*';
  private headOnly = false;
  private wantCount = false;
  private payload: Record<string, unknown> | Array<Record<string, unknown>> | null = null;
  private filters: Array<(row: Record<string, unknown>) => boolean> = [];
  private orderBy: { col: string; ascending: boolean } | null = null;
  private limitCount: number | null = null;
  private singleMode: 'none' | 'maybeSingle' | 'single' = 'none';
  private returnInsertedOrUpdated = false;
  private conflictCols: string[] = [];

  constructor(table: TableName) {
    this.table = table;
  }

  select(columns = '*', options?: { count?: 'exact' | 'planned' | 'estimated'; head?: boolean }) {
    if (this.op === 'insert' || this.op === 'update') {
      this.returnInsertedOrUpdated = true;
    } else {
      this.op = 'select';
    }
    this.selectCols = columns;
    if (options?.count) this.wantCount = true;
    if (options?.head) this.headOnly = true;
    return this;
  }

  insert(values: Record<string, unknown> | Array<Record<string, unknown>>) {
    this.op = 'insert';
    this.payload = values;
    return this;
  }

  upsert(values: Record<string, unknown> | Array<Record<string, unknown>>, opts?: { onConflict?: string }) {
    this.op = 'upsert' as 'insert';
    this.payload = values;
    this.conflictCols = opts?.onConflict
      ? opts.onConflict.split(',').map((c) => c.trim()).filter(Boolean)
      : [];
    return this;
  }

  update(values: Record<string, unknown>) {
    this.op = 'update';
    this.payload = values;
    return this;
  }

  delete() {
    this.op = 'delete';
    return this;
  }

  eq(col: string, val: unknown) {
    this.filters.push((row) => row[col] === val);
    return this;
  }

  gte(col: string, val: unknown) {
    this.filters.push((row) => String(row[col] ?? '') >= String(val ?? ''));
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, ascending: opts?.ascending ?? true };
    return this;
  }

  limit(n: number) {
    this.limitCount = n;
    return this;
  }

  maybeSingle() {
    this.singleMode = 'maybeSingle';
    return this;
  }

  single() {
    this.singleMode = 'single';
    return this;
  }

  private execute(): QueryResult<unknown> {
    const db = loadDb();
    const session = loadSession();
    const rows = db[this.table] as unknown as Array<Record<string, unknown>>;

    if (this.op === 'insert' || (this.op as string) === 'upsert') {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload ?? {}];
      const upserted: Array<Record<string, unknown>> = [];
      for (const item of items) {
        const matchIdx =
          (this.op as string) === 'upsert'
            ? rows.findIndex(
                (r) =>
                  (this.conflictCols.length > 0 &&
                    this.conflictCols.every((col) => item[col] !== undefined && r[col] === item[col])) ||
                  (item.id && r.id === item.id) ||
                  (this.table === 'site_content' && r.section === item.section && r.key === item.key)
              )
            : -1;
        if (matchIdx >= 0) {
          rows[matchIdx] = { ...rows[matchIdx], ...item };
          upserted.push(rows[matchIdx]);
          continue;
        }
        const record: Record<string, unknown> = {
          id: item.id ?? uuid(),
          created_at: item.created_at ?? now(),
          ...item,
        };
        if ((this.table === 'favorites' || this.table === 'usage_logs' || this.table === 'purchases') && !record.user_id && session?.user) {
          record.user_id = session.user.id;
        }
        if (this.table === 'ai_tools') {
          record.price = record.price ?? 0;
          record.rating = record.rating ?? 0;
          record.reviews_count = record.reviews_count ?? 0;
          record.usage_limit_free = record.usage_limit_free ?? 5;
          record.is_pro = record.is_pro ?? false;
        }
        if (this.table === 'resources') {
          record.rating = record.rating ?? 0;
          record.is_premium = record.is_premium ?? false;
        }
        rows.push(record);
        upserted.push(record);
      }
      saveDb(db);
      if (this.singleMode !== 'none') {
        return { data: upserted[0] ?? null, error: null };
      }
      return { data: upserted, error: null };
    }

    if (this.op === 'update') {
      const updates = (this.payload ?? {}) as Record<string, unknown>;
      const matched: Array<Record<string, unknown>> = [];
      for (let i = 0; i < rows.length; i++) {
        if (this.filters.every((fn) => fn(rows[i]))) {
          rows[i] = { ...rows[i], ...updates };
          matched.push(rows[i]);
        }
      }
      saveDb(db);
      if (this.singleMode !== 'none') {
        return { data: matched[0] ?? null, error: null };
      }
      return { data: matched, error: null };
    }

    if (this.op === 'delete') {
      const kept = rows.filter((r) => !this.filters.every((fn) => fn(r)));
      (db[this.table] as unknown) = kept;
      saveDb(db);
      return { data: null, error: null };
    }

    // select
    let result = rows.filter((r) => this.filters.every((fn) => fn(r))).map((r) => ({ ...r }));

    // Support joined ai_tools(*) used in DashboardPage
    if (this.selectCols.includes('ai_tools(') && (this.table === 'favorites' || this.table === 'usage_logs')) {
      result = result.map((r) => ({
        ...r,
        ai_tools: db.ai_tools.find((t) => t.id === r.tool_id) ?? null,
      }));
    }

    if (this.orderBy) {
      const { col, ascending } = this.orderBy;
      result.sort((a, b) => {
        const av = a[col];
        const bv = b[col];
        if (typeof av === 'number' && typeof bv === 'number') {
          return ascending ? av - bv : bv - av;
        }
        const cmp = String(av ?? '').localeCompare(String(bv ?? ''));
        return ascending ? cmp : -cmp;
      });
    }

    const totalCount = result.length;

    if (this.limitCount !== null) {
      result = result.slice(0, this.limitCount);
    }

    if (this.headOnly) {
      return { data: null, error: null, count: this.wantCount ? totalCount : null };
    }

    if (this.singleMode === 'maybeSingle') {
      return { data: result[0] ?? null, error: null, count: this.wantCount ? totalCount : undefined };
    }
    if (this.singleMode === 'single') {
      if (!result[0]) return { data: null, error: { message: 'Row not found' } };
      return { data: result[0], error: null };
    }

    return { data: result, error: null, count: this.wantCount ? totalCount : undefined };
  }

  then<TResult1 = QueryResult<unknown>, TResult2 = never>(
    onfulfilled?: ((value: QueryResult<unknown>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

type AuthListener = (event: AuthChangeEvent, session: Session | null) => void;
const authListeners = new Set<AuthListener>();

function notifyAuth(event: AuthChangeEvent, session: Session | null) {
  saveSession(session);
  authListeners.forEach((cb) => cb(event, session));
}

export function createMockSupabaseClient() {
  return {
    from(table: TableName) {
      return new MockQueryBuilder(table);
    },
    async rpc(fnName: string, params?: Record<string, unknown>): Promise<QueryResult<unknown>> {
      const db = loadDb();
      if (fnName === 'get_site_stats') {
        const completed = db.purchases.filter((p) => p.status === 'completed');
        let courses = 0;
        let lessons = 0;
        try {
          const rawLms = localStorage.getItem('edu_lms_state_v1');
          if (rawLms) {
            const parsedLms = JSON.parse(rawLms) as { courses?: Array<{ lessons?: unknown[] }> };
            if (Array.isArray(parsedLms?.courses)) {
              courses = parsedLms.courses.length;
              lessons = parsedLms.courses.reduce(
                (sum, c) => sum + (Array.isArray(c.lessons) ? c.lessons.length : 0),
                0
              );
            }
          }
        } catch {
          // ignore localStorage read errors
        }
        const stats: SiteStats = {
          tools: db.ai_tools.length,
          resources: db.resources.length,
          courses,
          lessons,
          students: db.profiles.length,
          purchases: completed.length,
          revenue: completed.reduce((sum, p) => sum + Number(p.amount), 0),
          cached_at: now(),
        };
        return { data: stats, error: null };
      }
      if (fnName === 'verify_admin_code') {
        const inputCode = String(params?.input_code ?? '');
        return { data: inputCode === db.admin_code, error: null };
      }
      if (fnName === 'update_admin_code') {
        const session = loadSession();
        const profile = db.profiles.find((p) => p.id === session?.user?.id);
        if (profile?.role !== 'admin') {
          return { data: null, error: { message: 'Access denied' } };
        }
        db.admin_code = String(params?.new_code ?? db.admin_code);
        saveDb(db);
        return { data: true, error: null };
      }
      if (fnName === 'get_admin_users') {
        const session = loadSession();
        const profile = db.profiles.find((p) => p.id === session?.user?.id);
        if (profile?.role !== 'admin') {
          return { data: null, error: { message: 'Access denied' } };
        }
        const emailById = new Map(db.users.map((u) => [u.id, u.email.toLowerCase()]));
        const enriched = [...db.profiles]
          .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
          .map((p) => ({
            ...p,
            email: p.email ?? emailById.get(p.id) ?? null,
          }));
        return { data: enriched, error: null };
      }
      return { data: null, error: { message: `Unknown RPC: ${fnName}` } };
    },
    auth: {
      async getSession() {
        return { data: { session: loadSession() }, error: null };
      },
      onAuthStateChange(callback: AuthListener) {
        authListeners.add(callback);
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                authListeners.delete(callback);
              },
            },
          },
        };
      },
      async signInWithPassword({ email, password }: { email: string; password: string }) {
        const db = loadDb();
        const normalized = email.trim().toLowerCase();
        let user = db.users.find((u) => u.email.toLowerCase() === normalized);
        if (user) {
          if (user.password !== password) {
            return { data: { user: null, session: null }, error: { message: 'Invalid login credentials' } };
          }
        } else {
          user = { id: uuid(), email: normalized, password };
          db.users.push(user);
          db.profiles.push({
            id: user.id,
            email: normalized,
            full_name: normalized.split('@')[0],
            avatar_url: null,
            plan: 'free',
            role: 'user',
            created_at: now(),
          });
          saveDb(db);
        }
        const profile = db.profiles.find((p) => p.id === user.id);
        const session = makeSession(user, profile?.full_name);
        notifyAuth('SIGNED_IN', session);
        return { data: { user: session.user, session }, error: null };
      },
      async signUp({
        email,
        password,
        options,
      }: {
        email: string;
        password: string;
        options?: { data?: { full_name?: string } };
      }) {
        const db = loadDb();
        const normalized = email.trim().toLowerCase();
        if (db.users.some((u) => u.email.toLowerCase() === normalized)) {
          return { data: { user: null, session: null }, error: { message: 'User already registered' } };
        }
        const fullName = options?.data?.full_name ?? normalized.split('@')[0];
        const user: MockUserRecord = { id: uuid(), email: normalized, password };
        db.users.push(user);
        db.profiles.push({
          id: user.id,
          email: normalized,
          full_name: fullName,
          avatar_url: null,
          plan: 'free',
          role: 'user',
          created_at: now(),
        });
        saveDb(db);
        const session = makeSession(user, fullName);
        notifyAuth('SIGNED_IN', session);
        return { data: { user: session.user, session }, error: null };
      },
      async signInWithOAuth() {
        const db = loadDb();
        const user = db.users[0];
        const profile = db.profiles.find((p) => p.id === user.id);
        const session = makeSession(user, profile?.full_name);
        notifyAuth('SIGNED_IN', session);
        return { data: { provider: 'google', url: null }, error: null };
      },
      async resetPasswordForEmail(email: string) {
        const db = loadDb();
        const normalized = email.trim().toLowerCase();
        const exists = db.users.some((u) => u.email.toLowerCase() === normalized);
        if (!normalized) {
          return { data: {}, error: { message: 'Please enter a valid email address.' } };
        }
        return { data: { exists }, error: null };
      },
      async updateUser({
        password,
        data,
        email,
      }: {
        password?: string;
        email?: string;
        data?: { full_name?: string };
      }) {
        const db = loadDb();
        const currentSession = loadSession();
        const targetEmail = (email || currentSession?.user?.email || '').trim().toLowerCase();
        const user = db.users.find(
          (u) => u.id === currentSession?.user?.id || (targetEmail && u.email.toLowerCase() === targetEmail)
        );
        if (!user) {
          return { data: { user: null }, error: { message: 'Account not found.' } };
        }
        if (password && password.length >= 6) {
          user.password = password;
        }
        const profile = db.profiles.find((p) => p.id === user.id);
        if (profile && data?.full_name) {
          profile.full_name = data.full_name;
        }
        saveDb(db);
        const nextSession = makeSession(user, profile?.full_name);
        if (currentSession) {
          notifyAuth('USER_UPDATED' as AuthChangeEvent, nextSession);
        }
        return { data: { user: nextSession.user }, error: null };
      },
      async signOut() {
        notifyAuth('SIGNED_OUT', null);
        return { error: null };
      },
    },
  };
}
