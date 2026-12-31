import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  fetchCodexUsage,
  getCodexAuthPath,
  type CodexUsageResponse,
} from './providers/codex.js';

const execFileAsync = promisify(execFile);

export interface AgyBucket {
  id?: string;
  name?: string;
  window?: string;
  remaining_fraction?: number;
  reset_time?: string | null;
}

export interface AgyGroup {
  name?: string;
  buckets?: AgyBucket[];
}

export interface AgyUsageResponse {
  command?: {
    name?: string;
    data?: {
      groups?: AgyGroup[];
    };
  };
}

export function parseWarmupHours(raw: string | undefined = process.env.WARMUP_HOURS): Set<number> {
  const value = (raw ?? '9,14,19').trim();
  if (!value) return new Set();

  const hours = new Set<number>();
  for (const part of value.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const hour = Number(trimmed);
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23) {
      hours.add(hour);
    }
  }
  return hours;
}

export function getShanghaiDateHour(now: Date = new Date()): { dateKey: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const getPart = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';

  const year = getPart('year');
  const month = getPart('month');
  const day = getPart('day');
  const rawHour = Number(getPart('hour'));
  const hour = rawHour === 24 ? 0 : rawHour;

  return {
    dateKey: `${year}-${month}-${day}`,
    hour,
  };
}

export function shouldWarmupUsage(usage: AgyUsageResponse, nowMs: number = Date.now()): boolean {
  const groups = usage.command?.data?.groups ?? [];
  for (const group of groups) {
    for (const bucket of group.buckets ?? []) {
      if (bucket.window !== '5h') continue;
      if (bucket.remaining_fraction !== 1) continue;
      if (!bucket.reset_time || new Date(bucket.reset_time).getTime() <= nowMs) {
        return true;
      }
    }
  }
  return false;
}

export function shouldWarmupCodexUsage(usage: CodexUsageResponse, nowMs: number = Date.now()): boolean {
  const windows = [usage.rate_limit?.primary_window, usage.rate_limit?.secondary_window].filter(
    (w): w is NonNullable<typeof w> => w != null,
  );
  const fiveHourWindow = windows.find((w) => w.limit_window_seconds === 18_000);
  if (!fiveHourWindow) {
    // No explicit 5h window reported (e.g. only weekly primary_window present),
    // trigger warmup so the 5h window starts if applicable.
    return true;
  }
  if (fiveHourWindow.used_percent !== 0) {
    return false;
  }
  return !fiveHourWindow.reset_at || fiveHourWindow.reset_at * 1000 <= nowMs;
}

export interface WarmupCycleOptions {
  accountsDir?: string;
  agyBin?: string;
  codexAuthPath?: string;
  codexBin?: string;
}

export async function runCodexWarmupCycle(options: WarmupCycleOptions = {}): Promise<void> {
  const authPath = options.codexAuthPath ?? getCodexAuthPath();
  const codexBin = options.codexBin ?? (process.env.CODEX_BIN || '/usr/local/bin/codex');

  if (!existsSync(authPath)) {
    return;
  }

  try {
    const usage = await fetchCodexUsage(authPath);
    if (!shouldWarmupCodexUsage(usage)) {
      console.log('[warmup] codex: skipped (window not eligible)');
      return;
    }

    const proc = execFileAsync(codexBin, ['exec', '--skip-git-repo-check', 'hi'], {
      timeout: 60_000,
    });
    proc.child.stdin?.end();
    const result = await proc;
    const preview = result.stdout.trim().slice(0, 120);
    console.log(`[warmup] codex: triggered warmup -> ${preview || '(ok)'}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[warmup] codex: failed (${message})`);
  }
}

export async function runWarmupCycle(options: WarmupCycleOptions = {}): Promise<void> {
  const accountsDir = options.accountsDir ?? (process.env.AGY_ACCOUNTS_DIR || '/root/.agy-accounts');
  const agyBin = options.agyBin ?? (process.env.AGY_BIN || '/root/.local/bin/agy');

  if (!existsSync(accountsDir)) {
    console.warn(`[warmup] Accounts directory not found: ${accountsDir}`);
    return;
  }

  const accountNames = readdirSync(accountsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  for (const account of accountNames) {
    const homeDir = join(accountsDir, account);
    const tokenPath = join(homeDir, '.gemini', 'antigravity-cli', 'antigravity-oauth-token');

    if (!existsSync(tokenPath)) {
      continue;
    }

    try {
      const { stdout } = await execFileAsync(
        agyBin,
        ['-p', '/usage', '--output-format', 'json'],
        {
          timeout: 20_000,
          env: { ...process.env, HOME: homeDir },
        },
      );

      const usage = JSON.parse(stdout) as AgyUsageResponse;
      if (!shouldWarmupUsage(usage)) {
        console.log(`[warmup] ${account}: skipped (5h bucket not eligible)`);
        continue;
      }

      const result = await execFileAsync(agyBin, ['-p', 'hi'], {
        timeout: 20_000,
        env: { ...process.env, HOME: homeDir },
      });
      const preview = result.stdout.trim().slice(0, 120);
      console.log(`[warmup] ${account}: triggered warmup -> ${preview || '(ok)'}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[warmup] ${account}: failed (${message})`);
    }
  }

  await runCodexWarmupCycle(options);
}

export interface WarmupSchedulerOptions extends WarmupCycleOptions {
  hours?: Set<number>;
  intervalMs?: number;
}

export function startWarmupScheduler(options: WarmupSchedulerOptions = {}): () => void {
  const hours = options.hours ?? parseWarmupHours();
  const intervalMs = options.intervalMs ?? 60_000;
  let lastRunKey: string | null = null;

  const tick = () => {
    const { dateKey, hour } = getShanghaiDateHour();
    const runKey = `${dateKey}-${hour}`;
    if (!hours.has(hour) || lastRunKey === runKey) {
      return;
    }

    lastRunKey = runKey;
    console.log(`[warmup] Starting scheduled warmup for ${runKey} (Asia/Shanghai)`);
    void runWarmupCycle(options).catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[warmup] Unexpected error during warmup cycle: ${message}`);
    });
  };

  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();

  return () => clearInterval(timer);
}
