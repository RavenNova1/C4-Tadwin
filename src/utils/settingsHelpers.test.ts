import test from 'node:test';
import assert from 'node:assert/strict';
import { AppSettings } from '../types';
import {
  clearTransientLocalStorageCache,
  CURRENT_MAIN_TAB_ORDER_VERSION,
  DEFAULT_MAIN_TAB_ORDER,
  estimateReadingMinutes,
  matchesSettingsTab,
  mergeAppSettings,
  migrateMainTabOrderSettings,
  normalizeSearchText,
  parseImportedSettingsJson,
  reconcileDiskAndLocalSettings,
  reorderMainTabs,
  resolveExportFontFamily,
  resolveMasailCanvasColor,
  sanitizeAppSettings,
  sanitizeMainTabOrder,
  serializeSettingsForExport,
} from './settingsHelpers';
import { collapseToggleNodesInDoc } from './editorHelpers';
import { masalaToMarkdown, masalaToPrintableHtml } from './exporter';

const BASE_DEFAULTS: AppSettings = {
  fontFamily: 'Amiri',
  fontSize: 18,
  lineHeight: 1.8,
  readingWidth: 'centered',
  uiDensity: 'comfortable',
  autoSaveDelay: 1000,
  vaultPath: 'C:\\Users\\example\\Desktop\\AlJami_Vault',
  theme: 'dark',
  lowRamMode: false,
  sidebarWidth: 320,
  drawerWidth: 400,
  editorMaxWidth: 960,
  fullWidthEditor: false,
  paperPaddingX: 48,
  paperPaddingY: 44,
  headerDensity: 'comfortable',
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
  editorFontWeight: 'normal',
  titleFontSize: 34,
  paragraphSpacing: 14,
  letterSpacing: 0,
  wordSpacing: 0,
  textAlignJustify: false,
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
  paperBackground: 'pure-white',
  paperBorderVisible: true,
  paperShadowVisible: true,
  paperBorderRadius: 16,
  autoPasteOnDraft: false,
  draftPasteAsQuote: false,
  autoTitleDraftFromText: false,
  defaultMasalaTitlePrefix: 'مسألة جديدة',
  autoOpenDrawerOnFolderClick: true,
  defaultMediaSpeed: 1,
  mediaSkipSeconds: 5,
  mediaDefaultLoop: false,
  defaultVideoWidth: 'full',
  defaultImageWidth: 'full',
  showMediaSourceBar: true,
  autoExpandMediaAdvancedTray: false,
  enableFootnoteHoverPreview: true,
  showWordCount: true,
  showReadingTimeEstimate: false,
  showLineMoveArrows: true,
  enableNotionBlocks: true,
  enableSpellcheck: false,
  defaultReadingViewMode: 'document',
  newToggleDefaultOpen: true,
  confirmBeforeDelete: true,
  showGraphTab: true,
  showSahabahTab: true,
  showBookmarksTab: true,
  showHeaderBackupButtons: true,
  showHeaderSpotlightButton: true,
  exportIncludeToc: true,
  exportIncludeFootnotes: true,
};

test('sanitizeAppSettings clamps out-of-range numbers and validates enums', () => {
  const sanitized = sanitizeAppSettings(
    {
      fontSize: 999,
      lineHeight: 0.2,
      mediaSkipSeconds: 999 as any,
      defaultMediaSpeed: 1.5,
      defaultVideoWidth: 'md',
      letterSpacing: 1.25,
      showWordCount: false,
      exportIncludeToc: false,
    },
    BASE_DEFAULTS
  );

  assert.equal(sanitized.fontSize, 36);
  assert.equal(sanitized.lineHeight, 1.2);
  assert.equal(sanitized.mediaSkipSeconds, 5); // invalid value falls back to default
  assert.equal(sanitized.defaultMediaSpeed, 1.5);
  assert.equal(sanitized.defaultVideoWidth, 'md');
  assert.equal(sanitized.letterSpacing, 1.25);
  assert.equal(sanitized.showWordCount, false);
  assert.equal(sanitized.exportIncludeToc, false);
  assert.equal(sanitized.exportIncludeFootnotes, true);
});

test('serializeSettingsForExport and parseImportedSettingsJson round-trip cleanly', () => {
  const custom: AppSettings = {
    ...BASE_DEFAULTS,
    fontFamily: 'Cairo',
    mediaSkipSeconds: 15,
    defaultMediaSpeed: 1.25,
    showReadingTimeEstimate: true,
    showGraphTab: false,
  };
  const json = serializeSettingsForExport(custom);
  const parsed = parseImportedSettingsJson(json, BASE_DEFAULTS);

  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.settings.fontFamily, 'Cairo');
    assert.equal(parsed.settings.mediaSkipSeconds, 15);
    assert.equal(parsed.settings.defaultMediaSpeed, 1.25);
    assert.equal(parsed.settings.showReadingTimeEstimate, true);
    assert.equal(parsed.settings.showGraphTab, false);
    assert.ok(parsed.appliedKeys > 20);
  }
});

test('parseImportedSettingsJson accepts raw AppSettings object and rejects invalid input', () => {
  const rawResult = parseImportedSettingsJson(
    JSON.stringify({ fontSize: 24, enableSpellcheck: true, unknownHack: 'ignored' }),
    BASE_DEFAULTS
  );
  assert.equal(rawResult.ok, true);
  if (rawResult.ok) {
    assert.equal(rawResult.settings.fontSize, 24);
    assert.equal(rawResult.settings.enableSpellcheck, true);
    assert.equal((rawResult.settings as any).unknownHack, undefined);
    assert.equal(rawResult.appliedKeys, 2);
  }

  assert.equal(parseImportedSettingsJson('', BASE_DEFAULTS).ok, false);
  assert.equal(parseImportedSettingsJson('{bad json', BASE_DEFAULTS).ok, false);
  assert.equal(parseImportedSettingsJson(JSON.stringify({ foo: 'bar' }), BASE_DEFAULTS).ok, false);
});

test('normalizeSearchText and matchesSettingsTab handle Arabic hamzas, diacritics, and English', () => {
  assert.equal(normalizeSearchText('إِعداداتُ الفِيدْيُو والصّوْرَة'), 'اعدادات الفيديو والصوره');
  assert.equal(
    matchesSettingsTab('فيديو تكرار', ['الصوت والفيديو والصور', 'سرعة التشغيل وتكرار المقاطع MP4 MP3']),
    true
  );
  assert.equal(
    matchesSettingsTab('video mp4', ['الصوت والفيديو والصور', 'video audio mp3 mp4 loop']),
    true
  );
  assert.equal(
    matchesSettingsTab('خريطة المعرفة', ['الصوت والفيديو والصور', 'video audio mp3 mp4']),
    false
  );
});

test('estimateReadingMinutes computes realistic reading time', () => {
  assert.equal(estimateReadingMinutes(0), 0);
  assert.equal(estimateReadingMinutes(40), 1);
  assert.equal(estimateReadingMinutes(180), 1);
  assert.equal(estimateReadingMinutes(361), 3);
});

test('mergeAppSettings deep-merges nested ai toggles without dropping sibling ai fields', () => {
  const initial = mergeAppSettings(
    BASE_DEFAULTS,
    {
      fontSize: 22,
      ai: {
        enabled: true,
        provider: 'ollama',
        endpoint: 'http://localhost:11434/v1',
        selectedModel: 'qwen2.5',
        availableModels: ['qwen2.5'],
        temperature: 0.4,
        maxTokens: 4096,
        systemPrompt: 'custom prompt',
        enableShamelaMcp: true,
      },
    },
    BASE_DEFAULTS
  );

  // Patching only fontFamily preserves ai.enabled and selectedModel
  const afterFontChange = mergeAppSettings(initial, { fontFamily: 'Cairo' }, BASE_DEFAULTS);
  assert.equal(afterFontChange.fontFamily, 'Cairo');
  assert.equal(afterFontChange.fontSize, 22);
  assert.equal(afterFontChange.ai?.enabled, true);
  assert.equal(afterFontChange.ai?.selectedModel, 'qwen2.5');

  // Disabling AI preserves provider & selectedModel for when re-enabled
  const afterAiDisable = mergeAppSettings(
    afterFontChange,
    { ai: { ...(afterFontChange.ai!), enabled: false } },
    BASE_DEFAULTS
  );
  assert.equal(afterAiDisable.ai?.enabled, false);
  assert.equal(afterAiDisable.ai?.provider, 'ollama');
  assert.equal(afterAiDisable.ai?.selectedModel, 'qwen2.5');
});

test('reconcileDiskAndLocalSettings preserves user edits across restarts and early pre-hydration changes', () => {
  const localSaved: AppSettings = {
    ...BASE_DEFAULTS,
    fontSize: 24,
    fontFamily: 'Cairo',
    showWordCount: false,
  };
  const diskSaved: Partial<AppSettings> = {
    fontSize: 26,
    fontFamily: 'Tajawal',
    showGraphTab: false,
  };

  // 1. Clean boot with persisted settings.json -> disk wins
  const cleanBoot = reconcileDiskAndLocalSettings(diskSaved, localSaved, BASE_DEFAULTS, {
    hasDiskSettings: true,
    dirtyBeforeHydration: false,
  });
  assert.equal(cleanBoot.settings.fontSize, 26);
  assert.equal(cleanBoot.settings.fontFamily, 'Tajawal');
  assert.equal(cleanBoot.settings.showGraphTab, false);
  assert.equal(cleanBoot.shouldSyncToDisk, false);

  // 2. User modified a setting before initial fetch resolved -> keep local & sync to disk
  const earlyEdit = reconcileDiskAndLocalSettings(diskSaved, localSaved, BASE_DEFAULTS, {
    hasDiskSettings: true,
    dirtyBeforeHydration: true,
  });
  assert.equal(earlyEdit.settings.fontSize, 24);
  assert.equal(earlyEdit.settings.fontFamily, 'Cairo');
  assert.equal(earlyEdit.shouldSyncToDisk, true);

  // 3. Fresh vault disk without settings.json -> recover from localStorage & sync to disk
  const freshDisk = reconcileDiskAndLocalSettings(
    { vaultPath: '/tmp/AlJami_Vault' },
    localSaved,
    BASE_DEFAULTS,
    {
      hasDiskSettings: false,
      dirtyBeforeHydration: false,
    }
  );
  assert.equal(freshDisk.settings.fontSize, 24);
  assert.equal(freshDisk.settings.showWordCount, false);
  assert.equal(freshDisk.settings.vaultPath, '/tmp/AlJami_Vault');
  assert.equal(freshDisk.shouldSyncToDisk, true);
});

test('sanitizeMainTabOrder deduplicates, strips unknown/legacy IDs, and preserves valid tabs', () => {
  assert.deepEqual(sanitizeMainTabOrder(undefined), [...DEFAULT_MAIN_TAB_ORDER]);
  assert.deepEqual(sanitizeMainTabOrder(['vibevault', 'graph', 'jami3', 'vibevault', 'unknown_tab']), [
    'vibevault',
    'jami3',
    'sahabah',
    'quran',
    'tilawa',
    'bookmarks',
    'hadith',
    'misc',
  ]);
});

test('migrateMainTabOrderSettings upgrades legacy orders once and places misc right after vibevault', () => {
  const legacy: AppSettings = {
    ...BASE_DEFAULTS,
    mainTabOrder: ['jami3', 'sahabah', 'quran', 'bookmarks', 'vibevault', 'hadith'],
  };
  const first = migrateMainTabOrderSettings(legacy);
  assert.equal(first.migrated, true);
  assert.equal(first.settings.mainTabOrderVersion, CURRENT_MAIN_TAB_ORDER_VERSION);
  assert.deepEqual(first.settings.mainTabOrder, [...DEFAULT_MAIN_TAB_ORDER]);

  const customAfterMigrate: AppSettings = {
    ...first.settings,
    mainTabOrder: ['jami3', 'vibevault', 'misc', 'sahabah', 'quran', 'tilawa', 'bookmarks', 'hadith'],
  };
  const second = migrateMainTabOrderSettings(customAfterMigrate);
  assert.equal(second.migrated, false);
  assert.deepEqual(second.settings.mainTabOrder, customAfterMigrate.mainTabOrder);
});

test('reorderMainTabs moves tabs before/after targets cleanly', () => {
  const initial = [...DEFAULT_MAIN_TAB_ORDER];
  const movedBefore = reorderMainTabs(initial, 'quran', 'jami3', 'before');
  assert.equal(movedBefore[0], 'quran');
  assert.equal(movedBefore[1], 'jami3');

  const movedAfter = reorderMainTabs(initial, 'jami3', initial[initial.length - 1], 'after');
  assert.equal(movedAfter[movedAfter.length - 1], 'jami3');

  // Self-drop is a safe no-op
  assert.deepEqual(reorderMainTabs(initial, 'quran', 'quran', 'before'), initial);

  const sanitized = sanitizeAppSettings(
    { showQuranTab: false, mainTabOrder: ['quran', 'jami3'] },
    BASE_DEFAULTS
  );
  assert.equal(sanitized.showQuranTab, false);
  assert.equal(sanitized.mainTabOrder?.[0], 'quran');
  assert.equal(sanitized.mainTabOrder?.length, DEFAULT_MAIN_TAB_ORDER.length);
});

test('clearTransientLocalStorageCache preserves all user preference keys and only removes transient cache entries', () => {
  const store = new Map<string, string>([
    ['aljami_app_settings_v1', '{"theme":"dark"}'],
    ['aljami_open_tabs_v1', '["m1"]'],
    ['aljami_expanded_folders_v1', '["f1"]'],
    ['aljami_quran_split_ratio_v1', '0.5'],
    ['aljami_obsidian_graph_settings_v1', '{}'],
    ['aljami_bookmarks_config_v1', '{}'],
    ['vibevault_settings_v2', '{"fontSize":14}'],
    ['sahabah_ui_state', '{"tab":"all"}'],
    ['tabiin_ui_state', '{"tab":"all"}'],
    ['jami_global_draft_doc_v1', '{"doc":{"type":"doc"}}'],
    ['aljami_hadith_font_size_v1', '20'],
    ['aljami_pdf_reader_tone_v1', 'sepia'],
    ['aljami_bookmarks_data_v1', '{"cached":true}'],
    ['transient_preview_cache', 'stale'],
    ['temp_search_snapshot', '123'],
  ]);

  const fakeStorage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(k: string) {
      store.delete(k);
    },
  };

  const removedKeys = clearTransientLocalStorageCache(fakeStorage);
  assert.deepEqual(removedKeys.sort(), [
    'aljami_bookmarks_data_v1',
    'temp_search_snapshot',
    'transient_preview_cache',
  ]);
  assert.equal(store.has('aljami_app_settings_v1'), true);
  assert.equal(store.has('aljami_open_tabs_v1'), true);
  assert.equal(store.has('aljami_expanded_folders_v1'), true);
  assert.equal(store.has('aljami_quran_split_ratio_v1'), true);
  assert.equal(store.has('aljami_obsidian_graph_settings_v1'), true);
  assert.equal(store.has('aljami_bookmarks_config_v1'), true);
  assert.equal(store.has('vibevault_settings_v2'), true);
  assert.equal(store.has('sahabah_ui_state'), true);
  assert.equal(store.has('tabiin_ui_state'), true);
  assert.equal(store.has('jami_global_draft_doc_v1'), true);
  assert.equal(store.has('aljami_hadith_font_size_v1'), true);
  assert.equal(store.has('aljami_pdf_reader_tone_v1'), true);
  assert.equal(store.has('aljami_bookmarks_data_v1'), false);
  assert.equal(store.has('transient_preview_cache'), false);

  const exportedJson = serializeSettingsForExport({
    ...BASE_DEFAULTS,
    ai: { provider: 'gemini', apiKey: 'secret-key-123', localUrl: '', geminiModel: 'gemini-2.5-flash', localModel: '' } as any,
  });
  assert.equal(exportedJson.includes('secret-key-123'), false);
});

test('new opt-in settings keep non-invasive defaults and validate bounds cleanly', () => {
  const clean = sanitizeAppSettings({}, BASE_DEFAULTS);
  assert.equal(clean.togglesStartCollapsedOnLoad, undefined);
  assert.equal(clean.toggleIndentDensity, 'normal');
  assert.equal(clean.notionHandlesAlwaysVisible, undefined);
  assert.equal(clean.hadithDefaultSearchScope, 'all');
  assert.equal(clean.exportPageSize, 'a4');
  assert.equal(clean.trashRetentionDays, 0);
  assert.equal(clean.maxAutoBackups, 5);
  assert.equal(clean.startupView, 'restore');

  const clamped = sanitizeAppSettings(
    {
      maxAutoBackups: 999,
      trashRetentionDays: 30,
      exportPageSize: 'b5',
      toggleIndentDensity: 'compact',
      hadithDefaultSearchScope: 'matn',
      startupView: 'workbench',
      togglesStartCollapsedOnLoad: true,
      notionHandlesAlwaysVisible: true,
      exportFontFamily: ' Traditional Arabic ',
      exportShowBismillahHeader: true,
      exportAuthorName: '  أبو عبد الله  ',
    },
    BASE_DEFAULTS
  );
  assert.equal(clamped.maxAutoBackups, 30);
  assert.equal(clamped.trashRetentionDays, 30);
  assert.equal(clamped.exportPageSize, 'b5');
  assert.equal(clamped.toggleIndentDensity, 'compact');
  assert.equal(clamped.hadithDefaultSearchScope, 'matn');
  assert.equal(clamped.startupView, 'workbench');
  assert.equal(clamped.togglesStartCollapsedOnLoad, true);
  assert.equal(clamped.notionHandlesAlwaysVisible, true);
  assert.equal(resolveExportFontFamily(clamped), 'Traditional Arabic');
  assert.equal(resolveExportFontFamily({ fontFamily: 'Cairo', exportFontFamily: '' }), 'Cairo');
  assert.equal(clamped.exportShowBismillahHeader, true);
  assert.equal(clamped.exportAuthorName, 'أبو عبد الله');
});

test('collapseToggleNodesInDoc closes nested toggles without mutating input doc', () => {
  const original = {
    type: 'doc',
    content: [
      {
        type: 'toggle',
        attrs: { open: true },
        content: [
          { type: 'toggleTitle', content: [{ type: 'text', text: 'رئيسي' }] },
          {
            type: 'toggleBody',
            content: [
              {
                type: 'toggle',
                attrs: { open: true },
                content: [
                  { type: 'toggleTitle', content: [{ type: 'text', text: 'فرعي' }] },
                  { type: 'toggleBody', content: [{ type: 'paragraph' }] },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const collapsed = collapseToggleNodesInDoc(original);
  assert.equal(original.content[0].attrs.open, true);
  assert.equal(collapsed.content[0].attrs.open, false);
  const nestedCollapsed = collapsed.content[0].content[1].content[0] as any;
  assert.equal(nestedCollapsed.attrs.open, false);
});

test('exporter includes Bismillah and author metadata only when enabled', () => {
  const sample = {
    id: 'm_export_opt',
    title: 'مسألة اختبارية',
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نص' }] }] },
    plainText: 'نص',
    folderId: null,
    tags: [],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };

  const defaultMd = masalaToMarkdown(sample);
  const defaultHtml = masalaToPrintableHtml(sample, 'Amiri');
  assert.equal(defaultMd.includes('بسم الله الرحمن الرحيم'), false);
  assert.equal(defaultHtml.includes('بسم الله الرحمن الرحيم'), false);

  const customMd = masalaToMarkdown(sample, { showBismillahHeader: true, authorName: 'الباحث' });
  const customHtml = masalaToPrintableHtml(sample, 'Amiri', {
    showBismillahHeader: true,
    authorName: 'الباحث',
  });
  assert.equal(customMd.includes('بسم الله الرحمن الرحيم'), true);
  assert.equal(customMd.includes('author: "الباحث"'), true);
  assert.equal(customHtml.includes('بسم الله الرحمن الرحيم'), true);
  assert.equal(customHtml.includes('إعداد: الباحث'), true);
});

test('sanitizeAppSettings validates quickInkColor and quickInkShortcut safely', () => {
  const valid = sanitizeAppSettings(
    { quickInkColor: '#640e0e', quickInkShortcut: 'ctrl + shift + q' },
    BASE_DEFAULTS
  );
  assert.equal(valid.quickInkColor, '#640E0E');
  assert.equal(valid.quickInkShortcut, 'Ctrl+Shift+Q');

  const invalid = sanitizeAppSettings(
    { quickInkColor: 'not-a-color', quickInkShortcut: 'c' },
    BASE_DEFAULTS
  );
  assert.equal(invalid.quickInkColor, '#841313');
  assert.equal(invalid.quickInkShortcut, 'Alt+C');
});

test('parseImportedSettingsJson keeps local vaultPath intact across machines', () => {
  const localDefaults: AppSettings = {
    ...BASE_DEFAULTS,
    vaultPath: 'D:\\Local\\AlJami_Vault',
  };
  const foreignJson = JSON.stringify({
    fontFamily: 'Amiri',
    vaultPath: 'Z:\\OtherPC\\AlJami_Vault',
  });
  const imported = parseImportedSettingsJson(foreignJson, localDefaults);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.equal(imported.settings.vaultPath, 'D:\\Local\\AlJami_Vault');
  }
});

test('resolveMasailCanvasColor interpolates smoothly from white to comfort parchment', () => {
  assert.equal(resolveMasailCanvasColor(0), '#FBFBF9');
  assert.equal(resolveMasailCanvasColor(100), '#F3ECE0');
  assert.equal(resolveMasailCanvasColor(undefined), '#F3ECE0');
  const mid = resolveMasailCanvasColor(50);
  assert.match(mid, /^#[0-9A-F]{6}$/);
  assert.notEqual(mid, '#FBFBF9');
  assert.notEqual(mid, '#F3ECE0');
});
