import React, { useState, useMemo, useCallback, useEffect, useRef, lazy, Suspense } from 'react';
import {
  Folder as FolderIcon,
  FolderPlus,
  FolderOpen,
  Files,
  Star,
  Archive,
  Trash2,
  Tag as TagIcon,
  Search,
  Plus,
  Settings,
  ChevronLeft,
  ChevronDown,
  Edit2,
  Check,
  X,
  FilterX,
  AlertTriangle,
  Palette,
  CornerDownLeft,
  GripVertical,
  ArrowUp,
  ArrowDown,
  PanelLeftOpen,
  MoreHorizontal,
  ClipboardPaste,
  Zap,
  History,
  Layers,
  ChevronsDown,
  ChevronsUp,
  Network,
  Lock,
  Unlock,
  SunMoon,
} from 'lucide-react';
const AzkarModal = lazy(() =>
  import('./AzkarModal').then((m) => ({ default: m.AzkarModal }))
);
import { Masala, Folder, SidebarView, AppSettings, WorkbenchConfig } from '../../types';
import type { DhikrItem } from '../../utils/azkarHelpers';
import {
  loadExpandedFolders,
  saveExpandedFolders,
  toggleFolderExpandedState,
  setFolderExpandedState,
  collectDescendantFolderIds,
  buildFolderMaps,
  isDraftFolder,
  getRecentlyEditedMasail,
  formatRelativeEditTime,
  formatExactArabicDateTime,
  getEffectiveEditTimestamp,
  getMasalaAllFolderIds,
} from '../../utils/sidebarStateHelpers';
import { WORKBENCH_COLORS } from '../../utils/workbenchHelpers';

interface SidebarProps {
  masail: Masala[];
  folders: Folder[];
  currentMasalaId?: string | null;
  activeView: SidebarView;
  selectedFolderId: string | null;
  selectedTag: string | null;
  searchQuery: string;
  settings: AppSettings;
  isOpen: boolean;
  isMasailPanelOpen?: boolean;
  workbenchConfig?: WorkbenchConfig;
  isWorkbenchOpen?: boolean;
  onOpenWorkbench?: () => void;
  onToggleMasailPanel?: () => void;
  onSelectMasala?: (id: string) => void;
  onPrefetchMasala?: (id: string, immediate?: boolean) => void;
  onCreateMasala: (folderId?: string) => void;
  onCreateDraftMasala?: (opts?: { autoPaste?: boolean; pastedText?: string; asQuote?: boolean }) => void;
  onSelectView: (view: SidebarView, folderId?: string | null, tag?: string | null) => void;
  onSearchChange: (q: string) => void;
  onCreateFolder: (name: string, parentId?: string | null, color?: string) => void;
  onRenameFolder: (id: string, newName: string) => void;
  onUpdateFolder?: (id: string, patch: Partial<Folder>) => void;
  onReorderFolders?: (newFolders: Folder[]) => void;
  onMoveMasalaToFolder?: (masalaId: string, folderId: string | null) => void;
  onDeleteFolder: (id: string) => void;
  onOpenSettings: () => void;
  onSaveAzkarItems?: (items: DhikrItem[] | undefined) => void;
  onToggleSidebar: () => void;
  isGraphOpen?: boolean;
  onToggleGraph?: () => void;
  liveSidebarWidth?: number | null;
  isResizingSidebar?: boolean;
  onStartSidebarResize?: (e: React.PointerEvent) => void;
  onResetSidebarResize?: () => void;
}

// Color palettes for folders
export const FOLDER_COLORS: Record<string, { label: string; dot: string; text: string; bg: string; border: string }> = {
  amber: { label: 'ذهبي عنبري', dot: 'bg-amber-500', text: 'text-amber-700', bg: 'bg-amber-50', border: 'border-amber-200' },
  emerald: { label: 'أخضر زمردي', dot: 'bg-emerald-500', text: 'text-emerald-700', bg: 'bg-emerald-50', border: 'border-emerald-200' },
  blue: { label: 'أزرق سماوي', dot: 'bg-sky-500', text: 'text-sky-700', bg: 'bg-sky-50', border: 'border-sky-200' },
  indigo: { label: 'بنفسجي ملكي', dot: 'bg-indigo-500', text: 'text-indigo-700', bg: 'bg-indigo-50', border: 'border-indigo-200' },
  rose: { label: 'أحمر ياقوتي', dot: 'bg-rose-500', text: 'text-rose-700', bg: 'bg-rose-50', border: 'border-rose-200' },
  slate: { label: 'رمادي وقور', dot: 'bg-slate-500', text: 'text-slate-700', bg: 'bg-slate-50', border: 'border-slate-200' },
};

interface FolderTreeNode {
  folder: Folder;
  children: FolderTreeNode[];
  depth: number;
}

interface FolderCreateCardProps {
  title: string;
  placeholder: string;
  isSubfolder?: boolean;
  value: string;
  color: string;
  onChange: (value: string) => void;
  onColorChange: (color: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}

const FolderCreateCard: React.FC<FolderCreateCardProps> = ({
  title,
  placeholder,
  isSubfolder = false,
  value,
  color,
  onChange,
  onColorChange,
  onSubmit,
  onCancel,
}) => {
  const canSubmit = value.trim().length > 0;
  return (
    <form
      onSubmit={onSubmit}
      onClick={(e) => e.stopPropagation()}
      aria-label={isSubfolder ? 'نموذج إنشاء مجلد فرعي' : 'نموذج إنشاء مجلد رئيسي'}
      className="my-1.5 w-full min-w-0 p-2.5 bg-amber-50/95 border border-amber-300 rounded-xl shadow-xs space-y-2 overflow-hidden"
    >
      {/* Header: Title + Always-Visible Close (X) Button */}
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <span className="flex items-center gap-1 min-w-0 flex-1 text-xs font-extrabold text-amber-950">
          {isSubfolder && <CornerDownLeft size={12} className="text-amber-700 shrink-0" />}
          <span className="truncate">{title}</span>
        </span>
        <button
          type="button"
          onClick={onCancel}
          title="إغلاق وإلغاء إنشاء المجلد (Esc)"
          aria-label="إغلاق إنشاء المجلد"
          className="p-1 -m-0.5 text-amber-800/80 hover:text-rose-700 hover:bg-rose-100/80 rounded-md transition-colors cursor-pointer shrink-0"
        >
          <X size={14} />
        </button>
      </div>

      {/* Full-width input (min-w-0 guarantees zero horizontal overflow at any sidebar width) */}
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus
        className="w-full min-w-0 px-2.5 py-1.5 text-sm font-bold bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600 text-gray-900 placeholder:text-gray-400"
      />

      {/* Responsive Footer: Color Swatches + Cancel / Add Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="لون المجلد">
          {Object.entries(FOLDER_COLORS).map(([cKey, cVal]) => (
            <button
              key={cKey}
              type="button"
              onClick={() => onColorChange(cKey)}
              title={cVal.label}
              aria-label={`لون ${cVal.label}`}
              aria-pressed={color === cKey}
              className={`w-3.5 h-3.5 rounded-full ${cVal.dot} transition-transform cursor-pointer shrink-0 ${
                color === cKey ? 'scale-125 ring-2 ring-amber-900/70 ring-offset-1' : 'opacity-70 hover:opacity-100'
              }`}
            />
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0 mr-auto">
          <button
            type="button"
            onClick={onCancel}
            aria-label="إلغاء إنشاء المجلد"
            className="px-2 py-1 text-xs font-bold bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 rounded-lg transition-colors cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            aria-label={isSubfolder ? 'حفظ المجلد الفرعي' : 'حفظ المجلد'}
            className="flex items-center gap-1 px-2.5 py-1 text-xs font-extrabold bg-amber-700 hover:bg-amber-800 disabled:opacity-45 disabled:cursor-not-allowed text-white rounded-lg transition-colors cursor-pointer"
          >
            <Check size={13} />
            <span>إضافة</span>
          </button>
        </div>
      </div>
    </form>
  );
};

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  masail,
  folders,
  currentMasalaId,
  activeView,
  selectedFolderId,
  selectedTag,
  searchQuery,
  settings,
  isOpen,
  isMasailPanelOpen = false,
  workbenchConfig,
  isWorkbenchOpen = false,
  onOpenWorkbench,
  onToggleMasailPanel,
  onSelectMasala,
  onPrefetchMasala,
  onCreateMasala,
  onCreateDraftMasala,
  onSelectView,
  onSearchChange,
  onCreateFolder,
  onRenameFolder,
  onUpdateFolder,
  onReorderFolders,
  onMoveMasalaToFolder,
  onDeleteFolder,
  onOpenSettings,
  onSaveAzkarItems,
  onToggleSidebar,
  isGraphOpen = false,
  onToggleGraph,
  liveSidebarWidth = null,
  isResizingSidebar = false,
  onStartSidebarResize,
  onResetSidebarResize,
}) => {
  // Folder creation state
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [parentFolderForNew, setParentFolderForNew] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderColor, setNewFolderColor] = useState<string>('amber');

  // Folder editing / action states
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState('');
  const [colorPickerFolderId, setColorPickerFolderId] = useState<string | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [openMenuFolderId, setOpenMenuFolderId] = useState<string | null>(null);
  const [isAzkarOpen, setIsAzkarOpen] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>(() =>
    loadExpandedFolders()
  );
  const [isRecentQuickOpen, setIsRecentQuickOpen] = useState<boolean>(() => {
    try {
      const stored = typeof window !== 'undefined' ? window.localStorage.getItem('aljami_recent_quick_open_v1') : null;
      return stored === null ? true : stored === 'true';
    } catch {
      return true;
    }
  });
  const [isRecentExpandedList, setIsRecentExpandedList] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('aljami_recent_expanded_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [isWorkbenchQuickOpen, setIsWorkbenchQuickOpen] = useState<boolean>(() => {
    try {
      const stored = typeof window !== 'undefined' ? window.localStorage.getItem('aljami_workbench_quick_open_v1') : null;
      return stored === null ? true : stored === 'true';
    } catch {
      return true;
    }
  });

  const toggleRecentQuickOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsRecentQuickOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('aljami_recent_quick_open_v1', next ? 'true' : 'false');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const toggleRecentExpandedList = () => {
    setIsRecentExpandedList((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('aljami_recent_expanded_v1', next ? 'true' : 'false');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const toggleWorkbenchQuickOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIsWorkbenchQuickOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('aljami_workbench_quick_open_v1', next ? 'true' : 'false');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const allRecentlyEdited = useMemo(() => getRecentlyEditedMasail(masail), [masail]);
  const recentPreviewLimit = isRecentExpandedList ? 12 : 4;
  const recentlyEditedPreview = useMemo(
    () => allRecentlyEdited.slice(0, recentPreviewLimit),
    [allRecentlyEdited, recentPreviewLimit]
  );

  const workbenchPreviewItems = useMemo(() => {
    if (!workbenchConfig?.entries?.length) return [];
    const masalaMap = new Map<string, Masala>();
    for (const m of masail) {
      if (!m.isDeleted && !m.isArchived) masalaMap.set(m.id, m);
    }
    return [...workbenchConfig.entries]
      .sort((a, b) => {
        if (Boolean(a.pinnedTop) !== Boolean(b.pinnedTop)) return a.pinnedTop ? -1 : 1;
        return a.order - b.order;
      })
      .map((entry) => {
        const masala = masalaMap.get(entry.masalaId);
        if (!masala) return null;
        return {
          entry,
          masala,
          colorSpec: WORKBENCH_COLORS[entry.color] || WORKBENCH_COLORS.amber,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [workbenchConfig, masail]);

  // Folder lock toggle (prevents accidental folder reordering/nesting while keeping visual styling unchanged)
  const [foldersLocked, setFoldersLocked] = useState<boolean>(() => {
    try {
      return localStorage.getItem('aljami_folders_locked_v1') === '1';
    } catch {
      return false;
    }
  });

  const toggleFoldersLocked = useCallback(() => {
    setFoldersLocked((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('aljami_folders_locked_v1', next ? '1' : '0');
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  }, []);

  // Folder Drag & Drop Reordering state
  const [draggedFolderId, setDraggedFolderId] = useState<string | null>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [dropPosition, setDropPosition] = useState<'above' | 'inside' | 'below' | null>(null);

  const foldersScrollRef = useRef<HTMLDivElement | null>(null);
  const suppressFolderClickRef = useRef<boolean>(false);
  const draggedFolderIdRef = useRef<string | null>(null);
  const dragOverFolderIdRef = useRef<string | null>(null);
  const dropPositionRef = useRef<'above' | 'inside' | 'below' | null>(null);
  const dragOverRootHeaderRef = useRef<boolean>(false);

  // Drag & drop state for folder root promotion
  const [isDragOverRootHeader, setIsDragOverRootHeader] = useState(false);

  const clearFolderDragState = useCallback(() => {
    draggedFolderIdRef.current = null;
    dragOverFolderIdRef.current = null;
    dropPositionRef.current = null;
    dragOverRootHeaderRef.current = false;
    setDraggedFolderId(null);
    setDragOverFolderId(null);
    setDropPosition(null);
    setIsDragOverRootHeader(false);
  }, []);

  // Global safeguard: always clear folder drag styling when drag ends, cancels, or drops anywhere
  useEffect(() => {
    if (!draggedFolderId) return;
    const handleGlobalReset = () => {
      clearFolderDragState();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearFolderDragState();
      }
    };
    window.addEventListener('dragend', handleGlobalReset, true);
    window.addEventListener('blur', handleGlobalReset);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('dragend', handleGlobalReset, true);
      window.removeEventListener('blur', handleGlobalReset);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [draggedFolderId, clearFolderDragState]);

  // Precomputed folder lookup & adjacency map for O(1) lookups
  const { folderMap, folderChildrenMap } = useMemo(() => buildFolderMaps(folders), [folders]);

  // Build recursive folder tree with Draft folder pinned at the top and respected manual order
  const folderTree = useMemo(() => {
    const sorted = [...folders].sort((a, b) => {
      const aDraft = isDraftFolder(a);
      const bDraft = isDraftFolder(b);
      if (aDraft && !bDraft) return -1;
      if (!aDraft && bDraft) return 1;
      return (a.order ?? 0) - (b.order ?? 0);
    });
    const map = new Map<string, FolderTreeNode>();
    sorted.forEach(f => {
      map.set(f.id, { folder: f, children: [], depth: 0 });
    });

    const roots: FolderTreeNode[] = [];
    sorted.forEach(f => {
      const node = map.get(f.id)!;
      if (f.parentId && map.has(f.parentId)) {
        map.get(f.parentId)!.children.push(node);
      } else {
        roots.push(node);
      }
    });

    const setDepths = (nodes: FolderTreeNode[], d: number) => {
      nodes.forEach(n => {
        n.depth = d;
        setDepths(n.children, d + 1);
      });
    };
    setDepths(roots, 0);

    return roots;
  }, [folders]);

  // Toggle folder expanded/collapsed state and persist to localStorage
  const toggleFolderExpanded = (folderId: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setExpandedFolders((prev) => {
      const next = toggleFolderExpandedState(prev, folderId);
      saveExpandedFolders(next);
      return next;
    });
  };

  // Collect all descendant folder IDs for a given folder via precomputed adjacency map
  const getDescendantFolderIds = (folderId: string): Set<string> =>
    collectDescendantFolderIds(folderId, folderChildrenMap);

  const commitFolderMove = useCallback(
    (
      fromId: string,
      target: Folder | 'ROOT',
      placement: 'above' | 'inside' | 'below' | null
    ) => {
      if (foldersLocked || !fromId) return;
      const draggedFolder = folders.find((f) => f.id === fromId);
      if (!draggedFolder || isDraftFolder(draggedFolder)) return;

      if (target === 'ROOT') {
        if (!draggedFolder.parentId) return;
        const maxRootOrder = folders
          .filter((f) => !f.parentId && f.id !== fromId)
          .reduce((mx, f) => Math.max(mx, f.order ?? 0), 0);
        const updatedFolders = folders.map((f) =>
          f.id === fromId ? { ...f, parentId: null, order: maxRootOrder + 1 } : f
        );
        onReorderFolders?.(updatedFolders);
        return;
      }

      if (fromId === target.id) return;
      const descendants = collectDescendantFolderIds(fromId, folderChildrenMap);
      if (descendants.has(target.id)) return;

      const isTargetDraft = isDraftFolder(target);
      const effectivePlacement: 'above' | 'inside' | 'below' =
        isTargetDraft
          ? 'below'
          : placement || 'below';

      let updatedFolders = [...folders];

      if (effectivePlacement === 'inside') {
        const targetChildren = updatedFolders.filter(
          (f) => f.parentId === target.id && f.id !== fromId
        );
        const maxChildOrder = targetChildren.reduce(
          (mx, f) => Math.max(mx, f.order ?? 0),
          0
        );
        updatedFolders = updatedFolders.map((f) =>
          f.id === fromId
            ? { ...f, parentId: target.id, order: maxChildOrder + 1 }
            : f
        );
        setExpandedFolders((prev) => {
          const next = setFolderExpandedState(prev, target.id, true);
          saveExpandedFolders(next);
          return next;
        });
      } else {
        const targetParentId = target.parentId || null;
        const siblings = updatedFolders
          .filter((f) => (f.parentId || null) === targetParentId && f.id !== fromId)
          .sort((a, b) => {
            const aDraft = isDraftFolder(a);
            const bDraft = isDraftFolder(b);
            if (aDraft && !bDraft) return -1;
            if (!aDraft && bDraft) return 1;
            return (a.order ?? 0) - (b.order ?? 0);
          });

        const targetIdx = siblings.findIndex((f) => f.id === target.id);
        const insertIdx = effectivePlacement === 'above' ? targetIdx : targetIdx + 1;

        siblings.splice(Math.max(0, insertIdx), 0, {
          ...draggedFolder,
          parentId: targetParentId,
        });

        const orderMap = new Map<string, number>();
        siblings.forEach((s, idx) => orderMap.set(s.id, idx + 1));

        updatedFolders = updatedFolders.map((f) => {
          if (orderMap.has(f.id)) {
            return {
              ...f,
              parentId: targetParentId,
              order: orderMap.get(f.id)!,
            };
          }
          return f;
        });
      }

      onReorderFolders?.(updatedFolders);
    },
    [foldersLocked, folders, folderChildrenMap, onReorderFolders]
  );

  const handleFolderGripPointerDown = (e: React.PointerEvent, folderId: string) => {
    if (foldersLocked || e.button !== 0 || editingFolderId === folderId) return;
    const draggedFolder = folders.find((f) => f.id === folderId);
    if (!draggedFolder || isDraftFolder(draggedFolder)) return;

    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('input, [data-folder-no-drag="true"]')) return;

    const isFromGrip = Boolean(targetEl?.closest('[data-testid^="folder-drag-handle-"]'));
    if (isFromGrip) {
      e.stopPropagation();
      e.preventDefault();
    }

    const startY = e.clientY;
    const startX = e.clientX;
    let moved = false;
    const descendants = getDescendantFolderIds(folderId);

    const resolveTargetAtPoint = (
      clientX: number,
      clientY: number
    ): { kind: 'ROOT' } | { kind: 'FOLDER'; folderId: string; pos: 'above' | 'inside' | 'below' } | null => {
      const container = foldersScrollRef.current;
      if (!container) return null;

      // Check root header promotion zone first when dragged folder is nested
      if (draggedFolder.parentId) {
        const rootHeader = container.querySelector<HTMLElement>('[data-folders-root-header="true"]');
        if (rootHeader) {
          const rRect = rootHeader.getBoundingClientRect();
          if (
            clientY >= rRect.top - 4 &&
            clientY <= rRect.bottom + 4 &&
            clientX >= rRect.left &&
            clientX <= rRect.right
          ) {
            return { kind: 'ROOT' };
          }
        }
      }

      const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-folder-row-id]'));
      for (const row of rows) {
        const targetId = row.getAttribute('data-folder-row-id');
        if (!targetId || targetId === folderId || descendants.has(targetId)) continue;
        const rect = row.getBoundingClientRect();
        if (clientY >= rect.top - 3 && clientY <= rect.bottom + 3) {
          const isDraftTarget = row.getAttribute('data-folder-draft') === '1';
          if (isDraftTarget) {
            return { kind: 'FOLDER', folderId: targetId, pos: 'below' };
          }
          const relY = clientY - rect.top;
          const height = Math.max(1, rect.height);
          let pos: 'above' | 'inside' | 'below' = 'inside';
          if (relY < height * 0.28) pos = 'above';
          else if (relY > height * 0.72) pos = 'below';
          return { kind: 'FOLDER', folderId: targetId, pos };
        }
      }
      return null;
    };

    const handlePointerMove = (moveEvt: PointerEvent) => {
      const dist = Math.hypot(moveEvt.clientX - startX, moveEvt.clientY - startY);
      if (!moved && dist < 5) return;
      if (!moved) {
        moved = true;
        suppressFolderClickRef.current = true;
        draggedFolderIdRef.current = folderId;
        setDraggedFolderId(folderId);
      }

      const container = foldersScrollRef.current;
      if (container) {
        const cRect = container.getBoundingClientRect();
        if (moveEvt.clientY < cRect.top + 32) container.scrollTop -= 10;
        else if (moveEvt.clientY > cRect.bottom - 32) container.scrollTop += 10;
      }

      const hit = resolveTargetAtPoint(moveEvt.clientX, moveEvt.clientY);
      if (!hit) {
        if (dragOverRootHeaderRef.current) {
          dragOverRootHeaderRef.current = false;
          setIsDragOverRootHeader(false);
        }
        if (dragOverFolderIdRef.current !== null || dropPositionRef.current !== null) {
          dragOverFolderIdRef.current = null;
          dropPositionRef.current = null;
          setDragOverFolderId(null);
          setDropPosition(null);
        }
        return;
      }

      if (hit.kind === 'ROOT') {
        dragOverRootHeaderRef.current = true;
        setIsDragOverRootHeader(true);
        dragOverFolderIdRef.current = null;
        dropPositionRef.current = null;
        setDragOverFolderId(null);
        setDropPosition(null);
      } else {
        if (dragOverRootHeaderRef.current) {
          dragOverRootHeaderRef.current = false;
          setIsDragOverRootHeader(false);
        }
        if (dragOverFolderIdRef.current !== hit.folderId || dropPositionRef.current !== hit.pos) {
          dragOverFolderIdRef.current = hit.folderId;
          dropPositionRef.current = hit.pos;
          setDragOverFolderId(hit.folderId);
          setDropPosition(hit.pos);
        }
      }
    };

    const handlePointerUp = () => {
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('pointerup', handlePointerUp, true);
      window.removeEventListener('pointercancel', handlePointerUp, true);

      if (moved) {
        const isRootDrop = dragOverRootHeaderRef.current;
        const targetId = dragOverFolderIdRef.current;
        const pos = dropPositionRef.current;
        clearFolderDragState();

        if (isRootDrop) {
          commitFolderMove(folderId, 'ROOT', null);
        } else if (targetId && pos) {
          const targetFolder = folders.find((f) => f.id === targetId);
          if (targetFolder) {
            commitFolderMove(folderId, targetFolder, pos);
          }
        }
        setTimeout(() => {
          suppressFolderClickRef.current = false;
        }, 120);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, true);
    window.addEventListener('pointerup', handlePointerUp, true);
    window.addEventListener('pointercancel', handlePointerUp, true);
  };

  const handleFolderDragStart = (e: React.DragEvent, folderId: string) => {
    if (foldersLocked) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData('application/json', JSON.stringify({ type: 'folder', id: folderId }));
    e.dataTransfer.effectAllowed = 'move';
    draggedFolderIdRef.current = folderId;
    requestAnimationFrame(() => {
      if (draggedFolderIdRef.current === folderId) {
        setDraggedFolderId(folderId);
      }
    });
  };

  const handleRootHeaderDragOver = (e: React.DragEvent) => {
    const activeDragId = draggedFolderIdRef.current || draggedFolderId;
    if (foldersLocked || !activeDragId) return;
    const dragged = folders.find((f) => f.id === activeDragId);
    if (!dragged || !dragged.parentId) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    dragOverRootHeaderRef.current = true;
    if (!isDragOverRootHeader) setIsDragOverRootHeader(true);
  };

  const handleRootHeaderDragLeave = (e: React.DragEvent) => {
    const related = e.relatedTarget as HTMLElement | null;
    if (!related || !e.currentTarget.contains(related)) {
      dragOverRootHeaderRef.current = false;
      setIsDragOverRootHeader(false);
    }
  };

  const handleRootHeaderDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const activeDragId = draggedFolderIdRef.current || draggedFolderId;
    clearFolderDragState();
    if (!activeDragId || foldersLocked) return;
    commitFolderMove(activeDragId, 'ROOT', null);
  };

  const handleFolderDragOver = (e: React.DragEvent, targetFolder: Folder) => {
    const activeDragId = draggedFolderIdRef.current || draggedFolderId;
    // Case 1: Dragging a Masala card from MasailDrawerPanel onto a folder
    if (!activeDragId) {
      if (onMoveMasalaToFolder && e.dataTransfer.types.includes('application/json')) {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        dragOverFolderIdRef.current = targetFolder.id;
        dropPositionRef.current = 'inside';
        setDragOverFolderId(targetFolder.id);
        setDropPosition('inside');
      }
      return;
    }

    if (foldersLocked || activeDragId === targetFolder.id) return;
    // Cannot drop parent folder into its own descendants
    const descendants = getDescendantFolderIds(activeDragId);
    if (descendants.has(targetFolder.id)) return;

    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const relY = e.clientY - rect.top;
    const height = rect.height;

    let pos: 'above' | 'inside' | 'below' = 'inside';
    if (isDraftFolder(targetFolder)) {
      pos = 'below';
    } else if (relY < height * 0.28) {
      pos = 'above';
    } else if (relY > height * 0.72) {
      pos = 'below';
    } else {
      pos = 'inside';
    }

    dragOverFolderIdRef.current = targetFolder.id;
    dropPositionRef.current = pos;
    setDragOverFolderId(targetFolder.id);
    setDropPosition(pos);
  };

  const handleFolderDragLeave = (e: React.DragEvent) => {
    const related = e.relatedTarget as HTMLElement | null;
    if (!related || !e.currentTarget.contains(related)) {
      dragOverFolderIdRef.current = null;
      dropPositionRef.current = null;
      setDragOverFolderId(null);
      setDropPosition(null);
    }
  };

  const handleFolderDrop = (e: React.DragEvent, targetFolder: Folder) => {
    e.preventDefault();
    e.stopPropagation();

    const activeDragId = draggedFolderIdRef.current || draggedFolderId;
    const activePos = dropPositionRef.current || dropPosition;

    // Check if a Masala card was dropped onto this folder
    if (!activeDragId) {
      try {
        const raw = e.dataTransfer.getData('application/json');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.type === 'masala' && typeof parsed.id === 'string') {
            clearFolderDragState();
            onMoveMasalaToFolder?.(parsed.id, targetFolder.id);
            return;
          }
        }
      } catch {
        // ignore invalid payload
      }
      clearFolderDragState();
      return;
    }

    clearFolderDragState();
    commitFolderMove(activeDragId, targetFolder, activePos);
  };

  const handleMoveFolderUpDown = (folder: Folder, direction: 'up' | 'down', e: React.MouseEvent) => {
    e.stopPropagation();
    if (foldersLocked) return;
    const parentId = folder.parentId || null;
    const siblings = [...folders]
      .filter(f => (f.parentId || null) === parentId && !isDraftFolder(f))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    const idx = siblings.findIndex(f => f.id === folder.id);
    if (idx === -1) return;
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= siblings.length) return;

    const other = siblings[swapIdx];
    const currentOrder = folder.order ?? idx + 1;
    const otherOrder = other.order ?? swapIdx + 1;

    const updatedFolders = folders.map(f => {
      if (f.id === folder.id) return { ...f, order: otherOrder };
      if (f.id === other.id) return { ...f, order: currentOrder };
      return f;
    });

    onReorderFolders?.(updatedFolders);
  };

  // Active folder path for breadcrumbs
  const activeBreadcrumb = useMemo(() => {
    if (activeView !== 'folder' || !selectedFolderId) return [];
    const path: Folder[] = [];
    let curr = folderMap.get(selectedFolderId);
    while (curr) {
      path.unshift(curr);
      curr = curr.parentId ? folderMap.get(curr.parentId) : undefined;
    }
    return path;
  }, [folderMap, activeView, selectedFolderId]);

  // Memoize counts, direct folder counts, and tag index once per masail change
  const { tagCounts, tagsList, directFolderCounts, allCount, favCount, archiveCount, trashCount } = useMemo(() => {
    const tCounts: Record<string, number> = {};
    const fCounts: Record<string, number> = {};
    let all = 0;
    let fav = 0;
    let arch = 0;
    let trash = 0;

    for (const m of masail) {
      if (m.isDeleted) {
        trash++;
        continue;
      }
      if (m.isArchived) {
        arch++;
        continue;
      }
      all++;
      if (m.isFavorite) fav++;
      for (const fid of getMasalaAllFolderIds(m)) {
        fCounts[fid] = (fCounts[fid] || 0) + 1;
      }
      if (m.tags && m.tags.length > 0) {
        for (const t of m.tags) {
          tCounts[t] = (tCounts[t] || 0) + 1;
        }
      }
    }

    const tList = Object.keys(tCounts).sort((a, b) => tCounts[b] - tCounts[a]);
    return {
      tagCounts: tCounts,
      tagsList: tList,
      directFolderCounts: fCounts,
      allCount: all,
      favCount: fav,
      archiveCount: arch,
      trashCount: trash,
    };
  }, [masail]);

  const handleCancelCreateFolder = () => {
    setIsCreatingFolder(false);
    setParentFolderForNew(null);
    setNewFolderName('');
  };

  const handleStartCreateFolder = (parentId: string | null = null) => {
    // Clicking the same creation trigger again toggles the inline card closed
    if (isCreatingFolder && parentFolderForNew === parentId) {
      handleCancelCreateFolder();
      return;
    }
    if (parentId) {
      setExpandedFolders((prev) => {
        const next = setFolderExpandedState(prev, parentId, true);
        saveExpandedFolders(next);
        return next;
      });
    }
    setOpenMenuFolderId(null);
    setColorPickerFolderId(null);
    setConfirmDeleteFolderId(null);
    setEditingFolderId(null);
    setParentFolderForNew(parentId);
    setNewFolderName('');
    setNewFolderColor('amber');
    setIsCreatingFolder(true);
  };

  const handleFinishCreateFolder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    if (parentFolderForNew) {
      setExpandedFolders((prev) => {
        const next = setFolderExpandedState(prev, parentFolderForNew, true);
        saveExpandedFolders(next);
        return next;
      });
    }
    onCreateFolder(newFolderName.trim(), parentFolderForNew, newFolderColor);
    handleCancelCreateFolder();
  };

  const handleSaveRenameFolder = (id: string) => {
    if (!editFolderName.trim()) {
      setEditingFolderId(null);
      return;
    }
    onRenameFolder(id, editFolderName.trim());
    setEditingFolderId(null);
  };

  const isFilterActive = activeView !== 'all' || searchQuery;

  if (!isOpen) return null;

  const sidebarWidthPx = settings.sidebarWidth ?? 320;
  const itemFontSizePx = settings.sidebarFontSize ?? 15;
  const itemPaddingYPx = settings.sidebarItemPaddingY ?? (settings.uiDensity === 'compact' ? 4 : 7);
  const sectionGapPx = settings.sidebarSectionGap ?? 12;
  const indentStepPx = settings.folderIndentSize ?? 14;
  const fontWeightVal =
    settings.sidebarFontWeight === 'normal'
      ? 400
      : settings.sidebarFontWeight === 'medium'
        ? 500
        : settings.sidebarFontWeight === 'extrabold'
          ? 800
          : 700;

  const showSearch = settings.showSidebarSearch ?? true;
  const showDraftBtn = settings.showQuickDraftButton ?? true;
  const showNavCounts = settings.showSidebarNavCounts ?? true;
  const showFolderCountBadges = settings.showFolderCounts ?? true;
  const showTagsBlock = settings.showSidebarTagsSection ?? true;

  // Recursive folder node renderer
  const renderFolderNode = (node: FolderTreeNode) => {
    const f = node.folder;
    const isSpecialDraft = isDraftFolder(f);
    const directCount = directFolderCounts[f.id] || 0;
    const isSelected = activeView === 'folder' && selectedFolderId === f.id;
    const hasChildren = node.children.length > 0;
    const isExpanded = Boolean(expandedFolders[f.id]);
    const folderColorKey = isSpecialDraft
      ? 'emerald'
      : f.color && FOLDER_COLORS[f.color]
        ? f.color
        : 'amber';
    const colorStyle = FOLDER_COLORS[folderColorKey];

    // Confirmation delete state for this specific folder
    if (confirmDeleteFolderId === f.id && !isSpecialDraft) {
      return (
        <div
          key={f.id}
          className="flex flex-wrap items-center justify-between gap-2 p-2.5 my-1 bg-rose-50 border border-rose-200 rounded-xl text-xs min-w-0"
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1 text-rose-900">
            <AlertTriangle size={15} className="shrink-0 text-rose-600" />
            <span className="font-bold truncate">حذف "{f.name}" وكل تفرعاته؟</span>
          </div>
          <div className="flex items-center gap-1 shrink-0 mr-auto">
            <button
              type="button"
              onClick={() => {
                onDeleteFolder(f.id);
                setConfirmDeleteFolderId(null);
              }}
              className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded font-bold transition-colors cursor-pointer"
            >
              احذف
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteFolderId(null)}
              className="px-2.5 py-1 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded font-bold transition-colors cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      );
    }

    const isDraggingThis = draggedFolderId === f.id;
    const isDragTarget = dragOverFolderId === f.id;

    let dragHighlightClass = '';
    if (isDragTarget) {
      if (dropPosition === 'above') {
        dragHighlightClass = 'border-t-2 border-amber-600 bg-amber-50/70';
      } else if (dropPosition === 'below') {
        dragHighlightClass = 'border-b-2 border-amber-600 bg-amber-50/70';
      } else if (dropPosition === 'inside') {
        dragHighlightClass = 'ring-2 ring-amber-500 bg-amber-100/80 rounded-xl';
      }
    }

    return (
      <div key={f.id} data-folder-id={f.id} className="relative select-none min-w-0">
        {/* Main Folder Row */}
        <div
          data-folder-row-id={f.id}
          data-folder-draft={isSpecialDraft ? '1' : '0'}
          onPointerDown={(e) => handleFolderGripPointerDown(e, f.id)}
          onDragOver={(e) => handleFolderDragOver(e, f)}
          onDragLeave={handleFolderDragLeave}
          onDrop={(e) => handleFolderDrop(e, f)}
          className={`group relative flex items-center justify-between min-w-0 rounded-xl transition-colors duration-150 ${
            isSpecialDraft
              ? isSelected
                ? 'bg-amber-50/95 text-amber-950 font-bold ring-1 ring-inset ring-amber-200/90 my-0.5'
                : 'bg-stone-100/80 hover:bg-stone-200/65 text-stone-800 font-semibold border border-stone-200/75 my-0.5'
              : isSelected
                ? 'bg-amber-50/95 text-amber-950 font-bold ring-1 ring-inset ring-amber-200/90'
                : 'hover:bg-stone-200/55 text-stone-700 hover:text-stone-950'
          } ${isDraggingThis ? 'opacity-40' : ''} ${dragHighlightClass}`}
          style={{
            fontWeight: isSelected ? 700 : fontWeightVal,
          }}
        >
          {editingFolderId === f.id ? (
            <div className="flex items-center gap-1 w-full min-w-0 px-2 py-1.5 bg-amber-50/70 border border-amber-300/80 rounded-xl">
              <input
                type="text"
                value={editFolderName}
                onChange={(e) => setEditFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveRenameFolder(f.id);
                  if (e.key === 'Escape') setEditingFolderId(null);
                }}
                aria-label="تعديل اسم المجلد"
                autoFocus
                className="flex-1 min-w-0 w-full px-2 py-1 text-sm font-semibold bg-white border border-stone-300 rounded-md text-stone-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
              />
              <button
                type="button"
                onClick={() => handleSaveRenameFolder(f.id)}
                title="حفظ الاسم (Enter)"
                aria-label="حفظ اسم المجلد"
                className="p-1 text-emerald-700 hover:bg-emerald-100/80 rounded cursor-pointer shrink-0"
              >
                <Check size={15} />
              </button>
              <button
                type="button"
                onClick={() => setEditingFolderId(null)}
                title="إلغاء التعديل (Esc)"
                aria-label="إلغاء تعديل اسم المجلد"
                className="p-1 text-stone-500 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer shrink-0"
              >
                <X size={15} />
              </button>
            </div>
          ) : (
            <>
              <div
                className="flex-1 flex items-center min-w-0 px-2.5"
                style={{ paddingTop: `${itemPaddingYPx}px`, paddingBottom: `${itemPaddingYPx}px` }}
              >
                {/* Drag Handle */}
                {!isSpecialDraft && (
                  <span
                    data-testid={`folder-drag-handle-${f.id}`}
                    onPointerDown={(e) => handleFolderGripPointerDown(e, f.id)}
                    onClick={(e) => e.stopPropagation()}
                    title={
                      foldersLocked
                        ? 'ترتيب المجلدات مقفل (افتح القفل من الأعلى لتنظيم المجلدات)'
                        : 'اسحب لإعادة ترتيب الباب أو إدراجه داخل باب آخر'
                    }
                    className={`p-0.5 text-stone-300 group-hover:text-stone-500 shrink-0 transition-colors ml-0.5 touch-none ${
                      foldersLocked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
                    }`}
                  >
                    <GripVertical size={13} />
                  </span>
                )}

                {/* Expand / Collapse Chevron (persists across reloads; all collapsed by default) */}
                {hasChildren ? (
                  <button
                    type="button"
                    data-folder-no-drag="true"
                    onClick={(e) => toggleFolderExpanded(f.id, e)}
                    aria-expanded={isExpanded}
                    aria-label={isExpanded ? `طي مجلد ${f.name}` : `توسيع مجلد ${f.name}`}
                    className="p-0.5 text-stone-400 hover:text-stone-900 rounded transition-colors ml-1 cursor-pointer shrink-0"
                    title={isExpanded ? 'طي المجلد' : 'توسيع المجلد'}
                  >
                    {isExpanded ? <ChevronDown size={15} /> : <ChevronLeft size={15} />}
                  </button>
                ) : (
                  <span className="w-4 ml-1 shrink-0" />
                )}

                {/* Clickable Folder Label — selects folder and auto-opens Masail Side Panel */}
                <button
                  type="button"
                  onClick={() => {
                    if (suppressFolderClickRef.current) return;
                    onSelectView('folder', f.id);
                  }}
                  className="flex-1 flex items-center gap-2 min-w-0 text-right cursor-pointer"
                  style={{
                    fontSize: `${itemFontSizePx}px`,
                    fontWeight: isSelected ? 700 : fontWeightVal,
                  }}
                >
                  <span className="relative shrink-0 flex items-center justify-center">
                    {isSpecialDraft ? (
                      <Zap size={16} className="text-amber-700" />
                    ) : hasChildren && isExpanded ? (
                      <FolderOpen size={16} className={colorStyle.text} />
                    ) : (
                      <FolderIcon size={16} className={colorStyle.text} />
                    )}
                    {!isSpecialDraft && (
                      <span className={`absolute -bottom-0.5 -right-0.5 w-1.5 h-1.5 rounded-full ${colorStyle.dot}`} />
                    )}
                  </span>
                  <span className="truncate">{f.name}</span>
                  {isSpecialDraft && sidebarWidthPx >= 285 && (
                    <span className="text-[10px] font-medium text-stone-400 shrink-0">
                      مسودات
                    </span>
                  )}
                </button>

                {/* Quiet Tabular-Nums Count (Zero-Pill Discipline) + Quick Action */}
                {showFolderCountBadges && (
                  <span
                    className={`text-[11px] font-mono tabular-nums shrink-0 mr-1.5 ${
                      isSpecialDraft
                        ? isSelected
                          ? 'text-amber-900 font-semibold'
                          : 'text-stone-500'
                        : isSelected
                          ? 'text-amber-800/90 font-semibold group-hover:hidden'
                          : 'text-stone-400 group-hover:hidden'
                    }`}
                  >
                    {directCount}
                  </span>
                )}

                {isSpecialDraft ? (
                  <button
                    type="button"
                    data-folder-no-drag="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onCreateDraftMasala) {
                        onCreateDraftMasala();
                      } else {
                        onCreateMasala(f.id);
                      }
                    }}
                    title="إضافة مسودة جديدة في Draft"
                    aria-label="إضافة مسودة جديدة في Draft"
                    className="p-1 rounded-lg text-stone-500 hover:text-stone-950 hover:bg-stone-200/80 transition-colors cursor-pointer shrink-0 mr-1"
                  >
                    <Plus size={14} />
                  </button>
                ) : (
                  <button
                    type="button"
                    data-folder-no-drag="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenMenuFolderId((prev) => (prev === f.id ? null : f.id));
                    }}
                    aria-expanded={openMenuFolderId === f.id}
                    aria-label={`خيارات مجلد ${f.name}`}
                    title="خيارات المجلد"
                    className={`p-1 rounded-md text-stone-400 hover:text-stone-900 hover:bg-stone-200/70 transition-colors cursor-pointer shrink-0 mr-1 ${
                      openMenuFolderId === f.id ? 'flex bg-stone-200/70 text-stone-900' : 'hidden group-hover:flex'
                    }`}
                  >
                    <MoreHorizontal size={15} />
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {/* Clean Inline Folder Actions Bar (shown when MoreHorizontal clicked) */}
        {openMenuFolderId === f.id && !isSpecialDraft && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-between gap-1 px-2 py-1.5 my-1 bg-white border border-amber-200/80 rounded-xl shadow-xs min-w-0"
          >
            <div className="flex flex-wrap items-center gap-0.5 min-w-0">
              <button
                type="button"
                disabled={foldersLocked}
                onClick={(e) => handleMoveFolderUpDown(f, 'up', e)}
                title={foldersLocked ? 'المجلدات مقفلة عن التعديل' : 'تقديم الباب للأعلى'}
                aria-label="تقديم الباب للأعلى"
                className="p-1 text-gray-500 hover:text-amber-800 rounded hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
              >
                <ArrowUp size={13} />
              </button>
              <button
                type="button"
                disabled={foldersLocked}
                onClick={(e) => handleMoveFolderUpDown(f, 'down', e)}
                title={foldersLocked ? 'المجلدات مقفلة عن التعديل' : 'تأخير الباب للأسفل'}
                aria-label="تأخير الباب للأسفل"
                className="p-1 text-gray-500 hover:text-amber-800 rounded hover:bg-gray-100 transition-colors cursor-pointer disabled:opacity-40 disabled:pointer-events-none"
              >
                <ArrowDown size={13} />
              </button>
              <button
                type="button"
                onClick={() => {
                  handleStartCreateFolder(f.id);
                }}
                title={`إضافة مجلد فرعي داخل "${f.name}"`}
                aria-label={`إضافة مجلد فرعي داخل ${f.name}`}
                className="p-1 text-gray-500 hover:text-amber-800 rounded hover:bg-amber-50 transition-colors cursor-pointer"
              >
                <FolderPlus size={14} />
              </button>
              <button
                type="button"
                onClick={() => {
                  onCreateMasala(f.id);
                  setOpenMenuFolderId(null);
                }}
                title={`تحرير مسألة جديدة في باب "${f.name}"`}
                aria-label={`تحرير مسألة جديدة في باب ${f.name}`}
                className="p-1 text-gray-500 hover:text-emerald-800 rounded hover:bg-emerald-50 transition-colors cursor-pointer"
              >
                <Plus size={14} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setColorPickerFolderId(colorPickerFolderId === f.id ? null : f.id);
                  setOpenMenuFolderId(null);
                }}
                title="تغيير لون المجلد"
                aria-label="تغيير لون المجلد"
                className="p-1 text-gray-500 hover:text-amber-700 rounded hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <Palette size={14} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingFolderId(f.id);
                  setEditFolderName(f.name);
                  setOpenMenuFolderId(null);
                }}
                title="تعديل اسم المجلد"
                aria-label="تعديل اسم المجلد"
                className="p-1 text-gray-500 hover:text-gray-800 rounded hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <Edit2 size={14} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteFolderId(f.id);
                  setOpenMenuFolderId(null);
                }}
                title="حذف المجلد"
                aria-label="حذف المجلد"
                className="p-1 text-gray-500 hover:text-rose-600 rounded hover:bg-rose-50 transition-colors cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setOpenMenuFolderId(null)}
              aria-label="إغلاق خيارات المجلد"
              className="p-0.5 text-gray-400 hover:text-gray-700 cursor-pointer shrink-0"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* Color Palette Popover */}
        {colorPickerFolderId === f.id && (
          <div className="flex flex-wrap items-center gap-1.5 p-2 my-1 bg-white border border-gray-200 rounded-xl shadow-xs z-30 min-w-0">
            <span className="text-xs text-gray-600 font-bold ml-1 shrink-0">اللون:</span>
            {Object.entries(FOLDER_COLORS).map(([cKey, cVal]) => (
              <button
                key={cKey}
                type="button"
                onClick={() => {
                  onUpdateFolder?.(f.id, { color: cKey });
                  setColorPickerFolderId(null);
                }}
                title={cVal.label}
                aria-label={`لون ${cVal.label}`}
                className={`w-4 h-4 rounded-full ${cVal.dot} hover:scale-125 transition-transform cursor-pointer ring-1 ring-black/10 shrink-0 ${
                  (f.color || 'amber') === cKey ? 'ring-2 ring-amber-600 scale-110' : ''
                }`}
              />
            ))}
            <button
              type="button"
              onClick={() => setColorPickerFolderId(null)}
              aria-label="إغلاق اختيار اللون"
              className="text-gray-400 hover:text-gray-600 mr-auto p-0.5 cursor-pointer shrink-0"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {/* Inline Subfolder Creation Card */}
        {isCreatingFolder && parentFolderForNew === f.id && (
          <FolderCreateCard
            title={`مجلد فرعي في «${f.name}»`}
            placeholder="اسم الباب الفرعي..."
            isSubfolder
            value={newFolderName}
            color={newFolderColor}
            onChange={setNewFolderName}
            onColorChange={setNewFolderColor}
            onSubmit={handleFinishCreateFolder}
            onCancel={handleCancelCreateFolder}
          />
        )}

        {/* Children Subfolders (only rendered when explicitly expanded) */}
        {hasChildren && isExpanded && (
          <div
            className="relative pr-2 border-r border-amber-200/60 my-0.5 space-y-0.5 min-w-0"
            style={{
              marginRight: `${node.depth >= 3 ? 4 : Math.max(6, Math.min(indentStepPx, 16))}px`,
            }}
          >
            {node.children.map(child => renderFolderNode(child))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      id="main-sidebar"
      style={{ width: `${liveSidebarWidth ?? sidebarWidthPx}px` }}
      className={`absolute inset-y-0 right-0 md:relative md:inset-auto max-w-[92vw] h-full bg-[#EFE8D9] border-l border-[#D8CEBC] flex flex-col shrink-0 select-none z-30 md:z-20 shadow-xl md:shadow-none ${
        isResizingSidebar ? '' : 'transition-[width] duration-150'
      } overflow-x-hidden`}
      dir="rtl"
    >
      {onStartSidebarResize && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="تغيير عرض القائمة الجانبية"
          data-testid="sidebar-resize-handle"
          onPointerDown={onStartSidebarResize}
          onDoubleClick={onResetSidebarResize}
          title="اسحب لتغيير عرض القائمة (نقر مزدوج للإرجاع الافتراضي)"
          className="hidden md:block absolute inset-y-0 left-0 w-1.5 cursor-col-resize z-30 hover:bg-amber-500/45 active:bg-amber-600/65 transition-colors"
        />
      )}
      {/* Compact Top Row: Search Input + Settings & Collapse Controls */}
      <div className="p-2.5 border-b border-[#D8CEBC]/90 space-y-2 bg-[#EFE8D9] min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {/* Compact Search Bar */}
          {showSearch && (
            <div className="relative flex-1 min-w-0">
              <Search
                size={13.5}
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="بحث في المسائل والوسوم..."
                aria-label="بحث فوري في المسائل والوسوم"
                className="w-full min-w-0 h-8 pr-8 pl-6 text-xs font-medium bg-[#FAF6EC] border border-[#D4CBB9] rounded-lg focus:outline-none focus:ring-2 focus:ring-stone-900/10 focus:border-stone-500 text-stone-900 placeholder:text-stone-400 transition-[background-color,border-color] duration-150"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 p-0.5 rounded hover:bg-stone-100 cursor-pointer"
                  title="مسح البحث"
                >
                  <X size={12.5} />
                </button>
              )}
            </div>
          )}

          {/* Left-Aligned Action Icons: Settings + Collapse Sidebar */}
          <div className={`flex items-center gap-0.5 shrink-0 ${!showSearch ? 'mr-auto' : ''}`}>
            <button
              id="sidebar-compact-settings-btn"
              type="button"
              onClick={onOpenSettings}
              title="فتح مركز الإعدادات الشامل والتحكم بالمسافات والخطوط والتصدير"
              aria-label="الإعدادات الشاملة"
              className="h-8 w-8 flex items-center justify-center text-stone-500 hover:text-stone-950 hover:bg-stone-200/70 rounded-lg transition-colors cursor-pointer"
            >
              <Settings size={15.5} />
            </button>
            <button
              type="button"
              onClick={onToggleSidebar}
              title="طي الشريط الجانبي (Ctrl+\)"
              aria-label="طي الشريط الجانبي"
              className="h-8 w-8 flex items-center justify-center text-stone-500 hover:text-stone-950 hover:bg-stone-200/70 rounded-lg transition-colors cursor-pointer"
            >
              <ChevronLeft size={16.5} />
            </button>
          </div>
        </div>

        {/* Unified Action Hierarchy: Deep Emerald Primary CTA + Calm Tinted Secondary Actions */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => onCreateMasala(selectedFolderId || undefined)}
            className="flex-1 min-w-[96px] h-8 flex items-center justify-center gap-1.5 px-2.5 bg-emerald-800 hover:bg-emerald-900 text-white rounded-lg text-xs font-semibold shadow-2xs transition-[background-color,transform] duration-150 active:scale-[0.985] cursor-pointer whitespace-nowrap"
          >
            <Plus size={14} className="shrink-0" />
            <span>مسألة جديدة</span>
          </button>

          {showDraftBtn && (
            <button
              id="quick-draft-btn"
              type="button"
              onClick={() => {
                if (onCreateDraftMasala) {
                  onCreateDraftMasala();
                } else {
                  onCreateMasala();
                }
              }}
              title="إنشاء مسودة فورية في مجلد Draft (اختصار: Ctrl+D)"
              className="h-8 flex items-center justify-center gap-1 px-2.5 bg-[#FAF6EC] hover:bg-amber-50/75 text-stone-700 hover:text-amber-950 border border-[#D4CBB9] hover:border-amber-300/80 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ClipboardPaste size={13.5} className="text-amber-600 shrink-0" />
              <span dir="ltr">+ Draft</span>
            </button>
          )}

          {onToggleMasailPanel && (
            <button
              type="button"
              onClick={onToggleMasailPanel}
              aria-pressed={isMasailPanelOpen}
              title={isMasailPanelOpen ? 'إخفاء لوحة المسائل' : 'فتح لوحة المسائل الجانبية'}
              className={`h-8 flex items-center justify-center gap-1 px-2.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isMasailPanelOpen
                  ? 'bg-indigo-50/85 border-indigo-200/90 text-indigo-950'
                  : 'bg-[#FAF6EC] border-[#D4CBB9] text-stone-700 hover:bg-indigo-50/50 hover:border-indigo-200/70 hover:text-indigo-950'
              }`}
            >
              <PanelLeftOpen
                size={13.5}
                className={isMasailPanelOpen ? 'text-indigo-700 shrink-0' : 'text-indigo-600/85 shrink-0'}
              />
              <span>المسائل</span>
            </button>
          )}
        </div>
      </div>

      {/* Active Filter Banner with Hierarchical Breadcrumbs */}
      {isFilterActive && (
        <div className="px-3.5 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between text-xs text-amber-900">
          <div className="flex items-center gap-1.5 min-w-0 truncate text-xs font-bold">
            <span className="font-extrabold shrink-0">تصفية:</span>

            {/* Folder Breadcrumb */}
            {activeView === 'folder' && activeBreadcrumb.length > 0 && (
              <div className="flex items-center gap-1 font-bold truncate">
                <FolderIcon size={13} className="text-amber-700 shrink-0" />
                {activeBreadcrumb.map((bf, idx) => (
                  <React.Fragment key={bf.id}>
                    {idx > 0 && <span className="text-amber-400 text-xs">/</span>}
                    <button
                      type="button"
                      onClick={() => onSelectView('folder', bf.id)}
                      className={`hover:underline cursor-pointer truncate ${
                        idx === activeBreadcrumb.length - 1 ? 'font-extrabold text-amber-950' : 'text-amber-800'
                      }`}
                    >
                      {bf.name}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            )}

            {activeView === 'tag' && selectedTag && (
              <span className="bg-amber-200 text-amber-950 px-2 py-0.5 rounded-md font-mono font-bold truncate">
                #{selectedTag}
              </span>
            )}
            {activeView === 'favorites' && <span className="font-extrabold">المفضلة والمثبتة</span>}
            {activeView === 'recent' && <span className="font-extrabold">آخر التعديلات</span>}
            {activeView === 'archive' && <span className="font-extrabold">الأرشيف التوثيقي</span>}
            {activeView === 'trash' && <span className="font-extrabold text-rose-700">سلة المهملات</span>}
            {searchQuery && <span className="font-bold text-gray-700 truncate">«{searchQuery}»</span>}
          </div>

          <button
            type="button"
            onClick={() => {
              onSelectView('all');
              onSearchChange('');
            }}
            title="إلغاء التصفية وعرض كل المسائل"
            className="flex items-center gap-1 px-2 py-0.5 bg-white border border-amber-300 hover:bg-amber-100 rounded-md text-xs font-extrabold text-amber-900 transition-colors shrink-0 cursor-pointer mr-1"
          >
            <FilterX size={12} />
            <span>الكل</span>
          </button>
        </div>
      )}

      {/* Middle Scrollable Section: Full Remaining Height for Navigation, Folders, Tags */}
      <div
        ref={foldersScrollRef}
        className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-2.5 custom-scrollbar min-w-0"
        style={{ display: 'flex', flexDirection: 'column', gap: `${sectionGapPx}px` }}
      >
        {/* Quick Nav Categories */}
        <div className="space-y-0.5">
          {/* Primary entry: كافة المسائل (always above طاولة العمل) */}
          {(() => {
            const isAllActive = !isWorkbenchOpen && activeView === 'all' && !searchQuery;
            if (settings.compactWorkspaceMode) {
              return (
                <div className="flex items-center justify-between px-1 pb-1">
                  <button
                    id="sidebar-all-nav-btn"
                    type="button"
                    onClick={() => onSelectView('all')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer border ${
                      isAllActive
                        ? 'bg-amber-50/95 text-amber-950 border-amber-200/90'
                        : 'bg-stone-100/80 hover:bg-stone-200/70 text-stone-700 border-stone-200/80 hover:text-stone-950'
                    }`}
                  >
                    <Files
                      size={13}
                      className={isAllActive ? 'text-amber-700' : 'text-amber-600/85'}
                    />
                    <span>كافة المسائل</span>
                    {showNavCounts && (
                      <span
                        className={`text-[10.5px] font-mono tabular-nums ${
                          isAllActive ? 'text-amber-800 font-semibold' : 'text-stone-500'
                        }`}
                      >
                        ({allCount})
                      </span>
                    )}
                  </button>
                </div>
              );
            }
            return (
              <button
                id="sidebar-all-nav-btn"
                type="button"
                onClick={() => onSelectView('all')}
                style={{
                  fontSize: `${itemFontSizePx}px`,
                  fontWeight: isAllActive ? 700 : fontWeightVal,
                  paddingTop: `${itemPaddingYPx}px`,
                  paddingBottom: `${itemPaddingYPx}px`,
                }}
                className={`w-full min-w-0 flex items-center justify-between gap-2 px-2.5 rounded-xl text-right transition-colors cursor-pointer ${
                  isAllActive
                    ? 'bg-amber-50/95 text-amber-950 ring-1 ring-inset ring-amber-200/90 font-bold'
                    : 'text-stone-700 hover:bg-stone-200/55 hover:text-stone-950'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span className="shrink-0 flex items-center">
                    <Files
                      size={16}
                      className={isAllActive ? 'text-amber-700' : 'text-amber-600/85'}
                    />
                  </span>
                  <span className="truncate">كافة المسائل</span>
                </span>
                {showNavCounts && (
                  <span
                    className={`text-[11px] font-mono shrink-0 tabular-nums ${
                      isAllActive ? 'text-amber-800 font-semibold' : 'text-stone-400'
                    }`}
                  >
                    {allCount}
                  </span>
                )}
              </button>
            );
          })()}

          {/* Unified Colored Active Masail Workbench (طاولة العمل) */}
          {onOpenWorkbench && (
            <div className="space-y-0.5 min-w-0">
              <div
                className={`w-full min-w-0 flex items-center justify-between gap-1 px-2.5 rounded-xl transition-colors ${
                  isWorkbenchOpen
                    ? 'bg-amber-50/95 text-amber-950 ring-1 ring-inset ring-amber-200/90 font-bold'
                    : 'text-stone-700 hover:bg-stone-200/55 hover:text-stone-950'
                }`}
              >
                <button
                  id="sidebar-workbench-btn"
                  type="button"
                  onClick={onOpenWorkbench}
                  title="طاولة العمل: مساحة موحّدة بألوان وتسميات لأهم المسائل التي تعمل عليها"
                  style={{
                    fontSize: `${itemFontSizePx}px`,
                    fontWeight: isWorkbenchOpen ? 700 : fontWeightVal,
                    paddingTop: `${itemPaddingYPx}px`,
                    paddingBottom: `${itemPaddingYPx}px`,
                  }}
                  className="flex-1 min-w-0 flex items-center gap-2.5 text-right cursor-pointer"
                >
                  <span className="shrink-0 flex items-center">
                    <Layers size={16} className={isWorkbenchOpen ? 'text-orange-700' : 'text-orange-600/85'} />
                  </span>
                  <span className="truncate">طاولة العمل</span>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  {showNavCounts && (
                    <span
                      className={`text-[11px] font-mono tabular-nums ${
                        isWorkbenchOpen ? 'text-amber-800 font-semibold' : 'text-stone-400'
                      }`}
                    >
                      {workbenchPreviewItems.length}
                    </span>
                  )}
                  {workbenchPreviewItems.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleWorkbenchQuickOpen}
                      aria-expanded={isWorkbenchQuickOpen}
                      aria-label={isWorkbenchQuickOpen ? 'طي قائمة طاولة العمل' : 'توسيع قائمة طاولة العمل'}
                      title={isWorkbenchQuickOpen ? 'إخفاء المختارات السريعة' : 'إظهار مسائل طاولة العمل'}
                      className="p-1 text-stone-400 hover:text-stone-900 hover:bg-stone-200/70 rounded-md transition-colors cursor-pointer"
                    >
                      {isWorkbenchQuickOpen ? <ChevronDown size={13.5} /> : <ChevronLeft size={13.5} />}
                    </button>
                  )}
                </div>
              </div>

              {isWorkbenchQuickOpen && workbenchPreviewItems.length > 0 && (
                <div
                  data-testid="sidebar-workbench-quick-list"
                  className="pr-3.5 pl-1 py-1 space-y-0.5 border-r border-stone-200/90 mr-3.5 min-w-0"
                >
                  {workbenchPreviewItems.map(({ entry, masala, colorSpec }) => {
                    const isCurrent = !isWorkbenchOpen && currentMasalaId === masala.id;
                    return (
                      <button
                        key={entry.masalaId}
                        type="button"
                        onMouseEnter={() => onPrefetchMasala?.(masala.id, false)}
                        onPointerDown={() => onPrefetchMasala?.(masala.id, true)}
                        onClick={() => onSelectMasala?.(masala.id)}
                        title={
                          entry.customLabel
                            ? `${masala.title} — ${entry.customLabel}`
                            : masala.title || 'مسألة بدون عنوان'
                        }
                        className={`w-full min-w-0 flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-right text-xs transition-colors cursor-pointer ${
                          isCurrent
                            ? `${colorSpec.cardBg} ${colorSpec.titleAccent} font-bold ring-1 ${colorSpec.activeRing}`
                            : 'text-stone-700 hover:bg-stone-200/55 font-medium'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0 flex-1">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${colorSpec.dot}`} />
                          <span className="truncate">{masala.title || 'مسألة بدون عنوان'}</span>
                        </span>
                        {(entry.customLabel || (entry.zone && entry.zone !== 'main')) && (
                          <span
                            className={`text-[10px] font-medium truncate max-w-[74px] shrink-0 ${
                              entry.customLabel ? colorSpec.badgeText : 'text-stone-400'
                            }`}
                          >
                            {entry.customLabel ||
                              (entry.zone === 'side'
                                ? 'جانبي'
                                : entry.zone === 'focus'
                                  ? 'تركيز'
                                  : 'مرجع')}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {(() => {
            const navItems = [
              {
                id: 'favorites' as SidebarView,
                label: 'المفضلة والمثبتة',
                count: favCount,
                icon: (
                  <Star
                    size={16}
                    className={
                      !isWorkbenchOpen && activeView === 'favorites'
                        ? 'text-amber-600 fill-amber-500'
                        : 'text-amber-500'
                    }
                  />
                ),
                active: !isWorkbenchOpen && activeView === 'favorites',
                activeClass: 'bg-amber-50/95 text-amber-950 ring-1 ring-inset ring-amber-200/90 font-bold',
              },
              {
                id: 'recent' as SidebarView,
                label: 'آخر التعديلات',
                count: allCount,
                icon: (
                  <History
                    size={16}
                    className={!isWorkbenchOpen && activeView === 'recent' ? 'text-sky-700' : 'text-sky-600/85'}
                  />
                ),
                active: !isWorkbenchOpen && activeView === 'recent',
                activeClass: 'bg-sky-50/85 text-sky-950 ring-1 ring-inset ring-sky-200/85 font-bold',
              },
              {
                id: 'archive' as SidebarView,
                label: 'الأرشيف التوثيقي',
                count: archiveCount,
                icon: (
                  <Archive
                    size={16}
                    className={!isWorkbenchOpen && activeView === 'archive' ? 'text-teal-700' : 'text-teal-600/85'}
                  />
                ),
                active: !isWorkbenchOpen && activeView === 'archive',
                activeClass: 'bg-teal-50/85 text-teal-950 ring-1 ring-inset ring-teal-200/85 font-bold',
              },
              {
                id: 'trash' as SidebarView,
                label: 'سلة المهملات',
                count: trashCount,
                icon: (
                  <Trash2
                    size={16}
                    className={!isWorkbenchOpen && activeView === 'trash' ? 'text-rose-700' : 'text-rose-500/80'}
                  />
                ),
                active: !isWorkbenchOpen && activeView === 'trash',
                activeClass: 'bg-rose-50/95 text-rose-900 ring-1 ring-inset ring-rose-200/90 font-bold',
              },
            ];

            if (settings.compactWorkspaceMode) {
              return (
                <div
                  data-testid="sidebar-compact-nav-grid"
                  className="grid grid-cols-4 gap-1.5 pt-1 pb-0.5"
                >
                  {navItems.map((nav) => (
                    <button
                      key={nav.id}
                      id={nav.id === 'recent' ? 'sidebar-recent-nav-btn' : `sidebar-compact-${nav.id}-btn`}
                      type="button"
                      onClick={() => onSelectView(nav.id)}
                      title={`${nav.label}${showNavCounts ? ` (${nav.count})` : ''}`}
                      aria-label={nav.label}
                      className={`aspect-square rounded-xl flex flex-col items-center justify-center gap-1 p-1.5 transition-colors cursor-pointer border ${
                        nav.active
                          ? `${nav.activeClass} border-transparent`
                          : 'bg-stone-100/70 hover:bg-stone-200/70 text-stone-700 border-stone-200/70 hover:text-stone-950'
                      }`}
                    >
                      <span className="shrink-0 flex items-center justify-center">{nav.icon}</span>
                      {showNavCounts && (
                        <span className="text-[10.5px] font-mono font-semibold tabular-nums leading-none text-stone-600">
                          {nav.count}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              );
            }

            return navItems.map((nav) => (
            <React.Fragment key={nav.id}>
              {nav.id === 'recent' ? (
                <div className="space-y-0.5 min-w-0">
                  <div
                    className={`w-full min-w-0 flex items-center justify-between gap-1 px-2.5 rounded-xl transition-colors ${
                      nav.active ? nav.activeClass : 'text-stone-700 hover:bg-stone-200/55 hover:text-stone-950'
                    }`}
                  >
                    <button
                      id="sidebar-recent-nav-btn"
                      type="button"
                      onClick={() => onSelectView('recent')}
                      title="عرض جميع المسائل مرتبة حسب آخر تعديل فعلي للمحتوى"
                      style={{
                        fontSize: `${itemFontSizePx}px`,
                        fontWeight: nav.active ? 700 : fontWeightVal,
                        paddingTop: `${itemPaddingYPx}px`,
                        paddingBottom: `${itemPaddingYPx}px`,
                      }}
                      className="flex-1 min-w-0 flex items-center gap-2.5 text-right cursor-pointer"
                    >
                      <span className="shrink-0 flex items-center">{nav.icon}</span>
                      <span className="truncate">{nav.label}</span>
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      {showNavCounts && (
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            nav.active ? 'text-amber-800 font-semibold' : 'text-stone-400'
                          }`}
                        >
                          {nav.count}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={toggleRecentQuickOpen}
                        aria-expanded={isRecentQuickOpen}
                        aria-label={isRecentQuickOpen ? 'طي قائمة آخر التعديلات' : 'توسيع قائمة آخر التعديلات'}
                        title={isRecentQuickOpen ? 'إخفاء المعاينة السريعة' : 'إظهار آخر المسائل المعدّلة'}
                        className="p-1 text-stone-400 hover:text-stone-900 hover:bg-stone-200/70 rounded-md transition-colors cursor-pointer"
                      >
                        {isRecentQuickOpen ? <ChevronDown size={13.5} /> : <ChevronLeft size={13.5} />}
                      </button>
                    </div>
                  </div>

                  {/* Upgraded Timeline Quick-Access List of Latest Genuinely Modified Masail */}
                  {isRecentQuickOpen && recentlyEditedPreview.length > 0 && (
                    <div
                      data-testid="sidebar-recent-edited-list"
                      className="pr-3 pl-1 py-1 space-y-0.5 border-r border-stone-200/90 mr-3.5 min-w-0"
                    >
                      {recentlyEditedPreview.map((item, idx) => {
                        const isCurrent = !isWorkbenchOpen && currentMasalaId === item.id;
                        const editIso = getEffectiveEditTimestamp(item);
                        const relTime = formatRelativeEditTime(editIso);
                        const exactTime = formatExactArabicDateTime(editIso);
                        const folder = item.folderId ? folderMap.get(item.folderId) : undefined;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onMouseEnter={() => onPrefetchMasala?.(item.id, false)}
                            onPointerDown={() => onPrefetchMasala?.(item.id, true)}
                            onClick={() => onSelectMasala?.(item.id)}
                            title={
                              exactTime
                                ? `${item.title || 'مسألة بدون عنوان'} — آخر تعديل: ${exactTime}`
                                : item.title || 'مسألة بدون عنوان'
                            }
                            className={`group/rec w-full min-w-0 flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-right text-xs transition-colors cursor-pointer ${
                              isCurrent
                                ? 'bg-amber-50/95 text-amber-950 font-bold ring-1 ring-inset ring-amber-200/80'
                                : idx === 0
                                  ? 'bg-stone-100/70 hover:bg-stone-200/60 text-stone-900 font-semibold'
                                  : 'text-stone-600 hover:bg-stone-200/50 hover:text-stone-950 font-medium'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate leading-[1.65] py-0.5">
                                {item.title || 'مسألة بدون عنوان'}
                              </div>
                              {folder && (
                                <div className="text-[10px] font-normal text-stone-400 truncate leading-[1.55]">
                                  {folder.name}
                                </div>
                              )}
                            </div>
                            {relTime && (
                              <span
                                className={`text-[10.5px] font-mono shrink-0 tabular-nums whitespace-nowrap ${
                                  isCurrent
                                    ? 'text-amber-800 font-semibold'
                                    : 'text-stone-400 group-hover/rec:text-stone-600'
                                }`}
                              >
                                {relTime}
                              </span>
                            )}
                          </button>
                        );
                      })}

                      {/* Expandable list toggle + open full view link */}
                      {allRecentlyEdited.length > 4 && (
                        <div className="flex items-center justify-between gap-1 pt-1 px-1">
                          <button
                            id="sidebar-recent-expand-btn"
                            type="button"
                            onClick={toggleRecentExpandedList}
                            aria-expanded={isRecentExpandedList}
                            className="flex items-center gap-1 text-[11px] font-semibold text-stone-600 hover:text-stone-950 hover:bg-stone-200/60 px-1.5 py-0.5 rounded-md transition-colors cursor-pointer"
                          >
                            {isRecentExpandedList ? (
                              <>
                                <ChevronsUp size={12} />
                                <span>إظهار أقل</span>
                              </>
                            ) : (
                              <>
                                <ChevronsDown size={12} />
                                <span>
                                  توسيع القائمة (+{Math.min(8, allRecentlyEdited.length - 4)})
                                </span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => onSelectView('recent')}
                            className="text-[11px] font-medium text-stone-500 hover:text-stone-900 px-1.5 py-0.5 rounded-md hover:bg-stone-200/60 transition-colors cursor-pointer"
                          >
                            الكل ({allRecentlyEdited.length})
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onSelectView(nav.id)}
                  style={{
                    fontSize: `${itemFontSizePx}px`,
                    fontWeight: nav.active ? 700 : fontWeightVal,
                    paddingTop: `${itemPaddingYPx}px`,
                    paddingBottom: `${itemPaddingYPx}px`,
                  }}
                  className={`w-full min-w-0 flex items-center justify-between gap-2 px-2.5 rounded-xl text-right transition-colors cursor-pointer ${
                    nav.active ? nav.activeClass : 'text-stone-700 hover:bg-stone-200/55 hover:text-stone-950'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span className="shrink-0 flex items-center">{nav.icon}</span>
                    <span className="truncate">{nav.label}</span>
                  </span>
                  {showNavCounts && (
                    <span
                      className={`text-[11px] font-mono shrink-0 tabular-nums ${
                        nav.active ? 'text-amber-800 font-semibold' : 'text-stone-400'
                      }`}
                    >
                      {nav.count}
                    </span>
                  )}
                </button>
              )}
            </React.Fragment>
            ));
          })()}
        </div>

        {/* Hierarchical Folders System */}
        <div className="pt-2.5 border-t border-stone-200/80 min-w-0">
          <div
            data-folders-root-header="true"
            onDragOver={handleRootHeaderDragOver}
            onDragLeave={handleRootHeaderDragLeave}
            onDrop={handleRootHeaderDrop}
            title={
              draggedFolderId
                ? 'أفلت المجلد الفرعي هنا لترقيته إلى المستوى الرئيسي'
                : undefined
            }
            className={`flex items-center justify-between gap-1.5 px-2 py-1 mb-1.5 text-xs font-semibold text-stone-600 min-w-0 rounded-lg transition-colors ${
              isDragOverRootHeader
                ? 'bg-amber-100/90 text-amber-950 ring-1 ring-dashed ring-amber-500'
                : ''
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <FolderIcon size={14} className="text-amber-600/85 shrink-0" />
              <span className="truncate">
                {isDragOverRootHeader ? 'أفلت هنا كمجلد رئيسي' : 'الأبواب والمجلدات'}
              </span>
              <span className="text-[11px] font-mono tabular-nums text-stone-400">
                {folders.length}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {settings.showGraphTab !== false && onToggleGraph && (
                <button
                  id="sidebar-open-graph-btn"
                  data-testid="sidebar-open-graph-btn"
                  type="button"
                  onClick={onToggleGraph}
                  aria-pressed={isGraphOpen}
                  aria-label={isGraphOpen ? 'إغلاق خريطة المعرفة والعودة للمحرر' : 'فتح خريطة المعرفة التفاعلية'}
                  title="خريطة المعرفة التفاعلية (عرض شبكة الروابط بين المسائل والمجلدات)"
                  className={`w-6 h-6 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
                    isGraphOpen
                      ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                      : 'text-sky-600 bg-sky-50 hover:bg-sky-100 hover:text-sky-700 border-sky-200/90'
                  }`}
                >
                  <Network size={13.5} />
                </button>
              )}
              <button
                id="sidebar-azkar-btn"
                data-testid="sidebar-azkar-btn"
                type="button"
                onClick={() => setIsAzkarOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={isAzkarOpen}
                aria-label="أذكار الصباح والمساء"
                title="أذكار الصباح والمساء"
                className={`w-6 h-6 inline-flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
                  isAzkarOpen
                    ? 'bg-amber-700 text-white border-amber-700 shadow-xs'
                    : 'text-amber-700 bg-amber-50/90 hover:bg-amber-100 hover:text-amber-900 border-amber-200/90'
                }`}
              >
                <SunMoon size={13.5} />
              </button>
              {/* Lock / Unlock Folder Organization Button (strictly toggles icon only) */}
              <button
                id="sidebar-folder-lock-btn"
                data-testid="sidebar-folder-lock-btn"
                type="button"
                onClick={toggleFoldersLocked}
                aria-pressed={foldersLocked}
                aria-label={foldersLocked ? 'فتح قفل ترتيب المجلدات' : 'قفل ترتيب المجلدات'}
                title={foldersLocked ? 'المجلدات مقفلة عن النقل العرضي — انقر لفتح القفل' : 'قفل ترتيب المجلدات لمنع النقل العرضي'}
                className="p-1 rounded-md text-stone-500 hover:text-stone-900 hover:bg-stone-200/60 transition-colors cursor-pointer shrink-0"
              >
                {foldersLocked ? <Lock size={14} /> : <Unlock size={14} />}
              </button>
              {/* Create Root Folder Button (toggles open/closed) */}
              <button
                id="sidebar-add-folder-btn"
                type="button"
                onClick={() => handleStartCreateFolder(null)}
                aria-expanded={isCreatingFolder && parentFolderForNew === null}
                aria-label={isCreatingFolder && parentFolderForNew === null ? 'إغلاق إنشاء مجلد رئيسي' : 'إنشاء مجلد رئيسي جديد'}
                title={isCreatingFolder && parentFolderForNew === null ? 'إلغاء إنشاء المجلد' : 'إنشاء مجلد رئيسي جديد'}
                className={`p-1 rounded-md transition-colors cursor-pointer shrink-0 ${
                  isCreatingFolder && parentFolderForNew === null
                    ? 'bg-emerald-100 text-emerald-900'
                    : 'text-emerald-700/85 hover:text-emerald-900 hover:bg-emerald-50'
                }`}
              >
                {isCreatingFolder && parentFolderForNew === null ? <X size={15} /> : <FolderPlus size={15} />}
              </button>
            </div>
          </div>

          {/* New Root Folder Creation Card */}
          {isCreatingFolder && parentFolderForNew === null && (
            <FolderCreateCard
              title="إنشاء مجلد رئيسي جديد"
              placeholder="اسم المجلد..."
              value={newFolderName}
              color={newFolderColor}
              onChange={setNewFolderName}
              onColorChange={setNewFolderColor}
              onSubmit={handleFinishCreateFolder}
              onCancel={handleCancelCreateFolder}
            />
          )}

          {/* Recursive Folders Tree */}
          <div className="space-y-0.5">
            {folderTree.length === 0 ? (
              <div className="p-2 text-center text-stone-500 text-xs font-medium">
                لا توجد مجلدات حالياً. انقر على (+) لإنشاء باب.
              </div>
            ) : (
              folderTree.map(rootNode => renderFolderNode(rootNode))
            )}
          </div>
        </div>

        {/* Tags Section */}
        {showTagsBlock && tagsList.length > 0 && (
          <div className="pt-2.5 border-t border-stone-200/80 pb-2">
            <div className="flex items-center justify-between px-2 mb-1.5 text-xs font-semibold text-stone-500">
              <span className="flex items-center gap-1.5">
                <TagIcon size={13.5} className="text-stone-400" />
                <span>الوسوم العلمية</span>
                <span className="text-[11px] font-mono tabular-nums text-stone-400">
                  {tagsList.length}
                </span>
              </span>
            </div>
            <div className="px-1">
              <select
                value={activeView === 'tag' && selectedTag ? selectedTag : ''}
                onChange={(e) => {
                  if (e.target.value) {
                    onSelectView('tag', null, e.target.value);
                  } else {
                    onSelectView('all');
                  }
                }}
                className="w-full text-xs font-medium bg-white border border-stone-200/90 rounded-lg px-2.5 py-1.5 text-stone-800 focus:outline-none focus:ring-1 focus:ring-stone-400 cursor-pointer"
              >
                <option value="">(اختر وسماً لعرض مسائله)</option>
                {tagsList.map(tag => (
                  <option key={tag} value={tag}>
                    #{tag} ({tagCounts[tag]} مسألة)
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>
      {isAzkarOpen && (
        <Suspense fallback={null}>
          <AzkarModal
            isOpen={isAzkarOpen}
            onClose={() => setIsAzkarOpen(false)}
            fontFamily={settings.fontFamily}
            customItems={settings.azkarItems}
            onSaveCustomItems={onSaveAzkarItems}
          />
        </Suspense>
      )}
    </aside>
  );
});
