import type { QuotaProvider } from '../types.js';
import { AgyMultiAccountProvider } from './agy.js';
import { AntigravityProvider } from './antigravity.js';

export function createDefaultProviders(): QuotaProvider[] {
  return [
    process.env.USE_MOCK_PROVIDER === 'true'
      ? new AntigravityProvider()
      : new AgyMultiAccountProvider(),
  ];
}
