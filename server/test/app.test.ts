import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import type { QuotaProvider } from "../src/types.js";

const TEST_TOKEN = "test-secret-token";

describe("Telescopefish Server API", () => {
  it("GET /api/health returns 200 with ok and timestamp", async () => {
    const app = createApp({ accessToken: TEST_TOKEN });
    const res = await app.request("/api/health");

    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; timestamp: string };
    assert.equal(body.ok, true);
    assert.ok(Date.parse(body.timestamp) > 0);
  });

  it("GET /api/quotas returns 401 when Authorization header is missing", async () => {
    const app = createApp({ accessToken: TEST_TOKEN });
    const res = await app.request("/api/quotas");

    assert.equal(res.status, 401);
    const body = (await res.json()) as { error: string; message: string };
    assert.equal(body.error, "UNAUTHORIZED");
    assert.equal(body.message, "Invalid or missing access token");
  });

  it("GET /api/quotas returns 401 when token is invalid", async () => {
    const app = createApp({ accessToken: TEST_TOKEN });
    const res = await app.request("/api/quotas", {
      headers: { Authorization: "Bearer wrong-token" },
    });

    assert.equal(res.status, 401);
    const body = (await res.json()) as { error: string; message: string };
    assert.equal(body.error, "UNAUTHORIZED");
  });

  it("GET /api/quotas returns 200 with antigravity quota and supports caching + ?refresh=true", async () => {
    let calls = 0;
    const mockProvider: QuotaProvider = {
      id: "antigravity",
      name: "反重力 (Antigravity)",
      async fetchQuota() {
        calls += 1;
        return {
          id: "antigravity",
          name: "反重力 (Antigravity)",
          status: "ok",
          used: 320,
          total: 1000,
          remaining: 680,
          unit: "credits",
          resetAt: "2026-12-01T00:00:00.000Z",
          error: null,
        };
      },
    };

    const app = createApp({
      accessToken: TEST_TOKEN,
      cacheTtlMs: 60_000,
      providers: [mockProvider],
    });

    // First request: cache miss
    const res1 = await app.request("/api/quotas", {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    assert.equal(res1.status, 200);
    const body1 = (await res1.json()) as {
      updatedAt: string;
      cached: boolean;
      items: Array<{ id: string; status: string; remaining: number }>;
    };
    assert.equal(body1.cached, false);
    assert.equal(body1.items.length, 1);
    assert.equal(body1.items[0].id, "antigravity");
    assert.equal(body1.items[0].status, "ok");
    assert.equal(body1.items[0].remaining, 680);
    assert.equal(calls, 1);

    // Second request: cache hit
    const res2 = await app.request("/api/quotas", {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    assert.equal(res2.status, 200);
    const body2 = (await res2.json()) as { cached: boolean };
    assert.equal(body2.cached, true);
    assert.equal(calls, 1);

    // Third request with ?refresh=true: bypasses cache
    const res3 = await app.request("/api/quotas?refresh=true", {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    assert.equal(res3.status, 200);
    const body3 = (await res3.json()) as { cached: boolean };
    assert.equal(body3.cached, false);
    assert.equal(calls, 2);
  });
});
