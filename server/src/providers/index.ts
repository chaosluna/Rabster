import type { QuotaProvider } from '../types.js';
import { AgyMultiAccountProvider } from './agy.js';
import { AntigravityProvider } from './antigravity.js';
import { CodexProvider } from './codex.js';

export function createDefaultProviders(): QuotaProvider[] {
  if (process.env.USE_MOCK_PROVIDER === 'true') {
    return [new AntigravityProvider()];
  }
  return [new AgyMultiAccountProvider(), new CodexProvider()];
}
