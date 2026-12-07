import { AppSettings, QuotaItem } from './types';

const STORAGE_KEY = 'rabster_settings_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  serverUrl: '',
  serverAccessToken: '',
  demoMode: true,
  widgetReuseCacheOnError: true,
};

function syncWidgetConfig(settings: AppSettings): void {
  try {
    (window as any).AndroidWidgetBridge?.saveConfig(
      settings.serverUrl ?? '',
      settings.serverAccessToken ?? '',
      Boolean(settings.widgetReuseCacheOnError ?? true),
    );
  } catch {
    // Ignore when not running inside Android WebView
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const loaded: AppSettings = {
      serverUrl: typeof parsed.serverUrl === 'string' ? parsed.serverUrl : '',
      serverAccessToken:
        typeof parsed.serverAccessToken === 'string' ? parsed.serverAccessToken : '',
      demoMode: typeof parsed.demoMode === 'boolean' ? parsed.demoMode : true,
      widgetReuseCacheOnError:
        typeof parsed.widgetReuseCacheOnError === 'boolean'
          ? parsed.widgetReuseCacheOnError
          : true,
    };
    syncWidgetConfig(loaded);
    return loaded;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  syncWidgetConfig(settings);
}

function getMockQuotas(refresh: boolean): QuotaItem[] {
  const now = Date.now();
  const jitter = refresh ? Math.floor(Math.random() * 5) : 0;
  return [
    {
      id: 'openai',
      platform: 'OpenAI API',
      used: 64 + jitter,
      remaining: 36 - jitter,
      total: 100,
      unit: 'USD',
      resetAt: new Date(now + 1000 * 60 * 60 * 24 * 6).toISOString(),
      status: 'healthy',
    },
    {
      id: 'anthropic',
      platform: 'Anthropic Claude',
      used: 82 + jitter,
      remaining: 18 - jitter,
      total: 100,
      unit: 'USD',
      resetAt: new Date(now + 1000 * 60 * 60 * 14).toISOString(),
      status: 'warning',
    },
    {
      id: 'gemini',
      platform: 'Google Gemini',
      used: 1450 + jitter * 10,
      remaining: 550 - jitter * 10,
      total: 2000,
      unit: 'req',
      resetAt: new Date(now + 1000 * 60 * 42).toISOString(),
      status: 'healthy',
    },
    {
      id: 'cursor',
      platform: 'Cursor Pro',
      used: 485,
      remaining: 15,
      total: 500,
      unit: 'fast req',
      resetAt: new Date(now + 1000 * 60 * 60 * 24 * 3).toISOString(),
      status: 'critical',
    },
    {
      id: 'copilot',
      platform: 'GitHub Copilot',
      used: 100,
      remaining: 0,
      total: 100,
      unit: '%',
      resetAt: new Date(now + 1000 * 60 * 60 * 24 * 11).toISOString(),
      status: 'exhausted',
    },
  ];
}

export async function fetchQuotas(
  settings: AppSettings,
  refresh = false,
): Promise<{ quotas: QuotaItem[]; isDemo: boolean }> {
  if (settings.demoMode || !settings.serverUrl.trim()) {
    await new Promise((r) => setTimeout(r, 250));
    return { quotas: getMockQuotas(refresh), isDemo: true };
  }

  const baseUrl = settings.serverUrl.trim().replace(/\/+$/, '');
  const url = `${baseUrl}/api/quotas${refresh ? '?refresh=true' : ''}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (settings.serverAccessToken.trim()) {
    headers.Authorization = `Bearer ${settings.serverAccessToken.trim()}`;
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Server responded with ${res.status} ${res.statusText}`);
  }

  const data = await res.json();
  const rawList: any[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.quotas)
        ? data.quotas
        : [];

  const list: QuotaItem[] = rawList.map((item) => ({
    ...item,
    platform: item.platform ?? item.name ?? item.id ?? 'Unknown',
  }));

  return { quotas: list, isDemo: false };
}

export const APP_VERSION = '0.1.12';

export async function checkAppVersion(): Promise<{ version: string; apkUrl: string }> {
  const res = await fetch('https://api.github.com/repos/chaosluna/Rabster/releases/latest', {
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!res.ok) {
    throw new Error(`GitHub responded with ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const version = String(data?.tag_name ?? '').replace(/^v/, '');
  const assets: any[] = Array.isArray(data?.assets) ? data.assets : [];
  const apkAsset =
    assets.find((a) => String(a?.name ?? '').endsWith('-signed.apk')) ??
    assets.find((a) => String(a?.name ?? '').endsWith('.apk'));
  return {
    version,
    apkUrl: String(apkAsset?.browser_download_url ?? ''),
  };
}
