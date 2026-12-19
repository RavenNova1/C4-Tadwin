import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Editor } from '@tiptap/react';
import {
  Compass,
  ChevronDown,
  ChevronLeft,
  ChevronsDownUp,
  ChevronsUpDown,
  Plus,
  BookOpen,
  Search,
  X,
  Pin,
  PinOff,
  ArrowUpLeft,
  CheckCircle2,
  ChevronDownSquare,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';

export interface ChapterItem {
  id: string;
  level: number; // 1: فصل رئيسي, 2: مبحث, 3: مطلب, 4: فرع, 5: مسألة, 6: تنبيه
  title: string;
  pos: number;
  nodeType: 'heading' | 'pattern' | 'toggle';
}

export interface ChapterTreeNode {
  item: ChapterItem;
  children: ChapterTreeNode[];
}

type OutlineFilter = 'all' | 'major' | 'minor' | 'toggles';

interface ChaptersRoadmapProps {
  editor: Editor | null;
  isOpen: boolean;
  onToggleOpen: () => void;
  isPinned?: boolean;
  onTogglePinned?: () => void;
}

function countDescendants(node: ChapterTreeNode): number {
  let total = node.children.length;
  for (const child of node.children) {
    total += countDescendants(child);
  }
  return total;
}

export const ChaptersRoadmap: React.FC<ChaptersRoadmapProps> = ({
  editor,
  isOpen,
  onToggleOpen,
  isPinned = false,
  onTogglePinned,
}) => {
  const [chapters, setChapters] = useState<ChapterItem[]>([]);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [activePos, setActivePos] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<OutlineFilter>('all');
  const [showAddModal, setShowAddModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newLevel, setNewLevel] = useState<number>(1);
  const [justJumpedTitle, setJustJumpedTitle] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const chaptersRef = useRef<ChapterItem[]>(chapters);
  const lastSignatureRef = useRef<string>('');
  chaptersRef.current = chapters;

  // Scan document for Headings, Toggle Blocks, and Scholarly Chapter Markers
  useEffect(() => {
    if (!editor || !isOpen) return;
    let scanTimer: ReturnType<typeof setTimeout> | null = null;

    const scanChapters = () => {
      const detected: ChapterItem[] = [];
      const seenTitles = new Set<string>();

      editor.state.doc.descendants((node, pos) => {
        // 1. TipTap Headings
        if (node.type.name === 'heading') {
          const level = node.attrs.level || 1;
          const text = node.textContent.trim();
          if (text) {
            detected.push({
              id: `chap-${pos}`,
              level,
              title: text,
              pos,
              nodeType: 'heading',
            });
            seenTitles.add(text);
          }
        }
        // 2. Toggle blocks (/toggle) — clean title without duplicate ▾ glyph
        else if (node.type.name === 'toggle' || node.type.name === 'toggleBlock') {
          const rawTitle = String(node.attrs?.title || '').trim();
          const fallbackLine = node.textContent.trim().split('\n')[0]?.trim() || '';
          const title = (rawTitle || (fallbackLine ? fallbackLine.slice(0, 68) : '')).replace(
            /^[▾▸▼▶]\s*/,
            ''
          );
          if (title) {
            detected.push({
              id: `chap-tog-${pos}`,
              level: 3,
              title,
              pos,
              nodeType: 'toggle',
            });
            seenTitles.add(title);
          }
        }
        // 3. Paragraphs starting with canonical scholarly chapter titles
        else if (node.type.name === 'paragraph') {
          const text = node.textContent.trim();
          if (text && !seenTitles.has(text)) {
            let matchedLevel = 0;
            if (/^(فصل|الفصل|الباب|باب)\b/i.test(text)) {
              matchedLevel = 1;
            } else if (/^(مبحث|المبحث)\b/i.test(text)) {
              matchedLevel = 2;
            } else if (/^(مطلب|المطلب)\b/i.test(text)) {
              matchedLevel = 3;
            } else if (/^(فرع|الفرع)\b/i.test(text)) {
              matchedLevel = 4;
            } else if (/^(تمهيد|مقدمة|خاتمة)\b/i.test(text)) {
              matchedLevel = 1;
            }

            if (matchedLevel > 0) {
              detected.push({
                id: `chap-pat-${pos}`,
                level: matchedLevel,
                title: text.split('\n')[0].slice(0, 70),
                pos,
                nodeType: 'pattern',
              });
              seenTitles.add(text);
            }
          }
        }
      });

      const signature = detected
        .map((d) => `${d.pos}|${d.level}|${d.nodeType}|${d.title}`)
        .join(';;');
      if (signature !== lastSignatureRef.current) {
        lastSignatureRef.current = signature;
        chaptersRef.current = detected;
        setChapters(detected);
      }
    };

    const scheduleScan = ({ transaction }: { transaction?: { docChanged?: boolean } }) => {
      if (transaction && !transaction.docChanged) return;
      if (scanTimer) clearTimeout(scanTimer);
      scanTimer = setTimeout(scanChapters, 140);
    };

    const updateActiveFromSelection = () => {
      const selFrom = editor.state.selection.from;
      let matchedPos: number | null = null;
      for (const ch of chaptersRef.current) {
        if (ch.pos <= selFrom) matchedPos = ch.pos;
      }
      setActivePos((prev) => (matchedPos !== null && prev !== matchedPos ? matchedPos : prev));
    };

    scanChapters();
    updateActiveFromSelection();
    editor.on('transaction', scheduleScan);
    editor.on('selectionUpdate', updateActiveFromSelection);
    return () => {
      if (scanTimer) clearTimeout(scanTimer);
      editor.off('transaction', scheduleScan);
      editor.off('selectionUpdate', updateActiveFromSelection);
    };
  }, [editor, isOpen]);

  // Outline stats for filter bar & footer breakdown
  const stats = useMemo(() => {
    let major = 0; // H1 + H2
    let minor = 0; // H3+ non-toggle
    let toggles = 0;
    for (const c of chapters) {
      if (c.nodeType === 'toggle') toggles++;
      else if (c.level <= 2) major++;
      else minor++;
    }
    return { major, minor, toggles, total: chapters.length };
  }, [chapters]);

  // Reset filter to 'all' if the active filter has 0 items
  useEffect(() => {
    if (
      (activeFilter === 'major' && stats.major === 0) ||
      (activeFilter === 'minor' && stats.minor === 0) ||
      (activeFilter === 'toggles' && stats.toggles === 0)
    ) {
      setActiveFilter('all');
    }
  }, [activeFilter, stats]);

  // Build hierarchical tree respecting search + level/type filter
  const tree = useMemo(() => {
    const rootNodes: ChapterTreeNode[] = [];
    const stack: { node: ChapterTreeNode; level: number }[] = [];

    const query = searchQuery.trim().toLowerCase();
    const filtered = chapters.filter((c) => {
      if (query && !c.title.toLowerCase().includes(query)) return false;
      if (activeFilter === 'major') return c.nodeType !== 'toggle' && c.level <= 2;
      if (activeFilter === 'minor') return c.nodeType !== 'toggle' && c.level >= 3;
      if (activeFilter === 'toggles') return c.nodeType === 'toggle';
      return true;
    });

    filtered.forEach((item) => {
      const newNode: ChapterTreeNode = { item, children: [] };

      while (stack.length > 0 && stack[stack.length - 1].level >= item.level) {
        stack.pop();
      }

      if (stack.length === 0) {
        rootNodes.push(newNode);
      } else {
        stack[stack.length - 1].node.children.push(newNode);
      }

      stack.push({ node: newNode, level: item.level });
    });

    return rootNodes;
  }, [chapters, searchQuery, activeFilter]);

  // Expandable parent IDs for Expand All / Collapse All toggle
  const expandableIds = useMemo(() => {
    const ids: string[] = [];
    const walk = (nodes: ChapterTreeNode[]) => {
      for (const n of nodes) {
        if (n.children.length > 0) {
          ids.push(n.item.id);
          walk(n.children);
        }
      }
    };
    walk(tree);
    return ids;
  }, [tree]);

  const allCollapsed =
    expandableIds.length > 0 && expandableIds.every((id) => Boolean(collapsedIds[id]));

  const handleToggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const id of expandableIds) next[id] = true;
      setCollapsedIds(next);
    }
  };

  // Scroll document smoothly to top or bottom
  const handleScrollEdge = (edge: 'top' | 'bottom') => {
    if (!editor) return;
    const scrollContainer = editor.view.dom.closest('.overflow-y-auto') as HTMLElement | null;
    if (scrollContainer) {
      scrollContainer.scrollTo({
        top: edge === 'top' ? 0 : scrollContainer.scrollHeight,
        behavior: 'smooth',
      });
    }
  };

  // Teleport to chapter cleanly with non-destructive caret placement
  const handleJumpToChapter = (item: ChapterItem) => {
    if (!editor) return;
    setActivePos(item.pos);
    setJustJumpedTitle(item.title);

    try {
      const doc = editor.state.doc;
      const node = doc.nodeAt(item.pos);
      const textPos = Math.min(item.pos + 1, doc.content.size);
      const endOfNodePos =
        node && node.nodeSize > 1
          ? Math.min(item.pos + node.nodeSize - 1, doc.content.size)
          : textPos;

      editor.chain().focus().setTextSelection(endOfNodePos).run();

      let targetEl: HTMLElement | null = null;
      const nodeDom = editor.view.nodeDOM(item.pos);
      if (
        nodeDom instanceof HTMLElement &&
        nodeDom !== editor.view.dom &&
        !nodeDom.classList.contains('ProseMirror')
      ) {
        targetEl = nodeDom;
      }

      if (!targetEl) {
        const domInfo = editor.view.domAtPos(textPos);
        let curr: Node | null = domInfo.node;
        if (curr && curr.nodeType === Node.TEXT_NODE) {
          curr = curr.parentElement;
        }
        let el = curr as HTMLElement | null;
        while (el && el !== editor.view.dom) {
          if (/^(H[1-6]|P|BLOCKQUOTE)$/i.test(el.tagName) || el.parentElement === editor.view.dom) {
            targetEl = el;
            break;
          }
          el = el.parentElement;
        }
      }

      if (targetEl === editor.view.dom || (targetEl && targetEl.classList.contains('ProseMirror'))) {
        targetEl = null;
      }

      const scrollContainer = editor.view.dom.closest('.overflow-y-auto') as HTMLElement | null;

      if (targetEl && scrollContainer) {
        const containerRect = scrollContainer.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();
        const currentScrollTop = scrollContainer.scrollTop;
        const targetOffsetTop = targetRect.top - containerRect.top + currentScrollTop;
        const desiredScrollTop =
          targetOffsetTop - containerRect.height / 2 + targetRect.height / 2;

        scrollContainer.scrollTo({
          top: Math.max(0, desiredScrollTop),
          behavior: 'smooth',
        });
      } else if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        const coords = editor.view.coordsAtPos(textPos);
        if (scrollContainer) {
          const containerRect = scrollContainer.getBoundingClientRect();
          const offset =
            coords.top - containerRect.top + scrollContainer.scrollTop - containerRect.height / 2;
          scrollContainer.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' });
        }
      }

      if (targetEl) {
        editor.view.dom.querySelectorAll('.chapter-jump-highlight').forEach((n) => {
          n.classList.remove('chapter-jump-highlight');
        });

        targetEl.classList.remove('chapter-jump-highlight');
        void targetEl.offsetWidth;
        targetEl.classList.add('chapter-jump-highlight');

        setTimeout(() => {
          if (targetEl) targetEl.classList.remove('chapter-jump-highlight');
        }, 2200);
      }

      if (!isPinned && onToggleOpen) {
        onToggleOpen();
      }
    } catch (err) {
      console.error('Jump to section error:', err);
    }
  };

  const toggleCollapse = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Quick insertion of a Chapter / Sub-chapter
  const handleInsertChapter = (level: number, customTitle?: string) => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return;

    let defaultTitle = customTitle?.trim();
    if (!defaultTitle) {
      const existingCountOfLevel = chapters.filter(
        (c) => c.nodeType !== 'toggle' && c.level === level
      ).length + 1;
      const arabicNumerals = [
        'الأول',
        'الثاني',
        'الثالث',
        'الرابع',
        'الخامس',
        'السادس',
        'السابع',
        'الثامن',
        'التاسع',
        'العاشر',
      ];
      const numWord = arabicNumerals[existingCountOfLevel - 1] || `${existingCountOfLevel}`;

      if (level === 1) defaultTitle = `الفصل ${numWord}: `;
      else if (level === 2) defaultTitle = `المبحث ${numWord}: `;
      else if (level === 3) defaultTitle = `المطلب ${numWord}: `;
      else defaultTitle = `الفرع ${numWord}: `;
    }

    editor
      .chain()
      .focus()
      .insertContent([
        {
          type: 'heading',
          attrs: { level: Math.min(6, level) },
          content: [{ type: 'text', text: defaultTitle }],
        },
        {
          type: 'paragraph',
        },
      ])
      .run();

    setShowAddModal(false);
    setNewTitle('');
  };

  // Cohesive scholarly color & hierarchy tokens per item kind/level
  const getItemVisual = (item: ChapterItem) => {
    if (item.nodeType === 'toggle') {
      return {
        label: 'مطوية',
        rowIdle: 'text-stone-700 hover:bg-teal-50/60 hover:text-teal-950',
        rowActive: 'bg-teal-50/90 text-teal-950 font-semibold ring-1 ring-inset ring-teal-200/90',
        dotClass: 'bg-teal-500/80',
        labelClass: 'text-teal-700/80',
        railClass: 'border-teal-200/75',
        jumpClass: 'text-teal-700',
        chevronClass: 'text-teal-600 hover:bg-teal-100/70',
      };
    }

    switch (item.level) {
      case 1:
        return {
          label: 'فصل',
          rowIdle:
            'bg-emerald-50/50 border border-emerald-200/55 text-emerald-950 hover:bg-emerald-50 hover:border-emerald-300/70 font-bold',
          rowActive:
            'bg-emerald-100/80 border border-emerald-300/90 text-emerald-950 font-bold shadow-2xs',
          dotClass: 'bg-emerald-600',
          labelClass: 'text-emerald-800 font-semibold',
          railClass: 'border-emerald-200/80',
          jumpClass: 'text-emerald-700',
          chevronClass: 'text-emerald-700 hover:bg-emerald-200/60',
        };
      case 2:
        return {
          label: 'مبحث',
          rowIdle:
            'bg-amber-50/45 border border-amber-200/50 text-amber-950 hover:bg-amber-50/90 hover:border-amber-300/75 font-semibold',
          rowActive:
            'bg-amber-100/80 border border-amber-300/90 text-amber-950 font-bold shadow-2xs',
          dotClass: 'bg-amber-500',
          labelClass: 'text-amber-800/90 font-semibold',
          railClass: 'border-amber-200/80',
          jumpClass: 'text-amber-700',
          chevronClass: 'text-amber-700 hover:bg-amber-200/60',
        };
      case 3:
        return {
          label: 'مطلب',
          rowIdle: 'text-stone-700 hover:bg-indigo-50/60 hover:text-indigo-950',
          rowActive:
            'bg-indigo-50/90 text-indigo-950 font-semibold ring-1 ring-inset ring-indigo-200/90',
          dotClass: 'bg-indigo-500/80',
          labelClass: 'text-indigo-700/75',
          railClass: 'border-indigo-200/75',
          jumpClass: 'text-indigo-600',
          chevronClass: 'text-indigo-600 hover:bg-indigo-100/70',
        };
      default:
        return {
          label: item.level === 4 ? 'فرع' : item.level === 5 ? 'مسألة' : 'تنبيه',
          rowIdle: 'text-stone-600 hover:bg-stone-100 hover:text-stone-950',
          rowActive:
            'bg-stone-100 text-stone-950 font-semibold ring-1 ring-inset ring-stone-300/80',
          dotClass: 'bg-stone-400',
          labelClass: 'text-stone-400',
          railClass: 'border-stone-200/90',
          jumpClass: 'text-stone-700',
          chevronClass: 'text-stone-500 hover:bg-stone-200/70',
        };
    }
  };

  // Render tree node with isolated per-row hover (`group/row`) so children never light up with parents
  const renderTreeNode = (node: ChapterTreeNode, depth: number = 0, siblingIndex: number = 0) => {
    const { item, children } = node;
    const isCollapsed = !!collapsedIds[item.id];
    const hasChildren = children.length > 0;
    const descendantCount = hasChildren ? countDescendants(node) : 0;
    const isActive = activePos === item.pos;
    const visual = getItemVisual(item);
    const isSectionHeader = item.nodeType !== 'toggle' && item.level <= 2;

    return (
      <div key={item.id} className={`select-none ${isSectionHeader && depth === 0 && siblingIndex > 0 ? 'mt-2' : ''}`}>
        <div
          onClick={() => handleJumpToChapter(item)}
          className={`group/row flex items-center justify-between gap-2 px-2 rounded-lg cursor-pointer transition-colors duration-150 ${
            isSectionHeader ? 'py-1.5 text-[12.5px]' : 'py-1.5 text-xs'
          } ${isActive ? visual.rowActive : visual.rowIdle}`}
          title={item.title}
        >
          <div className="flex items-center gap-1.5 truncate flex-1 min-w-0">
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => toggleCollapse(item.id, e)}
                className={`p-0.5 rounded transition-colors shrink-0 cursor-pointer ${visual.chevronClass}`}
                title={isCollapsed ? 'فتح العناصر الفرعية' : 'طي العناصر الفرعية'}
                aria-expanded={!isCollapsed}
              >
                {isCollapsed ? <ChevronLeft size={13.5} /> : <ChevronDown size={13.5} />}
              </button>
            ) : item.nodeType === 'toggle' ? (
              <span className="w-4 shrink-0 flex items-center justify-center text-teal-600/80">
                <ChevronDownSquare size={12.5} />
              </span>
            ) : (
              <span className="w-4 shrink-0 flex items-center justify-center">
                <span
                  className={`rounded-full ${visual.dotClass} ${
                    isSectionHeader ? 'w-2 h-2' : 'w-1.5 h-1.5'
                  }`}
                />
              </span>
            )}

            <span className={`truncate text-right ${isSectionHeader ? '' : 'font-medium'}`}>
              {item.title}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {hasChildren && (
              <span
                className="text-[10px] font-mono tabular-nums text-stone-400"
                title={`${descendantCount} عنصر فرعي`}
              >
                {descendantCount}
              </span>
            )}

            <span
              className={`opacity-0 group-hover/row:opacity-100 transition-opacity ${visual.jumpClass}`}
              aria-hidden="true"
            >
              <ArrowUpLeft size={12} />
            </span>

            <span className={`text-[10px] ${visual.labelClass}`}>{visual.label}</span>
          </div>
        </div>

        {/* Nested Children with color-matched tree guide rail */}
        {hasChildren && !isCollapsed && (
          <div className={`border-r ${visual.railClass} mr-3 pr-2 mt-1 space-y-0.5`}>
            {children.map((child, idx) => renderTreeNode(child, depth + 1, idx))}
          </div>
        )}
      </div>
    );
  };

  if (!isOpen) return null;

  // Determine which filter chips are useful for this document
  const availableFilters: { id: OutlineFilter; label: string; count: number; activeStyle: string }[] =
    [
      {
        id: 'all',
        label: 'الكل',
        count: stats.total,
        activeStyle: 'bg-stone-900 text-white shadow-2xs',
      },
      ...(stats.major > 0
        ? [
            {
              id: 'major' as OutlineFilter,
              label: 'فصول ومباحث',
              count: stats.major,
              activeStyle: 'bg-emerald-800 text-white shadow-2xs',
            },
          ]
        : []),
      ...(stats.minor > 0
        ? [
            {
              id: 'minor' as OutlineFilter,
              label: 'مطالب',
              count: stats.minor,
              activeStyle: 'bg-indigo-700 text-white shadow-2xs',
            },
          ]
        : []),
      ...(stats.toggles > 0
        ? [
            {
              id: 'toggles' as OutlineFilter,
              label: 'مطويات',
              count: stats.toggles,
              activeStyle: 'bg-teal-700 text-white shadow-2xs',
            },
          ]
        : []),
    ];

  const showFilterTabs = availableFilters.length > 2;

  // Clean unboxed footer breakdown parts
  const breakdownParts: string[] = [];
  if (stats.major > 0) breakdownParts.push(`${stats.major} رئيسي`);
  if (stats.minor > 0) breakdownParts.push(`${stats.minor} مطالب`);
  if (stats.toggles > 0) breakdownParts.push(`${stats.toggles} مطويات`);

  return (
    <aside
      id="chapters-roadmap-panel"
      className={
        isPinned
          ? 'relative h-full w-80 md:w-[340px] border-r border-stone-200/90 bg-white flex flex-col overflow-hidden text-right z-10 shrink-0 panel-enter'
          : 'absolute top-3 left-3 z-40 w-80 md:w-[348px] max-h-[calc(100%-24px)] bg-white rounded-2xl shadow-2xl shadow-stone-900/12 border border-stone-200/90 flex flex-col overflow-hidden text-right modal-enter'
      }
      dir="rtl"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3.5 py-2.5 bg-[#FAF9F6] border-b border-stone-200/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 bg-emerald-50 border border-emerald-200/85 rounded-lg text-emerald-700 flex items-center justify-center shrink-0">
            <Compass size={15} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="font-bold text-stone-900 text-sm font-serif leading-tight truncate">
                خريطة الفصول والمباحث
              </h3>
              {chapters.length > 0 && (
                <span className="text-[11px] font-mono font-semibold text-emerald-800 tabular-nums">
                  ({chapters.length})
                </span>
              )}
            </div>
            <p className="text-[11px] text-stone-500 truncate">انتقال فوري وتقسيم منظم للمسألة</p>
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {onTogglePinned && (
            <button
              type="button"
              onClick={onTogglePinned}
              title={isPinned ? 'إلغاء تثبيت اللوحة' : 'تثبيت اللوحة بجانب المحرر'}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isPinned
                  ? 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200/90'
                  : 'text-stone-400 hover:text-stone-800 hover:bg-stone-200/60'
              }`}
            >
              {isPinned ? <Pin size={14} /> : <PinOff size={14} />}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleOpen}
            className="p-1.5 text-stone-400 hover:text-stone-800 hover:bg-stone-200/60 rounded-lg transition-colors cursor-pointer"
            title="إغلاق خريطة الفصول"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Color-Coded Quick Insert Strip (matches exact outline hierarchy below) */}
      <div className="px-3 py-2.5 bg-[#FAF9F6]/65 border-b border-stone-200/75 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-stone-500">تقسيم سريع:</span>
          <button
            type="button"
            onClick={() => setShowAddModal(!showAddModal)}
            className="text-[11px] text-emerald-800 hover:text-emerald-950 font-semibold cursor-pointer transition-colors"
          >
            {showAddModal ? 'إلغاء' : '+ عنوان مخصص'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => handleInsertChapter(1)}
            className="flex items-center justify-center gap-1 h-7 px-2 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-900 border border-emerald-200/85 rounded-lg text-xs font-semibold transition-colors active:scale-[0.98] cursor-pointer"
            title="إضافة عنوان فصل رئيسي جديد (H1)"
          >
            <Plus size={12.5} className="text-emerald-700" />
            <span>فصل</span>
          </button>

          <button
            type="button"
            onClick={() => handleInsertChapter(2)}
            className="flex items-center justify-center gap-1 h-7 px-2 bg-amber-50/75 hover:bg-amber-100/80 text-amber-900 border border-amber-200/85 rounded-lg text-xs font-semibold transition-colors active:scale-[0.98] cursor-pointer"
            title="إضافة مبحث فرعي جديد (H2)"
          >
            <Plus size={12.5} className="text-amber-700" />
            <span>مبحث</span>
          </button>

          <button
            type="button"
            onClick={() => handleInsertChapter(3)}
            className="flex items-center justify-center gap-1 h-7 px-2 bg-indigo-50/70 hover:bg-indigo-100/80 text-indigo-900 border border-indigo-200/85 rounded-lg text-xs font-semibold transition-colors active:scale-[0.98] cursor-pointer"
            title="إضافة مطلب جديد (H3)"
          >
            <Plus size={12.5} className="text-indigo-700" />
            <span>مطلب</span>
          </button>
        </div>

        {/* Inline Custom Chapter Insertion Form */}
        {showAddModal && (
          <div className="mt-2 p-2.5 bg-white border border-emerald-200/80 rounded-xl shadow-xs space-y-2 modal-enter">
            <div className="text-[11px] font-semibold text-stone-600">أدخل عنوان الفصل أو المبحث:</div>
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="مثال: أدلة الجمهور من الكتاب والسنة..."
              className="w-full h-8 text-xs bg-stone-50 border border-stone-200/90 rounded-lg px-2.5 text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-emerald-500"
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleInsertChapter(newLevel, newTitle);
              }}
              autoFocus
            />
            <div className="flex items-center gap-2">
              <select
                value={newLevel}
                onChange={(e) => setNewLevel(Number(e.target.value))}
                className="h-7 text-xs bg-stone-50 border border-stone-200/90 rounded-lg px-2 text-stone-800"
              >
                <option value={1}>فصل رئيسي (H1)</option>
                <option value={2}>مبحث فرعي (H2)</option>
                <option value={3}>مطلب (H3)</option>
                <option value={4}>فرع (H4)</option>
              </select>

              <button
                type="button"
                onClick={() => handleInsertChapter(newLevel, newTitle)}
                className="flex-1 h-7 px-3 bg-emerald-800 hover:bg-emerald-900 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
              >
                إدراج في المسألة
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Search + Expand/Collapse All + Interactive Segmented Filter Bar */}
      {chapters.length > 2 && (
        <div className="px-3 py-2 border-b border-stone-200/75 space-y-2 bg-white">
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="بحث سريع في فصول المسألة..."
                className="w-full h-7 bg-stone-50 border border-stone-200/90 rounded-lg pr-7 pl-6 text-xs text-stone-800 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-emerald-500/60 transition-colors"
              />
              <Search
                size={12.5}
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 right-2 text-stone-400"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 -translate-y-1/2 left-1.5 text-stone-400 hover:text-stone-700 p-0.5 cursor-pointer"
                  title="مسح البحث"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {expandableIds.length > 0 && (
              <button
                type="button"
                onClick={handleToggleCollapseAll}
                title={allCollapsed ? 'توسيع جميع الأقسام' : 'طي جميع الأقسام'}
                aria-label={allCollapsed ? 'توسيع جميع الأقسام' : 'طي جميع الأقسام'}
                className="h-7 w-7 flex items-center justify-center rounded-lg border border-stone-200/90 bg-stone-50 hover:bg-stone-100 text-stone-600 hover:text-stone-900 transition-colors shrink-0 cursor-pointer"
              >
                {allCollapsed ? <ChevronsUpDown size={13.5} /> : <ChevronsDownUp size={13.5} />}
              </button>
            )}
          </div>

          {showFilterTabs && (
            <div
              className="flex items-center gap-1 p-0.5 bg-stone-100/90 rounded-lg overflow-x-auto"
              role="tablist"
              aria-label="تصفية الفصول حسب النوع"
            >
              {availableFilters.map((f) => {
                const isSelected = activeFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActiveFilter(f.id)}
                    className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isSelected
                        ? f.activeStyle
                        : 'text-stone-600 hover:text-stone-900 hover:bg-white/70'
                    }`}
                  >
                    <span>{f.label}</span>
                    <span
                      className={`text-[10px] font-mono tabular-nums ${
                        isSelected ? 'opacity-80' : 'text-stone-400'
                      }`}
                    >
                      {f.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Chapters Tree Body */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-1 custom-scrollbar min-h-[220px]">
        {chapters.length === 0 ? (
          <div className="py-6 px-3 text-center space-y-3">
            <div className="w-11 h-11 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center mx-auto">
              <BookOpen size={20} />
            </div>
            <div>
              <h4 className="font-bold text-stone-900 text-sm mb-1">
                لم يتم تقسيم المسألة إلى فصول بعد
              </h4>
              <p className="text-xs text-stone-500 leading-relaxed max-w-xs mx-auto">
                قسّم مسألتك بنقرة واحدة لتظهر هنا خريطة تفاعلية تمكّنك من الانتقال بين الأبواب
                والمباحث فورياً.
              </p>
            </div>

            <div className="pt-1.5 space-y-1.5">
              <button
                type="button"
                onClick={() => handleInsertChapter(1, 'الفصل الأول: تمهيد وتحرير محل النزاع')}
                className="w-full h-8 px-3 bg-emerald-800 hover:bg-emerald-900 text-white rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98]"
              >
                <Plus size={14} />
                <span>إدراج الفصل الأول الآن</span>
              </button>

              <button
                type="button"
                onClick={() => handleInsertChapter(2, 'المبحث الأول: الأدلة وأقوال الأئمة')}
                className="w-full h-8 px-3 bg-amber-50/80 hover:bg-amber-100/80 text-amber-900 border border-amber-200/85 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98]"
              >
                <Plus size={14} className="text-amber-700" />
                <span>إدراج مبحث فرعي</span>
              </button>
            </div>
          </div>
        ) : tree.length === 0 ? (
          <div className="p-5 text-center space-y-2">
            <div className="text-xs text-stone-500">
              لا توجد عناصر تطابق التصفية الحالية
              {searchQuery ? `: "${searchQuery}"` : ''}
            </div>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setActiveFilter('all');
              }}
              className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
            >
              إظهار كافة الفصول ({chapters.length})
            </button>
          </div>
        ) : (
          tree.map((node, idx) => renderTreeNode(node, 0, idx))
        )}
      </div>

      {/* Jump Status Notification */}
      {justJumpedTitle && (
        <div className="px-3 py-1.5 bg-emerald-50/90 text-emerald-950 text-[11px] font-medium border-t border-emerald-200/75 flex items-center justify-between gap-2">
          <span className="truncate">تم الانتقال إلى: {justJumpedTitle}</span>
          <CheckCircle2 size={13} className="text-emerald-700 shrink-0" />
        </div>
      )}

      {/* Panel Footer: Structure Breakdown + Quick Top/Bottom Jump */}
      <div className="px-3 py-2 bg-[#FAF9F6] border-t border-stone-200/80 flex items-center justify-between gap-2 text-[11px] text-stone-500">
        <span className="truncate tabular-nums">
          {breakdownParts.length > 0 ? breakdownParts.join(' · ') : 'انقر على أي عنوان للانتقال'}
        </span>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => handleScrollEdge('top')}
            title="الانتقال إلى أعلى المسألة"
            className="h-6 px-1.5 inline-flex items-center gap-0.5 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-200/70 transition-colors cursor-pointer"
          >
            <ArrowUp size={11.5} />
            <span>الأعلى</span>
          </button>
          <button
            type="button"
            onClick={() => handleScrollEdge('bottom')}
            title="الانتقال إلى أسفل المسألة"
            className="h-6 px-1.5 inline-flex items-center gap-0.5 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-200/70 transition-colors cursor-pointer"
          >
            <ArrowDown size={11.5} />
            <span>الأسفل</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
