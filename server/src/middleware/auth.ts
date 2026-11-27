import type { MiddlewareHandler } from "hono";
import type { ErrorResponse } from "../types.js";

export function bearerAuth(expectedToken: string): MiddlewareHandler {
  return async (c, next) => {
    const authHeader = c.req.header("Authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : null;

    if (!expectedToken || !token || token !== expectedToken) {
      const body: ErrorResponse = {
        error: "UNAUTHORIZED",
        message: "Invalid or missing access token",
      };
      return c.json(body, 401);
    }

    await next();
  };
}
