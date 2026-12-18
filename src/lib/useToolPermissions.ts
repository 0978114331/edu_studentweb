import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useSiteContent } from '@/context/SiteContentContext';
import { supabase } from '@/lib/supabase';
import {
  ADMIN_SETTINGS_SITE_CONTENT_KEY,
  ADMIN_SETTINGS_SITE_CONTENT_SECTION,
  DEFAULT_ADMIN_PLATFORM_SETTINGS,
  canUserAccessTool,
  normalizeAdminToolSettings,
  parseAdminSettingsFromJson,
  type AdminPlatformSettings,
  type PublicToolSettings,
} from '@/lib/toolPermissions';

export const TOOL_SETTINGS_UPDATED_EVENT = 'edu-tool-settings-updated';

export function dispatchToolSettingsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(TOOL_SETTINGS_UPDATED_EVENT));
  }
}

export function useToolPermissions() {
  const { session, profile } = useAuth();
  const { content, refresh: refreshSiteContent } = useSiteContent();
  const [serverSettings, setServerSettings] = useState<PublicToolSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const siteContentRow =
    content[`${ADMIN_SETTINGS_SITE_CONTENT_SECTION}.${ADMIN_SETTINGS_SITE_CONTENT_KEY}`];

  const siteContentSettings = useMemo<AdminPlatformSettings | null>(() => {
    const raw = siteContentRow?.value_en || siteContentRow?.value_km;
    if (!raw) return null;
    return parseAdminSettingsFromJson(raw);
  }, [siteContentRow]);

  const fetchPublicSettings = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      } else {
        const { data } = await supabase.auth.getSession();
        if (data.session?.access_token) {
          headers.Authorization = `Bearer ${data.session.access_token}`;
        }
      }
      const res = await fetch('/api/tools/settings', { headers });
      if (res.ok) {
        const json = (await res.json()) as Partial<PublicToolSettings>;
        const normalized = normalizeAdminToolSettings(json);
        setServerSettings({
          disabledTools: normalized.disabledTools,
          defaultDailyLimit: normalized.defaultDailyLimit,
          toolDailyLimits: normalized.toolDailyLimits,
          myDailyLimit:
            typeof json.myDailyLimit === 'number' && Number.isFinite(json.myDailyLimit) && json.myDailyLimit > 0
              ? Math.floor(json.myDailyLimit)
              : null,
          updatedAt: normalized.updatedAt,
        });
      }
    } catch {
      // Fallback cleanly to site_content settings if API is unreachable
    } finally {
      setLoading(false);
    }
  }, [session?.access_token]);

  useEffect(() => {
    void fetchPublicSettings();
    const onUpdated = () => {
      void fetchPublicSettings();
      refreshSiteContent();
    };
    window.addEventListener(TOOL_SETTINGS_UPDATED_EVENT, onUpdated);
    window.addEventListener('focus', onUpdated);
    return () => {
      window.removeEventListener(TOOL_SETTINGS_UPDATED_EVENT, onUpdated);
      window.removeEventListener('focus', onUpdated);
    };
  }, [fetchPublicSettings, refreshSiteContent]);

  const effectiveSettings = useMemo<PublicToolSettings>(() => {
    const serverTime = serverSettings?.updatedAt ? Date.parse(serverSettings.updatedAt) : 0;
    const siteTime = siteContentSettings?.updatedAt ? Date.parse(siteContentSettings.updatedAt) : 0;

    if (siteContentSettings && siteTime > serverTime) {
      const uid = session?.user?.id;
      return {
        disabledTools: siteContentSettings.disabledTools,
        defaultDailyLimit: siteContentSettings.defaultDailyLimit,
        toolDailyLimits: siteContentSettings.toolDailyLimits,
        myDailyLimit: uid
          ? (siteContentSettings.userDailyLimits[uid] ?? serverSettings?.myDailyLimit ?? null)
          : null,
        updatedAt: siteContentSettings.updatedAt,
      };
    }

    if (serverSettings) return serverSettings;

    if (siteContentSettings) {
      const uid = session?.user?.id;
      return {
        disabledTools: siteContentSettings.disabledTools,
        defaultDailyLimit: siteContentSettings.defaultDailyLimit,
        toolDailyLimits: siteContentSettings.toolDailyLimits,
        myDailyLimit: uid ? (siteContentSettings.userDailyLimits[uid] ?? null) : null,
        updatedAt: siteContentSettings.updatedAt,
      };
    }

    return {
      disabledTools: DEFAULT_ADMIN_PLATFORM_SETTINGS.disabledTools,
      defaultDailyLimit: null,
      toolDailyLimits: {},
      myDailyLimit: null,
      updatedAt: '',
    };
  }, [serverSettings, siteContentSettings, session?.user?.id]);

  const canAccessTool = useCallback(
    (slug: string | null | undefined): boolean =>
      canUserAccessTool(slug, effectiveSettings, profile?.role),
    [effectiveSettings, profile?.role]
  );

  const isToolDisabledForAdminBadge = useCallback(
    (slug: string | null | undefined): boolean =>
      Boolean(slug && effectiveSettings.disabledTools.includes(slug)),
    [effectiveSettings.disabledTools]
  );

  const getQuotaParamsForTool = useCallback(
    (slug: string | null | undefined) => ({
      defaultFreeDailyLimit: effectiveSettings.defaultDailyLimit,
      adminToolDailyLimit: slug ? (effectiveSettings.toolDailyLimits[slug] ?? null) : null,
      userDailyLimit: effectiveSettings.myDailyLimit,
    }),
    [effectiveSettings]
  );

  return {
    settings: effectiveSettings,
    loading,
    canAccessTool,
    isToolDisabledForAdminBadge,
    getQuotaParamsForTool,
    refreshSettings: fetchPublicSettings,
  };
}
