import type { DhikrItem } from './utils/azkarHelpers';

export interface SearchMatchHighlight {
  before: string;
  match: string;
  after: string;
  matchedText?: string;
  source?: 'title' | 'body';
}

export type MasalaDraftNoteColor = 'default' | 'amber' | 'emerald' | 'rose' | 'sky';

export interface MasalaDraftNote {
  id: string;
  /** Optional short label/heading for quick scanning */
  title?: string;
  /** Multi-line draft reminder or pasted snippet */
  text: string;
  color?: MasalaDraftNoteColor;
  pinned?: boolean;
  done?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Masala {
  id: string;
  title: string;
  content: any; // TipTap JSON doc or HTML (undefined on lightweight summary records)
  plainText: string;
  wordCount?: number;
  snippet?: string;
  matchHighlight?: SearchMatchHighlight;
  isSummary?: boolean;
  folderId?: string | null;
  secondaryFolderIds?: string[];
  tags: string[];
  /** Per-Mas'alah rich TipTap draft paper doc */
  draftContent?: any;
  draftPlainText?: string;
  draftWordCount?: number;
  hasDraft?: boolean;
  /** Legacy draft cards kept for automatic seamless migration to rich draft paper */
  draftNotes?: MasalaDraftNote[];
  isFavorite: boolean;
  isArchived: boolean;
  isFinished?: boolean;
  isDeleted: boolean;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Timestamp of the last genuine content/title/tag edit (never bumped by opening, reading, or toggling). */
  lastEditedAt?: string;
}

export interface Folder {
  id: string;
  name: string;
  parentId?: string | null;
  order: number;
  icon?: string;
  color?: string; // e.g. 'amber' | 'emerald' | 'blue' | 'indigo' | 'rose' | 'slate'
  description?: string;
  createdAt: string;
}

export type MainTabId =
  | 'jami3'
  | 'hadith'
  | 'quran'
  | 'tilawa'
  | 'sahabah'
  | 'bookmarks'
  | 'vibevault'
  | 'misc';

export interface AppSettings {
  theme?: 'dark' | 'light' | 'slate' | 'sepia';
  fontFamily: string; // 'Amiri' | 'Traditional Arabic' | 'Cairo' | 'Noto Naskh Arabic' | 'Scheherazade New' | 'Segoe UI Arabic' | 'Tajawal' | 'Readex Pro'
  fontSize: number; // 13 to 36
  lineHeight: number; // 1.2 to 2.8
  readingWidth: 'compact' | 'centered' | 'wide' | 'full';
  uiDensity: 'comfortable' | 'compact';
  autoSaveDelay: number; // 250 to 5000 (ms)
  vaultPath: string;
  lowRamMode?: boolean;

  // 1. Panel & Canvas Dimensions & Spacing
  sidebarWidth?: number; // 240 to 540 (px)
  drawerWidth?: number; // 280 to 620 (px)
  editorMaxWidth?: number; // 640 to 1800 (px)
  fullWidthEditor?: boolean;
  paperPaddingX?: number; // 16 to 112 (px)
  paperPaddingY?: number; // 16 to 112 (px)
  headerDensity?: 'compact' | 'normal' | 'comfortable' | 'hidden';

  // 2. Sidebar & Masail Drawer Typography & Spacing
  sidebarFontSize?: number; // 11 to 22 (px)
  sidebarFontWeight?: 'normal' | 'medium' | 'semibold' | 'bold' | 'extrabold';
  sidebarItemPaddingY?: number; // 2 to 16 (px)
  sidebarSectionGap?: number; // 4 to 28 (px)
  folderIndentSize?: number; // 8 to 32 (px)
  drawerTitleFontSize?: number; // 13 to 24 (px)
  drawerSnippetFontSize?: number; // 11 to 18 (px)
  drawerSnippetLines?: number; // 0 to 4
  drawerCardPadding?: number; // 6 to 26 (px)
  drawerCardGap?: number; // 4 to 24 (px)

  // 3. Editor Typography & Paragraph Spacing
  editorFontWeight?: 'normal' | 'medium' | 'semibold' | 'bold';
  titleFontSize?: number; // 20 to 48 (px)
  paragraphSpacing?: number; // 0 to 36 (px)
  letterSpacing?: number; // -0.5 to 2.5 (px)
  wordSpacing?: number; // 0 to 10 (px)
  textAlignJustify?: boolean;

  // 4. UI Visibility & Decluttering
  showSidebarHeaderSubtitle?: boolean;
  showSidebarSearch?: boolean;
  showQuickDraftButton?: boolean;
  showSidebarNavCounts?: boolean;
  showFolderCounts?: boolean;
  showSidebarTagsSection?: boolean;
  showEditorToolbar?: boolean;
  showDocumentMetaBar?: boolean;
  showTagsRibbon?: boolean;
  showRelatedCardsBelowDocument?: boolean;
  showEditorFooterNote?: boolean;

  // 5. Paper Surface & Borders
  compactWorkspaceMode?: boolean;
  paperBackground?: 'pure-white' | 'soft-cream' | 'warm' | 'warm-cream' | 'sepia' | 'soft-gray' | 'soft-stone';
  /** Normal Masail background warmth (0 = #FBFBF9 clean white, 100 = #F3ECE0 comfort reading tone) */
  readingCanvasWarmth?: number;
  paperBorderVisible?: boolean;
  paperShadowVisible?: boolean;
  paperBorderRadius?: number; // 0 to 32 (px)

  // 6. Workflow, Drafts & Auto-Paste
  autoPasteOnDraft?: boolean;
  draftPasteAsQuote?: boolean;
  autoTitleDraftFromText?: boolean;
  defaultMasalaTitlePrefix?: string;
  autoOpenDrawerOnFolderClick?: boolean;

  // 7. Media, Audio/Video Players & Images
  defaultMediaSpeed?: 0.75 | 1 | 1.25 | 1.5 | 1.75 | 2;
  mediaSkipSeconds?: 3 | 5 | 10 | 15 | 30;
  mediaDefaultLoop?: boolean;
  defaultVideoWidth?: 'sm' | 'md' | 'full';
  defaultImageWidth?: 'sm' | 'md' | 'full';
  defaultPdfOpenMode?: 'in-app' | 'external';
  showMediaSourceBar?: boolean;
  autoExpandMediaAdvancedTray?: boolean;

  // 8. Editor Behavior, Footnotes, Toggles & Reading
  enableFootnoteHoverPreview?: boolean;
  showWordCount?: boolean;
  showReadingTimeEstimate?: boolean;
  showLineMoveArrows?: boolean;
  enableNotionBlocks?: boolean;
  enableSpellcheck?: boolean;
  defaultReadingViewMode?: 'document' | 'grid';
  newToggleDefaultOpen?: boolean;
  togglesStartCollapsedOnLoad?: boolean;
  toggleIndentDensity?: 'normal' | 'compact';
  notionHandlesAlwaysVisible?: boolean;
  confirmBeforeDelete?: boolean;
  quickInkColor?: string; // Hex color applied by the quick ink shortcut / button (default '#841313')
  quickInkShortcut?: string; // Keyboard shortcut for quick text coloring (default 'Alt+C')

  // 9. Workspace Modules, Header & Export Defaults
  showGraphTab?: boolean;
  showHadithTab?: boolean;
  showQuranTab?: boolean;
  showTilawaTab?: boolean;
  showSahabahTab?: boolean;
  showBookmarksTab?: boolean;
  showMiscTab?: boolean;
  hadithDbPath?: string;
  hadithDefaultSearchScope?: 'all' | 'matn';
  hadithInsertIncludeTakhreej?: boolean;
  hadithCompareDiffDefault?: boolean;
  showOpenTabsBar?: boolean;
  showHeaderBackupButtons?: boolean;
  showHeaderSpotlightButton?: boolean;
  showVibeVaultTab?: boolean;
  mainTabOrder?: MainTabId[];
  mainTabOrderVersion?: number;
  exportIncludeToc?: boolean;
  exportIncludeFootnotes?: boolean;
  exportPageSize?: 'a4' | 'b5' | 'letter';
  exportFontFamily?: string;
  exportShowBismillahHeader?: boolean;
  exportAuthorName?: string;

  // 10. Storage, Backups & Startup Workflow
  maxAutoBackups?: number; // 3 to 30 (default 5)
  trashRetentionDays?: 0 | 7 | 30 | 90; // 0 = never auto-purge
  startupView?: 'restore' | 'workbench';

  // 11. In-App AI Research Copilot & Shamela MCP
  ai?: AiSettings;

  // 12. Unified Active Masail Workbench (طاولة العمل والمختارات الملونة)
  workbench?: WorkbenchConfig;

  // 13. Manual Drag-and-Drop Masail Ordering (persisted per folder/view scope)
  masailManualOrder?: Record<string, string[]>;
  masailDrawerSortBy?: 'manual' | 'updated' | 'created' | 'title';

  // 14. Custom Azkar items & warm paper migration
  azkarItems?: DhikrItem[];
  warmPaperMigrationDone?: boolean;
}

export interface AutoBackupItem {
  filename: string;
  date: string;
  size: number;
  createdAt: string;
}

export type WorkbenchColorKey =
  | 'amber'
  | 'emerald'
  | 'sky'
  | 'rose'
  | 'indigo'
  | 'teal'
  | 'violet'
  | 'orange'
  | 'slate';

export type WorkbenchZoneId = 'main' | 'side' | 'focus' | 'reference';

export type WorkbenchStage = 'backlog' | 'active' | 'review' | 'done';

export type WorkbenchPriority = 'low' | 'normal' | 'high' | 'urgent';

export interface WorkbenchChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface WorkbenchSidePanelConfig {
  isOpen: boolean;
  mode: 'docked' | 'floating';
  width: number; // 260 to 520 (px)
  floatX?: number;
  floatY?: number;
  activeTab: 'side' | 'reference' | 'all_secondary';
  compactCards: boolean;
  scratchpad?: string;
}

export interface WorkbenchGroup {
  id: string;
  name: string;
  color: WorkbenchColorKey;
  order: number;
  collapsed?: boolean;
}

export interface WorkbenchEntry {
  masalaId: string;
  color: WorkbenchColorKey;
  customLabel?: string;
  note?: string;
  groupId?: string | null;
  zone?: WorkbenchZoneId;
  stage?: WorkbenchStage;
  priority?: WorkbenchPriority;
  progress?: number; // 0 to 100
  targetWords?: number;
  dueLabel?: string;
  checklist?: WorkbenchChecklistItem[];
  pinnedTop?: boolean;
  order: number;
  addedAt: string;
}

export interface WorkbenchConfig {
  entries: WorkbenchEntry[];
  groups: WorkbenchGroup[];
  viewMode: 'grid' | 'kanban' | 'list' | 'grouped';
  cardSize: 'compact' | 'comfortable' | 'spacious';
  gridColumns?: 'auto' | 2 | 3 | 4;
  showFolderBadge: boolean;
  showSnippet: boolean;
  showNote: boolean;
  showProgress?: boolean;
  showChecklist?: boolean;
  showPriority?: boolean;
  showStageBadge?: boolean;
  showFocusDock?: boolean;
  showStatsBar?: boolean;
  workspaceTitle?: string;
  sessionGoal?: string;
  sidePanel?: WorkbenchSidePanelConfig;
}

export type AiProviderType = 'lmstudio' | 'ollama' | 'custom_openai' | 'gemini';

export interface AiSettings {
  enabled: boolean;
  provider: AiProviderType;
  endpoint: string;
  apiKey?: string;
  selectedModel: string;
  availableModels: string[];
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  enableShamelaMcp: boolean;
  shamelaMcpEndpoint?: string;
}

export interface ShamelaSearchResult {
  id: string;
  bookTitle: string;
  author?: string;
  volume?: string;
  page: string;
  textSnippet: string;
  bookId?: string | number;
}

export interface AiDebugDetails {
  endpoint?: string;
  provider?: string;
  model?: string;
  httpStatus?: number | null;
  errorCode?: string | null;
  latencyMs?: number;
  requestSummary?: Record<string, unknown>;
  rawError?: string;
  rawResponse?: unknown;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  isError?: boolean;
  actionHint?: string;
  debugDetails?: AiDebugDetails;
  sources?: Array<{
    bookTitle: string;
    author?: string;
    page: string;
    volume?: string;
    textSnippet: string;
  }>;
  createdAt: string;
}

export interface AiDiagnosticsReport {
  engineOk: boolean;
  modelOk: boolean;
  shamelaOk: boolean;
  latency: number;
  detectedModels: string[];
  selectedModelFound: boolean;
  message: string;
  actionHints: string[];
  checks: {
    engine: { ok: boolean; label: string; detail: string; latencyMs: number };
    model: { ok: boolean; label: string; detail: string };
    latency: { ok: boolean; label: string; detail: string; ms: number };
    shamela: { ok: boolean; label: string; detail: string; enabled: boolean };
  };
  rawDetails: AiDebugDetails;
}

export type SidebarView = 'all' | 'favorites' | 'recent' | 'archive' | 'trash' | 'folder' | 'tag';

export interface LightboxState {
  isOpen: boolean;
  imageUrl: string;
  altText?: string;
  title?: string;
}

export interface SlashMenuItem {
  id: string;
  title: string;
  description: string;
  icon: string;
  action: (editor: any) => void;
}
