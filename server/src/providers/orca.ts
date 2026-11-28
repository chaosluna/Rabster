import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { QuotaItem, QuotaProvider } from '../types.js';

const execFileAsync = promisify(execFile);

interface OrcaRateLimitEntry {
  provider?: string;
  status?: string;
  error?: string | null;
  updatedAt?: number;
  session?: {
    used?: number;
    limit?: number;
    remaining?: number;
    resetAt?: string | number | null;
    unit?: string;
  } | null;
  weekly?: {
    used?: number;
    limit?: number;
    remaining?: number;
    resetAt?: string | number | null;
    unit?: string;
  } | null;
}

interface OrcaAccountListResponse {
  ok?: boolean;
  result?: {
    rateLimits?: Record<string, OrcaRateLimitEntry>;
  };
}

function toIsoString(val: string | number | null | undefined): string | null {
  if (val == null) return null;
  if (typeof val === 'number') return new Date(val).toISOString();
  return val;
}

export class OrcaProvider implements QuotaProvider {
  id = 'orca';
  name = 'Orca Rate Limits';

  async fetchQuota(): Promise<QuotaItem> {
    const items = await this.fetchAllQuotas();
    return (
      items[0] ?? {
        id: 'orca',
        name: 'Orca',
        status: 'error',
        used: 0,
        total: 0,
        remaining: 0,
        unit: 'credits',
        resetAt: null,
        error: 'No rate limit data returned from Orca',
      }
    );
  }

  async fetchAllQuotas(): Promise<QuotaItem[]> {
    const orcaBin = process.env.ORCA_CLI_COMMAND || 'orca';
    const { stdout } = await execFileAsync(orcaBin, ['account', 'list', '--json'], {
      timeout: 15000,
    });

    const parsed = JSON.parse(stdout) as OrcaAccountListResponse;
    const rateLimits = parsed.result?.rateLimits ?? {};
    const items: QuotaItem[] = [];

    for (const [key, entry] of Object.entries(rateLimits)) {
      const windowData = entry.session ?? entry.weekly;
      const total = windowData?.limit ?? 0;
      const used = windowData?.used ?? 0;
      const remaining =
        windowData?.remaining ?? (total > 0 ? Math.max(0, total - used) : 0);

      items.push({
        id: key,
        name: entry.provider ? `${entry.provider.toUpperCase()} (${key})` : key,
        status: entry.status === 'ok' || windowData ? 'ok' : 'error',
        used,
        total,
        remaining,
        unit: windowData?.unit ?? 'credits',
        resetAt: toIsoString(windowData?.resetAt),
        error: entry.error ?? null,
      });
    }

    return items;
  }
}
