import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Film,
  Images,
  Play,
  RefreshCw,
  Settings,
  Trash2,
  Video,
  X,
} from 'lucide-react';

interface TimelapseVideo {
  name: string;
  date?: string;
  sizeBytes: number;
  path: string;
}

interface TimelapseStatus {
  enabled: boolean;
  serviceConnected?: boolean;
  running: boolean;
  intervalMinutes: number;
  endHour: number;
  endMinute: number;
  todayDate?: string;
  todayFrames: number;
  totalFrames?: number;
  encoding?: boolean;
  encodingDate?: string | null;
  lastMessage?: string | null;
  lastError?: string | null;
  videos: TimelapseVideo[];
}

interface FrameFile {
  name: string;
  time: string;
  sizeBytes: number;
}

interface FrameGroup {
  date: string;
  count: number;
  hasVideo: boolean;
  files: FrameFile[];
}

interface AndroidTimelapseBridgeApi {
  getStatus: () => string;
  saveConfig: (
    enabled: boolean,
    intervalMinutes: number,
    endHour: number,
    endMinute: number,
  ) => void;
  openAccessibilitySettings?: () => void;
  generateVideoNow: () => boolean | void;
  generateVideoForDate?: (date: string) => boolean | void;
  openVideo: (fileName: string) => boolean | void;
  deleteVideo: (fileName: string) => boolean | void;
  getFrameGroups?: () => string;
  getFrameImageData?: (date: string, fileName: string, maxWidth: number) => string;
  openFrame?: (date: string, fileName: string) => boolean | void;
  deleteFrame?: (date: string, fileName: string) => boolean | void;
  deleteFramesForDate?: (date: string) => boolean | void;
  exportFramesToGallery?: (date: string) => boolean | void;
}

declare global {
  interface Window {
    AndroidTimelapseBridge?: AndroidTimelapseBridgeApi;
  }
}

const PAGE_SIZE = 30;
const MAX_THUMB_CACHE = 300;
const thumbCache = new Map<string, string>();

interface ThumbTask {
  key: string;
  date: string;
  name: string;
  resolve: (src: string) => void;
  cancelled: boolean;
}

const thumbQueue: ThumbTask[] = [];
let thumbWorkerScheduled = false;

function scheduleThumbWorker() {
  if (thumbWorkerScheduled) return;
  thumbWorkerScheduled = true;
  window.setTimeout(() => {
    thumbWorkerScheduled = false;
    const bridge = window.AndroidTimelapseBridge;
    while (thumbQueue.length > 0) {
      const task = thumbQueue.shift()!;
      if (task.cancelled) continue;
      const cached = thumbCache.get(task.key);
      if (cached !== undefined) {
        task.resolve(cached);
        continue;
      }
      let dataUrl = '';
      if (bridge?.getFrameImageData) {
        try {
          dataUrl = bridge.getFrameImageData(task.date, task.name, 200) || '';
        } catch {
          dataUrl = '';
        }
      }
      if (dataUrl) {
        if (thumbCache.size >= MAX_THUMB_CACHE) {
          const oldestKey = thumbCache.keys().next().value;
          if (oldestKey !== undefined) thumbCache.delete(oldestKey);
        }
        thumbCache.set(task.key, dataUrl);
      }
      task.resolve(dataUrl);
      // Yield back to browser after each decode so scrolling stays smooth
      break;
    }
    if (thumbQueue.length > 0) {
      scheduleThumbWorker();
    }
  }, 8);
}

function FrameThumb({
  date,
  file,
  onClick,
}: {
  date: string;
  file: FrameFile;
  onClick: () => void;
}) {
  const key = `${date}/${file.name}`;
  const [src, setSrc] = useState<string>(() => thumbCache.get(key) ?? '');
  const [failed, setFailed] = useState(false);
  const btnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const cached = thumbCache.get(key);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return;
    }
    setSrc('');
    setFailed(false);

    const el = btnRef.current;
    if (!el) return;

    let activeTask: ThumbTask | null = null;
    let disposed = false;

    const enqueue = () => {
      if (disposed || activeTask) return;
      activeTask = {
        key,
        date,
        name: file.name,
        cancelled: false,
        resolve: (dataUrl) => {
          if (disposed) return;
          if (dataUrl) {
            setSrc(dataUrl);
          } else {
            setFailed(true);
          }
        },
      };
      thumbQueue.push(activeTask);
      scheduleThumbWorker();
    };

    if (typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            enqueue();
          }
        },
        { rootMargin: '240px' },
      );
      observer.observe(el);
      return () => {
        disposed = true;
        observer.disconnect();
        if (activeTask) activeTask.cancelled = true;
      };
    }

    enqueue();
    return () => {
      disposed = true;
      if (activeTask) activeTask.cancelled = true;
    };
  }, [key, date, file.name]);

  return (
    <button
      ref={btnRef}
      type="button"
      className="frame-thumb-btn"
      onClick={onClick}
      aria-label={`查看 ${date} ${file.time} 截图`}
    >
      {src ? (
        <img src={src} alt={`${date} ${file.time}`} className="frame-thumb-img" />
      ) : (
        <span className="frame-thumb-placeholder">{failed ? '无法加载' : '...'}</span>
      )}
      <span className="frame-thumb-time">{file.time}</span>
    </button>
  );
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
    serviceConnected: false,
    running: false,
    intervalMinutes: 1,
    endHour: 23,
    endMinute: 55,
    todayDate: '',
    todayFrames: 0,
    totalFrames: 0,
    encoding: false,
    encodingDate: null,
    lastMessage: null,
    lastError: null,
    videos: [],
  });

  const [frameGroups, setFrameGroups] = useState<FrameGroup[]>([]);
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});
  const [visibleCounts, setVisibleCounts] = useState<Record<string, number>>({});
  const [confirmClearDate, setConfirmClearDate] = useState<string | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState(1);
  const [endTime, setEndTime] = useState('23:55');
  const [localMsg, setLocalMsg] = useState<string | null>(null);

  const [preview, setPreview] = useState<{ date: string; name: string } | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string>('');
  const previewTouchX = useRef<number | null>(null);

  const formInitializedRef = useRef(false);
  const expandedInitializedRef = useRef(false);

  const refreshData = useCallback(
    (syncForm = false) => {
      if (!bridge) return;
      try {
        const raw = bridge.getStatus();
        const parsed: TimelapseStatus = JSON.parse(raw);
        setStatus(parsed);
        if (syncForm || !formInitializedRef.current) {
          formInitializedRef.current = true;
          setEnabled(parsed.enabled);
          setIntervalMinutes(parsed.intervalMinutes);
          setEndTime(`${pad2(parsed.endHour)}:${pad2(parsed.endMinute)}`);
        }
      } catch (err) {
        console.error('Failed to read timelapse status', err);
      }

      if (bridge.getFrameGroups) {
        try {
          const rawGroups = bridge.getFrameGroups();
          const parsedGroups: FrameGroup[] = JSON.parse(rawGroups);
          setFrameGroups(parsedGroups);
          if (!expandedInitializedRef.current && parsedGroups.length > 0) {
            expandedInitializedRef.current = true;
            setExpandedDates({ [parsedGroups[0].date]: true });
          }
        } catch (err) {
          console.error('Failed to read frame groups', err);
        }
      }
    },
    [bridge],
  );

  useEffect(() => {
    refreshData(true);
  }, [refreshData]);

  useEffect(() => {
    if (!bridge) return;
    const pollMs = status.encoding ? 1500 : 5000;
    const timer = window.setInterval(() => refreshData(false), pollMs);
    return () => window.clearInterval(timer);
  }, [bridge, refreshData, status.encoding]);

  // Keep lightbox full-resolution image in sync (keyed by filename so new captures never shift view)
  const activePreviewGroup = preview
    ? frameGroups.find((g) => g.date === preview.date) ?? null
    : null;
  const activePreviewIndex =
    preview && activePreviewGroup
      ? activePreviewGroup.files.findIndex((f) => f.name === preview.name)
      : -1;
  const activePreviewFile =
    activePreviewGroup && activePreviewIndex >= 0
      ? activePreviewGroup.files[activePreviewIndex]
      : null;

  useEffect(() => {
    if (!preview || !activePreviewFile || !bridge?.getFrameImageData) {
      setPreviewSrc('');
      return;
    }
    const thumb = thumbCache.get(`${preview.date}/${activePreviewFile.name}`) ?? '';
    setPreviewSrc(thumb);
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      try {
        const full = bridge.getFrameImageData?.(preview.date, activePreviewFile.name, 0) || '';
        if (!cancelled && full) {
          setPreviewSrc(full);
        }
      } catch {
        // Keep thumbnail fallback
      }
    }, 16);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [preview, activePreviewFile, bridge]);

  // Keyboard navigation in lightbox
  useEffect(() => {
    if (!preview || !activePreviewGroup || activePreviewIndex < 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreview(null);
      } else if (e.key === 'ArrowLeft' && activePreviewIndex > 0) {
        setPreview({
          date: preview.date,
          name: activePreviewGroup.files[activePreviewIndex - 1].name,
        });
      } else if (
        e.key === 'ArrowRight' &&
        activePreviewIndex < activePreviewGroup.files.length - 1
      ) {
        setPreview({
          date: preview.date,
          name: activePreviewGroup.files[activePreviewIndex + 1].name,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [preview, activePreviewGroup, activePreviewIndex]);

  const handleSave = () => {
    if (!bridge) return;
    const [hStr, mStr] = endTime.split(':');
    const parsedHour = Number(hStr);
    const parsedMinute = Number(mStr);
    const endHour = Number.isFinite(parsedHour) ? Math.min(23, Math.max(0, parsedHour)) : 23;
    const endMinute = Number.isFinite(parsedMinute) ? Math.min(59, Math.max(0, parsedMinute)) : 55;
    const safeInterval = Math.min(60, Math.max(1, Number(intervalMinutes) || 1));

    bridge.saveConfig(enabled, safeInterval, endHour, endMinute);
    setLocalMsg(
      enabled
        ? status.serviceConnected
          ? '已保存配置，屏幕延时记录已生效'
          : '已保存配置，请在系统设置中开启「Rabster 屏幕延时」无障碍服务'
        : '已停止屏幕延时记录',
    );
    window.setTimeout(() => refreshData(true), 600);
  };

  const handleGenerateForDate = (date: string) => {
    if (!bridge) return;
    setLocalMsg(null);
    const started = bridge.generateVideoForDate
      ? bridge.generateVideoForDate(date)
      : bridge.generateVideoNow();
    if (started === false) {
      setLocalMsg('当前已有视频正在合成中，请稍候...');
    } else {
      setLocalMsg(`已开始后台合成 ${date} 的视频...`);
    }
    window.setTimeout(() => refreshData(false), 400);
  };

  const handleOpenVideo = (name: string) => {
    const ok = bridge?.openVideo(name);
    if (ok === false) {
      setLocalMsg('视频文件不存在或为空，请点击对应日期的「重新合成」生成新视频。');
    }
    window.setTimeout(() => refreshData(false), 300);
  };

  const handleDeleteVideo = (name: string) => {
    bridge?.deleteVideo(name);
    refreshData(false);
  };

  const handleExportDate = (date: string) => {
    if (!bridge?.exportFramesToGallery) return;
    setLocalMsg(null);
    bridge.exportFramesToGallery(date);
    window.setTimeout(() => refreshData(false), 600);
  };

  const handleDeleteSingleFrame = (date: string, fileName: string) => {
    if (!bridge?.deleteFrame) return;
    bridge.deleteFrame(date, fileName);
    thumbCache.delete(`${date}/${fileName}`);
    if (preview && preview.date === date && preview.name === fileName && activePreviewGroup) {
      const remaining = activePreviewGroup.files.filter((f) => f.name !== fileName);
      if (remaining.length === 0) {
        setPreview(null);
      } else {
        const nextIdx = Math.min(Math.max(activePreviewIndex, 0), remaining.length - 1);
        setPreview({ date, name: remaining[nextIdx].name });
      }
    }
    refreshData(false);
  };

  const handleClearDate = (date: string) => {
    if (confirmClearDate !== date) {
      setConfirmClearDate(date);
      return;
    }
    setConfirmClearDate(null);
    bridge?.deleteFramesForDate?.(date);
    for (const k of Array.from(thumbCache.keys())) {
      if (k.startsWith(`${date}/`)) thumbCache.delete(k);
    }
    if (preview?.date === date) setPreview(null);
    setLocalMsg(`已清空 ${date} 的所有截图`);
    refreshData(false);
  };

  const toggleDateExpanded = (date: string) => {
    setExpandedDates((prev) => ({ ...prev, [date]: !prev[date] }));
  };

  const dateHasFrames = (date?: string) =>
    Boolean(date && frameGroups.some((g) => g.date === date && g.count > 0));

  const statusPillLabel = status.running
    ? '运行中'
    : status.enabled && !status.serviceConnected
      ? '待开启无障碍'
      : '未运行';

  const statusPillClass = status.running
    ? 'mode-pill mode-live'
    : status.enabled && !status.serviceConnected
      ? 'mode-pill mode-warn'
      : 'mode-pill mode-demo';

  const totalFrames =
    typeof status.totalFrames === 'number'
      ? status.totalFrames
      : frameGroups.reduce((sum, g) => sum + g.count, 0);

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
          <span className={statusPillClass}>{statusPillLabel}</span>
        </div>

        <p className="timelapse-desc">
          开启后，仅在手机亮屏时通过无障碍服务按间隔静默截屏，并在每日设定时间自动合成为 MP4 视频（同步保存至{' '}
          <code>Movies/RabsterTimelapse</code>）。
        </p>

        {isAndroid && status.enabled && !status.serviceConnected && (
          <div className="timelapse-warn-banner">
            <span>无障碍服务尚未开启，请前往系统设置开启「Rabster 屏幕延时」。</span>
            <button
              type="button"
              className="btn-secondary btn-xs"
              onClick={() => bridge?.openAccessibilitySettings?.()}
            >
              <Settings size={13} />
              <span>去开启</span>
            </button>
          </div>
        )}

        <div className="timelapse-stats timelapse-stats-3">
          <div className="stat-box">
            <span className="stat-label">今日截图</span>
            <span className="stat-value">{status.todayFrames} 张</span>
          </div>
          <div className="stat-box">
            <span className="stat-label">累计截图</span>
            <span className="stat-value">{totalFrames} 张</span>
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

        {status.lastError && <p className="timelapse-err">{status.lastError}</p>}
        {!status.lastError && (status.lastMessage || localMsg) && (
          <p className="timelapse-msg">{status.lastMessage || localMsg}</p>
        )}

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
            onClick={() =>
              handleGenerateForDate(
                status.todayDate || new Date().toISOString().slice(0, 10),
              )
            }
            disabled={!isAndroid || status.todayFrames === 0 || Boolean(status.encoding)}
          >
            <Film size={16} />
            <span>
              {status.encoding ? `合成中 (${status.encodingDate ?? ''})...` : '合成今日视频'}
            </span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => refreshData(false)}
            disabled={!isAndroid}
            aria-label="刷新状态"
          >
            <RefreshCw size={16} className={status.encoding ? 'spin' : ''} />
          </button>
        </div>
      </div>

      <div className="timelapse-card">
        <div className="timelapse-card-header">
          <div className="timelapse-title-group">
            <Film size={17} />
            <h3>已生成的视频</h3>
          </div>
          <span className="timelapse-hint">4 fps · H.264 MP4</span>
        </div>
        {status.videos.length === 0 ? (
          <p className="timelapse-empty">
            暂无生成的视频（合成后会自动同步到手机相册 Movies/RabsterTimelapse）。
          </p>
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
                    className="btn-secondary btn-xs"
                    onClick={() => handleOpenVideo(v.name)}
                    aria-label={`播放 ${v.name}`}
                  >
                    <Play size={13} />
                    <span>播放</span>
                  </button>
                  {v.date && dateHasFrames(v.date) && (
                    <button
                      type="button"
                      className="btn-secondary btn-xs"
                      onClick={() => handleGenerateForDate(v.date!)}
                      disabled={Boolean(status.encoding)}
                      aria-label={`重新合成 ${v.date}`}
                      title="使用当前截图重新合成"
                    >
                      <RefreshCw size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => handleDeleteVideo(v.name)}
                    aria-label={`删除 ${v.name}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="timelapse-card">
        <div className="timelapse-card-header">
          <div className="timelapse-title-group">
            <Images size={17} />
            <h3>截屏图片（按日期）</h3>
          </div>
          <span className="timelapse-hint">
            {frameGroups.length > 0 ? `${frameGroups.length} 天 · 共 ${totalFrames} 张` : ''}
          </span>
        </div>

        {frameGroups.length === 0 ? (
          <p className="timelapse-empty">暂无截屏图片，开启延时记录并在亮屏状态下稍候即可看到。</p>
        ) : (
          <div className="date-group-list">
            {frameGroups.map((group) => {
              const isExpanded = Boolean(expandedDates[group.date]);
              const visibleCount = visibleCounts[group.date] ?? PAGE_SIZE;
              const visibleFiles = isExpanded ? group.files.slice(0, visibleCount) : [];
              const remainingCount = group.files.length - visibleFiles.length;
              const isToday = group.date === status.todayDate;
              const isConfirmingClear = confirmClearDate === group.date;

              return (
                <div key={group.date} className="date-group">
                  <div className="date-group-header">
                    <button
                      type="button"
                      className="date-group-toggle"
                      onClick={() => toggleDateExpanded(group.date)}
                      aria-expanded={isExpanded}
                    >
                      {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                      <span className="date-group-title">{group.date}</span>
                      {isToday && <span className="date-badge-today">今天</span>}
                      <span className="date-group-count">{group.count} 张</span>
                    </button>
                  </div>

                  <div className="date-group-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-xs"
                      onClick={() => handleGenerateForDate(group.date)}
                      disabled={Boolean(status.encoding)}
                    >
                      <Film size={13} />
                      <span>{group.hasVideo ? '重新合成' : '合成视频'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary btn-xs"
                      onClick={() => handleExportDate(group.date)}
                    >
                      <Download size={13} />
                      <span>导出相册</span>
                    </button>
                    <button
                      type="button"
                      className={`btn-secondary btn-xs ${isConfirmingClear ? 'btn-danger-outline' : ''}`}
                      onClick={() => handleClearDate(group.date)}
                      onBlur={() => {
                        if (isConfirmingClear) setConfirmClearDate(null);
                      }}
                    >
                      <Trash2 size={13} />
                      <span>{isConfirmingClear ? '确认清空' : '清空'}</span>
                    </button>
                  </div>

                  {isExpanded && (
                    <div className="date-group-body">
                      <div className="frame-grid">
                        {visibleFiles.map((file) => (
                          <FrameThumb
                            key={file.name}
                            date={group.date}
                            file={file}
                            onClick={() => setPreview({ date: group.date, name: file.name })}
                          />
                        ))}
                      </div>

                      {remainingCount > 0 && (
                        <div className="frame-load-more">
                          <button
                            type="button"
                            className="btn-secondary btn-xs"
                            onClick={() =>
                              setVisibleCounts((prev) => ({
                                ...prev,
                                [group.date]: visibleCount + PAGE_SIZE,
                              }))
                            }
                          >
                            加载更多（剩余 {remainingCount} 张）
                          </button>
                          <button
                            type="button"
                            className="btn-secondary btn-xs"
                            onClick={() =>
                              setVisibleCounts((prev) => ({
                                ...prev,
                                [group.date]: group.files.length,
                              }))
                            }
                          >
                            显示全部
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {preview && activePreviewGroup && activePreviewFile && activePreviewIndex >= 0 && (
        <div
          className="lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="截图预览"
          onClick={() => setPreview(null)}
          onTouchStart={(e) => {
            previewTouchX.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (previewTouchX.current === null) return;
            const dx = e.changedTouches[0].clientX - previewTouchX.current;
            previewTouchX.current = null;
            if (dx > 50 && activePreviewIndex > 0) {
              setPreview({
                date: preview.date,
                name: activePreviewGroup.files[activePreviewIndex - 1].name,
              });
            } else if (
              dx < -50 &&
              activePreviewIndex < activePreviewGroup.files.length - 1
            ) {
              setPreview({
                date: preview.date,
                name: activePreviewGroup.files[activePreviewIndex + 1].name,
              });
            }
          }}
        >
          <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-header">
              <div className="lightbox-meta">
                <span className="lightbox-title">
                  {preview.date} {activePreviewFile.time}
                </span>
                <span className="lightbox-sub">
                  {activePreviewIndex + 1} / {activePreviewGroup.files.length} ·{' '}
                  {formatBytes(activePreviewFile.sizeBytes)}
                </span>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPreview(null)}
                aria-label="关闭预览"
              >
                <X size={20} />
              </button>
            </div>

            <div className="lightbox-stage">
              {previewSrc ? (
                <img
                  src={previewSrc}
                  alt={`${preview.date} ${activePreviewFile.time}`}
                  className="lightbox-img"
                />
              ) : (
                <span className="timelapse-empty">加载中...</span>
              )}
            </div>

            <div className="lightbox-footer">
              <div className="lightbox-nav">
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  disabled={activePreviewIndex <= 0}
                  onClick={() =>
                    setPreview({
                      date: preview.date,
                      name: activePreviewGroup.files[activePreviewIndex - 1].name,
                    })
                  }
                  aria-label="上一张"
                >
                  <ChevronLeft size={16} />
                  <span>上一张</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  disabled={activePreviewIndex >= activePreviewGroup.files.length - 1}
                  onClick={() =>
                    setPreview({
                      date: preview.date,
                      name: activePreviewGroup.files[activePreviewIndex + 1].name,
                    })
                  }
                  aria-label="下一张"
                >
                  <span>下一张</span>
                  <ChevronRight size={16} />
                </button>
              </div>

              <div className="lightbox-actions">
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  onClick={() => bridge?.openFrame?.(preview.date, activePreviewFile.name)}
                >
                  <ExternalLink size={13} />
                  <span>系统打开</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary btn-xs btn-danger-outline"
                  onClick={() =>
                    handleDeleteSingleFrame(preview.date, activePreviewFile.name)
                  }
                >
                  <Trash2 size={13} />
                  <span>删除</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
