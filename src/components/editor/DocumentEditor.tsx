import React, { useEffect, useLayoutEffect, useState, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import { Highlight } from '@tiptap/extension-highlight';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Table, TableRow, TableHeader, TableCell, TableView } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';

import {
  ScholarlyQuote,
  CalloutBlock,
  ToggleBlock,
  ToggleTitle,
  ToggleBody,
  DividerBlock,
  FontSize,
  TextAlignDir,
  EdgeBookmarkAttr,
  ScholarlyLink,
  SuperBold,
  ScholarlyFootnote,
  WordLikeKeymap,
  SEARCH_JUMP_FLASH_KEY,
  SearchJumpFlashExtension,
} from './extensions';
import { AudioBlock, VideoBlock, ScholarlyImage } from './MediaNodes';
import { ExternalFileBlock } from './FilePointerNode';
import type { PdfReaderState } from './PdfReaderPanel';
const PdfReaderPanel = lazy(() =>
  import('./PdfReaderPanel').then((m) => ({ default: m.PdfReaderPanel }))
);
import { fileApi } from '../../services/fileApi';
import {
  getFileDisplayName,
  normalizeExternalFileBookmarks,
  type ExternalFileMeta,
} from '../../utils/externalFileHelpers';
import { EmbedBlock, BookmarkBlock, LinkMention } from './EmbedNodes';
import { MasalaLink, MediaTimestamp } from './CrossLinkAndTimestampNodes';
import { SectionTransclusion } from './SectionTransclusionNode';
import { SubPaperDeck } from './SubPaperDeckNode';
import { DateChip, SallallahuAutoExpand } from './DateChipNode';
const DatePickerPopover = lazy(() =>
  import('./DatePickerPopover').then((m) => ({ default: m.DatePickerPopover }))
);
import { DateChipAttributes, getTodayIsoDate } from '../../utils/dateChipHelpers';
import { QuranVerse } from './QuranVerseNode';
const QuranVersePopover = lazy(() =>
  import('./QuranVersePopover').then((m) => ({ default: m.QuranVersePopover }))
);
import { QuranVerseInsertionPayload, toArabicIndicDigits } from '../../utils/quranHelpers';
import {
  EditorWorkspaceContext,
  PdfReaderLaunchRequest,
  masalaQuickPeekCache,
  getActiveEditorPaneId,
  isShortcutTargetedToPane,
  setActiveEditorPaneId,
} from './EditorWorkspaceContext';
import {
  DocumentSectionSummary,
  DocMatchFingerprints,
  LinkableBlockItem,
  collectDocMatchFingerprints,
  extractDocumentFootnotes,
  extractDocumentSections,
  extractLinkableBlocks,
} from '../../utils/sectionTransclusionHelpers';
import { hostBridge, trackVaultWrite, type CloseFlushDetail } from '../../services/hostBridge';
import type { WikiTargetPickerTab } from './MasalaLinkPopover';
const MasalaLinkPopover = lazy(() =>
  import('./MasalaLinkPopover').then((m) => ({ default: m.MasalaLinkPopover }))
);
import { BacklinksPanel } from './BacklinksPanel';
import type { PasteLinkChoice } from './PasteLinkPopover';
const PasteLinkPopover = lazy(() =>
  import('./PasteLinkPopover').then((m) => ({ default: m.PasteLinkPopover }))
);
const InsertEmbedUrlDialog = lazy(() =>
  import('./PasteLinkPopover').then((m) => ({ default: m.InsertEmbedUrlDialog }))
);
import { EditorSettingsContext } from './EditorSettingsContext';
import { classifyMediaFile } from '../../utils/mediaHelpers';
import { buildLinkMentionAttrs, extractStandaloneUrl, parseEmbedTarget } from '../../utils/embedHelpers';
import {
  MasalaLinkCandidate,
  detectWikiEmbedTrigger,
  normalizeArabicForLink,
  rankMasalaLinkCandidates,
} from '../../utils/crossLinkHelpers';
import {
  INSERT_MEDIA_TIMESTAMP_EVENT,
  formatMediaTimestamp,
  mediaPlayerRegistry,
  parseMediaTimestamp,
} from '../../utils/timestampHelpers';
import {
  buildTipTapNodesFromMediaComment,
  MediaCommentColorKey,
  normalizeMediaTimestampNotes,
} from '../../utils/mediaCommentHelpers';
import { extractCommentDocPlainText, stripRichCommentMarkup } from '../../utils/exportMediaHelpers';
import { normalizeMediaMarkers } from '../../utils/mediaHelpers';
import { EditorToolbar } from './EditorToolbar';
import { SelectionBubbleMenu } from './SelectionBubbleMenu';
import { SlashCommandMenu } from './SlashCommandMenu';
import { NotionBlockOverlay } from './NotionBlockOverlay';
import { EdgeBookmarkLayer } from './EdgeBookmarkLayer';
import { ChaptersRoadmap } from './ChaptersRoadmap';
import { FootnotesPanel } from './FootnotesPanel';
const MasalaDraftPaper = lazy(() =>
  import('./MasalaDraftPaper').then((m) => ({ default: m.MasalaDraftPaper }))
);
import { computeDraftWordCount } from '../../utils/masalaDraftHelpers';
const FindReplaceBar = lazy(() =>
  import('./FindReplaceBar').then((m) => ({ default: m.FindReplaceBar }))
);
import { ReadingLayout, ReadingViewMode } from './ReadingLayout';
const BackupHistoryModal = lazy(() =>
  import('./BackupHistoryModal').then((m) => ({ default: m.BackupHistoryModal }))
);
import { AiSafetyBar, BackupSafetyBadge } from './AiSafetyBar';
const AiResearchDrawer = lazy(() =>
  import('../ai/AiResearchDrawer').then((m) => ({ default: m.AiResearchDrawer }))
);
import { FOLDER_COLORS } from '../sidebar/Sidebar';
import { Masala, Folder, AppSettings } from '../../types';
import { vaultService } from '../../services/vaultService';
import { BackupReason } from '../../utils/backupSnapshotHelpers';
import { DEFAULT_AI_SETTINGS, sanitizeAiHtmlForEditor, sanitizeAiSettings } from '../../utils/aiHelpers';
import {
  detectSlashTrigger,
  cleanPastedHtml,
  clampFloatingPosition,
  sanitizeLinkUrl,
  sanitizeTipTapContent,
  resolvePaperClickTarget,
  findBestLinePosFromCoords,
  serializeProseMirrorNodeToText,
  collapseToggleNodesInDoc,
  BlockRectEntry,
  DEFAULT_QUICK_INK_COLOR,
  DEFAULT_QUICK_INK_SHORTCUT,
  sanitizeHexColor,
  normalizeShortcutSpec,
  matchesKeyboardShortcut,
  applyOrToggleQuickInkColor,
  setEditorContentCleanly,
} from '../../utils/editorHelpers';
import { tryHandleMarkdownPaste } from '../../utils/markdownHelpers';
import {
  isDraftFolder,
  computeDocumentContentFingerprint,
  getEffectiveEditTimestamp,
  toggleMasalaSecondaryFolder,
} from '../../utils/sidebarStateHelpers';
import { WORKBENCH_COLORS } from '../../utils/workbenchHelpers';
import { WorkbenchColorKey } from '../../types';
import {
  Star,
  Archive,
  Folder as FolderIcon,
  Tag as TagIcon,
  Plus,
  X,
  Calendar,
  Trash2,
  AlertTriangle,
  ExternalLink,
  Unlink,
  ClipboardPaste,
  Quote,
  Zap,
  Wand2,
  Layers,
  Link2,
  Paperclip,
  CheckCircle2,
} from 'lucide-react';
import { ExportMenu } from '../export/ExportMenu';

const AR_DATE_FORMATTER = new Intl.DateTimeFormat('ar-SA');
const AR_TIME_FORMATTER = new Intl.DateTimeFormat('ar-SA', {
  hour: '2-digit',
  minute: '2-digit',
});

interface DocumentEditorProps {
  masala: Masala;
  masail?: Masala[];
  folders: Folder[];
  settings: AppSettings;
  isActive?: boolean;
  isFocusMode?: boolean;
  draftFocusTrigger?: number;
  onCreateDraftMasala?: (opts?: { autoPaste?: boolean; pastedText?: string; asQuote?: boolean }) => void;
  onToggleFocusMode?: () => void;
  onSelectMasala?: (id: string) => void;
  onPrefetchMasala?: (id: string, immediate?: boolean) => void;
  isSwitchingMasala?: boolean;
  onUpdateMasala: (
    updated: Partial<Masala>,
    targetId?: string,
    options?: { preserveUpdatedAt?: boolean }
  ) => void | Promise<void>;
  onReplaceMasalaFromDisk?: (restored: Masala) => void;
  onOpenLightbox: (imageUrl: string, altText?: string) => void;
  onDeleteMasala: (id: string) => void;
  onUpdateSettings?: (patch: Partial<AppSettings>) => void;
  onOpenBulkExport?: () => void;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  isInWorkbench?: boolean;
  workbenchColor?: WorkbenchColorKey | null;
  onToggleWorkbench?: (masalaId: string) => void;
  paneId?: string;
  readOnly?: boolean;
  isSplitViewOpen?: boolean;
  onToggleSplitView?: () => void;
  onOpenInNewTab?: (id: string) => void;
  onOpenInSplitView?: (id: string) => void;
  onMentionLinked?: (updatedSourceMasala: Masala) => void;
  initialScrollTop?: number;
  onScrollPositionChange?: (masalaId: string, scrollTop: number) => void;
  onRegisterFlush?: (fn: ((targetMasalaId?: string) => Promise<void>) | null) => void;
  variant?: 'masala' | 'tadabbur';
  defaultQuranSurah?: number;
}

interface DraftPaperErrorBoundaryState {
  hasError: boolean;
}

class DraftPaperErrorBoundary extends React.Component<
  { children: React.ReactNode; onClose: () => void },
  DraftPaperErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode; onClose: () => void }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(): DraftPaperErrorBoundaryState {
    return { hasError: true };
  }
  componentDidCatch(error: unknown) {
    console.error('MasalaDraftPaper boundary caught error:', error);
  }
  render() {
    if (this.state.hasError) {
      return (
        <aside className="relative h-full w-80 md:w-[420px] border-r border-stone-200 bg-[#F4F0E7] flex flex-col items-center justify-center p-6 text-center gap-3 shrink-0">
          <p className="text-xs font-bold text-stone-700">تعذر فتح ورقة المسودة في هذه اللحظة</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false })}
              className="px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold cursor-pointer"
            >
              إعادة المحاولة
            </button>
            <button
              type="button"
              onClick={this.props.onClose}
              className="px-3 py-1.5 rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-800 text-xs font-bold cursor-pointer"
            >
              إغلاق
            </button>
          </div>
        </aside>
      );
    }
    return this.props.children;
  }
}

export const DocumentEditor: React.FC<DocumentEditorProps> = ({
  masala,
  masail = [],
  folders,
  settings,
  isActive = true,
  isFocusMode,
  draftFocusTrigger = 0,
  onCreateDraftMasala,
  onToggleFocusMode,
  onSelectMasala,
  onPrefetchMasala,
  isSwitchingMasala = false,
  onUpdateMasala,
  onReplaceMasalaFromDisk,
  onOpenLightbox,
  onDeleteMasala,
  onUpdateSettings,
  onOpenBulkExport,
  isSidebarOpen = true,
  onToggleSidebar,
  isInWorkbench = false,
  workbenchColor = null,
  onToggleWorkbench,
  paneId = 'primary',
  readOnly = false,
  isSplitViewOpen = false,
  onToggleSplitView,
  onOpenInNewTab,
  onOpenInSplitView,
  onMentionLinked,
  initialScrollTop,
  onScrollPositionChange,
  onRegisterFlush,
  variant = 'masala',
  defaultQuranSurah,
}) => {
  const isTadabburMode = variant === 'tadabbur';
  const editorPaneRootRef = useRef<HTMLDivElement>(null);
  const paneIdRef = useRef<string>(paneId);
  paneIdRef.current = paneId;
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [wordCount, setWordCount] = useState<number>(() =>
    (masala.plainText || '').trim().split(/\s+/).filter(Boolean).length
  );
  const [autoPasteOnDraft, setAutoPasteOnDraft] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('aljami_auto_paste_on_draft') === 'true';
    } catch {
      return false;
    }
  });

  // Slash Menu State & Sync Refs (for collision-free TipTap keyboard control)
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [slashFilterQuery, setSlashFilterQuery] = useState('');
  const [slashTriggerLength, setSlashTriggerLength] = useState(1);
  const [slashTriggerChar, setSlashTriggerChar] = useState<'/' | '\\'>('/');
  const [slashMenuPos, setSlashMenuPos] = useState({ top: 0, left: 0 });
  const slashMenuOpenRef = useRef(false);
  const slashKeyHandlerRef = useRef<((key: string) => boolean) | null>(null);

  // [[ Masala Cross-Link & ![[ Section Transclusion Autocomplete State & Sync Refs
  const [wikiMenuOpen, setWikiMenuOpen] = useState(false);
  const [wikiQuery, setWikiQuery] = useState('');
  const [wikiTriggerLength, setWikiTriggerLength] = useState(2);
  const [wikiMenuPos, setWikiMenuPos] = useState({ top: 0, left: 0 });
  const [wikiSelectedIndex, setWikiSelectedIndex] = useState(0);
  const [wikiIsEmbed, setWikiIsEmbed] = useState(false);
  const [wikiSectionQuery, setWikiSectionQuery] = useState('');
  const [wikiActiveSectionMasala, setWikiActiveSectionMasala] = useState<MasalaLinkCandidate | null>(null);
  const [wikiSections, setWikiSections] = useState<DocumentSectionSummary[]>([]);
  const [wikiBlocks, setWikiBlocks] = useState<LinkableBlockItem[]>([]);
  const [wikiTargetTab, setWikiTargetTab] = useState<WikiTargetPickerTab>('all');
  const [wikiLoadingSections, setWikiLoadingSections] = useState(false);
  const [wikiSectionSelectedIndex, setWikiSectionSelectedIndex] = useState(0);
  const wikiManualSectionPickRef = useRef(false);
  const wikiActiveSectionMasalaRef = useRef<MasalaLinkCandidate | null>(null);
  wikiActiveSectionMasalaRef.current = wikiActiveSectionMasala;
  const wikiMenuOpenRef = useRef(false);
  const wikiKeyHandlerRef = useRef<((key: string) => boolean) | null>(null);

  // Manual Media Timestamp Prompt Modal (when Ctrl+M or /timestamp is used without a mounted player)
  const [timestampPromptOpen, setTimestampPromptOpen] = useState(false);
  const [timestampPromptValue, setTimestampPromptValue] = useState('00:00');
  const [timestampPromptComment, setTimestampPromptComment] = useState('');
  const [timestampPromptMediaSrc, setTimestampPromptMediaSrc] = useState('');
  const [timestampPromptError, setTimestampPromptError] = useState<string | null>(null);
  const triggerSmartTimestampInsertRef = useRef<() => boolean>(() => false);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  // Find & Replace Bar State
  const [isFindOpen, setIsFindOpen] = useState(false);
  const [isSharedFolderPickerOpen, setIsSharedFolderPickerOpen] = useState(false);
  const sharedFolderPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isSharedFolderPickerOpen) return;
    const close = (e: MouseEvent) => {
      if (sharedFolderPickerRef.current && !sharedFolderPickerRef.current.contains(e.target as Node)) {
        setIsSharedFolderPickerOpen(false);
      }
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [isSharedFolderPickerOpen]);

  // Link Preview Popover when clicking existing hyperlink inside document
  const [activeLinkCard, setActiveLinkCard] = useState<{
    href: string;
    from: number;
    to: number;
    text: string;
    top: number;
    left: number;
  } | null>(null);
  const [externalLinkTrigger, setExternalLinkTrigger] = useState(0);

  // Notion-style "Paste as" popover (Mention / Embed / Bookmark / URL) & Slash Embed Dialog
  const [pasteLinkState, setPasteLinkState] = useState<{
    url: string;
    from: number;
    to: number;
    position: { top: number; left: number };
  } | null>(null);
  const pasteLinkStateRef = useRef(pasteLinkState);
  pasteLinkStateRef.current = pasteLinkState;
  const skipNextPastePopoverDismissRef = useRef(false);
  const [embedDialogMode, setEmbedDialogMode] = useState<'embed' | 'bookmark' | null>(null);

  // Metadata & UI Panels
  const [tagInput, setTagInput] = useState('');
  const [showTagInput, setShowTagInput] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isRoadmapOpen, setIsRoadmapOpen] = useState(false);
  const [isRoadmapPinned, setIsRoadmapPinned] = useState(false);
  const [chapterCount, setChapterCount] = useState(0);
  const [isFootnotesOpen, setIsFootnotesOpen] = useState(false);
  const [isFootnotesPinned, setIsFootnotesPinned] = useState(false);
  const [footnoteCount, setFootnoteCount] = useState(0);
  const [isDraftOpen, setIsDraftOpen] = useState(false);
  const [edgeBookmarkRequest, setEdgeBookmarkRequest] = useState<{
    pos: number;
    nonce: number;
  } | null>(null);
  const [isDraftPinned, setIsDraftPinned] = useState(true);
  const [snapshotCount, setSnapshotCount] = useState(0);
  const guardBaselineLenRef = useRef<number>(0);
  const hasSessionPreEditGuardRef = useRef<boolean>(false);
  const lastAutoGuardAtRef = useRef<number>(0);

  const draftBadgeWordCount = useMemo(() => {
    if (typeof masala.draftWordCount === 'number' && masala.draftWordCount > 0) {
      return masala.draftWordCount;
    }
    if (typeof masala.draftPlainText === 'string' && masala.draftPlainText.trim()) {
      return computeDraftWordCount(masala.draftPlainText);
    }
    return Array.isArray(masala.draftNotes) ? masala.draftNotes.length : 0;
  }, [masala.draftWordCount, masala.draftPlainText, masala.draftNotes]);

  const refreshSnapshotCount = useCallback(async (targetId: string) => {
    if (!targetId) return;
    try {
      const list = await vaultService.listMasalaBackups(targetId);
      if (isMountedRef.current && loadedMasalaIdRef.current === targetId) {
        setSnapshotCount(list.length);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void refreshSnapshotCount(masala.id);
  }, [masala.id, refreshSnapshotCount]);
  const [imageNotice, setImageNotice] = useState<string | null>(null);
  const [pdfReaderState, setPdfReaderState] = useState<PdfReaderState | null>(null);
  const [isExternalFileDragging, setIsExternalFileDragging] = useState(false);
  const externalFileDragCounterRef = useRef(0);
  const [internalFocusMode, setInternalFocusMode] = useState(false);
  const [readingViewMode, setReadingViewMode] = useState<ReadingViewMode>(
    () => settings.defaultReadingViewMode || 'document'
  );

  // Zero-Data-Loss AI & Bulk Edit Safety Guardrail State
  const [isAiDrawerOpen, setIsAiDrawerOpen] = useState(false);
  const [hasOpenedAi, setHasOpenedAi] = useState(false);
  useEffect(() => {
    if (isAiDrawerOpen) setHasOpenedAi(true);
  }, [isAiDrawerOpen]);

  // Immediately close AI drawer if the user disables AI in Settings
  useEffect(() => {
    if (settings.ai?.enabled !== true && isAiDrawerOpen) {
      setIsAiDrawerOpen(false);
    }
  }, [settings.ai?.enabled, isAiDrawerOpen]);
  const [isBackupHistoryOpen, setIsBackupHistoryOpen] = useState(false);
  const [pendingAiSnapshot, setPendingAiSnapshot] = useState<{
    masalaId: string;
    contentJson: any;
    title: string;
    actionLabel: string;
    backupSavedToDisk: boolean;
    backupFilename: string | null;
  } | null>(null);
  const [recentBackupToast, setRecentBackupToast] = useState<{
    visible: boolean;
    backupFilename: string | null;
  }>({ visible: false, backupFilename: null });
  const backupToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const masalaTitleRef = useRef(masala.title);
  masalaTitleRef.current = masala.title;

  useEffect(() => {
    if (settings.defaultReadingViewMode) {
      setReadingViewMode(settings.defaultReadingViewMode);
    }
  }, [settings.defaultReadingViewMode]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const effectiveFocusMode = isFocusMode !== undefined ? isFocusMode : internalFocusMode;
  const toggleFocusMode = useCallback(() => {
    if (onToggleFocusMode) {
      onToggleFocusMode();
    } else {
      setInternalFocusMode((prev) => !prev);
    }
  }, [onToggleFocusMode]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wordCountRafRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  // Latest-state refs so flush-on-unmount, autosave & Masala switching NEVER drop or misroute edits
  const onUpdateMasalaRef = useRef(onUpdateMasala);
  onUpdateMasalaRef.current = onUpdateMasala;
  const autoSaveDelayRef = useRef(settings.autoSaveDelay || 1000);
  autoSaveDelayRef.current = settings.autoSaveDelay || 1000;

  const loadedMasalaIdRef = useRef<string>(masala.id);
  const hydratedContentMasalaIdRef = useRef<string | null>(masala.isSummary ? null : masala.id);
  const lastAppliedContentJsonRef = useRef<string | null>(null);
  const isBodyDirtyRef = useRef<boolean>(false);
  const hasSubstantiveEditRef = useRef<boolean>(false);
  const baselineFingerprintRef = useRef<string | null>(null);
  const dirtyMasalaIdRef = useRef<string | null>(null);
  const isSyncingContentRef = useRef<boolean>(false);
  const inFlightSavesRef = useRef<Set<Promise<void>>>(new Set());
  const saveChainByMasalaRef = useRef<Record<string, Promise<void>>>({});
  const latestRevisionByMasalaRef = useRef<Record<string, number>>({});
  const persistedRevisionByMasalaRef = useRef<Record<string, number>>({});
  const lastSubstantiveRevByMasalaRef = useRef<Record<string, number>>({});
  const titleSaveSeqRef = useRef<Record<string, number>>({});
  const titleRevertFailedForIdRef = useRef<string | null>(null);
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);
  const searchJumpFlashTimerRef = useRef<number | null>(null);
  const documentSurfaceRef = useRef<HTMLDivElement>(null);
  const paperTransitionRef = useRef<HTMLDivElement>(null);
  const lastAnimatedMasalaIdRef = useRef<string | null>(masala.isSummary ? null : masala.id);

  const flushPendingSave = useCallback(
    async (overrideMasalaId?: string, requireExactMatch = false, throwOnError = false) => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }

      if (!isBodyDirtyRef.current) {
        if (inFlightSavesRef.current.size > 0) {
          const pending = Array.from(inFlightSavesRef.current);
          if (throwOnError) {
            await Promise.all(pending);
          } else {
            await Promise.allSettled(pending);
          }
        }
        return;
      }

      const trackedDirtyId = dirtyMasalaIdRef.current || loadedMasalaIdRef.current;
      if (requireExactMatch && overrideMasalaId && trackedDirtyId !== overrideMasalaId) {
        if (inFlightSavesRef.current.size > 0) {
          const pending = Array.from(inFlightSavesRef.current);
          if (throwOnError) {
            await Promise.all(pending);
          } else {
            await Promise.allSettled(pending);
          }
        }
        return;
      }
      const targetId = overrideMasalaId || trackedDirtyId;
      const ed = editorRef.current;
      if (!targetId || !ed) return;

      const flaggedSubstantive = hasSubstantiveEditRef.current;
      isBodyDirtyRef.current = false;
      hasSubstantiveEditRef.current = false;
      dirtyMasalaIdRef.current = null;

      let jsonContent: any;
      let plain = '';
      try {
        jsonContent = ed.getJSON();
        plain = ed.getText();
        lastAppliedContentJsonRef.current = JSON.stringify(sanitizeTipTapContent(jsonContent));
      } catch (readErr) {
        isBodyDirtyRef.current = true;
        hasSubstantiveEditRef.current = flaggedSubstantive;
        dirtyMasalaIdRef.current = targetId;
        if (throwOnError) throw readErr;
        return;
      }

      const currentFingerprint = computeDocumentContentFingerprint(jsonContent, plain);
      const contentActuallyChanged =
        baselineFingerprintRef.current === null ||
        currentFingerprint !== baselineFingerprintRef.current;
      const wasSubstantive = flaggedSubstantive && contentActuallyChanged;

      // Assign a monotonically increasing revision and serialize the ENTIRE per-Masala pipeline
      // (protective snapshot creation -> DB write -> status update) BEFORE the first `await`,
      // so an older save A can never finish writing after a newer save B or let shutdown ack early.
      const rev = (latestRevisionByMasalaRef.current[targetId] || 0) + 1;
      latestRevisionByMasalaRef.current[targetId] = rev;
      if (wasSubstantive) {
        lastSubstantiveRevByMasalaRef.current[targetId] = rev;
      }
      const prevChain = saveChainByMasalaRef.current[targetId] || Promise.resolve();
      const capturedBaselineLen = guardBaselineLenRef.current;

      const fullSavePipeline = prevChain
        .catch(() => undefined)
        .then(async () => {
          // Abort if a newer revision OR a disk backup restore invalidated this revision before we even start.
          if (rev < (persistedRevisionByMasalaRef.current[targetId] || 0)) {
            return;
          }
          let nextGuardLen = capturedBaselineLen;
          if (wasSubstantive) {
            const prevLen =
              loadedMasalaIdRef.current === targetId ? guardBaselineLenRef.current : capturedBaselineLen;
            const newLen = plain.trim().length;
            const charsRemoved = prevLen - newLen;
            const elapsedMs = Date.now() - lastAutoGuardAtRef.current;
            const shouldAutoGuard =
              !overrideMasalaId &&
              prevLen >= 60 &&
              (charsRemoved >= 140 ||
                !hasSessionPreEditGuardRef.current ||
                (elapsedMs >= 8 * 60_000 && Math.abs(newLen - prevLen) >= 300));

            if (shouldAutoGuard) {
              try {
                await vaultService.createMasalaBackup(
                  targetId,
                  'auto_guard',
                  charsRemoved >= 140
                    ? 'حماية تلقائية قبل حذف نص'
                    : 'نقطة حفظ تلقائية أثناء التحرير'
                );
                hasSessionPreEditGuardRef.current = true;
                lastAutoGuardAtRef.current = Date.now();
                void refreshSnapshotCount(targetId);
              } catch {
                // Non-fatal: never block user save if auto-guard fails
              }
            }
            nextGuardLen = newLen;
          }

          // Re-check AFTER awaiting auto_guard: a disk restore may have bumped persistedRevisionByMasalaRef!
          if (rev < (persistedRevisionByMasalaRef.current[targetId] || 0)) {
            return;
          }

          const nowIso = new Date().toISOString();
          const patch: Partial<Masala> = wasSubstantive
            ? {
                content: jsonContent,
                plainText: plain,
                updatedAt: nowIso,
                lastEditedAt: nowIso,
              }
            : {
                content: jsonContent,
                plainText: plain,
              };

          if (
            isMountedRef.current &&
            wasSubstantive &&
            loadedMasalaIdRef.current === targetId &&
            rev === latestRevisionByMasalaRef.current[targetId]
          ) {
            setSaveStatus('saving');
          }
          await onUpdateMasalaRef.current(patch, targetId, { preserveUpdatedAt: !wasSubstantive });
          // If a disk restore happened during the POST, do NOT overwrite baseline/guard refs or emit stale saved event.
          if (rev < (persistedRevisionByMasalaRef.current[targetId] || 0)) {
            return;
          }
          persistedRevisionByMasalaRef.current[targetId] = Math.max(
            persistedRevisionByMasalaRef.current[targetId] || 0,
            rev
          );
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('jami-masala-saved', {
                detail: {
                  masala: {
                    id: targetId,
                    content: jsonContent,
                    plainText: plain,
                  },
                },
              })
            );
          }
          // Commit baseline/guard refs and UI status ONLY after DB persistence succeeds AND only for the currently loaded Masala.
          if (
            loadedMasalaIdRef.current === targetId &&
            rev === latestRevisionByMasalaRef.current[targetId]
          ) {
            if (wasSubstantive) {
              baselineFingerprintRef.current = currentFingerprint;
              guardBaselineLenRef.current = nextGuardLen;
            }
            if (isMountedRef.current) {
              if (titleRevertFailedForIdRef.current === targetId) {
                setSaveStatus('unsaved');
              } else {
                setSaveStatus('saved');
                if (wasSubstantive) {
                  setLastSavedTime(AR_TIME_FORMATTER.format(new Date()));
                }
              }
            }
          }
        });

      saveChainByMasalaRef.current[targetId] = fullSavePipeline;
      // Suppress transient rejection ONLY when a newer revision (and substantive if this one was substantive) is queued behind it.
      const trackedSavePipeline = fullSavePipeline.catch((err) => {
        if (rev < (persistedRevisionByMasalaRef.current[targetId] || 0)) {
          return undefined;
        }
        const queuedChain = saveChainByMasalaRef.current[targetId];
        const hasNewerMatching =
          latestRevisionByMasalaRef.current[targetId] > rev &&
          (!wasSubstantive || (lastSubstantiveRevByMasalaRef.current[targetId] || 0) > rev);
        if (hasNewerMatching && queuedChain && queuedChain !== fullSavePipeline) {
          return queuedChain;
        }
        throw err;
      });
      inFlightSavesRef.current.add(trackedSavePipeline);
      trackVaultWrite(trackedSavePipeline);
      try {
        await fullSavePipeline;
      } catch (err) {
        console.error('Save failed', err);
        const superseded = latestRevisionByMasalaRef.current[targetId] > rev;
        if (!superseded && loadedMasalaIdRef.current === targetId) {
          isBodyDirtyRef.current = true;
          hasSubstantiveEditRef.current = wasSubstantive;
          dirtyMasalaIdRef.current = targetId;
          if (isMountedRef.current) setSaveStatus('unsaved');
        }
        if (throwOnError && !superseded) throw err;
      } finally {
        inFlightSavesRef.current.delete(trackedSavePipeline);
        if (saveChainByMasalaRef.current[targetId] === fullSavePipeline) {
          delete saveChainByMasalaRef.current[targetId];
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!onRegisterFlush) return;
    onRegisterFlush(async (targetMasalaId?: string) => {
      await flushPendingSave(targetMasalaId, Boolean(targetMasalaId));
    });
    return () => {
      onRegisterFlush(null);
    };
  }, [onRegisterFlush, flushPendingSave]);

  // Registered BEFORE useEditor so cleanup runs while ProseMirror view is still mounted & readable
  useEffect(() => {
    isMountedRef.current = true;
    const onPageHide = () => {
      void flushPendingSave();
    };
    const onFlushBeforeClose = (ev: Event) => {
      const p = flushPendingSave(undefined, false, true);
      const detail = (ev as CustomEvent<CloseFlushDetail>).detail;
      detail?.checks?.push(() => !isBodyDirtyRef.current);
      if (detail && Array.isArray(detail.promises)) {
        detail.promises.push(p);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingSave();
      }
    };
    const offHibernate = hostBridge.onHibernate(() => {
      void flushPendingSave();
    });
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    window.addEventListener('jami-flush-before-close', onFlushBeforeClose);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      isMountedRef.current = false;
      if (wordCountRafRef.current !== null) {
        window.clearTimeout(wordCountRafRef.current);
        wordCountRafRef.current = null;
      }
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      window.removeEventListener('jami-flush-before-close', onFlushBeforeClose);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      offHibernate();
      void flushPendingSave();
    };
  }, [flushPendingSave]);

  // Helper to upload or gracefully inline-embed pasted/dropped/chosen image files
  const insertImageFile = useCallback(
    (file: File, targetEditor: any) => {
      if (!file || !file.type.startsWith('image/') || !targetEditor) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const base64 = reader.result as string;
        if (!base64) return;
        try {
          if (isMountedRef.current) setSaveStatus('saving');
          const res = await vaultService.saveClipboardImage(base64, file.name || 'image.png');
          const imgWidth = settingsRef.current.defaultImageWidth || 'full';
          if (res?.success && res?.url) {
            targetEditor
              .chain()
              .focus()
              .insertContent([
                { type: 'image', attrs: { src: res.url, width: imgWidth } },
                { type: 'paragraph' },
              ])
              .run();
            if (isMountedRef.current) setImageNotice(null);
            return;
          }
        } catch (err) {
          console.warn('Server image upload unavailable, using embedded image fallback:', err);
        }
        // Fallback so pasted screenshots work even if image upload endpoint is busy/offline
        targetEditor
          .chain()
          .focus()
          .insertContent([
            { type: 'image', attrs: { src: base64, width: settingsRef.current.defaultImageWidth || 'full' } },
            { type: 'paragraph' },
          ])
          .run();
        if (isMountedRef.current) {
          setImageNotice('تم تضمين الصورة مباشرة داخل المسألة.');
          setTimeout(() => {
            if (isMountedRef.current) setImageNotice(null);
          }, 3500);
        }
      };
      reader.onerror = () => {
        if (isMountedRef.current) {
          setImageNotice('تعذر قراءة ملف الصورة المحدد.');
          setTimeout(() => {
            if (isMountedRef.current) setImageNotice(null);
          }, 3500);
        }
      };
      reader.readAsDataURL(file);
    },
    []
  );

  const insertMediaNode = useCallback(
    (
      item: {
        kind: 'audio' | 'video';
        url: string;
        filename: string;
        title: string;
        size: number;
        mimeType: string;
      },
      targetEditor: any
    ) => {
      if (!targetEditor || !item?.url) return;
      const nodeType = item.kind === 'audio' ? 'audioBlock' : 'videoBlock';
      const curSettings = settingsRef.current;
      targetEditor
        .chain()
        .focus()
        .insertContent([
          {
            type: nodeType,
            attrs: {
              src: item.url,
              title: item.title,
              filename: item.filename,
              size: item.size || 0,
              mimeType: item.mimeType || (item.kind === 'audio' ? 'audio/mpeg' : 'video/mp4'),
              loop: Boolean(curSettings.mediaDefaultLoop),
              ...(item.kind === 'video' ? { width: curSettings.defaultVideoWidth || 'full' } : {}),
            },
          },
          { type: 'paragraph' },
        ])
        .run();
    },
    []
  );

  // Stream-copies MP3/MP4 directly to local AlJami_Vault/Attachments without base64 memory bloat
  const insertMediaFile = useCallback(
    async (file: File, targetEditor: any) => {
      if (!file || !targetEditor) return;
      const kind = classifyMediaFile(file.name, file.type);
      if (!kind) {
        if (isMountedRef.current) {
          setImageNotice('صيغة الملف غير مدعومة. يرجى اختيار ملف صوت (MP3) أو فيديو (MP4).');
          setTimeout(() => {
            if (isMountedRef.current) setImageNotice(null);
          }, 4000);
        }
        return;
      }

      if (isMountedRef.current) {
        setSaveStatus('saving');
        setImageNotice(
          kind === 'audio'
            ? `جاري نسخ الملف الصوتي "${file.name}" إلى مجلد المرفقات...`
            : `جاري نسخ الفيديو "${file.name}" إلى مجلد المرفقات...`
        );
      }

      try {
        const res = await vaultService.uploadMediaFile(file, (pct) => {
          if (isMountedRef.current && pct > 0 && pct < 100) {
            setImageNotice(
              kind === 'audio'
                ? `جاري نسخ الملف الصوتي "${file.name}" إلى مجلد المرفقات (${pct}%)...`
                : `جاري نسخ الفيديو "${file.name}" إلى مجلد المرفقات (${pct}%)...`
            );
          }
        });
        if (res?.success && res?.url) {
          insertMediaNode(
            {
              kind: res.kind,
              url: res.url,
              filename: res.filename,
              title: res.title,
              size: res.size,
              mimeType: res.mimeType,
            },
            targetEditor
          );
          if (isMountedRef.current) {
            setImageNotice(
              res.kind === 'audio'
                ? 'تم حفظ الملف الصوتي في مجلد المرفقات وإدراجه في المسألة.'
                : 'تم حفظ الفيديو في مجلد المرفقات وإدراجه في المسألة.'
            );
            setTimeout(() => {
              if (isMountedRef.current) setImageNotice(null);
            }, 3000);
          }
          return;
        }
        throw new Error(res?.error || 'تعذر حفظ الملف');
      } catch (err: any) {
        console.error('Media upload failed:', err);
        if (isMountedRef.current) {
          setImageNotice(err?.message || 'تعذر حفظ ملف الصوت أو الفيديو في مجلد المرفقات.');
          setTimeout(() => {
            if (isMountedRef.current) setImageNotice(null);
          }, 4500);
        }
      }
    },
    [insertMediaNode]
  );

  const insertExternalFileNodesFromMetas = useCallback(
    (metas: ExternalFileMeta[], targetEditor: any) => {
      if (!targetEditor || targetEditor.isDestroyed || metas.length === 0) return;
      const nodes: any[] = [];
      for (const m of metas) {
        nodes.push({
          type: 'externalFile',
          attrs: {
            filePath: m.path || '',
            fileName: m.name || 'ملف',
            displayName: getFileDisplayName(m.name || m.path || 'ملف'),
            extension: m.extension || '',
            fileSize: m.size || 0,
            pdfPageCount: m.pdfPageCount ?? null,
            targetPage: m.isPdf ? 1 : null,
            note: '',
            openMode: 'default',
            cardStyle: 'rich',
            accentTheme: 'auto',
            bookmarks: '[]',
          },
        });
      }
      nodes.push({ type: 'paragraph' });
      targetEditor.chain().focus().insertContent(nodes).run();
    },
    []
  );

  const insertDroppedExternalFiles = useCallback(
    async (files: File[], targetEditor: any) => {
      if (!targetEditor || targetEditor.isDestroyed || files.length === 0) return;
      setImageNotice(
        files.length === 1
          ? `جاري ربط الملف "${files[0].name}" مباشرة دون نسخه...`
          : `جاري ربط ${files.length} ملفات مباشرة دون نسخها...`
      );
      const metas: ExternalFileMeta[] = [];
      let unresolvedCount = 0;

      for (const f of files) {
        const directPath = (f as any).path;
        if (typeof directPath === 'string' && directPath.trim()) {
          try {
            const inspected = await fileApi.inspect(directPath.trim());
            metas.push(inspected);
            continue;
          } catch {
            // Fall through
          }
        }
        try {
          const res = await fileApi.resolveDropped({
            fileName: f.name,
            fileSize: f.size || 0,
            lastModifiedMs: typeof f.lastModified === 'number' ? f.lastModified : undefined,
          });
          if (res.resolved && res.file) {
            metas.push(res.file);
            continue;
          }
        } catch {
          // Fall through to unresolved pointer card with 1-click path confirmation
        }
        unresolvedCount += 1;
        const ext = f.name.includes('.') ? f.name.split('.').pop()?.toLowerCase() || '' : '';
        metas.push({
          exists: false,
          isFile: false,
          path: '',
          name: f.name,
          extension: ext,
          parentDir: '',
          size: f.size || 0,
          modifiedAt: '',
          isPdf: ext === 'pdf',
          pdfPageCount: null,
        });
      }

      insertExternalFileNodesFromMetas(metas, targetEditor);
      if (isMountedRef.current) {
        setImageNotice(
          unresolvedCount > 0
            ? 'تم إدراج زر الملف. اضغط "تأكيد مسار الملف" على البطاقة مرة واحدة لتحديد مجلده دون نسخه.'
            : files.length === 1
            ? `تم ربط "${files[0].name}" كإشارة مباشرة دون أخذ نسخة.`
            : `تم ربط ${files.length} ملفات مباشرة دون نسخها.`
        );
        setTimeout(() => {
          if (isMountedRef.current) setImageNotice(null);
        }, 4200);
      }
    },
    [insertExternalFileNodesFromMetas]
  );

  const insertDroppedExternalFilesRef = useRef(insertDroppedExternalFiles);
  insertDroppedExternalFilesRef.current = insertDroppedExternalFiles;

  const handleTriggerExternalFilePick = useCallback(async () => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || readOnlyRef.current) return;
    try {
      const res = await fileApi.browse({
        title: 'اختيار أي ملف أو كتاب PDF لربطه في المسألة (دون نسخ)',
        multiple: true,
        filterPreset: 'all',
      });
      if (!res.cancelled && res.files.length > 0) {
        insertExternalFileNodesFromMetas(res.files, ed);
      }
    } catch (err: any) {
      if (isMountedRef.current) {
        setImageNotice(err?.message || 'تعذر فتح نافذة اختيار الملفات');
        setTimeout(() => {
          if (isMountedRef.current) setImageNotice(null);
        }, 3500);
      }
    }
  }, [insertExternalFileNodesFromMetas]);

  const onOpenLightboxRef = useRef(onOpenLightbox);
  onOpenLightboxRef.current = onOpenLightbox;

  const editorExtensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        dropcursor: { color: '#B45309', width: 2 },
        link: false,
        undoRedo: { depth: 60 },
      }),
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlignDir,
      EdgeBookmarkAttr,
      Table.extend({
        addNodeView() {
          return ({ node, view, getPos, HTMLAttributes }) => {
            class DeletableTableView extends TableView {
              private deleteBtn: HTMLButtonElement;

              constructor() {
                super(node, 45, view, HTMLAttributes);
                this.dom.classList.add('tableWrapper-with-delete');

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.contentEditable = 'false';
                btn.className = 'table-delete-x-btn';
                btn.setAttribute('data-testid', 'table-delete-x-btn');
                btn.setAttribute('aria-label', 'حذف الجدول');
                btn.setAttribute('title', 'حذف الجدول');
                btn.textContent = '×';

                btn.addEventListener('mousedown', (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                });

                btn.addEventListener('click', (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!view?.editable) return;
                  const pos = typeof getPos === 'function' ? getPos() : undefined;
                  if (typeof pos !== 'number') return;
                  const curNode = view.state.doc.nodeAt(pos);
                  if (!curNode || curNode.type.name !== 'table') return;
                  const tr = view.state.tr.delete(pos, pos + curNode.nodeSize);
                  view.dispatch(tr.scrollIntoView());
                  view.focus();
                });

                this.dom.appendChild(btn);
                this.deleteBtn = btn;
                if (!view?.editable) {
                  btn.style.display = 'none';
                }
              }

              ignoreMutation(mutation: any) {
                if (
                  this.deleteBtn &&
                  (mutation.target === this.deleteBtn || this.deleteBtn.contains(mutation.target))
                ) {
                  return true;
                }
                return super.ignoreMutation(mutation);
              }
            }

            return new DeletableTableView();
          };
        },
      }).configure({
        resizable: true,
        allowTableNodeSelection: true,
      }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      ScholarlyLink,
      SuperBold,
      ScholarlyImage.configure({
        allowBase64: true,
        onOpenLightbox: (url: string, altText?: string) => onOpenLightboxRef.current(url, altText),
      }),
      Placeholder.configure({
        placeholder:
          variant === 'tadabbur'
            ? 'اكتب تدبراتك وفوائدك حول هذه السورة... أو اكتب / أو \\ لإدراج آية أو فائدة أو نقل...'
            : 'اكتب نص المسألة هنا بحرية... أو اكتب / أو \\ لإدراج آية أو كتلة بحثية (فائدة، تنبيه، نقل، تاريخ)...',
        includeChildren: false,
        showOnlyCurrent: false,
      }),
      ScholarlyQuote,
      CalloutBlock,
      ToggleBlock,
      ToggleTitle,
      ToggleBody,
      DividerBlock,
      AudioBlock,
      VideoBlock,
      ExternalFileBlock,
      EmbedBlock,
      BookmarkBlock,
      LinkMention,
      MasalaLink,
      SectionTransclusion,
      SubPaperDeck,
      MediaTimestamp,
      DateChip,
      QuranVerse,
      SallallahuAutoExpand,
      FontSize,
      ScholarlyFootnote.configure({
        getPaneId: () => paneIdRef.current,
      }),
      SearchJumpFlashExtension,
      WordLikeKeymap.configure({
        getSlashMenuOpen: () => slashMenuOpenRef.current,
        getSlashKeyHandler: () => slashKeyHandlerRef.current,
        getWikiMenuOpen: () => wikiMenuOpenRef.current,
        getWikiKeyHandler: () => wikiKeyHandlerRef.current,
        onInsertTimestamp: () => triggerSmartTimestampInsertRef.current(),
      }),
    ],
    []
  );

  const initialEditorContent = useMemo(
    () => (!masala.isSummary && masala.content ? sanitizeTipTapContent(masala.content) : ''),
    // Only computed once for initial editor creation; subsequent Masala switches use setContent in the effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const editorProps = useMemo(
    () => ({
      attributes: {
        class:
          'focus:outline-none min-h-[550px] text-gray-900 leading-relaxed font-normal selection:bg-amber-100 selection:text-amber-900',
        dir: 'rtl',
      },
      clipboardTextSerializer: (slice: any) => {
        try {
          const json = slice?.content?.toJSON ? slice.content.toJSON() : null;
          if (json) {
            const serialized = serializeProseMirrorNodeToText(json);
            if (serialized) return serialized;
          }
        } catch {
          // fallback below
        }
        return slice?.content?.textBetween
          ? slice.content.textBetween(0, slice.content.size, '\n\n')
          : '';
      },
      transformPastedHTML: (html: string) => cleanPastedHtml(html),
      transformPasted: (slice: any, view: any) => {
        const { state } = view;
        const marks = state.storedMarks || state.selection.$from.marks();
        if (!marks || marks.length === 0) return slice;

        const textStyleMark = marks.find((m: any) => m.type.name === 'textStyle');
        if (!textStyleMark) return slice;

        // Only inherit current textStyle onto pasted plain text nodes that lack explicit styling
        const applyMarks = (fragment: any): any => {
          const nodes: any[] = [];
          fragment.forEach((node: any) => {
            if (node.isText) {
              const newMarks = [...node.marks];
              if (!newMarks.some((m: any) => m.type.name === 'textStyle')) {
                newMarks.push(textStyleMark);
              }
              nodes.push(node.mark(newMarks));
            } else if (node.content && node.content.size > 0) {
              nodes.push(node.copy(applyMarks(node.content)));
            } else {
              nodes.push(node);
            }
          });
          return fragment.constructor.fromArray(nodes);
        };

        return new (slice.constructor as any)(
          applyMarks(slice.content),
          slice.openStart,
          slice.openEnd
        );
      },
      handlePaste: (_view: any, event: ClipboardEvent) => {
        const items = event.clipboardData?.items;
        if (items) {
          for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.kind === 'file' && item.type.startsWith('image/')) {
              const file = item.getAsFile();
              if (file) {
                event.preventDefault();
                insertImageFile(file, editorRef.current);
                return true;
              }
            }
          }
        }

        const rawText = event.clipboardData?.getData('text/plain') || '';
        const standaloneUrl = extractStandaloneUrl(rawText);
        const ed = editorRef.current;
        if (standaloneUrl && ed && ed.isEditable) {
          event.preventDefault();
          const startPos = ed.state.selection.from;
          skipNextPastePopoverDismissRef.current = true;
          ed.chain()
            .focus()
            .insertContent({
              type: 'text',
              text: standaloneUrl,
              marks: [{ type: 'link', attrs: { href: standaloneUrl } }],
            })
            .run();
          const endPos = ed.state.selection.to;
          const computeLinkPopoverPos = () => {
            try {
              const domInfo = ed.view.domAtPos(Math.max(startPos, endPos - 1));
              const rawNode = domInfo?.node as HTMLElement | Text | null;
              const anchorEl =
                rawNode?.nodeType === 1
                  ? (rawNode as HTMLElement).closest?.('a.scholarly-link') ||
                    (rawNode as HTMLElement).querySelector?.('a.scholarly-link')
                  : rawNode?.parentElement?.closest?.('a.scholarly-link');
              if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
                const rect = anchorEl.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) {
                  return {
                    top: rect.bottom + 8,
                    left: Math.max(12, rect.right - 256),
                  };
                }
              }
              const coords = ed.view.coordsAtPos(Math.max(startPos, endPos));
              return { top: coords.bottom + 8, left: coords.left - 120 };
            } catch {
              return { top: 220, left: 260 };
            }
          };
          const pos = computeLinkPopoverPos();
          setActiveLinkCard(null);
          setPasteLinkState({
            url: standaloneUrl,
            from: startPos,
            to: Math.max(startPos, endPos),
            position: pos,
          });
          return true;
        }
        return tryHandleMarkdownPaste(ed, event);
      },
      handleDrop: (_view: any, event: DragEvent) => {
        setIsExternalFileDragging(false);
        externalFileDragCounterRef.current = 0;
        const files = event.dataTransfer?.files;
        if (files && files.length > 0) {
          const fileList = Array.from(files);
          // Hold Shift to link even images/MP3/MP4 as zero-copy external pointers;
          // PDFs, Office docs, archives, and all other files always link as zero-copy pointers.
          const forcePointer = Boolean(event.shiftKey);
          const pointerFiles = forcePointer
            ? fileList
            : fileList.filter(
                (f) => !f.type.startsWith('image/') && classifyMediaFile(f.name, f.type) === null
              );
          if (pointerFiles.length > 0) {
            event.preventDefault();
            event.stopPropagation();
            void insertDroppedExternalFilesRef.current(pointerFiles, editorRef.current);
            return true;
          }
          const mediaFile = fileList.find((f) => classifyMediaFile(f.name, f.type) !== null);
          if (mediaFile) {
            event.preventDefault();
            void insertMediaFile(mediaFile, editorRef.current);
            return true;
          }
          const imgFile = fileList.find((f) => f.type.startsWith('image/'));
          if (imgFile) {
            event.preventDefault();
            insertImageFile(imgFile, editorRef.current);
            return true;
          }
        }
        return false;
      },
      handleClickOn: (_view: any, _pos: number, node: any, nodePos: number, event: MouseEvent) => {
        if (node.type.name === 'image') {
          // Handled directly on the <img> element inside ScholarlyImageView so clicking the grey source caption input never opens Lightbox
          return false;
        }

        if (node.type.name === 'horizontalRule' || node.type.name === 'divider') {
          editorRef.current?.chain().focus().setNodeSelection(nodePos).run();
          return true;
        }

        // Check if clicked target is inside a hyperlink
        const targetEl = (event.target as HTMLElement | null)?.closest?.('a.scholarly-link') as
          | HTMLAnchorElement
          | null;
        if (targetEl) {
          event.preventDefault();
          const rawHref = targetEl.getAttribute('href') || '';
          const safeHref = sanitizeLinkUrl(rawHref);
          if (safeHref) {
            let rangeFrom = _pos;
            let rangeTo = _pos;
            const doc = _view?.state?.doc;
            if (doc) {
              const clampPos = Math.max(0, Math.min(_pos, doc.content.size));
              const $p = doc.resolve(clampPos);
              const parentStart = $p.start();
              let offset = 0;
              $p.parent.forEach((child: any, childOffset: number) => {
                const start = parentStart + childOffset;
                const end = start + child.nodeSize;
                if (
                  clampPos >= start &&
                  clampPos <= end &&
                  child.isText &&
                  child.marks?.some((m: any) => m.type.name === 'link')
                ) {
                  rangeFrom = start;
                  rangeTo = end;
                }
                offset += child.nodeSize;
              });
              void offset;
            }
            const rect = targetEl.getBoundingClientRect();
            const safePos = clampFloatingPosition(
              { top: rect.bottom + 8, left: rect.left },
              { width: 320, height: 84 },
              { width: window.innerWidth, height: window.innerHeight, padding: 12 }
            );
            setActiveLinkCard({
              href: safeHref,
              from: rangeFrom,
              to: rangeTo,
              text: (targetEl.textContent || '').trim(),
              top: safePos.top,
              left: safePos.left,
            });
          }
          return false; // Keep normal cursor selection for editing link text
        }

        setActiveLinkCard(null);
        return false;
      },
      handleScrollToSelection: (view: any) => {
        try {
          const scroller = view.dom.closest?.('.reading-layout-root') as HTMLElement | null;
          if (!scroller) return false;
          const { head } = view.state.selection;
          const coords = view.coordsAtPos(head);
          const scrollerRect = scroller.getBoundingClientRect();
          // If the caret is already visible within the scroll container, suppress ProseMirror's default scrollIntoView
          // so clicking arrows or toggling blocks NEVER causes the viewport to jump down.
          if (coords.top >= scrollerRect.top + 32 && coords.bottom <= scrollerRect.bottom - 24) {
            return true;
          }
          if (coords.top < scrollerRect.top + 32) {
            scroller.scrollTop -= scrollerRect.top + 48 - coords.top;
            return true;
          }
          if (coords.bottom > scrollerRect.bottom - 24) {
            scroller.scrollTop += coords.bottom - (scrollerRect.bottom - 48);
            return true;
          }
          return true;
        } catch {
          return true;
        }
      },
    }),
    [insertImageFile, insertMediaFile]
  );

  // Initialize TipTap ProseMirror Editor ONCE and reuse across Masail (StarterKit v3 includes Underline)
  const editor = useEditor({
    extensions: editorExtensions,
    shouldRerenderOnTransaction: false,
    content: initialEditorContent,
    editable: !masala.isSummary && !readOnly && !effectiveFocusMode,
    editorProps,
    onCreate: ({ editor: ed }) => {
      // Patch view.dom.focus so any programmatic ProseMirror focus call defaults to { preventScroll: true }
      // preventing the browser from scrolling the tall .ProseMirror contenteditable to the bottom.
      try {
        const domEl = ed.view.dom as HTMLElement;
        const origFocus = domEl.focus.bind(domEl);
        domEl.focus = (options?: FocusOptions) => {
          origFocus({ preventScroll: true, ...options });
        };
      } catch {
        // Ignore if read-only
      }
      const txt = ed.getText().trim();
      baselineFingerprintRef.current = computeDocumentContentFingerprint(ed.getJSON(), txt);
      setWordCount(
        txt
          ? txt.split(/\s+/).filter(Boolean).length
          : typeof masala.wordCount === 'number'
            ? masala.wordCount
            : 0
      );
    },
    onUpdate: ({ editor: ed, transaction }) => {
      // Ignore programmatic syncs and non-document transactions (e.g. setEditable)
      if (isSyncingContentRef.current || readOnlyRef.current || (transaction && !transaction.docChanged)) return;

      const isPassiveUpdate =
        Boolean(transaction?.getMeta?.('preserveUpdatedAt')) ||
        transaction?.getMeta?.('addToHistory') === false;

      if (skipNextPastePopoverDismissRef.current) {
        skipNextPastePopoverDismissRef.current = false;
      } else if (pasteLinkStateRef.current) {
        const cur = pasteLinkStateRef.current;
        try {
          const mappedFrom = transaction ? transaction.mapping.map(cur.from) : cur.from;
          const mappedTo = transaction ? transaction.mapping.map(cur.to) : cur.to;
          const docSize = ed.state.doc.content.size;
          const intact =
            mappedFrom >= 0 &&
            mappedTo <= docSize &&
            mappedTo >= mappedFrom &&
            ed.state.selection.from === mappedTo &&
            ed.state.doc.textBetween(mappedFrom, mappedTo) === cur.url;
          if (!intact) {
            setPasteLinkState(null);
          } else if (mappedFrom !== cur.from || mappedTo !== cur.to) {
            setPasteLinkState({ ...cur, from: mappedFrom, to: mappedTo });
          }
        } catch {
          setPasteLinkState(null);
        }
      }

      if (!isPassiveUpdate) {
        if (wordCountRafRef.current !== null) {
          window.clearTimeout(wordCountRafRef.current);
        }
        wordCountRafRef.current = window.setTimeout(() => {
          wordCountRafRef.current = null;
          if (ed.isDestroyed || !isMountedRef.current) return;
          const trimmed = ed.getText().trim();
          setWordCount(trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0);
        }, 280);
      }

      // Mark dirty only (avoid expensive ed.getJSON() allocation on every keystroke)
      isBodyDirtyRef.current = true;
      if (!isPassiveUpdate) {
        hasSubstantiveEditRef.current = true;
        setSaveStatus('unsaved');
      }
      dirtyMasalaIdRef.current = loadedMasalaIdRef.current;

      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = setTimeout(() => {
        void flushPendingSave();
      }, autoSaveDelayRef.current);
    },
  });

  editorRef.current = editor;

  // Reuse single TipTap Editor instance with pre-paint layout sync & GPU-composited settle
  useLayoutEffect(() => {
    if (!editor || !masala) return;

    const prevId = loadedMasalaIdRef.current;
    if (prevId !== masala.id) {
      // Flush any unsaved edits for the previous Masala before swapping document content
      if (isBodyDirtyRef.current) {
        void flushPendingSave(prevId);
      }
      loadedMasalaIdRef.current = masala.id;
      hydratedContentMasalaIdRef.current = null;
      hasSubstantiveEditRef.current = false;
      setConfirmDelete((v) => (v ? false : v));
      setActiveLinkCard((v) => (v ? null : v));
      setPasteLinkState((v) => (v ? null : v));
      setEmbedDialogMode((v) => (v ? null : v));
      setIsFindOpen((v) => (v ? false : v));
      setIsBackupHistoryOpen((v) => (v ? false : v));
      setPendingAiSnapshot((v) => (v ? null : v));
      setRecentBackupToast((v) => (v.visible ? { visible: false, backupFilename: null } : v));
      if (slashMenuOpenRef.current) {
        slashMenuOpenRef.current = false;
        setSlashMenuOpen(false);
      }
      setSaveStatus((v) => (v === 'saved' ? v : 'saved'));
    }

    if (masala.isSummary) {
      if (editor.isEditable) {
        isSyncingContentRef.current = true;
        try {
          editor.setEditable(false, false);
        } finally {
          isSyncingContentRef.current = false;
        }
      }
      if (typeof masala.wordCount === 'number') {
        setWordCount(masala.wordCount);
      }
      return;
    }

    if (hydratedContentMasalaIdRef.current !== masala.id) {
      hydratedContentMasalaIdRef.current = masala.id;
      const cleanTarget = masala.content ? sanitizeTipTapContent(masala.content) : '';
      const preparedTarget =
        cleanTarget && settingsRef.current.togglesStartCollapsedOnLoad
          ? collapseToggleNodesInDoc(cleanTarget)
          : cleanTarget;
      lastAppliedContentJsonRef.current = cleanTarget ? JSON.stringify(cleanTarget) : null;
      isSyncingContentRef.current = true;
      try {
        setEditorContentCleanly(editor, preparedTarget);
        const targetEditable = !readOnly && !effectiveFocusMode;
        if (editor.isEditable !== targetEditable) editor.setEditable(targetEditable, false);
        baselineFingerprintRef.current = computeDocumentContentFingerprint(
          editor.getJSON(),
          editor.getText()
        );
        guardBaselineLenRef.current = editor.getText().trim().length;
        hasSessionPreEditGuardRef.current = false;
      } finally {
        isSyncingContentRef.current = false;
      }
      const computedTextWords = (() => {
        const txt = editor.getText().trim();
        return txt ? txt.split(/\s+/).filter(Boolean).length : 0;
      })();
      const nextCount =
        computedTextWords > 0
          ? computedTextWords
          : typeof masala.wordCount === 'number'
            ? masala.wordCount
            : 0;
      setWordCount(nextCount);

      // Subtle, zero-reflow GPU-composited settle when arriving at a newly selected Masala
      if (lastAnimatedMasalaIdRef.current && lastAnimatedMasalaIdRef.current !== masala.id) {
        const el = paperTransitionRef.current;
        const reduceMotion =
          Boolean(settingsRef.current.lowRamMode) ||
          (typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
        if (el && typeof el.animate === 'function' && !reduceMotion) {
          el.animate(
            [
              { opacity: 0.62, transform: 'translate3d(0, 4px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            {
              duration: 155,
              easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
            }
          );
        }
      }
      lastAnimatedMasalaIdRef.current = masala.id;
    } else {
      // Re-hydrate if masala.content changed externally (e.g. Hadith quote insert or Backlink conversion)
      if (!isBodyDirtyRef.current && !masala.isSummary && masala.content) {
        const cleanIncoming = sanitizeTipTapContent(masala.content);
        const incomingSerialized = JSON.stringify(cleanIncoming);
        if (lastAppliedContentJsonRef.current !== incomingSerialized) {
          lastAppliedContentJsonRef.current = incomingSerialized;
          isSyncingContentRef.current = true;
          try {
            setEditorContentCleanly(editor, cleanIncoming);
            baselineFingerprintRef.current = computeDocumentContentFingerprint(
              editor.getJSON(),
              editor.getText()
            );
          } finally {
            isSyncingContentRef.current = false;
          }
          const txt = editor.getText().trim();
          setWordCount(txt ? txt.split(/\s+/).filter(Boolean).length : 0);
        }
      }
      const targetEditable = !readOnly && !effectiveFocusMode;
      if (editor.isEditable !== targetEditable) {
        isSyncingContentRef.current = true;
        try {
          editor.setEditable(targetEditable, false);
        } finally {
          isSyncingContentRef.current = false;
        }
      }
    }
  }, [editor, masala.id, masala.isSummary, masala.content, masala.wordCount, readOnly, effectiveFocusMode, flushPendingSave]);

  // Keep slashMenuOpenRef & wikiMenuOpenRef synchronized immediately
  useEffect(() => {
    slashMenuOpenRef.current = slashMenuOpen;
  }, [slashMenuOpen]);

  useEffect(() => {
    wikiMenuOpenRef.current = wikiMenuOpen;
  }, [wikiMenuOpen]);

  // Ranked active Masail candidates for [[ cross-linking & ![[ section transclusion popover
  const wikiCandidates = useMemo(
    () =>
      wikiMenuOpen
        ? rankMasalaLinkCandidates(masail, folders, wikiQuery, masala.id, 15)
        : [],
    [wikiMenuOpen, masail, folders, wikiQuery, masala.id]
  );

  const filteredWikiSections = useMemo(() => {
    if (!wikiActiveSectionMasala) return [];
    const normQ = normalizeArabicForLink(wikiSectionQuery);
    if (!normQ) return wikiSections;
    return wikiSections.filter((s) => normalizeArabicForLink(s.title).includes(normQ));
  }, [wikiActiveSectionMasala, wikiSections, wikiSectionQuery]);

  const filteredWikiBlocks = useMemo(() => {
    if (!wikiActiveSectionMasala) return [];
    const normQ = normalizeArabicForLink(wikiSectionQuery);
    if (!normQ) return wikiBlocks;
    return wikiBlocks.filter(
      (b) =>
        normalizeArabicForLink(b.text).includes(normQ) ||
        (b.sectionContext && normalizeArabicForLink(b.sectionContext).includes(normQ)) ||
        (b.mediaTitle && normalizeArabicForLink(b.mediaTitle).includes(normQ)) ||
        (b.bodyPreview && normalizeArabicForLink(b.bodyPreview).includes(normQ)) ||
        (b.timeLabel && b.timeLabel.includes(wikiSectionQuery.trim())) ||
        (b.tags && b.tags.some((t) => normalizeArabicForLink(t).includes(normQ)))
    );
  }, [wikiActiveSectionMasala, wikiBlocks, wikiSectionQuery]);

  const shownPickerSections =
    !wikiIsEmbed && (wikiTargetTab === 'blocks' || wikiTargetTab === 'media')
      ? []
      : filteredWikiSections;
  const shownPickerBlocks =
    wikiIsEmbed || wikiTargetTab === 'sections'
      ? []
      : wikiTargetTab === 'media'
        ? filteredWikiBlocks.filter((b) => b.kind === 'mediaCard' || b.kind === 'mediaComment')
        : filteredWikiBlocks;

  useEffect(() => {
    setWikiSelectedIndex(0);
  }, [wikiQuery, wikiMenuOpen]);

  const wikiSectionReqSeqRef = useRef(0);
  useEffect(() => {
    setWikiSectionSelectedIndex(0);
  }, [wikiSectionQuery, wikiActiveSectionMasala?.id, wikiTargetTab]);

  const enterSectionPickerForMasala = useCallback(
    async (
      candidate: MasalaLinkCandidate,
      options?: { preferredTab?: WikiTargetPickerTab; fromManualButton?: boolean }
    ) => {
      const reqId = ++wikiSectionReqSeqRef.current;
      wikiManualSectionPickRef.current = Boolean(options?.fromManualButton);
      setWikiActiveSectionMasala(candidate);
      setWikiSectionSelectedIndex(0);
      setWikiTargetTab(options?.preferredTab || 'all');

      const loadTargetsFromDoc = (doc: any) => {
        setWikiSections(extractDocumentSections(doc));
        setWikiBlocks(extractLinkableBlocks(doc, 180));
      };

      if (candidate.id === masala.id) {
        const liveDoc = editorRef.current && !editorRef.current.isDestroyed
          ? editorRef.current.getJSON()
          : masala.content;
        loadTargetsFromDoc(liveDoc);
        setWikiLoadingSections(false);
        return;
      }

      const inMem = masail.find((m) => m.id === candidate.id && !m.isSummary && m.content);
      const cached = masalaQuickPeekCache.get(candidate.id);
      const source = inMem || (cached?.content ? cached : null);
      if (source?.content) {
        loadTargetsFromDoc(source.content);
        setWikiLoadingSections(false);
        return;
      }
      setWikiLoadingSections(true);
      setWikiSections([]);
      setWikiBlocks([]);
      try {
        const full = await vaultService.getMasala(candidate.id);
        if (reqId !== wikiSectionReqSeqRef.current) return;
        if (full) {
          masalaQuickPeekCache.set(candidate.id, full);
          loadTargetsFromDoc(full.content);
        }
      } catch {
        if (reqId !== wikiSectionReqSeqRef.current) return;
        setWikiSections([]);
        setWikiBlocks([]);
      } finally {
        if (reqId === wikiSectionReqSeqRef.current) {
          setWikiLoadingSections(false);
        }
      }
    },
    [masail, masala.id, masala.content]
  );

  const currentDocFingerprints = useMemo<DocMatchFingerprints | undefined>(() => {
    if (!wikiMenuOpen || !wikiActiveSectionMasala) return undefined;
    const liveDoc =
      editorRef.current && !editorRef.current.isDestroyed
        ? editorRef.current.getJSON()
        : masala.content;
    return collectDocMatchFingerprints(liveDoc);
  }, [wikiMenuOpen, wikiActiveSectionMasala, masala.content]);

  const insertWikiMasalaLinkNode = useCallback(
    (
      candidate: MasalaLinkCandidate,
      anchor?: {
        targetKind?: 'masala' | 'section' | 'block' | '';
        targetLabel?: string;
        targetBlockIndex?: number | null;
        targetBlockText?: string;
        targetToggleId?: string;
        targetCommentId?: string;
      }
    ) => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed || readOnlyRef.current) return;
      const { from } = ed.state.selection;
      const deleteFrom = Math.max(0, from - wikiTriggerLength);
      const attrs: Record<string, any> = {
        masalaId: candidate.id,
        title: candidate.title,
      };
      if (anchor?.targetKind) attrs.targetKind = anchor.targetKind;
      if (anchor?.targetLabel) attrs.targetLabel = anchor.targetLabel;
      if (typeof anchor?.targetBlockIndex === 'number') {
        attrs.targetBlockIndex = anchor.targetBlockIndex;
      }
      if (anchor?.targetBlockText) attrs.targetBlockText = anchor.targetBlockText;
      if (anchor?.targetToggleId) attrs.targetToggleId = anchor.targetToggleId;
      if (anchor?.targetCommentId) attrs.targetCommentId = anchor.targetCommentId;

      ed.chain()
        .focus()
        .deleteRange({ from: deleteFrom, to: from })
        .insertContent([
          {
            type: 'masalaLink',
            attrs,
          },
          { type: 'text', text: ' ' },
        ])
        .run();
      wikiMenuOpenRef.current = false;
      wikiManualSectionPickRef.current = false;
      setWikiMenuOpen(false);
      setWikiActiveSectionMasala(null);
      setWikiSectionQuery('');
    },
    [wikiTriggerLength]
  );

  const handleSelectSectionTransclusion = useCallback(
    (candidate: MasalaLinkCandidate, sectionTitle: string, toggleId?: string) => {
      if (!wikiIsEmbed) {
        insertWikiMasalaLinkNode(
          candidate,
          sectionTitle || toggleId
            ? {
                targetKind: 'section',
                targetLabel: sectionTitle,
                targetBlockText: sectionTitle,
                ...(toggleId ? { targetToggleId: toggleId } : {}),
              }
            : undefined
        );
        return;
      }
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed || readOnlyRef.current) return;
      const { $from, from } = ed.state.selection;
      const deleteFrom = Math.max(0, from - wikiTriggerLength);

      // If triggered inside toggleTitle, place block transclusion safely inside toggleBody instead of inline title
      if ($from.parent.type.name === 'toggleTitle' && $from.depth >= 1) {
        const togglePos = $from.before($from.depth);
        const toggleNode = ed.state.doc.nodeAt(togglePos);
        if (toggleNode && toggleNode.type.name === 'toggle' && toggleNode.childCount >= 2) {
          const titleNode = toggleNode.firstChild!;
          const bodyNode = toggleNode.child(1);
          const bodyEndPos = togglePos + 1 + titleNode.nodeSize + bodyNode.nodeSize - 1;
          ed.chain()
            .focus()
            .deleteRange({ from: deleteFrom, to: from })
            .insertContentAt(bodyEndPos, {
              type: 'sectionTransclusion',
              attrs: {
                masalaId: candidate.id,
                masalaTitle: candidate.title,
                sectionTitle,
                targetToggleId: toggleId || '',
                collapsed: false,
              },
            })
            .run();
          wikiMenuOpenRef.current = false;
          wikiManualSectionPickRef.current = false;
          setWikiMenuOpen(false);
          setWikiActiveSectionMasala(null);
          setWikiSectionQuery('');
          setWikiIsEmbed(false);
          return;
        }
      }

      ed.chain()
        .focus()
        .deleteRange({ from: deleteFrom, to: from })
        .insertContent([
          {
            type: 'sectionTransclusion',
            attrs: {
              masalaId: candidate.id,
              masalaTitle: candidate.title,
              sectionTitle,
              targetToggleId: toggleId || '',
              collapsed: false,
            },
          },
          { type: 'paragraph' },
        ])
        .run();
      wikiMenuOpenRef.current = false;
      wikiManualSectionPickRef.current = false;
      setWikiMenuOpen(false);
      setWikiActiveSectionMasala(null);
      setWikiSectionQuery('');
      setWikiIsEmbed(false);
    },
    [wikiTriggerLength, wikiIsEmbed, insertWikiMasalaLinkNode]
  );

  const handleSelectBlockLink = useCallback(
    (candidate: MasalaLinkCandidate, blk: LinkableBlockItem) => {
      insertWikiMasalaLinkNode(candidate, {
        targetKind: 'block',
        targetLabel: blk.shortLabel,
        targetBlockIndex: blk.blockIndex,
        targetBlockText: blk.text,
        ...(blk.toggleId ? { targetToggleId: blk.toggleId } : {}),
        ...(blk.commentId ? { targetCommentId: blk.commentId } : {}),
      });
    },
    [insertWikiMasalaLinkNode]
  );

  const handleSelectWikiCandidate = useCallback(
    (candidate: MasalaLinkCandidate) => {
      if (wikiIsEmbed) {
        void enterSectionPickerForMasala(candidate);
        return;
      }
      insertWikiMasalaLinkNode(candidate);
    },
    [wikiIsEmbed, enterSectionPickerForMasala, insertWikiMasalaLinkNode]
  );

  useEffect(() => {
    if (!wikiMenuOpen) {
      wikiKeyHandlerRef.current = null;
      return;
    }
    wikiKeyHandlerRef.current = (key: string) => {
      if (key === 'Escape') {
        if (wikiActiveSectionMasala) {
          wikiManualSectionPickRef.current = false;
          setWikiActiveSectionMasala(null);
          setWikiSectionQuery('');
          return true;
        }
        wikiMenuOpenRef.current = false;
        setWikiMenuOpen(false);
        return true;
      }
      if (wikiActiveSectionMasala) {
        const totalOpts = 1 + shownPickerSections.length + shownPickerBlocks.length;
        if (key === 'ArrowDown') {
          setWikiSectionSelectedIndex((prev) => (prev + 1) % totalOpts);
          return true;
        }
        if (key === 'ArrowUp') {
          setWikiSectionSelectedIndex((prev) => (prev - 1 + totalOpts) % totalOpts);
          return true;
        }
        if (key === 'Enter') {
          if (wikiSectionSelectedIndex === 0) {
            if (!wikiIsEmbed) {
              insertWikiMasalaLinkNode(wikiActiveSectionMasala);
            } else {
              handleSelectSectionTransclusion(wikiActiveSectionMasala, '');
            }
            return true;
          }
          const secEnd = 1 + shownPickerSections.length;
          if (wikiSectionSelectedIndex < secEnd) {
            const sec = shownPickerSections[wikiSectionSelectedIndex - 1];
            if (sec) handleSelectSectionTransclusion(wikiActiveSectionMasala, sec.title, sec.toggleId);
            return true;
          }
          const blk = shownPickerBlocks[wikiSectionSelectedIndex - secEnd];
          if (blk) handleSelectBlockLink(wikiActiveSectionMasala, blk);
          return true;
        }
        return false;
      }
      if (wikiCandidates.length === 0) return false;
      if (key === 'ArrowDown') {
        setWikiSelectedIndex((prev) => (prev + 1) % wikiCandidates.length);
        return true;
      }
      if (key === 'ArrowUp') {
        setWikiSelectedIndex((prev) => (prev - 1 + wikiCandidates.length) % wikiCandidates.length);
        return true;
      }
      if (key === 'Enter') {
        const chosen = wikiCandidates[wikiSelectedIndex] || wikiCandidates[0];
        if (chosen) {
          handleSelectWikiCandidate(chosen);
          return true;
        }
      }
      return false;
    };
    return () => {
      wikiKeyHandlerRef.current = null;
    };
  }, [
    wikiMenuOpen,
    wikiCandidates,
    wikiSelectedIndex,
    wikiActiveSectionMasala,
    wikiSectionSelectedIndex,
    shownPickerSections,
    shownPickerBlocks,
    wikiIsEmbed,
    insertWikiMasalaLinkNode,
    handleSelectWikiCandidate,
    handleSelectSectionTransclusion,
    handleSelectBlockLink,
  ]);

  // Insert clickable mediaTimestamp node (with optional rich formatting, colors, multi-line body & native TipTap toggle!)
  // NEVER overwrites a video/audio/embed/bookmark/block card, NEVER inserts before it, and NEVER nests toggles inside each other!
  const insertMediaTimestampNode = useCallback(
    (
      seconds: number,
      mediaSrc?: string,
      mediaTitle?: string,
      comment?: string,
      extra?: {
        endTime?: number;
        commentTitle?: string;
        commentDoc?: any;
        colorKey?: MediaCommentColorKey;
        asToggle?: boolean;
        sourceNodePos?: number;
        batch?: Array<{
          seconds: number;
          endTime?: number;
          comment?: string;
          commentTitle?: string;
          commentDoc?: any;
          colorKey?: string;
          asToggle?: boolean;
        }>;
      }
    ) => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed || readOnlyRef.current) return false;
      const safeSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
      const label = formatMediaTimestamp(safeSeconds);
      const players = mediaPlayerRegistry.listPlayers(paneId);
      const resolvedTitle =
        mediaTitle ||
        (mediaSrc ? players.find((p) => p.src === mediaSrc)?.title : '') ||
        '';
      const displayTitle = players.length > 1 || Boolean(resolvedTitle) ? resolvedTitle : '';

      const MEDIA_CARD_TYPES = new Set([
        'embedBlock',
        'bookmarkBlock',
        'videoBlock',
        'audioBlock',
      ]);
      const BLOCK_ATOM_TYPES = new Set([
        ...MEDIA_CARD_TYPES,
        'image',
        'externalFile',
        'quranVerse',
        'sectionTransclusion',
      ]);

      // Helper: find the exact end position directly AFTER the originating media card (top-level safe!)
      const findMediaCardEndPos = (): number | null => {
        const doc = ed.state.doc;
        if (typeof extra?.sourceNodePos === 'number' && extra.sourceNodePos >= 0) {
          const candidate = doc.nodeAt(extra.sourceNodePos);
          if (candidate && MEDIA_CARD_TYPES.has(candidate.type.name)) {
            return extra.sourceNodePos + candidate.nodeSize;
          }
        }
        if (mediaSrc) {
          let foundEnd: number | null = null;
          doc.descendants((n, pos) => {
            if (
              foundEnd === null &&
              MEDIA_CARD_TYPES.has(n.type.name) &&
              (n.attrs?.url === mediaSrc || n.attrs?.src === mediaSrc)
            ) {
              foundEnd = pos + n.nodeSize;
              return false;
            }
          });
          return foundEnd;
        }
        return null;
      };

      const toFlatNodes = (val: any): any[] => (Array.isArray(val) ? val : [val]);

      // Atomic batch insert (e.g. "إدراج الكل كطيات") — guaranteed flat sibling blocks right AFTER the video card!
      if (Array.isArray(extra?.batch) && extra.batch.length > 0) {
        const flatNodes: any[] = [];
        for (const item of extra.batch) {
          const itemSec = Math.max(0, Math.floor(Number.isFinite(item.seconds) ? item.seconds : 0));
          const built = buildTipTapNodesFromMediaComment({
            seconds: itemSec,
            endTime: item.endTime,
            label: formatMediaTimestamp(itemSec),
            mediaSrc: mediaSrc || '',
            mediaTitle: displayTitle,
            commentTitle: item.commentTitle,
            commentBody: item.comment,
            commentDoc: item.commentDoc,
            colorKey: item.colorKey as MediaCommentColorKey | undefined,
            asToggle: Boolean(item.asToggle),
          });
          flatNodes.push(...toFlatNodes(built));
        }
        const cardEnd = findMediaCardEndPos();
        const safePos =
          cardEnd !== null
            ? Math.min(Math.max(0, cardEnd), ed.state.doc.content.size)
            : ed.state.doc.content.size;
        ed.chain().insertContentAt(safePos, flatNodes).run();
        return true;
      }

      const builtContent = buildTipTapNodesFromMediaComment({
        seconds: safeSeconds,
        endTime: extra?.endTime,
        label,
        mediaSrc: mediaSrc || '',
        mediaTitle: displayTitle,
        commentTitle: extra?.commentTitle,
        commentBody: comment,
        commentDoc: extra?.commentDoc,
        colorKey: extra?.colorKey,
        asToggle: Boolean(extra?.asToggle),
      });

      const isRichCommentOrToggle = Boolean(
        comment?.trim() || extra?.commentTitle?.trim() || extra?.commentDoc || extra?.asToggle
      );

      // When triggered from a video/audio card's comments tray, ALWAYS insert directly AFTER that card
      // (never before the video where the caret happened to sit, and never nested inside another toggle!)
      if (isRichCommentOrToggle && (typeof extra?.sourceNodePos === 'number' || mediaSrc)) {
        const cardEnd = findMediaCardEndPos();
        if (cardEnd !== null) {
          const safePos = Math.min(Math.max(0, cardEnd), ed.state.doc.content.size);
          ed.chain().insertContentAt(safePos, toFlatNodes(builtContent)).run();
          return true;
        }
      }

      const sel = ed.state.selection as any;
      const selectedNodeType: string | undefined = sel?.node?.type?.name;
      const isBlockAtomSelected = Boolean(selectedNodeType && BLOCK_ATOM_TYPES.has(selectedNodeType));

      let insertAfterPos: number | null = null;
      if (isBlockAtomSelected) {
        insertAfterPos = sel.to;
      } else if (sel && sel.from !== sel.to) {
        let containsMediaBlock = false;
        ed.state.doc.nodesBetween(sel.from, sel.to, (n) => {
          if (BLOCK_ATOM_TYPES.has(n.type.name)) {
            containsMediaBlock = true;
            return false;
          }
        });
        if (containsMediaBlock) {
          insertAfterPos = sel.to;
        }
      }

      if (insertAfterPos !== null) {
        const safePos = Math.min(Math.max(0, insertAfterPos), ed.state.doc.content.size);
        ed.chain().insertContentAt(safePos, toFlatNodes(builtContent)).run();
        return true;
      }

      // Normal text cursor: if it's a single plain chip (no comment/title/toggle), insert inline cleanly
      if (!isRichCommentOrToggle) {
        ed.chain()
          .focus()
          .insertContent([
            {
              type: 'mediaTimestamp',
              attrs: {
                seconds: safeSeconds,
                label,
                mediaSrc: mediaSrc || '',
                mediaTitle: displayTitle,
              },
            },
            { type: 'text', text: ' ' },
          ])
          .run();
        return true;
      }

      ed.chain().focus().insertContent(builtContent).run();
      return true;
    },
    [paneId]
  );

  const triggerSmartTimestampInsert = useCallback(() => {
    if (readOnlyRef.current) return false;
    const activePlayer = mediaPlayerRegistry.getActiveOrNearest(paneId);
    const players = mediaPlayerRegistry.listPlayers(paneId);
    // When multiple videos exist in the same Masala, open the picker so user chooses which video!
    if (players.length > 1) {
      setTimestampPromptValue(
        activePlayer ? formatMediaTimestamp(activePlayer.seconds) : '00:00'
      );
      setTimestampPromptMediaSrc(activePlayer?.mediaSrc || players[0]?.src || '');
      setTimestampPromptComment('');
      setTimestampPromptError(null);
      setTimestampPromptOpen(true);
      return true;
    }
    if (activePlayer) {
      return insertMediaTimestampNode(
        activePlayer.seconds,
        activePlayer.mediaSrc,
        activePlayer.mediaTitle
      );
    }
    setTimestampPromptValue('00:00');
    setTimestampPromptMediaSrc('');
    setTimestampPromptComment('');
    setTimestampPromptError(null);
    setTimestampPromptOpen(true);
    return true;
  }, [paneId, insertMediaTimestampNode]);

  triggerSmartTimestampInsertRef.current = triggerSmartTimestampInsert;

  // Listen for "إدراج طابع زمني" clicks from MP3 / MP4 / YouTube player blocks in this pane
  useEffect(() => {
    const onInsertTs = (evt: Event) => {
      const detail = (
        evt as CustomEvent<{
          paneId?: string;
          seconds?: number;
          endTime?: number;
          mediaSrc?: string;
          mediaTitle?: string;
          sourceNodePos?: number;
          comment?: string;
          commentTitle?: string;
          commentDoc?: any;
          colorKey?: MediaCommentColorKey;
          asToggle?: boolean;
          batch?: Array<{
            seconds: number;
            endTime?: number;
            comment?: string;
            commentTitle?: string;
            commentDoc?: any;
            colorKey?: string;
            asToggle?: boolean;
          }>;
        }>
      ).detail;
      if (!detail || detail.paneId !== paneId || readOnlyRef.current) return;
      insertMediaTimestampNode(
        detail.seconds || 0,
        detail.mediaSrc,
        detail.mediaTitle,
        detail.comment,
        {
          endTime: detail.endTime,
          commentTitle: detail.commentTitle,
          commentDoc: detail.commentDoc,
          colorKey: detail.colorKey,
          asToggle: detail.asToggle,
          sourceNodePos: detail.sourceNodePos,
          batch: detail.batch,
        }
      );
    };
    window.addEventListener(INSERT_MEDIA_TIMESTAMP_EVENT, onInsertTs);
    return () => window.removeEventListener(INSERT_MEDIA_TIMESTAMP_EVENT, onInsertTs);
  }, [paneId, insertMediaTimestampNode]);

  // Inline Date Picker & Hijri <-> Gregorian Converter state (/date or clicking a dateChip)
  const [datePopoverState, setDatePopoverState] = useState<{
    isOpen: boolean;
    mode: 'insert' | 'edit';
    pos: number | null;
    position: { top: number; left: number };
    initialAttrs: Partial<DateChipAttributes> | null;
  }>({
    isOpen: false,
    mode: 'insert',
    pos: null,
    position: { top: 180, left: 240 },
    initialAttrs: null,
  });

  const openDatePopoverForInsert = useCallback(() => {
    const ed = editorRef.current;
    let posCoords = { top: 200, left: Math.max(24, window.innerWidth / 2 - 195) };
    if (ed && !ed.isDestroyed) {
      try {
        const coords = ed.view.coordsAtPos(ed.state.selection.from);
        posCoords = { top: coords.bottom + 8, left: coords.left - 180 };
      } catch {
        // fallback to centered coordinates
      }
    }
    setDatePopoverState({
      isOpen: true,
      mode: 'insert',
      pos: null,
      position: posCoords,
      initialAttrs: {
        isoDate: getTodayIsoDate(),
        calendarMode: 'hijri',
        format: 'full',
        numeralStyle: 'arabic-indic',
      },
    });
  }, []);

  const handleEditDateChip = useCallback(
    (attrs: DateChipAttributes, pos: number, anchorRect: DOMRect) => {
      setDatePopoverState({
        isOpen: true,
        mode: 'edit',
        pos,
        position: { top: anchorRect.bottom + 8, left: anchorRect.left - 140 },
        initialAttrs: attrs,
      });
    },
    []
  );

  const handleConfirmDateChip = useCallback(
    (attrs: DateChipAttributes) => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) {
        setDatePopoverState((prev) => ({ ...prev, isOpen: false }));
        return;
      }
      if (datePopoverState.mode === 'edit' && typeof datePopoverState.pos === 'number') {
        const nodeAtPos = ed.state.doc.nodeAt(datePopoverState.pos);
        if (nodeAtPos && nodeAtPos.type.name === 'dateChip') {
          const tr = ed.state.tr.setNodeMarkup(datePopoverState.pos, undefined, {
            ...nodeAtPos.attrs,
            ...attrs,
          });
          ed.view.dispatch(tr);
          ed.commands.focus();
          setDatePopoverState((prev) => ({ ...prev, isOpen: false }));
          return;
        }
      }
      ed.chain()
        .focus()
        .insertContent([
          {
            type: 'dateChip',
            attrs,
          },
          { type: 'text', text: ' ' },
        ])
        .run();
      setDatePopoverState((prev) => ({ ...prev, isOpen: false }));
    },
    [datePopoverState.mode, datePopoverState.pos]
  );

  // Offline Quran Verse Quick-Inserter Popover (/verse or \آية)
  const [quranVersePopover, setQuranVersePopover] = useState<{
    isOpen: boolean;
    position: { top: number; left: number };
  }>({
    isOpen: false,
    position: { top: 180, left: 240 },
  });

  const openQuranVersePopover = useCallback(() => {
    const ed = editorRef.current;
    let posCoords = { top: 190, left: Math.max(24, window.innerWidth / 2 - 220) };
    if (ed && !ed.isDestroyed) {
      try {
        const coords = ed.view.coordsAtPos(ed.state.selection.from);
        posCoords = { top: coords.bottom + 8, left: coords.left - 220 };
      } catch {
        // fallback to centered coordinates
      }
    }
    setQuranVersePopover({
      isOpen: true,
      position: posCoords,
    });
  }, []);

  const handleConfirmQuranVerse = useCallback((payload: QuranVerseInsertionPayload) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) {
      setQuranVersePopover((prev) => ({ ...prev, isOpen: false }));
      return;
    }
    const enriched: QuranVerseInsertionPayload =
      isTadabburMode && !payload.size ? { ...payload, size: 'xs' } : payload;
    ed.chain().focus().insertQuranVerse(enriched).run();
    setQuranVersePopover((prev) => ({ ...prev, isOpen: false }));
  }, [isTadabburMode]);

  // Listen for external Quran verse insertions (e.g. "إدراج للتدبر" from Surah Reader beside this editor)
  useEffect(() => {
    const handleExternalInsert = (e: Event) => {
      const detail = (e as CustomEvent<{ paneId?: string; verse?: QuranVerseInsertionPayload }>).detail;
      if (!detail?.verse) return;
      if (detail.paneId && detail.paneId !== paneId) return;
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed || readOnlyRef.current) return;
      const versePayload =
        isTadabburMode && !detail.verse.size
          ? { ...detail.verse, size: 'xs' as const }
          : detail.verse;
      ed.chain().focus().insertQuranVerse(versePayload).run();
    };
    window.addEventListener('jami-insert-quran-verse', handleExternalInsert as EventListener);
    return () => {
      window.removeEventListener('jami-insert-quran-verse', handleExternalInsert as EventListener);
    };
  }, [paneId, isTadabburMode]);

  const editorContextValue = useMemo(
    () => ({
      ...settings,
      __isReadingMode: Boolean(readOnly || effectiveFocusMode),
    }),
    [settings, readOnly, effectiveFocusMode]
  );

  const handleOpenPdfReader = useCallback((req: PdfReaderLaunchRequest) => {
    if (!req?.filePath) return;
    setPdfReaderState({
      filePath: req.filePath,
      displayName: req.displayName || 'مستند PDF',
      page: req.page && req.page >= 1 ? req.page : 1,
      pdfPageCount: req.pdfPageCount ?? null,
      mode: req.mode === 'modal' ? 'modal' : 'split',
      nodePos: req.nodePos,
      bookmarks: req.bookmarks || [],
    });
  }, []);

  const handleSaveBookmarkFromPdfReader = useCallback((page: number, label: string) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || !pdfReaderState || typeof pdfReaderState.nodePos !== 'number') {
      return;
    }
    const targetNode = ed.state.doc.nodeAt(pdfReaderState.nodePos);
    if (!targetNode || targetNode.type.name !== 'externalFile') return;
    const existing = normalizeExternalFileBookmarks(targetNode.attrs.bookmarks);
    const updated = [
      ...existing,
      { id: `bm_${Date.now().toString(36)}`, page, label },
    ];
    const tr = ed.state.tr.setNodeMarkup(pdfReaderState.nodePos, undefined, {
      ...targetNode.attrs,
      bookmarks: JSON.stringify(updated),
    });
    ed.view.dispatch(tr);
    setPdfReaderState((prev) => (prev ? { ...prev, bookmarks: updated } : null));
  }, [pdfReaderState]);

  const handleInsertCitationFromPdfReader = useCallback((citationText: string) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || readOnlyRef.current) return;
    ed.chain().focus().insertContent(`${citationText} `).run();
  }, []);

  const workspaceContextValue = useMemo(
    () => ({
      paneId,
      currentMasalaId: masala.id,
      masail,
      folders,
      onOpenMasala: onSelectMasala,
      onOpenInNewTab,
      onOpenInSplitView,
      onEditDateChip: handleEditDateChip,
      onOpenPdfReader: handleOpenPdfReader,
    }),
    [
      paneId,
      masala.id,
      masail,
      folders,
      onSelectMasala,
      onOpenInNewTab,
      onOpenInSplitView,
      handleEditDateChip,
      handleOpenPdfReader,
    ]
  );

  // Slash Commands (`/`) & Cross-Link (`[[`) Trigger Detector
  const triggerContextRef = useRef({ masala, masail, folders, enterSectionPickerForMasala });
  triggerContextRef.current = { masala, masail, folders, enterSectionPickerForMasala };

  useEffect(() => {
    if (!editor) return;

    const updateTriggerDetectors = (evt?: { transaction?: { docChanged?: boolean; selectionSet?: boolean } }) => {
      if (evt?.transaction && !evt.transaction.docChanged && !evt.transaction.selectionSet) return;
      if (editor.view.composing) return;
      const {
        masala: curMasala,
        masail: curMasail,
        folders: curFolders,
        enterSectionPickerForMasala: enterPicker,
      } = triggerContextRef.current;
      if (readOnlyRef.current) {
        if (slashMenuOpenRef.current) {
          slashMenuOpenRef.current = false;
          setSlashMenuOpen(false);
        }
        if (wikiMenuOpenRef.current) {
          wikiMenuOpenRef.current = false;
          setWikiMenuOpen(false);
        }
        return;
      }

      const { selection } = editor.state;
      if (!selection.empty) {
        if (slashMenuOpenRef.current) {
          slashMenuOpenRef.current = false;
          setSlashMenuOpen(false);
        }
        if (wikiMenuOpenRef.current) {
          wikiMenuOpenRef.current = false;
          setWikiMenuOpen(false);
        }
        return;
      }

      const { $from } = selection;
      const isInToggleTitle = $from.parent.type.name === 'toggleTitle';
      const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC');

      // 1. Check [[ Masala cross-link or ![[ Section transclusion trigger first
      const wikiDetected = detectWikiEmbedTrigger(textBefore);
      if (wikiDetected.active) {
        try {
          const coords = editor.view.coordsAtPos(selection.from);
          setWikiMenuPos({
            top: coords.bottom + 8,
            left: coords.left - 180,
          });
        } catch {
          // ignore transient coordinate failure
        }
        const mQuery = wikiDetected.masalaQuery ?? wikiDetected.query;
        setWikiQuery(mQuery);
        setWikiSectionQuery(wikiDetected.sectionQuery || '');
        setWikiIsEmbed(Boolean(wikiDetected.isEmbed));
        setWikiTriggerLength(wikiDetected.triggerLength);
        if (!wikiDetected.hasHash) {
          if (!wikiManualSectionPickRef.current && wikiActiveSectionMasalaRef.current) {
            setWikiActiveSectionMasala(null);
          }
        } else if (!wikiActiveSectionMasalaRef.current) {
          if (!mQuery.trim()) {
            const selfFolder = curFolders.find((f) => f.id === curMasala.folderId);
            const selfCandidate: MasalaLinkCandidate = {
              id: curMasala.id,
              title: curMasala.title || 'هذه المسألة',
              folderId: curMasala.folderId ?? null,
              folderName: selfFolder?.name || 'غير مصنف',
              folderColor: selfFolder?.color,
              snippet: '',
              tags: curMasala.tags || [],
              updatedAt: curMasala.updatedAt || '',
            };
            void enterPicker(selfCandidate, {
              preferredTab: wikiDetected.anchorKind === 'block' ? 'blocks' : 'all',
            });
          } else {
            const firstMatch = rankMasalaLinkCandidates(curMasail, curFolders, mQuery, curMasala.id, 1)[0];
            if (firstMatch) {
              void enterPicker(firstMatch, {
                preferredTab: wikiDetected.anchorKind === 'block' ? 'blocks' : 'all',
              });
            }
          }
        }
        wikiMenuOpenRef.current = true;
        setWikiMenuOpen(true);
        if (slashMenuOpenRef.current) {
          slashMenuOpenRef.current = false;
          setSlashMenuOpen(false);
        }
        return;
      } else if (wikiMenuOpenRef.current) {
        wikiMenuOpenRef.current = false;
        wikiManualSectionPickRef.current = false;
        setWikiMenuOpen(false);
        setWikiActiveSectionMasala(null);
        setWikiIsEmbed(false);
      }

      // 2. Check / slash command trigger (only outside toggleTitle headings)
      if (isInToggleTitle) {
        if (slashMenuOpenRef.current) {
          slashMenuOpenRef.current = false;
          setSlashMenuOpen(false);
        }
        return;
      }
      const detected = detectSlashTrigger(textBefore);
      if (detected.active) {
        try {
          const coords = editor.view.coordsAtPos(selection.from);
          setSlashMenuPos({
            top: coords.bottom + 8,
            left: coords.left - 160,
          });
        } catch {
          // ignore transient coordinate failure
        }
        setSlashFilterQuery(detected.query);
        setSlashTriggerLength(detected.triggerLength);
        setSlashTriggerChar(detected.triggerChar || '/');
        slashMenuOpenRef.current = true;
        setSlashMenuOpen(true);
      } else if (slashMenuOpenRef.current) {
        slashMenuOpenRef.current = false;
        setSlashMenuOpen(false);
      }
    };

    editor.on('transaction', updateTriggerDetectors);
    editor.on('selectionUpdate', updateTriggerDetectors);
    return () => {
      editor.off('transaction', updateTriggerDetectors);
      editor.off('selectionUpdate', updateTriggerDetectors);
    };
  }, [editor]);

  // Image & Local Media Upload Triggers
  const handleTriggerImageUpload = () => {
    fileInputRef.current?.click();
  };

  const handleTriggerAudioUpload = () => {
    audioInputRef.current?.click();
  };

  const handleTriggerVideoUpload = () => {
    videoInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && editor) {
      insertImageFile(file, editor);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleMediaFileChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    inputRef: React.RefObject<HTMLInputElement | null>
  ) => {
    const file = e.target.files?.[0];
    if (file && editor) {
      void insertMediaFile(file, editor);
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  const handlePasteLinkChoice = useCallback((choice: PasteLinkChoice) => {
    const state = pasteLinkStateRef.current;
    const ed = editorRef.current;
    setPasteLinkState(null);
    if (!state || !ed || ed.isDestroyed || choice === 'url') {
      return;
    }

    const { url, from, to } = state;
    const target = parseEmbedTarget(url);
    const docSize = ed.state.doc.content.size;
    const safeFrom = Math.max(0, Math.min(from, docSize));
    const safeTo = Math.max(safeFrom, Math.min(to, docSize));

    if (choice === 'mention') {
      ed.chain()
        .focus()
        .deleteRange({ from: safeFrom, to: safeTo })
        .insertContent([
          {
            type: 'linkMention',
            attrs: {
              url,
              title: target.defaultTitle,
              favicon: target.faviconUrl,
              provider: target.provider,
              metaFetched: false,
            },
          },
          { type: 'text', text: ' ' },
        ])
        .run();
      return;
    }

    if (choice === 'embed') {
      ed.chain()
        .focus()
        .deleteRange({ from: safeFrom, to: safeTo })
        .insertContent([
          {
            type: 'embedBlock',
            attrs: {
              url,
              embedUrl: target.embedUrl,
              title: target.defaultTitle,
              provider: target.provider,
              kind: target.kind,
              width: settingsRef.current.defaultVideoWidth || 'full',
              metaFetched: false,
            },
          },
          { type: 'paragraph' },
        ])
        .run();
      return;
    }

    if (choice === 'bookmark') {
      ed.chain()
        .focus()
        .deleteRange({ from: safeFrom, to: safeTo })
        .insertContent([
          {
            type: 'bookmarkBlock',
            attrs: {
              url,
              title: target.defaultTitle,
              description: '',
              image: target.thumbnailUrl || '',
              favicon: target.faviconUrl,
              siteName: target.providerLabel,
              provider: target.provider,
              metaFetched: false,
            },
          },
          { type: 'paragraph' },
        ])
        .run();
    }
  }, []);

  const handleInsertEmbedFromDialog = useCallback((url: string, mode: 'embed' | 'bookmark') => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return;
    const target = parseEmbedTarget(url);
    if (mode === 'embed') {
      ed.chain()
        .focus()
        .insertContent([
          {
            type: 'embedBlock',
            attrs: {
              url,
              embedUrl: target.embedUrl,
              title: target.defaultTitle,
              provider: target.provider,
              kind: target.kind,
              width: settingsRef.current.defaultVideoWidth || 'full',
              metaFetched: false,
            },
          },
          { type: 'paragraph' },
        ])
        .run();
    } else {
      ed.chain()
        .focus()
        .insertContent([
          {
            type: 'bookmarkBlock',
            attrs: {
              url,
              title: target.defaultTitle,
              description: '',
              image: target.thumbnailUrl || '',
              favicon: target.faviconUrl,
              siteName: target.providerLabel,
              provider: target.provider,
              metaFetched: false,
            },
          },
          { type: 'paragraph' },
        ])
        .run();
    }
  }, []);

  // Tag Management
  const handleAddTag = () => {
    const tag = tagInput.trim().replace(/^#/, '');
    if (!tag) return;
    const currentTags = masala.tags || [];
    if (!currentTags.includes(tag)) {
      void Promise.resolve(onUpdateMasala({ tags: [...currentTags, tag] }, masala.id)).catch((err) => {
        console.error('Failed to add tag:', err);
      });
    }
    setTagInput('');
    setShowTagInput(false);
  };

  const handleRemoveTag = (tagToRemove: string) => {
    const currentTags = masala.tags || [];
    void Promise.resolve(onUpdateMasala({ tags: currentTags.filter((t) => t !== tagToRemove) }, masala.id)).catch((err) => {
      console.error('Failed to remove tag:', err);
    });
  };

  // Track chapter count and footnote count for toolbar badges (debounced & only on docChanged)
  useEffect(() => {
    if (!editor) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const updateCounts = () => {
      let count = 0;
      let fnCount = 0;
      const seen = new Set<string>();
      editor.state.doc.descendants((node) => {
        if (node.type.name === 'footnote') {
          fnCount++;
        } else if (node.type.name === 'heading') {
          const text = node.textContent.trim();
          if (text) {
            count++;
            seen.add(text);
          }
        } else if (node.type.name === 'toggle' || node.type.name === 'toggleBlock') {
          const titleFromChild =
            node.firstChild?.type?.name === 'toggleTitle' ? node.firstChild.textContent.trim() : '';
          const title =
            titleFromChild ||
            String(node.attrs?.title || '').trim() ||
            node.textContent.trim().split('\n')[0]?.trim();
          if (title) {
            count++;
            seen.add(title);
          }
        } else if (node.type.name === 'paragraph') {
          const text = node.textContent.trim();
          if (text && !seen.has(text)) {
            if (
              /^(فصل|الفصل|الباب|باب|مبحث|المبحث|مطلب|المطلب|فرع|الفرع|تمهيد|مقدمة|خاتمة)\b/i.test(
                text
              )
            ) {
              count++;
              seen.add(text);
            }
          }
        }
      });
      setChapterCount(count);
      setFootnoteCount(fnCount);
    };

    const scheduleCounts = ({ transaction }: { transaction?: { docChanged?: boolean } }) => {
      if (transaction && !transaction.docChanged) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(updateCounts, 140);
    };

    updateCounts();
    editor.on('transaction', scheduleCounts);
    return () => {
      if (timer) clearTimeout(timer);
      editor.off('transaction', scheduleCounts);
    };
  }, [editor]);

  // Open footnotes panel on request event (scoped strictly to this paneId)
  useEffect(() => {
    const handleOpenFn = (e: Event) => {
      const eventPaneId = (e as CustomEvent<{ paneId?: string }>)?.detail?.paneId;
      if (eventPaneId && eventPaneId !== paneId) return;
      setIsFootnotesOpen(true);
    };
    window.addEventListener('jami-open-footnotes', handleOpenFn);
    return () => window.removeEventListener('jami-open-footnotes', handleOpenFn);
  }, [paneId]);

  // =========================================================================
  // Mission-Critical Zero-Data-Loss Auto-Backup Guardrail (AlJami_Vault/Backups)
  // =========================================================================
  const showDiscreetBackupBadge = useCallback((backupFilename: string | null) => {
    if (backupToastTimerRef.current) {
      clearTimeout(backupToastTimerRef.current);
    }
    setRecentBackupToast({ visible: true, backupFilename });
    backupToastTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) {
        setRecentBackupToast({ visible: false, backupFilename: null });
      }
    }, 5500);
  }, []);

  useEffect(() => {
    return () => {
      if (backupToastTimerRef.current) {
        clearTimeout(backupToastTimerRef.current);
      }
    };
  }, []);

  // Step A: Silent Disk Backup Trigger (flushes any dirty editor state to disk before snapshotting)
  const triggerPreAiDiskBackup = useCallback(
    async (
      masalaId: string,
      reason: BackupReason = 'pre_ai_edit',
      label?: string
    ): Promise<{ ok: boolean; backupFilename: string | null; timestamp: string | null }> => {
      try {
        if (isBodyDirtyRef.current && loadedMasalaIdRef.current === masalaId) {
          await flushPendingSave(masalaId);
        }
        const res = await vaultService.createMasalaBackup(masalaId, reason, label);
        return {
          ok: Boolean(res?.success),
          backupFilename: res?.backupFilename || null,
          timestamp: res?.timestamp || null,
        };
      } catch (err) {
        console.warn('Backup disk snapshot warning:', err);
        return { ok: false, backupFilename: null, timestamp: null };
      }
    },
    [flushPendingSave]
  );

  // 4-Step Execution Sequence: Disk Backup -> In-Memory TipTap Snapshot -> Apply Mutation -> Floating Safety Bar
  const runGuardedAiMutation = useCallback(
    async (
      mutator: () => void,
      options?: { label?: string; reason?: BackupReason }
    ) => {
      const ed = editorRef.current;
      const targetMasalaId = loadedMasalaIdRef.current;
      if (!ed || ed.isDestroyed || !targetMasalaId) return;

      const actionLabel = options?.label || 'تعديل تلقائي / ذكاء اصطناعي';
      const reason: BackupReason = options?.reason || 'pre_ai_edit';

      // Step A: Permanent disk micro-backup in AlJami_Vault/Backups/
      const diskResult = await triggerPreAiDiskBackup(targetMasalaId, reason, actionLabel);

      // Guard against user switching Masail while backup request was in flight
      if (!isMountedRef.current || loadedMasalaIdRef.current !== targetMasalaId) return;

      // Step B: Save instant zero-latency in-memory TipTap JSON snapshot (preserve original baseline on chained edits)
      const inMemoryJson = ed.getJSON();
      const originalTitle = masalaTitleRef.current;

      // Step C: Apply content transformation to TipTap editor
      mutator();

      // Step D: Show floating safety bar + discreet Backups indicator
      setPendingAiSnapshot((prev) => {
        if (prev && prev.masalaId === targetMasalaId) {
          return {
            ...prev,
            actionLabel,
            backupSavedToDisk: prev.backupSavedToDisk || diskResult.ok,
            backupFilename: diskResult.backupFilename || prev.backupFilename,
          };
        }
        return {
          masalaId: targetMasalaId,
          contentJson: inMemoryJson,
          title: originalTitle,
          actionLabel,
          backupSavedToDisk: diskResult.ok,
          backupFilename: diskResult.backupFilename,
        };
      });
    },
    [triggerPreAiDiskBackup]
  );

  const handleKeepAiChanges = useCallback(async () => {
    const snap = pendingAiSnapshot;
    setPendingAiSnapshot(null);
    await flushPendingSave();
    if (snap?.backupSavedToDisk) {
      showDiscreetBackupBadge(snap.backupFilename);
    }
  }, [pendingAiSnapshot, flushPendingSave, showDiscreetBackupBadge]);

  const handleRevertAiChanges = useCallback(() => {
    const ed = editorRef.current;
    const snap = pendingAiSnapshot;
    if (!ed || ed.isDestroyed || !snap || snap.masalaId !== loadedMasalaIdRef.current) {
      setPendingAiSnapshot(null);
      return;
    }

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    const cleanSnapshot = sanitizeTipTapContent(snap.contentJson);
    isSyncingContentRef.current = true;
    try {
      setEditorContentCleanly(ed, cleanSnapshot);
    } finally {
      isSyncingContentRef.current = false;
    }

    const plainText = ed.getText();
    const words = plainText.trim() ? plainText.trim().split(/\s+/).filter(Boolean).length : 0;
    setWordCount(words);
    setPendingAiSnapshot(null);

    // Route revert through flushPendingSave so it uses the serialized save chain,
    // revision counter, inFlightSavesRef, trackVaultWrite, and keeps dirty=true on failure.
    isBodyDirtyRef.current = true;
    hasSubstantiveEditRef.current = true;
    dirtyMasalaIdRef.current = snap.masalaId;
    titleRevertFailedForIdRef.current = null;
    setSaveStatus('saving');
    if (snap.title !== masalaTitleRef.current) {
      const tSeq = (titleSaveSeqRef.current[snap.masalaId] = (titleSaveSeqRef.current[snap.masalaId] || 0) + 1);
      void Promise.resolve(onUpdateMasala({ title: snap.title }, snap.masalaId)).then(
        () => {
          if (titleRevertFailedForIdRef.current === snap.masalaId) {
            titleRevertFailedForIdRef.current = null;
          }
        },
        () => {
          if (
            loadedMasalaIdRef.current === snap.masalaId &&
            titleSaveSeqRef.current[snap.masalaId] === tSeq
          ) {
            titleRevertFailedForIdRef.current = snap.masalaId;
            if (isMountedRef.current) setSaveStatus('unsaved');
          }
        }
      );
    }
    void flushPendingSave(snap.masalaId, false, false);
  }, [pendingAiSnapshot, onUpdateMasala, flushPendingSave]);

  const handleRestoredFromDisk = useCallback(
    (restored: Masala, backupFilename: string) => {
      const ed = editorRef.current;
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      // Advance both revision & persisted counters for this Masala so any in-flight pre-restore save aborts cleanly.
      const nextRev = (latestRevisionByMasalaRef.current[restored.id] || 0) + 1;
      latestRevisionByMasalaRef.current[restored.id] = nextRev;
      persistedRevisionByMasalaRef.current[restored.id] = nextRev;
      titleRevertFailedForIdRef.current = null;

      isBodyDirtyRef.current = false;
      hasSubstantiveEditRef.current = false;
      if (dirtyMasalaIdRef.current === restored.id) {
        dirtyMasalaIdRef.current = null;
      }
      setPendingAiSnapshot(null);

      if (ed && !ed.isDestroyed && restored.id === loadedMasalaIdRef.current) {
        const cleanRestored = restored.content ? sanitizeTipTapContent(restored.content) : '';
        lastAppliedContentJsonRef.current = cleanRestored ? JSON.stringify(cleanRestored) : null;
        hydratedContentMasalaIdRef.current = restored.id;
        const targetEditable = !readOnlyRef.current && !effectiveFocusMode;
        isSyncingContentRef.current = true;
        try {
          setEditorContentCleanly(ed, cleanRestored);
          if (ed.isEditable !== targetEditable) ed.setEditable(targetEditable, false);
          baselineFingerprintRef.current = computeDocumentContentFingerprint(
            ed.getJSON(),
            ed.getText()
          );
          guardBaselineLenRef.current = ed.getText().trim().length;
          hasSessionPreEditGuardRef.current = false;
        } finally {
          isSyncingContentRef.current = false;
        }
        const plainText = ed.getText();
        const words =
          typeof restored.wordCount === 'number'
            ? restored.wordCount
            : plainText.trim()
              ? plainText.trim().split(/\s+/).filter(Boolean).length
              : 0;
        setWordCount(words);
      }

      setSaveStatus('saved');
      setLastSavedTime(AR_TIME_FORMATTER.format(new Date()));
      onReplaceMasalaFromDisk?.(restored);
      setImageNotice(`تمت استعادة النسخة الاحتياطية (${backupFilename}) بنجاح.`);
      setTimeout(() => {
        if (isMountedRef.current) setImageNotice(null);
      }, 4000);
    },
    [onReplaceMasalaFromDisk, effectiveFocusMode]
  );

  // First-class event bridge so any AI Assistant action ("تطبيق التعديل" / "إعادة صياغة" / "إدراج في المسألة") automatically runs through the 4-step safety pipeline
  useEffect(() => {
    const handleAiEditEvent = (ev: Event) => {
      const customEv = ev as CustomEvent<{
        masalaId?: string;
        content?: any;
        mode?: 'replace' | 'insert' | 'insert-at-cursor' | 'replace-selection';
        title?: string;
        label?: string;
        reason?: BackupReason;
      }>;
      const detail = customEv?.detail;
      if (!detail) return;
      if (detail.masalaId && detail.masalaId !== loadedMasalaIdRef.current) return;
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;

      void runGuardedAiMutation(
        () => {
          if (detail.content !== undefined) {
            const safeContent =
              typeof detail.content === 'string'
                ? sanitizeAiHtmlForEditor(detail.content)
                : typeof detail.content === 'object' && detail.content !== null
                  ? sanitizeTipTapContent(detail.content)
                  : detail.content;

            if (detail.mode === 'replace-selection') {
              const { from, to } = ed.state.selection;
              if (to > from) {
                ed.chain().focus().insertContentAt({ from, to }, safeContent).run();
              } else {
                ed.chain().focus().insertContent(safeContent).run();
              }
            } else if (detail.mode === 'insert' || detail.mode === 'insert-at-cursor') {
              ed.chain().focus().insertContent(safeContent).run();
            } else {
              ed.commands.setContent(safeContent, { emitUpdate: true });
            }
          }
          if (typeof detail.title === 'string' && detail.title.trim()) {
            void Promise.resolve(onUpdateMasala({ title: detail.title.trim() }, loadedMasalaIdRef.current)).catch((err) => {
              console.error('Failed to update AI title:', err);
            });
          }
        },
        {
          label: detail.label || 'تعديل الذكاء الاصطناعي',
          reason: detail.reason || 'pre_ai_edit',
        }
      );
    };

    window.addEventListener('jami-apply-ai-edit', handleAiEditEvent);
    return () => window.removeEventListener('jami-apply-ai-edit', handleAiEditEvent);
  }, [runGuardedAiMutation, onUpdateMasala]);

  const quickInkColor = sanitizeHexColor(settings.quickInkColor, DEFAULT_QUICK_INK_COLOR);
  const quickInkShortcut = normalizeShortcutSpec(
    settings.quickInkShortcut,
    DEFAULT_QUICK_INK_SHORTCUT
  );

  // Global Shortcuts: Ctrl+Alt+F (Footnote), Ctrl+F (Find & Replace), Ctrl+S (Immediate Save), Quick Ink Color
  // Strictly scoped to the active/focused pane so Split View panes never collide.
  useEffect(() => {
    if (!isActive) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const ae = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
      if (ae?.dataset?.shortcutRecorder === 'true') return;

      const mod = e.ctrlKey || e.metaKey;
      const targetedToThisPane = isShortcutTargetedToPane(
        paneId,
        editorPaneRootRef.current,
        ae,
        getActiveEditorPaneId()
      );
      if (!targetedToThisPane) return;

      // Custom Quick Ink Color Shortcut (default Alt+C): color highlighted text or toggle typing color
      const inPlainInput = Boolean(
        ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')
      );
      if (!inPlainInput && matchesKeyboardShortcut(e, quickInkShortcut)) {
        e.preventDefault();
        e.stopPropagation();
        if (readOnlyRef.current) return;
        if (editor && editor.isEditable) {
          applyOrToggleQuickInkColor(editor, quickInkColor);
        }
        return;
      }

      // Ctrl+Alt+F -> Footnote (guarded against read-only panes)
      const isFKey = e.code === 'KeyF' || e.key.toLowerCase() === 'f' || e.key === 'ب';
      if (mod && e.altKey && isFKey) {
        e.preventDefault();
        e.stopPropagation();
        if (readOnlyRef.current) return;
        if (editor && editor.isEditable) {
          const fnId = `fn_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
          editor
            .chain()
            .focus()
            .insertContent({
              type: 'footnote',
              attrs: { id: fnId, note: '' },
            })
            .run();
          setIsFootnotesOpen(true);
          window.dispatchEvent(
            new CustomEvent('jami-open-footnotes', { detail: { focusId: fnId, paneId } })
          );
        }
        return;
      }

      // Ctrl+Alt+S -> Quick Save Snapshot into Vault
      const isSKey = e.code === 'KeyS' || e.key.toLowerCase() === 's' || e.key === 'س';
      if (mod && e.altKey && !e.shiftKey && isSKey) {
        e.preventDefault();
        e.stopPropagation();
        if (readOnlyRef.current) return;
        void (async () => {
          try {
            if (isBodyDirtyRef.current && loadedMasalaIdRef.current === masala.id) {
              await flushPendingSave(masala.id);
            }
            const created = await vaultService.createMasalaBackup(
              masala.id,
              'manual',
              'لقطة سريعة (اختصار)'
            );
            void refreshSnapshotCount(masala.id);
            showDiscreetBackupBadge(created.backupFilename);
          } catch {
            // ignore
          }
        })();
        return;
      }

      // Ctrl+Shift+D -> Toggle Draft Workspace Drawer
      const isDKey = e.code === 'KeyD' || e.key.toLowerCase() === 'd' || e.key === 'ي';
      if (mod && e.shiftKey && !e.altKey && isDKey) {
        e.preventDefault();
        e.stopPropagation();
        if (readOnlyRef.current) return;
        setIsDraftOpen((prev) => {
          const next = !prev;
          if (next && !isDraftPinned) {
            if (!isFootnotesPinned) setIsFootnotesOpen(false);
            if (!isRoadmapPinned) setIsRoadmapOpen(false);
          }
          return next;
        });
        return;
      }

      // Ctrl+K -> Open Link / Small Link Button Popover
      const isKKey = e.code === 'KeyK' || e.key.toLowerCase() === 'k' || e.key === 'ن';
      if (mod && !e.shiftKey && !e.altKey && isKKey) {
        e.preventDefault();
        e.stopPropagation();
        if (readOnlyRef.current) return;
        setExternalLinkTrigger((n) => n + 1);
        return;
      }

      // Ctrl+F -> In-Document Find & Replace
      if (mod && !e.altKey && !e.shiftKey && (e.code === 'KeyF' || e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        e.stopPropagation();
        setIsFindOpen(true);
        return;
      }

      // Ctrl+S -> Immediate Vault Save
      if (mod && !e.altKey && (e.code === 'KeyS' || e.key.toLowerCase() === 's')) {
        e.preventDefault();
        e.stopPropagation();
        if (!readOnlyRef.current) {
          void flushPendingSave();
        }
        return;
      }

      // Esc -> Exit Focus Mode if active (when not handled by find/slash/paste popover)
      if (
        e.key === 'Escape' &&
        effectiveFocusMode &&
        !isFindOpen &&
        !slashMenuOpenRef.current &&
        !pasteLinkStateRef.current
      ) {
        e.preventDefault();
        toggleFocusMode();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [
    editor,
    flushPendingSave,
    isActive,
    effectiveFocusMode,
    isFindOpen,
    toggleFocusMode,
    paneId,
    quickInkColor,
    quickInkShortcut,
    isDraftPinned,
    isFootnotesPinned,
    isRoadmapPinned,
    masala.id,
    refreshSnapshotCount,
    showDiscreetBackupBadge,
  ]);

  const handleJumpToSection = useCallback(
    (title: string) => {
      if (!editor) return;
      let targetPos: number | null = null;
      editor.state.doc.descendants((node, pos) => {
        if (targetPos !== null) return false;
        if (node.type.name === 'heading' && node.textContent.trim() === title) {
          targetPos = pos + 1;
          return false;
        }
        if (node.type.name === 'toggle' || node.type.name === 'toggleBlock') {
          const liveTitle =
            (node.firstChild?.type?.name === 'toggleTitle' ? node.firstChild.textContent.trim() : '') ||
            String(node.attrs?.title || '').trim();
          if (liveTitle === title) {
            targetPos = pos + 2;
            return false;
          }
        }
      });
      if (targetPos !== null) {
        setTimeout(() => {
          try {
            editor.chain().focus().setTextSelection(targetPos!).run();
            const dom = editor.view.nodeDOM(targetPos! - 1) as HTMLElement | null;
            dom?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          } catch {
            // Safe ignore if selection shifted
          }
        }, 40);
      }
    },
    [editor]
  );

  const flashMatchedPos = useCallback(
    (liveEd: NonNullable<typeof editor>, matchPos: number): boolean => {
      if (!liveEd || liveEd.isDestroyed) return false;
      let expandedAnyToggle = false;
      try {
        const $resolved = liveEd.state.doc.resolve(Math.min(matchPos + 1, liveEd.state.doc.content.size));
        const togglePositionsToOpen: number[] = [];
        for (let d = $resolved.depth; d >= 1; d -= 1) {
          const anc = $resolved.node(d);
          if ((anc.type.name === 'toggle' || anc.type.name === 'toggleBlock') && anc.attrs?.open === false) {
            togglePositionsToOpen.push($resolved.before(d));
          }
        }
        if (togglePositionsToOpen.length > 0) {
          let tr = liveEd.state.tr.setMeta('addToHistory', false);
          for (const tPos of togglePositionsToOpen) {
            const tNode = tr.doc.nodeAt(tPos);
            if (tNode) {
              tr = tr.setNodeMarkup(tPos, undefined, { ...tNode.attrs, open: true });
              expandedAnyToggle = true;
            }
          }
          liveEd.view.dispatch(tr);
        }
      } catch {
        // Safe ignore toggle expansion errors
      }

      const applyDecorationAndScroll = () => {
        try {
          const ed = editorRef.current || liveEd;
          if (!ed || ed.isDestroyed) return;
          const doc = ed.state.doc;
          if (matchPos < 0 || matchPos > doc.content.size) return;
          const matchedNode = doc.nodeAt(matchPos);
          let blockFrom = matchPos;
          let blockTo = matchedNode ? matchPos + matchedNode.nodeSize : matchPos;

          if (matchedNode && !matchedNode.isBlock) {
            const $r = doc.resolve(Math.min(matchPos, doc.content.size));
            for (let d = $r.depth; d >= 1; d -= 1) {
              if ($r.node(d).isBlock) {
                blockFrom = $r.before(d);
                blockTo = blockFrom + $r.node(d).nodeSize;
                break;
              }
            }
          }

          if (blockTo <= blockFrom || blockTo > doc.content.size) return;

          if (searchJumpFlashTimerRef.current) {
            window.clearTimeout(searchJumpFlashTimerRef.current);
            searchJumpFlashTimerRef.current = null;
          }
          ed.view.dispatch(
            ed.state.tr.setMeta(SEARCH_JUMP_FLASH_KEY, null).setMeta('addToHistory', false)
          );
          ed.view.dispatch(
            ed.state.tr
              .setMeta(SEARCH_JUMP_FLASH_KEY, { from: blockFrom, to: blockTo })
              .setMeta('addToHistory', false)
          );

          const scrollBlock = () => {
            const curEd = editorRef.current || ed;
            if (!curEd || curEd.isDestroyed) return;
            let targetEl: HTMLElement | null =
              (curEd.view?.dom?.querySelector('.search-jump-flash') as HTMLElement | null) || null;
            if (!targetEl) {
              try {
                const byNodeDom = curEd.view.nodeDOM(blockFrom) as HTMLElement | null;
                if (byNodeDom && byNodeDom.nodeType === 1 && byNodeDom !== curEd.view.dom) {
                  targetEl = byNodeDom;
                }
              } catch {
                targetEl = null;
              }
            }
            if (targetEl && typeof targetEl.scrollIntoView === 'function') {
              targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          };

          window.requestAnimationFrame(scrollBlock);

          searchJumpFlashTimerRef.current = window.setTimeout(() => {
            searchJumpFlashTimerRef.current = null;
            const curEd = editorRef.current || ed;
            if (!curEd || curEd.isDestroyed) return;
            try {
              curEd.view.dispatch(
                curEd.state.tr.setMeta(SEARCH_JUMP_FLASH_KEY, null).setMeta('addToHistory', false)
              );
            } catch {
              // Ignore cleanup if view is already torn down
            }
          }, 1700);
        } catch (err) {
          console.warn('flashMatchedPos highlight error', err);
        }
      };

      window.setTimeout(applyDecorationAndScroll, expandedAnyToggle ? 95 : 35);
      return true;
    },
    []
  );

  // Jump directly to a Spotlight search match (expanding collapsed toggles if needed & flashing paragraph)
  const jumpAndFlashMatch = useCallback(
    (rawQuery: string) => {
      const liveEd = editorRef.current || editor;
      if (!liveEd || liveEd.isDestroyed || masala.isSummary) return false;
      const normFull = normalizeArabicForLink(rawQuery);
      if (!normFull) return false;
      const tokens = normFull.split(/\s+/).filter((t) => t.length >= 2);
      const primaryToken =
        tokens.find((t) => !t.startsWith('ال')) ||
        (tokens[0]?.startsWith('ال') && tokens[0].length > 3 ? tokens[0].slice(2) : tokens[0]) ||
        normFull;

      let matchPos: number | null = null;

      liveEd.state.doc.descendants((node, pos) => {
        if (matchPos !== null) return false;
        if (node.isTextblock) {
          const normBlock = normalizeArabicForLink(node.textContent || '');
          if (normBlock && (normBlock.includes(normFull) || (primaryToken && normBlock.includes(primaryToken)))) {
            matchPos = pos;
            return false;
          }
        }
        if (node.type.name === 'footnote') {
          const normNote = normalizeArabicForLink(String(node.attrs?.note || ''));
          if (normNote && (normNote.includes(normFull) || (primaryToken && normNote.includes(primaryToken)))) {
            matchPos = pos;
            return false;
          }
        }
      });

      if (matchPos === null) return false;
      return flashMatchedPos(liveEd, matchPos);
    },
    [editor, masala.isSummary, flashMatchedPos]
  );

  // Jump directly to a linked line/block/section from a [[Mas'alah ◂ line]] chip
  const jumpAndFlashBlockTarget = useCallback(
    (anchor: {
      targetKind?: string;
      targetLabel?: string;
      targetBlockIndex?: number;
      targetBlockText?: string;
      targetToggleId?: string;
      targetCommentId?: string;
    }) => {
      const liveEd = editorRef.current || editor;
      if (!liveEd || liveEd.isDestroyed || masala.isSummary) return false;
      const cleanCommentId = (anchor.targetCommentId || '').trim();
      const cleanToggleId = (anchor.targetToggleId || '').trim();
      const targetNorm = normalizeArabicForLink(anchor.targetBlockText || anchor.targetLabel || '');
      const labelNorm = normalizeArabicForLink(anchor.targetLabel || '');
      const idxHint =
        typeof anchor.targetBlockIndex === 'number' && anchor.targetBlockIndex >= 0
          ? anchor.targetBlockIndex
          : -1;

      const candidates: Array<{
        pos: number;
        normText: string;
        isHeadingOrToggle: boolean;
        toggleId?: string;
        commentId?: string;
        mediaUrl?: string;
      }> = [];
      liveEd.state.doc.descendants((node, pos) => {
        if (node.type.name === 'bookmarkBlock' || node.type.name === 'embedBlock') {
          const mediaUrl = String(node.attrs?.url || '').trim();
          const cardText = normalizeArabicForLink(
            `${node.attrs?.title || ''} ${node.attrs?.description || ''} ${node.attrs?.caption || ''}`
          );
          if (cardText) {
            candidates.push({ pos, normText: cardText, isHeadingOrToggle: false, mediaUrl });
          }
          const notes = normalizeMediaTimestampNotes(node.attrs?.bookmarks);
          for (const n of notes) {
            const bodyPlain = n.doc
              ? extractCommentDocPlainText(n.doc)
              : stripRichCommentMarkup(n.label);
            const fullNorm = normalizeArabicForLink(`${n.title || ''} ${bodyPlain}`);
            candidates.push({
              pos,
              normText: fullNorm,
              isHeadingOrToggle: false,
              commentId: n.id,
              mediaUrl,
            });
          }
          return false;
        }
        if (node.type.name === 'videoBlock' || node.type.name === 'audioBlock') {
          const mediaUrl = String(node.attrs?.src || '').trim();
          const cardText = normalizeArabicForLink(
            `${node.attrs?.title || ''} ${node.attrs?.filename || ''} ${node.attrs?.source || ''}`
          );
          if (cardText) {
            candidates.push({ pos, normText: cardText, isHeadingOrToggle: false, mediaUrl });
          }
          const markers = normalizeMediaMarkers(node.attrs?.markers);
          for (const mk of markers) {
            candidates.push({
              pos,
              normText: normalizeArabicForLink(mk.label || ''),
              isHeadingOrToggle: false,
              commentId: mk.id,
              mediaUrl,
            });
          }
          return false;
        }
        if (node.type.name === 'toggle' || node.type.name === 'toggleBlock') {
          const firstChild = node.firstChild;
          const titleTxt =
            firstChild?.type?.name === 'toggleTitle'
              ? firstChild.textContent
              : String(node.attrs?.title || '');
          const nt = normalizeArabicForLink(titleTxt || '');
          const tid = typeof node.attrs?.toggleId === 'string' ? node.attrs.toggleId.trim() : undefined;
          if (nt || tid) {
            candidates.push({
              pos,
              normText: nt,
              isHeadingOrToggle: true,
              toggleId: tid,
            });
          }
          return;
        }
        if (node.type.name === 'toggleTitle') return false;
        if (node.type.name === 'quranVerse') {
          const nt = normalizeArabicForLink(
            `${node.attrs?.text || ''} ${node.attrs?.surahName || ''}`
          );
          if (nt) candidates.push({ pos, normText: nt, isHeadingOrToggle: false });
          return false;
        }
        if (node.isTextblock) {
          const nt = normalizeArabicForLink(node.textContent || '');
          if (nt) {
            candidates.push({
              pos,
              normText: nt,
              isHeadingOrToggle: node.type.name === 'heading',
            });
          }
          return false;
        }
      });

      if (candidates.length === 0) return false;
      let chosen: (typeof candidates)[number] | null = null;

      if (cleanCommentId) {
        chosen = candidates.find((c) => c.commentId === cleanCommentId) || null;
      }
      if (!chosen && cleanToggleId) {
        chosen = candidates.find((c) => c.toggleId === cleanToggleId) || null;
      }
      if (!chosen && idxHint >= 0 && idxHint < candidates.length && targetNorm) {
        const atIdx = candidates[idxHint];
        if (atIdx.normText === targetNorm || atIdx.normText.includes(targetNorm)) {
          chosen = atIdx;
        }
      }
      if (!chosen && anchor.targetKind === 'section' && labelNorm) {
        chosen = candidates.find((c) => c.isHeadingOrToggle && c.normText === labelNorm) || null;
      }
      if (!chosen && targetNorm) {
        chosen = candidates.find((c) => c.normText === targetNorm) || null;
      }
      if (!chosen && targetNorm) {
        chosen =
          candidates.find(
            (c) =>
              c.normText.includes(targetNorm) ||
              (c.normText.length >= 8 && targetNorm.includes(c.normText))
          ) || null;
      }
      if (!chosen && idxHint >= 0 && idxHint < candidates.length) {
        chosen = candidates[idxHint];
      }

      if (!chosen) return false;
      if (chosen.commentId) {
        const cid = chosen.commentId;
        const mUrl = chosen.mediaUrl || '';
        const ok = flashMatchedPos(liveEd, chosen.pos);
        window.setTimeout(() => {
          window.dispatchEvent(
            new CustomEvent('aljami:reveal-media-comment', {
              detail: { commentId: cid, mediaUrl: mUrl, nonce: Date.now() },
            })
          );
        }, 60);
        return ok;
      }
      return flashMatchedPos(liveEd, chosen.pos);
    },
    [editor, masala.isSummary, flashMatchedPos]
  );

  useEffect(() => {
    const onJumpMatch = (ev: Event) => {
      const detail = (ev as CustomEvent<{ masalaId?: string; query?: string }>).detail;
      if (!detail || detail.masalaId !== masala.id || !detail.query) return;
      if (jumpAndFlashMatch(detail.query)) {
        if ((window as any).__aljamiPendingMatchJump?.masalaId === masala.id) {
          (window as any).__aljamiPendingMatchJump = null;
        }
      }
    };
    const onJumpBlock = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          masalaId?: string;
          targetKind?: string;
          targetLabel?: string;
          targetBlockIndex?: number;
          targetBlockText?: string;
          targetToggleId?: string;
          targetCommentId?: string;
        }>
      ).detail;
      if (!detail || detail.masalaId !== masala.id) return;
      if (jumpAndFlashBlockTarget(detail)) {
        if ((window as any).__aljamiPendingBlockJump?.masalaId === masala.id) {
          (window as any).__aljamiPendingBlockJump = null;
        }
      }
    };
    window.addEventListener('jami-jump-to-match', onJumpMatch);
    window.addEventListener('jami-jump-to-block', onJumpBlock);

    const pending = (window as any).__aljamiPendingMatchJump;
    if (
      pending &&
      pending.masalaId === masala.id &&
      !masala.isSummary &&
      Date.now() - pending.ts < 8000
    ) {
      if (jumpAndFlashMatch(pending.query)) {
        (window as any).__aljamiPendingMatchJump = null;
      }
    }

    const pendingBlock = (window as any).__aljamiPendingBlockJump;
    if (
      pendingBlock &&
      pendingBlock.masalaId === masala.id &&
      !masala.isSummary &&
      Date.now() - pendingBlock.ts < 8000
    ) {
      if (jumpAndFlashBlockTarget(pendingBlock)) {
        (window as any).__aljamiPendingBlockJump = null;
      }
    }

    return () => {
      window.removeEventListener('jami-jump-to-match', onJumpMatch);
      window.removeEventListener('jami-jump-to-block', onJumpBlock);
    };
  }, [masala.id, masala.isSummary, masala.content, jumpAndFlashMatch, jumpAndFlashBlockTarget]);

  // Auto-focus editor writing surface whenever a new Draft is created via + Draft
  useEffect(() => {
    if (!draftFocusTrigger || !editor) return;
    const t = window.setTimeout(() => {
      try {
        editor.chain().focus('end').run();
      } catch {
        // Safe ignore
      }
    }, 60);
    return () => window.clearTimeout(t);
  }, [draftFocusTrigger, editor]);

  const currentFolder = folders.find((f) => f.id === masala.folderId);
  const isCurrentMasalaDraft = isDraftFolder(currentFolder);
  const currentFolderColor =
    currentFolder?.color && FOLDER_COLORS[currentFolder.color]
      ? FOLDER_COLORS[currentFolder.color]
      : null;

  const bookModeFootnotes = useMemo(() => {
    if (!effectiveFocusMode) return [];
    const doc = editor && !editor.isDestroyed ? editor.getJSON() : masala.content;
    return extractDocumentFootnotes(doc);
  }, [effectiveFocusMode, editor, masala.content, wordCount]);

  const handleDraftPasteFromClipboard = useCallback(
    async (asQuoteBlock = false) => {
      if (!editor) return;
      try {
        const clipText = await navigator.clipboard.readText();
        const trimmed = (clipText || '').trim();
        if (!trimmed) {
          setImageNotice('الحافظة فارغة حالياً — انسخ أي نص أو اقتباس ثم اضغط لصق، أو استخدم Ctrl+V مباشرة في الصفحة.');
          setTimeout(() => {
            if (isMountedRef.current) setImageNotice(null);
          }, 3500);
          editor.chain().focus('end').run();
          return;
        }
        const lines = trimmed
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);

        if (asQuoteBlock) {
          editor
            .chain()
            .focus('end')
            .insertContent([
              {
                type: 'scholarlyQuote',
                content: lines.map((line) => ({
                  type: 'paragraph',
                  content: [{ type: 'text', text: line }],
                })),
              },
              { type: 'paragraph' },
            ])
            .run();
        } else {
          editor
            .chain()
            .focus('end')
            .insertContent(
              lines.map((line) => ({
                type: 'paragraph',
                content: [{ type: 'text', text: line }],
              }))
            )
            .run();
        }
        void flushPendingSave(masala.id);
      } catch {
        editor.chain().focus('end').run();
        setImageNotice('تم تركيز المؤشر في الورقة — اضغط Ctrl+V للصق النص المنسوخ مباشرة.');
        setTimeout(() => {
          if (isMountedRef.current) setImageNotice(null);
        }, 3500);
      }
    },
    [editor, flushPendingSave, masala.id]
  );

  const handleAutoTitleFromContent = useCallback(() => {
    const raw = (editor?.getText() || masala.plainText || '').trim();
    if (!raw) return;
    const firstLine = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (!firstLine) return;
    const cleanTitle = firstLine.length > 65 ? `${firstLine.slice(0, 65).trim()}…` : firstLine;
    void Promise.resolve(onUpdateMasala({ title: cleanTitle }, masala.id)).catch((err) => {
      console.error('Failed to auto-title masala:', err);
    });
  }, [editor, masala.plainText, masala.id, onUpdateMasala]);

  const fontWeightMap: Record<string, number> = {
    normal: 400,
    medium: 500,
    semibold: 600,
    bold: 700,
  };
  const paperBgMap: Record<string, string> = {
    'pure-white': '#FFFFFF',
    'soft-cream': '#FDFBF6',
    'warm-cream': '#F9F4E8',
    sepia: '#F4ECD8',
    'soft-stone': '#F2EFE8',
  };

  const rawPaperPadX = settings.paperPaddingX !== undefined ? settings.paperPaddingX : 48;
  const enableNotionBlocks = settings.enableNotionBlocks !== false;
  const paperPadX = enableNotionBlocks ? Math.max(rawPaperPadX, 60) : rawPaperPadX;
  const paperPadY = settings.paperPaddingY !== undefined ? settings.paperPaddingY : 44;
  const paperRadius = settings.paperBorderRadius !== undefined ? settings.paperBorderRadius : 16;
  const paperBgColor = paperBgMap[settings.paperBackground || 'warm-cream'] || '#F9F4E8';
  const showPaperBorder = settings.paperBorderVisible !== false;
  const showPaperShadow = settings.paperShadowVisible !== false;
  const paragraphGap = settings.paragraphSpacing !== undefined ? settings.paragraphSpacing : 14;
  const titleFontPx = settings.titleFontSize || 34;

  const showToolbar = settings.showEditorToolbar !== false;
  const showMetaBar = settings.showDocumentMetaBar !== false;
  const showTagsRibbon = settings.showTagsRibbon !== false;
  const showFooterNote = settings.showEditorFooterNote !== false;

  // Keep native browser spellcheck attribute synced live with Settings
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    try {
      editor.view.dom.setAttribute('spellcheck', settings.enableSpellcheck ? 'true' : 'false');
    } catch {
      // ignore if editor view not yet mounted
    }
  }, [editor, settings.enableSpellcheck]);

  const fontStyle: React.CSSProperties = {
    fontFamily: `"${settings.fontFamily}", "Amiri", "Traditional Arabic", serif`,
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    fontWeight: fontWeightMap[settings.editorFontWeight || 'normal'] || 400,
    letterSpacing: settings.letterSpacing ? `${settings.letterSpacing}px` : undefined,
    wordSpacing: settings.wordSpacing ? `${settings.wordSpacing}px` : undefined,
    textAlign: settings.textAlignJustify ? 'justify' : undefined,
    backgroundColor: paperBgColor,
    borderRadius: `${paperRadius}px`,
    ['--paper-pad-x' as any]: `${paperPadX}px`,
    ['--paper-pad-y' as any]: `${paperPadY}px`,
    ['--editor-p-spacing' as any]: `${paragraphGap}px`,
  };

  const mouseDownCoordsRef = useRef<{ x: number; y: number } | null>(null);

  const resolveExactEditorPosFromClientCoords = useCallback(
    (
      clientX: number,
      clientY: number
    ): { pos: number; zone: 'above-first' | 'below-last' | 'line-match' } | null => {
      if (!editor || editor.isDestroyed) return null;
      const { view } = editor;

      const textblocks: {
        startPos: number;
        endPos: number;
        dir: 'rtl' | 'ltr';
        rect: BlockRectEntry;
      }[] = [];

      view.state.doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        const domNode = view.nodeDOM(pos) as HTMLElement | null;
        if (!domNode || typeof domNode.getBoundingClientRect !== 'function') {
          return false;
        }
        if (domNode.closest('.toggle-body-wrap[data-open="false"]')) {
          return false;
        }
        const r = domNode.getBoundingClientRect();
        if (r.height <= 0 || r.width <= 0) {
          return false;
        }
        const computedDir = domNode.getAttribute('dir') === 'ltr' ? 'ltr' : 'rtl';
        const idx = textblocks.length;
        textblocks.push({
          startPos: pos + 1,
          endPos: pos + 1 + node.content.size,
          dir: computedDir,
          rect: {
            index: idx,
            top: r.top,
            bottom: r.bottom,
            left: r.left,
            right: r.right,
          },
        });
        return false;
      });

      if (textblocks.length === 0) {
        return null;
      }

      const resolution = resolvePaperClickTarget(
        { x: clientX, y: clientY },
        textblocks.map((b) => b.rect),
        8
      );
      if (!resolution) return null;

      if (resolution.zone === 'below-last') {
        const lastBlock = textblocks[textblocks.length - 1];
        return { pos: lastBlock.endPos, zone: 'below-last' };
      }

      const targetBlock = textblocks[resolution.targetBlockIndex] || textblocks[0];
      if (targetBlock.endPos <= targetBlock.startPos) {
        return { pos: targetBlock.startPos, zone: resolution.zone };
      }

      const exactPos = findBestLinePosFromCoords(
        targetBlock.startPos,
        targetBlock.endPos,
        clientX,
        resolution.probeY,
        (p) => {
          try {
            const c = view.coordsAtPos(p);
            return { top: c.top, bottom: c.bottom, left: c.left, right: c.right };
          } catch {
            return null;
          }
        },
        targetBlock.dir
      );

      return { pos: exactPos, zone: resolution.zone };
    },
    [editor]
  );

  const rtlDragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      rtlDragCleanupRef.current?.();
      rtlDragCleanupRef.current = null;
    };
  }, []);

  const handleSurfaceMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      rtlDragCleanupRef.current?.();
      rtlDragCleanupRef.current = null;

      if (e.button !== 0) {
        mouseDownCoordsRef.current = null;
        return;
      }
      mouseDownCoordsRef.current = { x: e.clientX, y: e.clientY };

      const targetEl = e.target as HTMLElement | null;
      const isInteractiveInput = targetEl?.closest?.(
        'button, input, select, textarea, a, img, audio, video, iframe, .scholarly-media-block, [data-embed-interactive="true"], summary, [data-footnote-id], [data-toggle-header="true"], .toggle-header-row'
      );

      // If an input/textarea inside a NodeView (e.g. /toggle title input) currently holds focus
      // and the user presses mousedown on the document body, blur the input immediately so native
      // browser text selection in .ProseMirror works smoothly on the very first drag.
      if (!isInteractiveInput) {
        const activeEl = document.activeElement as HTMLElement | null;
        if (
          activeEl &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            activeEl.tagName === 'SELECT')
        ) {
          activeEl.blur();
        }

        // Guard RTL drag selection against Chromium/WebView2 jumping downward when dragging
        // slightly past the right edge of the text column into the right padding gutter.
        const proseEl = (e.currentTarget.querySelector('.ProseMirror') as HTMLElement | null) ?? null;
        if (proseEl && (proseEl.contains(targetEl) || e.currentTarget.contains(targetEl))) {
          const startX = e.clientX;
          const startY = e.clientY;
          const cleanup = () => {
            window.removeEventListener('mousemove', onDragMove, true);
            window.removeEventListener('mouseup', cleanup, true);
            window.removeEventListener('blur', cleanup);
            if (rtlDragCleanupRef.current === cleanup) {
              rtlDragCleanupRef.current = null;
            }
          };

          const onDragMove = (ev: MouseEvent) => {
            if (ev.buttons !== 1) {
              cleanup();
              return;
            }
            if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 4) return;
            const rect = proseEl.getBoundingClientRect();
            const cs = window.getComputedStyle(proseEl);
            const padRight = parseFloat(cs.paddingRight) || 0;
            const textRight = rect.right - Math.max(0, padRight);
            if (
              ev.clientX <= textRight + 1 ||
              ev.clientX > rect.right + 120 ||
              ev.clientY < rect.top - 8 ||
              ev.clientY > rect.bottom + 8
            ) {
              return;
            }
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !proseEl.contains(sel.anchorNode)) {
              return;
            }
            const clampedX = Math.max(rect.left + 4, textRight - 3);
            const clampedY = Math.min(rect.bottom - 4, Math.max(rect.top + 4, ev.clientY));
            const docAny = document as any;
            let focusNode: Node | null = null;
            let focusOffset = 0;
            if (typeof docAny.caretPositionFromPoint === 'function') {
              const pos = docAny.caretPositionFromPoint(clampedX, clampedY);
              if (pos?.offsetNode) {
                focusNode = pos.offsetNode;
                focusOffset = pos.offset;
              }
            } else if (typeof docAny.caretRangeFromPoint === 'function') {
              const range = docAny.caretRangeFromPoint(clampedX, clampedY);
              if (range?.startContainer) {
                focusNode = range.startContainer;
                focusOffset = range.startOffset;
              }
            }
            if (!focusNode || !proseEl.contains(focusNode)) return;
            const focusEl =
              focusNode.nodeType === 1 ? (focusNode as HTMLElement) : focusNode.parentElement;
            if (
              focusEl?.closest?.(
                'input, textarea, select, [data-embed-interactive="true"], .scholarly-media-block'
              )
            ) {
              return;
            }
            ev.preventDefault();
            try {
              sel.extend(focusNode, focusOffset);
            } catch {
              // ignore unsupported cross-boundary extend
            }
          };

          window.addEventListener('mousemove', onDragMove, true);
          window.addEventListener('mouseup', cleanup, true);
          window.addEventListener('blur', cleanup);
          rtlDragCleanupRef.current = cleanup;
        }
      }
    },
    []
  );

  const handleSurfaceClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const down = mouseDownCoordsRef.current;
      mouseDownCoordsRef.current = null;

      if (!editor || editor.isDestroyed || !editor.isEditable) return;
      if (e.detail > 1) return;

      // Never interfere with a drag selection
      if (down) {
        const dragDist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
        if (dragDist > 5) return;
      }

      // Never steal focus if an input/textarea (e.g. toggle title or quote source) is currently focused
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT')
      ) {
        return;
      }

      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      if (!editor.state.selection.empty) return;

      const dragEndedAt = Number(e.currentTarget.dataset.blockDragEndedAt || '0');
      if (dragEndedAt && Date.now() - dragEndedAt < 250) {
        return;
      }

      const targetEl = e.target as HTMLElement | null;
      if (
        targetEl?.closest?.(
          'button, input, select, textarea, a, img, audio, video, iframe, .scholarly-media-block, [data-embed-interactive="true"], hr, summary, .toggle-header-row, [data-footnote-id], [data-toggle-header="true"], [data-quote-footer="true"], [data-callout-header="true"]'
        )
      ) {
        return;
      }

      const surfaceEl = e.currentTarget;
      let pmRoot: HTMLElement | null = null;
      try {
        pmRoot = editor.view.dom as HTMLElement;
      } catch {
        return;
      }
      if (!pmRoot) return;
      const pmRect = pmRoot.getBoundingClientRect();

      const isBareContainerTarget =
        targetEl === surfaceEl ||
        targetEl === pmRoot ||
        targetEl?.parentElement === surfaceEl ||
        Boolean(
          targetEl?.classList?.contains('editor-content-surface') ||
            targetEl?.classList?.contains('toggle-indent-rail') ||
            targetEl?.classList?.contains('toggle-body-inner') ||
            targetEl?.classList?.contains('toggle-body-wrap') ||
            targetEl?.classList?.contains('toggle-block')
        );

      const isHorizontalMarginClick =
        e.clientX >= pmRect.right - Math.max(8, paperPadX - 4) ||
        e.clientX <= pmRect.left + Math.max(8, paperPadX - 4);

      // Only resolve coordinates when the user clicked in the paper margin or on a bare container/gap.
      // Never override native browser selection or caret placement when clicking directly inside text elements.
      if (isBareContainerTarget || isHorizontalMarginClick) {
        const resolved = resolveExactEditorPosFromClientCoords(e.clientX, e.clientY);
        if (resolved) {
          if (e.shiftKey) {
            const anchor = editor.state.selection.anchor;
            editor
              .chain()
              .focus()
              .setTextSelection({
                from: Math.min(anchor, resolved.pos),
                to: Math.max(anchor, resolved.pos),
              })
              .run();
          } else {
            editor.chain().focus().setTextSelection(resolved.pos).run();
          }
        }
      }
    },
    [editor, paperPadX, resolveExactEditorPosFromClientCoords]
  );

  return (
    <div
      ref={editorPaneRootRef}
      data-editor-pane-id={paneId}
      onFocusCapture={() => setActiveEditorPaneId(paneId)}
      onMouseDownCapture={() => setActiveEditorPaneId(paneId)}
      onDragEnter={(e) => {
        if (readOnly || !e.dataTransfer?.types?.includes('Files')) return;
        externalFileDragCounterRef.current += 1;
        setIsExternalFileDragging(true);
      }}
      onDragOver={(e) => {
        if (readOnly || !e.dataTransfer?.types?.includes('Files')) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes('Files')) return;
        externalFileDragCounterRef.current = Math.max(0, externalFileDragCounterRef.current - 1);
        if (externalFileDragCounterRef.current === 0) {
          setIsExternalFileDragging(false);
        }
      }}
      onDrop={(e) => {
        setIsExternalFileDragging(false);
        externalFileDragCounterRef.current = 0;
        if (readOnly) return;
        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;
        const fileList = Array.from(files);
        const pointerFiles = e.shiftKey
          ? fileList
          : fileList.filter(
              (f) => !f.type.startsWith('image/') && classifyMediaFile(f.name, f.type) === null
            );
        if (pointerFiles.length > 0 && editor) {
          e.preventDefault();
          void insertDroppedExternalFiles(pointerFiles, editor);
        }
      }}
      className="flex-1 h-full flex flex-col bg-[#FBFBF9] overflow-hidden relative"
    >
      {isExternalFileDragging && !readOnly && (
        <div
          dir="rtl"
          className="pointer-events-none fixed md:absolute inset-4 z-[90] rounded-2xl border-2 border-dashed border-rose-400 bg-rose-50/85 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 text-center shadow-lg"
        >
          <div className="w-12 h-12 rounded-2xl bg-rose-700 text-white flex items-center justify-center shadow-sm">
            <Paperclip size={22} />
          </div>
          <div className="text-sm font-extrabold text-stone-900">
            أفلت أي ملف أو مستند PDF هنا لإنشاء زر إشارة مباشرة
          </div>
          <div className="text-xs text-stone-600">
            لا يتم نسخ الملف — يُحفظ كمسار مرتبط مع خيارات القراءة المدمجة (اضغط Shift لربط الصور والوسائط كروابط أيضاً)
          </div>
        </div>
      )}
      {/* Hidden file inputs for image, MP3 audio, and MP4 video uploads */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={audioInputRef}
        type="file"
        data-testid="audio-file-input"
        accept=".mp3,.m4a,.wav,.ogg,.aac,.flac,audio/*"
        onChange={(e) => handleMediaFileChange(e, audioInputRef)}
        className="hidden"
      />
      <input
        ref={videoInputRef}
        type="file"
        data-testid="video-file-input"
        accept=".mp4,.webm,.mov,.m4v,.mkv,video/*"
        onChange={(e) => handleMediaFileChange(e, videoInputRef)}
        className="hidden"
      />

      {/* Sticky Formatting Toolbar (hidden cleanly during Focus Mode, Read-Only mode, or if disabled in settings) */}
      {!effectiveFocusMode && !readOnly && showToolbar && (
        <EditorToolbar
          editor={editor}
          saveStatus={saveStatus}
          lastSavedTime={lastSavedTime}
          wordCount={wordCount}
          fontSize={settings.fontSize}
          onFontSizeChange={(size) => onUpdateSettings?.({ fontSize: size })}
          isRoadmapOpen={isRoadmapOpen}
          onToggleRoadmap={() => {
            setIsRoadmapOpen((prev) => {
              const next = !prev;
              if (next && !isRoadmapPinned) {
                if (!isFootnotesPinned) setIsFootnotesOpen(false);
                if (!isDraftPinned) setIsDraftOpen(false);
              }
              return next;
            });
          }}
          chapterCount={chapterCount}
          isFootnotesOpen={isFootnotesOpen}
          onToggleFootnotes={() => {
            setIsFootnotesOpen((prev) => {
              const next = !prev;
              if (next && !isFootnotesPinned) {
                if (!isRoadmapPinned) setIsRoadmapOpen(false);
                if (!isDraftPinned) setIsDraftOpen(false);
              }
              return next;
            });
          }}
          footnoteCount={footnoteCount}
          isDraftOpen={isDraftOpen}
          onToggleDraft={() => {
            setIsDraftOpen((prev) => {
              const next = !prev;
              if (next && !isDraftPinned) {
                if (!isFootnotesPinned) setIsFootnotesOpen(false);
                if (!isRoadmapPinned) setIsRoadmapOpen(false);
              }
              return next;
            });
          }}
          draftCount={draftBadgeWordCount}
          isFindOpen={isFindOpen}
          onToggleFind={() => setIsFindOpen((prev) => !prev)}
          onTriggerImageUpload={handleTriggerImageUpload}
          onTriggerAudioUpload={handleTriggerAudioUpload}
          onTriggerVideoUpload={handleTriggerVideoUpload}
          onTriggerExternalFileInsert={() => void handleTriggerExternalFilePick()}
          onInsertExistingMedia={(item) => insertMediaNode(item, editor)}
          onManualSave={() => void flushPendingSave()}
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={onToggleSidebar}
          externalLinkTrigger={externalLinkTrigger}
          isFocusMode={effectiveFocusMode}
          onToggleFocusMode={toggleFocusMode}
          readingViewMode={readingViewMode}
          onToggleReadingViewMode={() =>
            setReadingViewMode((prev) => (prev === 'document' ? 'grid' : 'document'))
          }
          showWordCount={settings.showWordCount !== false}
          showReadingTimeEstimate={Boolean(settings.showReadingTimeEstimate)}
          showLineMoveArrows={settings.showLineMoveArrows !== false}
          newToggleDefaultOpen={settings.newToggleDefaultOpen !== false}
          onOpenBackupHistory={() => setIsBackupHistoryOpen(true)}
          snapshotCount={snapshotCount}
          onQuickSaveSnapshot={() => {
            if (readOnlyRef.current) return;
            void (async () => {
              try {
                if (isBodyDirtyRef.current && loadedMasalaIdRef.current === masala.id) {
                  await flushPendingSave(masala.id);
                }
                const created = await vaultService.createMasalaBackup(
                  masala.id,
                  'manual',
                  'لقطة يدوية سريعة'
                );
                void refreshSnapshotCount(masala.id);
                showDiscreetBackupBadge(created.backupFilename);
              } catch {
                // ignore
              }
            })();
          }}
          isAiDrawerOpen={isAiDrawerOpen}
          onToggleAiDrawer={
            settings.ai?.enabled === true ? () => setIsAiDrawerOpen((p) => !p) : undefined
          }
          isSplitViewOpen={isSplitViewOpen}
          onToggleSplitView={onToggleSplitView}
          onTriggerQuranVerseInsert={openQuranVersePopover}
          paneId={paneId}
          quickInkColor={quickInkColor}
          quickInkShortcut={quickInkShortcut}
          onUpdateQuickInkColor={(color) => onUpdateSettings?.({ quickInkColor: color })}
          onUpdateQuickInkShortcut={(shortcut) =>
            onUpdateSettings?.({ quickInkShortcut: shortcut })
          }
          compactMode={Boolean(settings.compactWorkspaceMode)}
        />
      )}

      {/* Word-style In-Document Find & Replace Bar (Ctrl+F) */}
      {isFindOpen && (
        <Suspense fallback={null}>
          <FindReplaceBar
            editor={editor}
            isOpen={isFindOpen}
            onClose={() => setIsFindOpen(false)}
            onGuardedBulkEdit={(mutator, label) =>
              runGuardedAiMutation(mutator, { label, reason: 'pre_ai_edit' })
            }
          />
        </Suspense>
      )}

      {/* Subtle transient image / media notice */}
      {imageNotice && (
        <div className="px-4 py-1.5 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs flex items-center justify-between">
          <span>{imageNotice}</span>
          <button
            type="button"
            onClick={() => setImageNotice(null)}
            className="p-0.5 text-amber-700 hover:text-amber-950 cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Floating Text-Selection Formatting Bubble Menu */}
      <SelectionBubbleMenu
        editor={editor}
        quickInkColor={quickInkColor}
        quickInkShortcut={quickInkShortcut}
        onUpdateQuickInkColor={(color) => onUpdateSettings?.({ quickInkColor: color })}
        isSuppressed={
          readOnly ||
          slashMenuOpen ||
          wikiMenuOpen ||
          isFindOpen ||
          Boolean(pasteLinkState) ||
          Boolean(activeLinkCard) ||
          Boolean(embedDialogMode)
        }
      />

      {/* Slash Command Palette (`/` and `\`) */}
      <SlashCommandMenu
        editor={editor}
        isOpen={slashMenuOpen}
        filterQuery={slashFilterQuery}
        triggerLength={slashTriggerLength}
        triggerChar={slashTriggerChar}
        onClose={() => {
          slashMenuOpenRef.current = false;
          setSlashMenuOpen(false);
        }}
        position={slashMenuPos}
        onTriggerImageUpload={handleTriggerImageUpload}
        onTriggerAudioUpload={handleTriggerAudioUpload}
        onTriggerVideoUpload={handleTriggerVideoUpload}
        onTriggerExternalFileInsert={() => void handleTriggerExternalFilePick()}
        onTriggerLinkInsert={() => setExternalLinkTrigger((n) => n + 1)}
        onTriggerEmbedInsert={() => setEmbedDialogMode('embed')}
        onTriggerBookmarkInsert={() => setEmbedDialogMode('bookmark')}
        onTriggerTimestampInsert={() => {
          void triggerSmartTimestampInsert();
        }}
        onTriggerDateInsert={openDatePopoverForInsert}
        onTriggerQuranVerseInsert={openQuranVersePopover}
        keyHandlerRef={slashKeyHandlerRef}
        paneId={paneId}
      />

      {/* Offline Quran Verse Picker & Search Modal (/verse · \آية) */}
      {quranVersePopover.isOpen && (
        <Suspense fallback={null}>
          <QuranVersePopover
            isOpen={quranVersePopover.isOpen}
            position={quranVersePopover.position}
            defaultSurahNumber={defaultQuranSurah}
            onSelect={handleConfirmQuranVerse}
            onClose={() => setQuranVersePopover((prev) => ({ ...prev, isOpen: false }))}
          />
        </Suspense>
      )}

      {/* Inline /date Picker & Hijri <-> Gregorian Quick Converter Popover */}
      {datePopoverState.isOpen && (
        <Suspense fallback={null}>
          <DatePickerPopover
            isOpen={datePopoverState.isOpen}
            position={datePopoverState.position}
            mode={datePopoverState.mode}
            initialAttrs={datePopoverState.initialAttrs}
            onConfirm={handleConfirmDateChip}
            onClose={() => setDatePopoverState((prev) => ({ ...prev, isOpen: false }))}
          />
        </Suspense>
      )}

      {/* [[ Masala Cross-Link & ![[ Section Transclusion Autocomplete Popover */}
      {wikiMenuOpen && (
        <Suspense fallback={null}>
          <MasalaLinkPopover
            isOpen={wikiMenuOpen}
            position={wikiMenuPos}
            query={wikiQuery}
            candidates={wikiCandidates}
            selectedIndex={wikiSelectedIndex}
            onSelect={handleSelectWikiCandidate}
            onHoverIndex={setWikiSelectedIndex}
            isEmbedMode={wikiIsEmbed}
            sectionQuery={wikiSectionQuery}
            activeSectionMasala={wikiActiveSectionMasala}
            sections={filteredWikiSections}
            blocks={filteredWikiBlocks}
            currentDocFingerprints={currentDocFingerprints}
            targetTab={wikiTargetTab}
            onChangeTargetTab={setWikiTargetTab}
            loadingSections={wikiLoadingSections}
            sectionSelectedIndex={wikiSectionSelectedIndex}
            onHoverSectionIndex={setWikiSectionSelectedIndex}
            onEnterSectionPicker={(cand) =>
              void enterSectionPickerForMasala(cand, { fromManualButton: true })
            }
            onSelectSection={handleSelectSectionTransclusion}
            onSelectBlockLink={handleSelectBlockLink}
            onSelectFullLink={(cand) => insertWikiMasalaLinkNode(cand)}
            onBackToMasalas={() => {
              wikiManualSectionPickRef.current = false;
              setWikiActiveSectionMasala(null);
              setWikiSectionQuery('');
            }}
            onClose={() => {
              wikiMenuOpenRef.current = false;
              wikiManualSectionPickRef.current = false;
              setWikiMenuOpen(false);
              setWikiActiveSectionMasala(null);
              setWikiIsEmbed(false);
            }}
          />
        </Suspense>
      )}

      {/* Compact Manual Timestamp Dialog (when Ctrl+M or /timestamp used without an active player) */}
      {timestampPromptOpen && (
        <div
          dir="rtl"
          data-testid="timestamp-prompt-modal"
          className="fixed inset-0 z-[9999] bg-black/25 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setTimestampPromptOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[320px] bg-white border border-stone-200 rounded-xl shadow-2xl p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[13.5px] font-bold text-stone-900">إدراج طابع زمني للوسائط</h3>
              <button
                type="button"
                onClick={() => setTimestampPromptOpen(false)}
                className="p-1 rounded text-stone-400 hover:text-stone-700"
              >
                <X size={14} />
              </button>
            </div>
            <p className="text-[11.5px] text-stone-500 leading-relaxed">
              أدخل التوقيت بصيغة <span dir="ltr" className="font-mono font-bold">1:33:4</span> أو{' '}
              <span dir="ltr" className="font-mono font-bold">04:15</span> واختر المقطع المرتبط به.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = parseMediaTimestamp(timestampPromptValue);
                if (parsed === null) {
                  setTimestampPromptError('صيغة الوقت غير صحيحة، استخدم مثال 04:15 أو 1:33:4');
                  return;
                }
                const players = mediaPlayerRegistry.listPlayers(paneId);
                const chosen = players.find((p) => p.src === timestampPromptMediaSrc);
                setTimestampPromptOpen(false);
                insertMediaTimestampNode(
                  parsed,
                  chosen?.src || timestampPromptMediaSrc || undefined,
                  chosen?.title,
                  timestampPromptComment
                );
              }}
              className="space-y-2.5"
            >
              {(() => {
                const players = mediaPlayerRegistry.listPlayers(paneId);
                if (players.length === 0) return null;
                return (
                  <select
                    value={timestampPromptMediaSrc || players[0].src}
                    onChange={(e) => setTimestampPromptMediaSrc(e.target.value)}
                    aria-label="اختيار الفيديو أو التسجيل"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 bg-stone-50 text-xs font-bold text-stone-800 focus:outline-none focus:border-amber-500"
                  >
                    {players.map((p, idx) => (
                      <option key={p.id} value={p.src}>
                        {p.title || `مقطع ${idx + 1}`} ({p.kind === 'youtube' ? 'يوتيوب' : p.kind === 'video' ? 'فيديو' : 'صوت'})
                      </option>
                    ))}
                  </select>
                );
              })()}
              <input
                type="text"
                dir="ltr"
                autoFocus
                data-testid="timestamp-prompt-input"
                value={timestampPromptValue}
                onChange={(e) => {
                  setTimestampPromptValue(e.target.value);
                  setTimestampPromptError(null);
                }}
                placeholder="1:33:04"
                className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-stone-50 text-center font-mono text-sm font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500"
              />
              <input
                type="text"
                value={timestampPromptComment}
                onChange={(e) => setTimestampPromptComment(e.target.value)}
                placeholder="تعليق اختياري (مثلاً: نقل عن ابن تيمية)..."
                className="w-full px-3 py-1.5 rounded-lg border border-stone-300 bg-stone-50 text-xs text-stone-800 placeholder:text-stone-400 focus:outline-none focus:border-amber-500"
              />
              {timestampPromptError && (
                <p className="text-[11px] text-rose-600 font-medium">{timestampPromptError}</p>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setTimestampPromptOpen(false)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-stone-600 hover:bg-stone-100"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  data-testid="timestamp-prompt-submit"
                  className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold"
                >
                  إدراج
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Notion-style "Paste as" Floating Menu (Mention / Embed / Bookmark / URL) */}
      {Boolean(pasteLinkState) && (
        <Suspense fallback={null}>
          <PasteLinkPopover
            isOpen={Boolean(pasteLinkState)}
            url={pasteLinkState?.url || ''}
            position={pasteLinkState?.position || { top: 200, left: 200 }}
            onChoose={handlePasteLinkChoice}
            onDismiss={() => setPasteLinkState(null)}
          />
        </Suspense>
      )}

      {/* Slash Command Embed / Bookmark URL Dialog */}
      {Boolean(embedDialogMode) && (
        <Suspense fallback={null}>
          <InsertEmbedUrlDialog
            mode={embedDialogMode}
            onConfirm={handleInsertEmbedFromDialog}
            onClose={() => setEmbedDialogMode(null)}
          />
        </Suspense>
      )}

      {/* Clickable Hyperlink Quick Card */}
      {activeLinkCard && (
        <div
          style={{ top: `${activeLinkCard.top}px`, left: `${activeLinkCard.left}px` }}
          className="fixed z-50 bg-white border border-gray-200 rounded-xl shadow-xl p-2 flex items-center gap-2 text-xs modal-enter"
          dir="rtl"
        >
          <a
            href={activeLinkCard.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setActiveLinkCard(null)}
            className="flex items-center gap-1.5 text-amber-800 hover:text-amber-950 font-medium max-w-[180px] truncate"
            dir="ltr"
          >
            <ExternalLink size={13} className="shrink-0" />
            <span className="truncate">{activeLinkCard.href}</span>
          </a>
          {!readOnly && activeLinkCard.to > activeLinkCard.from && (
            <button
              type="button"
              onClick={() => {
                const mentionAttrs = buildLinkMentionAttrs(
                  activeLinkCard.href,
                  activeLinkCard.text
                );
                if (editor && !editor.isDestroyed && mentionAttrs) {
                  editor
                    .chain()
                    .focus()
                    .deleteRange({ from: activeLinkCard.from, to: activeLinkCard.to })
                    .insertContent([
                      { type: 'linkMention', attrs: mentionAttrs },
                      { type: 'text', text: ' ' },
                    ])
                    .run();
                }
                setActiveLinkCard(null);
              }}
              title="تحويل هذا الرابط إلى زر صغير مدمج"
              className="px-2 py-1 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/80 font-bold text-[11px] cursor-pointer shrink-0"
            >
              تصغير كزر
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              editor?.chain().focus().unsetScholarlyLink().run();
              setActiveLinkCard(null);
            }}
            title="إزالة الرابط"
            className="p-1 text-gray-500 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
          >
            <Unlink size={13} />
          </button>
          <button
            type="button"
            onClick={() => setActiveLinkCard(null)}
            className="p-1 text-gray-400 hover:text-gray-700 rounded cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Workspace Area: Main Canvas + Docked Pinned Side Panels */}
      <div className="flex-1 flex flex-row overflow-hidden relative">
        {isFootnotesPinned && (
          <FootnotesPanel
            editor={editor}
            paneId={paneId}
            isOpen={isFootnotesOpen}
            onToggleOpen={() => setIsFootnotesOpen((prev) => !prev)}
            onOpen={() => setIsFootnotesOpen(true)}
            isPinned={true}
            onTogglePinned={() => setIsFootnotesPinned(false)}
          />
        )}

        {/* Main Scrollable ReadingLayout (Responsive Cards Grid + Borderless Focus Mode) */}
        <ReadingLayout
          masala={masala}
          masail={masail}
          folders={folders}
          settings={
            isTadabburMode
              ? { ...settings, showRelatedCardsBelowDocument: false }
              : settings
          }
          readingWidth={settings.readingWidth === 'full' ? 'wide' : settings.readingWidth}
          isFocusMode={effectiveFocusMode}
          onToggleFocusMode={toggleFocusMode}
          viewMode={readingViewMode}
          onChangeViewMode={setReadingViewMode}
          onSelectMasala={onSelectMasala}
          onPrefetchMasala={onPrefetchMasala}
          onJumpToSection={handleJumpToSection}
          initialScrollTop={initialScrollTop}
          onScrollPositionChange={onScrollPositionChange}
        >
          <div ref={paperTransitionRef}>
          {/* Document Header & Metadata Ribbon (streamlined without borders/action chrome in Focus Mode) */}
          <div className="document-meta-header mb-2.5 pb-1.5 border-b border-stone-200/65 space-y-1">
            {/* Special Draft Folder Auto-Paste & Quick Tools Ribbon */}
            {!isTadabburMode && !effectiveFocusMode && isCurrentMasalaDraft && (
              <div
                id="draft-special-toolbar"
                className="p-2.5 rounded-xl bg-[#F5EFE4] border border-[#DFD5C5] flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-stone-900 text-amber-300 flex items-center justify-center shrink-0">
                    <Zap size={14} />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-stone-900">مسودة سريعة (Draft)</span>
                      <span className="text-[11px] font-medium text-stone-400">
                        حفظ الاقتباسات والأبحاث
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500">
                      الصق أي اقتباس أو فائدة هنا للرجوع إليها لاحقاً، أو غيّر العنوان والمجلد متى شئت.
                    </p>
                  </div>
                </div>

                <div className="flex items-center flex-wrap gap-1.5">
                  <button
                    id="draft-quick-paste-btn"
                    type="button"
                    onClick={() => void handleDraftPasteFromClipboard(false)}
                    title="لصق ما في الحافظة مباشرة داخل الورقة"
                    className="flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold transition-colors cursor-pointer active:scale-[0.98]"
                  >
                    <ClipboardPaste size={13} />
                    <span>لصق من الحافظة</span>
                  </button>

                  <button
                    id="draft-paste-quote-btn"
                    type="button"
                    onClick={() => void handleDraftPasteFromClipboard(true)}
                    title="لصق ما في الحافظة داخل صندوق اقتباس علمي مؤطر"
                    className="flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-white hover:bg-stone-100 text-stone-800 border border-stone-200/90 text-xs font-medium transition-colors cursor-pointer active:scale-[0.98]"
                  >
                    <Quote size={12.5} className="text-amber-700" />
                    <span>لصق كاقتباس</span>
                  </button>

                  <button
                    id="draft-auto-title-btn"
                    type="button"
                    onClick={handleAutoTitleFromContent}
                    title="تسمية المسألة تلقائياً من أول سطر في النص"
                    className="flex items-center gap-1 h-7 px-2.5 rounded-lg bg-white hover:bg-stone-100 text-stone-700 border border-stone-200/90 text-xs font-medium transition-colors cursor-pointer"
                  >
                    <Wand2 size={12.5} className="text-stone-500" />
                    <span>تسمية من النص</span>
                  </button>

                  {onCreateDraftMasala && (
                    <button
                      id="draft-new-paper-btn"
                      type="button"
                      onClick={() => onCreateDraftMasala()}
                      title="فتح ورقة مسودة جديدة مرقمة (Ctrl+D)"
                      className="flex items-center gap-1 h-7 px-2.5 rounded-lg bg-white hover:bg-stone-100 text-stone-800 border border-stone-200/90 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Plus size={12.5} />
                      <span dir="ltr">+ Draft</span>
                    </button>
                  )}

                  <label
                    className="flex items-center gap-1.5 h-7 px-2 rounded-lg bg-white border border-stone-200/80 text-[11px] font-medium text-stone-600 cursor-pointer select-none"
                    title="عند التفعيل: الضغط على زر + Draft يلصق نص الحافظة تلقائياً في الورقة الجديدة"
                  >
                    <input
                      id="draft-auto-paste-toggle"
                      type="checkbox"
                      checked={settings.autoPasteOnDraft ?? autoPasteOnDraft}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setAutoPasteOnDraft(next);
                        onUpdateSettings?.({ autoPasteOnDraft: next });
                        try {
                          window.localStorage.setItem('aljami_auto_paste_on_draft', next ? 'true' : 'false');
                        } catch {
                          // Safe ignore
                        }
                      }}
                      className="w-3.5 h-3.5 accent-stone-900 rounded cursor-pointer"
                    />
                    <span>لصق تلقائي مع + Draft</span>
                  </label>
                </div>
              </div>
            )}

            {!effectiveFocusMode && !readOnly && showMetaBar && (
              isTadabburMode ? (
                <div className="document-meta-actions flex items-center justify-between flex-wrap gap-2 text-xs">
                  <div className="flex items-center gap-2 text-stone-500">
                    <span className="font-semibold text-amber-800">دفتر التدبر والفوائد</span>
                    <span className="text-stone-300">·</span>
                    <div className="flex items-center gap-1 text-stone-400 text-[11px] tabular-nums">
                      <Calendar size={12.5} className="text-stone-400" />
                      <span>{AR_DATE_FORMATTER.format(new Date(getEffectiveEditTimestamp(masala)))}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <ExportMenu masala={masala} settings={settings} />
                  </div>
                </div>
              ) : (
              <div className="document-meta-actions flex items-center justify-between flex-wrap gap-2 text-xs">
                <div className="flex items-center flex-wrap gap-2">
                  <div className="relative flex items-center">
                    <FolderIcon
                      size={13.5}
                      className={`${currentFolderColor ? currentFolderColor.text : 'text-amber-600/80'} ml-1.5`}
                    />
                    <select
                      value={masala.folderId || ''}
                      onChange={(e) => {
                        const nextPrimary = e.target.value || null;
                        const cleanedSecondary = Array.isArray(masala.secondaryFolderIds)
                          ? masala.secondaryFolderIds.filter((id) => id && id !== nextPrimary)
                          : undefined;
                        void Promise.resolve(onUpdateMasala(
                          {
                            folderId: nextPrimary,
                            ...(cleanedSecondary !== undefined ? { secondaryFolderIds: cleanedSecondary } : {}),
                          },
                          masala.id,
                          { preserveUpdatedAt: true }
                        )).catch((err) => console.error('Failed to move masala folder:', err));
                      }}
                      className={`border font-semibold rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-amber-600/40 transition-colors cursor-pointer ${
                        currentFolderColor
                          ? `${currentFolderColor.bg} ${currentFolderColor.border} ${currentFolderColor.text} hover:brightness-[0.98]`
                          : 'bg-stone-50 hover:bg-stone-100 border-stone-200/90 text-stone-700'
                      }`}
                    >
                      <option value="" className="bg-white text-stone-700">بدون مجلد (غير مصنفة)</option>
                      {folders.map((f) => {
                        const prefix = f.parentId ? '  ↳ ' : '';
                        return (
                          <option key={f.id} value={f.id} className="bg-white text-stone-800">
                            {prefix}{f.name}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {/* Shared Secondary Folders Chips & Quick Picker */}
                  {Array.isArray(masala.secondaryFolderIds) &&
                    masala.secondaryFolderIds.map((secId) => {
                      const secFolder = folders.find((f) => f.id === secId);
                      if (!secFolder) return null;
                      return (
                        <span
                          key={secId}
                          data-testid={`doc-shared-folder-chip-${secId}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-teal-50/80 border border-teal-200/80 text-teal-900 text-[11px] font-semibold"
                        >
                          <Link2 size={10.5} className="text-teal-700 shrink-0" />
                          <span className="max-w-[110px] truncate">{secFolder.name}</span>
                          <button
                            type="button"
                            title={`إزالة المشاركة من «${secFolder.name}»`}
                            aria-label={`إزالة من ${secFolder.name}`}
                            onClick={() =>
                              void Promise.resolve(onUpdateMasala(
                                {
                                  secondaryFolderIds: toggleMasalaSecondaryFolder(masala, secId),
                                },
                                masala.id,
                                { preserveUpdatedAt: true }
                              )).catch((err) => console.error('Failed to remove shared folder:', err))
                            }
                            className="p-0.5 text-teal-600 hover:text-rose-700 cursor-pointer"
                          >
                            <X size={10.5} />
                          </button>
                        </span>
                      );
                    })}

                  {folders.length > 1 && (
                    <div ref={sharedFolderPickerRef} className="relative">
                      <button
                        type="button"
                        data-testid="doc-share-folder-btn"
                        onClick={() => setIsSharedFolderPickerOpen((p) => !p)}
                        title="مشاركة هذه المسألة في مجلد آخر أيضاً (أي تعديل يظهر في الموضعين)"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-dashed border-stone-300/90 text-[11px] font-semibold text-stone-500 hover:text-teal-800 hover:border-teal-400 hover:bg-teal-50/40 transition-colors cursor-pointer"
                      >
                        <Plus size={11} />
                        <span>مجلد مشترك</span>
                      </button>

                      {isSharedFolderPickerOpen && (
                        <div
                          data-testid="doc-share-folder-menu"
                          className="absolute top-full right-0 mt-1.5 w-52 max-h-60 overflow-y-auto bg-white border border-stone-200 rounded-xl shadow-xl p-1.5 z-40 space-y-0.5"
                        >
                          <div className="px-2 py-1 text-[10.5px] font-bold text-stone-400 border-b border-stone-100">
                            إظهار المسألة في مجلدات إضافية
                          </div>
                          {folders
                            .filter((f) => f.id !== masala.folderId)
                            .map((f) => {
                              const isShared =
                                Array.isArray(masala.secondaryFolderIds) &&
                                masala.secondaryFolderIds.includes(f.id);
                              return (
                                <button
                                  key={f.id}
                                  type="button"
                                  onClick={() => {
                                    const nextSec = toggleMasalaSecondaryFolder(masala, f.id);
                                    void Promise.resolve(onUpdateMasala(
                                      { secondaryFolderIds: nextSec },
                                      masala.id,
                                      { preserveUpdatedAt: true }
                                    )).catch((err) => console.error('Failed to toggle shared folder:', err));
                                  }}
                                  className={`w-full text-right px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                    isShared
                                      ? 'bg-teal-50 text-teal-900'
                                      : 'text-stone-700 hover:bg-stone-50'
                                  }`}
                                >
                                  <span className="truncate">
                                    {f.parentId ? '↳ ' : ''}
                                    {f.name}
                                  </span>
                                  {isShared && <span className="text-teal-700 font-bold">✓</span>}
                                </button>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  )}

                  <span className="text-stone-300">•</span>

                  <div className="flex items-center gap-1 text-stone-400 text-[11px] tabular-nums">
                    <Calendar size={12.5} className="text-stone-400" />
                    <span>{AR_DATE_FORMATTER.format(new Date(getEffectiveEditTimestamp(masala)))}</span>
                  </div>
                </div>

                {/* Actions & Exporter (Version history lives in EditorToolbar Row 1 to avoid duplication) */}
                <div className="flex items-center gap-1">
                  <ExportMenu masala={masala} settings={settings} onOpenBulkExport={onOpenBulkExport} />

                  {onToggleWorkbench && (
                    <button
                      id="doc-meta-workbench-btn"
                      type="button"
                      onClick={() => onToggleWorkbench(masala.id)}
                      aria-pressed={isInWorkbench}
                      title={
                        isInWorkbench
                          ? 'موجودة في طاولة العمل — انقر لإزالتها'
                          : 'إضافة هذه المسألة إلى طاولة العمل الملوّنة'
                      }
                      className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        isInWorkbench
                          ? `${(workbenchColor && WORKBENCH_COLORS[workbenchColor]?.badgeBg) || 'bg-amber-50'} ${(workbenchColor && WORKBENCH_COLORS[workbenchColor]?.badgeText) || 'text-amber-900'}`
                          : 'text-stone-600 hover:text-stone-950 hover:bg-stone-100'
                      }`}
                    >
                      {isInWorkbench && workbenchColor && WORKBENCH_COLORS[workbenchColor] ? (
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${WORKBENCH_COLORS[workbenchColor].dot}`}
                        />
                      ) : (
                        <Layers size={13} className="text-orange-600/85" />
                      )}
                      <span>{isInWorkbench ? 'على الطاولة' : 'طاولة العمل'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      void Promise.resolve(onUpdateMasala(
                        { isFavorite: !masala.isFavorite },
                        masala.id,
                        { preserveUpdatedAt: true }
                      )).catch((err) => console.error('Failed to toggle favorite:', err))
                    }
                    title={masala.isFavorite ? 'إزالة من المثبتة' : 'تثبيت في المفضلة'}
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      masala.isFavorite
                        ? 'bg-amber-50 text-amber-900'
                        : 'text-stone-600 hover:text-amber-900 hover:bg-amber-50/70'
                    }`}
                  >
                    <Star size={13} className={masala.isFavorite ? 'fill-amber-500 text-amber-500' : 'text-amber-500/85'} />
                    <span>{masala.isFavorite ? 'مثبتة' : 'تثبيت'}</span>
                  </button>

                  {!masala.isDeleted && (
                    <button
                      type="button"
                      data-testid="doc-meta-finished-btn"
                      onClick={() =>
                        void Promise.resolve(onUpdateMasala(
                          { isFinished: !masala.isFinished },
                          masala.id,
                          { preserveUpdatedAt: true }
                        )).catch((err) => console.error('Failed to toggle finished:', err))
                      }
                      title={
                        masala.isFinished
                          ? 'إرجاعها للقائمة النشطة (إلغاء علامة الانتهاء)'
                          : 'نقل إلى قسم «انتهى» أعلى المجلد'
                      }
                      className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        masala.isFinished
                          ? 'bg-emerald-700 text-white'
                          : 'text-stone-600 hover:text-emerald-900 hover:bg-emerald-50/70'
                      }`}
                    >
                      <CheckCircle2
                        size={13}
                        className={masala.isFinished ? 'text-emerald-200' : 'text-emerald-600/85'}
                      />
                      <span>{masala.isFinished ? 'مكتملة ✓' : 'انتهى'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      void Promise.resolve(onUpdateMasala(
                        { isArchived: !masala.isArchived },
                        masala.id,
                        { preserveUpdatedAt: true }
                      )).catch((err) => console.error('Failed to toggle archive:', err))
                    }
                    title={masala.isArchived ? 'إلغاء الأرشفة' : 'نقل إلى الأرشيف'}
                    className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      masala.isArchived
                        ? 'bg-teal-800 text-white'
                        : 'text-stone-600 hover:text-teal-900 hover:bg-teal-50/70'
                    }`}
                  >
                    <Archive size={13} className={masala.isArchived ? 'text-teal-200' : 'text-teal-600/85'} />
                    <span>{masala.isArchived ? 'مؤرشفة' : 'أرشفة'}</span>
                  </button>

                  {confirmDelete && settings.confirmBeforeDelete !== false ? (
                    <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-200 px-2 py-1 rounded-lg text-xs">
                      <AlertTriangle size={13} className="text-rose-600" />
                      <span className="text-rose-900 font-bold">نقل للمهملات؟</span>
                      <button
                        type="button"
                        onClick={() => onDeleteMasala(masala.id)}
                        className="px-2 py-0.5 bg-rose-600 hover:bg-rose-700 text-white rounded font-bold transition-colors cursor-pointer"
                      >
                        نعم
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2 py-0.5 bg-stone-200 hover:bg-stone-300 text-stone-800 rounded transition-colors cursor-pointer"
                      >
                        لا
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (settings.confirmBeforeDelete === false) {
                          onDeleteMasala(masala.id);
                        } else {
                          setConfirmDelete(true);
                        }
                      }}
                      title="حذف المسألة"
                      aria-label="حذف المسألة"
                      className="p-1.5 text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
              )
            )}

              {/* Printed Book Title Header in القراءة المريحة, or Free-Form Title Input */}
              {effectiveFocusMode && !isTadabburMode ? (
                <div data-testid="book-mode-title-header" className="text-center pt-2 pb-4 space-y-2.5">
                  {(currentFolder || masala.tags?.length) && (
                    <div className="flex items-center justify-center flex-wrap gap-2 text-[11.5px] text-amber-900/75 font-semibold">
                      {currentFolder && <span>{currentFolder.name}</span>}
                      {currentFolder && (masala.tags?.length || 0) > 0 && <span aria-hidden="true">·</span>}
                      {masala.tags?.slice(0, 4).map((t) => (
                        <span key={t} className="text-stone-500 font-normal">
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                  <h1
                    style={{ fontSize: `${Math.max(24, titleFontPx + 2)}px` }}
                    className="font-bold text-stone-900 font-serif leading-snug m-0"
                  >
                    {masala.title || 'مسألة بدون عنوان'}
                  </h1>
                  <div className="mx-auto w-24 h-[1.5px] bg-gradient-to-l from-transparent via-amber-700/45 to-transparent" />
                </div>
              ) : isTadabburMode ? (
                <h2
                  style={{ fontSize: `${Math.min(titleFontPx, 28)}px` }}
                  className="w-full font-bold text-gray-900 font-serif leading-tight py-1 m-0"
                >
                  {masala.title}
                </h2>
              ) : (
                <div className="flex flex-col items-center text-center gap-1 pt-0.5 pb-1">
                  <input
                    type="text"
                    value={masala.title}
                    readOnly={readOnly}
                    onChange={(e) => {
                      if (readOnly) return;
                      if (e.target.value !== masala.title) {
                        const targetMasalaId = masala.id;
                        const tSeq = (titleSaveSeqRef.current[targetMasalaId] = (titleSaveSeqRef.current[targetMasalaId] || 0) + 1);
                        void Promise.resolve(onUpdateMasala({ title: e.target.value }, targetMasalaId)).then(
                          () => {
                            if (
                              loadedMasalaIdRef.current === targetMasalaId &&
                              titleSaveSeqRef.current[targetMasalaId] === tSeq
                            ) {
                              titleRevertFailedForIdRef.current = null;
                            }
                          },
                          () => {
                            if (
                              isMountedRef.current &&
                              loadedMasalaIdRef.current === targetMasalaId &&
                              titleSaveSeqRef.current[targetMasalaId] === tSeq
                            ) {
                              setSaveStatus('unsaved');
                            }
                          }
                        );
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !readOnly) {
                        e.preventDefault();
                        editor?.chain().focus('start').run();
                      }
                    }}
                    style={{ fontSize: `${titleFontPx}px` }}
                    placeholder="عنوان المسألة أو المبحث المحرر..."
                    className="w-full text-center font-bold text-stone-900 bg-transparent border-0 focus:outline-none focus:ring-0 placeholder:text-stone-400 font-serif leading-snug py-0"
                  />

                  <div
                    data-testid="masala-title-accent-line"
                    className="mx-auto w-24 h-[2px] rounded-full bg-gradient-to-l from-transparent via-amber-600/80 to-transparent"
                  />

                  {/* Inline Tags Ribbon centered beneath Title */}
                  {showTagsRibbon && (
                    <div className="flex items-center justify-center gap-1.5 flex-wrap pt-0.5">
                      {masala.tags &&
                        masala.tags.map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 bg-teal-50/75 hover:bg-teal-100/75 border border-teal-200/75 text-teal-900 text-[11.5px] px-2 py-0.5 rounded-md font-medium transition-colors"
                          >
                            <TagIcon size={10} className="text-teal-600/85" />
                            <span>#{tag}</span>
                            {!readOnly && (
                              <button
                                type="button"
                                onClick={() => handleRemoveTag(tag)}
                                aria-label={`إزالة الوسم ${tag}`}
                                className="text-teal-500 hover:text-rose-600 p-0.5 rounded transition-colors cursor-pointer"
                              >
                                <X size={10} />
                              </button>
                            )}
                          </span>
                        ))}

                      {!readOnly && (showTagInput ? (
                        <div className="inline-flex items-center gap-1 bg-[#FAF6EC] border border-teal-300 rounded-md px-2 py-0.5 shadow-2xs">
                          <input
                            type="text"
                            value={tagInput}
                            onChange={(e) => setTagInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddTag();
                              } else if (e.key === 'Escape') {
                                setShowTagInput(false);
                              }
                            }}
                            placeholder="اسم الوسم..."
                            autoFocus
                            className="w-24 px-1 py-0.5 text-xs bg-transparent border-0 text-stone-900 placeholder:text-stone-400 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleAddTag}
                            className="p-0.5 bg-teal-700 text-white rounded hover:bg-teal-800 text-xs cursor-pointer"
                          >
                            <Plus size={10} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowTagInput(false)}
                            className="p-0.5 text-stone-400 hover:text-stone-700 text-xs cursor-pointer"
                          >
                            <X size={10} />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowTagInput(true)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs text-stone-500 hover:text-teal-800 hover:bg-teal-50/70 transition-colors cursor-pointer"
                        >
                          <Plus size={12} />
                          <span>إضافة وسم</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Tags Ribbon when in Tadabbur non-focus mode */}
              {isTadabburMode && !effectiveFocusMode && showTagsRibbon && (
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {masala.tags &&
                    masala.tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 bg-teal-50/75 hover:bg-teal-100/75 border border-teal-200/75 text-teal-900 text-[11.5px] px-2 py-0.5 rounded-md font-medium transition-colors"
                      >
                        <TagIcon size={10} className="text-teal-600/85" />
                        <span>#{tag}</span>
                        {!readOnly && (
                          <button
                            type="button"
                            onClick={() => handleRemoveTag(tag)}
                            aria-label={`إزالة الوسم ${tag}`}
                            className="text-teal-500 hover:text-rose-600 p-0.5 rounded transition-colors cursor-pointer"
                          >
                            <X size={10} />
                          </button>
                        )}
                      </span>
                    ))}

                  {!readOnly && (showTagInput ? (
                    <div className="inline-flex items-center gap-1 bg-white border border-teal-300 rounded-md px-2 py-0.5 shadow-2xs">
                      <input
                        type="text"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddTag();
                          } else if (e.key === 'Escape') {
                            setShowTagInput(false);
                          }
                        }}
                        placeholder="اسم الوسم..."
                        autoFocus
                        className="w-24 px-1 py-0.5 text-xs bg-transparent border-0 text-stone-900 placeholder:text-stone-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleAddTag}
                        className="p-0.5 bg-teal-700 text-white rounded hover:bg-teal-800 text-xs cursor-pointer"
                      >
                        <Plus size={10} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowTagInput(false)}
                        className="p-0.5 text-stone-400 hover:text-stone-700 text-xs cursor-pointer"
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowTagInput(true)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs text-stone-400 hover:text-teal-800 hover:bg-teal-50/70 transition-colors cursor-pointer"
                    >
                      <Plus size={12} />
                      <span>إضافة وسم</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* TipTap Document Writing Surface */}
            <EditorSettingsContext.Provider value={editorContextValue}>
              <EditorWorkspaceContext.Provider value={workspaceContextValue}>
                <div
                  ref={documentSurfaceRef}
                  data-notion-blocks-active={enableNotionBlocks && !effectiveFocusMode ? 'true' : 'false'}
                  data-toggle-indent={settings.toggleIndentDensity === 'compact' ? 'compact' : undefined}
                  className={`document-surface relative overflow-visible ${enableNotionBlocks && !effectiveFocusMode ? 'notion-blocks-enabled' : ''} min-h-[720px] rounded-2xl ${
                    readOnly || effectiveFocusMode ? 'cursor-default' : 'cursor-text'
                  } select-text transition-opacity duration-150 ${
                    showPaperBorder ? 'border border-stone-200/85' : 'border-0'
                  } ${showPaperShadow ? 'shadow-[0_1px_3px_rgba(28,25,23,0.04)]' : 'shadow-none'} ${
                    isSwitchingMasala && !masala.isSummary ? 'opacity-80' : 'opacity-100'
                  }`}
                  style={fontStyle}
                  onMouseDown={readOnly || effectiveFocusMode ? undefined : handleSurfaceMouseDown}
                  onClick={readOnly || effectiveFocusMode ? undefined : handleSurfaceClick}
                >
                  {(isSwitchingMasala || masala.isSummary) && (
                    <div
                      data-testid="masala-switch-progress"
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 h-[2px] overflow-hidden z-10"
                    >
                      <div className="h-full w-full bg-gradient-to-l from-transparent via-amber-600/70 to-transparent masala-hairline-progress" />
                    </div>
                  )}
                  {masala.isSummary && (
                    <div
                      data-testid="masala-hydrating-placeholder"
                      style={{
                        paddingLeft: `${paperPadX}px`,
                        paddingRight: `${paperPadX}px`,
                        paddingTop: `${paperPadY}px`,
                        paddingBottom: `${paperPadY}px`,
                      }}
                      className="space-y-4 select-none transition-opacity duration-150"
                      aria-busy="true"
                    >
                      <div className="h-3.5 w-3/4 bg-stone-200/45 rounded" />
                      <div className="h-3.5 w-full bg-stone-200/35 rounded" />
                      <div className="h-3.5 w-5/6 bg-stone-200/30 rounded" />
                      <div className="h-3.5 w-2/3 bg-stone-200/25 rounded" />
                    </div>
                  )}
                  <div className={masala.isSummary ? 'hidden' : undefined}>
                    <EditorContent
                      editor={editor}
                      className={`editor-content-surface ${readOnly || effectiveFocusMode ? 'cursor-default' : 'cursor-text'} select-text`}
                    />
                  </div>
                  {effectiveFocusMode && bookModeFootnotes.length > 0 && !masala.isSummary && (
                    <section
                      dir="rtl"
                      data-testid="book-mode-footnotes"
                      aria-label="الهوامش والتعليقات"
                      style={{
                        paddingLeft: `${paperPadX}px`,
                        paddingRight: `${paperPadX}px`,
                        paddingBottom: `${paperPadY}px`,
                      }}
                      className="pt-6 mt-2 border-t border-amber-900/15 space-y-2.5"
                    >
                      <div className="flex items-center gap-2 text-xs font-bold text-amber-900/85 font-serif">
                        <span>الهوامش والتعليقات</span>
                        <span className="flex-1 h-[1px] bg-amber-900/10" />
                      </div>
                      <ol className="space-y-1.5 list-none m-0 p-0 text-[13.5px] leading-relaxed text-stone-700">
                        {bookModeFootnotes.map((fn) => (
                          <li
                            key={`${fn.id}-${fn.index}`}
                            id={`book-footnote-${paneId}-${fn.id}`}
                            className="flex items-start gap-2 rounded-lg px-2 py-1 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                const refEl = document.querySelector<HTMLElement>(
                                  `[data-footnote-ref-id="${paneId}-${fn.id}"]`
                                );
                                if (refEl) {
                                  refEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                  refEl.classList.add('search-jump-flash');
                                  window.setTimeout(() => refEl.classList.remove('search-jump-flash'), 1400);
                                }
                              }}
                              title="العودة لموضع الحاشية في النص"
                              className="shrink-0 font-mono text-[11.5px] font-bold text-amber-800 hover:text-amber-950 bg-amber-100/70 hover:bg-amber-200/80 px-1.5 py-0.5 rounded cursor-pointer mt-0.5"
                            >
                              ({toArabicIndicDigits(fn.index)})
                            </button>
                            <span className="whitespace-pre-line font-serif">{fn.note}</span>
                          </li>
                        ))}
                      </ol>
                    </section>
                  )}
                  <NotionBlockOverlay
                    editor={editor}
                    surfaceRef={documentSurfaceRef}
                    enabled={enableNotionBlocks && !effectiveFocusMode}
                    readOnly={readOnly || effectiveFocusMode || Boolean(masala.isSummary)}
                    alwaysVisible={Boolean(settings.notionHandlesAlwaysVisible)}
                    suppressed={
                      slashMenuOpen ||
                      wikiMenuOpen ||
                      isFindOpen ||
                      Boolean(pasteLinkState) ||
                      Boolean(activeLinkCard) ||
                      Boolean(embedDialogMode)
                    }
                    paperPadX={paperPadX}
                    onToggleEdgeBookmark={(pos) =>
                      setEdgeBookmarkRequest({ pos, nonce: Date.now() })
                    }
                  />
                  {!masala.isSummary && (
                    <EdgeBookmarkLayer
                      editor={editor}
                      surfaceRef={documentSurfaceRef}
                      readOnly={readOnly || effectiveFocusMode}
                      activeEditRequest={edgeBookmarkRequest}
                      onClearEditRequest={() => setEdgeBookmarkRequest(null)}
                    />
                  )}
                </div>
              </EditorWorkspaceContext.Provider>
            </EditorSettingsContext.Provider>
            </div>

            {/* Collapsible Backlinks & Unlinked Mentions Panel (collapsed by default) */}
            {!isTadabburMode && !effectiveFocusMode && !masala.isDeleted && !masala.isArchived && onSelectMasala && (
              <BacklinksPanel
                masalaId={masala.id}
                masalaUpdatedAt={masala.updatedAt}
                onOpenMasala={onSelectMasala}
                onOpenInNewTab={onOpenInNewTab}
                onOpenInSplitView={onOpenInSplitView}
                onMentionLinked={onMentionLinked}
              />
            )}

            {showFooterNote && (
              <div className="document-footer-note text-center py-6 text-xs text-gray-400 select-none">
                جامع المسائل • الحفظ التلقائي الذري نشط في قاعدة البيانات المحلية aljami.db
              </div>
            )}
        </ReadingLayout>

        {/* Built-in In-App PDF Reader (Lazy-loaded Split View alongside Masala OR Fullscreen Modal) */}
        {pdfReaderState && (
          <Suspense fallback={null}>
            <PdfReaderPanel
              reader={pdfReaderState}
              onClose={() => setPdfReaderState(null)}
              onChangeMode={(nextMode) =>
                setPdfReaderState((prev) => (prev ? { ...prev, mode: nextMode } : null))
              }
              onChangePage={(nextPage) =>
                setPdfReaderState((prev) => (prev ? { ...prev, page: nextPage } : null))
              }
              onSaveBookmark={
                typeof pdfReaderState.nodePos === 'number' && !readOnly
                  ? handleSaveBookmarkFromPdfReader
                  : undefined
              }
              onInsertCitation={!readOnly ? handleInsertCitationFromPdfReader : undefined}
            />
          </Suspense>
        )}

        {/* Pinned Rich Draft Paper on the side */}
        {!effectiveFocusMode && !readOnly && isDraftPinned && isDraftOpen && (
          <DraftPaperErrorBoundary onClose={() => setIsDraftOpen(false)}>
            <Suspense fallback={null}>
              <EditorWorkspaceContext.Provider value={workspaceContextValue}>
                <MasalaDraftPaper
                  mainEditor={editor}
                  masalaId={masala.id}
                  masalaTitle={masala.title}
                  isMasalaSummary={Boolean(masala.isSummary)}
                  draftContent={masala.draftContent}
                  draftPlainText={masala.draftPlainText}
                  legacyDraftNotes={masala.draftNotes}
                  onSaveMasalaDraft={(targetId, payload) =>
                    onUpdateMasala(payload, targetId, { preserveUpdatedAt: true })
                  }
                  settings={settings}
                  readOnly={readOnly}
                  isOpen={isDraftOpen}
                  onClose={() => setIsDraftOpen(false)}
                  isPinned={true}
                  onTogglePinned={() => setIsDraftPinned(false)}
                />
              </EditorWorkspaceContext.Provider>
            </Suspense>
          </DraftPaperErrorBoundary>
        )}

        {/* Pinned Chapters Roadmap Drawer on the side */}
        {isRoadmapPinned && (
          <ChaptersRoadmap
            editor={editor}
            isOpen={isRoadmapOpen}
            onToggleOpen={() => setIsRoadmapOpen((prev) => !prev)}
            isPinned={true}
            onTogglePinned={() => setIsRoadmapPinned(false)}
          />
        )}

        {/* In-App AI Research Copilot & Shamela MCP Drawer */}
        {settings.ai?.enabled === true && (isAiDrawerOpen || hasOpenedAi) && (
          <Suspense fallback={null}>
            <AiResearchDrawer
              isOpen={isAiDrawerOpen}
              masala={masala}
              getSelectedText={() => {
                const ed = editorRef.current;
                if (!ed || ed.isDestroyed) return '';
                const { from, to } = ed.state.selection;
                return to > from ? ed.state.doc.textBetween(from, to, '\n') : '';
              }}
              aiSettings={settings.ai}
              onUpdateAiSettings={(patch) => {
                const nextAi = sanitizeAiSettings(
                  { ...(settings.ai || DEFAULT_AI_SETTINGS), ...patch },
                  DEFAULT_AI_SETTINGS
                );
                onUpdateSettings?.({ ai: nextAi });
              }}
              onClose={() => setIsAiDrawerOpen(false)}
            />
          </Suspense>
        )}

        {/* Floating Scholarly Footnotes Panel (anchored cleanly below toolbar & find bar) */}
        {!isFootnotesPinned && (
          <FootnotesPanel
            editor={editor}
            paneId={paneId}
            isOpen={isFootnotesOpen}
            onToggleOpen={() => setIsFootnotesOpen((prev) => !prev)}
            onOpen={() => {
              if (!isRoadmapPinned) setIsRoadmapOpen(false);
              setIsFootnotesOpen(true);
            }}
            isPinned={false}
            onTogglePinned={() => setIsFootnotesPinned(true)}
          />
        )}

        {/* Floating Chapters Roadmap (anchored cleanly below toolbar & find bar) */}
        {!isRoadmapPinned && (
          <ChaptersRoadmap
            editor={editor}
            isOpen={isRoadmapOpen}
            onToggleOpen={() => setIsRoadmapOpen((prev) => !prev)}
            isPinned={false}
            onTogglePinned={() => setIsRoadmapPinned(true)}
          />
        )}

        {/* Floating Masala Draft Paper */}
        {!effectiveFocusMode && !readOnly && !isDraftPinned && isDraftOpen && (
          <DraftPaperErrorBoundary onClose={() => setIsDraftOpen(false)}>
            <Suspense fallback={null}>
              <EditorWorkspaceContext.Provider value={workspaceContextValue}>
                <MasalaDraftPaper
                  mainEditor={editor}
                  masalaId={masala.id}
                  masalaTitle={masala.title}
                  isMasalaSummary={Boolean(masala.isSummary)}
                  draftContent={masala.draftContent}
                  draftPlainText={masala.draftPlainText}
                  legacyDraftNotes={masala.draftNotes}
                  onSaveMasalaDraft={(targetId, payload) =>
                    onUpdateMasala(payload, targetId, { preserveUpdatedAt: true })
                  }
                  settings={settings}
                  readOnly={readOnly}
                  isOpen={isDraftOpen}
                  onClose={() => setIsDraftOpen(false)}
                  isPinned={false}
                  onTogglePinned={() => setIsDraftPinned(true)}
                />
              </EditorWorkspaceContext.Provider>
            </Suspense>
          </DraftPaperErrorBoundary>
        )}
      </div>

      {/* Floating Zero-Data-Loss AI / Bulk Edit Safety Bar */}
      {pendingAiSnapshot && pendingAiSnapshot.masalaId === masala.id && (
        <AiSafetyBar
          actionLabel={pendingAiSnapshot.actionLabel}
          backupSavedToDisk={pendingAiSnapshot.backupSavedToDisk}
          backupFilename={pendingAiSnapshot.backupFilename}
          onKeepChanges={() => void handleKeepAiChanges()}
          onRevertChanges={handleRevertAiChanges}
          onOpenBackupHistory={() => setIsBackupHistoryOpen(true)}
        />
      )}

      {/* Discreet Auto-Backup Safety Badge */}
      <BackupSafetyBadge
        visible={!pendingAiSnapshot && recentBackupToast.visible}
        backupFilename={recentBackupToast.backupFilename}
        onOpenHistory={() => setIsBackupHistoryOpen(true)}
      />

      {/* Disk Backup History Explorer Modal (AlJami_Vault/Backups/) */}
      {isBackupHistoryOpen && (
        <Suspense fallback={null}>
          <BackupHistoryModal
            isOpen={isBackupHistoryOpen}
            masalaId={masala.id}
            masalaTitle={masala.title}
            currentText={editor?.getText() || masala.plainText || ''}
            currentWordCount={wordCount}
            onClose={() => {
              setIsBackupHistoryOpen(false);
              void refreshSnapshotCount(masala.id);
            }}
            onBeforeManualBackup={async () => {
              if (isBodyDirtyRef.current && loadedMasalaIdRef.current === masala.id) {
                await flushPendingSave(masala.id);
              }
              const pendingChain = saveChainByMasalaRef.current[masala.id];
              if (pendingChain) {
                await Promise.allSettled([pendingChain]);
              }
            }}
            onRestoredFromDisk={(restored, filename) => {
              handleRestoredFromDisk(restored, filename);
              void refreshSnapshotCount(masala.id);
            }}
            onBackupCreated={(snap) => {
              showDiscreetBackupBadge(snap.backupFilename);
              void refreshSnapshotCount(masala.id);
            }}
            onInsertFragment={({ text, tipTapNode }) => {
              const ed = editorRef.current;
              if (!ed || ed.isDestroyed || readOnlyRef.current) return;
              if (tipTapNode) {
                ed.chain().focus().insertContent(tipTapNode).run();
                return;
              }
              const paragraphs = text
                .replace(/\r\n/g, '\n')
                .split('\n')
                .map((line) =>
                  line.trim()
                    ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
                    : { type: 'paragraph' }
                );
              ed.chain().focus().insertContent(paragraphs).run();
            }}
            onJumpToMasala={onSelectMasala}
          />
        </Suspense>
      )}
    </div>
  );
};
