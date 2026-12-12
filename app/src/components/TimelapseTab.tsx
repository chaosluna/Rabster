import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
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
  Share2,
  SlidersHorizontal,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { pushBackHandler } from '../androidBack';

interface TimelapseVideo {
  name: string;
  date?: string;
  sizeBytes: number;
  path: string;
}

interface TimelapseStatus {
  enabled: boolean;
  serviceConnected?: boolean;
  ignoringBatteryOptimizations?: boolean;
  running: boolean;
  intervalSeconds: number;
  endHour: number;
  endMinute: number;
  dayCutoffHour: number;
  dayCutoffMinute: number;
  videoFps: number;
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
  isNextDay?: boolean;
  sizeBytes: number;
}

interface FrameGroup {
  date: string;
  count: number;
  hasVideo: boolean;
  files: FrameFile[];
}

interface AndroidTimelapseBridgeApi {
  setBackIntercept?: (enabled: boolean) => void;
  getStatus: () => string;
  saveConfig: (
    enabled: boolean,
    intervalSeconds: number,
    endHour: number,
    endMinute: number,
    dayCutoffHour: number,
    dayCutoffMinute: number,
    videoFps: number,
  ) => void;
  openAccessibilitySettings?: () => void;
  requestIgnoreBatteryOptimizations?: () => void;
  generateVideoNow: () => boolean | void;
  generateVideoForDate?: (date: string) => boolean | void;
  openVideo: (fileName: string) => boolean | void;
  shareVideo?: (fileName: string) => boolean | void;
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
const MAX_FULL_CACHE = 5;
const INTERVAL_PRESETS = [
  { label: '5秒', value: 5 },
  { label: '15秒', value: 15 },
  { label: '30秒', value: 30 },
  { label: '60秒', value: 60 },
  { label: '5分', value: 300 },
];
const CUTOFF_PRESETS = ['00:00', '03:00', '04:00', '06:00'];
const FPS_PRESETS = [2, 4, 8, 12, 24];

const thumbCache = new Map<string, string>();
const fullCache = new Map<string, string>();

function putBoundedCache(cache: Map<string, string>, key: string, value: string, max: number) {
  if (cache.has(key)) cache.delete(key);
  if (cache.size >= max) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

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
        putBoundedCache(thumbCache, task.key, dataUrl, MAX_THUMB_CACHE);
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

  const displayTime = file.isNextDay ? `次日 ${file.time}` : file.time;

  return (
    <button
      ref={btnRef}
      type="button"
      className="frame-thumb-btn"
      onClick={onClick}
      aria-label={`查看 ${date} ${displayTime} 截图`}
    >
      {src ? (
        <img src={src} alt={`${date} ${displayTime}`} className="frame-thumb-img" />
      ) : (
        <span className="frame-thumb-placeholder">{failed ? '无法加载' : '...'}</span>
      )}
      <span className={`frame-thumb-time ${file.isNextDay ? 'frame-thumb-nextday' : ''}`}>
        {displayTime}
      </span>
    </button>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatIntervalLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s === 0 ? `${m} 分钟` : `${m} 分 ${s} 秒`;
}

function formatDurationEstimate(frameCount: number, fps: number): string {
  if (frameCount <= 0) return '0s';
  const safeFps = Math.max(1, fps);
  const totalSec = frameCount === 1 ? 1 : (frameCount + 1) / safeFps;
  if (totalSec < 60) return `${totalSec.toFixed(1)}s`;
  const m = Math.floor(totalSec / 60);
  const s = Math.round(totalSec % 60);
  return `${m}m ${s}s`;
}

function parseTimeString(value: string, fallbackH: number, fallbackM: number): [number, number] {
  const [hStr, mStr] = value.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  return [
    Number.isFinite(h) ? Math.min(23, Math.max(0, Math.floor(h))) : fallbackH,
    Number.isFinite(m) ? Math.min(59, Math.max(0, Math.floor(m))) : fallbackM,
  ];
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
    intervalSeconds: 60,
    endHour: 23,
    endMinute: 55,
    dayCutoffHour: 0,
    dayCutoffMinute: 0,
    videoFps: 4,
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
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [configOpen, setConfigOpen] = useState<boolean>(true);
  const [confirmClearDate, setConfirmClearDate] = useState<string | null>(null);
  const [confirmDeleteVideo, setConfirmDeleteVideo] = useState<string | null>(null);
  const [confirmDeletePreview, setConfirmDeletePreview] = useState<boolean>(false);

  const [enabled, setEnabled] = useState(false);
  const [intervalInput, setIntervalInput] = useState('60');
  const [dayCutoff, setDayCutoff] = useState('00:00');
  const [endTime, setEndTime] = useState('23:55');
  const [videoFps, setVideoFps] = useState(4);
  const [localMsg, setLocalMsg] = useState<string | null>(null);

  // Lightbox state & touch gesture refs
  const [preview, setPreview] = useState<{ date: string; name: string } | null>(null);
  const [previewSrc, setPreviewSrc] = useState<string>('');
  const [chromeVisible, setChromeVisible] = useState(true);
  const [zoomed, setZoomed] = useState(false);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const gestureRef = useRef<{
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    axis: 'none' | 'x' | 'y' | 'pan';
    moved: boolean;
  }>({ startX: 0, startY: 0, startPanX: 0, startPanY: 0, axis: 'none', moved: false });
  const lastTapRef = useRef<number>(0);
  const lastTouchEndRef = useRef<number>(0);
  const singleTapTimerRef = useRef<number | null>(null);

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
          setIntervalInput(String(parsed.intervalSeconds ?? 60));
          setDayCutoff(
            `${pad2(parsed.dayCutoffHour ?? 0)}:${pad2(parsed.dayCutoffMinute ?? 0)}`,
          );
          setEndTime(`${pad2(parsed.endHour ?? 23)}:${pad2(parsed.endMinute ?? 55)}`);
          setVideoFps(parsed.videoFps ?? 4);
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

  // Apply chosen sort order to each date group
  const orderedGroups = useMemo(() => {
    if (sortOrder === 'desc') return frameGroups;
    return frameGroups.map((g) => ({ ...g, files: [...g.files].reverse() }));
  }, [frameGroups, sortOrder]);

  // Keep lightbox locked by filename so new background captures never shift current photo
  const activePreviewGroup = preview
    ? orderedGroups.find((g) => g.date === preview.date) ?? null
    : null;
  const activePreviewIndex =
    preview && activePreviewGroup
      ? activePreviewGroup.files.findIndex((f) => f.name === preview.name)
      : -1;
  const activePreviewFile =
    activePreviewGroup && activePreviewIndex >= 0
      ? activePreviewGroup.files[activePreviewIndex]
      : null;

  const closePreview = useCallback(() => {
    setPreview(null);
    setZoomed(false);
    setPan({ x: 0, y: 0 });
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
    setChromeVisible(true);
    setConfirmDeletePreview(false);
  }, []);

  // Intercept Android hardware/gesture Back key while preview is open
  useEffect(() => {
    if (!preview) return;
    return pushBackHandler(closePreview);
  }, [preview, closePreview]);

  // Lock background page scrolling while lightbox is open
  useEffect(() => {
    if (!preview) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [preview]);

  // Reset zoom/pan/confirm state when switching frames
  useEffect(() => {
    setZoomed(false);
    setPan({ x: 0, y: 0 });
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
    setConfirmDeletePreview(false);
  }, [preview?.date, preview?.name]);

  // Load full-resolution image and preload prev/next neighbors
  useEffect(() => {
    if (!preview || !activePreviewFile || !activePreviewGroup || !bridge?.getFrameImageData) {
      setPreviewSrc('');
      return;
    }
    const key = `${preview.date}/${activePreviewFile.name}`;
    const cachedFull = fullCache.get(key);
    if (cachedFull) {
      setPreviewSrc(cachedFull);
    } else {
      const thumb = thumbCache.get(key) ?? '';
      setPreviewSrc(thumb);
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      if (!cachedFull) {
        try {
          const full = bridge.getFrameImageData?.(preview.date, activePreviewFile.name, 0) || '';
          if (!cancelled && full) {
            putBoundedCache(fullCache, key, full, MAX_FULL_CACHE);
            setPreviewSrc(full);
          }
        } catch {
          // Keep thumbnail fallback
        }
      }

      // Preload adjacent frames gently for smooth swiping
      const neighbors = [activePreviewIndex - 1, activePreviewIndex + 1];
      for (const nIdx of neighbors) {
        if (cancelled) break;
        const nFile = activePreviewGroup.files[nIdx];
        if (!nFile) continue;
        const nKey = `${preview.date}/${nFile.name}`;
        if (fullCache.has(nKey)) continue;
        try {
          const nFull = bridge.getFrameImageData?.(preview.date, nFile.name, 0) || '';
          if (nFull) {
            putBoundedCache(fullCache, nKey, nFull, MAX_FULL_CACHE);
          }
        } catch {
          // Ignore preload failure
        }
      }
    }, 16);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [preview, activePreviewFile, activePreviewGroup, activePreviewIndex, bridge]);

  // Keyboard navigation in lightbox
  useEffect(() => {
    if (!preview || !activePreviewGroup || activePreviewIndex < 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closePreview();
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
  }, [preview, activePreviewGroup, activePreviewIndex, closePreview]);

  // Cleanup tap timer on unmount
  useEffect(() => {
    return () => {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
    };
  }, []);

  const parsedIntervalSec = useMemo(() => {
    const n = Number(intervalInput);
    if (!Number.isFinite(n)) return 60;
    return Math.min(3600, Math.max(2, Math.round(n)));
  }, [intervalInput]);

  const hasUnsavedChanges = useMemo(() => {
    const savedCutoff = `${pad2(status.dayCutoffHour ?? 0)}:${pad2(status.dayCutoffMinute ?? 0)}`;
    const savedEnd = `${pad2(status.endHour ?? 23)}:${pad2(status.endMinute ?? 55)}`;
    return (
      enabled !== status.enabled ||
      parsedIntervalSec !== (status.intervalSeconds ?? 60) ||
      dayCutoff !== savedCutoff ||
      endTime !== savedEnd ||
      videoFps !== (status.videoFps ?? 4)
    );
  }, [enabled, parsedIntervalSec, dayCutoff, endTime, videoFps, status]);

  const handleSave = () => {
    if (!bridge) return;
    const [endHour, endMinute] = parseTimeString(endTime, 23, 55);
    const [cutoffHour, cutoffMinute] = parseTimeString(dayCutoff, 0, 0);
    const safeFps = Math.min(30, Math.max(1, Math.round(videoFps) || 4));

    setIntervalInput(String(parsedIntervalSec));
    bridge.saveConfig(
      enabled,
      parsedIntervalSec,
      endHour,
      endMinute,
      cutoffHour,
      cutoffMinute,
      safeFps,
    );
    setLocalMsg(
      enabled
        ? status.serviceConnected
          ? `已保存并立即生效（每 ${formatIntervalLabel(parsedIntervalSec)} 截屏，跨天 ${pad2(cutoffHour)}:${pad2(cutoffMinute)}）`
          : '已保存配置，请在系统设置中开启「Rabster 屏幕延时」无障碍服务'
        : '已停止屏幕延时记录',
    );
    window.setTimeout(() => refreshData(true), 400);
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
    window.setTimeout(() => refreshData(false), 350);
  };

  const handleOpenVideo = (name: string) => {
    const ok = bridge?.openVideo(name);
    if (ok === false) {
      setLocalMsg('视频文件不存在或为空，请点击「重新合成」。');
    }
    window.setTimeout(() => refreshData(false), 300);
  };

  const handleShareVideo = (name: string) => {
    bridge?.shareVideo?.(name);
  };

  const handleDeleteVideo = (name: string) => {
    if (confirmDeleteVideo !== name) {
      setConfirmDeleteVideo(name);
      return;
    }
    setConfirmDeleteVideo(null);
    bridge?.deleteVideo(name);
    refreshData(false);
  };

  const handleExportDate = (date: string) => {
    if (!bridge?.exportFramesToGallery) return;
    setLocalMsg(null);
    bridge.exportFramesToGallery(date);
    window.setTimeout(() => refreshData(false), 500);
  };

  const handleDeleteSingleFrame = (date: string, fileName: string) => {
    if (!confirmDeletePreview) {
      setConfirmDeletePreview(true);
      return;
    }
    setConfirmDeletePreview(false);
    if (!bridge?.deleteFrame) return;
    bridge.deleteFrame(date, fileName);
    const key = `${date}/${fileName}`;
    thumbCache.delete(key);
    fullCache.delete(key);
    if (preview && preview.date === date && preview.name === fileName && activePreviewGroup) {
      const remaining = activePreviewGroup.files.filter((f) => f.name !== fileName);
      if (remaining.length === 0) {
        closePreview();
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
    for (const k of Array.from(fullCache.keys())) {
      if (k.startsWith(`${date}/`)) fullCache.delete(k);
    }
    if (preview?.date === date) closePreview();
    setLocalMsg(`已清空 ${date} 的所有截图`);
    refreshData(false);
  };

  const handleStageTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    gestureRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
      axis: zoomed ? 'pan' : 'none',
      moved: false,
    };
    setIsDragging(true);
  };

  const handleStageTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const g = gestureRef.current;
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      g.moved = true;
    }

    if (zoomed || g.axis === 'pan') {
      const maxX = window.innerWidth * 0.6;
      const maxY = window.innerHeight * 0.55;
      setPan({
        x: Math.min(maxX, Math.max(-maxX, g.startPanX + dx)),
        y: Math.min(maxY, Math.max(-maxY, g.startPanY + dy)),
      });
      return;
    }

    if (g.axis === 'none' && g.moved) {
      g.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
    }

    if (g.axis === 'x') {
      // Gentle rubber-band resistance at edges
      const atStart = activePreviewIndex <= 0 && dx > 0;
      const atEnd =
        activePreviewGroup !== null &&
        activePreviewIndex >= activePreviewGroup.files.length - 1 &&
        dx < 0;
      setDragOffset({ x: atStart || atEnd ? dx * 0.25 : dx, y: 0 });
    } else if (g.axis === 'y' && dy > 0) {
      setDragOffset({ x: 0, y: dy });
    }
  };

  const handleStageTouchEnd = (e: React.TouchEvent) => {
    lastTouchEndRef.current = Date.now();
    const g = gestureRef.current;
    setIsDragging(false);

    if (!g.moved && e.changedTouches.length === 1) {
      // Distinguish single tap (toggle chrome) vs double tap (toggle zoom)
      const now = Date.now();
      if (now - lastTapRef.current < 260) {
        if (singleTapTimerRef.current !== null) {
          window.clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
        lastTapRef.current = 0;
        setZoomed((prev) => {
          if (prev) setPan({ x: 0, y: 0 });
          return !prev;
        });
      } else {
        lastTapRef.current = now;
        singleTapTimerRef.current = window.setTimeout(() => {
          setChromeVisible((v) => !v);
          singleTapTimerRef.current = null;
        }, 260);
      }
      setDragOffset({ x: 0, y: 0 });
      return;
    }

    if (zoomed) return;

    const t = e.changedTouches[0];
    const dx = t ? t.clientX - g.startX : 0;
    const dy = t ? t.clientY - g.startY : 0;

    if (g.axis === 'x' && preview && activePreviewGroup) {
      if (dx > 48 && activePreviewIndex > 0) {
        setPreview({
          date: preview.date,
          name: activePreviewGroup.files[activePreviewIndex - 1].name,
        });
      } else if (dx < -48 && activePreviewIndex < activePreviewGroup.files.length - 1) {
        setPreview({
          date: preview.date,
          name: activePreviewGroup.files[activePreviewIndex + 1].name,
        });
      }
    } else if (g.axis === 'y' && dy > 90) {
      closePreview();
      return;
    }

    setDragOffset({ x: 0, y: 0 });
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

  const savedCutoffStr = `${pad2(status.dayCutoffHour ?? 0)}:${pad2(status.dayCutoffMinute ?? 0)}`;
  const savedEndStr = `${pad2(status.endHour ?? 23)}:${pad2(status.endMinute ?? 55)}`;
  const backdropOpacity = zoomed
    ? 0.96
    : Math.max(0.35, 0.94 - Math.max(0, dragOffset.y) / 420);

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
          <div className="header-pill-group">
            <span className={statusPillClass}>{statusPillLabel}</span>
            <button
              type="button"
              className="btn-secondary btn-xs"
              onClick={() => setConfigOpen((v) => !v)}
              aria-expanded={configOpen}
            >
              <SlidersHorizontal size={12} />
              <span>{configOpen ? '收起' : '设置'}</span>
            </button>
          </div>
        </div>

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

        {isAndroid && status.enabled && status.ignoringBatteryOptimizations === false && (
          <div className="timelapse-warn-banner">
            <span>建议关闭电池优化（允许后台运行），防止无障碍服务被系统清理报错。</span>
            <button
              type="button"
              className="btn-secondary btn-xs"
              onClick={() => bridge?.requestIgnoreBatteryOptimizations?.()}
            >
              <Settings size={13} />
              <span>去设置</span>
            </button>
          </div>
        )}

        <div className="timelapse-stats timelapse-stats-3">
          <div className="stat-box">
            <span className="stat-label">
              当前日 ({status.todayDate ? status.todayDate.slice(5) : '今天'})
            </span>
            <span className="stat-value">{status.todayFrames} 张</span>
            <span className="stat-sub">
              约 {formatDurationEstimate(status.todayFrames, status.videoFps ?? 4)}
            </span>
          </div>
          <div className="stat-box">
            <span className="stat-label">累计截图</span>
            <span className="stat-value">{totalFrames} 张</span>
            <span className="stat-sub">{frameGroups.length} 天</span>
          </div>
          <div className="stat-box">
            <span className="stat-label">已生成视频</span>
            <span className="stat-value">{status.videos.length} 个</span>
            <span className="stat-sub">{status.videoFps ?? 4} fps</span>
          </div>
        </div>

        {!configOpen ? (
          <p className="timelapse-summary-line">
            间隔 {formatIntervalLabel(status.intervalSeconds ?? 60)} · 跨天 {savedCutoffStr} ·
            自动合成 {savedEndStr} · {status.videoFps ?? 4} fps
          </p>
        ) : (
          <div className="timelapse-form">
            <label className="form-row-toggle">
              <div>
                <div className="form-label-main">开启屏幕延时记录</div>
                <div className="form-label-sub">仅亮屏时通过无障碍服务静默截屏</div>
              </div>
              <span className="switch-wrap">
                <input
                  type="checkbox"
                  className="switch-input"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  disabled={!isAndroid}
                />
                <span className="switch-track" aria-hidden="true" />
              </span>
            </label>

            <div className="form-group-block">
              <label className="form-row">
                <div>
                  <div className="form-label-main">截屏间隔（秒）</div>
                  <div className="form-label-sub">
                    当前每 {formatIntervalLabel(parsedIntervalSec)} 截 1 张（2–3600 秒）
                  </div>
                </div>
                <input
                  type="number"
                  inputMode="numeric"
                  min={2}
                  max={3600}
                  value={intervalInput}
                  onChange={(e) => setIntervalInput(e.target.value)}
                  disabled={!isAndroid}
                  className="input-narrow"
                />
              </label>
              <div className="preset-row">
                {INTERVAL_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    className={`preset-chip ${parsedIntervalSec === p.value ? 'preset-chip-active' : ''}`}
                    onClick={() => setIntervalInput(String(p.value))}
                    disabled={!isAndroid}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group-block">
              <label className="form-row">
                <div>
                  <div className="form-label-main">跨天分界时间</div>
                  <div className="form-label-sub">
                    {dayCutoff === '00:00'
                      ? '按自然日 00:00 算第二天'
                      : `凌晨 ${dayCutoff} 前的截图仍归入前一天`}
                  </div>
                </div>
                <input
                  type="time"
                  value={dayCutoff}
                  onChange={(e) => setDayCutoff(e.target.value)}
                  disabled={!isAndroid}
                />
              </label>
              <div className="preset-row">
                {CUTOFF_PRESETS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`preset-chip ${dayCutoff === t ? 'preset-chip-active' : ''}`}
                    onClick={() => setDayCutoff(t)}
                    disabled={!isAndroid}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            <label className="form-row">
              <div>
                <div className="form-label-main">每日自动合成时间</div>
                <div className="form-label-sub">
                  {endTime === dayCutoff
                    ? '与跨天时间相同，将在跨天时自动合成上一天'
                    : '未赶上时会在次日亮屏时自动补合成'}
                </div>
              </div>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                disabled={!isAndroid}
              />
            </label>

            <div className="form-group-block">
              <div className="form-row">
                <div>
                  <div className="form-label-main">视频帧率（FPS）</div>
                  <div className="form-label-sub">
                    当前日预计时长约 {formatDurationEstimate(status.todayFrames, videoFps)}
                  </div>
                </div>
                <span className="fps-value-badge">{videoFps} fps</span>
              </div>
              <div className="preset-row">
                {FPS_PRESETS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={`preset-chip ${videoFps === f ? 'preset-chip-active' : ''}`}
                    onClick={() => setVideoFps(f)}
                    disabled={!isAndroid}
                  >
                    {f} fps
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {status.lastError && <p className="timelapse-err">{status.lastError}</p>}
        {!status.lastError && (status.lastMessage || localMsg) && (
          <p className="timelapse-msg">{status.lastMessage || localMsg}</p>
        )}

        <div className="timelapse-actions">
          {configOpen && (
            <button
              type="button"
              className={`btn-primary ${hasUnsavedChanges ? 'btn-dirty' : ''}`}
              onClick={handleSave}
              disabled={!isAndroid}
            >
              {hasUnsavedChanges ? '保存并应用 *' : '保存并应用'}
            </button>
          )}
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
          <span className="timelapse-hint">Movies/RabsterTimelapse</span>
        </div>
        {status.videos.length === 0 ? (
          <p className="timelapse-empty">
            暂无生成的视频（合成后会自动同步到手机文件夹 Movies/RabsterTimelapse）。
          </p>
        ) : (
          <ul className="video-list">
            {status.videos.map((v) => {
              const isConfirmingDel = confirmDeleteVideo === v.name;
              return (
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
                    <button
                      type="button"
                      className="btn-secondary btn-xs"
                      onClick={() => handleShareVideo(v.name)}
                      aria-label={`分享 ${v.name}`}
                      title="分享视频"
                    >
                      <Share2 size={13} />
                    </button>
                    {v.date && dateHasFrames(v.date) && (
                      <button
                        type="button"
                        className="btn-secondary btn-xs"
                        onClick={() => handleGenerateForDate(v.date!)}
                        disabled={Boolean(status.encoding)}
                        aria-label={`重新合成 ${v.date}`}
                        title="重新合成"
                      >
                        <RefreshCw size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`btn-secondary btn-xs ${isConfirmingDel ? 'btn-danger-outline' : ''}`}
                      onClick={() => handleDeleteVideo(v.name)}
                      onBlur={() => {
                        if (isConfirmingDel) setConfirmDeleteVideo(null);
                      }}
                      aria-label={`删除 ${v.name}`}
                    >
                      <Trash2 size={13} />
                      {isConfirmingDel && <span>确认</span>}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="timelapse-card">
        <div className="timelapse-card-header">
          <div className="timelapse-title-group">
            <Images size={17} />
            <h3>截屏图片（按日期）</h3>
          </div>
          {orderedGroups.length > 0 && (
            <button
              type="button"
              className="btn-secondary btn-xs"
              onClick={() => setSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
            >
              <ArrowUpDown size={12} />
              <span>{sortOrder === 'desc' ? '最新在前' : '最早在前'}</span>
            </button>
          )}
        </div>

        {orderedGroups.length === 0 ? (
          <p className="timelapse-empty">暂无截屏图片，开启延时记录并在亮屏状态下稍候即可看到。</p>
        ) : (
          <div className="date-group-list">
            {orderedGroups.map((group) => {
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
                      {isToday && <span className="date-badge-today">当前日</span>}
                      <span className="date-group-count">
                        {group.count} 张 · 约{' '}
                        {formatDurationEstimate(group.count, status.videoFps ?? 4)}
                      </span>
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
          style={{ background: `rgba(2, 6, 23, ${backdropOpacity})` }}
          role="dialog"
          aria-modal="true"
          aria-label="截图预览"
          onClick={closePreview}
        >
          <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
            <div
              className={`lightbox-header ${chromeVisible ? '' : 'lightbox-chrome-hidden'}`}
            >
              <div className="lightbox-meta">
                <span className="lightbox-title">
                  {preview.date}{' '}
                  {activePreviewFile.isNextDay
                    ? `次日 ${activePreviewFile.time}`
                    : activePreviewFile.time}
                </span>
                <span className="lightbox-sub">
                  {activePreviewIndex + 1} / {activePreviewGroup.files.length} ·{' '}
                  {formatBytes(activePreviewFile.sizeBytes)}
                  {zoomed ? ' · 双击还原' : ' · 双击放大 / 下滑关闭'}
                </span>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={closePreview}
                aria-label="关闭预览"
              >
                <X size={20} />
              </button>
            </div>

            <div
              className="lightbox-stage"
              onTouchStart={handleStageTouchStart}
              onTouchMove={handleStageTouchMove}
              onTouchEnd={handleStageTouchEnd}
              onDoubleClick={() => {
                if (Date.now() - lastTouchEndRef.current < 500) return;
                setZoomed((prev) => {
                  if (prev) setPan({ x: 0, y: 0 });
                  return !prev;
                });
              }}
            >
              {previewSrc ? (
                <img
                  src={previewSrc}
                  alt={`${preview.date} ${activePreviewFile.time}`}
                  className={`lightbox-img ${isDragging ? '' : 'lightbox-img-animated'}`}
                  draggable={false}
                  style={{
                    transform: zoomed
                      ? `translate3d(${pan.x}px, ${pan.y}px, 0) scale(2.2)`
                      : `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(${Math.max(
                          0.84,
                          1 - Math.max(0, dragOffset.y) / 900,
                        )})`,
                  }}
                />
              ) : (
                <span className="timelapse-empty">加载中...</span>
              )}
            </div>

            <div
              className={`lightbox-footer ${chromeVisible ? '' : 'lightbox-chrome-hidden'}`}
            >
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
                  className={`btn-secondary btn-xs btn-danger-outline ${
                    confirmDeletePreview ? 'btn-danger-solid' : ''
                  }`}
                  onClick={() =>
                    handleDeleteSingleFrame(preview.date, activePreviewFile.name)
                  }
                  onBlur={() => setConfirmDeletePreview(false)}
                >
                  <Trash2 size={13} />
                  <span>{confirmDeletePreview ? '确认删除' : '删除'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
