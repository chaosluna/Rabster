import { useState } from 'react';
import { X } from 'lucide-react';
import { AppSettings } from '../types';

interface SettingsModalProps {
  settings: AppSettings;
  onSave: (next: AppSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ settings, onSave, onClose }: SettingsModalProps) {
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [serverAccessToken, setServerAccessToken] = useState(settings.serverAccessToken);
  const [demoMode, setDemoMode] = useState(settings.demoMode);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      serverUrl: serverUrl.trim(),
      serverAccessToken: serverAccessToken.trim(),
      demoMode,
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
