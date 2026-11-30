import { useState } from 'react';
import { X } from 'lucide-react';
import { AppSettings } from '../types';
import { APP_VERSION, checkAppVersion } from '../api';

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ settings, onSave, onClose }: SettingsModalProps) {
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [serverAccessToken, setServerAccessToken] = useState(settings.serverAccessToken);
  const [demoMode, setDemoMode] = useState(settings.demoMode);
  const [widgetReuseCacheOnError, setWidgetReuseCacheOnError] = useState(
    settings.widgetReuseCacheOnError ?? true,
  );
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const handleCheckUpdate = async () => {
    const trimmedUrl = serverUrl.trim().replace(/\/+$/, '');
    if (!trimmedUrl) {
      setUpdateStatus('Please enter a Server URL first.');
      return;
    }
    setCheckingUpdate(true);
    setUpdateStatus(null);
    try {
      const { version, apkUrl } = await checkAppVersion();
      if (version && version !== APP_VERSION && apkUrl) {
        setUpdateStatus(`Updating to v${version}...`);
        (window as any).AndroidWidgetBridge?.downloadAndInstallApk(apkUrl, '');
      } else {
        setUpdateStatus('Already up to date');
      }
    } catch (err) {
      setUpdateStatus(err instanceof Error ? err.message : 'Failed to check for updates');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      serverUrl: serverUrl.trim(),
      serverAccessToken: serverAccessToken.trim(),
      demoMode,
      widgetReuseCacheOnError,
    });
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Settings">
      <div className="modal-panel">
        <div className="modal-header">
          <h2>Server Settings</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="settings-form">
          <label className="field">
            <span>Server URL</span>
            <input
              type="url"
              placeholder="https://your-rabster-server.example.com"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              disabled={demoMode}
            />
          </label>

          <label className="field">
            <span>Server Access Token</span>
            <input
              type="password"
              placeholder="Bearer token (optional)"
              value={serverAccessToken}
              onChange={(e) => setServerAccessToken(e.target.value)}
              disabled={demoMode}
            />
          </label>

          <label className="toggle-field">
            <input
              type="checkbox"
              checked={demoMode}
              onChange={(e) => setDemoMode(e.target.checked)}
            />
            <div>
              <strong>Use Demo / Mock Mode</strong>
              <p>Show sample quota data when no server is configured.</p>
            </div>
          </label>

          <label className="toggle-field">
            <input
              type="checkbox"
              checked={widgetReuseCacheOnError}
              onChange={(e) => setWidgetReuseCacheOnError(e.target.checked)}
            />
            <div>
              <strong>Widget: reuse cached data on error</strong>
              <p>Keep showing the last fetched widget data if refresh fails.</p>
            </div>
          </label>

          <div className="field">
            <span>App Version: v{APP_VERSION}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={handleCheckUpdate}
                disabled={checkingUpdate || !serverUrl.trim()}
              >
                {checkingUpdate ? 'Checking...' : 'Check for Updates'}
              </button>
              {updateStatus && <span>{updateStatus}</span>}
            </div>
          </div>

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary">
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
