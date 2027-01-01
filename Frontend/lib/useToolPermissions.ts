import { useCallback, useMemo } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useSiteContent } from '@/context/SiteContentContext';
import {
  canUserAccessTool,
  getProToolFreeTrialInfo,
  isToolVisibleInCatalog,
  parseAdminSettingsFromJson,
  resolveEffectiveToolPlan,
  type AdminPlatformSettings,
  type ProToolFreeTrialInfo,
} from '@/lib/toolPermissions';

export function useToolPermissions(): {
  settings: AdminPlatformSettings;
  canAccessTool: (slug: string | null | undefined) => boolean;
  isVisibleInCatalog: (slug: string | null | undefined) => boolean;
  resolveToolPlan: (
    tool: { slug: string; is_pro?: boolean; price?: number; cost?: number },
    creditPerUsd?: number
  ) => { is_pro: boolean; price: number; creditCost: number };
  getQuotaParamsForTool: (slug: string | null | undefined) => {
    adminDefaultLimit: number | null;
    adminToolLimit: number | null;
    adminUserLimit: number | null;
  };
  getProTrialInfoForTool: (
    slug: string | null | undefined,
    isProTool: boolean,
    toolTrialUsage?: Record<string, number> | null
  ) => ProToolFreeTrialInfo;
} {
  const { profile, session } = useAuth();
  const { content } = useSiteContent();

  const rawSettings = content['admin.tool_settings']?.value_en;
  const settings = useMemo(() => parseAdminSettingsFromJson(rawSettings), [rawSettings]);

  const canAccessTool = useCallback(
    (slug: string | null | undefined) => canUserAccessTool(slug, settings, profile?.role),
    [profile?.role, settings]
  );

  const isVisibleInCatalog = useCallback(
    (slug: string | null | undefined) => isToolVisibleInCatalog(slug, settings),
    [settings]
  );

  const resolveToolPlan = useCallback(
    (
      tool: { slug: string; is_pro?: boolean; price?: number; cost?: number },
      creditPerUsd = 20
    ) => resolveEffectiveToolPlan(tool, settings, creditPerUsd),
    [settings]
  );

  const userId = session?.user?.id ?? null;
  const userEmail = session?.user?.email ?? null;

  const getQuotaParamsForTool = useCallback(
    (slug: string | null | undefined) => {
      const cleanSlug = slug?.trim() || '';
      const userLimit =
        (userId ? settings.userDailyLimits[userId] : undefined) ??
        (userEmail ? settings.userDailyLimits[userEmail] : undefined) ??
        null;

      return {
        adminDefaultLimit: settings.defaultDailyLimit,
        adminToolLimit: cleanSlug ? (settings.toolDailyLimits[cleanSlug] ?? null) : null,
        adminUserLimit: userLimit,
      };
    },
    [settings.defaultDailyLimit, settings.toolDailyLimits, settings.userDailyLimits, userEmail, userId]
  );

  const getProTrialInfoForTool = useCallback(
    (
      slug: string | null | undefined,
      isProTool: boolean,
      toolTrialUsage?: Record<string, number> | null
    ) =>
      getProToolFreeTrialInfo({
        slug,
        isProTool,
        settings,
        toolTrialUsage,
      }),
    [settings]
  );

  return {
    settings,
    canAccessTool,
    isVisibleInCatalog,
    resolveToolPlan,
    getQuotaParamsForTool,
    getProTrialInfoForTool,
  };
}
