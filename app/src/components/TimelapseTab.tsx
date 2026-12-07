import { useCallback, useEffect, useState } from 'react';
import { Film, Play, RefreshCw, Trash2, Video } from 'lucide-react';

interface TimelapseVideo {
  name: string;
  sizeBytes: number;
  path: string;
}

interface TimelapseStatus {
  enabled: boolean;
  running: boolean;
  intervalMinutes: number;
  endHour: number;
  endMinute: number;
  todayFrames: number;
  videos: TimelapseVideo[];
}

declare global {
  interface Window {
    AndroidTimelapseBridge?: {
      getStatus: () => string;
      saveConfig: (
        enabled: boolean,
        intervalMinutes: number,
        endHour: number,
        endMinute: number,
      ) => void;
      generateVideoNow: () => void;
      openVideo: (fileName: string) => void;
      deleteVideo: (fileName: string) => void;
    };
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function TimelapseTab() {
  const bridge = window.AndroidTimelapseBridge;
  const isAndroid = Boolean(bridge);

  const [status, setStatus] = useState<TimelapseStatus>({
    enabled: false,
    running: false,
    intervalMinutes: 1,
    endHour: 23,
    endMinute: 55,
    todayFrames: 0,
    videos: [],
  });

  const [enabled, setEnabled] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState(1);
  const [endTime, setEndTime] = useState('23:55');
  const [message, setMessage] = useState<string | null>(null);

  const refreshStatus = useCallback(() => {
    if (!bridge) return;
    try {
      const raw = bridge.getStatus();
      const parsed: TimelapseStatus = JSON.parse(raw);
      setStatus(parsed);
      setEnabled(parsed.enabled);
      setIntervalMinutes(parsed.intervalMinutes);
      setEndTime(`${pad2(parsed.endHour)}:${pad2(parsed.endMinute)}`);
    } catch (err) {
      console.error('Failed to read timelapse status', err);
    }
  }, [bridge]);

  useEffect(() => {
    refreshStatus();
    const timer = window.setInterval(refreshStatus, 5000);
    return () => window.clearInterval(timer);
  }, [refreshStatus]);

  const handleSave = () => {
    if (!bridge) return;
    const [hStr, mStr] = endTime.split(':');
    const endHour = Math.min(23, Math.max(0, Number(hStr) || 23));
    const endMinute = Math.min(59, Math.max(0, Number(mStr) || 55));
    const safeInterval = Math.min(60, Math.max(1, Number(intervalMinutes) || 1));

    bridge.saveConfig(enabled, safeInterval, endHour, endMinute);
    setMessage(
      enabled
        ? '已保存配置，若尚未开启无障碍服务，请在系统设置中开启「Rabster 屏幕延时」'
        : '已停止屏幕延时记录',
    );
    window.setTimeout(refreshStatus, 800);
  };

  const handleGenerateNow = () => {
    if (!bridge) return;
    bridge.generateVideoNow();
    setMessage('正在后台合成今日视频，请稍候刷新...');
    window.setTimeout(refreshStatus, 2000);
  };

  const handleOpenVideo = (name: string) => {
    bridge?.openVideo(name);
  };

  const handleDeleteVideo = (name: string) => {
    bridge?.deleteVideo(name);
    refreshStatus();
  };

  return (
    <section className="timelapse-panel" aria-label="Screen Timelapse">
      {!isAndroid && (
        <div className="error-banner" role="status">
          <span>当前非 Android 环境，屏幕延时录制与视频合成仅在 Android 手机端可用。</span>
        </div>
      )}

      <div className="timelapse-card">
        <div className="timelapse-card-header">
          <div className="timelapse-title-group">
            <Video size={18} />
            <h2>屏幕延时摄影</h2>
          </div>
          <span className={`mode-pill ${status.running ? 'mode-live' : 'mode-demo'}`}>
            {status.running ? '运行中' : '未运行'}
          </span>
        </div>

        <p className="timelapse-desc">
          开启后，仅在手机亮屏时按设定间隔自动记录画面，并在每日设定时间自动合成为 MP4 视频。
        </p>

        <div className="timelapse-stats">
          <div className="stat-box">
            <span className="stat-label">今日已截取</span>
            <span className="stat-value">{status.todayFrames} 张</span>
          </div>
          <div className="stat-box">
            <span className="stat-label">已生成视频</span>
            <span className="stat-value">{status.videos.length} 个</span>
          </div>
        </div>

        <div className="timelapse-form">
          <label className="form-row-toggle">
            <span>开启屏幕延时记录</span>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              disabled={!isAndroid}
            />
          </label>

          <label className="form-row">
            <span>截屏间隔（分钟）</span>
            <input
              type="number"
              min={1}
              max={60}
              value={intervalMinutes}
              onChange={(e) => setIntervalMinutes(Number(e.target.value))}
              disabled={!isAndroid}
            />
          </label>

          <label className="form-row">
            <span>每日自动合成时间</span>
            <input
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              disabled={!isAndroid}
            />
          </label>
        </div>

        {message && <p className="timelapse-msg">{message}</p>}

        <div className="timelapse-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={handleSave}
            disabled={!isAndroid}
          >
            保存并应用
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={handleGenerateNow}
            disabled={!isAndroid || status.todayFrames === 0}
          >
            <Film size={16} />
            <span>立即合成今日视频</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={refreshStatus}
            disabled={!isAndroid}
            aria-label="刷新状态"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      <div className="timelapse-card">
        <div className="timelapse-card-header">
          <h3>已生成的视频</h3>
        </div>
        {status.videos.length === 0 ? (
          <p className="timelapse-empty">暂无生成的视频（视频也会同步保存至手机相册 Movies/RabsterTimelapse）。</p>
        ) : (
          <ul className="video-list">
            {status.videos.map((v) => (
              <li key={v.name} className="video-item">
                <div className="video-info">
                  <span className="video-name">{v.name}</span>
                  <span className="video-size">{formatBytes(v.sizeBytes)}</span>
                </div>
                <div className="video-item-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => handleOpenVideo(v.name)}
                    aria-label={`播放 ${v.name}`}
                  >
                    <Play size={14} />
                    <span>播放</span>
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => handleDeleteVideo(v.name)}
                    aria-label={`删除 ${v.name}`}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
