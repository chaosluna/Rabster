import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { QuotaItem, QuotaProvider } from '../types.js';

const execFileAsync = promisify(execFile);

interface OrcaRateWindow {
  usedPercent?: number;
  windowMinutes?: number;
  resetsAt?: number | null;
  resetDescription?: string | null;
}

interface OrcaRateLimitEntry {
  provider?: string;
  status?: string;
  error?: string | null;
  updatedAt?: number;
  session?: OrcaRateWindow | null;
  weekly?: OrcaRateWindow | null;
}

interface OrcaAccountListResponse {
  ok?: boolean;
  result?: {
    rateLimits?: Record<string, unknown>;
  };
}

function toIsoString(resetsAt: number | null | undefined): string | null {
  if (typeof resetsAt !== 'number' || resetsAt <= 0) return null;
  return new Date(resetsAt).toISOString();
}

function buildWindowItem(
  id: string,
  name: string,
  status: 'ok' | 'error',
  windowData: OrcaRateWindow | null | undefined,
  error: string | null | undefined,
): QuotaItem {
  const used = typeof windowData?.usedPercent === 'number' ? windowData.usedPercent : 0;
  const total = windowData ? 100 : 0;
  const remaining = windowData ? Math.max(0, 100 - used) : 0;
  return {
    id,
    name,
    status,
    used,
    total,
    remaining,
    unit: '%',
    resetAt: toIsoString(windowData?.resetsAt),
    error: error ?? null,
  };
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
        unit: '%',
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

    for (const [key, rawEntry] of Object.entries(rateLimits)) {
      if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
        continue;
      }
      const entry = rawEntry as OrcaRateLimitEntry;
      if (typeof entry.provider !== 'string') {
        continue;
      }

      const label = entry.provider.toUpperCase();
      const status: 'ok' | 'error' = entry.status === 'ok' ? 'ok' : 'error';

      if (entry.session && entry.weekly) {
        items.push(
          buildWindowItem(`${key}-5h`, `${label} (5h)`, status, entry.session, entry.error),
          buildWindowItem(`${key}-weekly`, `${label} (Weekly)`, status, entry.weekly, entry.error),
        );
      } else {
        items.push(
          buildWindowItem(key, label, status, entry.session ?? entry.weekly, entry.error),
        );
      }
    }

    // Put 'ok' providers first so active ones (e.g. antigravity) appear at the top
    items.sort((a, b) => (a.status === 'ok' ? -1 : 1) - (b.status === 'ok' ? -1 : 1));
    return items;
  }
}
