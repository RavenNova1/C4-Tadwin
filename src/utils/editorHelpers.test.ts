import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { history, undo, undoDepth } from '@tiptap/pm/history';
import {
  detectSlashTrigger,
  filterSlashCommands,
  clampFloatingPosition,
  sanitizeLinkUrl,
  cleanPastedHtml,
  findTextMatchesInProseMirrorDoc,
  mergeRecordPatch,
  resolveMasalaSavePayload,
  sanitizeTipTapContent,
  resolvePaperClickTarget,
  findBestLinePosFromCoords,
  serializeProseMirrorNodeToText,
  formatToggleClipboardText,
  swapHardBreakLineInParagraphJson,
  BlockRectEntry,
  CaretBox,
  DEFAULT_QUICK_INK_COLOR,
  DEFAULT_QUICK_INK_SHORTCUT,
  sanitizeHexColor,
  normalizeShortcutSpec,
  shortcutFromKeyboardEvent,
  matchesKeyboardShortcut,
  areAllSelectedTextRunsColored,
  setEditorContentCleanly,
} from './editorHelpers';
import { isShortcutTargetedToPane } from '../components/editor/EditorWorkspaceContext';

test('detectSlashTrigger activates on / and \\ triggers at start or after whitespace', () => {
  assert.deepEqual(detectSlashTrigger('/'), {
    active: true,
    query: '',
    triggerLength: 1,
    triggerChar: '/',
  });
  assert.deepEqual(detectSlashTrigger('/quo'), {
    active: true,
    query: 'quo',
    triggerLength: 4,
    triggerChar: '/',
  });
  assert.deepEqual(detectSlashTrigger('نص تمهيدي /فائدة'), {
    active: true,
    query: 'فائدة',
    triggerLength: 6,
    triggerChar: '/',
  });
  assert.deepEqual(detectSlashTrigger('\\'), {
    active: true,
    query: '',
    triggerLength: 1,
    triggerChar: '\\',
  });
  assert.deepEqual(detectSlashTrigger('\\آية'), {
    active: true,
    query: 'آية',
    triggerLength: 4,
    triggerChar: '\\',
  });
  assert.deepEqual(detectSlashTrigger('قال تعالى \\تاريخ'), {
    active: true,
    query: 'تاريخ',
    triggerLength: 6,
    triggerChar: '\\',
  });
});

test('detectSlashTrigger ignores URLs, dates, and mid-word slashes', () => {
  assert.equal(detectSlashTrigger('https://example.com/').active, false);
  assert.equal(detectSlashTrigger('1445/08/12').active, false);
  assert.equal(detectSlashTrigger('كلمة/أخرى').active, false);
  assert.equal(detectSlashTrigger('/command with space').active, false);
});

test('clampFloatingPosition bounds menu strictly inside viewport', () => {
  const pos = clampFloatingPosition(
    { top: 820, left: 1350 },
    { width: 320, height: 340 },
    { width: 1440, height: 900, padding: 12 }
  );
  assert.equal(pos.left <= 1440 - 320 - 12, true);
  assert.equal(pos.top <= 900 - 340 - 12, true);

  const neg = clampFloatingPosition(
    { top: -50, left: -20 },
    { width: 300, height: 300 },
    { width: 1000, height: 800, padding: 16 }
  );
  assert.deepEqual(neg, { top: 16, left: 16 });
});

test('sanitizeLinkUrl blocks unsafe schemes and normalizes bare domains', () => {
  assert.equal(sanitizeLinkUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeLinkUrl('DATA:text/html,<script>'), null);
  assert.equal(sanitizeLinkUrl('islamweb.net/fatwa/12'), 'https://islamweb.net/fatwa/12');
  assert.equal(sanitizeLinkUrl('https://shamela.ws/book/1'), 'https://shamela.ws/book/1');
  assert.equal(sanitizeLinkUrl('mailto:info@example.com'), 'mailto:info@example.com');
  assert.equal(sanitizeLinkUrl('   '), null);
});

test('cleanPastedHtml strips Word Mso bloat and background while keeping semantic structure & ink color', () => {
  const dirty = `
    <!--[if gte mso 9]><xml>word</xml><![endif]-->
    <p class="MsoNormal" style="font-family: Calibri; background-color: #ffffff; color: #000000; text-align: center;">
      <span style="color: #DC2626; font-weight: bold;">مسألة مهمة</span>
      <o:p></o:p>
    </p>
    <script>alert(1)</script>
  `;
  const cleaned = cleanPastedHtml(dirty);
  assert.equal(cleaned.includes('MsoNormal'), false);
  assert.equal(cleaned.includes('Calibri'), false);
  assert.equal(cleaned.includes('background-color'), false);
  assert.equal(cleaned.includes('<script'), false);
  assert.equal(cleaned.includes('o:p'), false);
  assert.equal(cleaned.includes('text-align: center'), true);
  assert.equal(cleaned.includes('color: #DC2626'), true);
  assert.equal(cleaned.includes('مسألة مهمة'), true);
});

test('findTextMatchesInProseMirrorDoc locates exact offsets across nodes', () => {
  const line1 = 'قول الجمهور في المسألة هو الراجح عند الجمهور';
  const line2 = 'وقد نص الجمهور على ذلك';
  const fakeDoc = {
    descendants(cb: (node: { isText: boolean; text?: string }, pos: number) => void) {
      cb({ isText: false }, 0);
      cb({ isText: true, text: line1 }, 1);
      cb({ isText: false }, 47);
      cb({ isText: true, text: line2 }, 48);
    },
  };
  const matches = findTextMatchesInProseMirrorDoc(fakeDoc, 'الجمهور');
  assert.equal(matches.length, 3);
  assert.deepEqual(matches[0], { from: 5, to: 12, text: 'الجمهور' });
  assert.deepEqual(matches[1], {
    from: 1 + line1.lastIndexOf('الجمهور'),
    to: 1 + line1.lastIndexOf('الجمهور') + 'الجمهور'.length,
    text: 'الجمهور',
  });
  assert.deepEqual(matches[2], {
    from: 48 + line2.indexOf('الجمهور'),
    to: 48 + line2.indexOf('الجمهور') + 'الجمهور'.length,
    text: 'الجمهور',
  });
});

test('mergeRecordPatch merges concurrent title and content patches without overwriting', () => {
  const initial = { id: 'm1', title: 'قديم', plainText: '', tags: ['فقه'] };
  const afterTitle = mergeRecordPatch(initial, { title: 'حكم المسألة' });
  const afterBody = mergeRecordPatch(afterTitle, { plainText: 'نص البحث' });
  assert.equal(afterBody.title, 'حكم المسألة');
  assert.equal(afterBody.plainText, 'نص البحث');
  assert.deepEqual(afterBody.tags, ['فقه']);
});

test('sanitizeTipTapContent removes invalid empty text nodes while preserving valid text and paragraphs', () => {
  const dirtyDoc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: '' }] },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '' },
          { type: 'text', text: 'نص صحيح' },
        ],
      },
    ],
  };

  const sanitized = sanitizeTipTapContent(dirtyDoc);
  assert.deepEqual(sanitized, {
    type: 'doc',
    content: [
      { type: 'paragraph' },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'نص صحيح' }],
      },
    ],
  });
});

test('resolvePaperClickTarget maps right-margin and inter-paragraph clicks to the exact block instead of below-last', () => {
  const blocks: BlockRectEntry[] = [
    { index: 0, top: 100, bottom: 160, left: 60, right: 480 },
    { index: 1, top: 180, bottom: 380, left: 60, right: 480 },
    { index: 2, top: 400, bottom: 450, left: 60, right: 480 },
  ];

  // Clicking in the 48px right margin next to Line 2 of block #1 (y = 260, x = 515)
  const rightMarginHit = resolvePaperClickTarget({ x: 515, y: 260 }, blocks, 8);
  assert.ok(rightMarginHit);
  assert.equal(rightMarginHit.zone, 'line-match');
  assert.equal(rightMarginHit.targetBlockIndex, 1);
  assert.equal(rightMarginHit.edge, 'right');
  assert.equal(rightMarginHit.probeY, 260);
  assert.equal(rightMarginHit.probeX, 472);

  // Clicking in vertical gap between block #0 and block #1 (y = 166, closer to block #0)
  const gapHit = resolvePaperClickTarget({ x: 300, y: 166 }, blocks, 8);
  assert.ok(gapHit);
  assert.equal(gapHit.zone, 'line-match');
  assert.equal(gapHit.targetBlockIndex, 0);
  assert.equal(gapHit.edge, 'inside');

  // Clicking well below the last block (y = 520)
  const belowHit = resolvePaperClickTarget({ x: 510, y: 520 }, blocks, 8);
  assert.ok(belowHit);
  assert.equal(belowHit.zone, 'below-last');
  assert.equal(belowHit.targetBlockIndex, 2);
});

test('findBestLinePosFromCoords resolves exact RTL line start and end across multi-line paragraphs', () => {
  const getCoords = (pos: number): CaretBox | null => {
    if (pos >= 10 && pos <= 29) {
      const offset = pos - 10;
      const x = 480 - offset * 20;
      return { top: 200, bottom: 240, left: x - 2, right: x };
    }
    if (pos >= 30 && pos <= 49) {
      const offset = pos - 30;
      const x = 480 - offset * 20;
      return { top: 250, bottom: 290, left: x - 2, right: x };
    }
    if (pos >= 50 && pos <= 59) {
      const offset = pos - 50;
      const x = 480 - offset * 20;
      return { top: 300, bottom: 340, left: x - 2, right: x };
    }
    return null;
  };

  assert.equal(findBestLinePosFromCoords(10, 59, 510, 220, getCoords, 'rtl'), 10);
  assert.equal(findBestLinePosFromCoords(10, 59, 515, 270, getCoords, 'rtl'), 30);
  assert.equal(findBestLinePosFromCoords(10, 59, 495, 320, getCoords, 'rtl'), 50);
  assert.equal(findBestLinePosFromCoords(10, 59, 120, 320, getCoords, 'rtl'), 59);
  assert.equal(findBestLinePosFromCoords(10, 59, 379, 270, getCoords, 'rtl'), 35);
});

test('serializeProseMirrorNodeToText and formatToggleClipboardText include toggle titles and body lines', () => {
  const toggleNode = {
    type: 'toggle',
    attrs: { title: 'الأذكار اليومية', open: true },
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: '1- آية الكرسي' },
          { type: 'hardBreak' },
          { type: 'text', text: '2- المعوذات' },
        ],
      },
    ],
  };

  const serialized = serializeProseMirrorNodeToText(toggleNode);
  assert.equal(serialized, '▸ الأذكار اليومية\n1- آية الكرسي\n2- المعوذات');

  const directCopy = formatToggleClipboardText('الأذكار اليومية', toggleNode.content);
  assert.equal(directCopy, 'الأذكار اليومية\n1- آية الكرسي\n2- المعوذات');
});

test('swapHardBreakLineInParagraphJson elevates and lowers hardBreak lines while preserving cursor offset', () => {
  // Paragraph: "1- آية الكرسي" (len 13) + <br> (1) + "2- المعوذات" (len 11) + <br> (1) + "3- الإخلاص" (len 10)
  const content = [
    { type: 'text', text: '1- آية الكرسي' },
    { type: 'hardBreak' },
    { type: 'text', text: '2- المعوذات' },
    { type: 'hardBreak' },
    { type: 'text', text: '3- الإخلاص' },
  ];

  // Cursor at offset 16 (inside "2- المعوذات", 2 chars after segment start at 14) -> move UP
  const movedUp = swapHardBreakLineInParagraphJson(content, 16, 'up');
  assert.ok(movedUp);
  assert.equal(movedUp.newParentOffset, 2); // now in segment 0 at offset 2
  assert.equal(
    serializeProseMirrorNodeToText({ type: 'paragraph', content: movedUp.swappedContent }),
    '2- المعوذات\n1- آية الكرسي\n3- الإخلاص'
  );

  // Move DOWN from segment 0 (offset 2 inside "2- المعوذات") back to segment 1
  const movedDown = swapHardBreakLineInParagraphJson(movedUp.swappedContent, 2, 'down');
  assert.ok(movedDown);
  assert.equal(movedDown.newParentOffset, 16); // back at offset 14 + 2 = 16
  assert.equal(
    serializeProseMirrorNodeToText({ type: 'paragraph', content: movedDown.swappedContent }),
    '1- آية الكرسي\n2- المعوذات\n3- الإخلاص'
  );

  // Moving UP when already on first segment (offset 3) returns null so block-level move takes over
  assert.equal(swapHardBreakLineInParagraphJson(content, 3, 'up'), null);

  // Moving DOWN when already on last segment (offset 30) returns null so block-level move takes over
  assert.equal(swapHardBreakLineInParagraphJson(content, 30, 'down'), null);
});

test('detectSlashTrigger ignores Windows paths, URLs, and mid-word slashes/backslashes', () => {
  assert.equal(detectSlashTrigger('C:\\Users\\pc\\Desktop').active, false);
  assert.equal(detectSlashTrigger('D:\\aljami').active, false);
  assert.equal(detectSlashTrigger('https://example.com/path').active, false);
  assert.equal(detectSlashTrigger('أ\\ب').active, false);
  assert.equal(detectSlashTrigger('20/1445').active, false);
});

test('filterSlashCommands resolves all Arabic and English slash command aliases to #1', () => {
  const catalog = [
    { id: 'verse', aliases: ['verse', 'ayah', 'آية', 'اية'], title: 'إدراج آية قرآنية', description: '', keywords: 'آية اية قرآن verse ayah' },
    { id: 'date', aliases: ['date', 'تاريخ'], title: 'إدراج تاريخ هجري/ميلادي', description: '', keywords: 'تاريخ هجري ميلادي date' },
    { id: 'toggle', aliases: ['toggle', 'قائمة', 'مطوية'], title: 'قائمة مطوية', description: '', keywords: 'قائمة مطوية toggle' },
    { id: 'quote', aliases: ['quote', 'نقل'], title: 'نقل موثق', description: '', keywords: 'نقل موثق quote' },
    { id: 'benefit', aliases: ['benefit', 'فائدة'], title: 'فائدة نفيسة', description: '', keywords: 'فائدة نفيسة benefit' },
    { id: 'alert', aliases: ['alert', 'تنبيه'], title: 'تنبيه محقق', description: '', keywords: 'تنبيه محقق alert' },
    { id: 'footnote', aliases: ['footnote', 'حاشية'], title: 'حاشية علمية', description: '', keywords: 'حاشية علمية footnote' },
    { id: 'timestamp', aliases: ['timestamp', 'زمن'], title: 'طابع زمني', description: '', keywords: 'طابع زمني زمن timestamp' },
    { id: 'center', aliases: ['center', 'توسيط'], title: 'توسيط الفقرة', description: '', keywords: 'توسيط center' },
  ];

  assert.equal(filterSlashCommands(catalog, 'آية')[0]?.id, 'verse');
  assert.equal(filterSlashCommands(catalog, 'اية')[0]?.id, 'verse');
  assert.equal(filterSlashCommands(catalog, 'verse')[0]?.id, 'verse');
  assert.equal(filterSlashCommands(catalog, 'ayah')[0]?.id, 'verse');
  assert.equal(filterSlashCommands(catalog, 'تاريخ')[0]?.id, 'date');
  assert.equal(filterSlashCommands(catalog, 'قائمة')[0]?.id, 'toggle');
  assert.equal(filterSlashCommands(catalog, 'مطوية')[0]?.id, 'toggle');
  assert.equal(filterSlashCommands(catalog, 'نقل')[0]?.id, 'quote');
  assert.equal(filterSlashCommands(catalog, 'فائدة')[0]?.id, 'benefit');
  assert.equal(filterSlashCommands(catalog, 'فائده')[0]?.id, 'benefit');
  assert.equal(filterSlashCommands(catalog, 'تنبيه')[0]?.id, 'alert');
  assert.equal(filterSlashCommands(catalog, 'حاشية')[0]?.id, 'footnote');
  assert.equal(filterSlashCommands(catalog, 'زمن')[0]?.id, 'timestamp');
});

test('serializeProseMirrorNodeToText serializes quranVerse blocks cleanly', () => {
  const txt = serializeProseMirrorNodeToText({
    type: 'quranVerse',
    attrs: {
      surah: 2,
      surahName: 'البقرة',
      ayahStart: 255,
      ayahEnd: 255,
      text: 'الله لا إله إلا هو الحي القيوم',
    },
  });
  assert.equal(txt, '﴿ الله لا إله إلا هو الحي القيوم ﴾ [سورة البقرة: ٢٥٥]');
});

test('mergeRecordPatch and resolveMasalaSavePayload never mark a content save as isSummary=true after cache eviction', () => {
  const summaryFromList: Record<string, any> = {
    id: 'm_evicted',
    title: 'مسألة قبل الأرشفة',
    plainText: 'مقتطف قديم...',
    isSummary: true,
    isArchived: true,
    isFavorite: false,
  };
  const editorPatch = {
    content: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نص معدل حديثاً قبل الأرشفة' }] }],
    },
    plainText: 'نص معدل حديثاً قبل الأرشفة',
  };

  // Even if cachedFull & activeFull were evicted (undefined), patch.content MUST promote isSummary -> false
  const merged = mergeRecordPatch(summaryFromList, editorPatch);
  assert.equal(merged.isSummary, false);
  assert.equal(merged.plainText, 'نص معدل حديثاً قبل الأرشفة');

  const payload = resolveMasalaSavePayload({
    id: 'm_evicted',
    patch: editorPatch,
    merged,
    latestFull: null,
    preserveUpdatedAt: false,
  });
  assert.ok(payload);
  assert.equal(payload.isSummary, false);
  assert.equal(payload.plainText, 'نص معدل حديثاً قبل الأرشفة');
  assert.equal(payload.isArchived, true);
  assert.ok(payload.content && payload.content.type === 'doc');

  // Metadata-only patch without content preserves isSummary=true so server keeps existing content intact
  const metaMerged = mergeRecordPatch(summaryFromList, { isFavorite: true });
  const metaPayload = resolveMasalaSavePayload({
    id: 'm_evicted',
    patch: { isFavorite: true },
    merged: metaMerged,
    latestFull: null,
    preserveUpdatedAt: true,
  });
  assert.ok(metaPayload);
  assert.equal(metaPayload.isSummary, true);
  assert.equal(metaPayload.isFavorite, true);
  assert.equal(metaPayload.preserveUpdatedAt, true);
});

test('isShortcutTargetedToPane isolates Ctrl+F and Ctrl+Alt+F strictly to the focused or active split pane', () => {
  const makeFakeEl = (ownerPane: string | null) =>
    ({
      closest: (selector: string) =>
        selector === '[data-editor-pane-id]' && ownerPane
          ? { getAttribute: (attr: string) => (attr === 'data-editor-pane-id' ? ownerPane : null) }
          : null,
    }) as unknown as HTMLElement;

  const primaryInput = makeFakeEl('primary');
  const secondaryInput = makeFakeEl('secondary');
  const outsideBody = makeFakeEl(null);

  const primaryRoot = { contains: (el: Element | null) => el === primaryInput } as unknown as HTMLElement;
  const secondaryRoot = { contains: (el: Element | null) => el === secondaryInput } as unknown as HTMLElement;

  // Focus inside secondary pane -> only secondary handles shortcut, even if lastActive was primary
  assert.equal(isShortcutTargetedToPane('primary', primaryRoot, secondaryInput, 'primary'), false);
  assert.equal(isShortcutTargetedToPane('secondary', secondaryRoot, secondaryInput, 'primary'), true);

  // Focus inside primary pane -> only primary handles shortcut
  assert.equal(isShortcutTargetedToPane('primary', primaryRoot, primaryInput, 'secondary'), true);
  assert.equal(isShortcutTargetedToPane('secondary', secondaryRoot, primaryInput, 'secondary'), false);

  // Focus outside both panes (e.g. body) -> falls back strictly to lastActivePaneId
  assert.equal(isShortcutTargetedToPane('primary', primaryRoot, outsideBody, 'secondary'), false);
  assert.equal(isShortcutTargetedToPane('secondary', secondaryRoot, outsideBody, 'secondary'), true);
});

test('quick ink color & shortcut helpers handle Arabic layouts, validation, and toggle checks', () => {
  assert.equal(sanitizeHexColor('#abc'), '#AABBCC');
  assert.equal(sanitizeHexColor('  #640e0e  '), '#640E0E');
  assert.equal(sanitizeHexColor('javascript:alert(1)'), DEFAULT_QUICK_INK_COLOR);

  assert.equal(normalizeShortcutSpec('ctrl + shift + c'), 'Ctrl+Shift+C');
  assert.equal(normalizeShortcutSpec('alt+c'), 'Alt+C');
  assert.equal(normalizeShortcutSpec('f4'), 'F4');
  // Bare printable typing key without modifier is safely rejected
  assert.equal(normalizeShortcutSpec('c'), DEFAULT_QUICK_INK_SHORTCUT);

  // Matches both English and Arabic keyboard layout via physical event.code
  assert.equal(
    matchesKeyboardShortcut({ altKey: true, code: 'KeyC', key: 'ؤ' }, 'Alt+C'),
    true
  );
  assert.equal(
    matchesKeyboardShortcut({ ctrlKey: true, shiftKey: true, code: 'KeyC', key: '{' }, 'Alt+C'),
    false
  );
  assert.equal(
    shortcutFromKeyboardEvent({ ctrlKey: true, shiftKey: true, code: 'KeyQ', key: 'Q' }),
    'Ctrl+Shift+Q'
  );
  assert.equal(shortcutFromKeyboardEvent({ key: 'Control', ctrlKey: true }), null);
  assert.equal(shortcutFromKeyboardEvent({ key: 'a', code: 'KeyA' }), null);

  // Full-selection vs mixed-selection check for quick ink toggle
  const fakeDoc = (runs: Array<{ text: string; pos: number; marks: any[] }>) => ({
    nodesBetween: (_from: number, _to: number, cb: (node: any, pos: number) => boolean | void) => {
      for (const r of runs) {
        const cont = cb({ isText: true, text: r.text, marks: r.marks }, r.pos);
        if (cont === false) break;
      }
    },
  });

  const allColored = fakeDoc([
    { text: 'قال الشافعي', pos: 1, marks: [{ type: 'textStyle', attrs: { color: '#841313' } }] },
    { text: '   ', pos: 12, marks: [] },
  ]);
  assert.equal(areAllSelectedTextRunsColored(allColored, 1, 15, '#841313'), true);

  const mixedColored = fakeDoc([
    { text: 'قال ', pos: 1, marks: [{ type: 'textStyle', attrs: { color: '#841313' } }] },
    { text: 'الشافعي', pos: 5, marks: [] },
  ]);
  assert.equal(areAllSelectedTextRunsColored(mixedColored, 1, 12, '#841313'), false);
});

test('cleanPastedHtml preserves toggle details/summary/toggle-body structure and data-toggle-id', () => {
  const rawCopiedToggle =
    '<!--StartFragment--><details data-type="toggle" data-toggle-id="tog_keep_1" data-toggle-title="الأصل" data-open="true" open="" class="toggle-block my-1"><summary data-type="toggle-title" class="cursor-pointer font-semibold">الأصل</summary><div data-type="toggle-body" data-toggle-body="true" class="toggle-body-wrap"><div class="toggle-body-inner"><div class="toggle-indent-rail"><div class="toggle-content text-gray-800"><p>المتن الداخلي الأول</p><p>المتن الداخلي الثاني</p></div></div></div></div></details><!--EndFragment-->';
  const cleaned = cleanPastedHtml(rawCopiedToggle);
  assert.ok(cleaned.includes('data-toggle-id="tog_keep_1"'));
  assert.ok(cleaned.includes('data-type="toggle-body"'));
  assert.ok(cleaned.includes('class="toggle-content text-gray-800"'));
  assert.ok(cleaned.includes('<p>المتن الداخلي الأول</p><p>المتن الداخلي الثاني</p>'));
});

test('setEditorContentCleanly resets ProseMirror Undo stack so Ctrl+Z never wipes hydrated draft text', () => {
  const miniSchema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { content: 'inline*', group: 'block', toDOM: () => ['p', 0] },
      text: { group: 'inline' },
    },
  });
  const emptyDoc = miniSchema.node('doc', null, [miniSchema.node('paragraph')]);
  const loadedDoc = miniSchema.node('doc', null, [
    miniSchema.node('paragraph', null, [miniSchema.text('محتوى المسودة المحفوظة مسبقاً')]),
  ]);

  let currentState = EditorState.create({
    doc: emptyDoc,
    plugins: [history()],
  });
  const fakeEditor: any = {
    isDestroyed: false,
    get state() {
      return currentState;
    },
    view: {
      updateState(nextState: EditorState) {
        currentState = nextState;
      },
    },
    commands: {
      // Simulates TipTap's default setContent pushing EMPTY -> loaded onto undo history
      setContent(doc: any) {
        const tr = currentState.tr.replaceWith(0, currentState.doc.content.size, doc.content);
        currentState = currentState.apply(tr);
      },
    },
  };

  setEditorContentCleanly(fakeEditor, loadedDoc);
  assert.equal(undoDepth(fakeEditor.state), 0);
  assert.equal(undo(fakeEditor.state), false);
  assert.equal(fakeEditor.state.doc.textContent, 'محتوى المسودة المحفوظة مسبقاً');
});




