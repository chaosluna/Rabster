export type QuotaStatus = 'healthy' | 'warning' | 'critical' | 'exhausted' | 'error';

export interface QuotaItem {
  id?: string;
  platform: string;
  used: number;
  remaining: number;
  total: number;
  unit: string;
  resetAt: string | null;
  status: QuotaStatus;
  error?: string;
}

export interface AppSettings {
  serverUrl: string;
  serverAccessToken: string;
  demoMode: boolean;
  widgetReuseCacheOnError?: boolean;
}
