import type { QuotaProvider } from "../types.js";
import { AntigravityProvider } from "./antigravity.js";

export function createDefaultProviders(): QuotaProvider[] {
  return [new AntigravityProvider()];
}
