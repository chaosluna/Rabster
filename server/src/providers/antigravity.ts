import type { QuotaItem, QuotaProvider } from "../types.js";

/**
 * Mock Antigravity quota provider.
 * Replace `fetchQuota` with real API/scraping logic using server-side
 * environment variables (e.g. ANTIGRAVITY_API_KEY / ANTIGRAVITY_COOKIE).
 */
export class AntigravityProvider implements QuotaProvider {
  readonly id = "antigravity";
  readonly name = "反重力 (Antigravity)";

  async fetchQuota(): Promise<QuotaItem> {
    const total = 1000;
    const used = 320;
    const remaining = total - used;

    return {
      id: this.id,
      name: this.name,
      status: "ok",
      used,
      total,
      remaining,
      unit: "credits",
      resetAt: "2026-12-01T00:00:00.000Z",
      error: null,
    };
  }
}
