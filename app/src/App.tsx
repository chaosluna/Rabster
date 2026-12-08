import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Settings, Server, Sparkles, BarChart3, Video } from 'lucide-react';
import { fetchQuotas, loadSettings, saveSettings } from './api';
import { AccountCard, AccountGroup } from './components/AccountCard';
import { SettingsModal } from './components/SettingsModal';
import { TimelapseTab } from './components/TimelapseTab';
import { pushBackHandler } from './androidBack';
import { AppSettings, QuotaItem } from './types';
import './App.css';

function groupQuotasByAccount(quotas: QuotaItem[]): AccountGroup[] {
  const map = new Map<string, QuotaItem[]>();
  for (const item of quotas) {
    const idx = item.platform.indexOf('·');
    const account = idx >= 0 ? item.platform.slice(0, idx).trim() : item.platform.trim();
    const list = map.get(account);
    if (list) {
      list.push(item);
    } else {
      map.set(account, [item]);
    }
  }
  return Array.from(map.entries()).map(([account, items]) => ({ account, items }));
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [quotas, setQuotas] = useState<QuotaItem[]>([]);
  const [isDemo, setIsDemo] = useState<boolean>(settings.demoMode);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<'quotas' | 'timelapse'>('quotas');

  const touchStartY = useRef<number | null>(null);

  const loadData = useCallback(
    async (refresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchQuotas(settings, refresh);
        setQuotas(result.quotas);
        setIsDemo(result.isDemo);
        setLastUpdated(new Date());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load quotas');
      } finally {
        setLoading(false);
      }
    },
    [settings],
  );

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (!settingsOpen) return;
    return pushBackHandler(() => setSettingsOpen(false));
  }, [settingsOpen]);

  const handleSaveSettings = (next: AppSettings) => {
    saveSettings(next);
    setSettings(next);
    setSettingsOpen(false);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (activeTab !== 'quotas' || settingsOpen) {
      touchStartY.current = null;
      return;
    }
    if (window.scrollY === 0) {
      touchStartY.current = e.touches[0].clientY;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartY.current === null) return;
    const delta = e.changedTouches[0].clientY - touchStartY.current;
    touchStartY.current = null;
    if (activeTab === 'quotas' && !settingsOpen && delta > 72 && !loading) {
      loadData(true);
    }
  };

  return (
    <div
      className="app-shell"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <header className="app-header">
        <div className="brand">
          <div className="brand-title-row">
            <h1>Rabster</h1>
            {isDemo ? (
              <span className="mode-pill mode-demo">
                <Sparkles size={12} /> Demo Mode
              </span>
            ) : (
              <span className="mode-pill mode-live">
                <Server size={12} /> Live
              </span>
            )}
          </div>
          <p className="subtitle">
            {lastUpdated
              ? `Updated ${lastUpdated.toLocaleTimeString()}`
              : 'AI Quota Monitor'}
          </p>
        </div>

        <div className="header-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => loadData(true)}
            disabled={loading}
            aria-label="Refresh quotas"
          >
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
            <span className="hide-xs">{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
          >
            <Settings size={16} />
            <span className="hide-xs">Settings</span>
          </button>
        </div>
      </header>

      <nav className="tab-bar" aria-label="Main navigation">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'quotas' ? 'tab-btn-active' : ''}`}
          onClick={() => setActiveTab('quotas')}
        >
          <BarChart3 size={16} />
          <span>Quotas</span>
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'timelapse' ? 'tab-btn-active' : ''}`}
          onClick={() => setActiveTab('timelapse')}
        >
          <Video size={16} />
          <span>屏幕延时</span>
        </button>
      </nav>

      <main className="dashboard-main">
        {activeTab === 'timelapse' ? (
          <TimelapseTab />
        ) : (
          <>
            {error && (
              <div className="error-banner" role="alert">
                <span>{error}</span>
                <button type="button" onClick={() => setSettingsOpen(true)}>
                  Check Settings
                </button>
              </div>
            )}

            {!loading && quotas.length === 0 && !error ? (
              <div className="empty-state">
                <p>No quota data available.</p>
                <button type="button" className="btn-primary" onClick={() => loadData(true)}>
                  Refresh
                </button>
              </div>
            ) : (
              <section className="account-list" aria-label="Account quota cards">
                {groupQuotasByAccount(quotas).map((group) => (
                  <AccountCard key={group.account} group={group} />
                ))}
              </section>
            )}
          </>
        )}
      </main>

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          onSave={handleSaveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
