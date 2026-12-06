import {
  Folder,
  Masala,
  WorkbenchChecklistItem,
  WorkbenchColorKey,
  WorkbenchConfig,
  WorkbenchEntry,
  WorkbenchGroup,
  WorkbenchPriority,
  WorkbenchSidePanelConfig,
  WorkbenchStage,
  WorkbenchZoneId,
} from '../types';
import { getEffectiveEditTimestamp } from './sidebarStateHelpers';
import { countWords } from './readingLayoutHelpers';

export interface WorkbenchColorSpec {
  key: WorkbenchColorKey;
  label: string;
  dot: string;
  topBar: string;
  cardBg: string;
  cardHoverBg: string;
  border: string;
  activeRing: string;
  badgeBg: string;
  badgeText: string;
  titleAccent: string;
}

export const WORKBENCH_COLOR_ORDER: WorkbenchColorKey[] = [
  'amber',
  'emerald',
  'sky',
  'rose',
  'indigo',
  'teal',
  'violet',
  'orange',
  'slate',
];

export const WORKBENCH_COLORS: Record<WorkbenchColorKey, WorkbenchColorSpec> = {
  amber: {
    key: 'amber',
    label: 'عنبري',
    dot: 'bg-amber-600',
    topBar: 'bg-amber-600',
    cardBg: 'bg-white',
    cardHoverBg: 'hover:bg-stone-50/80',
    border: 'border-stone-200/90 hover:border-stone-300',
    activeRing: 'ring-amber-600/35',
    badgeBg: 'bg-amber-50',
    badgeText: 'text-amber-800',
    titleAccent: 'text-stone-900',
  },
  emerald: {
    key: 'emerald',
    label: 'زمردي',
    dot: 'bg-emerald-700',
    topBar: 'bg-emerald-700',
    cardBg: 'bg-white',
    cardHoverBg: 'hover:bg-stone-50/80',
    border: 'border-stone-200/90 hover:border-stone-300',
    activeRing: 'ring-emerald-700/35',
    badgeBg: 'bg-emerald-50',
    badgeText: 'text-emerald-800',
    titleAccent: 'text-stone-900',
  },
  sky: {
    key: 'sky',
    label: 'أزرق سماوي',
    dot: 'bg-sky-700',
    topBar: 'bg-sky-700',
    cardBg: 'bg-white',
    cardHoverBg: 'hover:bg-stone-50/80',
    border: 'border-stone-200/90 hover:border-stone-300',
    activeRing: 'ring-sky-700/35',
    badgeBg: 'bg-sky-50',
    badgeText: 'text-sky-800',
    titleAccent: 'text-stone-900',
  },
  rose: {
    key: 'rose',
    label: 'عنابي ياقوتي',
    dot: 'bg-rose-700',
    topBar: 'bg-rose-700',
    cardBg: 'bg-white',
    cardHoverBg: 'hover:bg-stone-50/80',
    border: 'border-stone-200/90 hover:border-stone-300',
    activeRing: 'ring-rose-700/35',
    badgeBg: 'bg-rose-50',
    badgeText: 'text-rose-800',
    titleAccent: 'text-stone-900',
  },
  indigo: {
    key: 'indigo',
    label: 'نيلي',
    dot: 'bg-indigo-700',
    topBar: 'bg-indigo-700',
    cardBg: 'bg-white',
    cardHoverBg: 'hover:bg-stone-50/80',
    border: 'border-stone-200/90 hover:border-stone-300',
    activeRing: 'ring-indigo-700/35',
    badgeBg: 'bg-indigo-50',
    badgeText: 'text-indigo-800',
    titleAccent: 'text-stone-900',
  },
  teal: {
    key: 'teal',
    label: 'فيروزي',
    dot: 'bg-teal-700',
    topBar: 'bg-teal-700',
    cardBg: 'bg-white',
    cardHoverBg: 'hover:bg-stone-50/80',
    border: 'border-stone-200/90 hover:border-stone-300',
    activeRing: 'ring-teal-700/35',
    badgeBg: 'bg-teal-50',
    badgeText: 'text-teal-800',
    titleAccent: 'text-stone-900',
  },
  violet: {
    key: 'violet',
    label: 'أرجواني',
    dot: 'bg-violet-700',
    topBar: 'bg-violet-700',
    cardBg: 'bg-white',
    cardHoverBg: 'hover:bg-stone-50/80',
    border: 'border-stone-200/90 hover:border-stone-300',
    activeRing: 'ring-violet-700/35',
    badgeBg: 'bg-violet-50',
    badgeText: 'text-violet-800',
    titleAccent: 'text-stone-900',
  },
  orange: {
    key: 'orange',
    label: 'نحاسي',
    dot: 'bg-orange-700',
    topBar: 'bg-orange-700',
    cardBg: 'bg-white',
    cardHoverBg: 'hover:bg-stone-50/80',
    border: 'border-stone-200/90 hover:border-stone-300',
    activeRing: 'ring-orange-700/35',
    badgeBg: 'bg-orange-50',
    badgeText: 'text-orange-800',
    titleAccent: 'text-stone-900',
  },
  slate: {
    key: 'slate',
    label: 'حجري',
    dot: 'bg-stone-500',
    topBar: 'bg-stone-400',
    cardBg: 'bg-white',
    cardHoverBg: 'hover:bg-stone-50/80',
    border: 'border-stone-200/90 hover:border-stone-300',
    activeRing: 'ring-stone-500/35',
    badgeBg: 'bg-stone-100',
    badgeText: 'text-stone-700',
    titleAccent: 'text-stone-900',
  },
};

export interface WorkbenchZoneMeta {
  id: WorkbenchZoneId;
  label: string;
  shortLabel: string;
  description: string;
}

export const WORKBENCH_ZONES: WorkbenchZoneMeta[] = [
  {
    id: 'main',
    label: 'المساحة الرئيسية',
    shortLabel: 'الرئيسية',
    description: 'اللوحة الأساسية للأبحاث والمسائل المركزية',
  },
  {
    id: 'side',
    label: 'المشاريع الجانبية',
    shortLabel: 'مشاريع جانبية',
    description: 'اللوحة اليسرى المتحركة للأفكار والمشاريع الموازية',
  },
  {
    id: 'focus',
    label: 'شريط التركيز الحالي',
    shortLabel: 'التركيز الآن',
    description: 'أهم مسألة إلى 4 مسائل تعمل عليها في هذه الجلسة',
  },
  {
    id: 'reference',
    label: 'مراجع سريعة',
    shortLabel: 'مراجع سريعة',
    description: 'مسائل مرجعية تعود إليها باستمرار أثناء الكتابة',
  },
];

export interface WorkbenchStageMeta {
  id: WorkbenchStage;
  label: string;
  accentText: string;
  headerBg: string;
  dot: string;
}

export const WORKBENCH_STAGES: WorkbenchStageMeta[] = [
  {
    id: 'backlog',
    label: 'قائمة الانتظار',
    accentText: 'text-stone-600',
    headerBg: 'bg-transparent',
    dot: 'bg-stone-400',
  },
  {
    id: 'active',
    label: 'قيد التحرير',
    accentText: 'text-amber-800',
    headerBg: 'bg-transparent',
    dot: 'bg-amber-600',
  },
  {
    id: 'review',
    label: 'مراجعة وتنقيح',
    accentText: 'text-indigo-800',
    headerBg: 'bg-transparent',
    dot: 'bg-indigo-600',
  },
  {
    id: 'done',
    label: 'مكتملة',
    accentText: 'text-emerald-800',
    headerBg: 'bg-transparent',
    dot: 'bg-emerald-700',
  },
];

export interface WorkbenchPriorityMeta {
  id: WorkbenchPriority;
  label: string;
  weight: number;
  textClass: string;
}

export const WORKBENCH_PRIORITIES: WorkbenchPriorityMeta[] = [
  { id: 'urgent', label: 'عاجلة', weight: 4, textClass: 'text-rose-700' },
  { id: 'high', label: 'مهمة', weight: 3, textClass: 'text-amber-800' },
  { id: 'normal', label: 'عادية', weight: 2, textClass: 'text-stone-600' },
  { id: 'low', label: 'منخفضة', weight: 1, textClass: 'text-stone-400' },
];

export const WORKBENCH_PRIORITY_MAP: Record<WorkbenchPriority, WorkbenchPriorityMeta> = {
  urgent: WORKBENCH_PRIORITIES[0],
  high: WORKBENCH_PRIORITIES[1],
  normal: WORKBENCH_PRIORITIES[2],
  low: WORKBENCH_PRIORITIES[3],
};

export const WORKBENCH_STAGE_MAP: Record<WorkbenchStage, WorkbenchStageMeta> = {
  backlog: WORKBENCH_STAGES[0],
  active: WORKBENCH_STAGES[1],
  review: WORKBENCH_STAGES[2],
  done: WORKBENCH_STAGES[3],
};

export const WORKBENCH_ZONE_MAP: Record<WorkbenchZoneId, WorkbenchZoneMeta> = {
  main: WORKBENCH_ZONES[0],
  side: WORKBENCH_ZONES[1],
  focus: WORKBENCH_ZONES[2],
  reference: WORKBENCH_ZONES[3],
};

export const WORKBENCH_LABEL_PRESETS: string[] = [
  'العمل الأساسي',
  'تحقيق جارٍ',
  'مشروع جانبي',
  'مرجع يومي',
  'مراجعة وتنقيح',
  'جمع نقول',
  'مسودة مهمة',
];

export const DEFAULT_WORKBENCH_SIDE_PANEL: WorkbenchSidePanelConfig = {
  isOpen: true,
  mode: 'docked',
  width: 330,
  floatX: 32,
  floatY: 112,
  activeTab: 'side',
  compactCards: false,
  scratchpad: '',
};

export const DEFAULT_WORKBENCH_CONFIG: WorkbenchConfig = {
  entries: [],
  groups: [],
  viewMode: 'grid',
  cardSize: 'comfortable',
  gridColumns: 'auto',
  showFolderBadge: true,
  showSnippet: true,
  showNote: true,
  showProgress: true,
  showChecklist: true,
  showPriority: true,
  showStageBadge: true,
  showFocusDock: true,
  showStatsBar: true,
  workspaceTitle: 'طاولة العمل والمشاريع',
  sessionGoal: '',
  sidePanel: { ...DEFAULT_WORKBENCH_SIDE_PANEL },
};

export function isValidWorkbenchColor(color: unknown): color is WorkbenchColorKey {
  return typeof color === 'string' && color in WORKBENCH_COLORS;
}

export function isValidWorkbenchZone(zone: unknown): zone is WorkbenchZoneId {
  return zone === 'main' || zone === 'side' || zone === 'focus' || zone === 'reference';
}

export function isValidWorkbenchStage(stage: unknown): stage is WorkbenchStage {
  return stage === 'backlog' || stage === 'active' || stage === 'review' || stage === 'done';
}

export function isValidWorkbenchPriority(priority: unknown): priority is WorkbenchPriority {
  return priority === 'low' || priority === 'normal' || priority === 'high' || priority === 'urgent';
}

function clampNumber(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function sanitizeSidePanelConfig(
  incoming: Partial<WorkbenchSidePanelConfig> | null | undefined
): WorkbenchSidePanelConfig {
  const src = incoming && typeof incoming === 'object' ? incoming : {};
  const mode = src.mode === 'floating' || src.mode === 'docked' ? src.mode : DEFAULT_WORKBENCH_SIDE_PANEL.mode;
  const activeTab =
    src.activeTab === 'side' || src.activeTab === 'reference' || src.activeTab === 'all_secondary'
      ? src.activeTab
      : DEFAULT_WORKBENCH_SIDE_PANEL.activeTab;
  const width =
    typeof src.width === 'number' && Number.isFinite(src.width)
      ? clampNumber(src.width, 260, 520)
      : DEFAULT_WORKBENCH_SIDE_PANEL.width;
  const floatX =
    typeof src.floatX === 'number' && Number.isFinite(src.floatX)
      ? clampNumber(src.floatX, 8, 2400)
      : DEFAULT_WORKBENCH_SIDE_PANEL.floatX;
  const floatY =
    typeof src.floatY === 'number' && Number.isFinite(src.floatY)
      ? clampNumber(src.floatY, 8, 1600)
      : DEFAULT_WORKBENCH_SIDE_PANEL.floatY;

  return {
    isOpen: typeof src.isOpen === 'boolean' ? src.isOpen : DEFAULT_WORKBENCH_SIDE_PANEL.isOpen,
    mode,
    width,
    floatX,
    floatY,
    activeTab,
    compactCards:
      typeof src.compactCards === 'boolean'
        ? src.compactCards
        : DEFAULT_WORKBENCH_SIDE_PANEL.compactCards,
    scratchpad: typeof src.scratchpad === 'string' ? src.scratchpad.slice(0, 2000) : '',
  };
}

/**
 * Picks the least-used color from the 9-color palette so newly added Masail
 * automatically stand out with distinct colors.
 */
export function pickNextDistinctColor(entries: WorkbenchEntry[]): WorkbenchColorKey {
  const counts = new Map<WorkbenchColorKey, number>();
  for (const c of WORKBENCH_COLOR_ORDER) counts.set(c, 0);
  for (const entry of entries || []) {
    if (isValidWorkbenchColor(entry.color)) {
      counts.set(entry.color, (counts.get(entry.color) || 0) + 1);
    }
  }
  let bestColor: WorkbenchColorKey = WORKBENCH_COLOR_ORDER[0];
  let bestCount = Infinity;
  for (const c of WORKBENCH_COLOR_ORDER) {
    const count = counts.get(c) || 0;
    if (count < bestCount) {
      bestCount = count;
      bestColor = c;
    }
  }
  return bestColor;
}

function sanitizeChecklist(raw: unknown): WorkbenchChecklistItem[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkbenchChecklistItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length && out.length < 25; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const text = typeof (item as any).text === 'string' ? (item as any).text.trim().slice(0, 120) : '';
    if (!text) continue;
    const id =
      typeof (item as any).id === 'string' && (item as any).id.trim()
        ? (item as any).id.trim().slice(0, 48)
        : `chk_${i}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, text, done: Boolean((item as any).done) });
  }
  return out;
}

export function sanitizeWorkbenchConfig(
  incoming: Partial<WorkbenchConfig> | null | undefined
): WorkbenchConfig {
  const src = incoming && typeof incoming === 'object' ? incoming : {};

  const seenGroupIds = new Set<string>();
  const rawGroups = Array.isArray(src.groups) ? src.groups : [];
  const groups: WorkbenchGroup[] = [];
  for (let i = 0; i < rawGroups.length; i++) {
    const g = rawGroups[i];
    if (!g || typeof g !== 'object') continue;
    const id = typeof g.id === 'string' && g.id.trim() ? g.id.trim().slice(0, 64) : '';
    const name = typeof g.name === 'string' && g.name.trim() ? g.name.trim().slice(0, 60) : '';
    if (!id || !name || seenGroupIds.has(id)) continue;
    seenGroupIds.add(id);
    groups.push({
      id,
      name,
      color: isValidWorkbenchColor(g.color) ? g.color : 'amber',
      order: typeof g.order === 'number' && Number.isFinite(g.order) ? g.order : groups.length,
      collapsed: Boolean(g.collapsed),
    });
  }
  groups.sort((a, b) => a.order - b.order);

  const seenMasalaIds = new Set<string>();
  const rawEntries = Array.isArray(src.entries) ? src.entries : [];
  const entries: WorkbenchEntry[] = [];
  for (let i = 0; i < rawEntries.length; i++) {
    const e = rawEntries[i];
    if (!e || typeof e !== 'object') continue;
    const masalaId = typeof e.masalaId === 'string' && e.masalaId.trim() ? e.masalaId.trim() : '';
    if (!masalaId || seenMasalaIds.has(masalaId)) continue;
    seenMasalaIds.add(masalaId);
    const groupId =
      typeof e.groupId === 'string' && seenGroupIds.has(e.groupId) ? e.groupId : null;
    const progress =
      typeof e.progress === 'number' && Number.isFinite(e.progress)
        ? clampNumber(e.progress, 0, 100)
        : undefined;
    const targetWords =
      typeof e.targetWords === 'number' && Number.isFinite(e.targetWords) && e.targetWords > 0
        ? clampNumber(e.targetWords, 50, 200000)
        : undefined;

    entries.push({
      masalaId,
      color: isValidWorkbenchColor(e.color)
        ? e.color
        : WORKBENCH_COLOR_ORDER[entries.length % WORKBENCH_COLOR_ORDER.length],
      customLabel: typeof e.customLabel === 'string' ? e.customLabel.trim().slice(0, 48) : '',
      note: typeof e.note === 'string' ? e.note.trim().slice(0, 240) : '',
      groupId,
      zone: isValidWorkbenchZone(e.zone) ? e.zone : 'main',
      stage: isValidWorkbenchStage(e.stage) ? e.stage : 'active',
      priority: isValidWorkbenchPriority(e.priority) ? e.priority : 'normal',
      progress,
      targetWords,
      dueLabel: typeof e.dueLabel === 'string' ? e.dueLabel.trim().slice(0, 40) : '',
      checklist: sanitizeChecklist(e.checklist),
      pinnedTop: Boolean(e.pinnedTop),
      order: typeof e.order === 'number' && Number.isFinite(e.order) ? e.order : entries.length,
      addedAt: typeof e.addedAt === 'string' && e.addedAt ? e.addedAt : new Date().toISOString(),
    });
  }
  entries.sort((a, b) => a.order - b.order);

  const viewMode =
    src.viewMode === 'list' ||
    src.viewMode === 'grouped' ||
    src.viewMode === 'kanban' ||
    src.viewMode === 'grid'
      ? src.viewMode
      : DEFAULT_WORKBENCH_CONFIG.viewMode;
  const cardSize =
    src.cardSize === 'compact' || src.cardSize === 'comfortable' || src.cardSize === 'spacious'
      ? src.cardSize
      : DEFAULT_WORKBENCH_CONFIG.cardSize;
  const gridColumns =
    src.gridColumns === 2 || src.gridColumns === 3 || src.gridColumns === 4 || src.gridColumns === 'auto'
      ? src.gridColumns
      : DEFAULT_WORKBENCH_CONFIG.gridColumns;

  return {
    entries,
    groups,
    viewMode,
    cardSize,
    gridColumns,
    showFolderBadge:
      typeof src.showFolderBadge === 'boolean'
        ? src.showFolderBadge
        : DEFAULT_WORKBENCH_CONFIG.showFolderBadge,
    showSnippet:
      typeof src.showSnippet === 'boolean'
        ? src.showSnippet
        : DEFAULT_WORKBENCH_CONFIG.showSnippet,
    showNote:
      typeof src.showNote === 'boolean'
        ? src.showNote
        : DEFAULT_WORKBENCH_CONFIG.showNote,
    showProgress:
      typeof src.showProgress === 'boolean'
        ? src.showProgress
        : DEFAULT_WORKBENCH_CONFIG.showProgress,
    showChecklist:
      typeof src.showChecklist === 'boolean'
        ? src.showChecklist
        : DEFAULT_WORKBENCH_CONFIG.showChecklist,
    showPriority:
      typeof src.showPriority === 'boolean'
        ? src.showPriority
        : DEFAULT_WORKBENCH_CONFIG.showPriority,
    showStageBadge:
      typeof src.showStageBadge === 'boolean'
        ? src.showStageBadge
        : DEFAULT_WORKBENCH_CONFIG.showStageBadge,
    showFocusDock:
      typeof src.showFocusDock === 'boolean'
        ? src.showFocusDock
        : DEFAULT_WORKBENCH_CONFIG.showFocusDock,
    showStatsBar:
      typeof src.showStatsBar === 'boolean'
        ? src.showStatsBar
        : DEFAULT_WORKBENCH_CONFIG.showStatsBar,
    workspaceTitle:
      typeof src.workspaceTitle === 'string' && src.workspaceTitle.trim()
        ? src.workspaceTitle.trim().slice(0, 60)
        : DEFAULT_WORKBENCH_CONFIG.workspaceTitle,
    sessionGoal: typeof src.sessionGoal === 'string' ? src.sessionGoal.trim().slice(0, 140) : '',
    sidePanel: sanitizeSidePanelConfig(src.sidePanel),
  };
}

export function addMasalaToWorkbench(
  config: WorkbenchConfig,
  masalaId: string,
  options?: {
    color?: WorkbenchColorKey;
    customLabel?: string;
    note?: string;
    groupId?: string | null;
    zone?: WorkbenchZoneId;
    stage?: WorkbenchStage;
    priority?: WorkbenchPriority;
    targetWords?: number;
    dueLabel?: string;
    nowIso?: string;
  }
): WorkbenchConfig {
  if (!masalaId) return config;
  const existing = config.entries.find((e) => e.masalaId === masalaId);
  if (existing) {
    // If caller explicitly targets a different zone, move it cleanly
    if (options?.zone && (existing.zone || 'main') !== options.zone) {
      return moveMasalaToZone(config, masalaId, options.zone);
    }
    return config;
  }

  const color =
    options?.color && isValidWorkbenchColor(options.color)
      ? options.color
      : pickNextDistinctColor(config.entries);

  const nextOrder =
    config.entries.length > 0
      ? Math.max(...config.entries.map((e) => e.order)) + 1
      : 0;

  const entry: WorkbenchEntry = {
    masalaId,
    color,
    customLabel: (options?.customLabel || '').trim().slice(0, 48),
    note: (options?.note || '').trim().slice(0, 240),
    groupId: options?.groupId ?? null,
    zone: isValidWorkbenchZone(options?.zone) ? options.zone : 'main',
    stage: isValidWorkbenchStage(options?.stage) ? options.stage : 'active',
    priority: isValidWorkbenchPriority(options?.priority) ? options.priority : 'normal',
    targetWords:
      typeof options?.targetWords === 'number' && options.targetWords > 0
        ? clampNumber(options.targetWords, 50, 200000)
        : undefined,
    dueLabel: (options?.dueLabel || '').trim().slice(0, 40),
    checklist: [],
    pinnedTop: false,
    order: nextOrder,
    addedAt: options?.nowIso || new Date().toISOString(),
  };

  return {
    ...config,
    entries: [...config.entries, entry],
  };
}

export function removeMasalaFromWorkbench(
  config: WorkbenchConfig,
  masalaId: string
): WorkbenchConfig {
  const filtered = config.entries
    .filter((e) => e.masalaId !== masalaId)
    .map((e, idx) => ({ ...e, order: idx }));
  return {
    ...config,
    entries: filtered,
  };
}

export function updateWorkbenchEntry(
  config: WorkbenchConfig,
  masalaId: string,
  patch: Partial<Omit<WorkbenchEntry, 'masalaId'>>
): WorkbenchConfig {
  return {
    ...config,
    entries: config.entries.map((entry) => {
      if (entry.masalaId !== masalaId) return entry;
      return {
        ...entry,
        ...patch,
        color:
          patch.color !== undefined && isValidWorkbenchColor(patch.color)
            ? patch.color
            : entry.color,
        zone:
          patch.zone !== undefined && isValidWorkbenchZone(patch.zone)
            ? patch.zone
            : entry.zone || 'main',
        stage:
          patch.stage !== undefined && isValidWorkbenchStage(patch.stage)
            ? patch.stage
            : entry.stage || 'active',
        priority:
          patch.priority !== undefined && isValidWorkbenchPriority(patch.priority)
            ? patch.priority
            : entry.priority || 'normal',
        progress:
          patch.progress !== undefined
            ? patch.progress === null
              ? undefined
              : clampNumber(patch.progress, 0, 100)
            : entry.progress,
        targetWords:
          patch.targetWords !== undefined
            ? patch.targetWords && patch.targetWords > 0
              ? clampNumber(patch.targetWords, 50, 200000)
              : undefined
            : entry.targetWords,
        customLabel:
          patch.customLabel !== undefined
            ? patch.customLabel.slice(0, 48)
            : entry.customLabel,
        note: patch.note !== undefined ? patch.note.slice(0, 240) : entry.note,
        dueLabel: patch.dueLabel !== undefined ? patch.dueLabel.slice(0, 40) : entry.dueLabel,
      };
    }),
  };
}

export function moveMasalaToZone(
  config: WorkbenchConfig,
  masalaId: string,
  targetZone: WorkbenchZoneId
): WorkbenchConfig {
  if (!isValidWorkbenchZone(targetZone)) return config;
  const sidePanel = sanitizeSidePanelConfig(config.sidePanel);
  const nextSidePanel: WorkbenchSidePanelConfig =
    targetZone === 'side' || targetZone === 'reference'
      ? {
          ...sidePanel,
          isOpen: true,
          activeTab:
            sidePanel.activeTab === 'all_secondary'
              ? 'all_secondary'
              : targetZone === 'reference'
                ? 'reference'
                : 'side',
        }
      : sidePanel;

  return {
    ...updateWorkbenchEntry(config, masalaId, { zone: targetZone }),
    showFocusDock: targetZone === 'focus' ? true : config.showFocusDock,
    sidePanel: nextSidePanel,
  };
}

export function setMasalaStage(
  config: WorkbenchConfig,
  masalaId: string,
  stage: WorkbenchStage
): WorkbenchConfig {
  if (!isValidWorkbenchStage(stage)) return config;
  const patch: Partial<Omit<WorkbenchEntry, 'masalaId'>> = { stage };
  if (stage === 'done') {
    patch.progress = 100;
  }
  return updateWorkbenchEntry(config, masalaId, patch);
}

export function addChecklistItem(
  config: WorkbenchConfig,
  masalaId: string,
  text: string
): WorkbenchConfig {
  const clean = (text || '').trim().slice(0, 120);
  if (!clean) return config;
  return {
    ...config,
    entries: config.entries.map((entry) => {
      if (entry.masalaId !== masalaId) return entry;
      const list = [...(entry.checklist || [])];
      if (list.length >= 25) return entry;
      list.push({
        id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        text: clean,
        done: false,
      });
      const doneCount = list.filter((c) => c.done).length;
      return {
        ...entry,
        checklist: list,
        progress: Math.round((doneCount / list.length) * 100),
      };
    }),
  };
}

export function toggleChecklistItem(
  config: WorkbenchConfig,
  masalaId: string,
  itemId: string
): WorkbenchConfig {
  return {
    ...config,
    entries: config.entries.map((entry) => {
      if (entry.masalaId !== masalaId) return entry;
      const list = (entry.checklist || []).map((c) =>
        c.id === itemId ? { ...c, done: !c.done } : c
      );
      if (list.length === 0) return entry;
      const doneCount = list.filter((c) => c.done).length;
      return {
        ...entry,
        checklist: list,
        progress: Math.round((doneCount / list.length) * 100),
      };
    }),
  };
}

export function removeChecklistItem(
  config: WorkbenchConfig,
  masalaId: string,
  itemId: string
): WorkbenchConfig {
  return {
    ...config,
    entries: config.entries.map((entry) => {
      if (entry.masalaId !== masalaId) return entry;
      const list = (entry.checklist || []).filter((c) => c.id !== itemId);
      const nextProgress =
        list.length > 0
          ? Math.round((list.filter((c) => c.done).length / list.length) * 100)
          : entry.progress;
      return {
        ...entry,
        checklist: list,
        progress: nextProgress,
      };
    }),
  };
}

export function bulkUpdateWorkbenchEntries(
  config: WorkbenchConfig,
  masalaIds: string[],
  patch: Partial<Omit<WorkbenchEntry, 'masalaId'>>
): WorkbenchConfig {
  const idSet = new Set(masalaIds);
  if (idSet.size === 0) return config;
  let next = config;
  for (const id of idSet) {
    next = updateWorkbenchEntry(next, id, patch);
  }
  if (patch.zone === 'focus') {
    next = { ...next, showFocusDock: true };
  }
  if (patch.zone === 'side' || patch.zone === 'reference') {
    const sp = sanitizeSidePanelConfig(next.sidePanel);
    next = { ...next, sidePanel: { ...sp, isOpen: true } };
  }
  return next;
}

export function bulkRemoveWorkbenchEntries(
  config: WorkbenchConfig,
  masalaIds: string[]
): WorkbenchConfig {
  const idSet = new Set(masalaIds);
  if (idSet.size === 0) return config;
  return {
    ...config,
    entries: config.entries
      .filter((e) => !idSet.has(e.masalaId))
      .map((e, idx) => ({ ...e, order: idx })),
  };
}

export function updateSidePanelConfig(
  config: WorkbenchConfig,
  patch: Partial<WorkbenchSidePanelConfig>
): WorkbenchConfig {
  const current = sanitizeSidePanelConfig(config.sidePanel);
  return {
    ...config,
    sidePanel: sanitizeSidePanelConfig({ ...current, ...patch }),
  };
}

export function moveWorkbenchEntry(
  config: WorkbenchConfig,
  masalaId: string,
  direction: 'up' | 'down'
): WorkbenchConfig {
  const ordered = [...config.entries].sort((a, b) => a.order - b.order);
  const idx = ordered.findIndex((e) => e.masalaId === masalaId);
  if (idx === -1) return config;
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= ordered.length) return config;

  const temp = ordered[idx];
  ordered[idx] = ordered[swapIdx];
  ordered[swapIdx] = temp;

  return {
    ...config,
    entries: ordered.map((e, i) => ({ ...e, order: i })),
  };
}

export function reorderWorkbenchEntriesByIds(
  config: WorkbenchConfig,
  sourceMasalaId: string,
  targetMasalaId: string
): WorkbenchConfig {
  if (!sourceMasalaId || !targetMasalaId || sourceMasalaId === targetMasalaId) return config;
  const ordered = [...config.entries].sort((a, b) => a.order - b.order);
  const fromIdx = ordered.findIndex((e) => e.masalaId === sourceMasalaId);
  const toIdx = ordered.findIndex((e) => e.masalaId === targetMasalaId);
  if (fromIdx === -1 || toIdx === -1) return config;

  const targetZone = ordered[toIdx].zone || 'main';
  const [moved] = ordered.splice(fromIdx, 1);
  // If dragged onto a card in another zone, adopt that zone seamlessly
  const updatedMoved: WorkbenchEntry = { ...moved, zone: targetZone };
  ordered.splice(toIdx, 0, updatedMoved);

  return {
    ...config,
    entries: ordered.map((e, i) => ({ ...e, order: i })),
  };
}

export function autoColorAllEntries(config: WorkbenchConfig): WorkbenchConfig {
  const ordered = [...config.entries].sort((a, b) => a.order - b.order);
  return {
    ...config,
    entries: ordered.map((entry, idx) => ({
      ...entry,
      color: WORKBENCH_COLOR_ORDER[idx % WORKBENCH_COLOR_ORDER.length],
    })),
  };
}

export function createWorkbenchGroup(
  config: WorkbenchConfig,
  name: string,
  color?: WorkbenchColorKey
): WorkbenchConfig {
  const cleanName = (name || '').trim().slice(0, 60);
  if (!cleanName) return config;
  const nextOrder =
    config.groups.length > 0 ? Math.max(...config.groups.map((g) => g.order)) + 1 : 0;
  const nextColor =
    color && isValidWorkbenchColor(color)
      ? color
      : WORKBENCH_COLOR_ORDER[config.groups.length % WORKBENCH_COLOR_ORDER.length];

  const group: WorkbenchGroup = {
    id: `wbg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    color: nextColor,
    order: nextOrder,
    collapsed: false,
  };

  return {
    ...config,
    groups: [...config.groups, group],
  };
}

export function updateWorkbenchGroup(
  config: WorkbenchConfig,
  groupId: string,
  patch: Partial<Omit<WorkbenchGroup, 'id'>>
): WorkbenchConfig {
  return {
    ...config,
    groups: config.groups.map((g) => {
      if (g.id !== groupId) return g;
      return {
        ...g,
        ...patch,
        name: patch.name !== undefined ? patch.name.trim().slice(0, 60) || g.name : g.name,
        color:
          patch.color !== undefined && isValidWorkbenchColor(patch.color)
            ? patch.color
            : g.color,
      };
    }),
  };
}

export function deleteWorkbenchGroup(
  config: WorkbenchConfig,
  groupId: string
): WorkbenchConfig {
  return {
    ...config,
    groups: config.groups
      .filter((g) => g.id !== groupId)
      .map((g, idx) => ({ ...g, order: idx })),
    entries: config.entries.map((e) =>
      e.groupId === groupId ? { ...e, groupId: null } : e
    ),
  };
}

export function computeEntryEffectiveProgress(entry: WorkbenchEntry, wordCount: number): number | null {
  if (typeof entry.progress === 'number' && Number.isFinite(entry.progress)) {
    return clampNumber(entry.progress, 0, 100);
  }
  if (entry.checklist && entry.checklist.length > 0) {
    const done = entry.checklist.filter((c) => c.done).length;
    return Math.round((done / entry.checklist.length) * 100);
  }
  if (entry.targetWords && entry.targetWords > 0) {
    return clampNumber((wordCount / entry.targetWords) * 100, 0, 100);
  }
  if (entry.stage === 'done') return 100;
  return null;
}

export interface WorkbenchMetrics {
  totalEntries: number;
  mainCount: number;
  sideCount: number;
  focusCount: number;
  referenceCount: number;
  distinctFolders: number;
  totalWords: number;
  checklistTotal: number;
  checklistDone: number;
  stageCounts: Record<WorkbenchStage, number>;
  usedColors: WorkbenchColorKey[];
}

export function computeWorkbenchMetrics(
  config: WorkbenchConfig,
  masail: Masala[]
): WorkbenchMetrics {
  const activeMap = new Map<string, Masala>();
  for (const m of masail || []) {
    if (!m.isDeleted && !m.isArchived) activeMap.set(m.id, m);
  }

  const folderIds = new Set<string>();
  const usedColors = new Set<WorkbenchColorKey>();
  const stageCounts: Record<WorkbenchStage, number> = {
    backlog: 0,
    active: 0,
    review: 0,
    done: 0,
  };

  let totalEntries = 0;
  let mainCount = 0;
  let sideCount = 0;
  let focusCount = 0;
  let referenceCount = 0;
  let totalWords = 0;
  let checklistTotal = 0;
  let checklistDone = 0;

  for (const e of config.entries || []) {
    const m = activeMap.get(e.masalaId);
    if (!m) continue;
    totalEntries++;
    usedColors.add(e.color);
    if (m.folderId) folderIds.add(m.folderId);

    const z = e.zone || 'main';
    if (z === 'side') sideCount++;
    else if (z === 'focus') focusCount++;
    else if (z === 'reference') referenceCount++;
    else mainCount++;

    const st = e.stage || 'active';
    stageCounts[st] = (stageCounts[st] || 0) + 1;

    totalWords += typeof m.wordCount === 'number' ? m.wordCount : countWords(m.plainText || '');
    if (e.checklist && e.checklist.length > 0) {
      checklistTotal += e.checklist.length;
      checklistDone += e.checklist.filter((c) => c.done).length;
    }
  }

  return {
    totalEntries,
    mainCount,
    sideCount,
    focusCount,
    referenceCount,
    distinctFolders: folderIds.size,
    totalWords,
    checklistTotal,
    checklistDone,
    stageCounts,
    usedColors: WORKBENCH_COLOR_ORDER.filter((c) => usedColors.has(c)),
  };
}

export interface ResolvedWorkbenchItem {
  entry: WorkbenchEntry;
  masala: Masala;
  folder?: Folder;
  colorSpec: WorkbenchColorSpec;
  wordCount: number;
  effectiveProgress: number | null;
}

export type WorkbenchSortBy =
  | 'manual'
  | 'recent'
  | 'priority'
  | 'progress'
  | 'words'
  | 'color'
  | 'title';

export function resolveAndFilterWorkbenchItems(params: {
  config: WorkbenchConfig;
  masail: Masala[];
  folders: Folder[];
  searchQuery?: string;
  colorFilter?: WorkbenchColorKey | 'all';
  groupFilter?: string | 'all' | 'ungrouped';
  zoneFilter?: WorkbenchZoneId | WorkbenchZoneId[] | 'all';
  stageFilter?: WorkbenchStage | 'all';
  priorityFilter?: WorkbenchPriority | 'all';
  sortBy?: WorkbenchSortBy;
}): ResolvedWorkbenchItem[] {
  const {
    config,
    masail,
    folders,
    searchQuery = '',
    colorFilter = 'all',
    groupFilter = 'all',
    zoneFilter = 'all',
    stageFilter = 'all',
    priorityFilter = 'all',
    sortBy = 'manual',
  } = params;

  const masalaMap = new Map<string, Masala>();
  for (const m of masail || []) {
    if (!m.isDeleted && !m.isArchived) {
      masalaMap.set(m.id, m);
    }
  }

  const folderMap = new Map<string, Folder>();
  for (const f of folders || []) {
    folderMap.set(f.id, f);
  }

  const q = searchQuery.trim().toLowerCase();
  const allowedZones = Array.isArray(zoneFilter) ? new Set(zoneFilter) : null;

  const resolved: ResolvedWorkbenchItem[] = [];
  for (const entry of config.entries || []) {
    const masala = masalaMap.get(entry.masalaId);
    if (!masala) continue;

    const entryZone: WorkbenchZoneId = entry.zone || 'main';
    if (allowedZones) {
      if (!allowedZones.has(entryZone)) continue;
    } else if (zoneFilter !== 'all' && entryZone !== zoneFilter) {
      continue;
    }

    if (colorFilter !== 'all' && entry.color !== colorFilter) continue;

    const entryStage: WorkbenchStage = entry.stage || 'active';
    if (stageFilter !== 'all' && entryStage !== stageFilter) continue;

    const entryPriority: WorkbenchPriority = entry.priority || 'normal';
    if (priorityFilter !== 'all' && entryPriority !== priorityFilter) continue;

    if (groupFilter === 'ungrouped') {
      if (entry.groupId) continue;
    } else if (groupFilter !== 'all') {
      if (entry.groupId !== groupFilter) continue;
    }

    const folder = masala.folderId ? folderMap.get(masala.folderId) : undefined;

    if (q) {
      const hitTitle = (masala.title || '').toLowerCase().includes(q);
      const hitLabel = (entry.customLabel || '').toLowerCase().includes(q);
      const hitNote = (entry.note || '').toLowerCase().includes(q);
      const hitDue = (entry.dueLabel || '').toLowerCase().includes(q);
      const hitFolder = (folder?.name || '').toLowerCase().includes(q);
      const hitTags = (masala.tags || []).some((t) => t.toLowerCase().includes(q));
      const hitChecklist = (entry.checklist || []).some((c) => c.text.toLowerCase().includes(q));
      if (!hitTitle && !hitLabel && !hitNote && !hitDue && !hitFolder && !hitTags && !hitChecklist) {
        continue;
      }
    }

    const wc =
      typeof masala.wordCount === 'number' ? masala.wordCount : countWords(masala.plainText || '');
    const effectiveProgress = computeEntryEffectiveProgress(entry, wc);

    resolved.push({
      entry: {
        ...entry,
        zone: entryZone,
        stage: entryStage,
        priority: entryPriority,
      },
      masala,
      folder,
      colorSpec: WORKBENCH_COLORS[entry.color] || WORKBENCH_COLORS.amber,
      wordCount: wc,
      effectiveProgress,
    });
  }

  resolved.sort((a, b) => {
    // Pinned-to-top items always surface first
    if (Boolean(a.entry.pinnedTop) !== Boolean(b.entry.pinnedTop)) {
      return a.entry.pinnedTop ? -1 : 1;
    }

    if (sortBy === 'recent') {
      const tb = new Date(getEffectiveEditTimestamp(b.masala)).getTime() || 0;
      const ta = new Date(getEffectiveEditTimestamp(a.masala)).getTime() || 0;
      return tb - ta;
    }

    if (sortBy === 'priority') {
      const wb = WORKBENCH_PRIORITY_MAP[b.entry.priority || 'normal'].weight;
      const wa = WORKBENCH_PRIORITY_MAP[a.entry.priority || 'normal'].weight;
      if (wb !== wa) return wb - wa;
      return a.entry.order - b.entry.order;
    }

    if (sortBy === 'progress') {
      const pb = b.effectiveProgress ?? -1;
      const pa = a.effectiveProgress ?? -1;
      if (pb !== pa) return pb - pa;
      return a.entry.order - b.entry.order;
    }

    if (sortBy === 'words') {
      if (b.wordCount !== a.wordCount) return b.wordCount - a.wordCount;
      return a.entry.order - b.entry.order;
    }

    if (sortBy === 'color') {
      const idxA = WORKBENCH_COLOR_ORDER.indexOf(a.entry.color);
      const idxB = WORKBENCH_COLOR_ORDER.indexOf(b.entry.color);
      if (idxA !== idxB) return idxA - idxB;
      return a.entry.order - b.entry.order;
    }

    if (sortBy === 'title') {
      return (a.masala.title || '').localeCompare(b.masala.title || '', 'ar');
    }

    return a.entry.order - b.entry.order;
  });

  return resolved;
}
