import { Clock, AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { QuotaItem, QuotaStatus } from '../types';

interface QuotaCardProps {
  item: QuotaItem;
}

const STATUS_META: Record<
  QuotaStatus,
  { label: string; badgeClass: string; barClass: string; Icon: typeof CheckCircle2 }
> = {
  healthy: {
    label: 'Healthy',
    badgeClass: 'badge-healthy',
    barClass: 'bar-healthy',
    Icon: CheckCircle2,
  },
  warning: {
    label: 'Warning',
    badgeClass: 'badge-warning',
    barClass: 'bar-warning',
    Icon: AlertTriangle,
  },
  critical: {
    label: 'Critical',
    badgeClass: 'badge-critical',
    barClass: 'bar-critical',
    Icon: AlertTriangle,
  },
  exhausted: {
    label: 'Exhausted',
    badgeClass: 'badge-exhausted',
    barClass: 'bar-exhausted',
    Icon: XCircle,
  },
  error: {
    label: 'Error',
    badgeClass: 'badge-error',
    barClass: 'bar-error',
    Icon: XCircle,
  },
};

function formatResetAt(resetAt: string | null): string {
  if (!resetAt) return 'No reset scheduled';
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return resetAt;

  const diffMs = date.getTime() - Date.now();
  if (diffMs <= 0) return 'Resetting soon';

  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `Resets in ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `Resets in ${hours}h ${mins % 60}m`;
  const days = Math.floor(hours / 24);
  return `Resets in ${days}d ${hours % 24}h`;
}

export function QuotaCard({ item }: QuotaCardProps) {
  const meta = STATUS_META[item.status] ?? STATUS_META.healthy;
  const { Icon } = meta;
  const pct =
    item.total > 0 ? Math.min(100, Math.max(0, (item.used / item.total) * 100)) : 0;

  return (
    <article className="quota-card">
      <div className="quota-card-header">
        <h2 className="quota-platform">{item.platform}</h2>
        <span className={`status-badge ${meta.badgeClass}`}>
          <Icon size={14} />
          {meta.label}
        </span>
      </div>

      <div className="quota-metrics">
        <div className="metric">
          <span className="metric-label">Used</span>
          <span className="metric-value">
            {item.used.toLocaleString()} <small>{item.unit}</small>
          </span>
        </div>
        <div className="metric">
          <span className="metric-label">Remaining</span>
          <span className="metric-value">
            {item.remaining.toLocaleString()} <small>{item.unit}</small>
          </span>
        </div>
        <div className="metric">
          <span className="metric-label">Total</span>
          <span className="metric-value">
            {item.total.toLocaleString()} <small>{item.unit}</small>
          </span>
        </div>
      </div>

      <div className="progress-track" aria-label={`${pct.toFixed(0)}% used`}>
        <div className={`progress-fill ${meta.barClass}`} style={{ width: `${pct}%` }} />
      </div>

      <div className="quota-footer">
        <span className="reset-info">
          <Clock size={14} />
          {formatResetAt(item.resetAt)}
        </span>
        <span className="pct-text">{pct.toFixed(0)}%</span>
      </div>

      {item.error && <p className="quota-error">{item.error}</p>}
    </article>
  );
}
