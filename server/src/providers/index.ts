import type { QuotaProvider } from '../types.js';
import { AntigravityProvider } from './antigravity.js';
import { OrcaProvider } from './orca.js';

export function createDefaultProviders(): QuotaProvider[] {
  return [
    process.env.USE_MOCK_PROVIDER === 'true' ? new AntigravityProvider() : new OrcaProvider(),
  ];
}
