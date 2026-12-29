import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import { Masala, Folder, AppSettings, SidebarView, LightboxState, WorkbenchConfig, MainTabId } from './types';
import { vaultService } from './services/vaultService';
import { syncLocalFontsFromServer } from './utils/fontLoader';
import { hostBridge, trackVaultWrite, type CloseFlushDetail } from './services/hostBridge';
import { fileApi } from './services/fileApi';
import { mergeRecordPatch, resolveMasalaSavePayload } from './utils/editorHelpers';
import {
  MasalaLruCache,
  toMasalaSummary,
  resolveMasalaUpdatedAt,
  computeDynamicWindowTitle,
} from './utils/memoryHelpers';
import {
  ScrollMemoryMap,
  getRememberedScrollTop,
  loadPersistedScrollMemory,
  savePersistedScrollMemory,
  updateScrollMemoryEntry,
} from './utils/scrollMemoryHelpers';
import { releaseQuranDatasetCache } from './utils/quranHelpers';
import {
  ensureDraftFolder,
  getNextDefaultMasalaTitle,
  DRAFT_FOLDER_ID,
  MasalaSortMode,
  toggleMasalaSecondaryFolder,
} from './utils/sidebarStateHelpers';
import { DEFAULT_AI_SETTINGS } from './utils/aiHelpers';
import {
  DEFAULT_WORKBENCH_CONFIG,
  addMasalaToWorkbench,
  removeMasalaFromWorkbench,
  sanitizeWorkbenchConfig,
} from './utils/workbenchHelpers';
import {
  CURRENT_MAIN_TAB_ORDER_VERSION,
  DEFAULT_MAIN_TAB_ORDER,
  loadCachedSettingsFromStorage,
  mergeAppSettings,
  migrateMainTabOrderSettings,
  reconcileDiskAndLocalSettings,
  reorderMainTabs,
  sanitizeMainTabOrder,
  saveCachedSettingsToStorage,
} from './utils/settingsHelpers';
import { Sidebar } from './components/sidebar/Sidebar';
import { MasailDrawerPanel } from './components/sidebar/MasailDrawerPanel';
import { DocumentEditor } from './components/editor/DocumentEditor';
import { SplitViewSecondaryHeader } from './components/editor/SplitViewSecondaryHeader';
import { masalaQuickPeekCache } from './components/editor/EditorWorkspaceContext';
import { OpenTabsBar } from './components/tabs/OpenTabsBar';
const WorkbenchView = lazy(() =>
  import('./components/workbench/WorkbenchView').then((m) => ({ default: m.WorkbenchView }))
);
import {
  ClosedTabRecord,
  MasalaNavHistoryState,
  OpenTabItem,
  clampSplitRatio,
  closeOtherTabs,
  closeTab,
  deserializeOpenTabs,
  moveTabByDelta,
  openOrFocusTab,
  popValidClosedTab,
  pruneInvalidTabs,
  pushClosedTab,
  recordMasalaNavigation,
  reorderOpenTab,
  resolveSecondaryMasalaId,
  serializeOpenTabs,
  stepMasalaNavigation,
  swapSplitPanes,
  togglePinTab,
} from './utils/tabsSplitHelpers';

const OPEN_TABS_STORAGE_KEY = 'aljami_open_tabs_v1';

// Lazy-loaded Modals & Secondary Workspaces (Tier 1 RAM & Bundle Splitting)
const ImageLightbox = lazy(() =>
  import('./components/lightbox/ImageLightbox').then((m) => ({ default: m.ImageLightbox }))
);
const BulkExportModal = lazy(() =>
  import('./components/export/BulkExportModal').then((m) => ({ default: m.BulkExportModal }))
);
const ImportModal = lazy(() =>
  import('./components/import/ImportModal').then((m) => ({ default: m.ImportModal }))
);
const SahabahWorkspace = lazy(() =>
  import('./modules/sahabah/SahabahWorkspace').then((m) => ({ default: m.SahabahWorkspace }))
);
const BookmarkWorkspace = lazy(() =>
  import('./modules/bookmarks/BookmarkWorkspace').then((m) => ({ default: m.BookmarkWorkspace }))
);
const SettingsWorkspace = lazy(() =>
  import('./modules/settings/SettingsWorkspace').then((m) => ({ default: m.SettingsWorkspace }))
);
const GraphWorkspace = lazy(() =>
  import('./modules/graph/GraphWorkspace').then((m) => ({ default: m.GraphWorkspace }))
);
const VibeVaultWorkspace = lazy(() =>
  import('./modules/vibevault/VibeVaultWorkspace').then((m) => ({ default: m.VibeVaultWorkspace }))
);
const MiscWorkspace = lazy(() =>
  import('./modules/misc/MiscWorkspace').then((m) => ({ default: m.MiscWorkspace }))
);
import { CalendarReminderHost } from './modules/misc/CalendarReminderHost';
const QuranTadabburWorkspace = lazy(() =>
  import('./modules/quran/QuranTadabburWorkspace').then((m) => ({ default: m.QuranTadabburWorkspace }))
);
const TilawaWorkspace = lazy(() =>
  import('./modules/tilawa/TilawaWorkspace').then((m) => ({ default: m.TilawaWorkspace }))
);
const HadithWorkspace = lazy(() =>
  import('./modules/hadith/HadithWorkspace').then((m) => ({ default: m.HadithWorkspace }))
);

import {
  BookOpen,
  BookOpenCheck,
  Bookmark,
  Award,
  Settings,
  Search,
  Download,
  Upload,
  AlertTriangle,
  RotateCcw,
  Network,
  Code2,
  ScrollText,
  Headphones,
  CalendarDays,
  Minus,
  Square,
  X,
} from 'lucide-react';

export const DEFAULT_SETTINGS: AppSettings = {
  fontFamily: 'Amiri',
  fontSize: 18,
  lineHeight: 1.8,
  readingWidth: 'centered',
  uiDensity: 'comfortable',
  autoSaveDelay: 1000,
  vaultPath: '',
  theme: 'dark',
  compactWorkspaceMode: false,
  lowRamMode: false,
  // 1. Panel & Canvas Dimensions
  sidebarWidth: 320,
  drawerWidth: 400,
  editorMaxWidth: 960,
  fullWidthEditor: false,
  paperPaddingX: 48,
  paperPaddingY: 44,
  headerDensity: 'comfortable',
  // 2. Sidebar & Drawer Typography & Spacing
  sidebarFontSize: 15,
  sidebarFontWeight: 'extrabold',
  sidebarItemPaddingY: 9,
  sidebarSectionGap: 16,
  folderIndentSize: 16,
  drawerTitleFontSize: 16.5,
  drawerSnippetFontSize: 13.5,
  drawerSnippetLines: 2,
  drawerCardPadding: 15,
  drawerCardGap: 10,
  // 3. Editor Typography & Paragraph Spacing
  editorFontWeight: 'normal',
  titleFontSize: 34,
  paragraphSpacing: 14,
  letterSpacing: 0,
  wordSpacing: 0,
  textAlignJustify: false,
  // 4. UI Visibility & Decluttering
  showSidebarHeaderSubtitle: true,
  showSidebarSearch: true,
  showQuickDraftButton: true,
  showSidebarNavCounts: true,
  showFolderCounts: true,
  showSidebarTagsSection: true,
  showEditorToolbar: true,
  showDocumentMetaBar: true,
  showTagsRibbon: true,
  showRelatedCardsBelowDocument: true,
  showEditorFooterNote: true,
  showOpenTabsBar: true,
  // 5. Paper Surface & Borders
  paperBackground: 'warm-cream',
  readingCanvasWarmth: 100,
  warmPaperMigrationDone: true,
  paperBorderVisible: true,
  paperShadowVisible: true,
  paperBorderRadius: 16,
  // 6. Workflow, Drafts & Auto-Paste
  autoPasteOnDraft: false,
  draftPasteAsQuote: false,
  autoTitleDraftFromText: false,
  defaultMasalaTitlePrefix: 'مسألة جديدة',
  autoOpenDrawerOnFolderClick: true,
  // 7. Media, Audio/Video Players & Images
  defaultMediaSpeed: 1,
  mediaSkipSeconds: 5,
  mediaDefaultLoop: false,
  defaultVideoWidth: 'full',
  defaultImageWidth: 'full',
  showMediaSourceBar: true,
  autoExpandMediaAdvancedTray: false,
  // 8. Editor Behavior, Footnotes, Toggles & Reading
  enableFootnoteHoverPreview: true,
  showWordCount: true,
  showReadingTimeEstimate: false,
  showLineMoveArrows: true,
  enableNotionBlocks: true,
  enableSpellcheck: false,
  defaultReadingViewMode: 'document',
  newToggleDefaultOpen: true,
  togglesStartCollapsedOnLoad: false,
  toggleIndentDensity: 'normal',
  notionHandlesAlwaysVisible: false,
  confirmBeforeDelete: true,
  quickInkColor: '#841313',
  quickInkShortcut: 'Alt+C',
  // 9. Workspace Modules, Header & Export Defaults
  showGraphTab: true,
  showHadithTab: true,
  showQuranTab: true,
  showTilawaTab: true,
  showSahabahTab: true,
  showBookmarksTab: true,
  showVibeVaultTab: true,
  showMiscTab: true,
  hadithDefaultSearchScope: 'all',
  hadithInsertIncludeTakhreej: true,
  hadithCompareDiffDefault: true,
  mainTabOrder: [...DEFAULT_MAIN_TAB_ORDER],
  mainTabOrderVersion: CURRENT_MAIN_TAB_ORDER_VERSION,
  showHeaderBackupButtons: true,
  showHeaderSpotlightButton: true,
  exportIncludeToc: true,
  exportIncludeFootnotes: true,
  exportPageSize: 'a4',
  exportFontFamily: '',
  exportShowBismillahHeader: false,
  exportAuthorName: '',
  maxAutoBackups: 5,
  trashRetentionDays: 0,
  startupView: 'restore',
  masailDrawerSortBy: 'updated',
  masailManualOrder: {},
  ai: { ...DEFAULT_AI_SETTINGS },
  workbench: { ...DEFAULT_WORKBENCH_CONFIG },
};

const WorkspaceLoadingFallback: React.FC = () => (
  <div className="flex-1 w-full h-full flex flex-col items-center justify-center bg-[#121212] text-slate-400 gap-3 select-none">
    <div className="w-7 h-7 rounded-full border-2 border-slate-700 border-t-amber-500 animate-spin" />
    <span className="text-xs font-medium">جارٍ تحميل الوحدة...</span>
  </div>
);

// Error Boundary
class ModuleErrorBoundary extends React.Component<{ children: React.ReactNode; name: string }, { hasError: boolean; error: any }> {
  constructor(props: any) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error: any) {
    return { hasError: true, error };
  }
  componentDidCatch(error: any, info: any) {
    console.error(`Error in ${this.props.name}:`, error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-slate-950 text-slate-300">
          <AlertTriangle className="w-12 h-12 text-amber-500 mb-3" />
          <h2 className="text-lg font-bold text-white mb-1">حدث خطأ في تحميل {this.props.name}</h2>
          <p className="text-xs text-slate-400 mb-4 font-mono max-w-md">
            {this.state.error?.message || 'خطأ غير متوقع'}
          </p>
          <button
            onClick={() => this.setState({ hasError: false, error: null })}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition flex items-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            إعادة المحاولة
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  // Primary Active Tab: MainTabId | 'settings'
  // Inactive tabs are unmounted cleanly to release DOM/iframe/V8 RAM immediately
  const [activeTab, setActiveTab] = useState<MainTabId | 'settings'>('jami3');
  const [tilawaMounted, setTilawaMounted] = useState(false);

  useEffect(() => {
    if (activeTab === 'tilawa') {
      setTilawaMounted(true);
    }
  }, [activeTab]);

  // Drag-and-Drop state for top-level header navigation tabs
  const [draggedHeaderTabId, setDraggedHeaderTabId] = useState<MainTabId | null>(null);
  const [headerTabDropTarget, setHeaderTabDropTarget] = useState<{
    tabId: MainTabId;
    placement: 'before' | 'after';
  } | null>(null);

  useEffect(() => {
    if (!draggedHeaderTabId) return;
    const clearDrag = () => {
      setDraggedHeaderTabId(null);
      setHeaderTabDropTarget(null);
    };
    window.addEventListener('dragend', clearDrag);
    window.addEventListener('drop', clearDrag);
    return () => {
      window.removeEventListener('dragend', clearDrag);
      window.removeEventListener('drop', clearDrag);
    };
  }, [draggedHeaderTabId]);

  useEffect(() => {
    void syncLocalFontsFromServer();
  }, []);

  // Spotlight Command Palette (with on-demand disk full-text search)
  const [isSpotlightOpen, setIsSpotlightOpen] = useState(false);
  const [spotlightQuery, setSpotlightQuery] = useState('');
  const [spotlightDiskResults, setSpotlightDiskResults] = useState<Masala[] | null>(null);
  const [spotlightSelectedIndex, setSpotlightSelectedIndex] = useState(0);
  const [spotlightElapsedMs, setSpotlightElapsedMs] = useState<string | null>(null);

  // Jami3 State (masail holds lightweight metadata summaries; full body cached via LRU)
  const [masail, setMasail] = useState<Masala[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [currentMasalaId, setCurrentMasalaId] = useState<string | null>(null);
  const [activeFullMasala, setActiveFullMasala] = useState<Masala | null>(null);
  const [isSwitchingMasala, setIsSwitchingMasala] = useState(false);
  const [showColdSkeleton, setShowColdSkeleton] = useState(false);
  const [activeView, setActiveView] = useState<SidebarView>('all');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sidebarDiskResults, setSidebarDiskResults] = useState<Masala[] | null>(null);
  const [isDesktopApp] = useState(() =>
    typeof window !== 'undefined' && Boolean((window as any).__ALJAMI_RUST_DESKTOP__)
  );
  const [isWindowMaximized, setIsWindowMaximized] = useState(true);
  const [settings, setSettings] = useState<AppSettings>(() => {
    const cached = loadCachedSettingsFromStorage(DEFAULT_SETTINGS);
    return cached ? migrateMainTabOrderSettings(cached).settings : DEFAULT_SETTINGS;
  });
  const [draftFocusTrigger, setDraftFocusTrigger] = useState(0);

  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [isMasailPanelOpen, setIsMasailPanelOpen] = useState(false);
  const [isWorkbenchOpen, setIsWorkbenchOpen] = useState(false);
  const [isGraphOpen, setIsGraphOpen] = useState(false);
  const [isReadingFocusMode, setIsReadingFocusMode] = useState(false);

  // Ultra-Slim Browser-Style Open Tabs Bar (persisted across restarts)
  const [openTabs, setOpenTabs] = useState<OpenTabItem[]>(() => {
    try {
      return deserializeOpenTabs(window.localStorage.getItem(OPEN_TABS_STORAGE_KEY));
    } catch {
      return [];
    }
  });
  const scrollMemoryRef = useRef<ScrollMemoryMap | null>(null);
  if (scrollMemoryRef.current === null) {
    scrollMemoryRef.current = loadPersistedScrollMemory();
  }
  const scrollMemoryFlushTimerRef = useRef<number | null>(null);

  // Opt-In Side-by-Side Split View (strictly off by default)
  const [isSplitViewOpen, setIsSplitViewOpen] = useState(false);
  const [secondaryMasalaId, setSecondaryMasalaId] = useState<string | null>(null);
  const [secondaryFullMasala, setSecondaryFullMasala] = useState<Masala | null>(null);
  const [splitRatio, setSplitRatio] = useState<number>(50);
  const [secondaryReadOnly, setSecondaryReadOnly] = useState<boolean>(true);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const secondaryMasalaIdRef = useRef<string | null>(null);
  secondaryMasalaIdRef.current = secondaryMasalaId;
  const secondaryFullMasalaRef = useRef<Masala | null>(null);
  secondaryFullMasalaRef.current = secondaryFullMasala;

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 768) {
        setIsSidebarOpen(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [isBulkExportOpen, setIsBulkExportOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [dueRemindersCount, setDueRemindersCount] = useState(0);
  const [lightbox, setLightbox] = useState<LightboxState>({
    isOpen: false,
    imageUrl: '',
    altText: '',
  });
  const [loading, setLoading] = useState(true);

  const masailRef = useRef<Masala[]>([]);
  masailRef.current = masail;
  const activeViewRef = useRef<SidebarView>(activeView);
  activeViewRef.current = activeView;
  const foldersRef = useRef<Folder[]>([]);
  foldersRef.current = folders;
  const currentMasalaIdRef = useRef<string | null>(null);
  currentMasalaIdRef.current = currentMasalaId;
  const activeFullMasalaRef = useRef<Masala | null>(null);
  activeFullMasalaRef.current = activeFullMasala;
  const masailCacheRef = useRef<MasalaLruCache>(new MasalaLruCache(DEFAULT_SETTINGS.lowRamMode ? 2 : 12));
  const inFlightMasalaFetchesRef = useRef<Map<string, Promise<Masala | null>>>(new Map());
  const prefetchTimerRef = useRef<number | null>(null);
  const coldSkeletonTimerRef = useRef<number | null>(null);
  const lowRamModeRef = useRef<boolean>(Boolean(DEFAULT_SETTINGS.lowRamMode));
  lowRamModeRef.current = Boolean(settings.lowRamMode);
  const saveQueuesRef = useRef<Record<string, Promise<any>>>({});
  const masalaMutationSeqRef = useRef<Record<string, number>>({});
  const contentSaveSeqRef = useRef<Record<string, number>>({});
  const restoredEpochByMasalaRef = useRef<Record<string, number>>({});
  const foldersMutationSeqRef = useRef<number>(0);
  const failedEditsRef = useRef(new Map<string, Partial<Masala>>());
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const settingsSaveQueueRef = useRef<Promise<any>>(Promise.resolve());
  const settingsHydratedRef = useRef<boolean>(false);
  const settingsDirtyBeforeHydrationRef = useRef<boolean>(false);
  const hasPendingSettingsSaveRef = useRef<boolean>(false);

  // Flush any pending settings write if the user closes the window/tab right after editing
  useEffect(() => {
    const flushIfPending = () => {
      if (hasPendingSettingsSaveRef.current) {
        saveCachedSettingsToStorage(settingsRef.current);
        vaultService.flushSettingsKeepalive(settingsRef.current);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushIfPending();
      }
    };
    window.addEventListener('pagehide', flushIfPending);
    window.addEventListener('beforeunload', flushIfPending);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushIfPending);
      window.removeEventListener('beforeunload', flushIfPending);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const activeTabRef = useRef<MainTabId | 'settings'>(activeTab);
  activeTabRef.current = activeTab;
  const openTabsRef = useRef<OpenTabItem[]>(openTabs);
  openTabsRef.current = openTabs;
  const isSpotlightOpenRef = useRef<boolean>(isSpotlightOpen);
  isSpotlightOpenRef.current = isSpotlightOpen;
  const isReadingFocusModeRef = useRef<boolean>(isReadingFocusMode);
  isReadingFocusModeRef.current = isReadingFocusMode;
  const isModalOverlayOpenRef = useRef<boolean>(false);
  isModalOverlayOpenRef.current =
    isBulkExportOpen || isImportOpen || lightbox.isOpen || isGraphOpen || isWorkbenchOpen;

  const closedTabsStackRef = useRef<ClosedTabRecord[]>([]);
  const [canReopenClosedTab, setCanReopenClosedTab] = useState(false);
  const navHistoryRef = useRef<MasalaNavHistoryState>({ backStack: [], forwardStack: [] });
  const [liveSidebarWidth, setLiveSidebarWidth] = useState<number | null>(null);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const lastBackendTrimAtRef = useRef<number>(0);
  const startupViewAppliedRef = useRef<boolean>(false);
  const primaryEditorFlushRef = useRef<((targetMasalaId?: string) => Promise<void>) | null>(null);
  const secondaryEditorFlushRef = useRef<((targetMasalaId?: string) => Promise<void>) | null>(null);

  const flushActiveEditorsForMasala = useCallback(async (id: string) => {
    const tasks: Promise<void>[] = [];
    if (primaryEditorFlushRef.current) {
      tasks.push(primaryEditorFlushRef.current(id).catch(() => undefined));
    }
    if (secondaryEditorFlushRef.current) {
      tasks.push(secondaryEditorFlushRef.current(id).catch(() => undefined));
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }, []);

  const handleRegisterPrimaryFlush = useCallback(
    (fn: ((targetMasalaId?: string) => Promise<void>) | null) => {
      primaryEditorFlushRef.current = fn;
    },
    []
  );

  const handleRegisterSecondaryFlush = useCallback(
    (fn: ((targetMasalaId?: string) => Promise<void>) | null) => {
      secondaryEditorFlushRef.current = fn;
    },
    []
  );

  // Lossless memory trimmer: keeps active open Masala(s) intact while releasing inactive caches & SQLite pages
  const performIdleMemoryTrim = useCallback(
    async (options?: {
      releaseQuranEvenIfActive?: boolean;
      trimBackend?: boolean;
      trimElectron?: boolean;
      forceBackend?: boolean;
    }) => {
      // 1. Flush any unsaved settings before trimming
      if (hasPendingSettingsSaveRef.current) {
        saveCachedSettingsToStorage(settingsRef.current);
        vaultService.flushSettingsKeepalive(settingsRef.current);
      }

      // 2. Keep ONLY the currently displayed primary & split-view Masail in LRU cache
      masailCacheRef.current.retainOnly([
        currentMasalaIdRef.current,
        secondaryMasalaIdRef.current,
      ]);

      // 3. Clear hover quick-peek cache & stale closed search results
      masalaQuickPeekCache.clear();
      if (!isSpotlightOpenRef.current) {
        setSpotlightDiskResults(null);
      }
      setSidebarDiskResults(null);

      // 4. Persist remembered scroll positions safely (bounded LRU across restarts)
      if (scrollMemoryRef.current) {
        savePersistedScrollMemory(scrollMemoryRef.current);
      }

      // 5. Release 6,236-Ayah Quran dataset + WeakMap index on idle/hidden/blur/hibernate even when on Quran tab
      // (QuranTadabburWorkspace reloads it transparently on resume/focus/visibility)
      releaseQuranDatasetCache();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('jami-quran-cache-released'));
      }

      // 6. Shrink SQLite page cache & passively checkpoint WAL (throttled to avoid churn)
      let trimmedDatabases = 0;
      if (options?.trimBackend !== false) {
        const now = Date.now();
        if (options?.forceBackend || now - lastBackendTrimAtRef.current >= 20_000) {
          lastBackendTrimAtRef.current = now;
          const res = await vaultService.trimBackendMemory();
          trimmedDatabases = res.trimmedDatabases || 0;
        }
      }

      // 7. Trigger desktop host session/code cache clear + GC when requested manually
      if (options?.trimElectron) {
        await hostBridge.requestMemoryTrim();
      }

      return { trimmedDatabases };
    },
    []
  );

  // Sync Low-RAM cache capacity & automatically enter low-RAM idle mode when minimized, hidden, or Alt-Tabbed (blur)
  useEffect(() => {
    const activeMax = settings.lowRamMode ? 2 : 12;
    const quickPeekMax = settings.lowRamMode ? 4 : 12;
    masailCacheRef.current.setMaxSize(activeMax);
    masalaQuickPeekCache.setMaxSize(quickPeekMax);

    let hiddenTrimTimer: number | null = null;
    let blurTrimTimer: number | null = null;

    const clearPendingTrimTimers = () => {
      if (hiddenTrimTimer !== null) {
        window.clearTimeout(hiddenTrimTimer);
        hiddenTrimTimer = null;
      }
      if (blurTrimTimer !== null) {
        window.clearTimeout(blurTrimTimer);
        blurTrimTimer = null;
      }
    };

    const setIdleDomState = (idle: boolean) => {
      if (typeof document === 'undefined') return;
      if (idle) {
        document.documentElement.dataset.appIdle = 'true';
      } else {
        delete document.documentElement.dataset.appIdle;
      }
    };

    const restoreActiveState = () => {
      clearPendingTrimTimers();
      setIdleDomState(false);
      masailCacheRef.current.setMaxSize(settings.lowRamMode ? 2 : 12);
      masalaQuickPeekCache.setMaxSize(settings.lowRamMode ? 4 : 12);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        setIdleDomState(true);
        clearPendingTrimTimers();
        hiddenTrimTimer = window.setTimeout(() => {
          hiddenTrimTimer = null;
          if (document.visibilityState === 'hidden') {
            void performIdleMemoryTrim({ trimBackend: true });
          }
        }, 4000);
      } else {
        restoreActiveState();
      }
    };

    // Catch Windows Alt-Tabbing into fullscreen/borderless games without minimizing (45s grace)
    const onWindowBlur = () => {
      if (blurTrimTimer !== null) window.clearTimeout(blurTrimTimer);
      blurTrimTimer = window.setTimeout(() => {
        blurTrimTimer = null;
        if (!document.hasFocus()) {
          setIdleDomState(true);
          void performIdleMemoryTrim({ trimBackend: true });
        }
      }, 45_000);
    };

    const onWindowFocus = () => {
      restoreActiveState();
    };

    const offHibernate = hostBridge.onHibernate(() => {
      clearPendingTrimTimers();
      setIdleDomState(true);
      void performIdleMemoryTrim({ trimBackend: false });
    });
    const offResume = hostBridge.onResume(() => {
      restoreActiveState();
    });

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    window.addEventListener('focus', onWindowFocus);
    return () => {
      clearPendingTrimTimers();
      setIdleDomState(false);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
      window.removeEventListener('focus', onWindowFocus);
      offHibernate();
      offResume();
    };
  }, [settings.lowRamMode, performIdleMemoryTrim]);

  // Gently release the 6,236-Ayah Quran dataset 60s after navigating away from the Quran tab
  useEffect(() => {
    if (activeTab === 'quran') return;
    const timer = window.setTimeout(() => {
      if (activeTabRef.current !== 'quran') {
        releaseQuranDatasetCache();
      }
    }, 60_000);
    return () => window.clearTimeout(timer);
  }, [activeTab]);

  // Keep native Windows taskbar / browser tab title in sync with the active Masala or workspace
  useEffect(() => {
    const activeTitle =
      activeFullMasala?.id === currentMasalaId
        ? activeFullMasala?.title
        : masail.find((m) => m.id === currentMasalaId)?.title;
    document.title = computeDynamicWindowTitle(activeTab, activeTitle);
  }, [activeTab, activeFullMasala?.id, activeFullMasala?.title, currentMasalaId, masail]);

  // 100% offline typography: rely strictly on local/system Arabic font stacks without CDN requests.

  // Load Jami3 lightweight metadata index on boot (never full AST payloads for inactive docs)
  const loadVaultData = useCallback(async () => {
    try {
      setLoading(true);
      masailCacheRef.current.clear();

      const [loadedSummaries, loadedFolders, loadedSettingsResult] = await Promise.all([
        vaultService.listMasail({ summary: true }),
        vaultService.listFolders(),
        vaultService.getSettingsWithMeta(),
      ]);

      const safeMasail = loadedSummaries || [];
      // A reload can install an entirely different vault with the same IDs.
      failedEditsRef.current = new Map();
      masailRef.current = safeMasail;
      setMasail(safeMasail);

      const { folders: ensuredFolders, changed: draftCreated } = ensureDraftFolder(loadedFolders || []);
      foldersRef.current = ensuredFolders;
      setFolders(ensuredFolders);
      if (draftCreated) {
        void vaultService.saveFolders(ensuredFolders).catch((err) => {
          console.error('Failed to persist auto-created draft folder:', err);
        });
      }

      const cachedLocal = loadCachedSettingsFromStorage(DEFAULT_SETTINGS);
      const { settings: reconciledRaw, shouldSyncToDisk: rawShouldSync } = reconcileDiskAndLocalSettings(
        loadedSettingsResult?.settings,
        settingsDirtyBeforeHydrationRef.current ? settingsRef.current : cachedLocal,
        DEFAULT_SETTINGS,
        {
          hasDiskSettings: Boolean(loadedSettingsResult?.hasPersistedSettings),
          dirtyBeforeHydration: settingsDirtyBeforeHydrationRef.current,
        }
      );
      const { settings: reconciledSettings, migrated: tabOrderMigrated } =
        migrateMainTabOrderSettings(reconciledRaw);
      const shouldSyncToDisk = rawShouldSync || tabOrderMigrated;
      settingsHydratedRef.current = true;
      settingsRef.current = reconciledSettings;
      setSettings(reconciledSettings);
      saveCachedSettingsToStorage(reconciledSettings);
      if (shouldSyncToDisk) {
        void vaultService.saveSettings(reconciledSettings, { keepalive: true }).catch(() => undefined);
      }

      if (!startupViewAppliedRef.current) {
        startupViewAppliedRef.current = true;
        if (reconciledSettings.startupView === 'workbench') {
          setIsWorkbenchOpen(true);
        }
      }

      let effectiveMasail = safeMasail;
      const retentionDays = reconciledSettings.trashRetentionDays ?? 0;
      if (retentionDays > 0 && effectiveMasail.length > 0) {
        const cutoffMs = Date.now() - retentionDays * 86_400_000;
        const expiredTrash = effectiveMasail.filter((m) => {
          if (!m.isDeleted) return false;
          const ts = Date.parse(m.updatedAt || m.createdAt || '');
          return Number.isFinite(ts) && ts > 0 && ts < cutoffMs;
        });
        if (expiredTrash.length > 0) {
          const expiredIds = new Set(expiredTrash.map((m) => m.id));
          effectiveMasail = effectiveMasail.filter((m) => !expiredIds.has(m.id));
          masailRef.current = effectiveMasail;
          setMasail(effectiveMasail);
          for (const item of expiredTrash) {
            void vaultService.deleteMasala(item.id, true).catch(() => undefined);
          }
        }
      }

      if (effectiveMasail.length > 0) {
        const activeItems = effectiveMasail.filter((m) => !m.isDeleted && !m.isArchived);
        const validIds = new Set(activeItems.map((m) => m.id));
        const curId = currentMasalaIdRef.current;
        const curActive = curId
          ? effectiveMasail.find((m) => m.id === curId && !m.isDeleted && !m.isArchived)
          : undefined;
        const targetId = curActive
          ? curActive.id
          : activeItems.length > 0
            ? activeItems[0].id
            : null;
        setCurrentMasalaId(targetId);

        if (secondaryMasalaIdRef.current && !validIds.has(secondaryMasalaIdRef.current)) {
          secondaryMasalaIdRef.current = null;
          secondaryFullMasalaRef.current = null;
          setSecondaryMasalaId(null);
          setSecondaryFullMasala(null);
          setIsSplitViewOpen(false);
        } else if (secondaryMasalaIdRef.current) {
          const secTargetId = secondaryMasalaIdRef.current;
          void vaultService.getMasala(secTargetId).then((freshSec) => {
            if (freshSec && secondaryMasalaIdRef.current === secTargetId) {
              masailCacheRef.current.set(freshSec);
              secondaryFullMasalaRef.current = freshSec;
              setSecondaryFullMasala(freshSec);
            }
          }).catch(() => undefined);
        }

        if (targetId) {
          setOpenTabs((prev) => {
            const pruned = pruneInvalidTabs(prev, validIds);
            return openOrFocusTab(pruned, targetId);
          });
          try {
            const freshFull = await vaultService.getMasala(targetId);
            if (freshFull && currentMasalaIdRef.current === targetId) {
              masailCacheRef.current.set(freshFull);
              activeFullMasalaRef.current = freshFull;
              setActiveFullMasala(freshFull);
            }
          } catch {
            // ignore if deleted
          }
        } else {
          activeFullMasalaRef.current = null;
          setActiveFullMasala(null);
          setOpenTabs([]);
        }
      } else {
        setCurrentMasalaId(null);
        activeFullMasalaRef.current = null;
        setActiveFullMasala(null);
        secondaryMasalaIdRef.current = null;
        secondaryFullMasalaRef.current = null;
        setSecondaryMasalaId(null);
        setSecondaryFullMasala(null);
        setIsSplitViewOpen(false);
        setOpenTabs([]);
      }
    } catch (err) {
      console.error('Failed to load vault data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadVaultData();
  }, [loadVaultData]);

  // Deduplicated disk hydration backed by the bounded LRU cache
  const hydrateMasalaFromDisk = useCallback((id: string): Promise<Masala | null> => {
    const cached = masailCacheRef.current.peek(id);
    if (cached && !cached.isSummary) {
      return Promise.resolve(cached);
    }
    const existing = inFlightMasalaFetchesRef.current.get(id);
    if (existing) return existing;

    const promise = vaultService
      .getMasala(id)
      .then((full) => {
        if (full) {
          masailCacheRef.current.set(full);
          return full;
        }
        return null;
      })
      .catch((err) => {
        console.error('Failed to hydrate Masala:', err);
        return null;
      })
      .finally(() => {
        inFlightMasalaFetchesRef.current.delete(id);
      });

    inFlightMasalaFetchesRef.current.set(id, promise);
    return promise;
  }, []);

  // Smart hover / pointer-down prefetch into the bounded LRU cache (0ms click transitions)
  const handlePrefetchMasala = useCallback(
    (id: string, immediate: boolean = false) => {
      if (!id || id === currentMasalaIdRef.current) return;
      const cached = masailCacheRef.current.peek(id);
      if (cached && !cached.isSummary) return;
      if (inFlightMasalaFetchesRef.current.has(id)) return;
      // In Low-RAM mode, only prefetch on explicit pointer-down (never speculative hover)
      if (!immediate && lowRamModeRef.current) return;

      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }

      if (immediate) {
        void hydrateMasalaFromDisk(id);
        return;
      }

      // 25ms hover debounce avoids churn when rapidly sweeping the cursor across cards
      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        if (id !== currentMasalaIdRef.current && !masailCacheRef.current.has(id)) {
          void hydrateMasalaFromDisk(id);
        }
      }, 25);
    },
    [hydrateMasalaFromDisk]
  );

  // On-demand full Masala hydration backed by bounded LRU cache + 90ms atomic grace window
  useEffect(() => {
    if (coldSkeletonTimerRef.current !== null) {
      window.clearTimeout(coldSkeletonTimerRef.current);
      coldSkeletonTimerRef.current = null;
    }

    if (!currentMasalaId) {
      setActiveFullMasala(null);
      setIsSwitchingMasala(false);
      setShowColdSkeleton(false);
      return;
    }

    const cached = masailCacheRef.current.get(currentMasalaId);
    if (cached && !cached.isSummary) {
      activeFullMasalaRef.current = cached;
      setActiveFullMasala(cached);
      setIsSwitchingMasala(false);
      setShowColdSkeleton(false);
      return;
    }

    let cancelled = false;
    const targetId = currentMasalaId;
    setIsSwitchingMasala(true);
    setShowColdSkeleton(false);

    // Grace window: keep current document cleanly visible for 90ms while fast local disk loads;
    // only show refined paper-padded placeholder if a large document genuinely takes >90ms.
    coldSkeletonTimerRef.current = window.setTimeout(() => {
      coldSkeletonTimerRef.current = null;
      if (!cancelled && currentMasalaIdRef.current === targetId) {
        setShowColdSkeleton(true);
      }
    }, 90);

    hydrateMasalaFromDisk(targetId).then((full) => {
      if (cancelled) return;
      if (coldSkeletonTimerRef.current !== null) {
        window.clearTimeout(coldSkeletonTimerRef.current);
        coldSkeletonTimerRef.current = null;
      }
      if (currentMasalaIdRef.current !== targetId) return;
      if (full) {
        masailCacheRef.current.get(targetId);
        activeFullMasalaRef.current = full;
        setActiveFullMasala(full);
      } else {
        activeFullMasalaRef.current = null;
        setActiveFullMasala(null);
      }
      setIsSwitchingMasala(false);
      setShowColdSkeleton(false);
    });

    return () => {
      cancelled = true;
      if (coldSkeletonTimerRef.current !== null) {
        window.clearTimeout(coldSkeletonTimerRef.current);
        coldSkeletonTimerRef.current = null;
      }
    };
  }, [currentMasalaId, hydrateMasalaFromDisk]);

  // Persist openTabs to localStorage across restarts
  useEffect(() => {
    try {
      window.localStorage.setItem(OPEN_TABS_STORAGE_KEY, serializeOpenTabs(openTabs));
    } catch {
      // Safe ignore in restricted storage environments
    }
  }, [openTabs]);

  // Keep openTabs pruned of trashed/archived/removed Masail
  useEffect(() => {
    if (masail.length === 0) return;
    const activeIds = new Set(masail.filter((m) => !m.isDeleted && !m.isArchived).map((m) => m.id));
    setOpenTabs((prev) => {
      const pruned = pruneInvalidTabs(prev, activeIds);
      if (pruned.length === prev.length && pruned.every((t, i) => t.masalaId === prev[i]?.masalaId)) {
        return prev;
      }
      return pruned;
    });
  }, [masail]);

  // Hydrate secondary Split View Masala on demand using the same bounded LRU cache
  useEffect(() => {
    if (!isSplitViewOpen || !secondaryMasalaId) {
      setSecondaryFullMasala(null);
      return;
    }
    const cached = masailCacheRef.current.get(secondaryMasalaId);
    if (cached && !cached.isSummary) {
      secondaryFullMasalaRef.current = cached;
      setSecondaryFullMasala(cached);
      return;
    }
    let cancelled = false;
    const targetId = secondaryMasalaId;
    hydrateMasalaFromDisk(targetId).then((full) => {
      if (cancelled || secondaryMasalaIdRef.current !== targetId) return;
      if (full) {
        secondaryFullMasalaRef.current = full;
        setSecondaryFullMasala(full);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isSplitViewOpen, secondaryMasalaId, hydrateMasalaFromDisk]);

  // Disk full-text search when Spotlight query >= 2 chars
  useEffect(() => {
    setSpotlightSelectedIndex(0);
    if (!isSpotlightOpen) {
      setSpotlightDiskResults(null);
      setSpotlightElapsedMs(null);
      return;
    }
    const q = spotlightQuery.trim();
    if (q.length < 2) {
      setSpotlightDiskResults(null);
      setSpotlightElapsedMs(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      vaultService
        .searchMasail(q)
        .then((results) => {
          if (!cancelled) {
            setSpotlightDiskResults(results);
            const ms = (window as any).__aljamiLastSearchMs;
            setSpotlightElapsedMs(typeof ms === 'string' ? ms : null);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setSpotlightDiskResults(null);
            setSpotlightElapsedMs(null);
          }
        });
    }, 110);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isSpotlightOpen, spotlightQuery]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSidebarDiskResults(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      vaultService
        .searchMasail(q)
        .then((results) => {
          if (!cancelled) {
            setSidebarDiskResults(results);
          }
        })
        .catch(() => {
          if (!cancelled) setSidebarDiskResults(null);
        });
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery]);

  useEffect(() => {
    if (!isDesktopApp) return;
    fetch('/api/window/state')
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.isMaximized === 'boolean') {
          setIsWindowMaximized(d.isMaximized);
        }
      })
      .catch(() => {});
  }, [isDesktopApp]);

  // Global Keyboard & Navigation Shortcuts:
  // Ctrl+W Close tab | Ctrl+Shift+T Reopen closed tab | Ctrl+1..9 Tab jump | Alt+Shift+Arrows Move tab
  // Esc (when clean) / Mouse4 / Alt+Left -> Navigate Back | Mouse5 / Alt+Right -> Navigate Forward
  const createDraftRef = useRef<() => void>(() => {});
  const closeActiveTabRef = useRef<() => void>(() => {});
  const reopenClosedTabRef = useRef<() => void>(() => {});
  const navigateHistoryRef = useRef<(direction: 'back' | 'forward') => boolean>(() => false);
  const moveActiveTabRef = useRef<(delta: -1 | 1) => void>(() => {});
  const selectTabByShortcutRef = useRef<(tabNum: number) => void>(() => {});

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const ae = document.activeElement as HTMLElement | null;
      const inPlainInput = Boolean(
        ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')
      );
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === 'KeyW' || e.key.toLowerCase() === 'w')) {
        if (activeTab !== 'jami3') return;
        e.preventDefault();
        e.stopPropagation();
        closeActiveTabRef.current();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.shiftKey && (e.code === 'KeyT' || e.key.toLowerCase() === 't')) {
        if (activeTab !== 'jami3') return;
        e.preventDefault();
        e.stopPropagation();
        reopenClosedTabRef.current();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.shiftKey && (e.code === 'PageUp' || e.code === 'PageDown')) {
        if (activeTab !== 'jami3') return;
        e.preventDefault();
        moveActiveTabRef.current(e.code === 'PageUp' ? -1 : 1);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (activeTab !== 'jami3') return;
        e.preventDefault();
        moveActiveTabRef.current(e.key === 'ArrowLeft' ? -1 : 1);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (activeTab !== 'jami3' || inPlainInput) return;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          navigateHistoryRef.current('back');
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          navigateHistoryRef.current('forward');
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        const digitMatch = e.code?.match(/^Digit([1-9])$/) || e.key?.match(/^([1-9])$/);
        if (digitMatch && activeTab === 'jami3') {
          e.preventDefault();
          e.stopPropagation();
          selectTabByShortcutRef.current(Number(digitMatch[1]));
          return;
        }
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'd' || e.code === 'KeyD')) {
        if (activeTab === 'vibevault' || activeTab === 'misc' || inPlainInput) return;
        e.preventDefault();
        createDraftRef.current();
        return;
      }
      const isKKey = e.code === 'KeyK' || e.key.toLowerCase() === 'k' || e.key === 'ن';
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && isKKey) {
        const focusedEl = document.activeElement as HTMLElement | null;
        const insideProseMirror = Boolean(focusedEl?.closest?.('.ProseMirror'));
        if (insideProseMirror && (activeTab === 'jami3' || activeTab === 'misc')) {
          return;
        }
        e.preventDefault();
        setIsSpotlightOpen((prev) => !prev);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === '\\' || e.code === 'Backslash')) {
        e.preventDefault();
        setIsSidebarOpen((prev) => !prev);
        return;
      }
      if (e.key === 'Escape' && isSpotlightOpen) {
        e.preventDefault();
        setIsSpotlightOpen(false);
      }
    };

    const handleEscBackNavigation = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.shiftKey
      ) {
        return;
      }
      if (
        activeTabRef.current !== 'jami3' ||
        isReadingFocusModeRef.current ||
        isSpotlightOpenRef.current ||
        isModalOverlayOpenRef.current
      ) {
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      const tag = activeEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (
        document.querySelector(
          '[data-testid="masala-link-popover"], [data-testid="slash-command-menu"], [data-testid="tab-context-menu"], [data-testid="find-replace-bar"], [data-testid="quran-verse-popover"], [data-testid="date-picker-popover"], [data-testid="paste-link-popover"], [data-testid="timestamp-prompt-modal"], [data-testid="book-toc-menu"], [role="dialog"]'
        )
      ) {
        return;
      }
      if (navigateHistoryRef.current('back')) {
        e.preventDefault();
      }
    };

    const handleMouseNavButtons = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === 'mouseup') {
          navigateHistoryRef.current(e.button === 3 ? 'back' : 'forward');
        }
      }
    };

    const handleExternalLinkClick = (e: MouseEvent) => {
      if (!hostBridge.isDesktopHost()) return;
      const targetEl = e.target as HTMLElement | null;
      const anchor = targetEl?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      // Plain clicks on TipTap inline scholarly-links open the floating card (Ctrl/Cmd+Click opens directly)
      if (anchor.classList.contains('scholarly-link') && !e.ctrlKey && !e.metaKey) {
        return;
      }
      const rawHref = (anchor.getAttribute('href') || '').trim();
      if (!rawHref || rawHref.startsWith('#')) return;
      try {
        const parsed = new URL(rawHref, window.location.href);
        if (
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          parsed.origin !== window.location.origin
        ) {
          e.preventDefault();
          void fileApi.openExternalUrl(parsed.toString());
        }
      } catch {
        // ignore invalid href
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('keydown', handleEscBackNavigation, false);
    window.addEventListener('mouseup', handleMouseNavButtons, true);
    window.addEventListener('auxclick', handleMouseNavButtons, true);
    document.addEventListener('click', handleExternalLinkClick, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('keydown', handleEscBackNavigation, false);
      window.removeEventListener('mouseup', handleMouseNavButtons, true);
      window.removeEventListener('auxclick', handleMouseNavButtons, true);
      document.removeEventListener('click', handleExternalLinkClick, true);
    };
  }, [isSpotlightOpen]);

  // Jami3 Handlers — synchronous LRU hit swaps atomically; cold miss keeps previous paper intact during 90ms grace window
  // Strictly NEVER auto-splits on normal click.
  const handleSelectMasala = useCallback(
    (id: string, options?: { skipHistory?: boolean }) => {
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }
      if (coldSkeletonTimerRef.current !== null) {
        window.clearTimeout(coldSkeletonTimerRef.current);
        coldSkeletonTimerRef.current = null;
      }
      const prevId = currentMasalaIdRef.current;
      if (!options?.skipHistory && prevId && prevId !== id) {
        navHistoryRef.current = recordMasalaNavigation(navHistoryRef.current, prevId, id);
      }
      const cached = masailCacheRef.current.get(id);
      currentMasalaIdRef.current = id;
      setCurrentMasalaId(id);
      setIsWorkbenchOpen(false);
      setIsGraphOpen(false);
      const targetMeta = masailRef.current.find((m) => m.id === id);
      if (!targetMeta || (!targetMeta.isDeleted && !targetMeta.isArchived)) {
        setOpenTabs((prev) => openOrFocusTab(prev, id));
      }
      if (cached && !cached.isSummary) {
        activeFullMasalaRef.current = cached;
        setActiveFullMasala(cached);
        setIsSwitchingMasala(false);
        setShowColdSkeleton(false);
      } else {
        // Kick off fetch immediately on click (deduplicated with pointerDown/hover) without flashing skeleton
        setIsSwitchingMasala(true);
        setShowColdSkeleton(false);
        void hydrateMasalaFromDisk(id);
      }
    },
    [hydrateMasalaFromDisk]
  );

  // Open linked Masala in a new tab (Ctrl+Click on [[...]] chip) and focus it cleanly
  const handleOpenInNewTab = useCallback(
    (id: string) => {
      setOpenTabs((prev) => openOrFocusTab(prev, id));
      setActiveTab('jami3');
      handleSelectMasala(id);
    },
    [handleSelectMasala]
  );

  const handleCloseTab = useCallback(
    (id: string) => {
      const prevTabs = openTabsRef.current;
      const closedIdx = prevTabs.findIndex((t) => t.masalaId === id);
      if (closedIdx !== -1) {
        closedTabsStackRef.current = pushClosedTab(closedTabsStackRef.current, {
          masalaId: id,
          index: closedIdx,
          pinned: prevTabs[closedIdx].pinned,
          closedAt: Date.now(),
        });
        setCanReopenClosedTab(closedTabsStackRef.current.length > 0);
      }
      const { tabs: nextTabs, nextActiveId } = closeTab(prevTabs, id, currentMasalaIdRef.current);
      setOpenTabs(nextTabs);
      if (nextActiveId !== currentMasalaIdRef.current) {
        if (nextActiveId) {
          handleSelectMasala(nextActiveId);
        } else {
          currentMasalaIdRef.current = null;
          setCurrentMasalaId(null);
          activeFullMasalaRef.current = null;
          setActiveFullMasala(null);
        }
      }
    },
    [handleSelectMasala]
  );

  closeActiveTabRef.current = () => {
    if (activeTab !== 'jami3') return;
    const activeId = currentMasalaIdRef.current;
    if (activeId) {
      handleCloseTab(activeId);
    }
  };

  const handleReorderTab = useCallback(
    (sourceId: string, targetId: string, placement: 'before' | 'after') => {
      setOpenTabs((prev) => reorderOpenTab(prev, sourceId, targetId, placement));
    },
    []
  );

  const handleMoveTab = useCallback((id: string, delta: -1 | 1) => {
    setOpenTabs((prev) => moveTabByDelta(prev, id, delta));
  }, []);

  const handleReopenClosedTab = useCallback(() => {
    const validIds = new Set(
      masailRef.current.filter((m) => !m.isDeleted && !m.isArchived).map((m) => m.id)
    );
    const { reopened, restStack, tabs: nextTabs } = popValidClosedTab(
      closedTabsStackRef.current,
      openTabsRef.current,
      validIds
    );
    closedTabsStackRef.current = restStack;
    setCanReopenClosedTab(restStack.length > 0);
    if (!reopened) return;
    setOpenTabs(nextTabs);
    setActiveTab('jami3');
    handleSelectMasala(reopened.masalaId);
  }, [handleSelectMasala]);

  reopenClosedTabRef.current = handleReopenClosedTab;

  moveActiveTabRef.current = (delta: -1 | 1) => {
    if (activeTabRef.current !== 'jami3') return;
    const activeId = currentMasalaIdRef.current;
    if (activeId) {
      handleMoveTab(activeId, delta);
    }
  };

  selectTabByShortcutRef.current = (tabNum: number) => {
    const tabs = openTabsRef.current;
    if (!tabs || tabs.length === 0) return;
    const targetIdx = tabNum === 9 ? tabs.length - 1 : tabNum - 1;
    const target = tabs[targetIdx];
    if (!target) return;
    setActiveTab('jami3');
    handleSelectMasala(target.masalaId);
  };

  navigateHistoryRef.current = (direction: 'back' | 'forward') => {
    if (activeTabRef.current !== 'jami3') return false;
    const validIds = new Set(
      masailRef.current.filter((m) => !m.isDeleted && !m.isArchived).map((m) => m.id)
    );
    const res = stepMasalaNavigation(
      navHistoryRef.current,
      currentMasalaIdRef.current,
      direction,
      validIds
    );
    if (!res.targetId) return false;
    navHistoryRef.current = res.history;
    handleSelectMasala(res.targetId, { skipHistory: true });
    return true;
  };

  const handleCloseOtherTabs = useCallback((keepId: string) => {
    setOpenTabs((prev) => closeOtherTabs(prev, keepId));
    if (currentMasalaIdRef.current !== keepId) {
      handleSelectMasala(keepId);
    }
  }, [handleSelectMasala]);

  const handleTogglePinTab = useCallback((id: string) => {
    setOpenTabs((prev) => togglePinTab(prev, id));
  }, []);

  const handleTabScrollChange = useCallback((masalaId: string, scrollTop: number) => {
    if (!masalaId || !scrollMemoryRef.current) return;
    scrollMemoryRef.current = updateScrollMemoryEntry(scrollMemoryRef.current, masalaId, scrollTop);
    if (scrollMemoryFlushTimerRef.current !== null) {
      window.clearTimeout(scrollMemoryFlushTimerRef.current);
    }
    scrollMemoryFlushTimerRef.current = window.setTimeout(() => {
      scrollMemoryFlushTimerRef.current = null;
      if (scrollMemoryRef.current) {
        savePersistedScrollMemory(scrollMemoryRef.current);
      }
    }, 350);
  }, []);

  useEffect(() => {
    const flushScrollNow = () => {
      if (scrollMemoryFlushTimerRef.current !== null) {
        window.clearTimeout(scrollMemoryFlushTimerRef.current);
        scrollMemoryFlushTimerRef.current = null;
      }
      if (scrollMemoryRef.current) {
        savePersistedScrollMemory(scrollMemoryRef.current);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushScrollNow();
    };
    window.addEventListener('beforeunload', flushScrollNow);
    window.addEventListener('pagehide', flushScrollNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('beforeunload', flushScrollNow);
      window.removeEventListener('pagehide', flushScrollNow);
      document.removeEventListener('visibilitychange', onVisibility);
      flushScrollNow();
    };
  }, []);

  // Opt-In Split View controls
  const handleToggleSplitView = useCallback(() => {
    setIsSplitViewOpen((prev) => {
      if (prev) return false;
      const activeIds = masailRef.current
        .filter((m) => !m.isDeleted && !m.isArchived)
        .map((m) => m.id);
      const nextSecondary = resolveSecondaryMasalaId(
        activeIds,
        currentMasalaIdRef.current,
        secondaryMasalaIdRef.current
      );
      if (nextSecondary) {
        setSecondaryMasalaId(nextSecondary);
      }
      return true;
    });
  }, []);

  const handleOpenInSplitView = useCallback((targetId: string) => {
    if (!targetId) return;
    setActiveTab('jami3');
    setIsWorkbenchOpen(false);
    setSecondaryMasalaId(targetId);
    setIsSplitViewOpen(true);
  }, []);

  const handleSwapSplitPanes = useCallback(() => {
    const swapped = swapSplitPanes(currentMasalaIdRef.current, secondaryMasalaIdRef.current);
    if (swapped.primaryId && swapped.primaryId !== currentMasalaIdRef.current) {
      handleSelectMasala(swapped.primaryId);
    }
    setSecondaryMasalaId(swapped.secondaryId);
  }, [handleSelectMasala]);

  const handleStartSplitResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;

    const onMove = (ev: PointerEvent) => {
      // In RTL flex-row, primary pane sits on the right side
      const primaryPx = rect.right - ev.clientX;
      const pct = (primaryPx / rect.width) * 100;
      setSplitRatio(clampSplitRatio(pct, 25, 75));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }, []);

  // When a 1-click "ربط الآن" unlinked mention converts a source Masala on disk, refresh cache & views
  const handleMentionLinked = useCallback((updatedSourceMasala: Masala) => {
    const sourceMasalaId = updatedSourceMasala?.id;
    if (!sourceMasalaId) return;
    masailCacheRef.current.set(updatedSourceMasala);
    masalaQuickPeekCache.set(sourceMasalaId, updatedSourceMasala);
    const summary = toMasalaSummary(updatedSourceMasala);
    masailRef.current = masailRef.current.map((m) => (m.id === sourceMasalaId ? summary : m));
    setMasail((prev) => prev.map((m) => (m.id === sourceMasalaId ? summary : m)));
    if (currentMasalaIdRef.current === sourceMasalaId) {
      activeFullMasalaRef.current = updatedSourceMasala;
      setActiveFullMasala(updatedSourceMasala);
    }
    if (secondaryMasalaIdRef.current === sourceMasalaId) {
      secondaryFullMasalaRef.current = updatedSourceMasala;
      setSecondaryFullMasala(updatedSourceMasala);
    }
  }, []);

  const handleSelectMasalaFromDrawer = useCallback(
    (id: string) => {
      handleSelectMasala(id);
      setIsWorkbenchOpen(false);
      setIsGraphOpen(false);
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        setIsMasailPanelOpen(false);
        setIsSidebarOpen(false);
      }
    },
    [handleSelectMasala]
  );

  const handleToggleMasailPanel = useCallback(() => {
    setIsMasailPanelOpen((prev) => !prev);
  }, []);

  const handleCloseMasailPanel = useCallback(() => {
    setIsMasailPanelOpen(false);
  }, []);

  const handleOpenSettingsTab = useCallback(() => {
    setActiveTab('settings');
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarOpen((prev) => !prev);
  }, []);

  const handleOpenBulkExport = useCallback(() => {
    setIsBulkExportOpen(true);
  }, []);

  const handleCreateMasala = useCallback(
    async (
      folderId?: string,
      options?: {
        isDraft?: boolean;
        autoPaste?: boolean;
        pastedText?: string;
        asQuote?: boolean;
        customTitle?: string;
      }
    ) => {
      let targetFolderId = folderId || selectedFolderId || null;

      if (options?.isDraft) {
        const { folders: ensuredFolders, draftFolder, changed } = ensureDraftFolder(foldersRef.current);
        if (changed) {
          const prevFolders = foldersRef.current;
          foldersRef.current = ensuredFolders;
          setFolders(ensuredFolders);
          void vaultService.saveFolders(ensuredFolders).catch((err) => {
            console.error('Failed to save draft folder:', err);
            foldersRef.current = prevFolders;
            setFolders(prevFolders);
          });
        }
        targetFolderId = draftFolder.id || DRAFT_FOLDER_ID;
      }

      let clipboardText = options?.pastedText ?? '';
      if (!clipboardText && options?.autoPaste && typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        try {
          clipboardText = (await navigator.clipboard.readText()) || '';
        } catch {
          clipboardText = '';
        }
      }

      const trimmedClip = clipboardText.trim();
      const lines = trimmedClip
        ? trimmedClip
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
        : [];

      const docContent =
        lines.length > 0
          ? options?.asQuote
            ? {
                type: 'doc',
                content: [
                  {
                    type: 'scholarlyQuote',
                    content: lines.map((line) => ({
                      type: 'paragraph',
                      content: [{ type: 'text', text: line }],
                    })),
                  },
                  { type: 'paragraph' },
                ],
              }
            : {
                type: 'doc',
                content: lines.map((line) => ({
                  type: 'paragraph',
                  content: [{ type: 'text', text: line }],
                })),
              }
          : { type: 'doc', content: [{ type: 'paragraph' }] };

      const prefix = (settings.defaultMasalaTitlePrefix || 'مسألة جديدة').trim() || 'مسألة جديدة';
      let nextTitle =
        options?.customTitle?.trim() || getNextDefaultMasalaTitle(masailRef.current, prefix);
      if (!options?.customTitle && options?.isDraft && settings.autoTitleDraftFromText && lines.length > 0) {
        const firstLine = lines[0];
        nextTitle = firstLine.length > 65 ? `${firstLine.slice(0, 65).trim()}…` : firstLine;
      }

      const newMasala: Partial<Masala> = {
        title: nextTitle,
        content: docContent,
        plainText: trimmedClip,
        folderId: targetFolderId,
        tags: [],
        isFavorite: false,
        isArchived: false,
        isDeleted: false,
      };
      const creation = vaultService.saveMasala(newMasala);
      trackVaultWrite(creation);
      const res = await creation;
      if (res.success && res.masala) {
        masailCacheRef.current.set(res.masala);
        activeFullMasalaRef.current = res.masala;
        setActiveFullMasala(res.masala);
        setIsSwitchingMasala(false);
        setShowColdSkeleton(false);
        const summary = toMasalaSummary(res.masala);
        masailRef.current = [summary, ...masailRef.current];
        setMasail((prev) => [summary, ...prev]);
        currentMasalaIdRef.current = res.masala.id;
        setCurrentMasalaId(res.masala.id);
        setOpenTabs((prev) => openOrFocusTab(prev, res.masala!.id));
        setIsWorkbenchOpen(false);
        setActiveTab('jami3');
        if (options?.isDraft) {
          setDraftFocusTrigger((n) => n + 1);
        }
      }
    },
    [selectedFolderId, settings.defaultMasalaTitlePrefix, settings.autoTitleDraftFromText]
  );

  const handleCreateDraftMasala = useCallback(
    async (opts?: { autoPaste?: boolean; pastedText?: string; asQuote?: boolean }) => {
      const autoPastePref =
        opts?.autoPaste !== undefined
          ? opts.autoPaste
          : settings.autoPasteOnDraft !== undefined
            ? settings.autoPasteOnDraft
            : typeof window !== 'undefined' &&
              window.localStorage.getItem('aljami_auto_paste_on_draft') === 'true';
      const asQuotePref =
        opts?.asQuote !== undefined ? opts.asQuote : Boolean(settings.draftPasteAsQuote);
      await handleCreateMasala(undefined, {
        isDraft: true,
        autoPaste: autoPastePref,
        pastedText: opts?.pastedText,
        asQuote: asQuotePref,
      });
    },
    [handleCreateMasala, settings.autoPasteOnDraft, settings.draftPasteAsQuote]
  );

  createDraftRef.current = () => {
    void handleCreateDraftMasala();
  };

  const handleUpdateMasala = useCallback(
    async (
      patch: Partial<Masala>,
      targetId?: string,
      options?: { preserveUpdatedAt?: boolean }
    ) => {
      const id = targetId || currentMasalaIdRef.current;
      if (!id) return;

      // Flush any unsaved typing in the active editor(s) BEFORE archiving/evicting this Masala
      if (patch.isArchived === true && patch.content === undefined) {
        await flushActiveEditorsForMasala(id);
      }

      const cachedFull =
        (activeFullMasalaRef.current?.id === id ? activeFullMasalaRef.current : undefined) ||
        (secondaryFullMasalaRef.current?.id === id ? secondaryFullMasalaRef.current : undefined) ||
        masailCacheRef.current.get(id);
      const summaryBase = masailRef.current.find((m) => m.id === id);
      const base = cachedFull || summaryBase;
      if (!base) return;

      // Snapshot ALL prior UI/cache state BEFORE any optimistic mutation!
      const prevSummary = masailRef.current.find((m) => m.id === id) || null;
      const prevCachedFull = masailCacheRef.current.get(id) || null;
      const prevQuickPeek = masalaQuickPeekCache.get(id) || null;
      const prevActiveFull = activeFullMasalaRef.current;
      const prevSecondaryFull = secondaryFullMasalaRef.current;
      const prevCurrentId = currentMasalaIdRef.current;
      const prevSecondaryId = secondaryMasalaIdRef.current;
      const isMetadataOnlyPatch = patch.content === undefined && patch.draftContent === undefined;
      const isContentPatch = patch.content !== undefined;
      const mutationSeq = (masalaMutationSeqRef.current[id] = (masalaMutationSeqRef.current[id] || 0) + 1);
      const restoredEpochAtStart = restoredEpochByMasalaRef.current[id] || 0;
      const contentSeq = isContentPatch
        ? (contentSaveSeqRef.current[id] = (contentSaveSeqRef.current[id] || 0) + 1)
        : 0;
      let autoNavigatedPrimaryFromId: string | null = null;
      let autoNavigatedSecondaryFromId: string | null = null;

      const preserveUpdatedAt = Boolean(options?.preserveUpdatedAt);
      const nextUpdatedAt = resolveMasalaUpdatedAt(base.updatedAt || base.createdAt, {
        preserveUpdatedAt,
        explicitUpdatedAt: patch.updatedAt,
      });

      const merged = mergeRecordPatch(base, {
        ...patch,
        updatedAt: nextUpdatedAt,
        ...(preserveUpdatedAt
          ? base.lastEditedAt
            ? { lastEditedAt: base.lastEditedAt }
            : {}
          : { lastEditedAt: patch.lastEditedAt || nextUpdatedAt }),
      });
      const isFullRecord =
        patch.content !== undefined || (!merged.isSummary && merged.content !== undefined);
      const mergedFullSnapshot: Masala | null = isFullRecord
        ? { ...merged, isSummary: false }
        : null;

      if (mergedFullSnapshot) {
        masailCacheRef.current.set(mergedFullSnapshot);
        masalaQuickPeekCache.set(id, mergedFullSnapshot);
        if (currentMasalaIdRef.current === id) {
          activeFullMasalaRef.current = mergedFullSnapshot;
          setActiveFullMasala(mergedFullSnapshot);
        }
        if (secondaryMasalaIdRef.current === id) {
          secondaryFullMasalaRef.current = mergedFullSnapshot;
          setSecondaryFullMasala(mergedFullSnapshot);
        }
      } else {
        masalaQuickPeekCache.delete(id);
      }

      const updatedSummary = toMasalaSummary(merged);
      masailRef.current = masailRef.current.map((m) => (m.id === id ? updatedSummary : m));
      setMasail((prev) => prev.map((m) => (m.id === id ? updatedSummary : m)));

      // If the user archived the currently open Masala outside Archive view, move cleanly to the next active Masala
      if (
        patch.isArchived === true &&
        activeViewRef.current !== 'archive' &&
        currentMasalaIdRef.current === id
      ) {
        autoNavigatedPrimaryFromId = id;
        masailCacheRef.current.delete(id);
        activeFullMasalaRef.current = null;
        setActiveFullMasala(null);
        setIsSwitchingMasala(false);
        setShowColdSkeleton(false);
        const next = masailRef.current.find((m) => m.id !== id && !m.isDeleted && !m.isArchived);
        currentMasalaIdRef.current = next ? next.id : null;
        setCurrentMasalaId(next ? next.id : null);
      } else if (
        patch.isArchived === false &&
        activeViewRef.current === 'archive' &&
        currentMasalaIdRef.current === id
      ) {
        autoNavigatedPrimaryFromId = id;
        const nextArchived = masailRef.current.find((m) => m.id !== id && !m.isDeleted && m.isArchived);
        currentMasalaIdRef.current = nextArchived ? nextArchived.id : null;
        setCurrentMasalaId(nextArchived ? nextArchived.id : null);
      }
      const autoPrimaryDestId = autoNavigatedPrimaryFromId ? currentMasalaIdRef.current : null;

      if (patch.isArchived === true && secondaryMasalaIdRef.current === id) {
        autoNavigatedSecondaryFromId = id;
        secondaryFullMasalaRef.current = null;
        setSecondaryFullMasala(null);
        const activeIds = masailRef.current
          .filter((m) => !m.isDeleted && !m.isArchived)
          .map((m) => m.id);
        const nextSecondary = resolveSecondaryMasalaId(
          activeIds,
          currentMasalaIdRef.current,
          null
        );
        secondaryMasalaIdRef.current = nextSecondary;
        setSecondaryMasalaId(nextSecondary);
      }
      const autoSecondaryDestId = autoNavigatedSecondaryFromId ? secondaryMasalaIdRef.current : null;

      // Serialize disk saves per Masala ID so rapid title/tag/body writes NEVER clobber each other
      const prevPromise = saveQueuesRef.current[id] || Promise.resolve();
      const failedEdits = failedEditsRef.current;
      const nextPromise = prevPromise
        .catch(() => undefined)
        .then(() => {
          // Abort stale pre-restore save so it can never overwrite a snapshot just restored from disk.
          if ((restoredEpochByMasalaRef.current[id] || 0) !== restoredEpochAtStart) {
            return { success: true, skippedPreRestore: true } as any;
          }
          const latestFull =
            (activeFullMasalaRef.current?.id === id ? activeFullMasalaRef.current : undefined) ||
            (secondaryFullMasalaRef.current?.id === id ? secondaryFullMasalaRef.current : undefined) ||
            masailCacheRef.current.get(id);
          const payload = resolveMasalaSavePayload({
            id,
            patch,
            merged: mergedFullSnapshot || merged,
            latestFull,
            preserveUpdatedAt,
          });
          return vaultService.saveMasala(payload).then(
            (result) => {
              if ((restoredEpochByMasalaRef.current[id] || 0) === restoredEpochAtStart) {
                if (!payload.isSummary) {
                  failedEdits.delete(id);
                } else if (payload.draftContent !== undefined) {
                  // Only clear draft fields when a summary draft save succeeds; never drop a failed main-body `content` edit!
                  const existingFailed = failedEdits.get(id);
                  if (existingFailed) {
                    const nextFailed: Partial<Masala> = { ...existingFailed };
                    delete nextFailed.draftContent;
                    delete nextFailed.draftPlainText;
                    delete nextFailed.draftWordCount;
                    delete nextFailed.hasDraft;
                    if (Object.keys(nextFailed).length === 0) failedEdits.delete(id);
                    else failedEdits.set(id, nextFailed);
                  }
                }
              }
              return result;
            },
            (error) => {
              // Ignore failures belonging to saves initiated before a disk restore.
              if ((restoredEpochByMasalaRef.current[id] || 0) !== restoredEpochAtStart) {
                throw error;
              }
              // Roll back optimistic metadata UI ONLY if no newer mutation superseded it.
              if (isMetadataOnlyPatch && masalaMutationSeqRef.current[id] === mutationSeq) {
                if (prevCachedFull) masailCacheRef.current.set(prevCachedFull);
                else masailCacheRef.current.delete(id);
                if (prevQuickPeek) masalaQuickPeekCache.set(id, prevQuickPeek);
                else masalaQuickPeekCache.delete(id);
                if (prevSummary) {
                  masailRef.current = masailRef.current.map((m) => (m.id === id ? prevSummary : m));
                  setMasail((prev) => prev.map((m) => (m.id === id ? prevSummary : m)));
                }
                // Only undo navigation if we're still on `id` OR still on the exact auto-archive destination (never hijack user navigation).
                const canRestorePrimary =
                  prevCurrentId === id &&
                  (currentMasalaIdRef.current === id ||
                    (autoNavigatedPrimaryFromId === id && currentMasalaIdRef.current === autoPrimaryDestId));
                if (canRestorePrimary) {
                  currentMasalaIdRef.current = prevCurrentId;
                  setCurrentMasalaId(prevCurrentId);
                  activeFullMasalaRef.current = prevActiveFull;
                  setActiveFullMasala(prevActiveFull);
                }
                const canRestoreSecondary =
                  prevSecondaryId === id &&
                  (secondaryMasalaIdRef.current === id ||
                    (autoNavigatedSecondaryFromId === id && secondaryMasalaIdRef.current === autoSecondaryDestId));
                if (canRestoreSecondary) {
                  secondaryMasalaIdRef.current = prevSecondaryId;
                  setSecondaryMasalaId(prevSecondaryId);
                  secondaryFullMasalaRef.current = prevSecondaryFull;
                  setSecondaryFullMasala(prevSecondaryFull);
                }
              }
              // Keep the captured edit, never read a different tab's editor on retry.
              if (patch.content !== undefined || patch.draftContent !== undefined) {
                failedEdits.set(id, { ...failedEdits.get(id), ...patch });
              }
              throw error;
            }
          );
        });
      saveQueuesRef.current[id] = nextPromise;
      const trackedQueueWrite = nextPromise.catch((err) => {
        if ((restoredEpochByMasalaRef.current[id] || 0) !== restoredEpochAtStart) {
          return undefined;
        }
        const queued = saveQueuesRef.current[id];
        // A failed content patch may ONLY be superseded by a newer CONTENT patch (never a metadata-only patch).
        const hasNewerMatchingWrite = isContentPatch
          ? contentSaveSeqRef.current[id] > contentSeq
          : !isMetadataOnlyPatch
            ? false
            : masalaMutationSeqRef.current[id] > mutationSeq;
        if (hasNewerMatchingWrite && queued && queued !== nextPromise) {
          return queued;
        }
        throw err;
      });
      trackVaultWrite(trackedQueueWrite);
      try {
        await nextPromise;
      } finally {
        if (saveQueuesRef.current[id] === nextPromise) {
          delete saveQueuesRef.current[id];
        }
      }
    },
    [flushActiveEditorsForMasala]
  );

  const handleReplaceMasalaFromDisk = useCallback((restored: Masala) => {
    const id = restored.id;
    // Advance restore epoch & mutation seq so any in-flight pre-restore save aborts instead of overwriting disk or rolling back UI.
    restoredEpochByMasalaRef.current[id] = (restoredEpochByMasalaRef.current[id] || 0) + 1;
    masalaMutationSeqRef.current[id] = (masalaMutationSeqRef.current[id] || 0) + 1;
    contentSaveSeqRef.current[id] = (contentSaveSeqRef.current[id] || 0) + 1;
    const fullRestored: Masala = { ...restored, isSummary: false };
    failedEditsRef.current.delete(id);
    masailCacheRef.current.set(fullRestored);
    masalaQuickPeekCache.set(id, fullRestored);
    if (currentMasalaIdRef.current === id) {
      activeFullMasalaRef.current = fullRestored;
      setActiveFullMasala(fullRestored);
    }
    if (secondaryMasalaIdRef.current === id) {
      secondaryFullMasalaRef.current = fullRestored;
      setSecondaryFullMasala(fullRestored);
    }
    const summary = toMasalaSummary(fullRestored);
    masailRef.current = masailRef.current.map((m) => (m.id === id ? summary : m));
    setMasail((prev) => prev.map((m) => (m.id === id ? summary : m)));

    // Reconcile open view if restored snapshot flipped archive or trash state.
    if (
      (fullRestored.isDeleted && activeViewRef.current !== 'trash') ||
      (fullRestored.isArchived && activeViewRef.current !== 'archive' && !fullRestored.isDeleted)
    ) {
      if (currentMasalaIdRef.current === id) {
        const next = masailRef.current.find((m) => m.id !== id && !m.isDeleted && !m.isArchived);
        currentMasalaIdRef.current = next ? next.id : null;
        setCurrentMasalaId(next ? next.id : null);
        activeFullMasalaRef.current = null;
        setActiveFullMasala(null);
      }
      if (secondaryMasalaIdRef.current === id) {
        secondaryFullMasalaRef.current = null;
        setSecondaryFullMasala(null);
        const activeIds = masailRef.current
          .filter((m) => !m.isDeleted && !m.isArchived)
          .map((m) => m.id);
        const nextSec = resolveSecondaryMasalaId(activeIds, currentMasalaIdRef.current, null);
        secondaryMasalaIdRef.current = nextSec;
        setSecondaryMasalaId(nextSec);
      }
    }
  }, []);

  useEffect(() => {
    const retryFailedEdits = (event: Event) => {
      const detail = (event as CustomEvent<CloseFlushDetail>).detail;
      detail?.retries.push(async () => {
        const retries = [];
        for (const [id, patch] of failedEditsRef.current) {
          if (!masailRef.current.some(m => m.id === id && !m.isDeleted)) continue;
          retries.push(handleUpdateMasala(patch, id, { preserveUpdatedAt: true }));
        }
        await Promise.all(retries);
      });
    };
    window.addEventListener('jami-flush-before-close', retryFailedEdits);
    return () => window.removeEventListener('jami-flush-before-close', retryFailedEdits);
  }, [handleUpdateMasala]);

  const handleToggleFavoriteFromDrawer = useCallback(
    (id: string, nextFav: boolean) => {
      void handleUpdateMasala({ isFavorite: nextFav }, id, { preserveUpdatedAt: true }).catch((err) => {
        console.error('Failed to toggle favorite:', err);
      });
    },
    [handleUpdateMasala]
  );

  const handleToggleFinishedFromDrawer = useCallback(
    (id: string, nextFinished: boolean) => {
      void handleUpdateMasala({ isFinished: nextFinished }, id, { preserveUpdatedAt: true }).catch((err) => {
        console.error('Failed to toggle finished:', err);
      });
    },
    [handleUpdateMasala]
  );

  const handleDeleteMasala = useCallback(
    async (id: string, permanent?: boolean) => {
      // Flush any unsaved edits before moving to Trash so restoring from Trash preserves latest work
      if (!permanent) {
        await flushActiveEditorsForMasala(id);
      }
      const res = await vaultService.deleteMasala(id, !!permanent);
      if (res.success) failedEditsRef.current.delete(id);
      if (permanent && res.success) {
        masailCacheRef.current.delete(id);
        masalaQuickPeekCache.delete(id);
        masailRef.current = masailRef.current.filter((m) => m.id !== id);
        setMasail((prev) => prev.filter((m) => m.id !== id));
        if (currentMasalaIdRef.current === id) {
          activeFullMasalaRef.current = null;
          setActiveFullMasala(null);
          setIsSwitchingMasala(false);
          setShowColdSkeleton(false);
          const next = masailRef.current.find((m) => m.id !== id && m.isDeleted);
          currentMasalaIdRef.current = next ? next.id : null;
          setCurrentMasalaId(next ? next.id : null);
        }
        if (secondaryMasalaIdRef.current === id) {
          secondaryFullMasalaRef.current = null;
          setSecondaryFullMasala(null);
          const activeIds = masailRef.current
            .filter((m) => !m.isDeleted && !m.isArchived)
            .map((m) => m.id);
          const nextSecondary = resolveSecondaryMasalaId(
            activeIds,
            currentMasalaIdRef.current,
            null
          );
          secondaryMasalaIdRef.current = nextSecondary;
          setSecondaryMasalaId(nextSecondary);
        }
      } else if (res.success && res.masala) {
        masailCacheRef.current.delete(id);
        masalaQuickPeekCache.delete(id);
        const summary = toMasalaSummary(res.masala);
        masailRef.current = masailRef.current.map((m) => (m.id === id ? summary : m));
        setMasail((prev) => prev.map((m) => (m.id === id ? summary : m)));
        if (currentMasalaIdRef.current === id) {
          activeFullMasalaRef.current = null;
          setActiveFullMasala(null);
          setIsSwitchingMasala(false);
          setShowColdSkeleton(false);
          const next = masailRef.current.find((m) => m.id !== id && !m.isDeleted && !m.isArchived);
          currentMasalaIdRef.current = next ? next.id : null;
          setCurrentMasalaId(next ? next.id : null);
        }
        if (secondaryMasalaIdRef.current === id) {
          secondaryFullMasalaRef.current = null;
          setSecondaryFullMasala(null);
          const activeIds = masailRef.current
            .filter((m) => !m.isDeleted && !m.isArchived)
            .map((m) => m.id);
          const nextSecondary = resolveSecondaryMasalaId(
            activeIds,
            currentMasalaIdRef.current,
            null
          );
          secondaryMasalaIdRef.current = nextSecondary;
          setSecondaryMasalaId(nextSecondary);
        }
      }
    },
    [flushActiveEditorsForMasala]
  );

  const handleRestoreMasala = useCallback(async (id: string) => {
    const res = await vaultService.restoreMasala(id);
    if (res.success && res.masala) {
      masailCacheRef.current.set(res.masala);
      const summary = toMasalaSummary(res.masala);
      masailRef.current = masailRef.current.map((m) => (m.id === id ? summary : m));
      setMasail((prev) => prev.map((m) => (m.id === id ? summary : m)));
    }
  }, []);

  const handlePermanentDeleteMasala = useCallback(async (id: string) => {
    await handleDeleteMasala(id, true);
  }, [handleDeleteMasala]);

  // Folder Handlers (read from foldersRef so rapid calls never overwrite with stale React state)
  const handleCreateFolder = useCallback(async (name: string, parentId?: string | null, color?: string) => {
    const cur = foldersRef.current;
    const newFolder: Folder = {
      id: `f_${Date.now()}`,
      name,
      parentId: parentId || null,
      color: color || 'amber',
      order: cur.length + 1,
      createdAt: new Date().toISOString(),
    };
    const prev = foldersRef.current;
    const fSeq = (foldersMutationSeqRef.current += 1);
    const updated = [...cur, newFolder];
    foldersRef.current = updated;
    setFolders(updated);
    try {
      await vaultService.saveFolders(updated);
    } catch (err) {
      if (foldersMutationSeqRef.current === fSeq) {
        foldersRef.current = prev;
        setFolders(prev);
      }
      console.error('Failed to save folders:', err);
    }
  }, []);

  const handleUpdateFolder = useCallback(async (id: string, patch: Partial<Folder>) => {
    const prev = foldersRef.current;
    const fSeq = (foldersMutationSeqRef.current += 1);
    const updated = prev.map((f) => (f.id === id ? { ...f, ...patch } : f));
    foldersRef.current = updated;
    setFolders(updated);
    try {
      await vaultService.saveFolders(updated);
    } catch (err) {
      if (foldersMutationSeqRef.current === fSeq) {
        foldersRef.current = prev;
        setFolders(prev);
      }
      console.error('Failed to save folders:', err);
    }
  }, []);

  const handleRenameFolder = useCallback(async (id: string, newName: string) => {
    const prev = foldersRef.current;
    const fSeq = (foldersMutationSeqRef.current += 1);
    const updated = prev.map((f) => (f.id === id ? { ...f, name: newName } : f));
    foldersRef.current = updated;
    setFolders(updated);
    try {
      await vaultService.saveFolders(updated);
    } catch (err) {
      if (foldersMutationSeqRef.current === fSeq) {
        foldersRef.current = prev;
        setFolders(prev);
      }
      console.error('Failed to save folders:', err);
    }
  }, []);

  const handleReorderFolders = useCallback(async (newFolders: Folder[]) => {
    const prev = foldersRef.current;
    const fSeq = (foldersMutationSeqRef.current += 1);
    foldersRef.current = newFolders;
    setFolders(newFolders);
    try {
      await vaultService.saveFolders(newFolders);
    } catch (err) {
      if (foldersMutationSeqRef.current === fSeq) {
        foldersRef.current = prev;
        setFolders(prev);
      }
      console.error('Failed to save folders:', err);
    }
  }, []);

  const handleDeleteFolder = useCallback(async (id: string) => {
    const curFolders = foldersRef.current;
    const fSeq = (foldersMutationSeqRef.current += 1);
    const toDeleteIds = new Set<string>([id]);
    let added = true;
    while (added) {
      added = false;
      curFolders.forEach((f) => {
        if (f.parentId && toDeleteIds.has(f.parentId) && !toDeleteIds.has(f.id)) {
          toDeleteIds.add(f.id);
          added = true;
        }
      });
    }

    const updatedFolders = curFolders.filter((f) => !toDeleteIds.has(f.id));
    foldersRef.current = updatedFolders;
    setFolders(updatedFolders);
    try {
      await vaultService.saveFolders(updatedFolders);
    } catch (err) {
      if (foldersMutationSeqRef.current === fSeq) {
        foldersRef.current = curFolders;
        setFolders(curFolders);
      }
      console.error('Failed to save folders after delete:', err);
      return;
    }

    masailRef.current = masailRef.current.map((m) => {
      const nextPrimary = m.folderId && toDeleteIds.has(m.folderId) ? null : m.folderId;
      const hasSecondaryDeleted = Array.isArray(m.secondaryFolderIds) && m.secondaryFolderIds.some((id) => toDeleteIds.has(id));
      if (nextPrimary === m.folderId && !hasSecondaryDeleted) return m;
      return {
        ...m,
        folderId: nextPrimary,
        ...(Array.isArray(m.secondaryFolderIds)
          ? { secondaryFolderIds: m.secondaryFolderIds.filter((id) => !toDeleteIds.has(id)) }
          : {}),
      };
    });
    setMasail((prev) =>
      prev.map((m) => {
        const nextPrimary = m.folderId && toDeleteIds.has(m.folderId) ? null : m.folderId;
        const hasSecondaryDeleted = Array.isArray(m.secondaryFolderIds) && m.secondaryFolderIds.some((id) => toDeleteIds.has(id));
        if (nextPrimary === m.folderId && !hasSecondaryDeleted) return m;
        return {
          ...m,
          folderId: nextPrimary,
          ...(Array.isArray(m.secondaryFolderIds)
            ? { secondaryFolderIds: m.secondaryFolderIds.filter((id) => !toDeleteIds.has(id)) }
            : {}),
        };
      })
    );

    if (selectedFolderId && toDeleteIds.has(selectedFolderId)) {
      setSelectedFolderId(null);
      setActiveView('all');
    }
  }, [folders, selectedFolderId]);

  const handleMoveMasalaToFolder = useCallback(async (masalaId: string, folderId: string | null) => {
    const existing = masailRef.current.find((m) => m.id === masalaId);
    const cleanedSecondary = Array.isArray(existing?.secondaryFolderIds)
      ? existing!.secondaryFolderIds.filter((id) => id && id !== folderId)
      : undefined;
    await handleUpdateMasala(
      {
        folderId,
        ...(cleanedSecondary !== undefined ? { secondaryFolderIds: cleanedSecondary } : {}),
      },
      masalaId,
      { preserveUpdatedAt: true }
    );
  }, [handleUpdateMasala]);

  const handleToggleMasalaSecondaryFolder = useCallback(async (masalaId: string, targetFolderId: string) => {
    const existing = masailRef.current.find((m) => m.id === masalaId);
    if (!existing) return;
    const nextSecondary = toggleMasalaSecondaryFolder(existing, targetFolderId);
    await handleUpdateMasala({ secondaryFolderIds: nextSecondary }, masalaId, { preserveUpdatedAt: true });
  }, [handleUpdateMasala]);

  const handleSelectView = useCallback((view: SidebarView, folderId?: string | null, tag?: string | null) => {
    setActiveView(view);
    setSelectedFolderId(folderId || null);
    setSelectedTag(tag || null);
    setIsWorkbenchOpen(false);
    setIsGraphOpen(false);
    if (settings.autoOpenDrawerOnFolderClick !== false) {
      setIsMasailPanelOpen(true);
    }
  }, [settings.autoOpenDrawerOnFolderClick]);

  const handleSidebarSearchChange = useCallback((q: string) => {
    setSearchQuery(q);
    if (q.trim().length > 0) {
      setIsMasailPanelOpen(true);
    }
  }, []);

  const persistSettingsSequentially = useCallback((nextSettings: AppSettings) => {
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    saveCachedSettingsToStorage(nextSettings);
    if (!settingsHydratedRef.current) {
      settingsDirtyBeforeHydrationRef.current = true;
    }
    hasPendingSettingsSaveRef.current = true;

    const job = settingsSaveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await vaultService.saveSettings(nextSettings, { keepalive: true });
          if (settingsRef.current === nextSettings) {
            hasPendingSettingsSaveRef.current = false;
          }
        } catch (err) {
          // Keep hasPendingSettingsSaveRef = true so unload/next flush retries instead of dropping settings.
          console.error('Failed to persist settings to vault disk:', err);
        }
      });

    settingsSaveQueueRef.current = job;
    return job;
  }, []);

  // Gate desktop shutdown on pending/failed settings saves so settings changes aren't dropped silently.
  useEffect(() => {
    const onFlushSettings = (event: Event) => {
      const detail = (event as CustomEvent<CloseFlushDetail>).detail;
      if (!detail) return;
      detail.promises.push(settingsSaveQueueRef.current);
      detail.checks.push(() => !hasPendingSettingsSaveRef.current);
      detail.retries.push(async () => {
        if (!hasPendingSettingsSaveRef.current) return;
        await vaultService.saveSettings(settingsRef.current, { keepalive: true });
        hasPendingSettingsSaveRef.current = false;
      });
    };
    window.addEventListener('jami-flush-before-close', onFlushSettings);
    return () => window.removeEventListener('jami-flush-before-close', onFlushSettings);
  }, []);

  const handleSaveSettings = useCallback(
    async (newSettings: AppSettings) => {
      const sanitized = mergeAppSettings(DEFAULT_SETTINGS, newSettings, DEFAULT_SETTINGS);
      await persistSettingsSequentially(sanitized);
    },
    [persistSettingsSequentially]
  );

  const handleUpdateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const next = mergeAppSettings(settingsRef.current, patch, DEFAULT_SETTINGS);
      await persistSettingsSequentially(next);
    },
    [persistSettingsSequentially]
  );

  const handleStartSidebarResize = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = settingsRef.current.sidebarWidth ?? 320;
      let latestWidth = startWidth;

      const computeWidth = (clientX: number) =>
        Math.max(220, Math.min(540, Math.round(startWidth + (startX - clientX))));

      setIsResizingSidebar(true);
      setLiveSidebarWidth(startWidth);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev: PointerEvent) => {
        latestWidth = computeWidth(ev.clientX);
        setLiveSidebarWidth(latestWidth);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        setIsResizingSidebar(false);
        setLiveSidebarWidth(null);
        if (latestWidth !== (settingsRef.current.sidebarWidth ?? 320)) {
          void handleUpdateSettings({ sidebarWidth: latestWidth });
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [handleUpdateSettings]
  );

  const handleResetSidebarResize = useCallback(() => {
    setLiveSidebarWidth(null);
    setIsResizingSidebar(false);
    void handleUpdateSettings({ sidebarWidth: 320 });
  }, [handleUpdateSettings]);

  const handleReorderMasail = useCallback(
    (scopeKey: string, orderedIds: string[]) => {
      const prevMap = settingsRef.current.masailManualOrder || {};
      void handleUpdateSettings({
        masailDrawerSortBy: 'manual',
        masailManualOrder: {
          ...prevMap,
          [scopeKey]: orderedIds,
        },
      });
    },
    [handleUpdateSettings]
  );

  const handleChangeDrawerSortBy = useCallback(
    (nextSortBy: MasalaSortMode) => {
      void handleUpdateSettings({ masailDrawerSortBy: nextSortBy });
    },
    [handleUpdateSettings]
  );

  const activeWorkbenchConfig = React.useMemo(
    () => sanitizeWorkbenchConfig(settings.workbench),
    [settings.workbench]
  );

  const handleUpdateWorkbenchConfig = useCallback(
    (nextConfig: WorkbenchConfig) => {
      void handleUpdateSettings({ workbench: sanitizeWorkbenchConfig(nextConfig) });
    },
    [handleUpdateSettings]
  );

  const handleToggleMasalaInWorkbench = useCallback(
    (masalaId: string) => {
      const current = sanitizeWorkbenchConfig(settingsRef.current.workbench);
      const exists = current.entries.some((e) => e.masalaId === masalaId);
      const next = exists
        ? removeMasalaFromWorkbench(current, masalaId)
        : addMasalaToWorkbench(current, masalaId);
      void handleUpdateSettings({ workbench: next });
    },
    [handleUpdateSettings]
  );

  const handleOpenWorkbench = useCallback(() => {
    setActiveTab('jami3');
    setIsGraphOpen(false);
    setIsWorkbenchOpen(true);
    setIsMasailPanelOpen(false);
  }, []);

  const handleToggleGraph = useCallback(() => {
    setActiveTab('jami3');
    setIsGraphOpen((prev) => {
      const next = !prev;
      if (next) {
        setIsWorkbenchOpen(false);
        setIsMasailPanelOpen(false);
      }
      return next;
    });
  }, []);

  const currentSummary = masail.find((m) => m.id === currentMasalaId);
  const editorMasala =
    activeFullMasala &&
    (activeFullMasala.id === currentMasalaId || (isSwitchingMasala && !showColdSkeleton))
      ? activeFullMasala
      : currentSummary || null;

  const secondarySummary = masail.find((m) => m.id === secondaryMasalaId && !m.isDeleted && !m.isArchived);
  const secondaryEditorMasala =
    secondaryFullMasala && secondaryFullMasala.id === secondaryMasalaId
      ? secondaryFullMasala
      : secondarySummary || null;
  // Guard against simultaneous dual-editing of the exact same Masala ID in both panes
  const effectiveSecondaryReadOnly =
    secondaryReadOnly || (Boolean(secondaryMasalaId) && secondaryMasalaId === currentMasalaId);

  const spotlightMatches = React.useMemo(() => {
    if (spotlightDiskResults !== null) {
      return spotlightDiskResults
        .filter((m) => !m.isDeleted && !m.isArchived)
        .slice(0, 6);
    }
    const q = spotlightQuery.trim().toLowerCase();
    return masail
      .filter(
        (m) =>
          !m.isDeleted &&
          !m.isArchived &&
          (!q ||
            m.title.toLowerCase().includes(q) ||
            (m.plainText || '').toLowerCase().includes(q) ||
            (m.tags || []).some((t) => t.toLowerCase().includes(q)))
      )
      .slice(0, 6);
  }, [spotlightDiskResults, spotlightQuery, masail]);

  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden bg-[#121212] text-slate-100 ${
        settings.lowRamMode ? 'low-ram-mode' : ''
      }`}
      style={{
        fontFamily: settings.fontFamily || 'Amiri',
      }}
      dir="rtl"
    >
      {/* ------------------------------------------------------------- */}
      {/* 1. MASTER UNIFIED HEADER / APP SWITCHER                       */}
      {/* ------------------------------------------------------------- */}
      {!(activeTab === 'jami3' && isReadingFocusMode) && settings.headerDensity !== 'hidden' && (
      <header
        id="app-top-header"
        data-tauri-drag-region
        onMouseDown={(e) => {
          if (!isDesktopApp || e.button !== 0 || e.detail > 1) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, a, input, select, textarea, [role="tab"], [data-no-drag]')) {
            return;
          }
          void fetch('/api/window/start-dragging', { method: 'POST' });
        }}
        onDoubleClick={(e) => {
          if (!isDesktopApp) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, a, input, select, textarea, [role="tab"], [data-no-drag]')) {
            return;
          }
          void fetch('/api/window/toggle-maximize', { method: 'POST' })
            .then((r) => r.json())
            .then((d) => {
              if (typeof d?.isMaximized === 'boolean') setIsWindowMaximized(d.isMaximized);
            })
            .catch(() => {});
        }}
        className={`${
          settings.headerDensity === 'compact' ? 'h-10' : 'h-11'
        } bg-[#171614] ${
          activeTab === 'jami3' && settings.showOpenTabsBar !== false && openTabs.length > 0
            ? 'border-b border-white/[0.04]'
            : 'border-b border-stone-800/90'
        } pl-2.5 sm:pl-3.5 ${
          isDesktopApp ? 'pr-0' : 'pr-2.5 sm:pr-3.5'
        } flex items-center justify-between gap-2 z-30 shrink-0 select-none`}
      >
        {/* Right (RTL Start): Window Caption Controls + Settings + Brand Icon + Unified App Tabs Switcher */}
        <div className="flex items-center h-full gap-1.5 shrink-0">
          {isDesktopApp && (
            <div
              dir="ltr"
              data-no-drag
              className="flex items-center h-full ml-0.5 border-l border-white/[0.08]"
            >
              <button
                type="button"
                id="window-minimize-btn"
                aria-label="تصغير النافذة"
                title="تصغير"
                onClick={() => void fetch('/api/window/minimize', { method: 'POST' })}
                className="h-full w-10 inline-flex items-center justify-center text-stone-400 hover:text-white hover:bg-white/[0.10] transition-colors cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                id="window-maximize-btn"
                aria-label={isWindowMaximized ? 'استعادة حجم النافذة' : 'تكبير النافذة'}
                title={isWindowMaximized ? 'استعادة الحجم' : 'تكبير'}
                onClick={() =>
                  void fetch('/api/window/toggle-maximize', { method: 'POST' })
                    .then((r) => r.json())
                    .then((d) => {
                      if (typeof d?.isMaximized === 'boolean') setIsWindowMaximized(d.isMaximized);
                    })
                    .catch(() => {})
                }
                className="h-full w-10 inline-flex items-center justify-center text-stone-400 hover:text-white hover:bg-white/[0.10] transition-colors cursor-pointer"
              >
                <Square className="w-3 h-3" />
              </button>
              <button
                type="button"
                id="window-close-btn"
                aria-label="إغلاق التطبيق"
                title="إغلاق"
                onClick={() => void fetch('/api/window/close', { method: 'POST' })}
                className="h-full w-11 inline-flex items-center justify-center text-stone-400 hover:text-white hover:bg-rose-600 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            id="header-settings-btn"
            type="button"
            data-no-drag
            onClick={() => setActiveTab(activeTab === 'settings' ? 'jami3' : 'settings')}
            aria-label="الإعدادات الشاملة"
            className={`h-8 w-8 rounded-lg flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-white/[0.14] text-amber-400'
                : 'text-stone-400 hover:text-white hover:bg-white/[0.08]'
            }`}
            title="الإعدادات الشاملة"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('jami3')}
            className="flex items-center cursor-pointer shrink-0 group focus:outline-none"
            title="جامع المسائل وحافظ الصحابة"
          >
            <div className="w-7 h-7 rounded-lg bg-gradient-to-b from-amber-500 to-amber-700 ring-1 ring-inset ring-amber-300/30 flex items-center justify-center font-serif text-white font-bold text-sm shadow-xs group-hover:from-amber-400 group-hover:to-amber-600 transition-colors">
              ج
            </div>
          </button>

          {/* Unified Architectural Tab Switcher — Directly Drag-and-Drop Reorderable */}
          <nav
            id="main-header-tabs-nav"
            aria-label="التنقل الرئيسي"
            className="flex items-center gap-0.5 p-0.5 bg-white/[0.04] rounded-xl border border-white/[0.07] overflow-x-auto max-w-full"
          >
            {sanitizeMainTabOrder(settings.mainTabOrder)
              .filter((tabId) => {
                if (tabId === 'hadith') return settings.showHadithTab !== false;
                if (tabId === 'quran') return settings.showQuranTab !== false;
                if (tabId === 'tilawa') return settings.showTilawaTab !== false;
                if (tabId === 'sahabah') return settings.showSahabahTab !== false;
                if (tabId === 'bookmarks') return settings.showBookmarksTab !== false;
                if (tabId === 'vibevault') return settings.showVibeVaultTab !== false;
                if (tabId === 'misc') return settings.showMiscTab !== false;
                return true;
              })
              .map((tabId) => {
                const isActive = activeTab === tabId;
                const isDragging = draggedHeaderTabId === tabId;
                const isDropHere =
                  headerTabDropTarget?.tabId === tabId &&
                  draggedHeaderTabId !== null &&
                  draggedHeaderTabId !== tabId;

                const meta: Record<
                  MainTabId,
                  {
                    label: string;
                    title?: string;
                    icon: React.ComponentType<{ className?: string }>;
                    ltrLabel?: boolean;
                    accentBlue?: boolean;
                  }
                > = {
                  jami3: {
                    label: 'المسائل',
                    title: 'جامع المسائل (اسحب لإعادة الترتيب)',
                    icon: BookOpen,
                  },
                  hadith: {
                    label: 'أحاديث',
                    title: 'الحديث والتخريج — بحث الكتب التسعة والأسانيد والتراجم (اسحب لإعادة الترتيب)',
                    icon: ScrollText,
                  },
                  quran: {
                    label: 'التدبر',
                    title: 'تدبر القرآن الكريم — المصحف الشريف ومحرر التدبر (اسحب لإعادة الترتيب)',
                    icon: BookOpenCheck,
                  },
                  tilawa: {
                    label: 'تلاوة',
                    title: 'تلاوة (Tilawa) — الخط الزمني لمقاطع الحفظ ودمج القراء (اسحب لإعادة الترتيب)',
                    icon: Headphones,
                  },
                  sahabah: {
                    label: 'الصحابة',
                    title: 'حافظ الصحابة (اسحب لإعادة الترتيب)',
                    icon: Award,
                  },
                  bookmarks: {
                    label: 'المكتبة',
                    title: 'المكتبة والفواصل (اسحب لإعادة الترتيب)',
                    icon: Bookmark,
                  },
                  vibevault: {
                    label: 'Code',
                    title: 'Code (VibeVault) — تتبع نسخ الأكواد ومقارنة الفروقات والمقتطفات (اسحب لإعادة الترتيب)',
                    icon: Code2,
                    ltrLabel: true,
                    accentBlue: true,
                  },
                  misc: {
                    label: 'Misc',
                    title: 'Misc — التقويم الهجري والميلادي والعدّادات والمسودة السريعة (اسحب لإعادة الترتيب)',
                    icon: CalendarDays,
                    ltrLabel: true,
                  },
                };

                const tab = meta[tabId];
                const Icon = tab.icon;

                return (
                  <button
                    key={tabId}
                    id={`header-tab-${tabId}`}
                    data-tab-id={tabId}
                    type="button"
                    draggable
                    onClick={() => setActiveTab(tabId)}
                    onDragStart={(e) => {
                      setDraggedHeaderTabId(tabId);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', tabId);
                    }}
                    onDragOver={(e) => {
                      if (!draggedHeaderTabId || draggedHeaderTabId === tabId) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      const rect = e.currentTarget.getBoundingClientRect();
                      const midX = rect.left + rect.width / 2;
                      // In RTL layout, right half is "before" and left half is "after"
                      const placement: 'before' | 'after' = e.clientX >= midX ? 'before' : 'after';
                      setHeaderTabDropTarget((prev) =>
                        prev?.tabId === tabId && prev.placement === placement
                          ? prev
                          : { tabId, placement }
                      );
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                        setHeaderTabDropTarget((prev) => (prev?.tabId === tabId ? null : prev));
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const sourceId =
                        draggedHeaderTabId ||
                        (e.dataTransfer.getData('text/plain') as MainTabId | '');
                      const placement =
                        headerTabDropTarget?.tabId === tabId
                          ? headerTabDropTarget.placement
                          : 'before';
                      setDraggedHeaderTabId(null);
                      setHeaderTabDropTarget(null);
                      if (!sourceId || sourceId === tabId) return;
                      const currentOrder = sanitizeMainTabOrder(settings.mainTabOrder);
                      const nextOrder = reorderMainTabs(
                        currentOrder,
                        sourceId as MainTabId,
                        tabId,
                        placement
                      );
                      handleUpdateSettings({ mainTabOrder: nextOrder });
                    }}
                    onDragEnd={() => {
                      setDraggedHeaderTabId(null);
                      setHeaderTabDropTarget(null);
                    }}
                    aria-current={isActive ? 'page' : undefined}
                    title={tab.title}
                    className={`relative flex items-center gap-1 px-2 h-8 rounded-[9px] text-[11.5px] font-semibold transition-[background-color,color,opacity] duration-150 whitespace-nowrap shrink-0 cursor-pointer select-none ${
                      isDragging ? 'opacity-45' : 'opacity-100'
                    } ${
                      isActive
                        ? tab.accentBlue
                          ? 'bg-[#388bfd]/20 text-white shadow-[inset_0_1px_0_rgba(56,139,253,0.3)]'
                          : 'bg-white/[0.12] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'text-stone-400 hover:text-stone-100 hover:bg-white/[0.05]'
                    }`}
                  >
                    {/* Crisp Visual Drop Indicator Bar (RTL-aware) */}
                    {isDropHere && headerTabDropTarget?.placement === 'before' && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute right-0 top-1 bottom-1 w-[2.5px] rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]"
                      />
                    )}
                    {isDropHere && headerTabDropTarget?.placement === 'after' && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute left-0 top-1 bottom-1 w-[2.5px] rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]"
                      />
                    )}

                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isActive
                          ? tab.accentBlue
                            ? 'text-[#58a6ff]'
                            : 'text-amber-400'
                          : 'text-stone-500'
                      }`}
                    />
                    <span dir={tab.ltrLabel ? 'ltr' : undefined}>{tab.label}</span>
                    {tabId === 'misc' && dueRemindersCount > 0 && (
                      <span
                        data-testid="misc-reminders-badge"
                        title={`${dueRemindersCount} تذكير تقويم بحاجة للمراجعة`}
                        className="min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-stone-950 font-mono text-[9.5px] font-extrabold inline-flex items-center justify-center leading-none"
                      >
                        {dueRemindersCount}
                      </span>
                    )}
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className={`absolute bottom-0 inset-x-3 h-[2px] rounded-full ${
                          tab.accentBlue ? 'bg-[#388bfd]' : 'bg-amber-400/90'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
          </nav>
        </div>

        <div className="flex-1" />
      </header>
      )}

      {/* 1b. OPEN MASA'IL TABS ROW (One layer below top bar, blended obsidian -> paper bridge) */}
      {activeTab === 'jami3' &&
        !isReadingFocusMode &&
        settings.showOpenTabsBar !== false &&
        openTabs.length > 0 && (
          <OpenTabsBar
            tabs={openTabs}
            activeMasalaId={currentMasalaId}
            masail={masail}
            canReopenClosedTab={canReopenClosedTab}
            onSelectTab={handleSelectMasala}
            onCloseTab={handleCloseTab}
            onCloseOtherTabs={handleCloseOtherTabs}
            onTogglePinTab={handleTogglePinTab}
            onOpenInSplitView={handleOpenInSplitView}
            onReorderTab={handleReorderTab}
            onMoveTab={handleMoveTab}
            onReopenClosedTab={handleReopenClosedTab}
          />
        )}

      {/* ------------------------------------------------------------- */}
      {/* 2. MAIN ACTIVE VIEWPORT (Unmount inactive tabs to save RAM)   */}
      {/* ------------------------------------------------------------- */}
      <main className="flex-1 flex overflow-hidden relative">
        {/* VIEW 1: جامع المسائل */}
        {activeTab === 'jami3' && (
          <section className="flex-1 flex overflow-hidden w-full h-full panel-enter">
            <ModuleErrorBoundary name="جامع المسائل">
              <div className="flex-1 flex overflow-hidden w-full h-full relative">
                {isSidebarOpen && !isReadingFocusMode && (
                  <Sidebar
                    masail={masail}
                    folders={folders}
                    currentMasalaId={currentMasalaId}
                    activeView={activeView}
                    selectedFolderId={selectedFolderId}
                    selectedTag={selectedTag}
                    searchQuery={searchQuery}
                    settings={settings}
                    isOpen={isSidebarOpen}
                    isMasailPanelOpen={isMasailPanelOpen}
                    workbenchConfig={activeWorkbenchConfig}
                    isWorkbenchOpen={isWorkbenchOpen}
                    onOpenWorkbench={handleOpenWorkbench}
                    onToggleMasailPanel={handleToggleMasailPanel}
                    onSelectMasala={handleSelectMasalaFromDrawer}
                    onPrefetchMasala={handlePrefetchMasala}
                    onCreateMasala={handleCreateMasala}
                    onCreateDraftMasala={handleCreateDraftMasala}
                    onSelectView={handleSelectView}
                    onSearchChange={handleSidebarSearchChange}
                    onCreateFolder={handleCreateFolder}
                    onRenameFolder={handleRenameFolder}
                    onUpdateFolder={handleUpdateFolder}
                    onReorderFolders={handleReorderFolders}
                    onMoveMasalaToFolder={handleMoveMasalaToFolder}
                    onDeleteFolder={handleDeleteFolder}
                    onOpenSettings={handleOpenSettingsTab}
                    onSaveAzkarItems={(azkarItems) => handleUpdateSettings({ azkarItems })}
                    onToggleSidebar={handleToggleSidebar}
                    isGraphOpen={isGraphOpen}
                    onToggleGraph={handleToggleGraph}
                    liveSidebarWidth={liveSidebarWidth}
                    isResizingSidebar={isResizingSidebar}
                    onStartSidebarResize={handleStartSidebarResize}
                    onResetSidebarResize={handleResetSidebarResize}
                  />
                )}

                {!isReadingFocusMode && (
                  <MasailDrawerPanel
                    isOpen={isMasailPanelOpen}
                    masail={masail}
                    folders={folders}
                    currentMasalaId={currentMasalaId}
                    activeView={activeView}
                    selectedFolderId={selectedFolderId}
                    selectedTag={selectedTag}
                    searchQuery={searchQuery}
                    diskSearchResults={sidebarDiskResults}
                    settings={settings}
                    workbenchEntries={activeWorkbenchConfig.entries}
                    onToggleWorkbench={handleToggleMasalaInWorkbench}
                    onSearchChange={setSearchQuery}
                    onPrefetchMasala={handlePrefetchMasala}
                    onSelectMasala={handleSelectMasalaFromDrawer}
                    onCreateMasala={handleCreateMasala}
                    onCreateDraftMasala={handleCreateDraftMasala}
                    onSelectView={handleSelectView}
                    onMoveMasalaToFolder={handleMoveMasalaToFolder}
                    onToggleSecondaryFolder={handleToggleMasalaSecondaryFolder}
                    onToggleFavorite={handleToggleFavoriteFromDrawer}
                    onToggleFinished={handleToggleFinishedFromDrawer}
                    onRestoreMasala={handleRestoreMasala}
                    onPermanentDeleteMasala={handlePermanentDeleteMasala}
                    onReorderMasail={handleReorderMasail}
                    onChangeSortBy={handleChangeDrawerSortBy}
                    onClose={handleCloseMasailPanel}
                  />
                )}

                <div className="flex-1 flex flex-col bg-[#F3ECE0] overflow-hidden">
                  {isGraphOpen ? (
                    <div className="flex-1 w-full h-full overflow-hidden panel-enter">
                      <ModuleErrorBoundary name="خريطة المعرفة">
                        <Suspense fallback={<WorkspaceLoadingFallback />}>
                          <GraphWorkspace
                            masail={masail}
                            folders={folders}
                            currentMasalaId={currentMasalaId}
                            onClose={() => setIsGraphOpen(false)}
                            onOpenMasala={(masalaId) => {
                              handleSelectMasala(masalaId);
                              setIsGraphOpen(false);
                            }}
                            onOpenFolder={(folderId) => {
                              handleSelectView('folder', folderId, null);
                              setIsGraphOpen(false);
                            }}
                            onOpenTag={(tagName) => {
                              handleSelectView('tag', null, tagName);
                              setIsGraphOpen(false);
                            }}
                          />
                        </Suspense>
                      </ModuleErrorBoundary>
                    </div>
                  ) : isWorkbenchOpen ? (
                    <Suspense fallback={<WorkspaceLoadingFallback />}>
                      <WorkbenchView
                        config={activeWorkbenchConfig}
                        masail={masail}
                        folders={folders}
                        currentMasalaId={currentMasalaId}
                        onUpdateConfig={handleUpdateWorkbenchConfig}
                        onOpenMasala={handleSelectMasalaFromDrawer}
                        onPrefetchMasala={handlePrefetchMasala}
                        onCloseWorkbench={() => setIsWorkbenchOpen(false)}
                      />
                    </Suspense>
                  ) : loading && masail.length === 0 ? (
                    <div className="flex-1 flex flex-col p-8 md:p-14 max-w-[960px] w-full mx-auto space-y-5 animate-pulse">
                      <div className="h-4 w-44 bg-stone-200/80 rounded-lg" />
                      <div className="h-10 w-72 bg-stone-200/90 rounded-xl" />
                      <div className="h-px w-full bg-stone-200/70" />
                      <div className="flex-1 bg-white rounded-2xl border border-stone-200/70 p-8 space-y-4">
                        <div className="h-4 w-3/4 bg-stone-100 rounded" />
                        <div className="h-4 w-full bg-stone-100 rounded" />
                        <div className="h-4 w-5/6 bg-stone-100 rounded" />
                        <div className="h-4 w-2/3 bg-stone-100 rounded" />
                      </div>
                    </div>
                  ) : editorMasala ? (
                    (() => {
                      const activeWbEntry = activeWorkbenchConfig.entries.find(
                        (e) => e.masalaId === editorMasala.id
                      );
                      const primaryEditorNode = (
                        <DocumentEditor
                          paneId="primary"
                          masala={editorMasala}
                          masail={masail}
                          folders={folders}
                          settings={settings}
                          isActive={activeTab === 'jami3'}
                          isFocusMode={isReadingFocusMode}
                          draftFocusTrigger={draftFocusTrigger}
                          onCreateDraftMasala={handleCreateDraftMasala}
                          onToggleFocusMode={() => setIsReadingFocusMode((p) => !p)}
                          onSelectMasala={handleSelectMasala}
                          onOpenInNewTab={handleOpenInNewTab}
                          onOpenInSplitView={handleOpenInSplitView}
                          onPrefetchMasala={handlePrefetchMasala}
                          isSwitchingMasala={isSwitchingMasala}
                          onUpdateMasala={handleUpdateMasala}
                          onReplaceMasalaFromDisk={handleReplaceMasalaFromDisk}
                          onMentionLinked={handleMentionLinked}
                          onOpenLightbox={(url, alt) => setLightbox({ isOpen: true, imageUrl: url, altText: alt })}
                          onDeleteMasala={handleDeleteMasala}
                          onUpdateSettings={handleUpdateSettings}
                          onOpenBulkExport={handleOpenBulkExport}
                          isSidebarOpen={isSidebarOpen}
                          onToggleSidebar={handleToggleSidebar}
                          isInWorkbench={Boolean(activeWbEntry)}
                          workbenchColor={activeWbEntry?.color ?? null}
                          onToggleWorkbench={handleToggleMasalaInWorkbench}
                          isSplitViewOpen={isSplitViewOpen}
                          onToggleSplitView={handleToggleSplitView}
                          initialScrollTop={getRememberedScrollTop(scrollMemoryRef.current, editorMasala.id)}
                          onScrollPositionChange={handleTabScrollChange}
                          onRegisterFlush={handleRegisterPrimaryFlush}
                        />
                      );

                      if (!isSplitViewOpen || isReadingFocusMode) {
                        return primaryEditorNode;
                      }

                      return (
                        <div
                          data-testid="split-view-container"
                          className="flex-1 flex flex-col overflow-hidden min-h-0 w-full"
                        >
                          {/* Unified Symmetrical Split View Control Bar (spans full width above both panes) */}
                          <SplitViewSecondaryHeader
                            masail={masail}
                            folders={folders}
                            primaryMasalaId={currentMasalaId}
                            selectedMasalaId={secondaryMasalaId}
                            isReadOnly={effectiveSecondaryReadOnly}
                            isSameAsPrimary={
                              Boolean(secondaryMasalaId) && secondaryMasalaId === currentMasalaId
                            }
                            onSelectPrimaryMasala={handleSelectMasala}
                            onSelectSecondaryMasala={(id) => setSecondaryMasalaId(id)}
                            onSwapPanes={handleSwapSplitPanes}
                            onToggleReadOnly={() => setSecondaryReadOnly((prev) => !prev)}
                            onClose={() => setIsSplitViewOpen(false)}
                          />

                          {/* Symmetrical Side-by-Side Panes (exact same vertical baseline) */}
                          <div
                            ref={splitContainerRef}
                            className="flex-1 flex flex-row overflow-hidden min-h-0 w-full"
                          >
                            {/* Primary Pane */}
                            <div
                              style={{ width: `${splitRatio}%` }}
                              className="min-w-0 h-full flex flex-col overflow-hidden shrink-0"
                            >
                              {primaryEditorNode}
                            </div>

                            {/* Draggable Resize Splitter */}
                            <div
                              role="separator"
                              aria-orientation="vertical"
                              aria-label="تغيير عرض قسمي العرض المقسوم"
                              data-testid="split-view-resizer"
                              onPointerDown={handleStartSplitResize}
                              title="اسحب لتغيير نسبة العرض المقسوم"
                              className="w-1.5 shrink-0 cursor-col-resize bg-stone-200/90 hover:bg-amber-400/90 active:bg-amber-500 transition-colors flex items-center justify-center group"
                            >
                              <div className="w-[2px] h-10 rounded-full bg-stone-400/60 group-hover:bg-amber-800/70 transition-colors" />
                            </div>

                            {/* Secondary Reference / Dual Editor Pane */}
                            <div
                              data-testid="split-view-secondary-pane"
                              className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[#FBFBF9]"
                            >
                              {secondaryEditorMasala ? (
                                <DocumentEditor
                                  paneId="secondary"
                                  readOnly={effectiveSecondaryReadOnly}
                                  isSplitViewOpen={true}
                                  masala={secondaryEditorMasala}
                                  masail={masail}
                                  folders={folders}
                                  settings={settings}
                                  isActive={activeTab === 'jami3'}
                                  isFocusMode={false}
                                  onSelectMasala={(id) => setSecondaryMasalaId(id)}
                                  onOpenInNewTab={handleOpenInNewTab}
                                  onOpenInSplitView={handleOpenInSplitView}
                                  onPrefetchMasala={handlePrefetchMasala}
                                  onUpdateMasala={handleUpdateMasala}
                                  onReplaceMasalaFromDisk={handleReplaceMasalaFromDisk}
                                  onMentionLinked={handleMentionLinked}
                                  onOpenLightbox={(url, alt) =>
                                    setLightbox({ isOpen: true, imageUrl: url, altText: alt })
                                  }
                                  onDeleteMasala={handleDeleteMasala}
                                  onUpdateSettings={handleUpdateSettings}
                                  onOpenBulkExport={handleOpenBulkExport}
                                  initialScrollTop={getRememberedScrollTop(
                                    scrollMemoryRef.current,
                                    secondaryEditorMasala.id
                                  )}
                                  onScrollPositionChange={handleTabScrollChange}
                                  onRegisterFlush={handleRegisterSecondaryFlush}
                                />
                              ) : (
                                <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-stone-400 gap-2">
                                  <BookOpen className="w-8 h-8 text-stone-300" />
                                  <p className="text-xs font-semibold text-stone-600">
                                    اختر مسألة للمقارنة أو المراجعة من القائمة أعلاه
                                  </p>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center bg-slate-950 text-slate-500">
                      <BookOpen className="w-16 h-16 mb-4 stroke-[1]" />
                      <p className="text-base font-bold text-slate-400">لا توجد مسألة مفتوحة حالياً</p>
                      <p className="text-xs mb-4">اختر مسألة من القائمة أو أنشئ مسألة بحثية جديدة.</p>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleCreateMasala()}
                          className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition-colors active:scale-[0.98] cursor-pointer"
                        >
                          إنشاء مسألة جديدة
                        </button>
                        <button
                          onClick={() => handleCreateDraftMasala()}
                          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors active:scale-[0.98] cursor-pointer"
                        >
                          + Draft سريع
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </ModuleErrorBoundary>
          </section>
        )}

        {/* VIEW 1B: الحديث والتخريج (الكتب التسعة، الأسانيد، التراجم، التخريج) */}
        {activeTab === 'hadith' && (
          <section className="flex-1 w-full h-full overflow-hidden panel-enter">
            <ModuleErrorBoundary name="الحديث والتخريج">
              <Suspense fallback={<WorkspaceLoadingFallback />}>
                <HadithWorkspace
                  settings={settings}
                  hasActiveMasala={Boolean(activeFullMasala)}
                  onCreateMasalaFromHadith={(title, text) => {
                    void handleCreateMasala(undefined, {
                      customTitle: title,
                      pastedText: text,
                      asQuote: true,
                    });
                  }}
                  onInsertIntoActiveMasala={async (text) => {
                    const current = activeFullMasalaRef.current;
                    if (!current) {
                      void handleCreateMasala(undefined, {
                        pastedText: text,
                        asQuote: true,
                      });
                      return;
                    }
                    await flushActiveEditorsForMasala(current.id);
                    const target = activeFullMasalaRef.current || current;
                    const rawLines = text
                      .split(/\r?\n/)
                      .map((l) => l.trim())
                      .filter(Boolean);
                    const sourceParts: string[] = [];
                    const bodyLines: string[] = [];
                    for (const line of rawLines) {
                      if (line.startsWith('المصدر:')) {
                        sourceParts.push(line.replace(/^المصدر:\s*/, '').trim());
                      } else if (line.startsWith('التخريج في الكتب التسعة:')) {
                        sourceParts.push(line.replace(/^التخريج في الكتب التسعة:\s*/, '').trim());
                      } else {
                        bodyLines.push(line);
                      }
                    }
                    const quoteSource = sourceParts.filter(Boolean).join(' • ');
                    const quoteLines = bodyLines.length > 0 ? bodyLines : rawLines;
                    const quoteNode = {
                      type: 'scholarlyQuote',
                      ...(quoteSource ? { attrs: { source: quoteSource } } : {}),
                      content: quoteLines.map((line) => ({
                        type: 'paragraph',
                        content: [{ type: 'text', text: line }],
                      })),
                    };
                    const baseDoc =
                      target.content && typeof target.content === 'object' && Array.isArray(target.content.content)
                        ? target.content
                        : { type: 'doc', content: [] };
                    const nextContent = {
                      ...baseDoc,
                      content: [...baseDoc.content, quoteNode, { type: 'paragraph' }],
                    };
                    const nextPlain = `${target.plainText || ''}\n${text}`.trim();
                    await handleUpdateMasala(
                      {
                        content: nextContent,
                        plainText: nextPlain,
                        updatedAt: new Date().toISOString(),
                      },
                      target.id
                    );
                    setActiveTab('jami3');
                  }}
                />
              </Suspense>
            </ModuleErrorBoundary>
          </section>
        )}

        {/* VIEW 1C: تدبر القرآن الكريم (١١٤ سورة + محرر التدبر المشترك) */}
        {activeTab === 'quran' && (
          <section className="flex-1 w-full h-full overflow-hidden panel-enter">
            <ModuleErrorBoundary name="تدبر القرآن">
              <Suspense fallback={<WorkspaceLoadingFallback />}>
                <QuranTadabburWorkspace
                  masail={masail}
                  folders={folders}
                  settings={settings}
                  onUpdateSettings={handleUpdateSettings}
                  onOpenMasala={(masalaId) => {
                    handleSelectMasala(masalaId);
                    setActiveTab('jami3');
                  }}
                  onOpenLightbox={(imageUrl, altText) =>
                    setLightbox({ isOpen: true, imageUrl, altText: altText || '' })
                  }
                />
              </Suspense>
            </ModuleErrorBoundary>
          </section>
        )}

        {/* VIEW 1D: تلاوة (يبقى مركّباً بعد أول زيارة ليستمر الصوت عند التنقل بين التبويبات) */}
        {tilawaMounted && (
          <section
            className={
              activeTab === 'tilawa'
                ? 'flex-1 w-full h-full overflow-hidden panel-enter'
                : 'hidden'
            }
          >
            <ModuleErrorBoundary name="تلاوة">
              <Suspense fallback={<WorkspaceLoadingFallback />}>
                <TilawaWorkspace />
              </Suspense>
            </ModuleErrorBoundary>
          </section>
        )}

        {/* VIEW 2: حافظ الصحابة (Original iframe preserved, unmounted cleanly when inactive) */}
        {activeTab === 'sahabah' && (
          <section className="flex-1 w-full h-full overflow-hidden panel-enter">
            <ModuleErrorBoundary name="حافظ الصحابة">
              <Suspense fallback={<WorkspaceLoadingFallback />}>
                <SahabahWorkspace />
              </Suspense>
            </ModuleErrorBoundary>
          </section>
        )}

        {/* VIEW 3: المكتبة والفواصل */}
        {activeTab === 'bookmarks' && (
          <section className="flex-1 w-full h-full overflow-hidden panel-enter">
            <ModuleErrorBoundary name="المكتبة والفواصل">
              <Suspense fallback={<WorkspaceLoadingFallback />}>
                <BookmarkWorkspace />
              </Suspense>
            </ModuleErrorBoundary>
          </section>
        )}

        {/* VIEW 3b: VibeVault v1.2.0 */}
        {activeTab === 'vibevault' && (
          <section className="flex-1 w-full h-full overflow-hidden panel-enter">
            <ModuleErrorBoundary name="VibeVault">
              <Suspense fallback={<WorkspaceLoadingFallback />}>
                <VibeVaultWorkspace />
              </Suspense>
            </ModuleErrorBoundary>
          </section>
        )}

        {/* VIEW 3c: Misc (Calendar + Countdowns + Quick Scratchpad) */}
        {activeTab === 'misc' && (
          <section className="flex-1 w-full h-full overflow-hidden panel-enter">
            <ModuleErrorBoundary name="Misc">
              <Suspense fallback={<WorkspaceLoadingFallback />}>
                <MiscWorkspace />
              </Suspense>
            </ModuleErrorBoundary>
          </section>
        )}

        {/* VIEW 4: الإعدادات والتحكم */}
        {activeTab === 'settings' && (
          <section className="flex-1 w-full h-full overflow-hidden panel-enter">
            <ModuleErrorBoundary name="الإعدادات">
              <Suspense fallback={<WorkspaceLoadingFallback />}>
                <SettingsWorkspace
                  settings={settings}
                  onUpdateSettings={handleUpdateSettings}
                  onResetSettings={() => handleSaveSettings(DEFAULT_SETTINGS)}
                  onOpenBulkExport={() => setIsBulkExportOpen(true)}
                  onOpenImport={() => setIsImportOpen(true)}
                  onReturnToJami3={() => setActiveTab('jami3')}
                  onReloadVault={loadVaultData}
                  onTrimMemoryNow={() =>
                    performIdleMemoryTrim({
                      releaseQuranEvenIfActive: true,
                      trimBackend: true,
                      trimElectron: true,
                      forceBackend: true,
                    })
                  }
                  folders={folders}
                  masailCount={masail.length}
                  enabledModules={{
                    jami3: true,
                    hadith: settings.showHadithTab !== false,
                    graph: settings.showGraphTab !== false,
                    quran: settings.showQuranTab !== false,
                    tilawa: settings.showTilawaTab !== false,
                    sahabah: settings.showSahabahTab !== false,
                    bookmarks: settings.showBookmarksTab !== false,
                    vibevault: settings.showVibeVaultTab !== false,
                    misc: settings.showMiscTab !== false,
                  }}
                  onToggleModule={(moduleId) => {
                    if (moduleId === 'hadith') {
                      handleUpdateSettings({ showHadithTab: settings.showHadithTab === false });
                    } else if (moduleId === 'graph') {
                      handleUpdateSettings({ showGraphTab: settings.showGraphTab === false });
                    } else if (moduleId === 'quran') {
                      handleUpdateSettings({ showQuranTab: settings.showQuranTab === false });
                    } else if (moduleId === 'tilawa') {
                      handleUpdateSettings({ showTilawaTab: settings.showTilawaTab === false });
                    } else if (moduleId === 'sahabah') {
                      handleUpdateSettings({ showSahabahTab: settings.showSahabahTab === false });
                    } else if (moduleId === 'bookmarks') {
                      handleUpdateSettings({ showBookmarksTab: settings.showBookmarksTab === false });
                    } else if (moduleId === 'vibevault') {
                      handleUpdateSettings({ showVibeVaultTab: settings.showVibeVaultTab === false });
                    } else if (moduleId === 'misc') {
                      handleUpdateSettings({ showMiscTab: settings.showMiscTab === false });
                    }
                  }}
                />
              </Suspense>
            </ModuleErrorBoundary>
          </section>
        )}
      </main>

      {/* ------------------------------------------------------------- */}
      {/* 3. SPOTLIGHT COMMAND PALETTE (Ctrl+K)                         */}
      {/* ------------------------------------------------------------- */}
      {isSpotlightOpen && (
        <div
          data-testid="spotlight-modal"
          className="fixed inset-0 z-50 bg-black/70 flex items-start justify-center pt-24 p-4 backdrop-enter"
          onClick={() => setIsSpotlightOpen(false)}
        >
          <div
            className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col modal-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-slate-800 flex items-center gap-3 bg-slate-950">
              <Search className="w-5 h-5 text-amber-400 shrink-0" />
              <input
                type="text"
                data-testid="spotlight-search-input"
                value={spotlightQuery}
                onChange={(e) => setSpotlightQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (spotlightMatches.length === 0) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSpotlightSelectedIndex((prev) => (prev + 1) % spotlightMatches.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSpotlightSelectedIndex(
                      (prev) => (prev - 1 + spotlightMatches.length) % spotlightMatches.length
                    );
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    const picked = spotlightMatches[spotlightSelectedIndex] || spotlightMatches[0];
                    if (picked) {
                      const jumpText = picked.matchHighlight?.matchedText || spotlightQuery.trim();
                      if (jumpText.length >= 2) {
                        (window as any).__aljamiPendingMatchJump = {
                          masalaId: picked.id,
                          query: jumpText,
                          ts: Date.now(),
                        };
                        window.dispatchEvent(
                          new CustomEvent('jami-jump-to-match', {
                            detail: { masalaId: picked.id, query: jumpText },
                          })
                        );
                      }
                      handleSelectMasala(picked.id);
                      setActiveTab('jami3');
                      setIsSpotlightOpen(false);
                    }
                  }
                }}
                placeholder="ابحث في المسائل البحثية (بحث فوري مع مقتطفات)، أو اختر الوجهة..."
                className="w-full bg-transparent text-white text-sm placeholder-slate-500 focus:outline-none"
                autoFocus
              />
              {spotlightElapsedMs && (
                <span
                  dir="ltr"
                  data-testid="spotlight-search-ms"
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-950/70 border border-emerald-700/50 text-emerald-300 shrink-0"
                >
                  {spotlightElapsedMs} ms
                </span>
              )}
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400 shrink-0">ESC</span>
            </div>

            <div className="max-h-96 overflow-y-auto custom-scrollbar p-3 space-y-1">
              <div className="flex items-center justify-between px-2 mb-1">
                <span className="text-[10px] font-bold text-slate-500">
                  المسائل البحثية (جامع المسائل)
                </span>
                {spotlightQuery.trim().length >= 2 && (
                  <span className="text-[10px] text-slate-500">
                    ↑↓ للتنقل • Enter للانتقال لموضع الكلمة
                  </span>
                )}
              </div>
              {spotlightMatches.map((m, idx) => {
                const isSel = idx === spotlightSelectedIndex;
                const folderName = m.folderId
                  ? folders.find((f) => f.id === m.folderId)?.name
                  : undefined;
                const hl = m.matchHighlight;
                return (
                  <button
                    key={m.id}
                    type="button"
                    data-testid={`spotlight-hit-${m.id}`}
                    onMouseEnter={() => {
                      setSpotlightSelectedIndex(idx);
                      handlePrefetchMasala(m.id);
                    }}
                    onPointerDown={() => handlePrefetchMasala(m.id, true)}
                    onClick={() => {
                      const jumpText = hl?.matchedText || spotlightQuery.trim();
                      if (jumpText.length >= 2) {
                        (window as any).__aljamiPendingMatchJump = {
                          masalaId: m.id,
                          query: jumpText,
                          ts: Date.now(),
                        };
                        window.dispatchEvent(
                          new CustomEvent('jami-jump-to-match', {
                            detail: { masalaId: m.id, query: jumpText },
                          })
                        );
                      }
                      handleSelectMasala(m.id);
                      setActiveTab('jami3');
                      setIsSpotlightOpen(false);
                    }}
                    className={`w-full text-right p-2.5 rounded-xl flex flex-col gap-1 text-xs transition ${
                      isSel
                        ? 'bg-slate-800 text-white ring-1 ring-amber-500/40'
                        : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="font-bold truncate">{m.title}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-400 shrink-0">
                        {folderName || 'مسألة'}
                      </span>
                    </div>
                    {hl && (
                      <div
                        data-testid={`spotlight-snippet-${m.id}`}
                        className="text-[11px] text-slate-400 leading-relaxed line-clamp-2 text-right"
                      >
                        <span>{hl.before}</span>
                        <mark className="bg-amber-400/25 text-amber-200 font-bold px-0.5 rounded">
                          {hl.match}
                        </mark>
                        <span>{hl.after}</span>
                      </div>
                    )}
                  </button>
                );
              })}

              <div className="border-t border-slate-800/80 my-2" />

              <span className="text-[10px] font-bold text-slate-500 px-2 block mb-1">الانتقال السريع</span>
              <button
                onClick={() => {
                  setActiveTab('jami3');
                  setIsSpotlightOpen(false);
                }}
                className="w-full text-right p-2 rounded-lg hover:bg-slate-800 text-xs text-slate-300 hover:text-white flex items-center gap-2"
              >
                <BookOpen className="w-4 h-4 text-amber-400" />
                جامع المسائل (الأبحاث والتحقيقات)
              </button>
              <button
                onClick={() => {
                  setActiveTab('jami3');
                  setIsWorkbenchOpen(false);
                  setIsMasailPanelOpen(false);
                  setIsGraphOpen(true);
                  setIsSpotlightOpen(false);
                }}
                className="w-full text-right p-2 rounded-lg hover:bg-slate-800 text-xs text-slate-300 hover:text-white flex items-center gap-2"
              >
                <Network className="w-4 h-4 text-sky-400" />
                خريطة المعرفة التفاعلية (عرض الروابط والشبكة)
              </button>
              {settings.showQuranTab !== false && (
                <button
                  onClick={() => {
                    setActiveTab('quran');
                    setIsSpotlightOpen(false);
                  }}
                  className="w-full text-right p-2 rounded-lg hover:bg-slate-800 text-xs text-slate-300 hover:text-white flex items-center gap-2"
                >
                  <BookOpenCheck className="w-4 h-4 text-amber-400" />
                  تدبر القرآن الكريم (المصحف الكامل ومحرر التدبر)
                </button>
              )}
              {settings.showTilawaTab !== false && (
                <button
                  onClick={() => {
                    setActiveTab('tilawa');
                    setIsSpotlightOpen(false);
                  }}
                  className="w-full text-right p-2 rounded-lg hover:bg-slate-800 text-xs text-slate-300 hover:text-white flex items-center gap-2"
                >
                  <Headphones className="w-4 h-4 text-emerald-400" />
                  تلاوة (الخط الزمني لمقاطع الحفظ ودمج القراء)
                </button>
              )}
              <button
                onClick={() => {
                  setActiveTab('sahabah');
                  setIsSpotlightOpen(false);
                }}
                className="w-full text-right p-2 rounded-lg hover:bg-slate-800 text-xs text-slate-300 hover:text-white flex items-center gap-2"
              >
                <Award className="w-4 h-4 text-emerald-400" />
                حافظ الصحابة (لوحة الاختبار وإدارة المجموعات)
              </button>
              <button
                onClick={() => {
                  setActiveTab('bookmarks');
                  setIsSpotlightOpen(false);
                }}
                className="w-full text-right p-2 rounded-lg hover:bg-slate-800 text-xs text-slate-300 hover:text-white flex items-center gap-2"
              >
                <Bookmark className="w-4 h-4 text-amber-400" />
                المكتبة والفواصل (متابعة الكتب والمرئيات)
              </button>
              {settings.showVibeVaultTab !== false && (
                <button
                  onClick={() => {
                    setActiveTab('vibevault');
                    setIsSpotlightOpen(false);
                  }}
                  className="w-full text-right p-2 rounded-lg hover:bg-slate-800 text-xs text-slate-300 hover:text-white flex items-center gap-2"
                >
                  <Code2 className="w-4 h-4 text-[#58a6ff]" />
                  VibeVault v1.2.0 (تتبع نسخ الأكواد ومقارنة الفروقات والمقتطفات)
                </button>
              )}
              {settings.showMiscTab !== false && (
                <button
                  onClick={() => {
                    setActiveTab('misc');
                    setIsSpotlightOpen(false);
                  }}
                  className="w-full text-right p-2 rounded-lg hover:bg-slate-800 text-xs text-slate-300 hover:text-white flex items-center gap-2"
                >
                  <CalendarDays className="w-4 h-4 text-amber-400" />
                  Misc (التقويم الهجري والميلادي والعدّادات والمسودة السريعة)
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Lazy Modals (loaded into JS heap only when opened) */}
      <Suspense fallback={null}>
        {lightbox.isOpen && (
          <ImageLightbox
            isOpen={lightbox.isOpen}
            imageUrl={lightbox.imageUrl}
            altText={lightbox.altText}
            onClose={() => setLightbox({ isOpen: false, imageUrl: '', altText: '' })}
          />
        )}

        {isBulkExportOpen && (
          <BulkExportModal
            isOpen={isBulkExportOpen}
            masail={masail}
            folders={folders}
            settings={settings}
            onClose={() => setIsBulkExportOpen(false)}
          />
        )}

        {isImportOpen && (
          <ImportModal
            isOpen={isImportOpen}
            onClose={() => setIsImportOpen(false)}
            onImportSuccess={loadVaultData}
          />
        )}
      </Suspense>

      {/* Launch Calendar Reminder Popup (yesterday / today / tomorrow) */}
      <CalendarReminderHost
        onOpenCalendar={() => setActiveTab('misc')}
        onDueCountChange={setDueRemindersCount}
      />
    </div>
  );
}
