import test from 'node:test';
import assert from 'node:assert/strict';
import { Folder, Masala } from '../../types';
import { DEFAULT_GRAPH_SETTINGS } from './graphTypes';
import {
  buildKnowledgeGraph,
  extractWikiLinks,
  normalizeArabicGraphText,
} from './graphBuilder';
import {
  GraphSimulation,
  computeFitCamera,
  findNodeAtPoint,
  screenToWorld,
  worldToScreen,
} from './graphPhysics';

const mockFolders: Folder[] = [
  { id: 'f_root', name: 'التوحيد', parentId: null, color: 'indigo', order: 1, createdAt: '2026-01-01' },
  { id: 'f_child', name: 'الصفات', parentId: 'f_root', color: 'amber', order: 2, createdAt: '2026-01-02' },
  { id: 'f_raqaiq', name: 'رقائق', parentId: null, color: 'rose', order: 3, createdAt: '2026-01-03' },
];

const mockMasail: Masala[] = [
  {
    id: 'm1',
    title: 'أقوال السلف والخلف',
    content: {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'إجماع السلف' }] },
        { type: 'toggle', attrs: { title: 'قتيبة بن سعيد' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نص الإجماع' }] }] },
      ],
    },
    plainText: 'مبحث عظيم في الصفات وذكر فيه [[توبة ابن عقيل]] بالتفصيل.',
    folderId: 'f_child',
    tags: ['حفظ', 'جوامع'],
    isFavorite: true,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-05',
  },
  {
    id: 'm2',
    title: 'توبة ابن عقيل',
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'رجوع ابن عقيل إلى مذهب السلف.' }] }] },
    plainText: 'رجوع ابن عقيل إلى مذهب السلف، وانظر أيضا أقوال السلف والخلف.',
    folderId: 'f_child',
    tags: ['حفظ'],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-02',
    updatedAt: '2026-01-06',
  },
  {
    id: 'm3',
    title: 'مسألة محذوفة',
    content: null,
    plainText: 'محذوفة',
    folderId: 'f_raqaiq',
    tags: ['حفظ'],
    isFavorite: false,
    isArchived: false,
    isDeleted: true,
    createdAt: '2026-01-03',
    updatedAt: '2026-01-07',
  },
  {
    id: 'm4',
    title: 'مسألة مستقلة بدون باب',
    content: null,
    plainText: 'فائدة متفرقة في الرقائق.',
    folderId: null,
    tags: [],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-04',
    updatedAt: '2026-01-08',
  },
];

test('normalizeArabicGraphText strips tashkeel and normalizes Alef/Ta-Marbuta', () => {
  assert.equal(normalizeArabicGraphText('أَقْوَالُ السَّلَفِ'), 'اقوال السلف');
  assert.equal(normalizeArabicGraphText('توبةُ ابْنِ عقيل'), 'توبه ابن عقيل');
});

test('extractWikiLinks extracts bracketed link targets and ignores alias pipes', () => {
  const links = extractWikiLinks('انظر [[توبة ابن عقيل]] وكذلك [[أقوال السلف|السلف]].');
  assert.deepEqual(links, ['توبة ابن عقيل', 'أقوال السلف']);
});

test('buildKnowledgeGraph builds root, folders, active Masail, tags, and cross-links while excluding deleted items', () => {
  const graph = buildKnowledgeGraph({
    masail: mockMasail,
    folders: mockFolders,
    settings: DEFAULT_GRAPH_SETTINGS,
    currentMasalaId: 'm1',
  });

  const ids = new Set(graph.nodes.map((n) => n.id));
  assert.ok(ids.has('root:home'));
  assert.ok(ids.has('folder:f_root'));
  assert.ok(ids.has('folder:f_child'));
  assert.ok(ids.has('masala:m1'));
  assert.ok(ids.has('masala:m2'));
  assert.ok(ids.has('masala:m4'));
  assert.ok(!ids.has('masala:m3'), 'Deleted Masala must not appear in graph');
  assert.ok(ids.has('tag:حفظ'));
  assert.ok(ids.has('tag:جوامع'));

  // Verify hierarchy edge f_root -> f_child
  assert.ok(
    graph.edges.some(
      (e) =>
        (e.source === 'folder:f_root' && e.target === 'folder:f_child') ||
        (e.source === 'folder:f_child' && e.target === 'folder:f_root')
    )
  );

  // Verify wikilink edge m1 -> m2
  assert.ok(
    graph.edges.some(
      (e) =>
        e.kind === 'wikilink' &&
        ((e.source === 'masala:m1' && e.target === 'masala:m2') ||
          (e.source === 'masala:m2' && e.target === 'masala:m1'))
    )
  );

  assert.equal(graph.stats.masailCount, 3);
  assert.equal(graph.stats.foldersCount, 3);
  assert.equal(graph.stats.tagsCount, 2);
});

test('buildKnowledgeGraph supports Arabic-normalized search filtering and Local Graph BFS depth', () => {
  // Search without hamza ('اقوال') matches 'أقوال السلف والخلف' + its direct neighbors
  const searchGraph = buildKnowledgeGraph({
    masail: mockMasail,
    folders: mockFolders,
    settings: { ...DEFAULT_GRAPH_SETTINGS, searchQuery: 'اقوال' },
  });
  assert.ok(searchGraph.nodes.some((n) => n.id === 'masala:m1'));
  assert.ok(searchGraph.nodes.some((n) => n.id === 'folder:f_child'));
  assert.ok(!searchGraph.nodes.some((n) => n.id === 'masala:m4'));

  // Local mode around m1 with depth 1 includes m1 + direct neighbors only (not f_raqaiq)
  const localGraph = buildKnowledgeGraph({
    masail: mockMasail,
    folders: mockFolders,
    settings: {
      ...DEFAULT_GRAPH_SETTINGS,
      localMode: true,
      localFocusId: 'masala:m1',
      localDepth: 1,
      showChapters: true,
    },
  });
  const localIds = new Set(localGraph.nodes.map((n) => n.id));
  assert.ok(localIds.has('masala:m1'));
  assert.ok(localIds.has('folder:f_child'));
  assert.ok(localIds.has('tag:حفظ'));
  assert.ok(localIds.has('masala:m2'));
  assert.ok(localGraph.stats.chaptersCount >= 2, 'Chapters & toggles appear when showChapters is true');
  assert.ok(!localIds.has('folder:f_raqaiq'));
});

test('buildKnowledgeGraph hides orphan nodes when showOrphans is false', () => {
  const graph = buildKnowledgeGraph({
    masail: mockMasail,
    folders: mockFolders,
    settings: {
      ...DEFAULT_GRAPH_SETTINGS,
      showRootHub: false,
      showFolders: false,
      showTags: false,
      showCrossLinks: true,
      showOrphans: false,
    },
  });
  const ids = new Set(graph.nodes.map((n) => n.id));
  assert.ok(ids.has('masala:m1'));
  assert.ok(ids.has('masala:m2'));
  assert.ok(!ids.has('masala:m4'), 'Degree-0 Masala should be hidden when showOrphans=false');
});

test('GraphSimulation converges smoothly with finite coordinates and respects pinned nodes', () => {
  const graph = buildKnowledgeGraph({
    masail: mockMasail,
    folders: mockFolders,
    settings: DEFAULT_GRAPH_SETTINGS,
  });

  const sim = new GraphSimulation(graph.nodes, graph.edges);
  sim.pinNode('masala:m1', 120, -80);
  sim.warmup(180, DEFAULT_GRAPH_SETTINGS);

  for (const n of sim.nodes) {
    assert.ok(Number.isFinite(n.x), `Node ${n.id} x must be finite`);
    assert.ok(Number.isFinite(n.y), `Node ${n.id} y must be finite`);
  }

  const pinned = sim.nodes.find((n) => n.id === 'masala:m1')!;
  assert.equal(pinned.x, 120);
  assert.equal(pinned.y, -80);

  // Camera math round-trip & hit testing
  const camera = computeFitCamera(sim.nodes, 1200, 800);
  assert.ok(camera.zoom >= 0.28 && camera.zoom <= 1.45);

  const scr = worldToScreen(120, -80, 1200, 800, camera);
  const back = screenToWorld(scr.x, scr.y, 1200, 800, camera);
  assert.ok(Math.abs(back.x - 120) < 0.001);
  assert.ok(Math.abs(back.y - -80) < 0.001);

  const hit = findNodeAtPoint(sim.nodes, 120, -80, camera.zoom, 1.0);
  assert.equal(hit?.id, 'masala:m1');
});

test('buildKnowledgeGraph strictly excludes archived Masail even when showArchived is true', () => {
  const withArchived: Masala[] = [
    ...mockMasail,
    {
      id: 'm_arch',
      title: 'مسألة مؤرشفة في السير',
      content: null,
      plainText: 'مؤرشفة بالكامل [[توبة ابن عقيل]]',
      folderId: 'f_child',
      tags: ['حفظ'],
      isFavorite: true,
      isArchived: true,
      isDeleted: false,
      createdAt: '2026-01-05',
      updatedAt: '2026-01-09',
    },
  ];

  const graph = buildKnowledgeGraph({
    masail: withArchived,
    folders: mockFolders,
    settings: { ...DEFAULT_GRAPH_SETTINGS, showArchived: true },
  });

  assert.ok(!graph.nodes.some((n) => n.id === 'masala:m_arch'));
});

test('buildKnowledgeGraph creates contains edges for both primary and secondaryFolderIds', () => {
  const sharedMasail: Masala[] = [
    ...mockMasail,
    {
      id: 'm_shared_folders',
      title: 'مسألة مشتركة بين مجلدين',
      content: null,
      plainText: 'مبحث مشترك',
      folderId: 'f_root',
      secondaryFolderIds: ['f_child', 'f_root'],
      tags: [],
      isFavorite: false,
      isArchived: false,
      isDeleted: false,
      createdAt: '2026-01-06',
      updatedAt: '2026-01-10',
    },
  ];

  const graph = buildKnowledgeGraph({
    masail: sharedMasail,
    folders: mockFolders,
    settings: { ...DEFAULT_GRAPH_SETTINGS, showFolders: true },
  });

  const containsEdges = graph.edges.filter(
    (e) => e.kind === 'contains' && e.target === 'masala:m_shared_folders'
  );
  assert.deepEqual(
    containsEdges.map((e) => e.source).sort(),
    ['folder:f_child', 'folder:f_root']
  );
});

