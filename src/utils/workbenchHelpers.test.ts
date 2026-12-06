import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKBENCH_COLOR_ORDER,
  DEFAULT_WORKBENCH_CONFIG,
  DEFAULT_WORKBENCH_SIDE_PANEL,
  pickNextDistinctColor,
  sanitizeSidePanelConfig,
  sanitizeWorkbenchConfig,
  addMasalaToWorkbench,
  removeMasalaFromWorkbench,
  updateWorkbenchEntry,
  moveMasalaToZone,
  setMasalaStage,
  addChecklistItem,
  toggleChecklistItem,
  removeChecklistItem,
  bulkUpdateWorkbenchEntries,
  bulkRemoveWorkbenchEntries,
  updateSidePanelConfig,
  moveWorkbenchEntry,
  reorderWorkbenchEntriesByIds,
  autoColorAllEntries,
  createWorkbenchGroup,
  updateWorkbenchGroup,
  deleteWorkbenchGroup,
  computeEntryEffectiveProgress,
  computeWorkbenchMetrics,
  resolveAndFilterWorkbenchItems,
} from './workbenchHelpers';
import { Folder, Masala } from '../types';

function makeMasala(overrides: Partial<Masala> & { id: string; title: string }): Masala {
  return {
    content: {},
    plainText: '',
    tags: [],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    ...overrides,
  };
}

test('pickNextDistinctColor cycles across unused palette colors for distinct cards', () => {
  let cfg = DEFAULT_WORKBENCH_CONFIG;
  const picked: string[] = [];
  for (let i = 0; i < WORKBENCH_COLOR_ORDER.length; i++) {
    const next = pickNextDistinctColor(cfg.entries);
    picked.push(next);
    cfg = addMasalaToWorkbench(cfg, `m${i}`);
  }
  assert.deepEqual(picked, WORKBENCH_COLOR_ORDER);
  // 10th item wraps back to least-used color ('amber')
  assert.equal(pickNextDistinctColor(cfg.entries), WORKBENCH_COLOR_ORDER[0]);
});

test('addMasalaToWorkbench deduplicates, preserves custom options, and removeMasalaFromWorkbench re-indexes order', () => {
  let cfg = DEFAULT_WORKBENCH_CONFIG;
  cfg = addMasalaToWorkbench(cfg, 'm1', {
    color: 'emerald',
    customLabel: '  العمل الأساسي  ',
    note: '  مراجعة كلام ابن تيمية  ',
    nowIso: '2026-11-23T10:00:00Z',
  });
  cfg = addMasalaToWorkbench(cfg, 'm2');
  // Duplicate add is a no-op
  const duplicate = addMasalaToWorkbench(cfg, 'm1', { color: 'rose' });
  assert.equal(duplicate.entries.length, 2);
  assert.equal(duplicate.entries[0].color, 'emerald');
  assert.equal(duplicate.entries[0].customLabel, 'العمل الأساسي');
  assert.equal(duplicate.entries[0].note, 'مراجعة كلام ابن تيمية');
  assert.equal(duplicate.entries[1].color, 'amber');

  const removed = removeMasalaFromWorkbench(cfg, 'm1');
  assert.equal(removed.entries.length, 1);
  assert.equal(removed.entries[0].masalaId, 'm2');
  assert.equal(removed.entries[0].order, 0);
});

test('updateWorkbenchEntry, moveWorkbenchEntry, reorderWorkbenchEntriesByIds, and autoColorAllEntries work deterministically', () => {
  let cfg = DEFAULT_WORKBENCH_CONFIG;
  cfg = addMasalaToWorkbench(cfg, 'm1', { color: 'slate' });
  cfg = addMasalaToWorkbench(cfg, 'm2', { color: 'slate' });
  cfg = addMasalaToWorkbench(cfg, 'm3', { color: 'slate' });

  cfg = updateWorkbenchEntry(cfg, 'm2', {
    color: 'indigo',
    customLabel: 'تحقيق جارٍ',
    pinnedTop: true,
  });
  assert.equal(cfg.entries[1].color, 'indigo');
  assert.equal(cfg.entries[1].customLabel, 'تحقيق جارٍ');
  assert.equal(cfg.entries[1].pinnedTop, true);

  // Move m3 up -> order becomes [m1, m3, m2]
  cfg = moveWorkbenchEntry(cfg, 'm3', 'up');
  assert.deepEqual(
    cfg.entries.map((e) => e.masalaId),
    ['m1', 'm3', 'm2']
  );

  // Drag reorder m2 to m1 -> [m2, m1, m3]
  cfg = reorderWorkbenchEntriesByIds(cfg, 'm2', 'm1');
  assert.deepEqual(
    cfg.entries.map((e) => e.masalaId),
    ['m2', 'm1', 'm3']
  );

  // Auto-color assigns distinct sequential colors
  cfg = autoColorAllEntries(cfg);
  assert.deepEqual(
    cfg.entries.map((e) => e.color),
    [WORKBENCH_COLOR_ORDER[0], WORKBENCH_COLOR_ORDER[1], WORKBENCH_COLOR_ORDER[2]]
  );
});

test('workbench group CRUD creates, updates, and unassigns entries on delete', () => {
  let cfg = DEFAULT_WORKBENCH_CONFIG;
  cfg = createWorkbenchGroup(cfg, 'بحوث العقيدة', 'teal');
  assert.equal(cfg.groups.length, 1);
  const groupId = cfg.groups[0].id;
  assert.equal(cfg.groups[0].name, 'بحوث العقيدة');
  assert.equal(cfg.groups[0].color, 'teal');

  cfg = addMasalaToWorkbench(cfg, 'm1', { groupId });
  assert.equal(cfg.entries[0].groupId, groupId);

  cfg = updateWorkbenchGroup(cfg, groupId, { name: 'العقيدة والتوحيد', collapsed: true });
  assert.equal(cfg.groups[0].name, 'العقيدة والتوحيد');
  assert.equal(cfg.groups[0].collapsed, true);

  cfg = deleteWorkbenchGroup(cfg, groupId);
  assert.equal(cfg.groups.length, 0);
  assert.equal(cfg.entries[0].groupId, null);
});

test('resolveAndFilterWorkbenchItems enforces pinnedTop, filters by color/group/search, ignores deleted, and sorts properly', () => {
  const folders: Folder[] = [
    { id: 'f1', name: 'الأسماء والصفات', order: 0, createdAt: '2026-01-01T00:00:00Z' },
    { id: 'f2', name: 'الفقه', order: 1, createdAt: '2026-01-01T00:00:00Z' },
  ];

  const masail: Masala[] = [
    makeMasala({
      id: 'm1',
      title: 'مسألة الاستواء',
      folderId: 'f1',
      lastEditedAt: '2026-11-20T08:00:00Z',
    }),
    makeMasala({
      id: 'm2',
      title: 'مسألة البيع بالتقسيط',
      folderId: 'f2',
      lastEditedAt: '2026-11-23T12:00:00Z',
    }),
    makeMasala({
      id: 'm3',
      title: 'مسألة محذوفة',
      folderId: 'f1',
      isDeleted: true,
      lastEditedAt: '2026-11-23T15:00:00Z',
    }),
    makeMasala({
      id: 'm4',
      title: 'أحكام الطهارة',
      folderId: 'f2',
      lastEditedAt: '2026-11-22T09:00:00Z',
    }),
  ];

  let cfg = DEFAULT_WORKBENCH_CONFIG;
  cfg = createWorkbenchGroup(cfg, 'فقه المعاملات', 'sky');
  const g1 = cfg.groups[0].id;

  cfg = addMasalaToWorkbench(cfg, 'm1', { color: 'amber', customLabel: 'مرجع أساسي' });
  cfg = addMasalaToWorkbench(cfg, 'm2', { color: 'sky', groupId: g1, note: 'تحرير الخلاف' });
  cfg = addMasalaToWorkbench(cfg, 'm3', { color: 'rose' }); // deleted masala
  cfg = addMasalaToWorkbench(cfg, 'm4', { color: 'emerald' });
  cfg = updateWorkbenchEntry(cfg, 'm4', { pinnedTop: true });

  // Manual sort puts pinnedTop (m4) first, skips deleted (m3)
  const manual = resolveAndFilterWorkbenchItems({ config: cfg, masail, folders, sortBy: 'manual' });
  assert.deepEqual(
    manual.map((i) => i.masala.id),
    ['m4', 'm1', 'm2']
  );

  // Recent sort keeps pinnedTop (m4) first, then m2 (newer) before m1 (older)
  const recent = resolveAndFilterWorkbenchItems({ config: cfg, masail, folders, sortBy: 'recent' });
  assert.deepEqual(
    recent.map((i) => i.masala.id),
    ['m4', 'm2', 'm1']
  );

  // Filter by color
  const skyOnly = resolveAndFilterWorkbenchItems({
    config: cfg,
    masail,
    folders,
    colorFilter: 'sky',
  });
  assert.deepEqual(
    skyOnly.map((i) => i.masala.id),
    ['m2']
  );

  // Filter by group & ungrouped
  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders, groupFilter: g1 }).map(
      (i) => i.masala.id
    ),
    ['m2']
  );
  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders, groupFilter: 'ungrouped' }).map(
      (i) => i.masala.id
    ),
    ['m4', 'm1']
  );

  // Search matches note, customLabel, and folder name
  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders, searchQuery: 'الخلاف' }).map(
      (i) => i.masala.id
    ),
    ['m2']
  );
  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders, searchQuery: 'مرجع' }).map(
      (i) => i.masala.id
    ),
    ['m1']
  );
});

test('sanitizeWorkbenchConfig strips invalid groups/colors/duplicates and preserves valid preferences', () => {
  const sanitized = sanitizeWorkbenchConfig({
    viewMode: 'grouped',
    cardSize: 'compact',
    showFolderBadge: false,
    showSnippet: false,
    showNote: true,
    groups: [
      { id: 'g1', name: '  مجموعة 1  ', color: 'violet', order: 0 },
      { id: 'g1', name: 'مكرر', color: 'amber', order: 1 },
      { id: '', name: 'فارغ', color: 'amber', order: 2 },
    ],
    entries: [
      {
        masalaId: 'm1',
        color: 'invalid-color' as any,
        customLabel: 'وسم',
        note: 'ملاحظة',
        groupId: 'g1',
        pinnedTop: true,
        order: 5,
        addedAt: '2026-11-23T00:00:00Z',
      },
      {
        masalaId: 'm2',
        color: 'rose',
        groupId: 'non-existent-group',
        order: 1,
        addedAt: '2026-11-23T00:00:00Z',
      },
      {
        masalaId: 'm1',
        color: 'emerald',
        order: 2,
        addedAt: '2026-11-23T00:00:00Z',
      },
    ],
  });

  assert.equal(sanitized.viewMode, 'grouped');
  assert.equal(sanitized.cardSize, 'compact');
  assert.equal(sanitized.showFolderBadge, false);
  assert.equal(sanitized.groups.length, 1);
  assert.equal(sanitized.groups[0].name, 'مجموعة 1');
  assert.equal(sanitized.entries.length, 2);
  // Sorted by order: m2 (1) then m1 (5)
  assert.equal(sanitized.entries[0].masalaId, 'm2');
  assert.equal(sanitized.entries[0].groupId, null);
  assert.equal(sanitized.entries[1].masalaId, 'm1');
  assert.equal(sanitized.entries[1].color, 'amber'); // fallback from invalid color
  assert.equal(sanitized.entries[1].groupId, 'g1');
});

test('resolveAndFilterWorkbenchItems strictly excludes archived Masail even if registered in entries', () => {
  let cfg = DEFAULT_WORKBENCH_CONFIG;
  cfg = addMasalaToWorkbench(cfg, 'mActive', { color: 'emerald' });
  cfg = addMasalaToWorkbench(cfg, 'mArchived', { color: 'amber' });
  cfg = updateWorkbenchEntry(cfg, 'mArchived', { pinnedTop: true });

  const masail: Masala[] = [
    makeMasala({ id: 'mActive', title: 'مسألة نشطة' }),
    makeMasala({ id: 'mArchived', title: 'مسألة مؤرشفة', isArchived: true }),
  ];

  const resolved = resolveAndFilterWorkbenchItems({ config: cfg, masail, folders: [] });
  assert.deepEqual(
    resolved.map((item) => item.masala.id),
    ['mActive']
  );
});

test('sanitizeSidePanelConfig clamps dimensions and coordinates and preserves valid floating state', () => {
  const defaulted = sanitizeSidePanelConfig(undefined);
  assert.deepEqual(defaulted, DEFAULT_WORKBENCH_SIDE_PANEL);

  const clamped = sanitizeSidePanelConfig({
    isOpen: false,
    mode: 'floating',
    width: 120,
    floatX: -50,
    floatY: 9999,
    activeTab: 'reference',
    compactCards: true,
    scratchpad: 'أفكار سريعة للبحث',
  });
  assert.equal(clamped.isOpen, false);
  assert.equal(clamped.mode, 'floating');
  assert.equal(clamped.width, 260);
  assert.equal(clamped.floatX, 8);
  assert.equal(clamped.floatY, 1600);
  assert.equal(clamped.activeTab, 'reference');
  assert.equal(clamped.compactCards, true);
  assert.equal(clamped.scratchpad, 'أفكار سريعة للبحث');

  const tooWide = sanitizeSidePanelConfig({ width: 999, mode: 'invalid' as any, activeTab: 'bad' as any });
  assert.equal(tooWide.width, 520);
  assert.equal(tooWide.mode, 'docked');
  assert.equal(tooWide.activeTab, 'side');
});

test('sanitizeWorkbenchConfig backward-compatibly upgrades legacy entries and sanitizes Workbench 2.0 fields', () => {
  const sanitized = sanitizeWorkbenchConfig({
    viewMode: 'kanban',
    cardSize: 'spacious',
    gridColumns: 4,
    workspaceTitle: '  طاولة تحقيق العقيدة  ',
    sessionGoal: '  إتمام 3 مسائل اليوم  ',
    entries: [
      {
        masalaId: 'legacy1',
        color: 'amber',
        order: 0,
        addedAt: '2026-11-20T00:00:00Z',
      },
      {
        masalaId: 'rich2',
        color: 'emerald',
        zone: 'side',
        stage: 'review',
        priority: 'urgent',
        progress: 140,
        targetWords: 1200,
        dueLabel: 'قبل رمضان',
        checklist: [
          { id: 'c1', text: 'تخريج الأحاديث', done: true },
          { id: 'c2', text: '   ', done: false },
          { id: 'c1', text: 'مكرر المعرف', done: false },
        ],
        order: 1,
        addedAt: '2026-11-21T00:00:00Z',
      },
    ],
  });

  assert.equal(sanitized.viewMode, 'kanban');
  assert.equal(sanitized.cardSize, 'spacious');
  assert.equal(sanitized.gridColumns, 4);
  assert.equal(sanitized.workspaceTitle, 'طاولة تحقيق العقيدة');
  assert.equal(sanitized.sessionGoal, 'إتمام 3 مسائل اليوم');

  assert.equal(sanitized.entries[0].zone, 'main');
  assert.equal(sanitized.entries[0].stage, 'active');
  assert.equal(sanitized.entries[0].priority, 'normal');
  assert.deepEqual(sanitized.entries[0].checklist, []);

  assert.equal(sanitized.entries[1].zone, 'side');
  assert.equal(sanitized.entries[1].stage, 'review');
  assert.equal(sanitized.entries[1].priority, 'urgent');
  assert.equal(sanitized.entries[1].progress, 100);
  assert.equal(sanitized.entries[1].targetWords, 1200);
  assert.equal(sanitized.entries[1].dueLabel, 'قبل رمضان');
  assert.equal(sanitized.entries[1].checklist?.length, 1);
  assert.equal(sanitized.entries[1].checklist?.[0].text, 'تخريج الأحاديث');
});

test('moveMasalaToZone auto-opens side panel or focus dock and cross-zone reorder adopts target zone', () => {
  let cfg = updateSidePanelConfig(DEFAULT_WORKBENCH_CONFIG, { isOpen: false, activeTab: 'side' });
  cfg = { ...cfg, showFocusDock: false };
  cfg = addMasalaToWorkbench(cfg, 'm1', { zone: 'main' });
  cfg = addMasalaToWorkbench(cfg, 'm2', { zone: 'main' });

  // Move m1 to side -> opens sidePanel automatically
  cfg = moveMasalaToZone(cfg, 'm1', 'side');
  assert.equal(cfg.entries.find((e) => e.masalaId === 'm1')?.zone, 'side');
  assert.equal(cfg.sidePanel?.isOpen, true);
  assert.equal(cfg.sidePanel?.activeTab, 'side');

  // Move m1 to reference -> switches sidePanel tab to reference
  cfg = moveMasalaToZone(cfg, 'm1', 'reference');
  assert.equal(cfg.entries.find((e) => e.masalaId === 'm1')?.zone, 'reference');
  assert.equal(cfg.sidePanel?.activeTab, 'reference');

  // Move m2 to focus -> turns showFocusDock on
  cfg = moveMasalaToZone(cfg, 'm2', 'focus');
  assert.equal(cfg.entries.find((e) => e.masalaId === 'm2')?.zone, 'focus');
  assert.equal(cfg.showFocusDock, true);

  // Drag m2 onto m1 (reference) -> m2 adopts reference zone seamlessly
  cfg = reorderWorkbenchEntriesByIds(cfg, 'm2', 'm1');
  assert.equal(cfg.entries.find((e) => e.masalaId === 'm2')?.zone, 'reference');

  // Calling addMasalaToWorkbench on existing entry with different zone moves it
  cfg = addMasalaToWorkbench(cfg, 'm2', { zone: 'side' });
  assert.equal(cfg.entries.find((e) => e.masalaId === 'm2')?.zone, 'side');
});

test('checklist CRUD, setMasalaStage, and computeEntryEffectiveProgress compute accurate progress', () => {
  let cfg = DEFAULT_WORKBENCH_CONFIG;
  cfg = addMasalaToWorkbench(cfg, 'm1', { targetWords: 1000 });

  // Before manual progress or checklist, uses targetWords ratio
  assert.equal(computeEntryEffectiveProgress(cfg.entries[0], 250), 25);

  // Adding 2 checklist items sets progress to 0%
  cfg = addChecklistItem(cfg, 'm1', 'جمع الأقوال');
  cfg = addChecklistItem(cfg, 'm1', 'الترجيح');
  assert.equal(cfg.entries[0].checklist?.length, 2);
  assert.equal(cfg.entries[0].progress, 0);

  // Toggling 1 item updates progress to 50%
  const firstId = cfg.entries[0].checklist![0].id;
  cfg = toggleChecklistItem(cfg, 'm1', firstId);
  assert.equal(cfg.entries[0].progress, 50);

  // Removing the unchecked item updates progress to 100%
  const secondId = cfg.entries[0].checklist![1].id;
  cfg = removeChecklistItem(cfg, 'm1', secondId);
  assert.equal(cfg.entries[0].progress, 100);

  // Stage done sets progress to 100
  cfg = addMasalaToWorkbench(cfg, 'm2');
  cfg = setMasalaStage(cfg, 'm2', 'done');
  assert.equal(cfg.entries[1].stage, 'done');
  assert.equal(cfg.entries[1].progress, 100);
});

test('bulkUpdateWorkbenchEntries, bulkRemoveWorkbenchEntries, and computeWorkbenchMetrics work accurately', () => {
  const masail: Masala[] = [
    makeMasala({ id: 'm1', title: 'أولى', folderId: 'f1', wordCount: 400 }),
    makeMasala({ id: 'm2', title: 'ثانية', folderId: 'f2', wordCount: 600 }),
    makeMasala({ id: 'm3', title: 'ثالثة', folderId: 'f1', wordCount: 250 }),
    makeMasala({ id: 'm4', title: 'رابعة', folderId: 'f2', wordCount: 150 }),
  ];

  let cfg = DEFAULT_WORKBENCH_CONFIG;
  cfg = addMasalaToWorkbench(cfg, 'm1', { zone: 'main', stage: 'active', priority: 'high' });
  cfg = addMasalaToWorkbench(cfg, 'm2', { zone: 'side', stage: 'backlog', priority: 'urgent' });
  cfg = addMasalaToWorkbench(cfg, 'm3', { zone: 'focus', stage: 'review', priority: 'normal' });
  cfg = addMasalaToWorkbench(cfg, 'm4', { zone: 'reference', stage: 'done', priority: 'low' });
  cfg = addChecklistItem(cfg, 'm1', 'خطوة 1');
  cfg = toggleChecklistItem(cfg, 'm1', cfg.entries[0].checklist![0].id);

  const metrics = computeWorkbenchMetrics(cfg, masail);
  assert.equal(metrics.totalEntries, 4);
  assert.equal(metrics.mainCount, 1);
  assert.equal(metrics.sideCount, 1);
  assert.equal(metrics.focusCount, 1);
  assert.equal(metrics.referenceCount, 1);
  assert.equal(metrics.distinctFolders, 2);
  assert.equal(metrics.totalWords, 1400);
  assert.equal(metrics.checklistTotal, 1);
  assert.equal(metrics.checklistDone, 1);
  assert.equal(metrics.stageCounts.done, 1);

  // Bulk move m1 & m3 to side panel + stage review
  cfg = bulkUpdateWorkbenchEntries(cfg, ['m1', 'm3'], { zone: 'side', stage: 'review' });
  assert.equal(cfg.entries.find((e) => e.masalaId === 'm1')?.zone, 'side');
  assert.equal(cfg.entries.find((e) => e.masalaId === 'm3')?.zone, 'side');
  assert.equal(cfg.entries.find((e) => e.masalaId === 'm1')?.stage, 'review');

  // Bulk remove m2 & m4
  cfg = bulkRemoveWorkbenchEntries(cfg, ['m2', 'm4']);
  assert.deepEqual(
    cfg.entries.map((e) => e.masalaId),
    ['m1', 'm3']
  );
  assert.deepEqual(
    cfg.entries.map((e) => e.order),
    [0, 1]
  );
});

test('resolveAndFilterWorkbenchItems filters by zone, stage, priority and sorts by priority/progress/words', () => {
  const masail: Masala[] = [
    makeMasala({ id: 'm1', title: 'ألف', wordCount: 200 }),
    makeMasala({ id: 'm2', title: 'باء', wordCount: 900 }),
    makeMasala({ id: 'm3', title: 'جيم', wordCount: 500 }),
  ];

  let cfg = DEFAULT_WORKBENCH_CONFIG;
  cfg = addMasalaToWorkbench(cfg, 'm1', { zone: 'main', stage: 'backlog', priority: 'low' });
  cfg = updateWorkbenchEntry(cfg, 'm1', { progress: 90 });
  cfg = addMasalaToWorkbench(cfg, 'm2', { zone: 'side', stage: 'active', priority: 'urgent' });
  cfg = updateWorkbenchEntry(cfg, 'm2', { progress: 30 });
  cfg = addMasalaToWorkbench(cfg, 'm3', { zone: 'reference', stage: 'active', priority: 'high' });
  cfg = updateWorkbenchEntry(cfg, 'm3', { progress: 60 });

  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders: [], zoneFilter: ['side', 'reference'] }).map(
      (i) => i.masala.id
    ),
    ['m2', 'm3']
  );
  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders: [], stageFilter: 'active' }).map(
      (i) => i.masala.id
    ),
    ['m2', 'm3']
  );
  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders: [], priorityFilter: 'urgent' }).map(
      (i) => i.masala.id
    ),
    ['m2']
  );
  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders: [], sortBy: 'priority' }).map(
      (i) => i.masala.id
    ),
    ['m2', 'm3', 'm1']
  );
  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders: [], sortBy: 'progress' }).map(
      (i) => i.masala.id
    ),
    ['m1', 'm3', 'm2']
  );
  assert.deepEqual(
    resolveAndFilterWorkbenchItems({ config: cfg, masail, folders: [], sortBy: 'words' }).map(
      (i) => i.masala.id
    ),
    ['m2', 'm3', 'm1']
  );
});


