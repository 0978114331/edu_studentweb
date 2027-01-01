import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createMockSupabaseClient } from './supabaseMock';

const supabaseUrl = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SUPABASE_URL;
const supabaseAnonKey = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

if (!isSupabaseConfigured) {
  console.warn('[AI Studio] Missing Supabase env vars — using in-memory/localStorage mock client');
}

export const supabase: SupabaseClient = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : (createMockSupabaseClient() as unknown as SupabaseClient);

export type Plan = 'free' | 'pro';
export type Role = 'user' | 'teacher' | 'admin';

export interface Profile {
  id: string;
  email?: string | null;
  full_name: string | null;
  avatar_url: string | null;
  plan: Plan;
  role: Role;
  pro_expires_at?: string | null;
  pro_daily_limit?: number | null;
  created_at: string;
}

export interface AITool {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  icon: string;
  category: string;
  is_pro: boolean;
  usage_limit_free: number;
  price: number;
  rating: number;
  reviews_count: number;
  created_at: string;
}

export interface Purchase {
  id: string;
  user_id: string;
  item_type: 'tool' | 'plan';
  item_id: string | null;
  amount: number;
  currency: string;
  payment_method: string | null;
  status: 'pending' | 'completed' | 'failed';
  card_last4: string | null;
  billing_cycle?: '1m' | '1y' | null;
  plan_months?: number | null;
  invoice_number?: string | null;
  expires_at?: string | null;
  note?: string | null;
  created_at: string;
}

export interface Resource {
  id: string;
  name: string;
  description: string | null;
  type: string;
  category: string | null;
  image_url: string | null;
  content_url?: string | null;
  is_premium: boolean;
  rating: number;
  created_at: string;
}

export interface Favorite {
  id: string;
  user_id: string;
  tool_id: string;
  created_at: string;
}

export interface UsageLog {
  id: string;
  user_id: string;
  tool_id: string;
  created_at: string;
}

export interface Testimonial {
  id: string;
  name: string;
  role: string | null;
  role_km?: string | null;
  avatar_url: string | null;
  portfolio_url?: string | null;
  facebook_url?: string | null;
  telegram_url?: string | null;
  github_url?: string | null;
  text: string;
  text_km?: string | null;
  rating: number;
  created_at: string;
}

export interface SiteStats {
  tools: number;
  resources: number;
  courses?: number;
  lessons?: number;
  students: number;
  purchases: number;
  revenue: number;
  cached_at?: string;
}

export interface SiteContentRow {
  id: string;
  section: string;
  key: string;
  value_en: string | null;
  value_km: string | null;
  updated_at: string;
}
