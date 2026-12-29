import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { resolveScopedSelectAllSelection } from './editorHelpers.ts';
import {
  collectVisibleBlocks,
  computeReorderedIndex,
  deleteBlockAtPos,
  deleteBlockRangeAtPositions,
  getBlockArabicLabel,
  getTopLevelBlockRanges,
  insertParagraphAfterBlockAtPos,
  isTextConvertibleBlock,
  liftBlockOutOfToggleAtPos,
  moveBlockWithinContainerAtPos,
  moveTopLevelBlockIntoToggle,
  resolveSelectedSiblingBlockPositions,
  resolveSelectedSiblingBlockRange,
  wrapBlockRangeInToggleAtPositions,
  wrapBlockRangeInToggleFirstLineAsTitle,
  wrapTopLevelBlockInToggle,
} from './blockEditorHelpers.ts';

function createToggleTestSchema() {
  return new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'inline*' },
      hardBreak: { inline: true, group: 'inline', selectable: false },
      quranVerse: {
        group: 'block',
        atom: true,
        attrs: { surah: { default: 4 }, ayahStart: { default: 89 }, size: { default: 'sm' } },
      },
      toggleTitle: { content: 'inline*' },
      toggleBody: { content: 'block+' },
      toggle: {
        group: 'block',
        content: 'toggleTitle toggleBody',
        attrs: { open: { default: false }, title: { default: '' } },
      },
      text: { group: 'inline' },
    },
  });
}

function createFakeEditor(doc: any) {
  let state = EditorState.create({ doc });
  const fakeEditor: any = {
    isDestroyed: false,
    get state() {
      return state;
    },
    view: {
      dispatch(tr: any) {
        state = state.apply(tr);
      },
    },
    commands: {
      focus() {
        return true;
      },
    },
  };
  return fakeEditor;
}

test('computeReorderedIndex computes exact post-removal destination indices', () => {
  // Moving block 0 below block 2 (dropSlot = 3) -> destination index 2
  assert.equal(computeReorderedIndex(4, 0, 3), 2);
  // Moving block 2 above block 1 (dropSlot = 1) -> destination index 1
  assert.equal(computeReorderedIndex(4, 2, 1), 1);
  // No-op when dropping immediately before or after self
  assert.equal(computeReorderedIndex(4, 1, 1), null);
  assert.equal(computeReorderedIndex(4, 1, 2), null);
  // Out of bounds returns null
  assert.equal(computeReorderedIndex(4, -1, 2), null);
  assert.equal(computeReorderedIndex(4, 5, 2), null);
});

test('getBlockArabicLabel & isTextConvertibleBlock handle custom scholarly blocks', () => {
  assert.equal(getBlockArabicLabel('heading', { level: 2 }), 'عنوان 2');
  assert.equal(getBlockArabicLabel('callout', { type: 'alert' }), 'تنبيه');
  assert.equal(getBlockArabicLabel('toggle'), 'قائمة مطوية');
  assert.equal(getBlockArabicLabel('table'), 'جدول');
  assert.equal(isTextConvertibleBlock('paragraph'), true);
  assert.equal(isTextConvertibleBlock('toggle'), true);
  assert.equal(isTextConvertibleBlock('table'), false);
  assert.equal(getBlockArabicLabel('quranVerse'), 'آية قرآنية');
});

test('moveTopLevelBlockIntoToggle moves quranVerse from below or above into toggleBody cleanly', () => {
  const schema = createToggleTestSchema();
  const makeToggle = (open: boolean) =>
    schema.nodes.toggle.create({ open, title: 'مبحث' }, [
      schema.nodes.toggleTitle.create(null, schema.text('مبحث')),
      schema.nodes.toggleBody.create(null, [schema.nodes.paragraph.create()]),
    ]);
  const verse = schema.nodes.quranVerse.create({ surah: 4, ayahStart: 89, size: 'xs' });

  // Case 1: verse BELOW closed toggle -> moves inside toggleBody, opens toggle, removes trailing source block
  const docBelow = schema.nodes.doc.create(null, [makeToggle(false), verse]);
  const ed1 = createFakeEditor(docBelow);
  assert.equal(moveTopLevelBlockIntoToggle(ed1, 1, 0, 0), true);
  assert.equal(ed1.state.doc.childCount, 1);
  const t1 = ed1.state.doc.child(0);
  assert.equal(t1.attrs.open, true);
  assert.equal(t1.child(1).childCount, 1);
  assert.equal(t1.child(1).child(0).type.name, 'quranVerse');
  assert.equal(t1.child(1).child(0).attrs.size, 'xs');

  // Case 2: verse ABOVE open toggle -> moves inside toggleBody without corrupting positions
  const docAbove = schema.nodes.doc.create(null, [verse, makeToggle(true)]);
  const ed2 = createFakeEditor(docAbove);
  assert.equal(moveTopLevelBlockIntoToggle(ed2, 0, 1, 0), true);
  assert.equal(ed2.state.doc.childCount, 1);
  assert.equal(ed2.state.doc.child(0).child(1).child(0).type.name, 'quranVerse');
});

test('wrapTopLevelBlockInToggle wraps quranVerse into a new open toggle', () => {
  const schema = createToggleTestSchema();
  const verse = schema.nodes.quranVerse.create({ surah: 2, ayahStart: 255, size: 'md' });
  const doc = schema.nodes.doc.create(null, [verse]);
  const ed = createFakeEditor(doc);
  assert.equal(wrapTopLevelBlockInToggle(ed, 0, 'آية الكرسي'), true);
  assert.equal(ed.state.doc.childCount, 1);
  const toggle = ed.state.doc.child(0);
  assert.equal(toggle.type.name, 'toggle');
  assert.equal(toggle.attrs.open, true);
  assert.equal(toggle.child(0).textContent, 'آية الكرسي');
  assert.equal(toggle.child(1).child(0).type.name, 'quranVerse');
});

test('collectVisibleBlocks walks open toggles recursively and skips closed toggle bodies', () => {
  const schema = createToggleTestSchema();
  const makeToggle = (title: string, open: boolean, bodyChildren: ReturnType<typeof schema.nodes.paragraph.create>[]) =>
    schema.nodes.toggle.create({ open }, [
      schema.nodes.toggleTitle.create(null, title ? schema.text(title) : undefined),
      schema.nodes.toggleBody.create(null, bodyChildren),
    ]);

  const innerToggle = makeToggle('اقوالهم', false, [
    schema.nodes.paragraph.create(null, schema.text('مخفي داخل المطوية المغلقة')),
  ]);
  const outerOpen = makeToggle('قولهم', true, [
    schema.nodes.paragraph.create(null, schema.text('فقرة داخلية')),
    innerToggle,
  ]);
  const topClosed = makeToggle('مطوية مغلقة', false, [
    schema.nodes.paragraph.create(null, schema.text('لا يظهر')),
  ]);
  const doc = schema.nodes.doc.create(null, [outerOpen, topClosed]);

  const visible = collectVisibleBlocks(doc);
  assert.deepEqual(
    visible.map((b) => ({ type: b.node.type.name, depth: b.depth })),
    [
      { type: 'toggle', depth: 0 },
      { type: 'paragraph', depth: 1 },
      { type: 'toggle', depth: 1 },
      { type: 'toggle', depth: 0 },
    ],
  );
});

test('insertParagraphAfterBlockAtPos inserts a new paragraph inside toggleBody right after a nested block', () => {
  const schema = createToggleTestSchema();
  const innerToggle = schema.nodes.toggle.create({ open: false }, [
    schema.nodes.toggleTitle.create(null, schema.text('اقوالهم')),
    schema.nodes.toggleBody.create(null, [schema.nodes.paragraph.create()]),
  ]);
  const outerToggle = schema.nodes.toggle.create({ open: true }, [
    schema.nodes.toggleTitle.create(null, schema.text('قولهم')),
    schema.nodes.toggleBody.create(null, [innerToggle]),
  ]);
  const doc = schema.nodes.doc.create(null, [outerToggle]);
  const ed = createFakeEditor(doc);

  const visible = collectVisibleBlocks(ed.state.doc);
  const nestedInner = visible.find((b) => b.depth === 1 && b.node.type.name === 'toggle');
  assert.ok(nestedInner);

  assert.equal(insertParagraphAfterBlockAtPos(ed, nestedInner.pos, { openSlash: false }), true);
  const body = ed.state.doc.child(0).child(1);
  assert.equal(body.childCount, 2);
  assert.equal(body.child(0).type.name, 'toggle');
  assert.equal(body.child(1).type.name, 'paragraph');
});

test('moveBlockWithinContainerAtPos reorders blocks inside toggleBody', () => {
  const schema = createToggleTestSchema();
  const p1 = schema.nodes.paragraph.create(null, schema.text('الأولى'));
  const p2 = schema.nodes.paragraph.create(null, schema.text('الثانية'));
  const outerToggle = schema.nodes.toggle.create({ open: true }, [
    schema.nodes.toggleTitle.create(null, schema.text('عنوان')),
    schema.nodes.toggleBody.create(null, [p1, p2]),
  ]);
  const doc = schema.nodes.doc.create(null, [outerToggle]);
  const ed = createFakeEditor(doc);

  const nested = collectVisibleBlocks(ed.state.doc).filter((b) => b.depth === 1);
  assert.equal(nested.length, 2);
  // Move second child to slot 0 (before first child)
  assert.equal(moveBlockWithinContainerAtPos(ed, nested[1].pos, 0), true);
  const body = ed.state.doc.child(0).child(1);
  assert.equal(body.child(0).textContent, 'الثانية');
  assert.equal(body.child(1).textContent, 'الأولى');
});

test('liftBlockOutOfToggleAtPos and deleteBlockAtPos keep non-empty toggleBody', () => {
  const schema = createToggleTestSchema();
  const onlyVerse = schema.nodes.quranVerse.create({ surah: 2, ayahStart: 255, size: 'md' });
  const toggle1 = schema.nodes.toggle.create({ open: true }, [
    schema.nodes.toggleTitle.create(null, schema.text('موضوع')),
    schema.nodes.toggleBody.create(null, [onlyVerse]),
  ]);
  const edLift = createFakeEditor(schema.nodes.doc.create(null, [toggle1]));
  const nestedVerse = collectVisibleBlocks(edLift.state.doc).find((b) => b.depth === 1);
  assert.ok(nestedVerse);

  assert.equal(liftBlockOutOfToggleAtPos(edLift, nestedVerse.pos), true);
  assert.equal(edLift.state.doc.childCount, 2);
  assert.equal(edLift.state.doc.child(1).type.name, 'quranVerse');
  const bodyAfterLift = edLift.state.doc.child(0).child(1);
  assert.equal(bodyAfterLift.childCount, 1);
  assert.equal(bodyAfterLift.child(0).type.name, 'paragraph');

  const edDelete = createFakeEditor(schema.nodes.doc.create(null, [toggle1]));
  const nestedToDelete = collectVisibleBlocks(edDelete.state.doc).find((b) => b.depth === 1);
  assert.ok(nestedToDelete);
  assert.equal(deleteBlockAtPos(edDelete, nestedToDelete.pos), true);
  const bodyAfterDelete = edDelete.state.doc.child(0).child(1);
  assert.equal(bodyAfterDelete.childCount, 1);
  assert.equal(bodyAfterDelete.child(0).type.name, 'paragraph');
});

test('progressive Ctrl+A selects only inside active toggleBody first, then expands outward', () => {
  const schema = createToggleTestSchema();
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('خارج القائمة أعلى')]),
    schema.node('toggle', { open: true, title: 'المطوية الكبرى' }, [
      schema.node('toggleTitle', null, [schema.text('المطوية الكبرى')]),
      schema.node('toggleBody', null, [
        schema.node('paragraph', null, [schema.text('سطر تمهيدي في الكبرى')]),
        schema.node('toggle', { open: true, title: 'المطوية الفرعية' }, [
          schema.node('toggleTitle', null, [schema.text('المطوية الفرعية')]),
          schema.node('toggleBody', null, [
            schema.node('paragraph', null, [schema.text('داخل الفرعية ١')]),
            schema.node('paragraph', null, [schema.text('داخل الفرعية ٢')]),
          ]),
        ]),
      ]),
    ]),
    schema.node('paragraph', null, [schema.text('خارج القائمة أسفل')]),
  ]);

  let innerTargetPos = 0;
  doc.descendants((node, pos) => {
    if (node.isText && node.text === 'داخل الفرعية ١') {
      innerTargetPos = pos + 2;
      return false;
    }
    return true;
  });
  assert.ok(innerTargetPos > 0);

  const state1 = EditorState.create({
    doc,
    selection: TextSelection.create(doc, innerTargetPos),
  });

  // 1st Ctrl+A -> selects ONLY inner toggleBody
  const scoped1 = resolveScopedSelectAllSelection(state1, ($a, $b) =>
    TextSelection.between($a, $b, 1)
  );
  assert.ok(scoped1);
  const selected1 = doc.textBetween(scoped1.from, scoped1.to, '\n');
  assert.equal(selected1, 'داخل الفرعية ١\nداخل الفرعية ٢');

  // 2nd Ctrl+A -> expands to outer toggleBody ONLY (still excludes outer doc paragraphs)
  const state2 = state1.apply(state1.tr.setSelection(scoped1));
  const scoped2 = resolveScopedSelectAllSelection(state2, ($a, $b) =>
    TextSelection.between($a, $b, 1)
  );
  assert.ok(scoped2);
  const selected2 = doc.textBetween(scoped2.from, scoped2.to, '\n');
  assert.ok(selected2.includes('سطر تمهيدي في الكبرى'));
  assert.equal(selected2.includes('خارج القائمة'), false);

  // Deleting inside inner toggleBody keeps both toggles and titles completely intact!
  const afterDelete = state1.apply(state1.tr.setSelection(scoped1).deleteSelection());
  assert.equal(afterDelete.doc.child(0).textContent, 'خارج القائمة أعلى');
  assert.equal(afterDelete.doc.child(1).type.name, 'toggle');
  assert.equal(afterDelete.doc.child(1).child(0).textContent, 'المطوية الكبرى');
  assert.equal(afterDelete.doc.child(2).textContent, 'خارج القائمة أسفل');

  // 3rd Ctrl+A -> returns null so ProseMirror selects full document
  const state3 = state2.apply(state2.tr.setSelection(scoped2));
  const scoped3 = resolveScopedSelectAllSelection(state3, ($a, $b) =>
    TextSelection.between($a, $b, 1)
  );
  assert.equal(scoped3, null);
});

test('resolveSelectedSiblingBlockRange & wrapBlockRangeInToggleAtPositions wrap multiple highlighted lines via first block handle', () => {
  const schema = createToggleTestSchema();
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('السطر الأول')]),
    schema.node('paragraph', null, [schema.text('السطر الثاني')]),
    schema.node('paragraph', null, [schema.text('السطر الثالث')]),
    schema.node('paragraph', null, [schema.text('خارج التحديد')]),
  ]);
  const ranges = getTopLevelBlockRanges(doc);
  assert.equal(ranges.length, 4);

  // Highlight across lines 0, 1, 2 (ending mid-line-2 or right at col 0 of line 3)
  const ed = createFakeEditor(doc);
  const multi = resolveSelectedSiblingBlockRange(
    ed.state.doc,
    { from: ranges[0].pos + 1, to: ranges[3].pos + 1, empty: false },
    ranges[0].pos
  );
  assert.ok(multi);
  assert.deepEqual(multi.blockPositions, [ranges[0].pos, ranges[1].pos, ranges[2].pos]);
  assert.equal(multi.count, 3);

  // Clicking outside the highlighted block does not trigger multi-selection
  assert.equal(
    resolveSelectedSiblingBlockRange(
      ed.state.doc,
      { from: ranges[0].pos + 1, to: ranges[2].end - 1, empty: false },
      ranges[3].pos
    ),
    null
  );

  // Single-block highlight returns null (uses regular single-block wrap)
  assert.equal(
    resolveSelectedSiblingBlockRange(
      ed.state.doc,
      { from: ranges[0].pos + 1, to: ranges[0].end - 2, empty: false },
      ranges[0].pos
    ),
    null
  );

  assert.equal(wrapBlockRangeInToggleAtPositions(ed, multi.blockPositions, 'مجموعة أسطر'), true);
  assert.equal(ed.state.doc.childCount, 2);
  const createdToggle = ed.state.doc.child(0);
  assert.equal(createdToggle.type.name, 'toggle');
  assert.equal(createdToggle.child(0).textContent, 'مجموعة أسطر');
  assert.equal(createdToggle.child(1).childCount, 3);
  assert.equal(createdToggle.child(1).child(0).textContent, 'السطر الأول');
  assert.equal(createdToggle.child(1).child(1).textContent, 'السطر الثاني');
  assert.equal(createdToggle.child(1).child(2).textContent, 'السطر الثالث');
  assert.equal(ed.state.doc.child(1).textContent, 'خارج التحديد');
});

test('resolveSelectedSiblingBlockPositions & wrapBlockRangeInToggleFirstLineAsTitle make first line the toggle title', () => {
  const schema = createToggleTestSchema();
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('أبو الأعلى المودودي «المصطلحات الأربعة»')]),
    schema.node('paragraph', null, [schema.text('ولا تدع مع الله إلهاً آخر')]),
    schema.node('paragraph', null, [schema.text('مما ينبغي أن يلاحظ في هذا المقام')]),
    schema.node('paragraph', null, [schema.text('فقرة خارج التحديد')]),
  ]);
  const ed = createFakeEditor(doc);
  const ranges = getTopLevelBlockRanges(ed.state.doc);

  const positions = resolveSelectedSiblingBlockPositions(ed.state.doc, {
    from: ranges[0].pos + 1,
    to: ranges[3].pos + 1,
    empty: false,
  });
  assert.deepEqual(positions, [ranges[0].pos, ranges[1].pos, ranges[2].pos]);

  assert.equal(wrapBlockRangeInToggleFirstLineAsTitle(ed, positions), true);
  assert.equal(ed.state.doc.childCount, 2);
  const createdToggle = ed.state.doc.child(0);
  assert.equal(createdToggle.type.name, 'toggle');
  assert.equal(createdToggle.attrs.open, true);
  assert.equal(createdToggle.attrs.title, 'أبو الأعلى المودودي «المصطلحات الأربعة»');
  assert.equal(createdToggle.child(0).textContent, 'أبو الأعلى المودودي «المصطلحات الأربعة»');
  assert.equal(createdToggle.child(1).childCount, 2);
  assert.equal(createdToggle.child(1).child(0).textContent, 'ولا تدع مع الله إلهاً آخر');
  assert.equal(createdToggle.child(1).child(1).textContent, 'مما ينبغي أن يلاحظ في هذا المقام');
  assert.equal(ed.state.doc.child(1).textContent, 'فقرة خارج التحديد');

  // Single-block selection with no hardBreak puts the line as title and creates an empty body paragraph
  const singleRanges = getTopLevelBlockRanges(ed.state.doc);
  const singlePos = resolveSelectedSiblingBlockPositions(ed.state.doc, {
    from: singleRanges[1].pos + 1,
    to: singleRanges[1].end - 1,
    empty: false,
  });
  assert.deepEqual(singlePos, [singleRanges[1].pos]);
  assert.equal(wrapBlockRangeInToggleFirstLineAsTitle(ed, singlePos), true);
  const singleToggle = ed.state.doc.child(1);
  assert.equal(singleToggle.type.name, 'toggle');
  assert.equal(singleToggle.child(0).textContent, 'فقرة خارج التحديد');
  assert.equal(singleToggle.child(1).childCount, 1);
  assert.equal(singleToggle.child(1).child(0).textContent, '');
});

test('wrapBlockRangeInToggleFirstLineAsTitle splits a single paragraph at its first hardBreak', () => {
  const schema = createToggleTestSchema();
  const hb = schema.nodes.hardBreak;
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [
      schema.text('السطر الأول عنوان'),
      hb.create(),
      schema.text('السطر الثاني داخل المطوية'),
    ]),
  ]);
  const ed = createFakeEditor(doc);
  const ranges = getTopLevelBlockRanges(ed.state.doc);
  assert.equal(wrapBlockRangeInToggleFirstLineAsTitle(ed, [ranges[0].pos]), true);
  const createdToggle = ed.state.doc.child(0);
  assert.equal(createdToggle.child(0).textContent, 'السطر الأول عنوان');
  assert.equal(createdToggle.child(1).childCount, 1);
  assert.equal(createdToggle.child(1).child(0).textContent, 'السطر الثاني داخل المطوية');
});

test('deleteBlockRangeAtPositions deletes multi-selected blocks cleanly while keeping doc non-empty', () => {
  const schema = createToggleTestSchema();
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('أ')]),
    schema.node('paragraph', null, [schema.text('ب')]),
    schema.node('paragraph', null, [schema.text('ج')]),
  ]);
  const ed = createFakeEditor(doc);
  const ranges = getTopLevelBlockRanges(ed.state.doc);

  assert.equal(deleteBlockRangeAtPositions(ed, [ranges[0].pos, ranges[1].pos]), true);
  assert.equal(ed.state.doc.childCount, 1);
  assert.equal(ed.state.doc.child(0).textContent, 'ج');

  // Deleting all blocks inside container leaves one clean empty paragraph
  const doc2 = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('س١')]),
    schema.node('paragraph', null, [schema.text('س٢')]),
  ]);
  const ed2 = createFakeEditor(doc2);
  const r2 = getTopLevelBlockRanges(ed2.state.doc);
  assert.equal(deleteBlockRangeAtPositions(ed2, [r2[0].pos, r2[1].pos]), true);
  assert.equal(ed2.state.doc.childCount, 1);
  assert.equal(ed2.state.doc.child(0).type.name, 'paragraph');
  assert.equal(ed2.state.doc.child(0).textContent, '');
});
