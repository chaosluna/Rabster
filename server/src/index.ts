import "dotenv/config";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { startWarmupScheduler } from "./warmup.js";

const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";
const accessToken = process.env.SERVER_ACCESS_TOKEN ?? "";
const cacheTtlMs = Number(process.env.CACHE_TTL_MS ?? 60_000);

if (!accessToken) {
  console.warn(
    "Warning: SERVER_ACCESS_TOKEN is not set. All /api/quotas requests will return 401."
  );
}

const app = createApp({ accessToken, cacheTtlMs });

serve({ fetch: app.fetch, port, hostname }, (info) => {
  console.log(`Telescopefish server listening on http://${hostname}:${info.port}`);
});

if (process.env.WARMUP_ENABLED !== "false") {
  startWarmupScheduler();
}
