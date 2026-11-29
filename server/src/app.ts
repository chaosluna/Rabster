import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { TtlCache } from "./cache.js";
import { bearerAuth } from "./middleware/auth.js";
import { createDefaultProviders } from "./providers/index.js";
import type {
  HealthResponse,
  QuotaItem,
  QuotaProvider,
  QuotasResponse,
} from "./types.js";

export interface AppOptions {
  accessToken: string;
  cacheTtlMs?: number;
  providers?: QuotaProvider[];
}

export function createApp(options: AppOptions): Hono {
  const app = new Hono();
  app.use("*", cors());
  const providers = options.providers ?? createDefaultProviders();
  const cache = new TtlCache<QuotasResponse>(options.cacheTtlMs ?? 60_000);

  app.get("/api/health", (c) => {
    const body: HealthResponse = {
      ok: true,
      timestamp: new Date().toISOString(),
    };
    return c.json(body, 200);
  });

  app.get("/api/quotas", bearerAuth(options.accessToken), async (c) => {
    const refresh = c.req.query("refresh") === "true";

    if (!refresh) {
      const cached = cache.get();
      if (cached) {
        return c.json({ ...cached, cached: true }, 200);
      }
    }

    const nestedItems: QuotaItem[][] = await Promise.all(
      providers.map(async (provider): Promise<QuotaItem[]> => {
        try {
          if (provider.fetchAllQuotas) {
            return await provider.fetchAllQuotas();
          }
          return [await provider.fetchQuota()];
        } catch (err) {
          return [
            {
              id: provider.id,
              name: provider.name,
              status: "error",
              used: 0,
              total: 0,
              remaining: 0,
              unit: "credits",
              resetAt: null,
              error: err instanceof Error ? err.message : String(err),
            },
          ];
        }
      })
    );
    const items: QuotaItem[] = nestedItems.flat();

    const response: QuotasResponse = {
      updatedAt: new Date().toISOString(),
      cached: false,
      items,
    };

    cache.set(response);
    return c.json(response, 200);
  });

  app.get("/api/app/version", bearerAuth(options.accessToken), async (c) => {
    const releasesDir =
      process.env.APP_RELEASES_DIR || "/opt/telescopefish/releases";
    try {
      const raw = await readFile(join(releasesDir, "version.json"), "utf8");
      return c.json(JSON.parse(raw), 200);
    } catch {
      return c.json({ version: "0.1.0", notes: "" }, 200);
    }
  });

  app.get("/api/app/latest.apk", bearerAuth(options.accessToken), async (c) => {
    const releasesDir =
      process.env.APP_RELEASES_DIR || "/opt/telescopefish/releases";
    try {
      const apk = await readFile(join(releasesDir, "latest.apk"));
      return c.body(apk, 200, {
        "Content-Type": "application/vnd.android.package-archive",
        "Content-Disposition": 'attachment; filename="Telescopefish-latest.apk"',
      });
    } catch {
      return c.json({ error: "NOT_FOUND", message: "APK not found" }, 404);
    }
  });

  return app;
}
