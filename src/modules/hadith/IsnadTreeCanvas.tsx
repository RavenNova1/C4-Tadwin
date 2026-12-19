import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  ArrowLeftRight,
  Download,
  GitBranch,
  Layers,
  Loader2,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  Star,
  X,
} from 'lucide-react';
import type {
  HadithTreeEdge,
  HadithTreeNode,
  HadithTreeResponse,
} from '../../shared/apiContract';
import {
  collectLineageReach,
  computeIsnadTreeLayout,
  type PositionedTreeEdge,
  type TreeOrientation,
} from '../../utils/isnadTreeLayout';

export type TreeScopeMode = 'takhreej' | 'search';
export type TreeEdgeColorMode = 'takhreej' | 'connection' | 'tier';

interface IsnadTreeCanvasProps {
  treeData: HadithTreeResponse | null;
  loading: boolean;
  scopeMode: TreeScopeMode;
  onScopeModeChange: (mode: TreeScopeMode) => void;
  maxHadiths: number;
  onMaxHadithsChange: (max: number) => void;
  hasActiveHadith: boolean;
  onSelectNarrator: (rawiId: number) => void;
  onOpenHadith: (hadithId: number) => void;
}

const MATN_GROUP_PALETTE = [
  '#f59e0b',
  '#10b981',
  '#38bdf8',
  '#a78bfa',
  '#f472b6',
  '#fb923c',
  '#2dd4bf',
  '#60a5fa',
  '#e879f9',
  '#facc15',
  '#4ade80',
  '#fb7185',
];

function getTierStrokeHex(tier: number): string {
  if (tier === 1) return '#10b981';
  if (tier === 2 || tier === 3) return '#14b8a6';
  if (tier >= 4 && tier <= 6) return '#38bdf8';
  if (tier >= 7 && tier <= 9) return '#f59e0b';
  if (tier >= 10 && tier <= 13) return '#f43f5e';
  return '#64748b';
}

function getEdgeColorHex(
  edge: HadithTreeEdge,
  colorMode: TreeEdgeColorMode,
  nodeTierById: Map<number, number>
): string {
  if (colorMode === 'connection') {
    if (edge.connection.status === 'connected') {
      return edge.connection.commonPlaces.length > 0 ? '#10b981' : '#38bdf8';
    }
    if (edge.connection.status === 'gap_time') return '#f43f5e';
    return '#64748b';
  }
  if (colorMode === 'tier') {
    return getTierStrokeHex(nodeTierById.get(edge.source) ?? 15);
  }
  const gid = edge.takhreejIds[0] ?? edge.hadithIds[0] ?? 0;
  return MATN_GROUP_PALETTE[Math.abs(gid) % MATN_GROUP_PALETTE.length];
}

export const IsnadTreeCanvas: React.FC<IsnadTreeCanvasProps> = ({
  treeData,
  loading,
  scopeMode,
  onScopeModeChange,
  maxHadiths,
  onMaxHadithsChange,
  hasActiveHadith,
  onSelectNarrator,
  onOpenHadith,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [orientation, setOrientation] = useState<TreeOrientation>('rtl');
  const [colorMode, setColorMode] = useState<TreeEdgeColorMode>('takhreej');
  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const [isPanning, setIsPanning] = useState(false);
  const panOriginRef = useRef({ clientX: 0, clientY: 0, panX: 0, panY: 0 });

  const [hoveredNodeId, setHoveredNodeId] = useState<number | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<PositionedTreeEdge | null>(null);

  const layout = useMemo(() => {
    if (!treeData) return computeIsnadTreeLayout([], [], orientation);
    return computeIsnadTreeLayout(treeData.nodes, treeData.edges, orientation);
  }, [treeData, orientation]);

  const nodeById = useMemo(() => {
    const map = new Map<number, HadithTreeNode>();
    for (const n of treeData?.nodes || []) map.set(n.id, n);
    return map;
  }, [treeData]);

  const nodeTierById = useMemo(() => {
    const map = new Map<number, number>();
    for (const n of treeData?.nodes || []) map.set(n.id, n.tier);
    return map;
  }, [treeData]);

  const focusNodeId = hoveredNodeId ?? selectedNodeId;
  const lineage = useMemo(() => {
    if (focusNodeId === null || !treeData) return null;
    return collectLineageReach(focusNodeId, treeData.edges);
  }, [focusNodeId, treeData]);

  const fitToViewport = () => {
    const vp = viewportRef.current;
    if (!vp || layout.width <= 0 || layout.height <= 0) {
      setZoom(0.9);
      setPan({ x: 16, y: 16 });
      return;
    }
    const vw = vp.clientWidth;
    const vh = vp.clientHeight;
    const scaleX = (vw - 32) / layout.width;
    const scaleY = (vh - 32) / layout.height;
    const nextZoom = Math.min(1.15, Math.max(0.22, Math.min(scaleX, scaleY)));
    const nextPanX = Math.max(12, (vw - layout.width * nextZoom) / 2);
    const nextPanY = Math.max(12, (vh - layout.height * nextZoom) / 2);
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({ x: nextPanX, y: nextPanY });
  };

  useEffect(() => {
    setSelectedNodeId(null);
    setSelectedEdge(null);
    setHoveredNodeId(null);
    const id = window.requestAnimationFrame(fitToViewport);
    return () => window.cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeData, orientation]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.1 : -0.1;
      setZoom((z) => Number(Math.min(2.4, Math.max(0.18, z + delta)).toFixed(2)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('[data-tree-interactive="true"]')) return;
    setIsPanning(true);
    panOriginRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    setPan({
      x: panOriginRef.current.panX + (e.clientX - panOriginRef.current.clientX),
      y: panOriginRef.current.panY + (e.clientY - panOriginRef.current.clientY),
    });
  };

  const handleExportSvg = () => {
    if (!svgRef.current) return;
    const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('direction', 'rtl');
    clone.style.fontFamily = '"Amiri", "Segoe UI", Tahoma, sans-serif';
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', String(layout.width));
    bg.setAttribute('height', String(layout.height));
    bg.setAttribute('fill', '#0d1117');
    clone.insertBefore(bg, clone.firstChild);
    const blob = new Blob([clone.outerHTML], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `isnad-tree-${scopeMode}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const hoveredNode = hoveredNodeId !== null ? nodeById.get(hoveredNodeId) || null : null;

  return (
    <div className="h-full w-full flex flex-col bg-[#0b0e14] overflow-hidden select-none">
      {/* Tree Controls Bar */}
      <div className="shrink-0 px-3.5 py-2 border-b border-slate-800/90 bg-[#131720] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {/* Tree Source Scope */}
          <div className="flex items-center p-0.5 rounded-lg bg-[#0d1015] border border-slate-800 text-[11px]">
            <button
              type="button"
              disabled={!hasActiveHadith}
              onClick={() => onScopeModeChange('takhreej')}
              className={`px-2.5 py-1 rounded-md font-bold cursor-pointer disabled:opacity-40 flex items-center gap-1 ${
                scopeMode === 'takhreej'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>شجرة تخريج الحديث</span>
            </button>
            <button
              type="button"
              onClick={() => onScopeModeChange('search')}
              className={`px-2.5 py-1 rounded-md font-bold cursor-pointer flex items-center gap-1 ${
                scopeMode === 'search'
                  ? 'bg-amber-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>شجرة نتائج البحث</span>
            </button>
          </div>

          {scopeMode === 'search' && (
            <select
              aria-label="عدد الأحاديث في الشجرة"
              value={maxHadiths}
              onChange={(e) => onMaxHadithsChange(Number(e.target.value))}
              className="px-2 py-1 rounded-lg bg-[#0d1015] border border-slate-800 text-[11px] text-slate-200 font-semibold outline-none cursor-pointer"
            >
              <option value={30}>أول 30 حديثاً</option>
              <option value={60}>أول 60 حديثاً</option>
              <option value={120}>أول 120 حديثاً</option>
            </select>
          )}

          {/* Edge Coloring */}
          <select
            aria-label="تلوين روابط الشجرة"
            value={colorMode}
            onChange={(e) => setColorMode(e.target.value as TreeEdgeColorMode)}
            className="px-2.5 py-1 rounded-lg bg-[#0d1015] border border-slate-800 text-[11px] text-slate-200 font-semibold outline-none cursor-pointer"
          >
            <option value="takhreej">تلوين: حسب المتن والتخريج</option>
            <option value="connection">تلوين: حسب الاتصال الزمني والمكاني</option>
            <option value="tier">تلوين: حسب رتبة الراوي</option>
          </select>

          {/* Orientation */}
          <button
            type="button"
            onClick={() => setOrientation((o) => (o === 'rtl' ? 'vertical' : 'rtl'))}
            className="px-2.5 py-1 rounded-lg bg-[#0d1015] border border-slate-800 hover:border-slate-700 text-[11px] text-slate-300 font-semibold flex items-center gap-1 cursor-pointer"
          >
            {orientation === 'rtl' ? (
              <>
                <ArrowLeftRight className="w-3.5 h-3.5 text-amber-400" />
                <span>أفقي (يمين ← يسار)</span>
              </>
            ) : (
              <>
                <ArrowDownUp className="w-3.5 h-3.5 text-emerald-400" />
                <span>عمودي (أعلى ← أسفل)</span>
              </>
            )}
          </button>
        </div>

        {/* Right Controls: Stats + Zoom + Export */}
        <div className="flex flex-wrap items-center gap-1.5">
          {treeData && (
            <span className="text-[11px] text-slate-400 px-2">
              <strong className="text-white font-mono">{treeData.hadithCount}</strong> حديث •{' '}
              <strong className="text-amber-300 font-mono">{treeData.nodeCount}</strong> راوٍ •{' '}
              <strong className="text-emerald-300 font-mono">{treeData.edgeCount}</strong> وصلة{' '}
              <span dir="ltr" className="text-slate-500 font-mono">
                ({treeData.elapsedMs} ms)
              </span>
            </span>
          )}

          <div className="flex items-center rounded-lg bg-[#0d1015] border border-slate-800 px-1 py-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.max(0.18, z - 0.12).toFixed(2)))}
              aria-label="تصغير الشجرة"
              className="p-1 text-slate-400 hover:text-white cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span dir="ltr" className="px-1.5 text-[10px] font-mono text-slate-300">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Number(Math.min(2.4, z + 0.12).toFixed(2)))}
              aria-label="تكبير الشجرة"
              className="p-1 text-slate-400 hover:text-white cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={fitToViewport}
              aria-label="ملاءمة للشاشة"
              title="ملاءمة الشجرة للشاشة"
              className="p-1 text-slate-400 hover:text-amber-300 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            {selectedNodeId !== null && (
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                title="إلغاء تثبيت المسار"
                className="p-1 text-amber-400 hover:text-white cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={!treeData || treeData.nodes.length === 0}
            onClick={handleExportSvg}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>SVG</span>
          </button>
        </div>
      </div>

      {/* Interactive Pan/Zoom SVG Stage */}
      <div
        ref={viewportRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={() => setIsPanning(false)}
        onMouseLeave={() => setIsPanning(false)}
        className={`relative flex-1 min-h-0 overflow-hidden ${
          isPanning ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        style={{
          backgroundImage:
            'radial-gradient(rgba(148,163,184,0.12) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      >
        {loading ? (
          <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
            <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
            <span>جارٍ بناء شجرة الأسانيد والمدارات...</span>
          </div>
        ) : !treeData || treeData.nodes.length === 0 ? (
          <div className="h-full w-full flex items-center justify-center text-xs text-slate-500">
            لا توجد سلاسل إسناد لعرضها في هذا النطاق.
          </div>
        ) : (
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
              width: layout.width,
              height: layout.height,
            }}
          >
            <svg
              ref={svgRef}
              width={layout.width}
              height={layout.height}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              className="overflow-visible"
            >
              {/* Edges Layer */}
              <g>
                {layout.edges.map((edge) => {
                  const key = `${edge.source}->${edge.target}`;
                  const colorHex = getEdgeColorHex(edge, colorMode, nodeTierById);
                  const isEdgeSelected =
                    selectedEdge?.source === edge.source && selectedEdge?.target === edge.target;
                  const dimmed = Boolean(lineage && !lineage.edgeKeys.has(key));
                  const dashed = colorMode === 'connection' && edge.connection.status === 'gap_time';

                  return (
                    <g
                      key={key}
                      data-tree-interactive="true"
                      className="cursor-pointer"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSelectedEdge(edge);
                      }}
                    >
                      {/* Wide invisible hit target for easy edge clicking */}
                      <path d={edge.pathD} fill="none" stroke="transparent" strokeWidth={14} />
                      <path
                        d={edge.pathD}
                        fill="none"
                        stroke={isEdgeSelected ? '#ffffff' : colorHex}
                        strokeWidth={isEdgeSelected ? edge.strokeWidth + 2 : edge.strokeWidth}
                        strokeDasharray={dashed ? '6 4' : undefined}
                        strokeLinecap="round"
                        opacity={dimmed ? 0.12 : isEdgeSelected ? 1 : 0.72}
                      />
                      {edge.weight >= 2 && !dimmed && (
                        <g transform={`translate(${edge.midX}, ${edge.midY})`}>
                          <circle r={9} fill="#0e1116" stroke={colorHex} strokeWidth={1.3} />
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill="#e2e8f0"
                            fontSize="10"
                            fontWeight="700"
                          >
                            {edge.weight}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>

              {/* Narrator Nodes Layer */}
              <g>
                {layout.nodes.map((node) => {
                  const accent = getTierStrokeHex(node.tier);
                  const isSelected = selectedNodeId === node.id;
                  const dimmed = Boolean(lineage && !lineage.nodeIds.has(node.id));
                  const fill = isSelected ? '#1c2432' : '#141923';
                  const stroke = isSelected
                    ? '#fbbf24'
                    : node.isCommonLink
                      ? '#f59e0b'
                      : accent;

                  return (
                    <g
                      key={node.id}
                      data-tree-interactive="true"
                      transform={`translate(${node.x}, ${node.y})`}
                      opacity={dimmed ? 0.2 : 1}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredNodeId(node.id)}
                      onMouseLeave={() => setHoveredNodeId((cur) => (cur === node.id ? null : cur))}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSelectedNodeId((cur) => (cur === node.id ? null : node.id));
                        onSelectNarrator(node.id);
                      }}
                    >
                      {node.isCommonLink && (
                        <rect
                          x={-3}
                          y={-3}
                          width={node.width + 6}
                          height={node.height + 6}
                          rx={13}
                          fill="none"
                          stroke="#f59e0b"
                          strokeOpacity={0.35}
                          strokeWidth={2}
                        />
                      )}
                      <rect
                        width={node.width}
                        height={node.height}
                        rx={10}
                        fill={fill}
                        stroke={stroke}
                        strokeWidth={isSelected || node.isCommonLink ? 2 : 1.25}
                      />
                      {/* Colored Tier Accent Strip on right edge */}
                      <rect
                        x={node.width - 5}
                        y={6}
                        width={3.5}
                        height={node.height - 12}
                        rx={2}
                        fill={accent}
                      />
                      <text
                        x={node.width - 13}
                        y={21}
                        textAnchor="start"
                        direction="rtl"
                        fill="#f8fafc"
                        fontSize="12"
                        fontWeight="700"
                      >
                        {node.shortName.length > 20
                          ? `${node.shortName.slice(0, 19)}…`
                          : node.shortName}
                      </text>
                      <text
                        x={node.width - 13}
                        y={42}
                        textAnchor="start"
                        direction="rtl"
                        fill={accent}
                        fontSize="10"
                        fontWeight="600"
                      >
                        {`${node.tierLabel} • ${node.hadithCount} حديث${node.isCommonLink ? ' ★ مدار' : ''}`}
                      </text>
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>
        )}

        {/* Top-Right Compact Legend */}
        <div
          dir="rtl"
          className="pointer-events-none absolute top-3 right-3 rounded-xl bg-[#131720]/90 border border-slate-800 px-3 py-2 text-[10px] text-slate-300 flex flex-wrap items-center gap-3 backdrop-blur-sm"
        >
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> صحابي / ثقة
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-400" /> صدوق / مقبول
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> اختلط / مدلس
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> ضعيف / متروك
          </span>
          <span className="flex items-center gap-1 text-amber-300 font-bold">
            <Star className="w-3 h-3" /> مدار مشترك
          </span>
        </div>

        {/* Hovered Narrator Quick HUD */}
        {hoveredNode && (
          <div
            dir="rtl"
            className="pointer-events-none absolute top-3 left-3 max-w-xs rounded-xl bg-[#141923]/95 border border-amber-500/40 p-3 text-xs shadow-xl space-y-1"
          >
            <div className="font-extrabold text-white">{hoveredNode.fullName}</div>
            <div className="text-[11px] text-amber-300">
              {hoveredNode.tierLabel}
              {hoveredNode.gradeText ? ` — ${hoveredNode.gradeText}` : ''}
            </div>
            <div className="text-[10px] text-slate-400">
              {hoveredNode.tabaqah || '—'} • ورد في {hoveredNode.hadithCount} حديثاً بهذه الشجرة (اضغط لفتح الترجمة)
            </div>
          </div>
        )}

        {/* Clicked Edge Popover Drawer: Hadiths flowing between Sheikh -> Student */}
        {selectedEdge && treeData && (
          <div
            dir="rtl"
            data-tree-interactive="true"
            className="absolute bottom-3 left-3 right-3 sm:left-auto sm:w-[440px] max-h-[48%] flex flex-col rounded-2xl border border-slate-700 bg-[#141822]/95 shadow-2xl overflow-hidden backdrop-blur-md"
          >
            <div className="shrink-0 px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 bg-[#181d29]">
              <div className="min-w-0 text-xs">
                <div className="font-extrabold text-white truncate">
                  {nodeById.get(selectedEdge.source)?.shortName} ←{' '}
                  {nodeById.get(selectedEdge.target)?.shortName}
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5 flex flex-wrap gap-2">
                  <span>{selectedEdge.hadithIds.length} حديث على هذه الوصلة</span>
                  {selectedEdge.connection.timeOverlap && (
                    <span className="text-emerald-300">
                      تلاقي: {selectedEdge.connection.timeOverlap}
                    </span>
                  )}
                  {selectedEdge.connection.commonPlaces.length > 0 && (
                    <span className="text-sky-300">
                      {selectedEdge.connection.commonPlaces.slice(0, 3).join('، ')}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEdge(null)}
                aria-label="إغلاق تفاصيل الوصلة"
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {selectedEdge.hadithIds.map((hid) => {
                const h = treeData.hadithsById[String(hid)];
                if (!h) return null;
                return (
                  <button
                    key={hid}
                    type="button"
                    onClick={() => onOpenHadith(hid)}
                    className="w-full text-right p-2.5 rounded-xl bg-[#0e1117] border border-slate-800 hover:border-amber-500/50 transition cursor-pointer space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-amber-300">{h.bookShortName}</span>
                      <span className="font-mono text-slate-500">#{h.id}</span>
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">{h.chapterTitle}</p>
                    <p className="text-xs text-slate-200 line-clamp-2">{h.snippet}</p>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
