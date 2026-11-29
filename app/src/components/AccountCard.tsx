import { AlertTriangle, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { QuotaItem, QuotaStatus } from '../types';

export interface AccountGroup {
  account: string;
  items: QuotaItem[];
}

interface SlotDef {
  key: string;
  label: string;
  match: (label: string) => boolean;
}

const SLOTS: SlotDef[] = [
  {
    key: 'gemini-5h',
    label: 'Gemini (5h)',
    match: (l) => l.includes('gemini') && l.includes('5h'),
  },
  {
    key: 'gemini-weekly',
    label: 'Gemini (Weekly)',
    match: (l) => l.includes('gemini') && l.includes('weekly'),
  },
  {
    key: 'claude-5h',
    label: 'Claude/GPT (5h)',
    match: (l) => (l.includes('claude') || l.includes('gpt')) && l.includes('5h'),
  },
  {
    key: 'claude-weekly',
    label: 'Claude/GPT (Weekly)',
    match: (l) => (l.includes('claude') || l.includes('gpt')) && l.includes('weekly'),
  },
];

const STATUS_META: Record<
  QuotaStatus,
  { badgeClass: string; barClass: string; Icon: typeof CheckCircle2 }
> = {
  healthy: { badgeClass: 'badge-healthy', barClass: 'bar-healthy', Icon: CheckCircle2 },
  warning: { badgeClass: 'badge-warning', barClass: 'bar-warning', Icon: AlertTriangle },
  critical: { badgeClass: 'badge-critical', barClass: 'bar-critical', Icon: AlertTriangle },
  exhausted: { badgeClass: 'badge-exhausted', barClass: 'bar-exhausted', Icon: XCircle },
  error: { badgeClass: 'badge-error', barClass: 'bar-error', Icon: XCircle },
};

function stripAccountPrefix(platform: string): string {
  const idx = platform.indexOf('·');
  return idx >= 0 ? platform.slice(idx + 1).trim() : platform.trim();
}

function formatShortReset(resetAt: string | null): string {
  if (!resetAt) return '—';
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return resetAt;

  const diffMs = date.getTime() - Date.now();
  if (diffMs <= 0) return 'Now';

  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m`;

  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${min}`;
}

function getWorstStatus(items: QuotaItem[]): QuotaStatus {
  const order: QuotaStatus[] = ['error', 'exhausted', 'critical', 'warning', 'healthy'];
  for (const s of order) {
    if (items.some((i) => i.status === s)) return s;
  }
  return 'healthy';
}

function remainingPct(item: QuotaItem): number {
  if (item.total <= 0) return 0;
  return Math.round(Math.min(100, Math.max(0, (item.remaining / item.total) * 100)));
}

export function AccountCard({ group }: { group: AccountGroup }) {
  const { account, items } = group;
  const worstStatus = getWorstStatus(items);
  const accountMeta = STATUS_META[worstStatus] ?? STATUS_META.healthy;
  const AccountIcon = accountMeta.Icon;

  const matchedIds = new Set<QuotaItem>();
  const slotItems = SLOTS.map((slot) => {
    const found = items.find((item) => {
      const label = stripAccountPrefix(item.platform).toLowerCase();
      return slot.match(label);
    });
    if (found) matchedIds.add(found);
    return { slot, item: found };
  });

  const extraItems = items.filter((item) => !matchedIds.has(item));
  const errors = items.filter((i) => i.error).map((i) => i.error as string);

  return (
    <article className="account-card">
      <div className="account-card-header">
        <h2 className="account-name">{account}</h2>
        <span className={`status-badge ${accountMeta.badgeClass}`}>
          <AccountIcon size={12} />
          {worstStatus}
        </span>
      </div>

      {slotItems.some((s) => s.item) && (
        <div className="quota-2x2">
          {slotItems.map(({ slot, item }) => {
            if (!item) {
              return (
                <div key={slot.key} className="quota-cell quota-cell-empty">
                  <div className="cell-top">
                    <span className="cell-label">{slot.label}</span>
                    <span className="cell-pct">—</span>
                  </div>
                  <div className="progress-track-slim" />
                  <div className="cell-reset">
                    <Clock size={10} /> —
                  </div>
                </div>
              );
            }

            const pct = remainingPct(item);
            const meta = STATUS_META[item.status] ?? STATUS_META.healthy;

            return (
              <div key={slot.key} className="quota-cell">
                <div className="cell-top">
                  <span className="cell-label">{slot.label}</span>
                  <span className="cell-pct">{pct}%</span>
                </div>
                <div
                  className="progress-track-slim"
                  aria-label={`${slot.label} ${pct}% remaining`}
                >
                  <div
                    className={`progress-fill ${meta.barClass}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="cell-reset">
                  <Clock size={10} />
                  <span>{formatShortReset(item.resetAt)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {extraItems.length > 0 && (
        <div className="extra-items">
          {extraItems.map((item, idx) => {
            const pct = remainingPct(item);
            const meta = STATUS_META[item.status] ?? STATUS_META.healthy;
            const label = stripAccountPrefix(item.platform);
            return (
              <div key={item.id ?? `${label}-${idx}`} className="quota-cell">
                <div className="cell-top">
                  <span className="cell-label">{label}</span>
                  <span className="cell-pct">{pct}%</span>
                </div>
                <div className="progress-track-slim">
                  <div
                    className={`progress-fill ${meta.barClass}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="cell-reset">
                  <Clock size={10} />
                  <span>{formatShortReset(item.resetAt)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {errors.length > 0 && (
        <p className="account-error" role="alert">
          {errors[0]}
        </p>
      )}
    </article>
  );
}
