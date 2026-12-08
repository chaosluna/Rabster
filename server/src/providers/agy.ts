import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { QuotaItem, QuotaProvider } from '../types.js';

const execFileAsync = promisify(execFile);

interface AgyBucket {
  id?: string;
  name?: string;
  window?: string;
  remaining_fraction?: number;
  reset_time?: string | null;
}

interface AgyGroup {
  name?: string;
  buckets?: AgyBucket[];
}

interface AgyUsageResponse {
  command?: {
    name?: string;
    data?: {
      groups?: AgyGroup[];
    };
  };
}

export class AgyMultiAccountProvider implements QuotaProvider {
  id = 'agy-multi';
  name = 'Antigravity Multi-Account';

  async fetchQuota(): Promise<QuotaItem> {
    const items = await this.fetchAllQuotas();
    return (
      items[0] ?? {
        id: 'agy-multi',
        name: 'Antigravity',
        status: 'error',
        used: 0,
        total: 0,
        remaining: 0,
        unit: '%',
        resetAt: null,
        error: 'No Antigravity accounts found',
      }
    );
  }

  async fetchAllQuotas(): Promise<QuotaItem[]> {
    const accountsDir = process.env.AGY_ACCOUNTS_DIR || '/root/.agy-accounts';
    const agyBin = process.env.AGY_BIN || '/root/.local/bin/agy';

    if (!existsSync(accountsDir)) {
      return [
        {
          id: 'agy-multi',
          name: 'Antigravity',
          status: 'error',
          used: 0,
          total: 0,
          remaining: 0,
          unit: '%',
          resetAt: null,
          error: `Accounts directory not found: ${accountsDir}`,
        },
      ];
    }

    const accountNames = readdirSync(accountsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    const results = await Promise.all(
      accountNames.map(async (account): Promise<QuotaItem[]> => {
        const homeDir = join(accountsDir, account);
        const tokenPath = join(homeDir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');

        if (!existsSync(tokenPath)) {
          return [
            {
              id: `${account}-unconfigured`,
              name: `${account} (未登录)`,
              status: 'error',
              used: 0,
              total: 0,
              remaining: 0,
              unit: '%',
              resetAt: null,
              error: `Run: HOME=${homeDir} ${agyBin} login`,
            },
          ];
        }

        try {
          let stdout = '';
          let lastErr: unknown;
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const res = await execFileAsync(
                agyBin,
                ['-p', '/usage', '--output-format', 'json'],
                {
                  timeout: 60000,
                  env: { ...process.env, HOME: homeDir },
                },
              );
              stdout = res.stdout;
              lastErr = undefined;
              break;
            } catch (err) {
              lastErr = err;
            }
          }
          if (lastErr) throw lastErr;

          const parsed = JSON.parse(stdout) as AgyUsageResponse;
          const groups = parsed.command?.data?.groups ?? [];
          const items: QuotaItem[] = [];

          for (const group of groups) {
            const groupLabel = group.name ?? 'AGY';
            for (const bucket of group.buckets ?? []) {
              const remainingFrac =
                typeof bucket.remaining_fraction === 'number' ? bucket.remaining_fraction : 0;
              const remaining = Math.round(remainingFrac * 100);
              const used = Math.max(0, 100 - remaining);
              const winLabel = bucket.window === '5h' ? '5h' : bucket.window === 'weekly' ? 'Weekly' : bucket.window ?? '';

              items.push({
                id: `${account}-${bucket.id ?? `${groupLabel}-${winLabel}`}`,
                name: `${account} · ${groupLabel} (${winLabel})`,
                status: 'ok',
                used,
                total: 100,
                remaining,
                unit: '%',
                resetAt: bucket.reset_time ?? null,
                error: null,
              });
            }
          }

          return items;
        } catch (err) {
          return [
            {
              id: `${account}-error`,
              name: account,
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
      }),
    );

    return results.flat();
  }
}
