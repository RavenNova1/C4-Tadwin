import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpRight,
  ArrowUpToLine,
  Check,
  Circle,
  Copy,
  CopyPlus,
  Diamond,
  Download,
  Eraser,
  Feather,
  Focus,
  Highlighter,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Minus,
  MousePointer2,
  PenTool,
  Pin,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  buildDrawingSvgExport,
  DrawingTransformHandle,
  getDrawingElementBounds,
  getDrawingElementsUnionBounds,
  getDrawingHandlePoints,
  hitTestDrawingElement,
  MISC_COLOR_STYLES,
  MiscDrawingBg,
  MiscDrawingBoard,
  MiscDrawingElement,
  MiscDrawingTool,
  MiscEventColor,
  MiscSettings,
  resizeDrawingElementByDelta,
  roundCoord,
  simplifyStrokePoints,
  translateDrawingElement,
} from '../../utils/miscHelpers';
import { optimizeImagePayloadToWebp } from '../../utils/imageOptimizer';
import { vaultService } from '../../services/vaultService';

interface MiscDrawingViewProps {
  drawings: MiscDrawingBoard[];
  activeDrawingId?: string;
  settings: MiscSettings;
  onChangeDrawings: (next: MiscDrawingBoard[], nextActiveId?: string, toast?: string) => void;
  onSelectDrawing: (drawingId: string) => void;
}

const INK_SWATCHES = [
  { hex: '#1c1917', label: 'أسود حبري' },
  { hex: '#b45309', label: 'كهرماني' },
  { hex: '#047857', label: 'زمردي' },
  { hex: '#1d4ed8', label: 'أزرق' },
  { hex: '#be123c', label: 'عنابي' },
  { hex: '#6d28d9', label: 'بنفسجي' },
  { hex: '#0f766e', label: 'فيروزي' },
  { hex: '#ffffff', label: 'أبيض' },
];

const BG_OPTIONS: Array<{ id: MiscDrawingBg; label: string }> = [
  { id: 'dots', label: 'نقاط' },
  { id: 'warm', label: 'كريمي' },
  { id: 'white', label: 'أبيض' },
  { id: 'grid', label: 'مربعات' },
  { id: 'ruled', label: 'مسطّر' },
  { id: 'dark', label: 'سبورة داكنة' },
];

const ELEMENT_TYPE_LABELS: Record<MiscDrawingElement['type'], string> = {
  pen: 'قلم',
  highlighter: 'مظلّل',
  line: 'خط',
  arrow: 'سهم',
  rect: 'مستطيل',
  ellipse: 'دائرة',
  diamond: 'معين',
  text: 'نص',
  image: 'صورة',
};

function makeCompactElementId(): string {
  return `e${(Date.now() % 1_000_000_000).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

function drawTaperedPenStroke(
  ctx: CanvasRenderingContext2D,
  pts: readonly number[],
  baseWidth: number,
  color: string
) {
  ctx.fillStyle = color;
  if (pts.length === 2) {
    ctx.beginPath();
    ctx.arc(pts[0], pts[1], Math.max(1, baseWidth * 0.55), 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  let prevRadius = baseWidth * 0.45;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const x1 = pts[i];
    const y1 = pts[i + 1];
    const x2 = pts[i + 2];
    const y2 = pts[i + 3];
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const speedFactor = Math.max(0.32, Math.min(1.32, 1.24 - dist * 0.028));
    const targetRadius = (baseWidth * 0.52) * speedFactor;
    const steps = Math.max(1, Math.ceil(dist / Math.max(1.5, baseWidth * 0.28)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = x1 + (x2 - x1) * t;
      const cy = y1 + (y2 - y1) * t;
      const r = prevRadius + (targetRadius - prevRadius) * t;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(0.7, r), 0, Math.PI * 2);
      ctx.fill();
    }
    prevRadius = targetRadius;
  }
}

function drawElementOnCtx(
  ctx: CanvasRenderingContext2D,
  el: MiscDrawingElement,
  isSelected: boolean,
  getCachedImage?: (src: string) => HTMLImageElement | null,
  zoom: number = 1
) {
  ctx.save();
  const op = el.opacity ?? (el.type === 'highlighter' ? 0.36 : 1);
  ctx.globalAlpha = op;
  ctx.strokeStyle = el.color || '#1c1917';
  ctx.fillStyle = el.fillColor && el.fillColor !== 'transparent' ? el.fillColor : 'transparent';
  ctx.lineWidth = el.strokeWidth || 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (el.dashed) {
    ctx.setLineDash([el.strokeWidth * 2.4, el.strokeWidth * 1.8]);
  }

  if ((el.type === 'pen' || el.type === 'highlighter') && el.points && el.points.length >= 2) {
    const pts = el.points;
    if (el.type === 'pen' && el.tapered && !el.dashed) {
      drawTaperedPenStroke(ctx, pts, el.strokeWidth || 3, el.color || '#1c1917');
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0], pts[1]);
      if (pts.length === 2) {
        ctx.lineTo(pts[0] + 0.1, pts[1] + 0.1);
      } else {
        for (let i = 2; i < pts.length - 2; i += 2) {
          const mx = (pts[i] + pts[i + 2]) / 2;
          const my = (pts[i + 1] + pts[i + 3]) / 2;
          ctx.quadraticCurveTo(pts[i], pts[i + 1], mx, my);
        }
        ctx.lineTo(pts[pts.length - 2], pts[pts.length - 1]);
      }
      ctx.stroke();
    }
  } else if (el.type === 'line' || el.type === 'arrow') {
    const x1 = el.x ?? 0;
    const y1 = el.y ?? 0;
    const x2 = x1 + (el.w ?? 0);
    const y2 = y1 + (el.h ?? 0);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    if (el.type === 'arrow') {
      const ang = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.max(10, (el.strokeWidth || 3) * 3.4);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x2 - head * Math.cos(ang - Math.PI / 6), y2 - head * Math.sin(ang - Math.PI / 6));
      ctx.lineTo(x2, y2);
      ctx.lineTo(x2 - head * Math.cos(ang + Math.PI / 6), y2 - head * Math.sin(ang + Math.PI / 6));
      ctx.stroke();
    }
  } else if (el.type === 'rect') {
    const rx = Math.min(el.x ?? 0, (el.x ?? 0) + (el.w ?? 0));
    const ry = Math.min(el.y ?? 0, (el.y ?? 0) + (el.h ?? 0));
    const rw = Math.abs(el.w ?? 0);
    const rh = Math.abs(el.h ?? 0);
    const r = Math.min(8, rw / 4, rh / 4);
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, r);
    if (el.fillColor && el.fillColor !== 'transparent') ctx.fill();
    ctx.stroke();
  } else if (el.type === 'ellipse') {
    const cx = (el.x ?? 0) + (el.w ?? 0) / 2;
    const cy = (el.y ?? 0) + (el.h ?? 0) / 2;
    const rrx = Math.max(1, Math.abs((el.w ?? 0) / 2));
    const rry = Math.max(1, Math.abs((el.h ?? 0) / 2));
    ctx.beginPath();
    ctx.ellipse(cx, cy, rrx, rry, 0, 0, Math.PI * 2);
    if (el.fillColor && el.fillColor !== 'transparent') ctx.fill();
    ctx.stroke();
  } else if (el.type === 'diamond') {
    const x = el.x ?? 0;
    const y = el.y ?? 0;
    const w = el.w ?? 0;
    const h = el.h ?? 0;
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h / 2);
    ctx.lineTo(x + w / 2, y + h);
    ctx.lineTo(x, y + h / 2);
    ctx.closePath();
    if (el.fillColor && el.fillColor !== 'transparent') ctx.fill();
    ctx.stroke();
  } else if (el.type === 'image') {
    const rx = Math.min(el.x ?? 0, (el.x ?? 0) + (el.w ?? 0));
    const ry = Math.min(el.y ?? 0, (el.y ?? 0) + (el.h ?? 0));
    const rw = Math.max(16, Math.abs(el.w ?? 160));
    const rh = Math.max(16, Math.abs(el.h ?? 120));
    const imgEl = el.src && getCachedImage ? getCachedImage(el.src) : null;
    if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(rx, ry, rw, rh, 6);
      ctx.clip();
      ctx.drawImage(imgEl, rx, ry, rw, rh);
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(214, 211, 209, 0.35)';
      ctx.strokeStyle = '#a8a29e';
      ctx.lineWidth = 1.5;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
    }
  } else if (el.type === 'text' && el.text) {
    const fs = el.fontSize || 20;
    ctx.fillStyle = el.color || '#1c1917';
    ctx.font = `700 ${fs}px Cairo, "Segoe UI", sans-serif`;
    ctx.textBaseline = 'alphabetic';
    const lines = el.text.split(/\r?\n/);
    lines.forEach((line, i) => {
      ctx.fillText(line, el.x ?? 0, (el.y ?? 0) + i * fs * 1.35);
    });
  }

  if (isSelected) {
    const invZ = 1 / Math.max(0.25, zoom);
    ctx.setLineDash([5 * invZ, 4 * invZ]);
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.5 * invZ;
    ctx.globalAlpha = 0.95;

    if (el.type !== 'line' && el.type !== 'arrow') {
      const b = getDrawingElementBounds(el);
      const pad = 6 * invZ;
      ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
    }

    // Crisp transform handles
    ctx.setLineDash([]);
    const handles = getDrawingHandlePoints(el);
    const size = 8 * invZ;
    for (const h of handles) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 1.75 * invZ;
      if (el.type === 'line' || el.type === 'arrow') {
        ctx.beginPath();
        ctx.arc(h.x, h.y, size * 0.65, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(h.x - size / 2, h.y - size / 2, size, size);
        ctx.strokeRect(h.x - size / 2, h.y - size / 2, size, size);
      }
    }
  }

  ctx.restore();
}

function drawCanvasBackground(
  ctx: CanvasRenderingContext2D,
  bg: MiscDrawingBg,
  width: number,
  height: number,
  panX: number,
  panY: number,
  zoom: number
) {
  ctx.fillStyle = bg === 'dark' ? '#15181E' : bg === 'warm' ? '#FAF8F4' : '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  if (bg === 'white' || bg === 'warm' || bg === 'dark') return;

  const step = 28 * zoom;
  if (step < 8) return;
  const offX = ((panX * zoom) % step + step) % step;
  const offY = ((panY * zoom) % step + step) % step;

  ctx.save();
  if (bg === 'dots') {
    ctx.fillStyle = '#CEC5B3';
    for (let x = offX; x < width; x += step) {
      for (let y = offY; y < height; y += step) {
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }
  } else if (bg === 'grid') {
    ctx.strokeStyle = '#EFE9DD';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = offX; x < width; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = offY; y < height; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  } else if (bg === 'ruled') {
    const lineStep = 34 * zoom;
    const oY = ((panY * zoom) % lineStep + lineStep) % lineStep;
    ctx.strokeStyle = '#E6DEC9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = oY; y < height; y += lineStep) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export const MiscDrawingView: React.FC<MiscDrawingViewProps> = ({
  drawings,
  activeDrawingId,
  settings,
  onChangeDrawings,
  onSelectDrawing,
}) => {
  const activeBoard = useMemo(
    () => drawings.find((d) => d.id === activeDrawingId) || drawings[0],
    [drawings, activeDrawingId]
  );

  const [tool, setTool] = useState<MiscDrawingTool>('pen');
  const [inkColor, setInkColor] = useState('#1c1917');
  const [fillColor, setFillColor] = useState('transparent');
  const [strokeWidth, setStrokeWidth] = useState<number>(settings.drawingDefaultStrokeWidth || 3);
  const [dashed, setDashed] = useState(false);
  const [taperedInk, setTaperedInk] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverCursor, setHoverCursor] = useState<string | null>(null);
  const [copiedPng, setCopiedPng] = useState(false);
  const [transparentPng, setTransparentPng] = useState(false);

  const [undoMap, setUndoMap] = useState<Record<string, MiscDrawingElement[][]>>({});
  const [redoMap, setRedoMap] = useState<Record<string, MiscDrawingElement[][]>>({});

  const [draftEl, setDraftEl] = useState<MiscDrawingElement | null>(null);
  const [textDraft, setTextDraft] = useState<{
    editingId?: string;
    canvasX: number;
    canvasY: number;
    screenX: number;
    screenY: number;
    value: string;
  } | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [liveElements, setLiveElements] = useState<MiscDrawingElement[] | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const laserTrailRef = useRef<Array<{ x: number; y: number; t: number }>>([]);
  const laserRafRef = useRef<number | null>(null);

  const interactionRef = useRef<{
    mode: 'none' | 'draw' | 'pan' | 'drag' | 'resize' | 'erase' | 'laser';
    startCanvasX: number;
    startCanvasY: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    resizeHandle?: DrawingTransformHandle;
    dragSnapshot?: MiscDrawingElement[];
    liveElements?: MiscDrawingElement[];
    hasMoved?: boolean;
    erasedAny?: boolean;
  }>({
    mode: 'none',
    startCanvasX: 0,
    startCanvasY: 0,
    startClientX: 0,
    startClientY: 0,
    startPanX: 0,
    startPanY: 0,
  });

  const sortedBoards = useMemo(() => {
    return [...drawings].sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }, [drawings]);

  const selectedEl = useMemo(
    () => (selectedId && activeBoard ? activeBoard.elements.find((e) => e.id === selectedId) || null : null),
    [activeBoard, selectedId]
  );

  const updateActiveBoard = useCallback(
    (
      patch: Partial<MiscDrawingBoard>,
      pushUndoPrev?: MiscDrawingElement[],
      toast?: string
    ) => {
      if (!activeBoard) return;
      if (pushUndoPrev) {
        setUndoMap((prev) => ({
          ...prev,
          [activeBoard.id]: [...(prev[activeBoard.id] || []).slice(-79), pushUndoPrev],
        }));
        setRedoMap((prev) => ({ ...prev, [activeBoard.id]: [] }));
      }
      const now = new Date().toISOString();
      const next = drawings.map((b) =>
        b.id === activeBoard.id ? { ...b, ...patch, updatedAt: now } : b
      );
      onChangeDrawings(next, activeBoard.id, toast);
    },
    [activeBoard, drawings, onChangeDrawings]
  );

  const updateSelectedElement = useCallback(
    (patch: Partial<MiscDrawingElement>, recordUndo: boolean = true) => {
      if (!activeBoard || !selectedId) return;
      const nextEls = activeBoard.elements.map((el) =>
        el.id === selectedId ? { ...el, ...patch } : el
      );
      updateActiveBoard(
        { elements: nextEls },
        recordUndo ? activeBoard.elements : undefined
      );
    },
    [activeBoard, selectedId, updateActiveBoard]
  );

  const moveSelectedZOrder = useCallback(
    (dir: 'front' | 'forward' | 'backward' | 'back') => {
      if (!activeBoard || !selectedId) return;
      const idx = activeBoard.elements.findIndex((e) => e.id === selectedId);
      if (idx === -1) return;
      const arr = [...activeBoard.elements];
      const [item] = arr.splice(idx, 1);
      if (dir === 'front') arr.push(item);
      else if (dir === 'back') arr.unshift(item);
      else if (dir === 'forward') arr.splice(Math.min(arr.length, idx + 1), 0, item);
      else arr.splice(Math.max(0, idx - 1), 0, item);
      updateActiveBoard({ elements: arr }, activeBoard.elements);
    },
    [activeBoard, selectedId, updateActiveBoard]
  );

  const duplicateSelected = useCallback(() => {
    if (!activeBoard || !selectedEl) return;
    const cloneId = makeCompactElementId();
    const clone = translateDrawingElement({ ...selectedEl, id: cloneId }, 22, 22);
    updateActiveBoard({ elements: [...activeBoard.elements, clone] }, activeBoard.elements);
    setSelectedId(cloneId);
  }, [activeBoard, selectedEl, updateActiveBoard]);

  const handleUndo = useCallback(() => {
    if (!activeBoard) return;
    const stack = undoMap[activeBoard.id] || [];
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1];
    setUndoMap((prev) => ({ ...prev, [activeBoard.id]: stack.slice(0, -1) }));
    setRedoMap((prev) => ({
      ...prev,
      [activeBoard.id]: [...(prev[activeBoard.id] || []).slice(-79), activeBoard.elements],
    }));
    setSelectedId(null);
    updateActiveBoard({ elements: previous });
  }, [activeBoard, undoMap, updateActiveBoard]);

  const handleRedo = useCallback(() => {
    if (!activeBoard) return;
    const stack = redoMap[activeBoard.id] || [];
    if (stack.length === 0) return;
    const nextEls = stack[stack.length - 1];
    setRedoMap((prev) => ({ ...prev, [activeBoard.id]: stack.slice(0, -1) }));
    setUndoMap((prev) => ({
      ...prev,
      [activeBoard.id]: [...(prev[activeBoard.id] || []).slice(-79), activeBoard.elements],
    }));
    setSelectedId(null);
    updateActiveBoard({ elements: nextEls });
  }, [activeBoard, redoMap, updateActiveBoard]);

  const handleBgChange = (nextBg: MiscDrawingBg) => {
    if (!activeBoard) return;
    if (nextBg === 'dark' && inkColor === '#1c1917') setInkColor('#ffffff');
    if (nextBg !== 'dark' && inkColor === '#ffffff') setInkColor('#1c1917');
    updateActiveBoard({ bg: nextBg });
  };

  // Cached HTMLImageElement loader for vector image layers
  const renderSceneRef = useRef<() => void>(() => {});
  const getCachedImage = useCallback((src: string): HTMLImageElement | null => {
    const existing = imageCacheRef.current.get(src);
    if (existing) {
      // Refresh insertion order for simple LRU eviction
      imageCacheRef.current.delete(src);
      imageCacheRef.current.set(src, existing);
      return existing;
    }
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => renderSceneRef.current();
    img.src = src;
    if (imageCacheRef.current.size >= 60) {
      const oldest = imageCacheRef.current.keys().next().value;
      if (oldest) imageCacheRef.current.delete(oldest);
    }
    imageCacheRef.current.set(src, img);
    return img;
  }, []);

  const insertImageFile = useCallback(
    async (file: File, dropClientX?: number, dropClientY?: number) => {
      if (!activeBoard) return;
      const dataUrl = await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(file);
      });
      if (!dataUrl) return;

      const capped = await optimizeImagePayloadToWebp(dataUrl, file.name, 0.86, 2400);
      let finalSrc = '';
      try {
        const uploaded = await vaultService.saveClipboardImage(capped.base64Data, capped.filename);
        if (uploaded?.url) finalSrc = uploaded.url;
      } catch {
        // Fallback only for compact inline images (<256 KB); never bloat aljami.db with huge base64 strings
        if (capped.base64Data.length < 260_000) {
          finalSrc = capped.base64Data;
        }
      }
      if (!finalSrc) return;

      const dims = await new Promise<{ w: number; h: number }>((resolve) => {
        const probe = new Image();
        probe.onload = () => {
          const nw = probe.naturalWidth || 320;
          const nh = probe.naturalHeight || 240;
          const maxW = 380;
          const scale = nw > maxW ? maxW / nw : 1;
          resolve({ w: Math.round(nw * scale), h: Math.round(nh * scale) });
        };
        probe.onerror = () => resolve({ w: 280, h: 200 });
        probe.src = finalSrc;
      });

      const canvas = canvasRef.current;
      let cx = -pan.x + 260;
      let cy = -pan.y + 180;
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        if (typeof dropClientX === 'number' && typeof dropClientY === 'number') {
          cx = (dropClientX - rect.left) / zoom - pan.x - dims.w / 2;
          cy = (dropClientY - rect.top) / zoom - pan.y - dims.h / 2;
        } else {
          cx = rect.width / (2 * zoom) - pan.x - dims.w / 2;
          cy = rect.height / (2 * zoom) - pan.y - dims.h / 2;
        }
      }

      const id = makeCompactElementId();
      const imgEl: MiscDrawingElement = {
        id,
        type: 'image',
        color: '#1c1917',
        strokeWidth: 2,
        x: roundCoord(cx),
        y: roundCoord(cy),
        w: dims.w,
        h: dims.h,
        src: finalSrc,
      };
      updateActiveBoard(
        { elements: [...activeBoard.elements, imgEl] },
        activeBoard.elements,
        'تم إدراج الصورة في اللوحة'
      );
      setTool('select');
      setSelectedId(id);
    },
    [activeBoard, pan.x, pan.y, updateActiveBoard, zoom]
  );

  // Paste image into active drawing board
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void insertImageFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [insertImageFile]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedId) {
        e.preventDefault();
        duplicateSelected();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && activeBoard) {
        e.preventDefault();
        updateActiveBoard(
          { elements: activeBoard.elements.filter((el) => el.id !== selectedId) },
          activeBoard.elements
        );
        setSelectedId(null);
        return;
      }
      if (e.key === 'Escape') {
        setSelectedId(null);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'v') setTool('select');
      else if (key === 'p') setTool('pen');
      else if (key === 'h') setTool('highlighter');
      else if (key === 'l') setTool('line');
      else if (key === 'a') setTool('arrow');
      else if (key === 'r') setTool('rect');
      else if (key === 'o') setTool('ellipse');
      else if (key === 'd') setTool('diamond');
      else if (key === 't') setTool('text');
      else if (key === 'e') setTool('eraser');
      else if (key === 'k') setTool('laser');
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [activeBoard, duplicateSelected, handleRedo, handleUndo, selectedId, updateActiveBoard]);

  // Render canvas at devicePixelRatio cleanly
  const renderScene = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = containerRef.current;
    if (!canvas || !wrap || !activeBoard) return;
    const rect = wrap.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    drawCanvasBackground(ctx, activeBoard.bg, w, h, pan.x, pan.y, zoom);

    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(pan.x, pan.y);
    const elementsToDraw = liveElements ?? activeBoard.elements;
    for (const el of elementsToDraw) {
      drawElementOnCtx(ctx, el, el.id === selectedId, getCachedImage, zoom);
    }
    if (draftEl) {
      drawElementOnCtx(ctx, draftEl, false, getCachedImage, zoom);
    }

    // Laser trail overlay
    const now = performance.now();
    const activeLaser = laserTrailRef.current.filter((p) => now - p.t < 820);
    laserTrailRef.current = activeLaser;
    if (activeLaser.length >= 2) {
      for (let i = 1; i < activeLaser.length; i++) {
        const prev = activeLaser[i - 1];
        const curr = activeLaser[i];
        const ageRatio = 1 - (now - curr.t) / 820;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.strokeStyle = `rgba(239, 68, 68, ${Math.max(0.05, ageRatio * 0.85)})`;
        ctx.lineWidth = (3 + ageRatio * 7) / zoom;
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(curr.x, curr.y);
        ctx.stroke();

        ctx.strokeStyle = `rgba(254, 240, 138, ${Math.max(0.05, ageRatio * 0.9)})`;
        ctx.lineWidth = (1.5 + ageRatio * 2.5) / zoom;
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
    ctx.restore();
  }, [activeBoard, draftEl, getCachedImage, liveElements, pan.x, pan.y, selectedId, zoom]);

  renderSceneRef.current = renderScene;

  useEffect(() => {
    renderScene();
  }, [renderScene]);

  useEffect(() => {
    const wrap = containerRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => renderScene());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [renderScene]);

  useEffect(() => {
    return () => {
      if (laserRafRef.current !== null) cancelAnimationFrame(laserRafRef.current);
    };
  }, []);

  const startLaserFadeLoop = () => {
    if (laserRafRef.current !== null) return;
    const tick = () => {
      renderSceneRef.current();
      if (laserTrailRef.current.length > 0) {
        laserRafRef.current = requestAnimationFrame(tick);
      } else {
        laserRafRef.current = null;
      }
    };
    laserRafRef.current = requestAnimationFrame(tick);
  };

  const clientToCanvas = (clientX: number, clientY: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      screenX: sx,
      screenY: sy,
      x: sx / zoom - pan.x,
      y: sy / zoom - pan.y,
    };
  };

  const findHitHandle = (el: MiscDrawingElement, cx: number, cy: number) => {
    const rad = 10 / Math.max(0.3, zoom);
    const radSq = rad * rad;
    return getDrawingHandlePoints(el).find((h) => (cx - h.x) ** 2 + (cy - h.y) ** 2 <= radSq);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeBoard) return;
    if (textDraft) return;
    const pt = clientToCanvas(e.clientX, e.clientY);

    if (e.button === 1 || spaceDown) {
      e.currentTarget.setPointerCapture(e.pointerId);
      interactionRef.current = {
        mode: 'pan',
        startCanvasX: pt.x,
        startCanvasY: pt.y,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      };
      return;
    }

    if (tool === 'laser') {
      e.currentTarget.setPointerCapture(e.pointerId);
      laserTrailRef.current = [{ x: pt.x, y: pt.y, t: performance.now() }];
      interactionRef.current = {
        mode: 'laser',
        startCanvasX: pt.x,
        startCanvasY: pt.y,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      };
      startLaserFadeLoop();
      return;
    }

    if (tool === 'text') {
      setTextDraft({
        canvasX: roundCoord(pt.x),
        canvasY: roundCoord(pt.y),
        screenX: pt.screenX,
        screenY: pt.screenY,
        value: '',
      });
      return;
    }

    if (tool === 'eraser') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const hit = [...activeBoard.elements].reverse().find((el) => hitTestDrawingElement(el, pt.x, pt.y));
      interactionRef.current = {
        mode: 'erase',
        startCanvasX: pt.x,
        startCanvasY: pt.y,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
        dragSnapshot: activeBoard.elements,
        erasedAny: Boolean(hit),
      };
      if (hit) {
        updateActiveBoard(
          { elements: activeBoard.elements.filter((el) => el.id !== hit.id) },
          activeBoard.elements
        );
      }
      return;
    }

    if (tool === 'select') {
      e.currentTarget.setPointerCapture(e.pointerId);
      // Priority 1: Transform handles of active selection
      if (selectedEl) {
        const hitHandle = findHitHandle(selectedEl, pt.x, pt.y);
        if (hitHandle) {
          interactionRef.current = {
            mode: 'resize',
            resizeHandle: hitHandle.handle,
            startCanvasX: pt.x,
            startCanvasY: pt.y,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startPanX: pan.x,
            startPanY: pan.y,
            dragSnapshot: activeBoard.elements,
          };
          return;
        }
      }

      // Priority 2: Body hit
      const hit = [...activeBoard.elements].reverse().find((el) => hitTestDrawingElement(el, pt.x, pt.y));
      if (hit) {
        setSelectedId(hit.id);
        interactionRef.current = {
          mode: 'drag',
          startCanvasX: pt.x,
          startCanvasY: pt.y,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: pan.x,
          startPanY: pan.y,
          dragSnapshot: activeBoard.elements,
        };
      } else {
        setSelectedId(null);
        interactionRef.current = {
          mode: 'pan',
          startCanvasX: pt.x,
          startCanvasY: pt.y,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: pan.x,
          startPanY: pan.y,
        };
      }
      return;
    }

    // Drawing tools
    setSelectedId(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    interactionRef.current = {
      mode: 'draw',
      startCanvasX: pt.x,
      startCanvasY: pt.y,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
    };

    const id = makeCompactElementId();
    if (tool === 'pen' || tool === 'highlighter') {
      setDraftEl({
        id,
        type: tool,
        color: inkColor,
        strokeWidth: tool === 'highlighter' ? Math.max(14, strokeWidth * 3) : strokeWidth,
        ...(tool === 'highlighter' ? { opacity: 0.36 } : {}),
        ...(dashed ? { dashed: true } : {}),
        ...(tool === 'pen' && taperedInk && !dashed ? { tapered: true } : {}),
        points: [roundCoord(pt.x), roundCoord(pt.y)],
      });
    } else {
      setDraftEl({
        id,
        type: tool,
        color: inkColor,
        ...(fillColor !== 'transparent' ? { fillColor } : {}),
        strokeWidth,
        ...(dashed ? { dashed: true } : {}),
        x: roundCoord(pt.x),
        y: roundCoord(pt.y),
        w: 0,
        h: 0,
      });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = interactionRef.current;
    const pt = clientToCanvas(e.clientX, e.clientY);

    if (st.mode === 'none') {
      if (tool === 'select' && activeBoard) {
        if (selectedEl) {
          const hh = findHitHandle(selectedEl, pt.x, pt.y);
          if (hh) {
            setHoverCursor(hh.cursor);
            return;
          }
        }
        const hit = [...activeBoard.elements].reverse().find((el) => hitTestDrawingElement(el, pt.x, pt.y));
        setHoverCursor(hit ? 'move' : null);
      } else if (hoverCursor) {
        setHoverCursor(null);
      }
      return;
    }
    if (!activeBoard) return;

    if (st.mode === 'pan') {
      const dx = (e.clientX - st.startClientX) / zoom;
      const dy = (e.clientY - st.startClientY) / zoom;
      setPan({ x: st.startPanX + dx, y: st.startPanY + dy });
      return;
    }

    if (st.mode === 'laser') {
      const now = performance.now();
      laserTrailRef.current.push({ x: pt.x, y: pt.y, t: now });
      startLaserFadeLoop();
      return;
    }

    if (st.mode === 'erase') {
      const hit = [...activeBoard.elements].reverse().find((el) => hitTestDrawingElement(el, pt.x, pt.y));
      if (hit) {
        updateActiveBoard(
          { elements: activeBoard.elements.filter((el) => el.id !== hit.id) },
          st.erasedAny ? undefined : activeBoard.elements
        );
        st.erasedAny = true;
      }
      return;
    }

    if (st.mode === 'resize' && selectedId && st.resizeHandle && st.dragSnapshot) {
      const dx = pt.x - st.startCanvasX;
      const dy = pt.y - st.startCanvasY;
      if (Math.hypot(dx, dy) < 0.25 && !st.hasMoved) return;
      const nextEls = st.dragSnapshot.map((el) =>
        el.id === selectedId
          ? resizeDrawingElementByDelta(el, st.resizeHandle!, dx, dy, e.shiftKey)
          : el
      );
      interactionRef.current.hasMoved = true;
      interactionRef.current.liveElements = nextEls;
      setLiveElements(nextEls);
      return;
    }

    if (st.mode === 'drag' && selectedId && st.dragSnapshot) {
      const dx = pt.x - st.startCanvasX;
      const dy = pt.y - st.startCanvasY;
      if (Math.hypot(dx, dy) < 0.25 && !st.hasMoved) return;
      const nextEls = st.dragSnapshot.map((el) =>
        el.id === selectedId ? translateDrawingElement(el, dx, dy) : el
      );
      interactionRef.current.hasMoved = true;
      interactionRef.current.liveElements = nextEls;
      setLiveElements(nextEls);
      return;
    }

    if (st.mode === 'draw' && draftEl) {
      if (draftEl.type === 'pen' || draftEl.type === 'highlighter') {
        const coalesced = e.nativeEvent.getCoalescedEvents?.() || [e.nativeEvent];
        const extraPts: number[] = [];
        for (const ce of coalesced) {
          const cp = clientToCanvas(ce.clientX, ce.clientY);
          extraPts.push(roundCoord(cp.x), roundCoord(cp.y));
        }
        setDraftEl((prev) =>
          prev ? { ...prev, points: [...(prev.points || []), ...extraPts] } : prev
        );
      } else {
        let dx = pt.x - st.startCanvasX;
        let dy = pt.y - st.startCanvasY;
        if (e.shiftKey) {
          if (draftEl.type === 'line' || draftEl.type === 'arrow') {
            const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
            const len = Math.hypot(dx, dy);
            dx = Math.cos(ang) * len;
            dy = Math.sin(ang) * len;
          } else {
            const side = Math.max(Math.abs(dx), Math.abs(dy));
            dx = (dx >= 0 ? 1 : -1) * side;
            dy = (dy >= 0 ? 1 : -1) * side;
          }
        }
        setDraftEl((prev) =>
          prev ? { ...prev, w: roundCoord(dx), h: roundCoord(dy) } : prev
        );
      }
    }
  };

  const handlePointerUp = () => {
    const st = interactionRef.current;
    if ((st.mode === 'drag' || st.mode === 'resize') && activeBoard) {
      if (st.hasMoved && st.liveElements && st.dragSnapshot) {
        updateActiveBoard({ elements: st.liveElements }, st.dragSnapshot);
      }
      st.liveElements = undefined;
      st.hasMoved = false;
      setLiveElements(null);
    }
    if (st.mode === 'draw' && draftEl && activeBoard) {
      let finalized = draftEl;
      if (finalized.points) {
        finalized = { ...finalized, points: simplifyStrokePoints(finalized.points, 1.8) };
      }
      const tinyShape =
        !finalized.points && Math.abs(finalized.w ?? 0) < 3 && Math.abs(finalized.h ?? 0) < 3;
      if (!tinyShape) {
        updateActiveBoard(
          { elements: [...activeBoard.elements, finalized] },
          activeBoard.elements
        );
      }
      setDraftEl(null);
    }
    interactionRef.current.mode = 'none';
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!activeBoard) return;
    const pt = clientToCanvas(e.clientX, e.clientY);
    const hitText = [...activeBoard.elements]
      .reverse()
      .find((el) => el.type === 'text' && hitTestDrawingElement(el, pt.x, pt.y));
    if (hitText) {
      setTextDraft({
        editingId: hitText.id,
        canvasX: hitText.x ?? pt.x,
        canvasY: hitText.y ?? pt.y,
        screenX: pt.screenX,
        screenY: pt.screenY,
        value: hitText.text || '',
      });
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.ctrlKey || Math.abs(e.deltaY) >= 40) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      setZoom((z) => Math.max(0.25, Math.min(3.0, Number((z * factor).toFixed(2)))));
    }
  };

  const handleFitToContent = () => {
    if (!activeBoard || !containerRef.current) return;
    const bounds = getDrawingElementsUnionBounds(activeBoard.elements);
    if (!bounds) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const rect = containerRef.current.getBoundingClientRect();
    const pad = 64;
    const scaleX = Math.max(0.25, (rect.width - pad * 2) / Math.max(40, bounds.w));
    const scaleY = Math.max(0.25, (rect.height - pad * 2) / Math.max(40, bounds.h));
    const nextZoom = Number(Math.max(0.25, Math.min(2.4, Math.min(scaleX, scaleY))).toFixed(2));
    const centerX = bounds.x + bounds.w / 2;
    const centerY = bounds.y + bounds.h / 2;
    setZoom(nextZoom);
    setPan({
      x: roundCoord(rect.width / (2 * nextZoom) - centerX),
      y: roundCoord(rect.height / (2 * nextZoom) - centerY),
    });
  };

  const handleCommitTextDraft = () => {
    if (!textDraft || !activeBoard) return;
    const val = textDraft.value.trim();
    if (textDraft.editingId) {
      if (val) {
        updateActiveBoard(
          {
            elements: activeBoard.elements.map((el) =>
              el.id === textDraft.editingId ? { ...el, text: val } : el
            ),
          },
          activeBoard.elements
        );
      } else {
        updateActiveBoard(
          { elements: activeBoard.elements.filter((el) => el.id !== textDraft.editingId) },
          activeBoard.elements
        );
      }
      setTextDraft(null);
      return;
    }
    if (val) {
      const el: MiscDrawingElement = {
        id: makeCompactElementId(),
        type: 'text',
        color: inkColor,
        strokeWidth: 2,
        x: textDraft.canvasX,
        y: textDraft.canvasY,
        text: val,
        fontSize: Math.max(16, strokeWidth * 3 + 10),
      };
      updateActiveBoard({ elements: [...activeBoard.elements, el] }, activeBoard.elements);
    }
    setTextDraft(null);
  };

  const handleAddBoard = () => {
    const now = new Date().toISOString();
    const created: MiscDrawingBoard = {
      id: `draw_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: `لوحة رسم ${drawings.length + 1}`,
      bg: settings.drawingDefaultBg || 'dots',
      isPinned: false,
      color: 'indigo',
      elements: [],
      createdAt: now,
      updatedAt: now,
    };
    onChangeDrawings([created, ...drawings], created.id, 'تم إنشاء لوحة رسم جديدة');
  };

  const handleDuplicateBoard = () => {
    if (!activeBoard) return;
    const now = new Date().toISOString();
    const copy: MiscDrawingBoard = {
      ...activeBoard,
      id: `draw_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: `${activeBoard.title} (نسخة)`,
      isPinned: false,
      elements: activeBoard.elements.map((e) => ({ ...e })),
      createdAt: now,
      updatedAt: now,
    };
    onChangeDrawings([copy, ...drawings], copy.id, 'تم استنساخ لوحة الرسم');
  };

  const handleDeleteBoard = (boardId: string) => {
    if (drawings.length <= 1) {
      updateActiveBoard({ elements: [], title: 'لوحة رسم عامة' }, activeBoard?.elements, 'تم تفريغ اللوحة');
      return;
    }
    const remaining = drawings.filter((b) => b.id !== boardId);
    const nextId = boardId === activeBoard?.id ? remaining[0]?.id : activeBoard?.id;
    setUndoMap((prev) => {
      if (!(boardId in prev)) return prev;
      const next = { ...prev };
      delete next[boardId];
      return next;
    });
    setRedoMap((prev) => {
      if (!(boardId in prev)) return prev;
      const next = { ...prev };
      delete next[boardId];
      return next;
    });
    onChangeDrawings(remaining, nextId, 'تم حذف لوحة الرسم');
  };

  const buildFullExportCanvas = (transparent: boolean): HTMLCanvasElement | null => {
    if (!activeBoard) return null;
    const bounds = getDrawingElementsUnionBounds(activeBoard.elements);
    const canvas = document.createElement('canvas');
    const pad = 40;
    const minX = bounds ? bounds.x - pad : 0;
    const minY = bounds ? bounds.y - pad : 0;
    const w = bounds ? Math.max(400, Math.round(bounds.w + pad * 2)) : 1200;
    const h = bounds ? Math.max(300, Math.round(bounds.h + pad * 2)) : 800;
    const maxDim = 4096;
    const maxPixels = 12_000_000;
    const dpr = Math.min(2, maxDim / Math.max(w, h), Math.sqrt(maxPixels / Math.max(1, w * h)));
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(dpr, dpr);
    if (!transparent) {
      drawCanvasBackground(ctx, activeBoard.bg, w, h, -minX, -minY, 1);
    }
    ctx.save();
    ctx.translate(-minX, -minY);
    for (const el of activeBoard.elements) {
      drawElementOnCtx(ctx, el, false, getCachedImage, 1);
    }
    ctx.restore();
    return canvas;
  };

  const handleExportPng = async (copyOnly: boolean) => {
    if (!activeBoard) return;
    const targetCanvas = buildFullExportCanvas(transparentPng) || canvasRef.current;
    if (!targetCanvas) return;
    if (copyOnly) {
      try {
        const blob = await new Promise<Blob | null>((resolve) => targetCanvas.toBlob(resolve, 'image/png'));
        if (blob && navigator.clipboard?.write) {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
          setCopiedPng(true);
          window.setTimeout(() => setCopiedPng(false), 1600);
        }
      } catch {
        // ignore clipboard unavailability
      }
      return;
    }
    const url = targetCanvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeBoard.title || 'drawing').replace(/[\\/:*?"<>|]/g, '_')}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleExportSvg = () => {
    if (!activeBoard) return;
    const svg = buildDrawingSvgExport(activeBoard, { transparent: transparentPng });
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeBoard.title || 'drawing').replace(/[\\/:*?"<>|]/g, '_')}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const canUndo = activeBoard ? (undoMap[activeBoard.id] || []).length > 0 : false;
  const canRedo = activeBoard ? (redoMap[activeBoard.id] || []).length > 0 : false;

  return (
    <div className="misc-light-surface flex-1 h-full flex overflow-hidden bg-[#EAE3D5] text-stone-900" dir="rtl">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void insertImageFile(f);
        }}
        className="hidden"
      />

      {/* RIGHT RAIL: Multi-Board List */}
      <aside className="w-56 xl:w-64 shrink-0 h-full bg-[#F3EFE6] border-l border-[#DFD7C8] flex flex-col overflow-hidden">
        <div className="p-3 border-b border-[#DFD7C8] flex items-center justify-between gap-2">
          <span className="text-xs font-extrabold text-stone-900">لوحات الرسم ({drawings.length})</span>
          <button
            type="button"
            onClick={handleAddBoard}
            className="h-7 px-2.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>جديدة</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {sortedBoards.map((b) => {
            const isActive = b.id === activeBoard?.id;
            const pal = MISC_COLOR_STYLES[b.color] || MISC_COLOR_STYLES.indigo;
            return (
              <div
                key={b.id}
                onClick={() => {
                  onSelectDrawing(b.id);
                  setSelectedId(null);
                }}
                className={`p-2.5 rounded-xl border transition cursor-pointer space-y-1 ${
                  isActive
                    ? 'bg-white border-stone-900 shadow-xs'
                    : 'bg-transparent hover:bg-white/75 border-transparent hover:border-[#DFD7C8]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${pal.dot}`} />
                    <span className="text-xs font-bold text-stone-900 truncate">{b.title}</span>
                  </div>
                  {b.isPinned && <Pin className="w-3 h-3 text-amber-600 shrink-0" />}
                </div>
                <div className="text-[10.5px] text-stone-500">
                  {b.elements.length} عنصر • {BG_OPTIONS.find((x) => x.id === b.bg)?.label || b.bg}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* MAIN DRAWING WORKSPACE */}
      {activeBoard && (
        <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
          {/* Top Rich Drawing Toolbar */}
          <div className="px-3.5 py-2 bg-[#FCFBF8] border-b border-[#DDD3C0] flex flex-wrap items-center justify-between gap-2 shrink-0 shadow-[0_1px_3px_rgba(28,25,23,0.04)]">
            {/* Title + Tools */}
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={activeBoard.title}
                onChange={(e) => updateActiveBoard({ title: e.target.value })}
                className="h-8 px-2.5 rounded-xl bg-white border border-stone-300 text-xs font-extrabold text-stone-900 w-32 sm:w-40 focus:outline-none focus:ring-2 focus:ring-amber-500/35"
              />

              {/* Vector Tools */}
              <div className="inline-flex flex-wrap items-center gap-0.5 p-0.5 rounded-xl bg-[#F2EDE2] border border-[#DDD4C2]">
                {(
                  [
                    { id: 'select', label: 'تحريك وتغيير حجم (V)', Icon: MousePointer2 },
                    { id: 'pen', label: 'قلم حر (P)', Icon: PenTool },
                    { id: 'highlighter', label: 'مظلّل (H)', Icon: Highlighter },
                    { id: 'line', label: 'خط (L)', Icon: Minus },
                    { id: 'arrow', label: 'سهم (A)', Icon: ArrowUpRight },
                    { id: 'rect', label: 'مستطيل (R)', Icon: Square },
                    { id: 'ellipse', label: 'دائرة (O)', Icon: Circle },
                    { id: 'diamond', label: 'معين (D)', Icon: Diamond },
                    { id: 'text', label: 'نص (T)', Icon: Type },
                    { id: 'eraser', label: 'ممحاة (E)', Icon: Eraser },
                    { id: 'laser', label: 'مؤشر ليزر مؤقت (K)', Icon: Sparkles },
                  ] as const
                ).map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTool(id)}
                    title={label}
                    className={`w-7 h-7 rounded-lg inline-flex items-center justify-center transition cursor-pointer ${
                      tool === id
                        ? id === 'laser'
                          ? 'bg-rose-600 text-white shadow-xs'
                          : 'bg-stone-900 text-white shadow-xs'
                        : 'text-stone-700 hover:bg-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="إدراج صورة (أو لصق Ctrl+V / سحب وإفلات)"
                  className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-stone-700 hover:bg-white transition cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-emerald-700" />
                </button>
              </div>

              {/* Colors, Brush & Shape Props */}
              <div className="flex items-center gap-1 px-2 py-1 rounded-xl bg-[#F4EFE6] border border-[#DFD7C8]">
                {INK_SWATCHES.map((sw) => (
                  <button
                    key={sw.hex}
                    type="button"
                    onClick={() => setInkColor(sw.hex)}
                    title={sw.label}
                    style={{ backgroundColor: sw.hex }}
                    className={`w-4 h-4 rounded-full border border-stone-400/60 cursor-pointer transition ${
                      inkColor === sw.hex ? 'ring-2 ring-amber-600 ring-offset-1 scale-110' : 'hover:scale-110'
                    }`}
                  />
                ))}
                <input
                  type="color"
                  value={inkColor}
                  onChange={(e) => setInkColor(e.target.value)}
                  title="لون مخصص"
                  className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent p-0"
                />

                <span className="h-4 w-px bg-stone-300 mx-0.5" />

                <select
                  value={strokeWidth}
                  onChange={(e) => setStrokeWidth(Number(e.target.value))}
                  title="سُمك الخط"
                  className="h-6 px-1 rounded bg-white border border-stone-300 text-[11px] font-bold text-stone-900 cursor-pointer"
                >
                  <option value={2}>رفيع (2)</option>
                  <option value={3}>عادي (3)</option>
                  <option value={5}>متوسط (5)</option>
                  <option value={9}>عريض (9)</option>
                  <option value={14}>سميك (14)</option>
                </select>

                <button
                  type="button"
                  onClick={() => setTaperedInk((v) => !v)}
                  title="فرشاة خط عربي ناعم متدرج السُمك"
                  className={`h-6 px-1.5 rounded text-[10px] font-bold border inline-flex items-center gap-0.5 cursor-pointer ${
                    taperedInk
                      ? 'bg-amber-100 text-amber-950 border-amber-400'
                      : 'bg-white text-stone-600 border-stone-300'
                  }`}
                >
                  <Feather className="w-3 h-3" />
                  <span>ريشة</span>
                </button>

                <button
                  type="button"
                  onClick={() => setDashed((d) => !d)}
                  title="خط متقطع / متصل"
                  className={`h-6 px-1.5 rounded text-[10px] font-bold border cursor-pointer ${
                    dashed
                      ? 'bg-stone-900 text-white border-stone-900'
                      : 'bg-white text-stone-700 border-stone-300'
                  }`}
                >
                  {dashed ? 'متقطع' : 'متصل'}
                </button>

                <select
                  value={fillColor}
                  onChange={(e) => setFillColor(e.target.value)}
                  title="تعبئة الأشكال"
                  className="h-6 px-1 rounded bg-white border border-stone-300 text-[10.5px] font-bold text-stone-900 cursor-pointer"
                >
                  <option value="transparent">بدون تعبئة</option>
                  <option value="rgba(251, 191, 36, 0.22)">تعبئة ذهبية</option>
                  <option value="rgba(16, 185, 129, 0.18)">تعبئة زمردية</option>
                  <option value="rgba(59, 130, 246, 0.18)">تعبئة زرقاء</option>
                  <option value="rgba(244, 63, 94, 0.18)">تعبئة عنابية</option>
                </select>
              </div>
            </div>

            {/* Right Controls: Bg + Undo/Redo + Export + Board Actions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={activeBoard.bg}
                onChange={(e) => handleBgChange(e.target.value as MiscDrawingBg)}
                title="خلفية اللوحة"
                className="h-8 px-2 rounded-xl bg-white border border-stone-300 text-[11px] font-bold text-stone-900 cursor-pointer"
              >
                {BG_OPTIONS.map((bg) => (
                  <option key={bg.id} value={bg.id}>
                    خلفية: {bg.label}
                  </option>
                ))}
              </select>

              <div className="inline-flex items-center gap-0.5 bg-[#F4EFE6] border border-[#DFD7C8] rounded-xl p-0.5">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndo}
                  title="تراجع (Ctrl+Z)"
                  className="w-7 h-7 rounded-lg hover:bg-white disabled:opacity-35 text-stone-800 inline-flex items-center justify-center cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!canRedo}
                  title="إعادة (Ctrl+Y)"
                  className="w-7 h-7 rounded-lg hover:bg-white disabled:opacity-35 text-stone-800 inline-flex items-center justify-center cursor-pointer"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => updateActiveBoard({ isPinned: !activeBoard.isPinned })}
                title="تثبيت اللوحة"
                className={`h-8 w-8 rounded-xl border inline-flex items-center justify-center cursor-pointer ${
                  activeBoard.isPinned
                    ? 'bg-amber-100 border-amber-400 text-amber-900'
                    : 'bg-white border-stone-300 text-stone-600'
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleDuplicateBoard}
                title="تكرار اللوحة الحالية"
                className="h-8 w-8 rounded-xl bg-white border border-stone-300 hover:bg-stone-100 text-stone-700 inline-flex items-center justify-center cursor-pointer"
              >
                <CopyPlus className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setTransparentPng((t) => !t)}
                title="تبديل الخلفية الشفافة عند التصدير"
                className={`h-8 px-2 rounded-xl border text-[10.5px] font-bold cursor-pointer ${
                  transparentPng
                    ? 'bg-stone-900 text-white border-stone-900'
                    : 'bg-white text-stone-600 border-stone-300'
                }`}
              >
                شفاف
              </button>

              <button
                type="button"
                onClick={() => void handleExportPng(true)}
                title="نسخ الرسم كصورة PNG"
                className="h-8 px-2.5 rounded-xl bg-white border border-stone-300 hover:bg-stone-100 text-stone-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedPng ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedPng ? 'نُسخت' : 'نسخ'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleExportPng(false)}
                title="تنزيل الرسم كاملاً كصورة PNG"
                className="h-8 px-2.5 rounded-xl bg-white border border-stone-300 hover:bg-stone-100 text-stone-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-amber-700" />
                <span>PNG</span>
              </button>

              <button
                type="button"
                onClick={handleExportSvg}
                title="تنزيل كملف متجه SVG"
                className="h-8 px-2.5 rounded-xl bg-white border border-stone-300 hover:bg-stone-100 text-stone-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-emerald-700" />
                <span>SVG</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (activeBoard.elements.length === 0) return;
                  updateActiveBoard({ elements: [] }, activeBoard.elements, 'تم مسح محتوى اللوحة (يمكن التراجع بـ Ctrl+Z)');
                  setSelectedId(null);
                }}
                title="مسح كل العناصر باللوحة"
                className="h-8 w-8 rounded-xl bg-white border border-stone-300 hover:bg-amber-50 text-stone-700 inline-flex items-center justify-center cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => handleDeleteBoard(activeBoard.id)}
                title={drawings.length <= 1 ? 'تفريغ اللوحة' : 'حذف اللوحة'}
                className="h-8 w-8 rounded-xl bg-white border border-stone-300 hover:bg-rose-50 text-stone-600 hover:text-rose-700 inline-flex items-center justify-center cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Canvas Frame */}
          <div className="flex-1 min-h-0 p-3 relative flex">
            <div
              ref={containerRef}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer?.files?.[0];
                if (file && file.type.startsWith('image/')) {
                  void insertImageFile(file, e.clientX, e.clientY);
                }
              }}
              className="flex-1 h-full rounded-2xl border border-[#D8CEBC] shadow-[0_12px_32px_-8px_rgba(28,25,23,0.12)] overflow-hidden relative select-none"
            >
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onDoubleClick={handleDoubleClick}
                onWheel={handleWheel}
                style={{
                  cursor: spaceDown
                    ? 'grab'
                    : tool === 'select' && hoverCursor
                      ? hoverCursor
                      : tool === 'select'
                        ? 'default'
                        : tool === 'text'
                          ? 'text'
                          : 'crosshair',
                }}
                className="w-full h-full block touch-none"
              />

              {/* Selected Object Floating Inspector Pill */}
              {selectedEl && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 z-25 flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-2xl bg-white/95 backdrop-blur-xs border border-[#DFD7C8] shadow-lg text-stone-800">
                  <span className="text-[10.5px] font-extrabold text-amber-800 px-1.5 py-0.5 rounded-md bg-amber-100/80">
                    {ELEMENT_TYPE_LABELS[selectedEl.type]}
                  </span>

                  <div className="flex items-center gap-1 text-[10.5px]">
                    <span className="text-stone-500">شفافية</span>
                    <input
                      type="range"
                      min={0.15}
                      max={1}
                      step={0.05}
                      value={selectedEl.opacity ?? 1}
                      onPointerDown={() => {
                        interactionRef.current.dragSnapshot = activeBoard.elements;
                      }}
                      onChange={(e) => updateSelectedElement({ opacity: Number(e.target.value) }, false)}
                      onPointerUp={() => {
                        const snap = interactionRef.current.dragSnapshot;
                        interactionRef.current.dragSnapshot = undefined;
                        if (
                          snap &&
                          snap.some((el, idx) => el.opacity !== activeBoard.elements[idx]?.opacity)
                        ) {
                          setUndoMap((prev) => ({
                            ...prev,
                            [activeBoard.id]: [...(prev[activeBoard.id] || []).slice(-79), snap],
                          }));
                          setRedoMap((prev) => ({ ...prev, [activeBoard.id]: [] }));
                        }
                      }}
                      className="w-16 accent-amber-700 cursor-pointer"
                    />
                  </div>

                  <span className="h-4 w-px bg-stone-200" />

                  {/* Layer Ordering */}
                  <div className="flex items-center gap-0.5" title="ترتيب الطبقات">
                    <Layers className="w-3 h-3 text-stone-400 ml-0.5" />
                    <button
                      type="button"
                      onClick={() => moveSelectedZOrder('front')}
                      title="إحضار للمقدمة"
                      className="w-6 h-6 rounded hover:bg-stone-100 inline-flex items-center justify-center cursor-pointer"
                    >
                      <ArrowUpToLine className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveSelectedZOrder('forward')}
                      title="تقديم خطوة"
                      className="w-6 h-6 rounded hover:bg-stone-100 inline-flex items-center justify-center cursor-pointer"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveSelectedZOrder('backward')}
                      title="تأخير خطوة"
                      className="w-6 h-6 rounded hover:bg-stone-100 inline-flex items-center justify-center cursor-pointer"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveSelectedZOrder('back')}
                      title="إرسال للخلف"
                      className="w-6 h-6 rounded hover:bg-stone-100 inline-flex items-center justify-center cursor-pointer"
                    >
                      <ArrowDownToLine className="w-3 h-3" />
                    </button>
                  </div>

                  <span className="h-4 w-px bg-stone-200" />

                  <button
                    type="button"
                    onClick={duplicateSelected}
                    title="تكرار العنصر (Ctrl+D)"
                    className="h-6 px-1.5 rounded hover:bg-stone-100 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <CopyPlus className="w-3 h-3 text-sky-700" />
                    <span>تكرار</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      updateActiveBoard(
                        { elements: activeBoard.elements.filter((el) => el.id !== selectedEl.id) },
                        activeBoard.elements
                      );
                      setSelectedId(null);
                    }}
                    title="حذف (Del)"
                    className="h-6 w-6 rounded hover:bg-rose-50 text-rose-600 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              )}

              {/* Floating Text Input Over Canvas */}
              {textDraft && (
                <div
                  style={{ left: `${textDraft.screenX}px`, top: `${textDraft.screenY - 18}px` }}
                  className="absolute z-30 flex items-center gap-1 bg-white/95 border border-amber-500 rounded-xl p-1 shadow-lg"
                >
                  <input
                    type="text"
                    autoFocus
                    dir="auto"
                    value={textDraft.value}
                    onChange={(e) => setTextDraft((prev) => (prev ? { ...prev, value: e.target.value } : prev))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleCommitTextDraft();
                      } else if (e.key === 'Escape') {
                        setTextDraft(null);
                      }
                    }}
                    placeholder="اكتب النص واضغط Enter..."
                    className="h-7 px-2 text-xs font-bold text-stone-900 bg-transparent focus:outline-none min-w-[160px]"
                  />
                  <button
                    type="button"
                    onClick={handleCommitTextDraft}
                    className="h-7 px-2 rounded-lg bg-stone-900 text-white text-[11px] font-bold cursor-pointer"
                  >
                    تم
                  </button>
                </div>
              )}

              {/* Bottom Zoom, Fit-to-Content & Hint Pill */}
              <div
                dir="ltr"
                className="absolute bottom-3 left-3 z-20 flex items-center gap-1 px-2 py-1 rounded-xl bg-white/90 backdrop-blur-xs border border-[#DFD7C8] shadow-sm text-[11px] font-bold text-stone-800"
              >
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.15).toFixed(2))))}
                  className="w-6 h-6 rounded hover:bg-stone-100 inline-flex items-center justify-center cursor-pointer"
                  title="تصغير"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="min-w-[44px] text-center font-mono">{Math.round(zoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3.0, Number((z + 0.15).toFixed(2))))}
                  className="w-6 h-6 rounded hover:bg-stone-100 inline-flex items-center justify-center cursor-pointer"
                  title="تكبير"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="px-1.5 h-6 rounded hover:bg-stone-100 inline-flex items-center gap-1 cursor-pointer text-[10px]"
                  title="إعادة الضبط (100%)"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>100%</span>
                </button>
                <button
                  type="button"
                  onClick={handleFitToContent}
                  className="px-1.5 h-6 rounded hover:bg-amber-50 text-amber-800 inline-flex items-center gap-1 cursor-pointer text-[10px]"
                  title="ملاءمة الرسم للشاشة"
                >
                  <Focus className="w-3 h-3" />
                  <span>ملاءمة</span>
                </button>
              </div>

              <div className="hidden lg:block absolute bottom-3 right-3 z-20 px-2.5 py-1 rounded-xl bg-white/85 backdrop-blur-xs border border-[#DFD7C8] text-[10.5px] font-semibold text-stone-600">
                <kbd className="font-mono font-bold text-stone-900">Space</kbd> تحريك •{' '}
                <kbd className="font-mono font-bold text-stone-900">Ctrl+V</kbd> لصق صورة •{' '}
                <kbd className="font-mono font-bold text-stone-900">Ctrl+D</kbd> تكرار •{' '}
                <kbd className="font-mono font-bold text-stone-900">K</kbd> ليزر • نَقرتين لتعديل النص
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
