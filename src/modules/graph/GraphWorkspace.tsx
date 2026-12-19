import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Settings,
  Search,
  X,
  ZoomIn,
  ZoomOut,
  Maximize2,
  RefreshCw,
  RotateCcw,
  ExternalLink,
  Focus,
  Globe,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  Hash,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import { Folder, Masala } from '../../types';
import { vaultService } from '../../services/vaultService';
import {
  DEFAULT_GRAPH_SETTINGS,
  GraphEdge,
  GraphNode,
  GraphSettings,
} from './graphTypes';
import { buildKnowledgeGraph } from './graphBuilder';
import {
  GraphCamera,
  GraphSimulation,
  computeFitCamera,
  findNodeAtPoint,
  screenToWorld,
  worldToScreen,
} from './graphPhysics';

export interface GraphWorkspaceProps {
  masail: Masala[];
  folders: Folder[];
  currentMasalaId: string | null;
  onOpenMasala: (masalaId: string) => void;
  onOpenFolder?: (folderId: string) => void;
  onOpenTag?: (tagName: string) => void;
  onClose?: () => void;
}

const STORAGE_KEY = 'aljami_obsidian_graph_settings_v1';

function loadSavedGraphSettings(): GraphSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_GRAPH_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_GRAPH_SETTINGS,
      ...parsed,
      // Always start with clean search query on re-entry
      searchQuery: '',
    };
  } catch {
    return DEFAULT_GRAPH_SETTINGS;
  }
}

export const GraphWorkspace: React.FC<GraphWorkspaceProps> = ({
  masail,
  folders,
  currentMasalaId,
  onOpenMasala,
  onOpenFolder,
  onOpenTag,
  onClose,
}) => {
  const [settings, setSettings] = useState<GraphSettings>(() => loadSavedGraphSettings());
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [openSections, setOpenSections] = useState({
    filters: true,
    display: true,
    forces: false,
  });

  // Optional background hydration of full Masail content ONLY while Graph tab is mounted
  // (Discarded automatically when unmounted so RAM stays minimal)
  const [fullMasailMap, setFullMasailMap] = useState<Record<string, Masala>>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Physics & interactive camera refs (never trigger 60Hz React re-renders!)
  const simRef = useRef<GraphSimulation>(new GraphSimulation());
  const cameraRef = useRef<GraphCamera>({ x: 0, y: 0, zoom: 0.92 });
  const targetCameraRef = useRef<GraphCamera | null>(null);
  const viewportRef = useRef<{ w: number; h: number }>({ w: 1200, h: 760 });
  const settingsRef = useRef<GraphSettings>(settings);
  settingsRef.current = settings;

  // Smooth hover/selection focus animation state
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const focusMixRef = useRef<number>(0); // 0 = all visible, 1 = spotlight active
  const adjacencyRef = useRef<Map<string, Set<string>>>(new Map());

  // Pointer gesture state
  const pointerRef = useRef<{
    isDown: boolean;
    mode: 'none' | 'pan' | 'drag-node';
    dragNodeId: string | null;
    startScreenX: number;
    startScreenY: number;
    lastScreenX: number;
    lastScreenY: number;
    moved: boolean;
    lastClickTime: number;
    lastClickNodeId: string | null;
  }>({
    isDown: false,
    mode: 'none',
    dragNodeId: null,
    startScreenX: 0,
    startScreenY: 0,
    lastScreenX: 0,
    lastScreenY: 0,
    moved: false,
    lastClickTime: 0,
    lastClickNodeId: null,
  });

  const needsRedrawRef = useRef<boolean>(true);
  const hasAutoFittedRef = useRef<boolean>(false);
  const scheduleFrameRef = useRef<() => void>(() => {});

  const requestRedraw = useCallback(() => {
    needsRedrawRef.current = true;
    scheduleFrameRef.current();
  }, []);

  // Persist user graph preferences locally (isolated key, zero impact on vault settings.json)
  useEffect(() => {
    try {
      const toPersist = { ...settings, searchQuery: '' };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(toPersist));
    } catch {
      // ignore storage quota errors
    }
  }, [settings]);

  // Background fetch full Masail when cross-links or chapters are enabled (refresh cleanly when masail change)
  useEffect(() => {
    if (!settings.showCrossLinks && !settings.showChapters) return;

    let cancelled = false;
    vaultService
      .listMasail({ summary: false })
      .then((fullList) => {
        if (cancelled || !Array.isArray(fullList)) return;
        const map: Record<string, Masala> = {};
        for (const item of fullList) {
          if (item && item.id) {
            map[item.id] = item;
          }
        }
        setFullMasailMap(map);
      })
      .catch(() => {
        // Gracefully stay on lightweight summary graph
      });

    return () => {
      cancelled = true;
    };
  }, [settings.showCrossLinks, settings.showChapters, masail]);

  // Build graph data deterministically whenever vault items or graph settings change
  const graphData = useMemo(() => {
    return buildKnowledgeGraph({
      masail,
      folders,
      fullMasailMap,
      settings,
      currentMasalaId,
    });
  }, [masail, folders, fullMasailMap, settings, currentMasalaId]);

  // Sync simulation + adjacency map whenever graphData updates
  useEffect(() => {
    const sim = simRef.current;
    const isFirstPopulate = !hasAutoFittedRef.current && graphData.nodes.length > 0;
    sim.setGraph(graphData.nodes, graphData.edges, !isFirstPopulate);

    // Pre-settle cleanly on first load so the graph opens gracefully unfolded instead of tangled
    if (isFirstPopulate) {
      sim.warmup(140, settingsRef.current);
      sim.reheat(0.24);
      const fit = computeFitCamera(
        sim.nodes,
        viewportRef.current.w,
        viewportRef.current.h,
        72
      );
      cameraRef.current = fit;
      targetCameraRef.current = null;
      hasAutoFittedRef.current = true;
    } else {
      sim.reheat(0.38);
    }

    const adj = new Map<string, Set<string>>();
    for (const e of graphData.edges) {
      if (!adj.has(e.source)) adj.set(e.source, new Set());
      if (!adj.has(e.target)) adj.set(e.target, new Set());
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }
    adjacencyRef.current = adj;

    // Clear selection if node was filtered out
    if (selectedIdRef.current && !graphData.nodes.some((n) => n.id === selectedIdRef.current)) {
      selectedIdRef.current = null;
      setSelectedNodeId(null);
    }

    requestRedraw();
  }, [graphData, requestRedraw]);

  // Re-heat gently when force/display sliders move
  useEffect(() => {
    simRef.current.reheat(0.42);
    requestRedraw();
  }, [
    settings.centerForce,
    settings.repelForce,
    settings.linkForce,
    settings.linkDistance,
    settings.nodeSizeScale,
    settings.linkThickness,
    settings.textFadeThreshold,
    settings.showArrows,
    settings.colorMode,
    requestRedraw,
  ]);

  // Smooth fit-to-screen helper
  const handleFitView = useCallback(() => {
    const sim = simRef.current;
    if (sim.nodes.length === 0) return;
    targetCameraRef.current = computeFitCamera(
      sim.nodes,
      viewportRef.current.w,
      viewportRef.current.h,
      72
    );
    requestRedraw();
  }, [requestRedraw]);

  const handleZoomBy = useCallback(
    (factor: number) => {
      const cam = targetCameraRef.current || cameraRef.current;
      const nextZoom = Math.max(0.16, Math.min(4.2, cam.zoom * factor));
      targetCameraRef.current = { x: cam.x, y: cam.y, zoom: nextZoom };
      requestRedraw();
    },
    [requestRedraw]
  );

  const handleReanimate = useCallback(() => {
    const sim = simRef.current;
    sim.nodes.forEach((n, idx) => {
      n.fx = null;
      n.fy = null;
      const angle = idx * 2.399963229728653;
      const r = 45 + Math.sqrt(idx + 1) * 28;
      n.x = Math.cos(angle) * r;
      n.y = Math.sin(angle) * r;
      n.vx = 0;
      n.vy = 0;
    });
    sim.reheat(0.92);
    requestRedraw();
  }, [requestRedraw]);

  const updateSetting = useCallback(
    <K extends keyof GraphSettings>(key: K, value: GraphSettings[K]) => {
      setSettings((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  // Canvas resize observer + demand-driven 60fps render loop (sleeps at 0% CPU once settled!)
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let rafId: number | null = null;
    const ctx = canvas.getContext('2d');

    const drawArrowhead = (
      c: CanvasRenderingContext2D,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      targetRadius: number,
      size: number
    ) => {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < targetRadius + size + 2) return;
      const ux = dx / len;
      const uy = dy / len;
      const tipX = x2 - ux * (targetRadius + 3);
      const tipY = y2 - uy * (targetRadius + 3);
      const baseX = tipX - ux * size;
      const baseY = tipY - uy * size;
      const px = -uy * (size * 0.55);
      const py = ux * (size * 0.55);
      c.beginPath();
      c.moveTo(tipX, tipY);
      c.lineTo(baseX + px, baseY + py);
      c.lineTo(baseX - px, baseY - py);
      c.closePath();
      c.fill();
    };

    const renderFrame = () => {
      rafId = null;
      if (!ctx) return;

      const sim = simRef.current;
      const cfg = settingsRef.current;
      const { w, h } = viewportRef.current;

      // 1. Step physics if not yet settled
      let activeMotion = false;
      if (!sim.isSettled()) {
        sim.tick(cfg);
        activeMotion = true;
      }

      // 2. Smooth camera interpolation (zoom-to-fit / zoom buttons)
      if (targetCameraRef.current) {
        const cur = cameraRef.current;
        const tgt = targetCameraRef.current;
        cur.x += (tgt.x - cur.x) * 0.18;
        cur.y += (tgt.y - cur.y) * 0.18;
        cur.zoom += (tgt.zoom - cur.zoom) * 0.18;
        if (
          Math.abs(tgt.x - cur.x) < 0.35 &&
          Math.abs(tgt.y - cur.y) < 0.35 &&
          Math.abs(tgt.zoom - cur.zoom) < 0.004
        ) {
          cameraRef.current = { ...tgt };
          targetCameraRef.current = null;
        } else {
          activeMotion = true;
        }
      }

      // 3. Smooth hover/selection spotlight interpolation
      const activeFocusId = hoveredIdRef.current || selectedIdRef.current;
      const targetMix = activeFocusId ? 1 : 0;
      if (Math.abs(targetMix - focusMixRef.current) > 0.015) {
        focusMixRef.current += (targetMix - focusMixRef.current) * 0.24;
        activeMotion = true;
      } else {
        focusMixRef.current = targetMix;
      }

      needsRedrawRef.current = false;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cam = cameraRef.current;
      const focusMix = focusMixRef.current;
      const adj = adjacencyRef.current;
      const focusedNeighbors = activeFocusId ? adj.get(activeFocusId) : undefined;

      // Clear full high-DPI Obsidian dark canvas
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#1E1F22';
      ctx.fillRect(0, 0, w, h);

      // Subtle atmospheric radial vignette for depth without clutter
      const bgGrad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.5,
        Math.min(w, h) * 0.1,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.72
      );
      bgGrad.addColorStop(0, 'rgba(38, 42, 52, 0.22)');
      bgGrad.addColorStop(1, 'rgba(18, 19, 22, 0.36)');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      const nodeById = new Map<string, GraphNode>();
      for (let i = 0; i < sim.nodes.length; i++) {
        nodeById.set(sim.nodes[i].id, sim.nodes[i]);
      }

      // -----------------------------------------------------------
      // PASS 1: EDGES (Crisp teal-cyan lines like Obsidian reference)
      // -----------------------------------------------------------
      const baseLineW = Math.max(0.55, cfg.linkThickness * 0.95);
      const edges: GraphEdge[] = sim.edges;

      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const s = nodeById.get(e.source);
        const t = nodeById.get(e.target);
        if (!s || !t) continue;

        const sp = worldToScreen(s.x, s.y, w, h, cam);
        const tp = worldToScreen(t.x, t.y, w, h, cam);

        if (
          (sp.x < -80 && tp.x < -80) ||
          (sp.x > w + 80 && tp.x > w + 80) ||
          (sp.y < -80 && tp.y < -80) ||
          (sp.y > h + 80 && tp.y > h + 80)
        ) {
          continue;
        }

        const isConnectedToFocus =
          Boolean(activeFocusId) &&
          (e.source === activeFocusId || e.target === activeFocusId);

        let alpha: number;
        if (focusMix > 0.01) {
          alpha = isConnectedToFocus
            ? 0.42 + focusMix * 0.52
            : Math.max(0.055, 0.38 * (1 - focusMix * 0.85));
        } else {
          alpha = e.kind === 'wikilink' || e.kind === 'mention' ? 0.5 : 0.41;
        }

        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y);
        ctx.lineTo(tp.x, tp.y);

        if (isConnectedToFocus && focusMix > 0.15) {
          ctx.strokeStyle =
            e.kind === 'wikilink'
              ? `rgba(250, 204, 21, ${alpha})`
              : `rgba(116, 224, 245, ${alpha})`;
          ctx.lineWidth = baseLineW * (1 + focusMix * 0.72);
        } else if (e.kind === 'wikilink' || e.kind === 'mention') {
          ctx.strokeStyle = `rgba(192, 132, 252, ${alpha})`;
          ctx.lineWidth = baseLineW * 1.05;
        } else {
          ctx.strokeStyle = `rgba(68, 174, 196, ${alpha})`;
          ctx.lineWidth = baseLineW;
        }
        ctx.stroke();

        if (cfg.showArrows && (cam.zoom > 0.52 || isConnectedToFocus)) {
          const targetScreenR = Math.max(3, t.baseRadius * cfg.nodeSizeScale * cam.zoom);
          ctx.fillStyle = ctx.strokeStyle;
          drawArrowhead(
            ctx,
            sp.x,
            sp.y,
            tp.x,
            tp.y,
            targetScreenR,
            Math.max(4.5, Math.min(8, 6 * cam.zoom))
          );
        }
      }

      // -----------------------------------------------------------
      // PASS 2: NODES (Luminous circles scaled by degree)
      // -----------------------------------------------------------
      const nodes = sim.nodes;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const pos = worldToScreen(n.x, n.y, w, h, cam);
        if (pos.x < -60 || pos.x > w + 60 || pos.y < -60 || pos.y > h + 60) {
          continue;
        }

        const isFocused = activeFocusId === n.id;
        const isNeighbor = Boolean(focusedNeighbors && focusedNeighbors.has(n.id));
        const r = Math.max(
          2.6,
          n.baseRadius * cfg.nodeSizeScale * Math.pow(cam.zoom, 0.72) * (isFocused ? 1.24 : 1)
        );

        let nodeAlpha = 1;
        if (focusMix > 0.01 && !isFocused && !isNeighbor) {
          nodeAlpha = Math.max(0.14, 1 - focusMix * 0.86);
        }

        ctx.save();
        ctx.globalAlpha = nodeAlpha;

        if (isFocused || n.isActiveMasala) {
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, r + (isFocused ? 6.5 : 4.5), 0, Math.PI * 2);
          ctx.fillStyle = isFocused
            ? 'rgba(255, 255, 255, 0.16)'
            : 'rgba(250, 204, 21, 0.18)';
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();

        if (isFocused || n.kind === 'root' || n.isActiveMasala) {
          ctx.lineWidth = isFocused ? 2 : 1.25;
          ctx.strokeStyle = isFocused
            ? '#FFFFFF'
            : n.kind === 'root'
              ? 'rgba(255,255,255,0.55)'
              : 'rgba(250,204,21,0.85)';
          ctx.stroke();
        }

        ctx.restore();
      }

      // -----------------------------------------------------------
      // PASS 3: LABELS (Priority-sorted with 2D collision decluttering)
      // -----------------------------------------------------------
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      interface LabelCandidate {
        node: GraphNode;
        x: number;
        y: number;
        r: number;
        isFocused: boolean;
        isNeighbor: boolean;
        isHub: boolean;
        finalAlpha: number;
        priority: number;
      }

      const labelCandidates: LabelCandidate[] = [];
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const pos = worldToScreen(n.x, n.y, w, h, cam);
        if (pos.x < -120 || pos.x > w + 120 || pos.y < -60 || pos.y > h + 60) {
          continue;
        }

        const isFocused = activeFocusId === n.id;
        const isNeighbor = Boolean(focusedNeighbors && focusedNeighbors.has(n.id));
        const isHub = n.kind === 'root' || n.kind === 'folder' || n.degree >= 4;

        let zoomLabelAlpha: number;
        if (isFocused || isNeighbor) {
          zoomLabelAlpha = 1;
        } else if (isHub) {
          zoomLabelAlpha = Math.max(
            0.35,
            Math.min(1, (cam.zoom - (cfg.textFadeThreshold - 0.3)) / 0.35)
          );
        } else {
          zoomLabelAlpha = Math.max(
            0,
            Math.min(1, (cam.zoom - cfg.textFadeThreshold) / 0.35)
          );
        }

        if (zoomLabelAlpha <= 0.03) continue;

        let finalAlpha = zoomLabelAlpha;
        if (focusMix > 0.01 && !isFocused && !isNeighbor) {
          finalAlpha *= Math.max(0.08, 1 - focusMix * 0.92);
        }
        if (finalAlpha <= 0.03) continue;

        const r = Math.max(
          2.6,
          n.baseRadius * cfg.nodeSizeScale * Math.pow(cam.zoom, 0.72) * (isFocused ? 1.24 : 1)
        );
        const priority =
          (isFocused ? 1000 : 0) +
          (n.isActiveMasala ? 520 : 0) +
          (isNeighbor ? 380 : 0) +
          (n.kind === 'root' ? 320 : n.kind === 'folder' ? 220 : n.kind === 'chapter' ? 10 : 120) +
          Math.min(80, n.degree * 6);

        labelCandidates.push({
          node: n,
          x: pos.x,
          y: pos.y,
          r,
          isFocused,
          isNeighbor,
          isHub,
          finalAlpha,
          priority,
        });
      }

      labelCandidates.sort((a, b) => b.priority - a.priority);

      const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      for (let i = 0; i < labelCandidates.length; i++) {
        const c = labelCandidates[i];
        const n = c.node;
        const fontSize = Math.round(
          Math.max(
            10.5,
            Math.min(15.5, (c.isFocused ? 13.5 : c.isHub ? 12.5 : 11.5) * Math.pow(cam.zoom, 0.25))
          )
        );
        const fontWeight = c.isFocused || n.kind === 'root' ? '700' : c.isHub ? '600' : '500';
        ctx.font = `${fontWeight} ${fontSize}px 'Cairo', 'Segoe UI', Tahoma, sans-serif`;

        const maxChars = c.isFocused ? 44 : n.kind === 'chapter' ? 22 : 25;
        const text =
          n.label.length > maxChars ? `${n.label.slice(0, maxChars).trim()}…` : n.label;
        const labelY = c.y + c.r + 5;

        // Measure screen-space bounding box to prevent overlapping text soup
        const measuredW = ctx.measureText(text).width;
        const padX = 6;
        const padY = 2;
        const box = {
          x1: c.x - measuredW / 2 - padX,
          y1: labelY - padY,
          x2: c.x + measuredW / 2 + padX,
          y2: labelY + fontSize + 3 + padY,
        };

        if (!c.isFocused) {
          let collides = false;
          for (let b = 0; b < placedBoxes.length; b++) {
            const p = placedBoxes[b];
            if (box.x1 < p.x2 && box.x2 > p.x1 && box.y1 < p.y2 && box.y2 > p.y1) {
              collides = true;
              break;
            }
          }
          if (collides) continue;
        }

        placedBoxes.push(box);

        ctx.save();
        ctx.globalAlpha = c.finalAlpha;
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = 'rgba(30, 31, 34, 0.94)';
        ctx.lineJoin = 'round';
        ctx.strokeText(text, c.x, labelY);

        ctx.fillStyle = c.isFocused
          ? '#FFFFFF'
          : c.isNeighbor
            ? '#F1F5F9'
            : n.kind === 'tag'
              ? '#BBF7D0'
              : '#CBD5E1';
        ctx.fillText(text, c.x, labelY);
        ctx.restore();
      }

      ctx.restore();

      // Schedule next frame ONLY while physics, camera lerp, or focus fade is still active
      if (activeMotion || needsRedrawRef.current) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const scheduleFrame = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };
    scheduleFrameRef.current = scheduleFrame;

    const resizeCanvas = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(260, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      viewportRef.current = { w, h };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      needsRedrawRef.current = true;
      scheduleFrame();
    };

    resizeCanvas();
    const ro = new ResizeObserver(resizeCanvas);
    ro.observe(container);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scheduleFrameRef.current = () => {};
      ro.disconnect();
    };
  }, []);

  // Mouse & Wheel Interaction Handlers (Silky Pan, Cursor-Centered Zoom, Elastic Node Drag)
  const getCanvasPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { sx: 0, sy: 0, wx: 0, wy: 0 };
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const world = screenToWorld(
      sx,
      sy,
      viewportRef.current.w,
      viewportRef.current.h,
      cameraRef.current
    );
    return { sx, sy, wx: world.x, wy: world.y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    targetCameraRef.current = null;

    const { sx, sy, wx, wy } = getCanvasPoint(e.clientX, e.clientY);
    const hit = findNodeAtPoint(
      simRef.current.nodes,
      wx,
      wy,
      cameraRef.current.zoom,
      settingsRef.current.nodeSizeScale
    );

    const p = pointerRef.current;
    p.isDown = true;
    p.startScreenX = sx;
    p.startScreenY = sy;
    p.lastScreenX = sx;
    p.lastScreenY = sy;
    p.moved = false;

    if (hit) {
      p.mode = 'drag-node';
      p.dragNodeId = hit.id;
      simRef.current.pinNode(hit.id, hit.x, hit.y);
    } else {
      p.mode = 'pan';
      p.dragNodeId = null;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { sx, sy, wx, wy } = getCanvasPoint(e.clientX, e.clientY);
    const p = pointerRef.current;

    if (p.isDown) {
      const dxScreen = sx - p.lastScreenX;
      const dyScreen = sy - p.lastScreenY;
      p.lastScreenX = sx;
      p.lastScreenY = sy;

      if (Math.hypot(sx - p.startScreenX, sy - p.startScreenY) > 4) {
        p.moved = true;
      }

      if (p.mode === 'drag-node' && p.dragNodeId) {
        simRef.current.pinNode(p.dragNodeId, wx, wy);
        simRef.current.reheat(0.32);
        requestRedraw();
      } else if (p.mode === 'pan') {
        const cam = cameraRef.current;
        cam.x -= dxScreen / cam.zoom;
        cam.y -= dyScreen / cam.zoom;
        requestRedraw();
      }
      return;
    }

    // Hover hit-testing
    const hit = findNodeAtPoint(
      simRef.current.nodes,
      wx,
      wy,
      cameraRef.current.zoom,
      settingsRef.current.nodeSizeScale
    );
    const nextHoverId = hit ? hit.id : null;
    if (nextHoverId !== hoveredIdRef.current) {
      hoveredIdRef.current = nextHoverId;
      setHoveredNodeId(nextHoverId);
      requestRedraw();
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = pointerRef.current;
    if (!p.isDown) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }

    const draggedId = p.dragNodeId;
    const wasClick = !p.moved;
    const prevMode = p.mode;

    p.isDown = false;
    p.mode = 'none';
    p.dragNodeId = null;

    if (draggedId) {
      simRef.current.unpinNode(draggedId);
      simRef.current.reheat(0.18);
      requestRedraw();
    }

    if (wasClick) {
      if (prevMode === 'drag-node' && draggedId) {
        const now = Date.now();
        const isDoubleClick =
          p.lastClickNodeId === draggedId && now - p.lastClickTime < 340;
        p.lastClickTime = now;
        p.lastClickNodeId = draggedId;

        selectedIdRef.current = draggedId;
        setSelectedNodeId(draggedId);
        requestRedraw();

        if (isDoubleClick) {
          const clickedNode = simRef.current.nodes.find((n) => n.id === draggedId);
          if (clickedNode?.masalaId) {
            onOpenMasala(clickedNode.masalaId);
          } else if (clickedNode?.folderId && onOpenFolder) {
            onOpenFolder(clickedNode.folderId);
          } else if (clickedNode?.tagName && onOpenTag) {
            onOpenTag(clickedNode.tagName);
          }
        }
      } else {
        // Clicked empty background -> clear selection
        selectedIdRef.current = null;
        setSelectedNodeId(null);
        requestRedraw();
      }
    }
  };

  const handlePointerLeave = () => {
    if (!pointerRef.current.isDown && hoveredIdRef.current !== null) {
      hoveredIdRef.current = null;
      setHoveredNodeId(null);
      requestRedraw();
    }
  };

  // Cursor-centered smooth wheel zoom (attached non-passively so preventDefault works cleanly)
  const handleWheelZoom = (e: WheelEvent) => {
    e.preventDefault();
    targetCameraRef.current = null;
    const { sx, sy, wx, wy } = getCanvasPoint(e.clientX, e.clientY);
    const cam = cameraRef.current;
    const zoomFactor = Math.exp(-e.deltaY * 0.0012);
    const nextZoom = Math.max(0.16, Math.min(4.2, cam.zoom * zoomFactor));

    // Keep the world point under the mouse cursor fixed on screen!
    const { w, h } = viewportRef.current;
    cam.zoom = nextZoom;
    cam.x = wx - (sx - w / 2) / nextZoom;
    cam.y = wy - (sy - h / 2) / nextZoom;
    requestRedraw();
  };
  const wheelHandlerRef = useRef(handleWheelZoom);
  wheelHandlerRef.current = handleWheelZoom;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (ev: WheelEvent) => wheelHandlerRef.current(ev);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const selectedNode = useMemo(() => {
    const targetId = selectedNodeId || hoveredNodeId;
    if (!targetId) return null;
    return graphData.nodes.find((n) => n.id === targetId) || null;
  }, [graphData.nodes, selectedNodeId, hoveredNodeId]);

  const activeNodeForPanel = useMemo(() => {
    if (!selectedNodeId) return null;
    return graphData.nodes.find((n) => n.id === selectedNodeId) || null;
  }, [graphData.nodes, selectedNodeId]);

  const toggleSection = (key: 'filters' | 'display' | 'forces') => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleActivateLocalMode = (focusNodeId?: string | null) => {
    const resolvedFocus =
      focusNodeId ||
      selectedNodeId ||
      (currentMasalaId ? `masala:${currentMasalaId}` : 'root:home');
    setSettings((prev) => ({
      ...prev,
      localMode: true,
      localFocusId: resolvedFocus,
    }));
    hasAutoFittedRef.current = false;
  };

  return (
    <div
      ref={containerRef}
      dir="rtl"
      data-testid="obsidian-graph-workspace"
      className="relative w-full h-full overflow-hidden bg-[#1E1F22] select-none"
    >
      {/* Full-Viewport Interactive High-DPI Force Graph Canvas */}
      <canvas
        ref={canvasRef}
        data-testid="obsidian-graph-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        className={`block w-full h-full touch-none ${
          hoveredNodeId ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* ------------------------------------------------------------------ */}
      {/* TOP-RIGHT COMPACT CONTROL BAR (Search, Global/Local, Zoom Controls) */}
      {/* ------------------------------------------------------------------ */}
      <div className="absolute top-3.5 right-3.5 z-20 flex items-center gap-2 flex-wrap max-w-[calc(100%-84px)]">
        {onClose && (
          <button
            type="button"
            data-testid="graph-close-btn"
            onClick={onClose}
            title="العودة إلى محرر المسائل"
            aria-label="العودة إلى المحرر"
            className="flex items-center gap-1.5 px-3 h-9 rounded-lg bg-[#26282D]/95 border border-[#383B44] hover:border-amber-400/60 hover:bg-[#323640] text-slate-200 hover:text-white text-xs font-bold shadow-lg transition-colors cursor-pointer font-sans"
          >
            <ArrowRight className="w-3.5 h-3.5 text-amber-400" />
            <span>العودة للمحرر</span>
          </button>
        )}
        {/* Search in Graph */}
        <div className="relative flex items-center bg-[#26282D]/95 border border-[#383B44] rounded-lg px-2.5 h-9 w-56 sm:w-64 shadow-lg focus-within:border-sky-400/70 transition-colors">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-2" />
          <input
            type="text"
            value={settings.searchQuery}
            onChange={(e) => updateSetting('searchQuery', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const q = settings.searchQuery.trim().toLowerCase();
                const target =
                  (q
                    ? simRef.current.nodes.find((n) => n.label.toLowerCase().includes(q)) ||
                      simRef.current.nodes.find((n) => n.subtitle?.toLowerCase().includes(q))
                    : undefined) ||
                  simRef.current.nodes.find((n) => n.kind === 'masala') ||
                  simRef.current.nodes[0];
                if (target) {
                  selectedIdRef.current = target.id;
                  setSelectedNodeId(target.id);
                  targetCameraRef.current = {
                    x: target.x,
                    y: target.y,
                    zoom: Math.max(1.15, cameraRef.current.zoom),
                  };
                  requestRedraw();
                }
              }
            }}
            placeholder="ابحث في الخريطة..."
            aria-label="ابحث في الخريطة"
            className="w-full bg-transparent text-xs text-slate-100 placeholder-slate-400 focus:outline-none font-sans"
          />
          {settings.searchQuery && (
            <button
              type="button"
              onClick={() => updateSetting('searchQuery', '')}
              aria-label="مسح البحث"
              className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Global / Local Mode Segmented Switch */}
        <div className="flex items-center p-0.5 bg-[#26282D]/95 border border-[#383B44] rounded-lg h-9 shadow-lg">
          <button
            type="button"
            onClick={() => {
              setSettings((prev) => ({ ...prev, localMode: false }));
              hasAutoFittedRef.current = false;
            }}
            className={`flex items-center gap-1.5 px-2.5 h-7.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer font-sans ${
              !settings.localMode
                ? 'bg-[#363A45] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Globe className="w-3.5 h-3.5 text-sky-400" />
            <span>الخريطة الكاملة</span>
          </button>
          <button
            type="button"
            onClick={() => handleActivateLocalMode()}
            className={`flex items-center gap-1.5 px-2.5 h-7.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer font-sans ${
              settings.localMode
                ? 'bg-[#363A45] text-amber-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Focus className="w-3.5 h-3.5 text-amber-400" />
            <span>خريطة محلية</span>
          </button>
        </div>

        {/* Zoom & Layout Quick Action Cluster */}
        <div className="flex items-center bg-[#26282D]/95 border border-[#383B44] rounded-lg h-9 px-1 gap-0.5 shadow-lg">
          <button
            type="button"
            onClick={() => handleZoomBy(1.28)}
            title="تكبير العرض"
            aria-label="تكبير العرض"
            className="w-7.5 h-7.5 flex items-center justify-center rounded-md text-slate-300 hover:text-white hover:bg-[#353944] transition-colors cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomBy(0.78)}
            title="تصغير العرض"
            aria-label="تصغير العرض"
            className="w-7.5 h-7.5 flex items-center justify-center rounded-md text-slate-300 hover:text-white hover:bg-[#353944] transition-colors cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitView}
            title="توسيط وملاءمة الخريطة"
            aria-label="توسيط وملاءمة الخريطة"
            className="w-7.5 h-7.5 flex items-center justify-center rounded-md text-slate-300 hover:text-white hover:bg-[#353944] transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-[#383B44] mx-0.5" />
          <button
            type="button"
            onClick={handleReanimate}
            title="إعادة توزيع العقد فيزيائياً"
            aria-label="إعادة توزيع العقد"
            className="w-7.5 h-7.5 flex items-center justify-center rounded-md text-slate-300 hover:text-amber-300 hover:bg-[#353944] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* TOP-LEFT OBSIDIAN GEAR BUTTON & COLLAPSIBLE SETTINGS DRAWER        */}
      {/* ------------------------------------------------------------------ */}
      <div className="absolute top-3.5 left-3.5 z-30 flex flex-col items-end gap-2">
        <button
          type="button"
          onClick={() => setIsSettingsOpen((o) => !o)}
          aria-label="إعدادات خريطة المعرفة"
          aria-expanded={isSettingsOpen}
          title="إعدادات الخريطة (الفلاتر، العرض، القوى)"
          className={`w-9 h-9 rounded-lg border flex items-center justify-center shadow-lg transition-colors cursor-pointer ${
            isSettingsOpen
              ? 'bg-[#363A45] border-sky-400/60 text-white'
              : 'bg-[#26282D]/95 border-[#383B44] text-slate-300 hover:text-white hover:bg-[#2F323A]'
          }`}
        >
          <Settings className="w-4 h-4" />
        </button>

        {isSettingsOpen && (
          <aside
            aria-label="لوحة إعدادات الخريطة"
            className="w-72 max-h-[calc(100vh-140px)] overflow-y-auto custom-scrollbar-dark rounded-xl bg-[#24262B]/98 border border-[#383B44] shadow-2xl text-slate-200 font-sans panel-enter"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#343740]">
              <span className="text-xs font-bold text-white">إعدادات الخريطة</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setSettings(DEFAULT_GRAPH_SETTINGS);
                    hasAutoFittedRef.current = false;
                  }}
                  title="استعادة الإعدادات الافتراضية"
                  className="p-1 rounded hover:bg-[#343740] text-slate-400 hover:text-amber-300 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsSettingsOpen(false)}
                  aria-label="إغلاق الإعدادات"
                  className="p-1 rounded hover:bg-[#343740] text-slate-400 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Section 1: Filters */}
            <div className="border-b border-[#343740]">
              <button
                type="button"
                onClick={() => toggleSection('filters')}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-bold text-slate-200 hover:bg-[#2C2F36] transition-colors cursor-pointer"
              >
                <span>الفلاتر والعناصر</span>
                {openSections.filters ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                )}
              </button>

              {openSections.filters && (
                <div className="px-3.5 pb-3 space-y-2 text-xs">
                  <ToggleRow
                    label="الأبواب والمجلدات"
                    checked={settings.showFolders}
                    onChange={(v) => updateSetting('showFolders', v)}
                  />
                  <ToggleRow
                    label="الوسوم العلمية (#)"
                    checked={settings.showTags}
                    onChange={(v) => updateSetting('showTags', v)}
                  />
                  <ToggleRow
                    label="روابط الإحالات والتذاكر"
                    checked={settings.showCrossLinks}
                    onChange={(v) => updateSetting('showCrossLinks', v)}
                  />
                  <ToggleRow
                    label="فصول وقوائم مطوية (/toggle)"
                    checked={settings.showChapters}
                    onChange={(v) => updateSetting('showChapters', v)}
                  />
                  <ToggleRow
                    label="العقدة المركزية (جامع المسائل)"
                    checked={settings.showRootHub}
                    onChange={(v) => updateSetting('showRootHub', v)}
                  />
                  <ToggleRow
                    label="إظهار المسائل المنفردة"
                    checked={settings.showOrphans}
                    onChange={(v) => updateSetting('showOrphans', v)}
                  />

                  {settings.localMode && (
                    <div className="pt-1.5 border-t border-[#343740]/70">
                      <div className="flex items-center justify-between mb-1.5 text-[11px] text-slate-400">
                        <span>عمق الجوار المحلي</span>
                        <span className="font-mono tabular-nums text-amber-300">
                          {settings.localDepth}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {[1, 2, 3].map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => updateSetting('localDepth', d)}
                            className={`py-1 rounded text-xs font-mono cursor-pointer transition-colors ${
                              settings.localDepth === d
                                ? 'bg-amber-600 text-white font-bold'
                                : 'bg-[#2E3138] text-slate-300 hover:bg-[#3A3E48]'
                            }`}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Section 2: Display */}
            <div className="border-b border-[#343740]">
              <button
                type="button"
                onClick={() => toggleSection('display')}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-bold text-slate-200 hover:bg-[#2C2F36] transition-colors cursor-pointer"
              >
                <span>المظهر والعرض</span>
                {openSections.display ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                )}
              </button>

              {openSections.display && (
                <div className="px-3.5 pb-3 space-y-2.5 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-400 mb-1.5">نظام الألوان</div>
                    <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#1B1D20] rounded-lg border border-[#343740]">
                      <button
                        type="button"
                        onClick={() => updateSetting('colorMode', 'obsidian')}
                        className={`py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                          settings.colorMode === 'obsidian'
                            ? 'bg-[#363A45] text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        أوبسيديان
                      </button>
                      <button
                        type="button"
                        onClick={() => updateSetting('colorMode', 'folder')}
                        className={`py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                          settings.colorMode === 'folder'
                            ? 'bg-[#363A45] text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        ألوان الأبواب
                      </button>
                    </div>
                  </div>

                  <ToggleRow
                    label="أسهم اتجاه الروابط"
                    checked={settings.showArrows}
                    onChange={(v) => updateSetting('showArrows', v)}
                  />

                  <SliderRow
                    label="حجم العقد"
                    value={settings.nodeSizeScale}
                    min={0.6}
                    max={1.9}
                    step={0.05}
                    display={`${Math.round(settings.nodeSizeScale * 100)}%`}
                    onChange={(v) => updateSetting('nodeSizeScale', v)}
                  />
                  <SliderRow
                    label="سمك الروابط"
                    value={settings.linkThickness}
                    min={0.5}
                    max={2.4}
                    step={0.1}
                    display={`${settings.linkThickness.toFixed(1)}px`}
                    onChange={(v) => updateSetting('linkThickness', v)}
                  />
                  <SliderRow
                    label="تلاشي النصوص"
                    value={settings.textFadeThreshold}
                    min={0.15}
                    max={1.4}
                    step={0.05}
                    display={settings.textFadeThreshold.toFixed(2)}
                    onChange={(v) => updateSetting('textFadeThreshold', v)}
                  />
                </div>
              )}
            </div>

            {/* Section 3: Forces */}
            <div>
              <button
                type="button"
                onClick={() => toggleSection('forces')}
                className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-bold text-slate-200 hover:bg-[#2C2F36] transition-colors cursor-pointer"
              >
                <span>القوى الفيزيائية</span>
                {openSections.forces ? (
                  <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                )}
              </button>

              {openSections.forces && (
                <div className="px-3.5 pb-3.5 space-y-2.5 text-xs">
                  <SliderRow
                    label="قوة الجذب المركزي"
                    value={settings.centerForce}
                    min={0.05}
                    max={0.95}
                    step={0.05}
                    display={settings.centerForce.toFixed(2)}
                    onChange={(v) => updateSetting('centerForce', v)}
                  />
                  <SliderRow
                    label="قوة التنافر"
                    value={settings.repelForce}
                    min={120}
                    max={1100}
                    step={20}
                    display={`${Math.round(settings.repelForce)}`}
                    onChange={(v) => updateSetting('repelForce', v)}
                  />
                  <SliderRow
                    label="قوة شد الروابط"
                    value={settings.linkForce}
                    min={0.05}
                    max={0.95}
                    step={0.05}
                    display={settings.linkForce.toFixed(2)}
                    onChange={(v) => updateSetting('linkForce', v)}
                  />
                  <SliderRow
                    label="مسافة الروابط"
                    value={settings.linkDistance}
                    min={50}
                    max={220}
                    step={5}
                    display={`${Math.round(settings.linkDistance)}`}
                    onChange={(v) => updateSetting('linkDistance', v)}
                  />
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* SELECTED NODE COMPACT PREVIEW CARD (Bottom-Right, Non-Obstructive) */}
      {/* ------------------------------------------------------------------ */}
      {activeNodeForPanel && (
        <div
          role="region"
          aria-label="تفاصيل العقدة المختارة"
          className="absolute bottom-4 right-4 z-20 w-80 max-w-[calc(100vw-32px)] rounded-xl bg-[#24262B]/98 border border-[#3A3D47] shadow-2xl p-3.5 text-right panel-enter font-sans"
        >
          <div className="flex items-start justify-between gap-2 mb-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: activeNodeForPanel.color }}
              />
              <h3 className="text-sm font-bold text-white truncate">
                {activeNodeForPanel.label}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                selectedIdRef.current = null;
                setSelectedNodeId(null);
                requestRedraw();
              }}
              aria-label="إغلاق المعاينة"
              className="p-0.5 text-slate-400 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-2 tabular-nums">
            <span>{activeNodeForPanel.subtitle || 'عقدة معرفية'}</span>
            <span aria-hidden="true">·</span>
            <span>{activeNodeForPanel.degree} روابط</span>
            {activeNodeForPanel.wordCount ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{activeNodeForPanel.wordCount} كلمة</span>
              </>
            ) : null}
          </div>

          {activeNodeForPanel.snippet && (
            <p className="text-xs leading-relaxed text-slate-300/90 line-clamp-2 mb-3 font-['Amiri',serif] text-[14px]">
              {activeNodeForPanel.snippet}
            </p>
          )}

          <div className="flex items-center gap-2">
            {activeNodeForPanel.masalaId && (
              <button
                type="button"
                onClick={() => onOpenMasala(activeNodeForPanel.masalaId!)}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>فتح المسألة</span>
              </button>
            )}
            {activeNodeForPanel.kind === 'folder' && activeNodeForPanel.folderId && onOpenFolder && (
              <button
                type="button"
                onClick={() => onOpenFolder(activeNodeForPanel.folderId!)}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>عرض مسائل الباب</span>
              </button>
            )}
            {activeNodeForPanel.kind === 'tag' && activeNodeForPanel.tagName && onOpenTag && (
              <button
                type="button"
                onClick={() => onOpenTag(activeNodeForPanel.tagName!)}
                className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <Hash className="w-3.5 h-3.5" />
                <span>عرض مسائل الوسم</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleActivateLocalMode(activeNodeForPanel.id)}
              className="flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-[#32353E] hover:bg-[#3C404B] text-slate-200 text-xs font-medium transition-colors cursor-pointer"
              title="التركيز على هذه العقدة وروابطها فقط"
            >
              <Focus className="w-3.5 h-3.5 text-amber-400" />
              <span>تركيز</span>
            </button>
          </div>
        </div>
      )}

      {/* Subtle Hover Tooltip Chip when hovering without selection */}
      {!activeNodeForPanel && selectedNode && (
        <div className="pointer-events-none absolute bottom-4 right-4 z-10 px-3 py-1.5 rounded-lg bg-[#24262B]/90 border border-[#383B44] text-xs text-slate-200 font-sans flex items-center gap-2 shadow-lg">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: selectedNode.color }}
          />
          <span className="font-semibold text-white max-w-[220px] truncate">
            {selectedNode.label}
          </span>
          <span className="text-slate-400 tabular-nums text-[11px]">
            · {selectedNode.degree} روابط
          </span>
          {selectedNode.masalaId && (
            <span className="text-slate-500 text-[11px] hidden sm:inline">
              (انقر مرتين للفتح)
            </span>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* BOTTOM-LEFT QUIET STATS & COLOR KEY (Unboxed, Zero Clutter)        */}
      {/* ------------------------------------------------------------------ */}
      <div className="pointer-events-none absolute bottom-3.5 left-4 z-10 flex flex-col items-start gap-1 text-[11px] font-sans text-slate-400">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#FFFFFF]" />
            <span>المركز</span>
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#E836D6]" />
            <span>مسألة</span>
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#38BDF8]" />
            <span>باب</span>
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#22E544]" />
            <span>وسم</span>
          </span>
          {settings.showChapters && (
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-[#A78BFA]" />
              <span>فصل / قائمة</span>
            </span>
          )}
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#FACC15]" />
            <span>نشطة / مفضلة</span>
          </span>
        </div>
        <div className="text-slate-500 tabular-nums flex items-center gap-1.5">
          <span>{graphData.stats.masailCount} مسألة</span>
          <span aria-hidden="true">·</span>
          <span>{graphData.stats.foldersCount} باب</span>
          {graphData.stats.tagsCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{graphData.stats.tagsCount} وسم</span>
            </>
          )}
          {graphData.stats.chaptersCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{graphData.stats.chaptersCount} فصل</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>{graphData.stats.linksCount} رابط</span>
        </div>
      </div>

      {/* Empty Search / Filter State Overlay */}
      {graphData.nodes.length === 0 && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#1E1F22]/85 text-center p-6 font-sans">
          <div className="w-11 h-11 rounded-xl bg-[#2A2D34] border border-[#3C404B] flex items-center justify-center mb-3 text-slate-400">
            {settings.searchQuery ? (
              <Search className="w-5 h-5" />
            ) : (
              <Sparkles className="w-5 h-5" />
            )}
          </div>
          <p className="text-sm font-bold text-slate-200 mb-1">
            {settings.searchQuery
              ? `لا توجد عقد تطابق "${settings.searchQuery}"`
              : 'لا توجد مسائل أو أبواب لعرضها في الخريطة'}
          </p>
          <p className="text-xs text-slate-400 mb-4 max-w-xs">
            {settings.searchQuery
              ? 'جرّب كلمة بحث أخرى أو امسح الفلتر لإظهار كامل الخريطة المعرفية.'
              : 'أضف مسائل وأبواباً في جامع المسائل لتظهر تلقائياً مترابطة هنا.'}
          </p>
          {(settings.searchQuery || settings.localMode || !settings.showOrphans) && (
            <button
              type="button"
              onClick={() => {
                setSettings(DEFAULT_GRAPH_SETTINGS);
                hasAutoFittedRef.current = false;
              }}
              className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>إعادة ضبط الخريطة</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// Quiet reusable sub-controls strictly internal to GraphWorkspace
const ToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5 text-slate-300 hover:text-white transition-colors">
    <span>{label}</span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-8 h-4.5 rounded-full transition-colors relative cursor-pointer shrink-0 ${
        checked ? 'bg-sky-500' : 'bg-[#3A3E48]'
      }`}
    >
      <span
        className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white shadow transition-transform ${
          checked ? 'left-0.5' : 'right-0.5'
        }`}
      />
    </button>
  </label>
);

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (next: number) => void;
}> = ({ label, value, min, max, step, display, onChange }) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-slate-300">{label}</span>
      <span className="font-mono tabular-nums text-slate-400">{display}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="w-full h-1.5 rounded-lg appearance-none bg-[#3A3E48] accent-sky-400 cursor-pointer"
    />
  </div>
);
