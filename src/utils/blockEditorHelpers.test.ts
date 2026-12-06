import test from 'node:test';
import assert from 'node:assert/strict';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import {
  collectVisibleBlocks,
  computeReorderedIndex,
  deleteBlockAtPos,
  getBlockArabicLabel,
  insertParagraphAfterBlockAtPos,
  isTextConvertibleBlock,
  liftBlockOutOfToggleAtPos,
  moveBlockWithinContainerAtPos,
  moveTopLevelBlockIntoToggle,
  wrapTopLevelBlockInToggle,
} from './blockEditorHelpers.ts';

function createToggleTestSchema() {
  return new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'text*' },
      quranVerse: {
        group: 'block',
        atom: true,
        attrs: { surah: { default: 4 }, ayahStart: { default: 89 }, size: { default: 'sm' } },
      },
      toggleTitle: { content: 'text*' },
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
