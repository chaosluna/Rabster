import type { QuotaProvider } from '../types.js';
import { AntigravityProvider } from './antigravity.js';
import { OrcaProvider } from './orca.js';

export const providers: QuotaProvider[] = [
  process.env.USE_MOCK_PROVIDER === 'true' ? new AntigravityProvider() : new OrcaProvider(),
];
