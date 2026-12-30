import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { QuotaItem, QuotaProvider } from '../types.js';

export interface CodexAuthFile {
  tokens?: {
    access_token?: string;
    account_id?: string;
  };
}

export interface CodexRateLimitWindow {
  used_percent?: number;
  limit_window_seconds?: number;
  reset_after_seconds?: number;
  reset_at?: number | null;
}

export interface CodexUsageResponse {
  email?: string;
  plan_type?: string;
  rate_limit?: {
    allowed?: boolean;
    limit_reached?: boolean;
    primary_window?: CodexRateLimitWindow | null;
    secondary_window?: CodexRateLimitWindow | null;
  } | null;
}

export function getCodexAuthPath(): string {
  return process.env.CODEX_AUTH_PATH || join(homedir(), '.codex', 'auth.json');
}

export function formatCodexWindowLabel(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return 'Quota';
  if (seconds === 18_000) return '5h';
  if (seconds === 604_800) return 'Weekly';
  if (seconds % 86_400 === 0) return `${seconds / 86_400}d`;
  if (seconds % 3_600 === 0) return `${seconds / 3_600}h`;
  return `${seconds}s`;
}

export async function fetchCodexUsage(
  authPath: string = getCodexAuthPath(),
  timeoutMs: number = 15_000,
): Promise<CodexUsageResponse> {
  if (!existsSync(authPath)) {
    throw new Error(`Codex auth file not found: ${authPath}`);
  }

  const raw = readFileSync(authPath, 'utf8');
  const auth = JSON.parse(raw) as CodexAuthFile;
  const accessToken = auth.tokens?.access_token;
  if (!accessToken) {
    throw new Error(`Missing tokens.access_token in ${authPath}`);
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  };
  if (auth.tokens?.account_id) {
    headers['chatgpt-account-id'] = auth.tokens.account_id;
  }

  const res = await fetch('https://chatgpt.com/backend-api/wham/usage', {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Codex usage API returned ${res.status} ${res.statusText}`);
  }

  return (await res.json()) as CodexUsageResponse;
}

export function mapCodexUsageToQuotaItems(usage: CodexUsageResponse): QuotaItem[] {
  const rateLimit = usage.rate_limit;
  const windows: Array<{ key: string; win: CodexRateLimitWindow }> = [];

  if (rateLimit?.primary_window) {
    windows.push({ key: 'primary', win: rateLimit.primary_window });
  }
  if (rateLimit?.secondary_window) {
    windows.push({ key: 'secondary', win: rateLimit.secondary_window });
  }

  if (windows.length === 0) {
    return [
      {
        id: 'codex',
        name: 'Codex',
        status: 'error',
        used: 0,
        total: 0,
        remaining: 0,
        unit: '%',
        resetAt: null,
        error: 'No rate_limit windows returned by Codex usage API',
      },
    ];
  }

  return windows.map(({ key, win }) => {
    const label = formatCodexWindowLabel(win.limit_window_seconds);
    const used = Math.min(100, Math.max(0, Math.round(win.used_percent ?? 0)));
    const remaining = Math.max(0, 100 - used);
    const resetAt =
      typeof win.reset_at === 'number' && Number.isFinite(win.reset_at)
        ? new Date(win.reset_at * 1000).toISOString()
        : null;

    return {
      id: `codex-${label.toLowerCase()}-${key}`,
      name: `Codex (${label})`,
      status: 'ok',
      used,
      total: 100,
      remaining,
      unit: '%',
      resetAt,
      error: null,
    };
  });
}

export class CodexProvider implements QuotaProvider {
  id = 'codex';
  name = 'Codex';

  async fetchQuota(): Promise<QuotaItem> {
    const items = await this.fetchAllQuotas();
    return (
      items[0] ?? {
        id: 'codex',
        name: 'Codex',
        status: 'error',
        used: 0,
        total: 0,
        remaining: 0,
        unit: '%',
        resetAt: null,
        error: 'No Codex quota data available',
      }
    );
  }

  async fetchAllQuotas(): Promise<QuotaItem[]> {
    try {
      const usage = await fetchCodexUsage();
      return mapCodexUsageToQuotaItems(usage);
    } catch (err) {
      return [
        {
          id: 'codex-error',
          name: 'Codex',
          status: 'error',
          used: 0,
          total: 0,
          remaining: 0,
          unit: '%',
          resetAt: null,
          error: err instanceof Error ? err.message : String(err),
        },
      ];
    }
  }
}
