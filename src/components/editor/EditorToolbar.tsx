import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Editor } from '@tiptap/react';
import {
  Bold,
  Italic,
  Underline as UnderlineIcon,
  Strikethrough,
  Code,
  Highlighter,
  List,
  ListOrdered,
  Quote,
  Undo2,
  Redo2,
  ChevronDownSquare,
  Lightbulb,
  AlertCircle,
  BookOpen,
  Minus,
  Plus,
  CheckCircle2,
  Clock,
  Sparkles,
  Check,
  ChevronDown,
  Compass,
  Bookmark,
  AlignRight,
  AlignCenter,
  AlignLeft,
  AlignJustify,
  Link2,
  RemoveFormatting,
  Search,
  Image as ImageIcon,
  PanelRightOpen,
  Unlink,
  LayoutGrid,
  Eye,
  ArrowUp,
  ArrowDown,
  Headphones,
  Film,
  FolderOpen,
  Loader2,
  History,
  ChevronsUpDown,
  ChevronsDownUp,
  RotateCcw,
  Columns2,
  CheckSquare,
  Table2,
  Trash2,
  Pin,
  Paperclip,
  StickyNote,
} from 'lucide-react';
import {
  DEFAULT_QUICK_INK_COLOR,
  DEFAULT_QUICK_INK_SHORTCUT,
  applyOrToggleQuickInkColor,
  normalizeShortcutSpec,
  sanitizeHexColor,
  sanitizeLinkUrl,
  shortcutFromKeyboardEvent,
} from '../../utils/editorHelpers';
import { formatMediaFileSize } from '../../utils/mediaHelpers';
import { estimateReadingMinutes } from '../../utils/settingsHelpers';
import { buildLinkMentionAttrs } from '../../utils/embedHelpers';
import { vaultService } from '../../services/vaultService';
import { moveActiveBlockOrLine } from './extensions';
import { TOGGLE_HEADING_BASE_PX, summarizeToggleOpenStates } from '../../utils/toggleHelpers';

export const SuperBoldIcon: React.FC<{ size?: number; strokeWidth?: number }> = ({
  size = 15,
  strokeWidth = 2,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M4.5 12h6.5a3.5 3.5 0 0 0 0-7H4.5v7Z" />
    <path d="M4.5 12h7.5a3.75 3.75 0 0 1 0 7.5H4.5V12Z" />
    <path d="M19 4v5" />
    <path d="M16.5 6.5h5" />
  </svg>
);

interface EditorToolbarProps {
  editor: Editor | null;
  saveStatus: 'saved' | 'saving' | 'unsaved';
  lastSavedTime: string | null;
  wordCount: number;
  readingWidth?: 'centered' | 'wide';
  onToggleReadingWidth?: () => void;
  fontSize?: number;
  onFontSizeChange?: (size: number) => void;
  isRoadmapOpen?: boolean;
  onToggleRoadmap?: () => void;
  chapterCount?: number;
  isFootnotesOpen?: boolean;
  onToggleFootnotes?: () => void;
  footnoteCount?: number;
  isDraftOpen?: boolean;
  onToggleDraft?: () => void;
  draftCount?: number;
  isFindOpen?: boolean;
  onToggleFind?: () => void;
  onTriggerImageUpload?: () => void;
  onTriggerAudioUpload?: () => void;
  onTriggerVideoUpload?: () => void;
  onTriggerExternalFileInsert?: () => void;
  onInsertExistingMedia?: (item: {
    kind: 'audio' | 'video';
    url: string;
    filename: string;
    title: string;
    size: number;
    mimeType: string;
  }) => void;
  onManualSave?: () => void;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  externalLinkTrigger?: number;
  isFocusMode?: boolean;
  onToggleFocusMode?: () => void;
  readingViewMode?: 'document' | 'grid';
  onToggleReadingViewMode?: () => void;
  showWordCount?: boolean;
  showReadingTimeEstimate?: boolean;
  showLineMoveArrows?: boolean;
  newToggleDefaultOpen?: boolean;
  onOpenBackupHistory?: () => void;
  snapshotCount?: number;
  onQuickSaveSnapshot?: () => void;
  isAiDrawerOpen?: boolean;
  onToggleAiDrawer?: () => void;
  isSplitViewOpen?: boolean;
  onToggleSplitView?: () => void;
  onTriggerQuranVerseInsert?: () => void;
  paneId?: string;
  quickInkColor?: string;
  quickInkShortcut?: string;
  onUpdateQuickInkColor?: (color: string) => void;
  onUpdateQuickInkShortcut?: (shortcut: string) => void;
  compactMode?: boolean;
}

// Chromatically organized scholarly ink palette anchored with exact MS Word primary colors
export const SCHOLARLY_COLOR_GROUPS = [
  {
    title: 'الألوان الأساسية',
    colors: [
      { name: 'أحمر وورد', color: '#C00000' },
      { name: 'بنفسجي وورد', color: '#7030A0' },
      { name: 'برتقالي وورد', color: '#ED7D31' },
      { name: 'فحمي أساسي', color: '#1E2022' },
      { name: 'أزرق حبري', color: '#1E4E8C' },
    ],
  },
  {
    title: 'ألوان إضافية',
    colors: [
      { name: 'أخضر زمردي', color: '#157347' },
      { name: 'بني جوزي', color: '#6E3B1B' },
      { name: 'رمادي وقور', color: '#57534E' },
      { name: 'كحلي ملكي', color: '#1B365D' },
      { name: 'سماوي حبري', color: '#0369A1' },
    ],
  },
];

// Curated 2 × 5 ink palette for the quick selection bubble menu
export const SCHOLARLY_BUBBLE_INK_COLORS = [
  { name: 'أحمر وورد', color: '#C00000' },
  { name: 'بنفسجي وورد', color: '#7030A0' },
  { name: 'برتقالي وورد', color: '#ED7D31' },
  { name: 'فحمي أساسي', color: '#1E2022' },
  { name: 'أزرق حبري', color: '#1E4E8C' },
  { name: 'أخضر زمردي', color: '#157347' },
  { name: 'بني جوزي', color: '#6E3B1B' },
  { name: 'رمادي وقور', color: '#57534E' },
  { name: 'كحلي ملكي', color: '#1B365D' },
  { name: 'سماوي حبري', color: '#0369A1' },
];

// Balanced 3 × 3 scholarly highlight swatch palette
export const SCHOLARLY_HIGHLIGHT_COLORS = [
  { name: 'أصفر مشرق (تمييز رئيسي)', shortLabel: 'رئيسي', color: '#FEF08A' },
  { name: 'أخضر ناعم (شاهد / إجماع)', shortLabel: 'شاهد', color: '#BBF7D0' },
  { name: 'سماوي رائق (موضع الشاهد)', shortLabel: 'موضع', color: '#BAE6FD' },
  { name: 'مرجاني خفيف (تنبيه لطيف)', shortLabel: 'تنبيه', color: '#FECDD3' },
  { name: 'سيبيا كلاسيكي (تراثي)', shortLabel: 'تراثي', color: '#FDE68A' },
  { name: 'بنفسجي هادئ (نقل غريب)', shortLabel: 'نقل', color: '#E9D5FF' },
  { name: 'فيروزي هادئ (ترجيح)', shortLabel: 'ترجيح', color: '#CCFBF1' },
  { name: 'برتقالي مشمس (أصل المسألة)', shortLabel: 'أصل', color: '#FED7AA' },
  { name: 'رمادي توثيقي (قيد جانبي)', shortLabel: 'قيد', color: '#E2E8F0' },
];

export const HEADING_LEVEL_OPTIONS = [
  {
    level: 0,
    tag: 'P',
    shortLabel: 'فقرة',
    label: 'نص عادي (فقرة)',
    previewClass: 'text-sm font-normal text-stone-800',
    desc: 'الفقرة العادية لتدوين المتن',
  },
  {
    level: 1,
    tag: 'H1',
    shortLabel: 'فصل H1',
    label: 'فصل رئيسي كبير',
    previewClass: 'text-lg font-bold text-stone-950 font-serif',
    desc: 'لأبواب الكتب والفصول الكبرى',
  },
  {
    level: 2,
    tag: 'H2',
    shortLabel: 'فصل H2',
    label: 'عنوان فصل',
    previewClass: 'text-base font-bold text-stone-900 font-serif',
    desc: 'للمباحث والمسائل الأساسية',
  },
  {
    level: 3,
    tag: 'H3',
    shortLabel: 'مبحث H3',
    label: 'عنوان مبحث',
    previewClass: 'text-[15px] font-bold text-stone-800 font-serif',
    desc: 'للمطالب والتقسيمات التحقيقية',
  },
  {
    level: 4,
    tag: 'H4',
    shortLabel: 'مطلب H4',
    label: 'عنوان مطلب',
    previewClass: 'text-sm font-bold text-stone-800',
    desc: 'للفروع والأوجه والمسائل الفرعية',
  },
  {
    level: 5,
    tag: 'H5',
    shortLabel: 'فرع H5',
    label: 'عنوان فرع',
    previewClass: 'text-xs font-bold text-amber-900',
    desc: 'للتفريعات والضوابط الدقيقة',
  },
  {
    level: 6,
    tag: 'H6',
    shortLabel: 'فرعية H6',
    label: 'مسألة فرعية دقيقة',
    previewClass: 'text-xs font-semibold text-amber-800',
    desc: 'للتنبيهات والفوائد الصغرى',
  },
];

export const LINE_FONT_SIZE_OPTIONS = [
  { size: '12px', label: '12px - دقيق جداً (حواشي وهوامش)', preview: 'text-xs' },
  { size: '14px', label: '14px - صغير (تعليق وإسناد)', preview: 'text-xs' },
  { size: '16px', label: '16px - متوسط (شرح فرعي)', preview: 'text-sm' },
  { size: '18px', label: '18px - قياسي (متن أساسي)', preview: 'text-base font-medium' },
  { size: '20px', label: '20px - مكبر مريح', preview: 'text-lg font-medium' },
  { size: '22px', label: '22px - بارز للمسائل', preview: 'text-lg font-semibold' },
  { size: '26px', label: '26px - كبير (شاهد واستدلال)', preview: 'text-xl font-bold' },
  { size: '30px', label: '30px - كبير جداً', preview: 'text-2xl font-bold' },
  { size: '36px', label: '36px - عنوان عريض', preview: 'text-3xl font-extrabold' },
  { size: '42px', label: '42px - ضخم (مانشيت)', preview: 'text-4xl font-black' },
];

// Unified restrained toolbar visual tokens (60-30-10 neutral stone chrome + warm ink accents)
const ICON_BTN_BASE =
  'h-7 w-7 inline-flex items-center justify-center rounded-md transition-colors duration-150 cursor-pointer shrink-0';
const ICON_BTN_IDLE = 'text-stone-600 hover:text-stone-950 hover:bg-stone-100';
const ICON_BTN_ACTIVE = 'bg-amber-50 text-amber-950 ring-1 ring-inset ring-amber-300/80';

const TOP_BTN_BASE =
  'h-6.5 inline-flex items-center gap-1.5 px-2 rounded-md text-[11.5px] font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer';
const TOP_BTN_IDLE = 'text-stone-600 hover:text-stone-950 hover:bg-stone-200/65';
const TOP_BTN_ACTIVE = 'bg-stone-900 text-white shadow-2xs';

const DIVIDER = 'w-px h-4 bg-stone-200/90 mx-1 shrink-0';
const GROUP_CLS =
  'flex items-center gap-0.5 pl-2 ml-1 border-l border-stone-200/80 shrink-0';

const POPOVER_CARD =
  'absolute top-full mt-1.5 bg-white border border-stone-200/90 rounded-xl shadow-xl shadow-stone-900/10 z-40 text-right modal-enter';

type PopoverAlign = 'right' | 'left';

function computeSafePopoverAlign(
  triggerEl: HTMLElement | null,
  popoverWidthPx: number,
  preferred: PopoverAlign = 'right'
): PopoverAlign {
  if (!triggerEl || typeof window === 'undefined') return preferred;
  const rect = triggerEl.getBoundingClientRect();
  const margin = 12;
  const fitsRightAnchored = rect.right - popoverWidthPx >= margin;
  const fitsLeftAnchored = rect.left + popoverWidthPx <= window.innerWidth - margin;

  if (preferred === 'right') {
    if (fitsRightAnchored) return 'right';
    if (fitsLeftAnchored) return 'left';
    return rect.left > window.innerWidth - rect.right ? 'right' : 'left';
  }
  if (fitsLeftAnchored) return 'left';
  if (fitsRightAnchored) return 'right';
  return rect.left > window.innerWidth - rect.right ? 'right' : 'left';
}

export const EditorToolbar: React.FC<EditorToolbarProps> = ({
  editor,
  saveStatus,
  lastSavedTime,
  wordCount,
  fontSize = 19,
  onFontSizeChange,
  isRoadmapOpen,
  onToggleRoadmap,
  chapterCount = 0,
  isFootnotesOpen = false,
  onToggleFootnotes,
  footnoteCount = 0,
  isDraftOpen = false,
  onToggleDraft,
  draftCount = 0,
  isFindOpen = false,
  onToggleFind,
  onTriggerImageUpload,
  onTriggerAudioUpload,
  onTriggerVideoUpload,
  onTriggerExternalFileInsert,
  onInsertExistingMedia,
  onManualSave,
  isSidebarOpen = true,
  onToggleSidebar,
  externalLinkTrigger = 0,
  isFocusMode = false,
  onToggleFocusMode,
  readingViewMode = 'document',
  onToggleReadingViewMode,
  showWordCount = true,
  showReadingTimeEstimate = false,
  showLineMoveArrows = true,
  newToggleDefaultOpen = true,
  onOpenBackupHistory,
  snapshotCount = 0,
  onQuickSaveSnapshot,
  isAiDrawerOpen = false,
  onToggleAiDrawer,
  isSplitViewOpen = false,
  onToggleSplitView,
  onTriggerQuranVerseInsert,
  paneId = 'primary',
  quickInkColor = DEFAULT_QUICK_INK_COLOR,
  quickInkShortcut = DEFAULT_QUICK_INK_SHORTCUT,
  onUpdateQuickInkColor,
  onUpdateQuickInkShortcut,
  compactMode = false,
}) => {
  const safeQuickInkColor = sanitizeHexColor(quickInkColor, DEFAULT_QUICK_INK_COLOR);
  const safeQuickInkShortcut = normalizeShortcutSpec(
    quickInkShortcut,
    DEFAULT_QUICK_INK_SHORTCUT
  );
  // Re-render toolbar on cursor moves, and track docTick separately for doc-wide summaries
  const [, setSelectionTick] = useState(0);
  const [docTick, setDocTick] = useState(0);

  const [showStyleMenu, setShowStyleMenu] = useState(false);
  const [showFontSizeMenu, setShowFontSizeMenu] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [showHighlightPicker, setShowHighlightPicker] = useState(false);
  const [showBlocksMenu, setShowBlocksMenu] = useState(false);
  const [showTablePicker, setShowTablePicker] = useState(false);
  const [hoveredTableCell, setHoveredTableCell] = useState<{ rows: number; cols: number } | null>(null);
  const [customTableRows, setCustomTableRows] = useState<number>(3);
  const [customTableCols, setCustomTableCols] = useState<number>(3);
  const [tableWithHeader, setTableWithHeader] = useState<boolean>(true);
  const [showAlignMenu, setShowAlignMenu] = useState(false);
  const [showLinkPopover, setShowLinkPopover] = useState(false);
  const [showMediaMenu, setShowMediaMenu] = useState(false);
  const [showMoreFormatMenu, setShowMoreFormatMenu] = useState(false);
  const [showCompactInsertMenu, setShowCompactInsertMenu] = useState(false);
  const [popoverAligns, setPopoverAligns] = useState<Record<string, PopoverAlign>>({});
  const [hoveredColorName, setHoveredColorName] = useState<string | null>(null);
  const [hoveredHighlightName, setHoveredHighlightName] = useState<string | null>(null);
  const [vaultMediaFiles, setVaultMediaFiles] = useState<
    Array<{
      filename: string;
      title: string;
      url: string;
      kind: 'audio' | 'video';
      mimeType: string;
      size: number;
      modifiedAt: string;
    }>
  >([]);
  const [loadingVaultMedia, setLoadingVaultMedia] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [linkLabelInput, setLinkLabelInput] = useState('');
  const [linkInsertMode, setLinkInsertMode] = useState<'chip' | 'text'>('chip');
  const [linkError, setLinkError] = useState('');
  const [customColor, setCustomColor] = useState('#C00000');
  const [lastTextColor, setLastTextColor] = useState<string>(() => {
    try {
      return localStorage.getItem('aljami_last_text_color') || '#C00000';
    } catch {
      return '#C00000';
    }
  });
  const [lastHighlightColor, setLastHighlightColor] = useState<string>(() => {
    try {
      return localStorage.getItem('aljami_last_highlight_color') || '#FEF08A';
    } catch {
      return '#FEF08A';
    }
  });
  const rememberTextColor = (color: string) => {
    setLastTextColor(color);
    try {
      localStorage.setItem('aljami_last_text_color', color);
    } catch {
      // ignore
    }
  };
  const rememberHighlightColor = (color: string) => {
    setLastHighlightColor(color);
    try {
      localStorage.setItem('aljami_last_highlight_color', color);
    } catch {
      // ignore
    }
  };
  const [isPinningQuickInk, setIsPinningQuickInk] = useState(false);
  const [isRecordingQuickShortcut, setIsRecordingQuickShortcut] = useState(false);

  const styleRef = useRef<HTMLDivElement>(null);
  const fontSizeRef = useRef<HTMLDivElement>(null);
  const colorRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const blocksRef = useRef<HTMLDivElement>(null);
  const alignRef = useRef<HTMLDivElement>(null);
  const linkRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<HTMLDivElement>(null);
  const moreFormatRef = useRef<HTMLDivElement>(null);
  const compactInsertRef = useRef<HTMLDivElement>(null);

  const closeAllMenus = (except?: string) => {
    if (except !== 'style') setShowStyleMenu(false);
    if (except !== 'fontSize') setShowFontSizeMenu(false);
    if (except !== 'color') {
      setShowColorPicker(false);
      setIsPinningQuickInk(false);
      setIsRecordingQuickShortcut(false);
      setHoveredColorName(null);
    }
    if (except !== 'highlight') {
      setShowHighlightPicker(false);
      setHoveredHighlightName(null);
    }
    if (except !== 'blocks') {
      setShowBlocksMenu(false);
      setShowTablePicker(false);
      setHoveredTableCell(null);
    }
    if (except !== 'align') setShowAlignMenu(false);
    if (except !== 'link') setShowLinkPopover(false);
    if (except !== 'media') setShowMediaMenu(false);
    if (except !== 'moreFormat') setShowMoreFormatMenu(false);
    if (except !== 'compactInsert') setShowCompactInsertMenu(false);
  };

  const updatePopoverAlign = (
    key: string,
    ref: React.RefObject<HTMLDivElement | null>,
    widthPx: number,
    preferred: PopoverAlign = 'right'
  ) => {
    const next = computeSafePopoverAlign(ref.current, widthPx, preferred);
    setPopoverAligns((prev) => (prev[key] === next ? prev : { ...prev, [key]: next }));
  };

  const getAlignClass = (key: string, fallback: PopoverAlign = 'right') =>
    (popoverAligns[key] || fallback) === 'left' ? 'left-0' : 'right-0';

  const handleToggleMediaMenu = async () => {
    const nextOpen = !showMediaMenu;
    closeAllMenus('media');
    if (nextOpen) updatePopoverAlign('media', mediaRef, 288, 'left');
    setShowMediaMenu(nextOpen);
    if (nextOpen) {
      setLoadingVaultMedia(true);
      try {
        const files = await vaultService.listVaultMediaFiles();
        setVaultMediaFiles(files);
      } catch {
        setVaultMediaFiles([]);
      } finally {
        setLoadingVaultMedia(false);
      }
    }
  };

  // Subscribe to TipTap cursor movement & edits coalesced via rAF, deferring during mouse-drag selection
  useEffect(() => {
    if (!editor) return;
    let rafId: number | null = null;
    let docTickTimer: number | null = null;
    let isPointerSelecting = false;
    let pendingAfterDrag = false;

    const flushTick = (docChanged: boolean) => {
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          setSelectionTick((n) => (n + 1) % 1000000);
        });
      }
      if (docChanged) {
        if (docTickTimer !== null) window.clearTimeout(docTickTimer);
        docTickTimer = window.setTimeout(() => {
          docTickTimer = null;
          setDocTick((n) => (n + 1) % 1000000);
        }, 180);
      }
    };

    const sync = (evt?: { transaction?: { docChanged?: boolean; selectionSet?: boolean } }) => {
      if (evt?.transaction && !evt.transaction.docChanged && !evt.transaction.selectionSet) {
        return;
      }
      const docChanged = Boolean(evt?.transaction?.docChanged);
      if (isPointerSelecting) {
        pendingAfterDrag = true;
        return;
      }
      flushTick(docChanged);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && editor.view?.dom?.contains(e.target as Node)) {
        isPointerSelecting = true;
      }
    };

    const onMouseUp = () => {
      if (isPointerSelecting) {
        isPointerSelecting = false;
        if (pendingAfterDrag) {
          pendingAfterDrag = false;
          flushTick(true);
        }
      }
    };

    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mouseup', onMouseUp, true);
    editor.on('selectionUpdate', sync);
    editor.on('transaction', sync);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (docTickTimer !== null) window.clearTimeout(docTickTimer);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mouseup', onMouseUp, true);
      editor.off('selectionUpdate', sync);
      editor.off('transaction', sync);
    };
  }, [editor]);

  const initLinkPopoverFields = () => {
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    const selected = !empty ? editor.state.doc.textBetween(from, to, ' ').trim() : '';
    const existingHref = (editor.getAttributes('link').href as string) || '';
    const looksLikeUrl = /^(?:https?:\/\/|www\.)/i.test(selected);
    setLinkUrlInput(existingHref || (looksLikeUrl ? selected : ''));
    setLinkLabelInput(!looksLikeUrl && selected ? selected : '');
    setLinkInsertMode(empty || looksLikeUrl ? 'chip' : 'text');
    setLinkError('');
  };

  // Open link popover when triggered from Slash menu (`/link`) or Ctrl+K
  useEffect(() => {
    if (externalLinkTrigger > 0 && editor) {
      closeAllMenus('link');
      initLinkPopoverFields();
      setShowLinkPopover(true);
    }
  }, [externalLinkTrigger, editor]);

  const hasAnyOpenMenuRef = useRef(false);
  hasAnyOpenMenuRef.current =
    showStyleMenu ||
    showFontSizeMenu ||
    showColorPicker ||
    showHighlightPicker ||
    showBlocksMenu ||
    showTablePicker ||
    showAlignMenu ||
    showLinkPopover ||
    showMediaMenu ||
    showMoreFormatMenu ||
    showCompactInsertMenu;

  // Close dropdowns on click outside or Escape key
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (styleRef.current && !styleRef.current.contains(target)) setShowStyleMenu(false);
      if (fontSizeRef.current && !fontSizeRef.current.contains(target)) setShowFontSizeMenu(false);
      if (colorRef.current && !colorRef.current.contains(target)) {
        setShowColorPicker(false);
        setHoveredColorName(null);
      }
      if (highlightRef.current && !highlightRef.current.contains(target)) {
        setShowHighlightPicker(false);
        setHoveredHighlightName(null);
      }
      if (blocksRef.current && !blocksRef.current.contains(target)) setShowBlocksMenu(false);
      if (alignRef.current && !alignRef.current.contains(target)) setShowAlignMenu(false);
      if (linkRef.current && !linkRef.current.contains(target)) setShowLinkPopover(false);
      if (mediaRef.current && !mediaRef.current.contains(target)) setShowMediaMenu(false);
      if (moreFormatRef.current && !moreFormatRef.current.contains(target)) setShowMoreFormatMenu(false);
      if (compactInsertRef.current && !compactInsertRef.current.contains(target)) setShowCompactInsertMenu(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && hasAnyOpenMenuRef.current) {
        e.preventDefault();
        closeAllMenus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const toggleSummary = useMemo(
    () =>
      editor?.state?.doc
        ? summarizeToggleOpenStates(editor.state.doc)
        : { total: 0, openCount: 0, allOpen: true, nextOpen: false },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor, docTick]
  );

  if (!editor) return null;

  const handleInsertFootnote = () => {
    const id = `fn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    editor
      .chain()
      .focus()
      .insertContent({
        type: 'footnote',
        attrs: { id, note: '' },
      })
      .run();
    window.dispatchEvent(
      new CustomEvent('jami-open-footnotes', { detail: { focusId: id, paneId } })
    );
  };

  const handleInsertToggle = () => {
    editor.chain().focus().insertToggleBlock({ title: '', open: newToggleDefaultOpen }).run();
  };

  const handleToggleAllToggles = () => {
    if (!editor || editor.isDestroyed || toggleSummary.total === 0) return;
    const nextOpen = toggleSummary.nextOpen;
    const scrollEl = editor.view?.dom?.closest?.('.reading-layout-root') as HTMLElement | null;
    const savedTop = scrollEl ? scrollEl.scrollTop : null;

    const { tr, doc } = editor.state;
    let changed = false;
    doc.descendants((node, pos) => {
      if (node.type.name === 'toggle' && (node.attrs.open !== false) !== nextOpen) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, open: nextOpen });
        changed = true;
      }
      return true;
    });

    if (changed) {
      tr.setMeta('preserveUpdatedAt', true);
      editor.view.dispatch(tr);
      if (scrollEl && savedTop !== null) {
        scrollEl.scrollTop = savedTop;
        requestAnimationFrame(() => {
          if (scrollEl) scrollEl.scrollTop = savedTop;
        });
      }
    }
  };

  const isInsideToggleTitle = editor.isActive('toggleTitle');
  const activeToggleTitleLevel: number = isInsideToggleTitle
    ? Number(editor.getAttributes('toggleTitle')?.level || 0)
    : 0;

  const getCurrentTextFontSize = (): string => {
    const attrs = editor.getAttributes('textStyle');
    if (attrs?.fontSize) return attrs.fontSize;
    if (isInsideToggleTitle && activeToggleTitleLevel >= 1 && activeToggleTitleLevel <= 6) {
      return `${TOGGLE_HEADING_BASE_PX[activeToggleTitleLevel]}px`;
    }
    return `${fontSize || 18}px`;
  };

  const currentFontSizeNumeric = parseInt(getCurrentTextFontSize(), 10) || fontSize || 18;
  const hasExplicitLineFontSize = Boolean(editor.getAttributes('textStyle')?.fontSize);

  const handleApplyLineFontSize = (sizeStr: string | null) => {
    if (sizeStr) {
      editor.chain().focus().setFontSize(sizeStr).run();
    } else {
      editor.chain().focus().unsetFontSize().run();
    }
    setShowFontSizeMenu(false);
  };

  const handleStepLineFontSize = (delta: number) => {
    const nextNum = Math.max(10, Math.min(64, currentFontSizeNumeric + delta));
    handleApplyLineFontSize(`${nextNum}px`);
  };

  const getActiveHeadingLevel = (): number => {
    if (isInsideToggleTitle) return activeToggleTitleLevel;
    for (let l = 1; l <= 6; l++) {
      if (editor.isActive('heading', { level: l as any })) return l;
    }
    return 0;
  };

  const activeHeadingLevel = getActiveHeadingLevel();
  const activeHeadingOption =
    HEADING_LEVEL_OPTIONS.find((opt) => opt.level === activeHeadingLevel) || HEADING_LEVEL_OPTIONS[0];

  const handleApplyStyle = (level: number) => {
    if (editor.isActive('toggleTitle')) {
      editor.chain().focus().setToggleTitleLevel(level as 0 | 1 | 2 | 3 | 4 | 5 | 6).run();
      setShowStyleMenu(false);
      return;
    }
    if (level === 0) {
      editor.chain().focus().setParagraph().run();
    } else {
      editor.chain().focus().toggleHeading({ level: level as any }).run();
    }
    setShowStyleMenu(false);
  };

  const activeBlockAttrs = isInsideToggleTitle
    ? editor.getAttributes('toggleTitle')
    : editor.isActive('heading')
      ? editor.getAttributes('heading')
      : editor.getAttributes('paragraph');
  const currentAlign: string = activeBlockAttrs?.textAlign || 'right';
  const currentDir: 'rtl' | 'ltr' = activeBlockAttrs?.dir === 'ltr' ? 'ltr' : 'rtl';
  const isLinkActive = editor.isActive('link');

  const activeInkColor: string | undefined = editor.getAttributes('textStyle')?.color;
  const activeHighlightColor: string | undefined = editor.getAttributes('highlight')?.color;

  const activeInkName = useMemo(() => {
    if (!activeInkColor) return 'فحمي داكن (افتراضي)';
    for (const group of SCHOLARLY_COLOR_GROUPS) {
      const match = group.colors.find((c) => c.color.toLowerCase() === activeInkColor.toLowerCase());
      if (match) return match.name;
    }
    return activeInkColor.toUpperCase();
  }, [activeInkColor]);

  const activeHighlightName = useMemo(() => {
    if (!activeHighlightColor) return 'اختر لون التظليل';
    const match = SCHOLARLY_HIGHLIGHT_COLORS.find(
      (c) => c.color.toLowerCase() === activeHighlightColor.toLowerCase()
    );
    return match ? match.name : activeHighlightColor.toUpperCase();
  }, [activeHighlightColor]);

  const handleOpenLinkPopover = () => {
    closeAllMenus('link');
    updatePopoverAlign('link', linkRef, 304, 'left');
    initLinkPopoverFields();
    setShowLinkPopover((p) => !p);
  };

  const handleSaveLink = (e?: React.FormEvent) => {
    e?.preventDefault();
    const safe = sanitizeLinkUrl(linkUrlInput);
    if (!safe) {
      setLinkError('أدخل رابطاً صالحاً (مثل: https://shamela.ws)');
      return;
    }

    if (linkInsertMode === 'chip') {
      const mentionAttrs = buildLinkMentionAttrs(safe, linkLabelInput);
      if (mentionAttrs) {
        const { from, to, empty } = editor.state.selection;
        const chain = editor.chain().focus();
        if (!empty) {
          chain.deleteRange({ from, to });
        }
        chain
          .insertContent([
            { type: 'linkMention', attrs: mentionAttrs },
            { type: 'text', text: ' ' },
          ])
          .run();
      }
      setShowLinkPopover(false);
      setLinkError('');
      return;
    }

    const customText = linkLabelInput.trim();
    if (editor.state.selection.empty) {
      const displayText = customText || buildLinkMentionAttrs(safe)?.title || safe;
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'text',
          text: displayText,
          marks: [{ type: 'link', attrs: { href: safe } }],
        })
        .run();
    } else if (customText) {
      const { from, to } = editor.state.selection;
      editor
        .chain()
        .focus()
        .deleteRange({ from, to })
        .insertContent({
          type: 'text',
          text: customText,
          marks: [{ type: 'link', attrs: { href: safe } }],
        })
        .run();
    } else {
      editor.chain().focus().setScholarlyLink(safe).run();
    }
    setShowLinkPopover(false);
    setLinkError('');
  };

  const handleClearFormatting = () => {
    if (editor.isActive('toggleTitle')) {
      editor
        .chain()
        .focus()
        .unsetAllMarks()
        .setToggleTitleLevel(0)
        .setTextAlign(null)
        .setTextDir(null)
        .run();
      return;
    }
    editor
      .chain()
      .focus()
      .unsetAllMarks()
      .setParagraph()
      .setTextAlign(null)
      .setTextDir(null)
      .run();
  };

  return (
    <div
      id="editor-sticky-toolbar"
      className="sticky top-0 z-30 w-full bg-[#F5EFE4]/95 backdrop-blur-md border-b border-[#DDD3C3] select-none"
    >
      {/* ─── ROW 1: Document Context, Panels, Reading View & Status ─── */}
      <div
        className={`bg-[#EFE8DB] border-b border-[#DDD3C3]/80 px-3 md:px-4 py-0.5 flex items-center justify-between gap-2 ${
          isSplitViewOpen ? 'h-8 flex-nowrap overflow-x-auto no-scrollbar' : 'min-h-7.5 flex-wrap'
        }`}
      >
        {/* Right (RTL Start): Sidebar restore + Document Panels + View Modes */}
        <div className={`flex items-center gap-1 ${isSplitViewOpen ? 'flex-nowrap shrink-0' : 'flex-wrap'}`}>
          {!isSidebarOpen && onToggleSidebar && (
            <>
              <button
                type="button"
                onClick={onToggleSidebar}
                title="إظهار الشريط الجانبي (Ctrl+\)"
                aria-label="إظهار الشريط الجانبي"
                className="h-6.5 w-7 inline-flex items-center justify-center rounded-md text-stone-700 hover:text-stone-950 hover:bg-stone-200/70 transition-colors cursor-pointer shrink-0"
              >
                <PanelRightOpen size={15} />
              </button>
              <span className={DIVIDER} aria-hidden="true" />
            </>
          )}

          {/* Document Navigation Panels */}
          {onToggleRoadmap && (
            <button
              type="button"
              onClick={onToggleRoadmap}
              aria-pressed={isRoadmapOpen}
              title="فتح خريطة الفصول والمباحث والانتقال السريع"
              className={`${TOP_BTN_BASE} ${isRoadmapOpen ? TOP_BTN_ACTIVE : TOP_BTN_IDLE}`}
            >
              <Compass size={13.5} className={isRoadmapOpen ? 'text-emerald-300' : 'text-emerald-700'} />
              <span>الفصول</span>
              {chapterCount > 0 && (
                <span
                  className={`text-[10px] font-mono font-bold tabular-nums px-1 py-px rounded ${
                    isRoadmapOpen
                      ? 'bg-white/15 text-emerald-200'
                      : 'bg-emerald-50 text-emerald-800 border border-emerald-200/70'
                  }`}
                >
                  {chapterCount}
                </span>
              )}
            </button>
          )}

          {onToggleFootnotes && (
            <button
              type="button"
              onClick={onToggleFootnotes}
              aria-pressed={isFootnotesOpen}
              title="فتح لوحة الحواشي والهوامش العلمية وتوثيق المراجع"
              className={`${TOP_BTN_BASE} ${isFootnotesOpen ? TOP_BTN_ACTIVE : TOP_BTN_IDLE}`}
            >
              <Bookmark size={13.5} className={isFootnotesOpen ? 'text-indigo-300' : 'text-indigo-600'} />
              <span>الحواشي</span>
              {footnoteCount > 0 && (
                <span
                  className={`text-[10px] font-mono font-bold tabular-nums px-1 py-px rounded ${
                    isFootnotesOpen
                      ? 'bg-white/15 text-indigo-200'
                      : 'bg-indigo-50 text-indigo-800 border border-indigo-200/70'
                  }`}
                >
                  {footnoteCount}
                </span>
              )}
            </button>
          )}

          {onToggleDraft && (
            <button
              type="button"
              onClick={onToggleDraft}
              aria-pressed={isDraftOpen}
              data-testid="toolbar-draft-btn"
              title="فتح ورقة المسودة الحرة بجانب المسألة (Ctrl+Shift+D)"
              className={`${TOP_BTN_BASE} ${isDraftOpen ? TOP_BTN_ACTIVE : TOP_BTN_IDLE}`}
            >
              <StickyNote
                size={13.5}
                className={isDraftOpen ? 'text-amber-300' : 'text-amber-700'}
              />
              <span>مسودة</span>
            </button>
          )}

          {(onToggleReadingViewMode || onToggleFocusMode || toggleSummary.total > 0) && (
            <span className={DIVIDER} aria-hidden="true" />
          )}

          {/* Reading & Layout Modes */}
          {onToggleReadingViewMode && (
            <button
              type="button"
              onClick={onToggleReadingViewMode}
              aria-pressed={readingViewMode === 'grid'}
              title={
                readingViewMode === 'grid'
                  ? 'العودة إلى عرض المستند الكامل'
                  : 'عرض المسائل والأقسام في شبكة بطاقات متجاوبة'
              }
              className={`${TOP_BTN_BASE} ${
                readingViewMode === 'grid' ? TOP_BTN_ACTIVE : TOP_BTN_IDLE
              }`}
            >
              <LayoutGrid
                size={13.5}
                className={readingViewMode === 'grid' ? 'text-sky-300' : 'text-sky-700/80'}
              />
              <span>الشبكة</span>
            </button>
          )}

          {onToggleFocusMode && (
            <button
              type="button"
              data-testid="toolbar-focus-reading-btn"
              onClick={onToggleFocusMode}
              aria-pressed={isFocusMode}
              title="تفعيل وضع القراءة المريحة والمطالعة المطبوعة (Esc للخروج)"
              className={`${TOP_BTN_BASE} ${isFocusMode ? TOP_BTN_ACTIVE : TOP_BTN_IDLE}`}
            >
              <Eye size={13.5} className={isFocusMode ? 'text-teal-300' : 'text-teal-700/80'} />
              <span>القراءة المريحة</span>
            </button>
          )}

          {onToggleSplitView && (
            <button
              type="button"
              data-testid="toolbar-split-view-btn"
              onClick={onToggleSplitView}
              aria-pressed={isSplitViewOpen}
              title={isSplitViewOpen ? 'إغلاق العرض المنقسم' : 'فتح مسألة مرجعية في عرض منقسم جانبي'}
              className={`${TOP_BTN_BASE} ${isSplitViewOpen ? TOP_BTN_ACTIVE : TOP_BTN_IDLE}`}
            >
              <Columns2
                size={13.5}
                className={isSplitViewOpen ? 'text-amber-300' : 'text-amber-700/85'}
              />
              <span>عرض منقسم</span>
            </button>
          )}

          {toggleSummary.total > 0 && (
            <button
              id="toolbar-toggle-all-btn"
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleToggleAllToggles}
              title={
                toggleSummary.nextOpen
                  ? `فتح جميع القوائم المطوية (${toggleSummary.total})`
                  : `طي جميع القوائم المطوية (${toggleSummary.total})`
              }
              aria-label={
                toggleSummary.nextOpen
                  ? `فتح جميع القوائم المطوية (${toggleSummary.total})`
                  : `طي جميع القوائم المطوية (${toggleSummary.total})`
              }
              className={`${TOP_BTN_BASE} ${TOP_BTN_IDLE} px-1.5`}
            >
              {toggleSummary.nextOpen ? (
                <ChevronsUpDown size={13.5} className="text-stone-500" />
              ) : (
                <ChevronsDownUp size={13.5} className="text-stone-500" />
              )}
              <span className="hidden xl:inline text-[11px] font-medium">
                {toggleSummary.nextOpen ? 'فتح المطويات' : 'طي المطويات'}
              </span>
            </button>
          )}
        </div>

        {/* Left (RTL End): Quiet Word Count + Page Zoom Scale + AI Copilot + Backups + Save */}
        <div className="flex items-center gap-1.5 text-xs">
          {(showWordCount || showReadingTimeEstimate) && (
            <div
              id="toolbar-word-count"
              className="hidden lg:flex items-center gap-1.5 font-mono text-[11px] text-stone-400 tabular-nums whitespace-nowrap"
            >
              {showWordCount && <span>{wordCount} كلمة</span>}
              {showReadingTimeEstimate && wordCount > 0 && (
                <span>
                  {showWordCount ? '· ' : ''}~{estimateReadingMinutes(wordCount)} د قراءة
                </span>
              )}
            </div>
          )}

          {onFontSizeChange && (
            <>
              {(showWordCount || showReadingTimeEstimate) && (
                <span className="hidden lg:inline-block w-px h-3.5 bg-stone-200/90" aria-hidden="true" />
              )}
              <div
                className="hidden md:flex items-center gap-1 text-[11px] text-stone-500"
                title="حجم خط الورقة للقراءة ككل"
              >
                <span className="hidden xl:inline text-[10.5px] text-stone-400 font-medium whitespace-nowrap">
                  خط الورقة
                </span>
                <div className="flex items-center rounded-md border border-stone-200/90 bg-white overflow-hidden h-6">
                  <button
                    type="button"
                    onClick={() => onFontSizeChange(Math.max(14, fontSize - 2))}
                    title="تصغير خط الورقة ككل"
                    aria-label="تصغير خط الورقة"
                    className="h-full px-1.5 text-stone-500 hover:text-stone-950 hover:bg-stone-100 transition-colors cursor-pointer"
                  >
                    <Minus size={11} />
                  </button>
                  <span className="px-1.5 text-[11px] font-mono font-semibold text-stone-700 tabular-nums border-x border-stone-200/70 leading-none">
                    {fontSize}
                  </span>
                  <button
                    type="button"
                    onClick={() => onFontSizeChange(Math.min(34, fontSize + 2))}
                    title="تكبير خط الورقة ككل"
                    aria-label="تكبير خط الورقة"
                    className="h-full px-1.5 text-stone-500 hover:text-stone-950 hover:bg-stone-100 transition-colors cursor-pointer"
                  >
                    <Plus size={11} />
                  </button>
                </div>
              </div>
            </>
          )}

          {onToggleAiDrawer && (
            <>
              <span className={DIVIDER} aria-hidden="true" />
              <button
                id="toolbar-ai-copilot-btn"
                type="button"
                onClick={onToggleAiDrawer}
                aria-pressed={isAiDrawerOpen}
                title="فتح أو إغلاق المساعد العلمي والباحث الذكي (محلي + الشاملة)"
                className={`h-6.5 inline-flex items-center gap-1.5 px-2.5 rounded-md text-[11.5px] font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer border ${
                  isAiDrawerOpen
                    ? 'bg-stone-200/90 text-stone-950 border-stone-400 shadow-2xs'
                    : 'bg-stone-100/85 hover:bg-stone-200/75 text-stone-800 border-stone-300/80'
                }`}
              >
                <Sparkles size={12.5} className="text-stone-600 shrink-0" />
                <span>المساعد العلمي</span>
              </button>
            </>
          )}

          <span className={DIVIDER} aria-hidden="true" />

          {onOpenBackupHistory && (
            <div className="inline-flex items-center gap-0.5 shrink-0">
              {onQuickSaveSnapshot && (
                <button
                  id="toolbar-quick-snapshot-btn"
                  type="button"
                  onClick={onQuickSaveSnapshot}
                  title="حفظ لقطة فورية للمسألة في خزنة اللقطات (Ctrl+Alt+S)"
                  aria-label="حفظ لقطة فورية"
                  className="h-6.5 w-6.5 inline-flex items-center justify-center rounded-md text-emerald-700 hover:text-emerald-900 hover:bg-emerald-50 border border-transparent hover:border-emerald-200/80 transition-colors cursor-pointer shrink-0"
                >
                  <Plus size={13} />
                </button>
              )}
              <button
                id="toolbar-backups-btn"
                type="button"
                onClick={onOpenBackupHistory}
                title="فتح خزنة اللقطات والمقارنة والاستعادة لهذه المسألة"
                aria-label="خزنة اللقطات والنسخ التاريخية"
                className={`${TOP_BTN_BASE} ${TOP_BTN_IDLE}`}
              >
                <History size={13} className="text-emerald-700" />
                <span>لقطات</span>
                {snapshotCount > 0 && (
                  <span className="text-[10px] font-mono font-bold tabular-nums px-1 py-px rounded bg-emerald-50 text-emerald-800 border border-emerald-200/70">
                    {snapshotCount}
                  </span>
                )}
              </button>
            </div>
          )}

          {/* Quiet Clickable Auto-Save Indicator (Ctrl+S) */}
          <button
            type="button"
            onClick={() => onManualSave?.()}
            title={
              lastSavedTime
                ? `آخر حفظ: ${lastSavedTime} — انقر للحفظ الفوري (Ctrl+S)`
                : 'انقر للحفظ الفوري (Ctrl+S)'
            }
            className={`h-6.5 inline-flex items-center gap-1.5 px-2 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              saveStatus === 'unsaved'
                ? 'bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-300/80 hover:bg-amber-100/80'
                : 'text-stone-500 hover:text-stone-900 hover:bg-stone-200/65'
            }`}
          >
            {saveStatus === 'saving' ? (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                <span className="text-amber-800">جارٍ الحفظ...</span>
              </>
            ) : saveStatus === 'saved' ? (
              <>
                <CheckCircle2 size={12.5} className="text-emerald-600 shrink-0" />
                <span className="text-stone-600">محفوظ</span>
              </>
            ) : (
              <>
                <Clock size={12.5} className="text-amber-700 shrink-0" />
                <span className="font-semibold">حفظ الآن</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* ─── ROW 2: Primary Writing & Formatting Ribbon (6 Logical Groups) ─── */}
      <div className="px-3 md:px-4 min-h-8 py-0.5 flex items-center gap-y-1 flex-wrap bg-[#F5EFE4]">
        {/* 1. History & Line Order */}
        <div className={GROUP_CLS}>
          <button
            type="button"
            title="تراجع (Ctrl+Z)"
            aria-label="تراجع"
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            className={`${ICON_BTN_BASE} ${ICON_BTN_IDLE} disabled:opacity-30 disabled:pointer-events-none`}
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            title="إعادة (Ctrl+Y)"
            aria-label="إعادة"
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            className={`${ICON_BTN_BASE} ${ICON_BTN_IDLE} disabled:opacity-30 disabled:pointer-events-none`}
          >
            <Redo2 size={15} />
          </button>

          {showLineMoveArrows && (
            <>
              <button
                id="toolbar-move-up-btn"
                type="button"
                title="رفع السطر أو الفقرة للأعلى (Alt+↑)"
                aria-label="رفع السطر أو الفقرة للأعلى"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => moveActiveBlockOrLine(editor, 'up')}
                className={`${ICON_BTN_BASE} ${ICON_BTN_IDLE}`}
              >
                <ArrowUp size={14} />
              </button>
              <button
                id="toolbar-move-down-btn"
                type="button"
                title="إنزال السطر أو الفقرة للأسفل (Alt+↓)"
                aria-label="إنزال السطر أو الفقرة للأسفل"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => moveActiveBlockOrLine(editor, 'down')}
                className={`${ICON_BTN_BASE} ${ICON_BTN_IDLE}`}
              >
                <ArrowDown size={14} />
              </button>
            </>
          )}
        </div>

        {/* 2. Typography: Text Style (Paragraph / H1-H6) & Inline Font Size */}
        <div className="flex items-center gap-1.5 pl-2 ml-1 border-l border-stone-200/80 shrink-0">
          {/* Style / Heading Dropdown */}
          <div ref={styleRef} className="relative">
            <button
              type="button"
              title="تحديد مستوى العنوان أو نوع الفقرة (H1 - H6)"
              aria-label="نمط الفقرة والعنوان"
              aria-expanded={showStyleMenu}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                closeAllMenus('style');
                updatePopoverAlign('style', styleRef, 288, 'right');
                setShowStyleMenu((p) => !p);
              }}
              className={`h-7 inline-flex items-center justify-between gap-1.5 px-2 rounded-md text-xs font-semibold transition-colors cursor-pointer min-w-[92px] whitespace-nowrap border ${
                showStyleMenu || activeHeadingLevel > 0
                  ? 'bg-amber-50/90 text-amber-950 border-amber-300/80'
                  : 'bg-stone-50/80 hover:bg-stone-100 text-stone-800 border-stone-200/80'
              }`}
            >
              <span className="flex items-center gap-1.5 truncate">
                <span className="font-mono text-[10px] font-bold text-amber-800/90 bg-white/90 px-1 py-px rounded border border-stone-200/80 leading-none">
                  {activeHeadingOption.tag}
                </span>
                <span className="truncate">{activeHeadingOption.shortLabel}</span>
              </span>
              <ChevronDown size={12} className="text-stone-400 shrink-0" />
            </button>

            {showStyleMenu && (
              <div className={`${POPOVER_CARD} ${getAlignClass('style', 'right')} w-72 p-1.5 space-y-0.5`}>
                <div className="text-[11px] font-semibold text-stone-400 px-2 py-1 border-b border-stone-100 mb-1">
                  رتبة العنوان ونمط النص
                </div>

                {HEADING_LEVEL_OPTIONS.map((item) => {
                  const isActive = activeHeadingLevel === item.level;
                  return (
                    <button
                      key={item.level}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleApplyStyle(item.level)}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-right transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-amber-50 text-amber-950 ring-1 ring-inset ring-amber-200'
                          : 'hover:bg-stone-50 text-stone-800'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-md font-mono text-[10px] font-bold flex items-center justify-center shrink-0 ${
                            isActive
                              ? 'bg-amber-800 text-white'
                              : 'bg-stone-100 text-stone-500'
                          }`}
                        >
                          {item.tag}
                        </span>
                        <div className="flex flex-col min-w-0">
                          <span className={`truncate leading-snug ${item.previewClass}`}>{item.label}</span>
                          <span className="text-[10px] text-stone-400 truncate">{item.desc}</span>
                        </div>
                      </div>
                      {isActive && <Check size={14} className="text-amber-700 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Unified Inline Text Font Size Stepper (-  18  +) */}
          <div ref={fontSizeRef} className="relative">
            <div
              className={`h-7 inline-flex items-center rounded-md border overflow-hidden transition-colors ${
                showFontSizeMenu || hasExplicitLineFontSize
                  ? 'border-amber-300/90 bg-amber-50/40'
                  : 'border-stone-200/80 bg-stone-50/80'
              }`}
            >
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleStepLineFontSize(-2)}
                title="تصغير خط النص المحدد (-2px)"
                aria-label="تصغير حجم الخط"
                className="h-full w-6 inline-flex items-center justify-center text-stone-600 hover:text-stone-950 hover:bg-stone-200/70 transition-colors cursor-pointer"
              >
                <Minus size={11.5} />
              </button>

              <button
                type="button"
                title="اختيار حجم خط النص المحدد"
                aria-label="حجم خط النص"
                aria-expanded={showFontSizeMenu}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  closeAllMenus('fontSize');
                  updatePopoverAlign('fontSize', fontSizeRef, 256, 'right');
                  setShowFontSizeMenu((p) => !p);
                }}
                className="h-full px-1.5 inline-flex items-center gap-0.5 border-x border-stone-200/80 bg-white hover:bg-stone-50 text-stone-800 transition-colors cursor-pointer"
              >
                <span className="font-mono text-[11.5px] font-semibold tabular-nums min-w-[20px] text-center">
                  {currentFontSizeNumeric}
                </span>
                <ChevronDown size={10} className="text-stone-400 shrink-0" />
              </button>

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleStepLineFontSize(2)}
                title="تكبير خط النص المحدد (+2px)"
                aria-label="تكبير حجم الخط"
                className="h-full w-6 inline-flex items-center justify-center text-stone-600 hover:text-stone-950 hover:bg-stone-200/70 transition-colors cursor-pointer"
              >
                <Plus size={11.5} />
              </button>
            </div>

            {showFontSizeMenu && (
              <div className={`${POPOVER_CARD} ${getAlignClass('fontSize', 'right')} w-64 p-1.5 space-y-1`}>
                <div className="flex items-center justify-between px-2 py-1 border-b border-stone-100">
                  <span className="text-[11px] font-semibold text-stone-400">حجم خط النص المحدد</span>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleApplyLineFontSize(null)}
                    className="text-[10.5px] font-semibold text-amber-800 hover:text-amber-950 cursor-pointer"
                  >
                    افتراضي
                  </button>
                </div>

                <div className="max-h-56 overflow-y-auto space-y-0.5 custom-scrollbar">
                  {LINE_FONT_SIZE_OPTIONS.map((opt) => {
                    const isCurrent = getCurrentTextFontSize() === opt.size;
                    return (
                      <button
                        key={opt.size}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleApplyLineFontSize(opt.size)}
                        className={`w-full flex items-center justify-between px-2 py-1.5 rounded-lg text-right transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-amber-50 text-amber-950 font-bold ring-1 ring-inset ring-amber-200'
                            : 'hover:bg-stone-50 text-stone-800'
                        }`}
                      >
                        <span className={`truncate ${opt.preview}`}>{opt.label}</span>
                        {isCurrent && <Check size={13} className="text-amber-700 shrink-0 mr-1" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 3. Text Formatting Marks */}
        <div className={GROUP_CLS}>
          <button
            type="button"
            data-testid="toolbar-super-bold-btn"
            title="عريض بارز — طبقة مرتفعة (Ctrl+Shift+B)"
            aria-label="عريض بارز"
            aria-pressed={editor.isActive('superBold')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleSuperBold().run()}
            className={`${ICON_BTN_BASE} ${editor.isActive('superBold') ? ICON_BTN_ACTIVE : ICON_BTN_IDLE}`}
          >
            <SuperBoldIcon size={15} />
          </button>
          <button
            type="button"
            title="عريض (Ctrl+B)"
            aria-label="عريض"
            aria-pressed={editor.isActive('bold')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleBold().run()}
            className={`${ICON_BTN_BASE} ${editor.isActive('bold') ? ICON_BTN_ACTIVE : ICON_BTN_IDLE}`}
          >
            <Bold size={15} />
          </button>
          {compactMode ? (
            <div ref={moreFormatRef} className="relative">
              <button
                type="button"
                data-testid="toolbar-more-format-btn"
                title="تنسيقات إضافية (مائل، تسطير، شطب، كود، مسح)"
                aria-expanded={showMoreFormatMenu}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  closeAllMenus('moreFormat');
                  updatePopoverAlign('moreFormat', moreFormatRef, 192, 'right');
                  setShowMoreFormatMenu((p) => !p);
                }}
                className={`h-7 inline-flex items-center gap-0.5 px-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  showMoreFormatMenu ||
                  editor.isActive('italic') ||
                  editor.isActive('underline') ||
                  editor.isActive('strike') ||
                  editor.isActive('code')
                    ? ICON_BTN_ACTIVE
                    : ICON_BTN_IDLE
                }`}
              >
                <Italic size={13.5} />
                <ChevronDown size={11} className="text-stone-400" />
              </button>

              {showMoreFormatMenu && (
                <div
                  data-testid="toolbar-more-format-popover"
                  className={`${POPOVER_CARD} ${getAlignClass('moreFormat', 'right')} w-48 p-1.5 space-y-0.5`}
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleItalic().run();
                      setShowMoreFormatMenu(false);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      editor.isActive('italic') ? 'bg-stone-100 text-stone-900 font-semibold' : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <span className="flex items-center gap-2"><Italic size={14} /><span>مائل</span></span>
                    <span className="text-[10px] font-mono text-stone-400">Ctrl+I</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleUnderline().run();
                      setShowMoreFormatMenu(false);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      editor.isActive('underline') ? 'bg-stone-100 text-stone-900 font-semibold' : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <span className="flex items-center gap-2"><UnderlineIcon size={14} /><span>تسطير تحتي</span></span>
                    <span className="text-[10px] font-mono text-stone-400">Ctrl+U</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleStrike().run();
                      setShowMoreFormatMenu(false);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      editor.isActive('strike') ? 'bg-stone-100 text-stone-900 font-semibold' : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <span className="flex items-center gap-2"><Strikethrough size={14} /><span>يتوسطه خط</span></span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleCode().run();
                      setShowMoreFormatMenu(false);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      editor.isActive('code') ? 'bg-stone-100 text-stone-900 font-semibold' : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <span className="flex items-center gap-2"><Code size={14} /><span>كود مضمّن</span></span>
                  </button>
                  <div className="my-1 border-t border-stone-100" />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      handleClearFormatting();
                      setShowMoreFormatMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                  >
                    <RemoveFormatting size={14} />
                    <span>مسح التنسيق</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <button
                type="button"
                title="مائل (Ctrl+I)"
                aria-label="مائل"
                aria-pressed={editor.isActive('italic')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleItalic().run()}
                className={`${ICON_BTN_BASE} ${editor.isActive('italic') ? ICON_BTN_ACTIVE : ICON_BTN_IDLE}`}
              >
                <Italic size={15} />
              </button>
              <button
                type="button"
                title="تسطير تحتي (Ctrl+U)"
                aria-label="تسطير تحتي"
                aria-pressed={editor.isActive('underline')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleUnderline().run()}
                className={`${ICON_BTN_BASE} ${editor.isActive('underline') ? ICON_BTN_ACTIVE : ICON_BTN_IDLE}`}
              >
                <UnderlineIcon size={15} />
              </button>
              <button
                type="button"
                title="يتوسطه خط"
                aria-label="يتوسطه خط"
                aria-pressed={editor.isActive('strike')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleStrike().run()}
                className={`${ICON_BTN_BASE} ${editor.isActive('strike') ? ICON_BTN_ACTIVE : ICON_BTN_IDLE}`}
              >
                <Strikethrough size={15} />
              </button>
              <button
                type="button"
                title="كود مضمّن"
                aria-label="كود مضمّن"
                aria-pressed={editor.isActive('code')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleCode().run()}
                className={`${ICON_BTN_BASE} ${editor.isActive('code') ? ICON_BTN_ACTIVE : ICON_BTN_IDLE}`}
              >
                <Code size={15} />
              </button>
              <button
                type="button"
                title="مسح كافة التنسيقات من المحدد"
                aria-label="مسح التنسيق"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleClearFormatting}
                className={`${ICON_BTN_BASE} text-stone-500 hover:text-rose-700 hover:bg-rose-50`}
              >
                <RemoveFormatting size={14.5} />
              </button>
            </>
          )}
        </div>

        {/* 4. Scholarly Colors: Quick Ink, Text Ink & Highlighter (Live Color Indicator Bars) */}
        <div className={GROUP_CLS}>
          {/* 1-Click Quick Ink Color Button */}
          <button
            type="button"
            data-testid="toolbar-quick-color-btn"
            title={`تلوين سريع (${safeQuickInkShortcut}) — حدّد السطر واضغط هنا أو على الاختصار`}
            aria-label={`تلوين سريع (${safeQuickInkShortcut})`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyOrToggleQuickInkColor(editor, safeQuickInkColor)}
            className={`w-7 h-7 inline-flex items-center justify-center rounded-md transition-colors cursor-pointer ${
              activeInkColor?.toLowerCase() === safeQuickInkColor.toLowerCase()
                ? ICON_BTN_ACTIVE
                : ICON_BTN_IDLE
            }`}
          >
            <span
              className="w-3.5 h-3.5 rounded-full border border-black/20 shadow-2xs"
              style={{ backgroundColor: safeQuickInkColor }}
            />
          </button>

          {/* Text Ink Color Picker (MS Word Split Button: A on left, arrow on right) */}
          <div ref={colorRef} dir="ltr" className="relative inline-flex items-center">
            <button
              type="button"
              title={`تطبيق لون الخط (${lastTextColor})`}
              aria-label="تطبيق لون الحبر"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                closeAllMenus();
                editor.chain().focus().setColor(lastTextColor).run();
              }}
              className={`h-7 inline-flex flex-col items-center justify-center px-1.5 rounded-l-md transition-colors cursor-pointer ${
                activeInkColor?.toLowerCase() === lastTextColor.toLowerCase() ? ICON_BTN_ACTIVE : ICON_BTN_IDLE
              }`}
            >
              <span className="text-[13px] font-extrabold leading-[14px] text-stone-800 tracking-tight">
                A
              </span>
              <span
                className="w-4 h-[3px] rounded-full mt-[2px]"
                style={{ backgroundColor: lastTextColor }}
              />
            </button>
            <button
              type="button"
              title={`اختر لون حبر النص — ${activeInkName}`}
              aria-label="قائمة ألوان الحبر"
              aria-expanded={showColorPicker}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                closeAllMenus('color');
                updatePopoverAlign('color', colorRef, 268, 'right');
                setShowColorPicker((p) => {
                  if (p) {
                    setIsPinningQuickInk(false);
                    setIsRecordingQuickShortcut(false);
                  }
                  return !p;
                });
              }}
              className={`h-7 inline-flex items-center justify-center px-0.5 rounded-r-md transition-colors cursor-pointer ${
                showColorPicker ? ICON_BTN_ACTIVE : ICON_BTN_IDLE
              }`}
            >
              <ChevronDown size={10.5} className="text-stone-400 shrink-0" />
            </button>

            {showColorPicker && (
              <div className={`${POPOVER_CARD} ${getAlignClass('color', 'right')} w-[268px] p-3 space-y-2.5`}>
                {/* Live Color Name Header */}
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-100">
                  <span className="text-[11.5px] font-bold text-stone-700">
                    {isPinningQuickInk ? `تعيين لون (${safeQuickInkShortcut})` : 'لون الحبر'}
                  </span>
                  <span className="text-[10.5px] font-medium text-stone-500 truncate max-w-[155px]">
                    {hoveredColorName || activeInkName}
                  </span>
                </div>

                {/* 4 Chromatic Groups × 5 Crisp Swatches */}
                <div className="space-y-2.5">
                  {SCHOLARLY_COLOR_GROUPS.map((group) => (
                    <div key={group.title} className="space-y-1.5">
                      <div className="text-[10.5px] font-semibold text-stone-400">{group.title}</div>
                      <div className="grid grid-cols-5 gap-2">
                        {group.colors.map((c) => {
                          const isSelected =
                            activeInkColor?.toLowerCase() === c.color.toLowerCase();
                          const isQuickPinned =
                            safeQuickInkColor.toLowerCase() === c.color.toLowerCase();
                          return (
                            <button
                              key={c.color}
                              type="button"
                              title={
                                isPinningQuickInk
                                  ? `تعيين «${c.name}» للاختصار (${safeQuickInkShortcut})`
                                  : c.name
                              }
                              aria-label={c.name}
                              onMouseEnter={() => setHoveredColorName(c.name)}
                              onMouseLeave={() => setHoveredColorName(null)}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                if (isPinningQuickInk && onUpdateQuickInkColor) {
                                  onUpdateQuickInkColor(c.color);
                                  setIsPinningQuickInk(false);
                                }
                                rememberTextColor(c.color);
                                editor.chain().focus().setColor(c.color).run();
                                setShowColorPicker(false);
                                setHoveredColorName(null);
                              }}
                              className={`relative w-8 h-8 mx-auto rounded-lg flex items-center justify-center transition-transform duration-150 hover:scale-110 cursor-pointer border ${
                                isSelected
                                  ? 'ring-2 ring-offset-2 ring-amber-700 border-black/15 scale-105'
                                  : 'border-black/10 shadow-2xs'
                              }`}
                              style={{ backgroundColor: c.color }}
                            >
                              {isSelected && <Check size={14} className="text-white drop-shadow-xs" strokeWidth={2.75} />}
                              {isQuickPinned && (
                                <span
                                  aria-hidden="true"
                                  className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 border border-white shadow-2xs"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Custom Color + Pin to Shortcut Footer */}
                <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="color"
                      value={customColor}
                      onChange={(e) => setCustomColor(e.target.value)}
                      aria-label="اختيار لون حبر مخصص"
                      className="w-6 h-6 rounded-md border border-stone-200 cursor-pointer p-0 bg-transparent"
                    />
                    <span className="text-[11px] text-stone-500 font-mono uppercase">{customColor}</span>
                  </label>
                  <div className="flex items-center gap-1">
                    {onUpdateQuickInkColor && (
                      <button
                        type="button"
                        title={`تثبيت اللون المخصّص للاختصار (${safeQuickInkShortcut})`}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          onUpdateQuickInkColor(customColor);
                          editor.chain().focus().setColor(customColor).run();
                          setShowColorPicker(false);
                        }}
                        className="px-2 py-1 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded-md text-[10.5px] font-semibold transition-colors cursor-pointer inline-flex items-center gap-1"
                      >
                        <Pin size={10.5} />
                        <span>للاختصار</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        rememberTextColor(customColor);
                        editor.chain().focus().setColor(customColor).run();
                        setShowColorPicker(false);
                      }}
                      className="px-2.5 py-1 bg-stone-900 hover:bg-stone-800 text-white rounded-md text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      تطبيق
                    </button>
                  </div>
                </div>

                {/* Quick Ink Shortcut Config Strip */}
                {(onUpdateQuickInkColor || onUpdateQuickInkShortcut) && (
                  <div className="pt-2 border-t border-stone-100 flex items-center justify-between gap-2 text-[10.5px]">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                        style={{ backgroundColor: safeQuickInkColor }}
                      />
                      {onUpdateQuickInkColor && (
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setIsPinningQuickInk((p) => !p)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold transition-colors cursor-pointer ${
                            isPinningQuickInk
                              ? 'bg-amber-100 text-amber-900 ring-1 ring-amber-400'
                              : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                          }`}
                        >
                          <Pin size={10} />
                          <span>{isPinningQuickInk ? 'اختر مربعاً...' : 'تغيير لون الاختصار'}</span>
                        </button>
                      )}
                    </div>
                    {onUpdateQuickInkShortcut ? (
                      <button
                        type="button"
                        data-shortcut-recorder={isRecordingQuickShortcut ? 'true' : undefined}
                        title="انقر لتغيير اختصار لوحة المفاتيح"
                        onClick={() => setIsRecordingQuickShortcut(true)}
                        onBlur={() => setIsRecordingQuickShortcut(false)}
                        onKeyDown={(e) => {
                          if (!isRecordingQuickShortcut) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (e.key === 'Escape') {
                            setIsRecordingQuickShortcut(false);
                            return;
                          }
                          const captured = shortcutFromKeyboardEvent(e);
                          if (captured) {
                            onUpdateQuickInkShortcut(captured);
                            setIsRecordingQuickShortcut(false);
                          }
                        }}
                        dir="ltr"
                        className={`px-2 py-0.5 rounded-md font-mono font-bold transition-colors cursor-pointer shrink-0 ${
                          isRecordingQuickShortcut
                            ? 'bg-amber-600 text-white animate-pulse'
                            : 'bg-stone-100 hover:bg-stone-200 text-stone-700 border border-stone-200'
                        }`}
                      >
                        {isRecordingQuickShortcut ? 'اضغط الاختصار...' : safeQuickInkShortcut}
                      </button>
                    ) : (
                      <kbd
                        dir="ltr"
                        className="px-2 py-0.5 rounded-md bg-stone-100 text-stone-700 border border-stone-200 font-mono font-bold shrink-0"
                      >
                        {safeQuickInkShortcut}
                      </kbd>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    editor.chain().focus().unsetColor().run();
                    setShowColorPicker(false);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-stone-600 hover:text-stone-950 hover:bg-stone-100 rounded-lg font-medium transition-colors cursor-pointer border border-stone-200/80"
                >
                  <RotateCcw size={11.5} />
                  <span>إعادة اللون الافتراضي</span>
                </button>
              </div>
            )}
          </div>

          {/* Text Highlighter Picker (MS Word Split Button: icon on left, arrow on right) */}
          <div ref={highlightRef} dir="ltr" className="relative inline-flex items-center">
            <button
              type="button"
              title="تظليل النص باللون المحدد"
              aria-label="تظليل سريع"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                closeAllMenus();
                editor.chain().focus().toggleHighlight({ color: lastHighlightColor }).run();
              }}
              className={`h-7 inline-flex flex-col items-center justify-center px-1.5 rounded-l-md transition-colors cursor-pointer ${
                editor.isActive('highlight') ? ICON_BTN_ACTIVE : ICON_BTN_IDLE
              }`}
            >
              <Highlighter size={13.5} className="text-stone-700" />
              <span
                className="w-4 h-[3px] rounded-full mt-[2px] border border-black/10"
                style={{ backgroundColor: lastHighlightColor }}
              />
            </button>
            <button
              type="button"
              title={`اختر لون التظليل — ${activeHighlightName}`}
              aria-label="قائمة ألوان التظليل"
              aria-expanded={showHighlightPicker}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                closeAllMenus('highlight');
                updatePopoverAlign('highlight', highlightRef, 248, 'right');
                setShowHighlightPicker((p) => !p);
              }}
              className={`h-7 inline-flex items-center justify-center px-0.5 rounded-r-md transition-colors cursor-pointer ${
                showHighlightPicker ? ICON_BTN_ACTIVE : ICON_BTN_IDLE
              }`}
            >
              <ChevronDown size={10.5} className="text-stone-400 shrink-0" />
            </button>

            {showHighlightPicker && (
              <div className={`${POPOVER_CARD} ${getAlignClass('highlight', 'right')} w-[248px] p-3 space-y-2.5`}>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-100">
                  <span className="text-[11.5px] font-bold text-stone-700">تظليل النص</span>
                  <span className="text-[10.5px] font-medium text-stone-500 truncate max-w-[140px]">
                    {hoveredHighlightName || activeHighlightName}
                  </span>
                </div>

                {/* Crisp 3 × 3 Highlighter Swatch Grid */}
                <div className="grid grid-cols-3 gap-1.5">
                  {SCHOLARLY_HIGHLIGHT_COLORS.map((c) => {
                    const isSelected =
                      activeHighlightColor?.toLowerCase() === c.color.toLowerCase();
                    return (
                      <button
                        key={c.color}
                        type="button"
                        title={c.name}
                        aria-label={c.name}
                        onMouseEnter={() => setHoveredHighlightName(c.name)}
                        onMouseLeave={() => setHoveredHighlightName(null)}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          rememberHighlightColor(c.color);
                          editor.chain().focus().setHighlight({ color: c.color }).run();
                          setShowHighlightPicker(false);
                          setHoveredHighlightName(null);
                        }}
                        className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-amber-600 bg-amber-50/70 ring-1 ring-amber-500/40'
                            : 'border-stone-200/80 hover:border-stone-300 hover:bg-stone-50'
                        }`}
                      >
                        <span
                          className="w-full h-5 rounded-md border border-black/10 flex items-center justify-center text-[11px] font-serif font-bold text-stone-800"
                          style={{ backgroundColor: c.color }}
                        >
                          {isSelected ? <Check size={12} className="text-stone-900" strokeWidth={2.5} /> : 'أب'}
                        </span>
                        <span className="text-[10.5px] font-semibold text-stone-700 leading-none">
                          {c.shortLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    editor.chain().focus().unsetHighlight().run();
                    setShowHighlightPicker(false);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 text-[11px] text-stone-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg font-medium transition-colors cursor-pointer border border-stone-200/80"
                >
                  <RotateCcw size={11.5} />
                  <span>إزالة التظليل</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 5. Paragraph Alignment, Direction & Lists */}
        <div className={GROUP_CLS}>
          <div ref={alignRef} className="relative">
            <button
              type="button"
              title="محاذاة واتجاه الفقرة"
              aria-label="محاذاة الفقرة"
              aria-expanded={showAlignMenu}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                closeAllMenus('align');
                updatePopoverAlign('align', alignRef, 208, 'right');
                setShowAlignMenu((p) => !p);
              }}
              className={`h-7 inline-flex items-center gap-0.5 px-1.5 rounded-md transition-colors cursor-pointer ${
                showAlignMenu || currentAlign !== 'right' || currentDir === 'ltr'
                  ? ICON_BTN_ACTIVE
                  : ICON_BTN_IDLE
              }`}
            >
              {currentAlign === 'center' ? (
                <AlignCenter size={15} />
              ) : currentAlign === 'left' ? (
                <AlignLeft size={15} />
              ) : currentAlign === 'justify' ? (
                <AlignJustify size={15} />
              ) : (
                <AlignRight size={15} />
              )}
              <ChevronDown size={10.5} className="text-stone-400 shrink-0" />
            </button>

            {showAlignMenu && (
              <div className={`${POPOVER_CARD} ${getAlignClass('align', 'right')} w-52 p-2 space-y-2`}>
                <div className="text-[11px] font-semibold text-stone-400 px-1">محاذاة الفقرة</div>
                <div className="grid grid-cols-4 gap-1">
                  {[
                    { key: 'right' as const, label: 'يمين', Icon: AlignRight },
                    { key: 'center' as const, label: 'وسط', Icon: AlignCenter },
                    { key: 'left' as const, label: 'يسار', Icon: AlignLeft },
                    { key: 'justify' as const, label: 'ضبط', Icon: AlignJustify },
                  ].map(({ key, label, Icon }) => (
                    <button
                      key={key}
                      type="button"
                      title={label}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor.chain().focus().setTextAlign(key).run();
                        setShowAlignMenu(false);
                      }}
                      className={`flex flex-col items-center gap-0.5 py-1.5 rounded-lg text-[10px] font-semibold cursor-pointer transition-colors ${
                        currentAlign === key
                          ? 'bg-amber-50 text-amber-950 ring-1 ring-inset ring-amber-300'
                          : 'text-stone-600 hover:bg-stone-100'
                      }`}
                    >
                      <Icon size={14} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                <div className="border-t border-stone-100 pt-2">
                  <div className="text-[11px] font-semibold text-stone-400 px-1 mb-1">اتجاه السطر</div>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor.chain().focus().setTextDir('rtl').run();
                        setShowAlignMenu(false);
                      }}
                      className={`py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        currentDir === 'rtl'
                          ? 'bg-amber-50 text-amber-950 ring-1 ring-inset ring-amber-300'
                          : 'bg-stone-50 text-stone-600 hover:bg-stone-100'
                      }`}
                    >
                      عربي (RTL)
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor.chain().focus().setTextDir('ltr').run();
                        setShowAlignMenu(false);
                      }}
                      className={`py-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        currentDir === 'ltr'
                          ? 'bg-amber-50 text-amber-950 ring-1 ring-inset ring-amber-300'
                          : 'bg-stone-50 text-stone-600 hover:bg-stone-100'
                      }`}
                    >
                      لاتيني (LTR)
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {!compactMode && (
            <>
              <button
                type="button"
                title="قائمة نقطية"
                aria-label="قائمة نقطية"
                aria-pressed={editor.isActive('bulletList')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleBulletList().run()}
                className={`${ICON_BTN_BASE} ${
                  editor.isActive('bulletList') ? ICON_BTN_ACTIVE : ICON_BTN_IDLE
                }`}
              >
                <List size={15} />
              </button>
              <button
                type="button"
                title="قائمة رقمية"
                aria-label="قائمة رقمية"
                aria-pressed={editor.isActive('orderedList')}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleOrderedList().run()}
                className={`${ICON_BTN_BASE} ${
                  editor.isActive('orderedList') ? ICON_BTN_ACTIVE : ICON_BTN_IDLE
                }`}
              >
                <ListOrdered size={15} />
              </button>
            </>
          )}
        </div>

        {/* 6. Insert Tools (Links, Media, Scholarly Blocks, Toggle, Footnote) & Find */}
        <div className="flex items-center gap-0.5 shrink-0">
          {compactMode && (
            <div ref={compactInsertRef} className="relative">
              <button
                type="button"
                data-testid="toolbar-compact-insert-btn"
                title="قوائم، روابط، صور، وسائط، ومرفقات"
                aria-expanded={showCompactInsertMenu}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  closeAllMenus('compactInsert');
                  updatePopoverAlign('compactInsert', compactInsertRef, 224, 'right');
                  setShowCompactInsertMenu((p) => !p);
                }}
                className={`h-7 inline-flex items-center gap-1 px-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                  showCompactInsertMenu
                    ? 'bg-stone-200/80 text-stone-950 border-stone-300'
                    : 'bg-stone-100/80 hover:bg-stone-200/70 text-stone-700 border-stone-200/90'
                }`}
              >
                <Plus size={13.5} className="text-stone-600 shrink-0" />
                <span>إدراج</span>
                <ChevronDown size={11} className="text-stone-400 shrink-0" />
              </button>

              {showCompactInsertMenu && (
                <div
                  data-testid="toolbar-compact-insert-popover"
                  className={`${POPOVER_CARD} ${getAlignClass('compactInsert', 'right')} w-56 p-1.5 space-y-0.5`}
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleBulletList().run();
                      setShowCompactInsertMenu(false);
                    }}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      editor.isActive('bulletList') ? 'bg-stone-100 text-stone-900 font-semibold' : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <List size={14} />
                    <span>قائمة نقطية</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleOrderedList().run();
                      setShowCompactInsertMenu(false);
                    }}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                      editor.isActive('orderedList') ? 'bg-stone-100 text-stone-900 font-semibold' : 'text-stone-700 hover:bg-stone-100'
                    }`}
                  >
                    <ListOrdered size={14} />
                    <span>قائمة رقمية</span>
                  </button>
                  <div className="my-1 border-t border-stone-100" />
                  <button
                    type="button"
                    onClick={() => {
                      setShowCompactInsertMenu(false);
                      handleOpenLinkPopover();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100 cursor-pointer"
                  >
                    <Link2 size={14} />
                    <span>إدراج رابط تشعبي</span>
                  </button>
                  {onTriggerImageUpload && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowCompactInsertMenu(false);
                        onTriggerImageUpload();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100 cursor-pointer"
                    >
                      <ImageIcon size={14} />
                      <span>إدراج صورة أو مخطوطة</span>
                    </button>
                  )}
                  {(onTriggerAudioUpload || onTriggerVideoUpload) && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowCompactInsertMenu(false);
                        void handleToggleMediaMenu();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100 cursor-pointer"
                    >
                      <Film size={14} />
                      <span>وسائط (صوت / فيديو)</span>
                    </button>
                  )}
                  {onTriggerExternalFileInsert && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowCompactInsertMenu(false);
                        onTriggerExternalFileInsert();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100 cursor-pointer"
                    >
                      <Paperclip size={14} />
                      <span>ربط ملف أو PDF</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Hyperlink */}
          <div ref={linkRef} className="relative">
            {!compactMode && (
              <button
                type="button"
                title="إدراج أو تعديل رابط تشعبي"
                aria-label="إدراج رابط"
                aria-expanded={showLinkPopover}
                onClick={handleOpenLinkPopover}
                className={`${ICON_BTN_BASE} ${
                  showLinkPopover || isLinkActive ? ICON_BTN_ACTIVE : ICON_BTN_IDLE
                }`}
              >
                <Link2 size={15} />
              </button>
            )}

            {showLinkPopover && (
              <form
                onSubmit={handleSaveLink}
                className={`${POPOVER_CARD} ${getAlignClass('link', 'left')} w-80 p-3 space-y-2`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-stone-700">إدراج رابط أو زر صغير</span>
                  <div className="inline-flex items-center rounded-md bg-stone-100 p-0.5 border border-stone-200/80 text-[10.5px] font-bold">
                    <button
                      type="button"
                      onClick={() => setLinkInsertMode('chip')}
                      className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                        linkInsertMode === 'chip'
                          ? 'bg-amber-700 text-white shadow-2xs'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      زر صغير
                    </button>
                    <button
                      type="button"
                      onClick={() => setLinkInsertMode('text')}
                      className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                        linkInsertMode === 'text'
                          ? 'bg-stone-900 text-white shadow-2xs'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      رابط نصي
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={linkLabelInput}
                  onChange={(e) => setLinkLabelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setShowLinkPopover(false);
                      editor.commands.focus();
                    }
                  }}
                  placeholder={
                    linkInsertMode === 'chip'
                      ? 'اسم الزر (اختياري — مثل: المرجع، الشاملة...)'
                      : 'النص الظاهر للرابط (اختياري)'
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-amber-600"
                />
                <input
                  type="text"
                  dir="ltr"
                  value={linkUrlInput}
                  onChange={(e) => {
                    setLinkUrlInput(e.target.value);
                    setLinkError('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setShowLinkPopover(false);
                      editor.commands.focus();
                    }
                  }}
                  placeholder="https://shamela.ws/..."
                  autoFocus
                  className="w-full px-2.5 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg text-stone-900 focus:outline-none focus:bg-white focus:border-amber-600"
                />
                <p className="text-[10.5px] text-stone-400">
                  تلميح: أثناء الكتابة اكتب{' '}
                  <span dir="ltr" className="font-mono text-stone-500">
                    [الاسم](الرابط)
                  </span>{' '}
                  أو <span dir="ltr" className="font-mono text-stone-500">Ctrl+K</span>
                </p>
                {linkError && <p className="text-[11px] text-rose-600 font-medium">{linkError}</p>}
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <button
                    type="submit"
                    className="px-3 py-1 bg-stone-900 hover:bg-stone-800 text-white rounded-md text-xs font-semibold cursor-pointer"
                  >
                    {linkInsertMode === 'chip' ? 'إدراج زر' : 'حفظ الرابط'}
                  </button>
                  {isLinkActive && (
                    <button
                      type="button"
                      onClick={() => {
                        editor.chain().focus().unsetScholarlyLink().run();
                        setShowLinkPopover(false);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 text-rose-600 hover:bg-rose-50 rounded-md text-xs font-semibold cursor-pointer"
                    >
                      <Unlink size={12} />
                      <span>إزالة</span>
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>

          {/* Image Upload */}
          {!compactMode && onTriggerImageUpload && (
            <button
              type="button"
              title="إدراج صورة أو مخطوطة (أو لصق Ctrl+V)"
              aria-label="إدراج صورة"
              onClick={onTriggerImageUpload}
              className={`${ICON_BTN_BASE} ${ICON_BTN_IDLE}`}
            >
              <ImageIcon size={15} />
            </button>
          )}

          {/* Audio / Video Media */}
          {(onTriggerAudioUpload || onTriggerVideoUpload) && (
            <div ref={mediaRef} className="relative">
              {!compactMode && (
                <button
                  type="button"
                  title="إدراج صوت (MP3) أو فيديو (MP4)"
                  aria-label="إدراج صوت أو فيديو"
                  aria-expanded={showMediaMenu}
                  onClick={() => void handleToggleMediaMenu()}
                  className={`${ICON_BTN_BASE} ${showMediaMenu ? ICON_BTN_ACTIVE : ICON_BTN_IDLE}`}
                >
                  <Film size={15} />
                </button>
              )}

              {showMediaMenu && (
                <div className={`${POPOVER_CARD} ${getAlignClass('media', 'left')} w-72 p-2.5 space-y-2`}>
                  <div className="text-[11px] font-semibold text-stone-400 px-1">
                    إدراج وسائط محلية (MP3 / MP4)
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {onTriggerAudioUpload && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMediaMenu(false);
                          onTriggerAudioUpload();
                        }}
                        className="flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-lg bg-stone-50 hover:bg-amber-50 border border-stone-200/90 hover:border-amber-200 text-stone-800 transition-colors cursor-pointer"
                      >
                        <Headphones size={15} className="text-amber-800" />
                        <span className="text-xs font-semibold">ملف صوتي</span>
                      </button>
                    )}
                    {onTriggerVideoUpload && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMediaMenu(false);
                          onTriggerVideoUpload();
                        }}
                        className="flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-lg bg-stone-50 hover:bg-stone-100 border border-stone-200/90 text-stone-800 transition-colors cursor-pointer"
                      >
                        <Film size={15} className="text-stone-600" />
                        <span className="text-xs font-semibold">فيديو (MP4)</span>
                      </button>
                    )}
                  </div>

                  {onInsertExistingMedia && (
                    <div className="border-t border-stone-100 pt-2">
                      <div className="flex items-center justify-between px-1 mb-1.5">
                        <span className="text-[11px] font-semibold text-stone-500 flex items-center gap-1">
                          <FolderOpen size={12} className="text-stone-500" />
                          <span>مجلد المرفقات</span>
                        </span>
                        <span className="text-[10px] text-stone-400 tabular-nums">
                          {vaultMediaFiles.length} ملف
                        </span>
                      </div>

                      {loadingVaultMedia ? (
                        <div className="flex items-center justify-center gap-1.5 py-4 text-xs text-stone-400">
                          <Loader2 size={13} className="animate-spin" />
                          <span>جاري قراءة المرفقات...</span>
                        </div>
                      ) : vaultMediaFiles.length === 0 ? (
                        <p className="px-2 py-2.5 text-[11px] text-stone-400 leading-relaxed text-center">
                          لا توجد ملفات MP3 أو MP4 في مجلد المرفقات بعد. يمكنك رفعها أو سحبها مباشرة للورقة.
                        </p>
                      ) : (
                        <div className="max-h-44 overflow-y-auto space-y-0.5 pr-0.5">
                          {vaultMediaFiles.map((item) => (
                            <button
                              key={item.filename}
                              type="button"
                              onClick={() => {
                                onInsertExistingMedia(item);
                                setShowMediaMenu(false);
                              }}
                              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-stone-50 text-right transition-colors cursor-pointer"
                            >
                              <span className="w-6 h-6 rounded-md bg-stone-100 text-stone-700 flex items-center justify-center shrink-0">
                                {item.kind === 'audio' ? (
                                  <Headphones size={12} className="text-amber-700" />
                                ) : (
                                  <Film size={12} className="text-stone-600" />
                                )}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-xs font-semibold text-stone-800 truncate">
                                  {item.title}
                                </span>
                                <span className="block text-[10px] text-stone-400 tabular-nums">
                                  {item.kind === 'audio' ? 'صوت' : 'فيديو'} · {formatMediaFileSize(item.size)}
                                </span>
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* External File / PDF Pointer (Zero-Copy) */}
          {!compactMode && onTriggerExternalFileInsert && (
            <button
              type="button"
              data-testid="toolbar-insert-file-pointer-btn"
              title="ربط ملف أو كتاب PDF كزر وصول مباشر دون نسخ (/file · \ملف)"
              aria-label="ربط ملف خارجي أو PDF"
              onClick={onTriggerExternalFileInsert}
              className={`${ICON_BTN_BASE} ${ICON_BTN_IDLE}`}
            >
              <Paperclip size={15} />
            </button>
          )}

          {/* Direct 1-Click Quran Ayah Picker Button (shared across Masala & Tadabbur editors) */}
          {!compactMode && onTriggerQuranVerseInsert && (
            <button
              type="button"
              data-testid="toolbar-insert-quran-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                closeAllMenus();
                onTriggerQuranVerseInsert();
              }}
              title="إدراج آية قرآنية (اختيار سورة وآية أو بحث · \آية)"
              aria-label="إدراج آية قرآنية"
              className="h-7 inline-flex items-center gap-1 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border bg-emerald-50/70 hover:bg-emerald-50 text-emerald-950 border-emerald-200/80 mr-0.5"
            >
              <BookOpen size={13} className="text-emerald-700 shrink-0" />
              <span>آية</span>
            </button>
          )}

          {/* Insert Scholarly Blocks Dropdown */}
          <div ref={blocksRef} className="relative mr-0.5">
            <button
              type="button"
              data-testid="scholarly-blocks-menu-btn"
              aria-expanded={showBlocksMenu}
              title="إدراج كتلة علمية (آية قرآنية، اقتباس، فائدة، تنبيه، نقل، فاصل، مهام، جدول)"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                closeAllMenus('blocks');
                updatePopoverAlign('blocks', blocksRef, 236, 'right');
                setShowBlocksMenu((p) => !p);
              }}
              className={`h-7 inline-flex items-center gap-1 px-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer border ${
                compactMode
                  ? showBlocksMenu
                    ? 'bg-stone-200/85 text-stone-900 border-stone-400'
                    : 'bg-stone-100/85 hover:bg-stone-200/70 text-stone-800 border-stone-300/80'
                  : showBlocksMenu
                    ? 'bg-amber-100/85 text-amber-950 border-amber-300'
                    : 'bg-amber-50/55 hover:bg-amber-50 text-amber-950 border-amber-200/80'
              }`}
            >
              <Quote size={13} className={`${compactMode ? 'text-stone-600' : 'text-amber-700'} shrink-0`} />
              <span>كتل علمية</span>
              <ChevronDown size={11} className={`${compactMode ? 'text-stone-500' : 'text-amber-600/75'} shrink-0`} />
            </button>

            {showBlocksMenu && (
              <div
                data-testid="scholarly-blocks-popover"
                className={`${POPOVER_CARD} ${getAlignClass('blocks', 'right')} w-60 p-1.5 space-y-0.5`}
              >
                <div className="text-[11px] font-semibold text-stone-400 px-2 py-1 border-b border-stone-100 mb-1">
                  إدراج كتلة داخل المسألة
                </div>

                {onTriggerQuranVerseInsert && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setShowBlocksMenu(false);
                      onTriggerQuranVerseInsert();
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 text-right text-xs font-medium text-stone-700 hover:bg-emerald-50/70 rounded-lg transition-colors cursor-pointer"
                  >
                    <BookOpen size={14} className="text-emerald-700 shrink-0" />
                    <span>آية قرآنية (سورة وآية)</span>
                  </button>
                )}

                {compactMode && (
                  <>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setShowBlocksMenu(false);
                        handleInsertToggle();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 text-right text-xs font-medium text-stone-700 hover:bg-stone-100 rounded-lg transition-colors cursor-pointer"
                    >
                      <ChevronDownSquare size={14} className="text-stone-600 shrink-0" />
                      <span>قائمة مطوية (/toggle)</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setShowBlocksMenu(false);
                        handleInsertFootnote();
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 text-right text-xs font-medium text-stone-700 hover:bg-stone-100 rounded-lg transition-colors cursor-pointer"
                    >
                      <span className="text-xs font-mono font-bold text-stone-700 shrink-0">[¹]</span>
                      <span>حاشية وهامش علمي</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertContent({
                        type: 'scholarlyQuote',
                        attrs: { source: '' },
                        content: [{ type: 'paragraph' }],
                      })
                      .run();
                    setShowBlocksMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-right text-xs font-medium text-stone-700 hover:bg-stone-50 rounded-lg transition-colors cursor-pointer"
                >
                  <Quote size={14} className="text-amber-700 shrink-0" />
                  <span>نص مقتبس وموثّق</span>
                </button>

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertContent({
                        type: 'callout',
                        attrs: { type: 'benefit' },
                        content: [{ type: 'paragraph' }],
                      })
                      .run();
                    setShowBlocksMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-right text-xs font-medium text-stone-700 hover:bg-emerald-50/70 rounded-lg transition-colors cursor-pointer"
                >
                  <Lightbulb size={14} className="text-emerald-600 shrink-0" />
                  <span>فائدة نفيسة</span>
                </button>

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertContent({
                        type: 'callout',
                        attrs: { type: 'alert' },
                        content: [{ type: 'paragraph' }],
                      })
                      .run();
                    setShowBlocksMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-right text-xs font-medium text-stone-700 hover:bg-rose-50/70 rounded-lg transition-colors cursor-pointer"
                >
                  <AlertCircle size={14} className="text-rose-600 shrink-0" />
                  <span>تنبيه محقق</span>
                </button>

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertContent({
                        type: 'callout',
                        attrs: { type: 'quote' },
                        content: [{ type: 'paragraph' }],
                      })
                      .run();
                    setShowBlocksMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-right text-xs font-medium text-stone-700 hover:bg-blue-50/70 rounded-lg transition-colors cursor-pointer"
                >
                  <BookOpen size={14} className="text-blue-600 shrink-0" />
                  <span>نقل وتحقيق</span>
                </button>

                <div className="border-t border-stone-100 my-1" />

                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .insertContent([{ type: 'divider' }, { type: 'paragraph' }])
                      .run();
                    setShowBlocksMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-right text-xs font-medium text-stone-600 hover:bg-stone-100 rounded-lg transition-colors cursor-pointer"
                >
                  <Minus size={14} className="text-stone-400 shrink-0" />
                  <span>فاصل مباحث</span>
                </button>

                <div className="border-t border-stone-100 my-1" />
                <div className="text-[10.5px] font-semibold text-stone-400 px-2 py-0.5">
                  تنظيم وجداول
                </div>

                <button
                  type="button"
                  data-testid="insert-task-list-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    editor.chain().focus().toggleTaskList().run();
                    setShowBlocksMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-right text-xs font-medium text-stone-700 hover:bg-amber-50/70 rounded-lg transition-colors cursor-pointer"
                >
                  <CheckSquare size={14} className="text-amber-700 shrink-0" />
                  <span>قائمة مهام (مربعات اختيار)</span>
                </button>

                <button
                  type="button"
                  data-testid="open-table-picker-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowTablePicker((prev) => !prev)}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-right text-xs font-medium text-stone-700 hover:bg-stone-100 rounded-lg transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Table2 size={14} className="text-stone-600 shrink-0" />
                    <span>جدول منظّم (تحديد الأبعاد)</span>
                  </span>
                  <ChevronDown
                    size={12}
                    className={`text-stone-400 transition-transform ${showTablePicker ? 'rotate-180' : ''}`}
                  />
                </button>

                {showTablePicker && (
                  <div
                    data-testid="table-dimension-picker"
                    className="mt-1 p-2 rounded-lg bg-stone-50 border border-stone-200/90 space-y-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold text-stone-600">
                      <span>
                        {hoveredTableCell
                          ? `${hoveredTableCell.rows} صف × ${hoveredTableCell.cols} عمود`
                          : 'اختر أبعاد الجدول'}
                      </span>
                      <label className="inline-flex items-center gap-1 cursor-pointer text-[10.5px] text-stone-500">
                        <input
                          type="checkbox"
                          checked={tableWithHeader}
                          onChange={(e) => setTableWithHeader(e.target.checked)}
                          className="accent-amber-700 cursor-pointer"
                        />
                        <span>صف عنوان</span>
                      </label>
                    </div>

                    {/* Interactive 8x8 Grid Picker */}
                    <div
                      dir="ltr"
                      className="grid grid-cols-8 gap-1 justify-items-center"
                      onMouseLeave={() => setHoveredTableCell(null)}
                    >
                      {Array.from({ length: 8 }, (_, rIdx) =>
                        Array.from({ length: 8 }, (__, cIdx) => {
                          const r = rIdx + 1;
                          const c = cIdx + 1;
                          const isActive =
                            hoveredTableCell !== null &&
                            r <= hoveredTableCell.rows &&
                            c <= hoveredTableCell.cols;
                          return (
                            <button
                              key={`${r}-${c}`}
                              type="button"
                              data-testid={`table-grid-cell-${r}-${c}`}
                              title={`${r} صف × ${c} عمود`}
                              aria-label={`إدراج جدول ${r} في ${c}`}
                              onMouseEnter={() => setHoveredTableCell({ rows: r, cols: c })}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => {
                                editor
                                  .chain()
                                  .focus()
                                  .insertTable({
                                    rows: r,
                                    cols: c,
                                    withHeaderRow: tableWithHeader,
                                  })
                                  .run();
                                setShowTablePicker(false);
                                setShowBlocksMenu(false);
                              }}
                              className={`w-4 h-4 rounded-[3px] border transition-colors cursor-pointer ${
                                isActive
                                  ? 'bg-amber-500/85 border-amber-700'
                                  : 'bg-white border-stone-300 hover:border-amber-500'
                              }`}
                            />
                          );
                        })
                      )}
                    </div>

                    {/* Custom Dimensions Input */}
                    <div className="pt-1.5 border-t border-stone-200/80 flex items-center gap-1.5 text-[11px]">
                      <label className="flex items-center gap-1 text-stone-600 font-medium">
                        <span>صفوف</span>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          data-testid="custom-table-rows-input"
                          value={customTableRows}
                          onChange={(e) =>
                            setCustomTableRows(Math.max(1, Math.min(30, Number(e.target.value) || 1)))
                          }
                          className="w-11 px-1 py-0.5 text-center bg-white border border-stone-300 rounded text-stone-900 font-mono"
                        />
                      </label>
                      <span className="text-stone-400">×</span>
                      <label className="flex items-center gap-1 text-stone-600 font-medium">
                        <span>أعمدة</span>
                        <input
                          type="number"
                          min={1}
                          max={12}
                          data-testid="custom-table-cols-input"
                          value={customTableCols}
                          onChange={(e) =>
                            setCustomTableCols(Math.max(1, Math.min(12, Number(e.target.value) || 1)))
                          }
                          className="w-11 px-1 py-0.5 text-center bg-white border border-stone-300 rounded text-stone-900 font-mono"
                        />
                      </label>
                      <button
                        type="button"
                        data-testid="insert-custom-table-btn"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          const r = Math.max(1, Math.min(30, Number(customTableRows) || 3));
                          const c = Math.max(1, Math.min(12, Number(customTableCols) || 3));
                          editor
                            .chain()
                            .focus()
                            .insertTable({
                              rows: r,
                              cols: c,
                              withHeaderRow: tableWithHeader,
                            })
                            .run();
                          setShowTablePicker(false);
                          setShowBlocksMenu(false);
                        }}
                        className="mr-auto px-2 py-0.5 rounded bg-stone-900 hover:bg-stone-800 text-white font-semibold cursor-pointer"
                      >
                        إدراج
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Insert Toggle Block */}
          {!compactMode && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleInsertToggle}
              title="إدراج قائمة مطوية (/toggle)"
              aria-label="قائمة مطوية"
              className="h-7 inline-flex items-center gap-1 px-2 rounded-md text-xs font-medium text-stone-600 hover:text-stone-950 hover:bg-stone-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ChevronDownSquare size={14.5} className="text-stone-600 shrink-0" />
              <span className="hidden 2xl:inline">مطوية</span>
            </button>
          )}

          {/* Insert Footnote Marker [¹] */}
          {!compactMode && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleInsertFootnote}
              title="إدراج حاشية وهامش علمي [1] عند موضع المؤشر (Ctrl+Alt+F)"
              aria-label="إدراج حاشية"
              className="h-7 inline-flex items-center gap-0.5 px-2 rounded-md text-xs font-mono font-bold text-indigo-700 hover:text-indigo-900 hover:bg-indigo-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>[¹]</span>
            </button>
          )}

          {/* In-Document Find & Replace */}
          {onToggleFind && (
            <div className="pr-1 mr-0.5 border-r border-stone-200/80">
              <button
                type="button"
                title="بحث واستبدال داخل المسألة (Ctrl+F)"
                aria-label="بحث واستبدال"
                aria-pressed={isFindOpen}
                onClick={onToggleFind}
                className={`${ICON_BTN_BASE} ${isFindOpen ? ICON_BTN_ACTIVE : ICON_BTN_IDLE}`}
              >
                <Search size={14.5} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Contextual Table Strip (visible only while cursor is inside a table) */}
      {editor.isActive('table') && (
        <div
          data-testid="table-contextual-toolbar"
          className="px-3 md:px-4 py-1 bg-stone-50/90 border-t border-stone-200/75 flex items-center gap-1.5 flex-wrap text-[11px]"
        >
          <span className="inline-flex items-center gap-1 font-bold text-stone-600 ml-1">
            <Table2 size={12.5} className="text-amber-700" />
            <span>أدوات الجدول:</span>
          </span>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().addRowAfter().run()}
            className="px-2 py-0.5 rounded bg-white border border-stone-200 text-stone-700 hover:bg-stone-100 font-medium cursor-pointer"
          >
            + صف
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().deleteRow().run()}
            className="px-2 py-0.5 rounded bg-white border border-stone-200 text-stone-700 hover:bg-stone-100 font-medium cursor-pointer"
          >
            − صف
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().addColumnAfter().run()}
            className="px-2 py-0.5 rounded bg-white border border-stone-200 text-stone-700 hover:bg-stone-100 font-medium cursor-pointer"
          >
            + عمود
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().deleteColumn().run()}
            className="px-2 py-0.5 rounded bg-white border border-stone-200 text-stone-700 hover:bg-stone-100 font-medium cursor-pointer"
          >
            − عمود
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().toggleHeaderRow().run()}
            className={`px-2 py-0.5 rounded border font-medium cursor-pointer ${
              editor.isActive('tableHeader')
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-white border-stone-200 text-stone-700 hover:bg-stone-100'
            }`}
          >
            صف عنوان
          </button>
          {editor.can().mergeOrSplit() && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().mergeOrSplit().run()}
              className="px-2 py-0.5 rounded bg-white border border-stone-200 text-stone-700 hover:bg-stone-100 font-medium cursor-pointer"
            >
              دمج / تقسيم
            </button>
          )}
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().deleteTable().run()}
            className="mr-auto inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-rose-200/80 text-rose-700 hover:bg-rose-50 font-medium cursor-pointer"
          >
            <Trash2 size={11.5} />
            <span>حذف الجدول</span>
          </button>
        </div>
      )}
    </div>
  );
};
