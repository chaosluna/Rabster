export type QuotaStatus = "ok" | "error";

export interface QuotaItem {
  id: string;
  name: string;
  status: QuotaStatus;
  used: number;
  total: number;
  remaining: number;
  unit: string;
  resetAt: string | null;
  error: string | null;
}

export interface QuotasResponse {
  updatedAt: string;
  cached: boolean;
  items: QuotaItem[];
}

export interface HealthResponse {
  ok: boolean;
  timestamp: string;
}

export interface ErrorResponse {
  error: string;
  message: string;
}

/**
 * Adapter interface for platform quota providers.
 * Implement this interface to add support for a new platform.
 */
export interface QuotaProvider {
  readonly id: string;
  readonly name: string;
  fetchQuota(): Promise<QuotaItem>;
  fetchAllQuotas?(): Promise<QuotaItem[]>;
}
