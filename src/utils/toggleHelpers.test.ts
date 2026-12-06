import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseToggleMarkdownShortcut,
  hasMeaningfulToggleBody,
  isToggleCompletelyEmpty,
  buildUnwrappedToggleContent,
  computeToggleTitleMetrics,
  normalizeToggleNodeForSchema,
  extractToggleTitleText,
  extractToggleBodyNodes,
  summarizeToggleOpenStates,
} from './toggleHelpers';

test('parseToggleMarkdownShortcut detects > and >> at line start with optional title', () => {
  assert.deepEqual(parseToggleMarkdownShortcut('> '), { matched: true, title: '' });
  assert.deepEqual(parseToggleMarkdownShortcut('>> '), { matched: true, title: '' });
  assert.deepEqual(parseToggleMarkdownShortcut('> فائدة أصولية'), {
    matched: true,
    title: 'فائدة أصولية',
  });
  assert.equal(parseToggleMarkdownShortcut('5 > 3').matched, false);
  assert.equal(parseToggleMarkdownShortcut('نص > هامش').matched, false);
});

test('hasMeaningfulToggleBody detects text, images, footnotes, and nested toggles cleanly', () => {
  assert.equal(hasMeaningfulToggleBody([]), false);
  assert.equal(hasMeaningfulToggleBody([{ type: 'paragraph' }]), false);
  assert.equal(
    hasMeaningfulToggleBody([{ type: 'paragraph', content: [{ type: 'text', text: '   ' }] }]),
    false
  );
  assert.equal(
    hasMeaningfulToggleBody([{ type: 'paragraph', content: [{ type: 'text', text: 'فائدة' }] }]),
    true
  );
  assert.equal(
    hasMeaningfulToggleBody([{ type: 'toggle', attrs: { title: '', open: true } }]),
    true
  );
  assert.equal(
    hasMeaningfulToggleBody([
      { type: 'toggleTitle', content: [{ type: 'text', text: 'عنوان' }] },
      { type: 'toggleBody', content: [{ type: 'paragraph' }] },
    ]),
    false
  );
  assert.equal(
    hasMeaningfulToggleBody([
      { type: 'toggleTitle', content: [{ type: 'text', text: 'عنوان' }] },
      {
        type: 'toggleBody',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'متن' }] }],
      },
    ]),
    true
  );
});

test('isToggleCompletelyEmpty returns true only when both title and body are empty', () => {
  assert.equal(isToggleCompletelyEmpty('', [{ type: 'paragraph' }]), true);
  assert.equal(isToggleCompletelyEmpty('  ', [{ type: 'paragraph' }]), true);
  assert.equal(isToggleCompletelyEmpty('عنوان', [{ type: 'paragraph' }]), false);
  assert.equal(
    isToggleCompletelyEmpty('', [{ type: 'paragraph', content: [{ type: 'text', text: 'متن' }] }]),
    false
  );
});

test('buildUnwrappedToggleContent preserves plain and rich-marked titles and heading levels', () => {
  // 1. Empty title + empty body -> single empty paragraph
  assert.deepEqual(buildUnwrappedToggleContent('', [{ type: 'paragraph' }]), [
    { type: 'paragraph' },
  ]);

  // 2. Non-empty title + empty body -> promotes title to paragraph
  assert.deepEqual(buildUnwrappedToggleContent('عنوان فرعي', [{ type: 'paragraph' }]), [
    { type: 'paragraph', content: [{ type: 'text', text: 'عنوان فرعي' }] },
  ]);

  // 3. Empty title + real body -> promotes body directly
  const body = [{ type: 'paragraph', content: [{ type: 'text', text: 'الدليل الأول' }] }];
  assert.deepEqual(buildUnwrappedToggleContent('', body), body);

  // 4. Both title and body -> preserves both in order
  assert.deepEqual(buildUnwrappedToggleContent('الأدلة', body), [
    { type: 'paragraph', content: [{ type: 'text', text: 'الأدلة' }] },
    ...body,
  ]);

  // 5. Rich inline marks + heading level preserved on unwrap
  const richInline = [
    {
      type: 'text',
      text: 'مبحث مهم',
      marks: [
        { type: 'underline' },
        { type: 'textStyle', attrs: { color: '#DC2626', fontSize: '30px' } },
      ],
    },
  ];
  const unwrappedRich = buildUnwrappedToggleContent(
    richInline,
    [{ type: 'toggleBody', content: body }],
    2
  );
  assert.deepEqual(unwrappedRich, [
    { type: 'heading', attrs: { level: 2 }, content: richInline },
    ...body,
  ]);
});

test('computeToggleTitleMetrics scales chevron, button box, line box, and indent rail with font size & heading', () => {
  const normal = computeToggleTitleMetrics({ type: 'toggleTitle', attrs: { level: 0 }, content: [{ type: 'text', text: 'عنوان عادي' }] }, 18);
  const large = computeToggleTitleMetrics(
    {
      type: 'toggleTitle',
      attrs: { level: 0 },
      content: [
        {
          type: 'text',
          text: 'عنوان ضخم',
          marks: [{ type: 'textStyle', attrs: { fontSize: '36px', color: '#DC2626' } }],
        },
      ],
    },
    18
  );
  const h1 = computeToggleTitleMetrics(
    {
      type: 'toggleTitle',
      attrs: { level: 1 },
      content: [
        { type: 'text', text: 'جزء أحمر ', marks: [{ type: 'textStyle', attrs: { color: '#DC2626' } }] },
        { type: 'text', text: 'جزء أزرق', marks: [{ type: 'textStyle', attrs: { color: '#1D4ED8' } }] },
      ],
    },
    18
  );

  assert.equal(normal.effectivePx, 18);
  assert.equal(normal.dominantColor, null);

  assert.equal(large.effectivePx, 36);
  assert.ok(large.chevronPx > normal.chevronPx);
  assert.ok(large.buttonBoxPx > normal.buttonBoxPx);
  assert.ok(large.lineHeightPx > normal.lineHeightPx);
  assert.ok(large.indentMarginPx > normal.indentMarginPx);
  assert.equal(large.dominantColor, '#DC2626');

  assert.equal(h1.effectivePx, 32);
  assert.ok(h1.chevronPx > normal.chevronPx);
  assert.equal(h1.dominantColor, null); // mixed colors -> neutral stone chevron
});

test('normalizeToggleNodeForSchema upgrades legacy toggles losslessly and is idempotent', () => {
  const legacy = {
    type: 'toggle',
    attrs: { title: 'القول الأول', open: false },
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'الشرح' }] },
      {
        type: 'toggle',
        attrs: { title: 'فرع داخلي', open: true },
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'تفصيل' }] }],
      },
    ],
  };

  const upgraded = normalizeToggleNodeForSchema(legacy);
  assert.equal(upgraded.type, 'toggle');
  assert.equal(upgraded.attrs.open, false);
  assert.equal(upgraded.attrs.title, 'القول الأول');
  assert.equal(upgraded.content.length, 2);
  assert.equal(upgraded.content[0].type, 'toggleTitle');
  assert.equal(extractToggleTitleText(upgraded), 'القول الأول');
  assert.equal(upgraded.content[1].type, 'toggleBody');

  const bodyNodes = extractToggleBodyNodes(upgraded);
  assert.equal(bodyNodes.length, 2);
  assert.equal(bodyNodes[1].type, 'toggle');
  assert.equal(bodyNodes[1].content[0].type, 'toggleTitle');
  assert.equal(extractToggleTitleText(bodyNodes[1]), 'فرع داخلي');

  // Idempotent on already-upgraded node with rich marks
  const richUpgraded = {
    ...upgraded,
    content: [
      {
        type: 'toggleTitle',
        attrs: { level: 2 },
        content: [
          {
            type: 'text',
            text: 'القول المحقق',
            marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { color: '#047857' } }],
          },
        ],
      },
      upgraded.content[1],
    ],
  };
  const again = normalizeToggleNodeForSchema(richUpgraded);
  assert.deepEqual(again.content[0], richUpgraded.content[0]);
  assert.equal(again.attrs.title, 'القول المحقق');
});

test('summarizeToggleOpenStates counts nested toggles and chooses expand-all when any toggle is closed', () => {
  assert.deepEqual(summarizeToggleOpenStates({ type: 'doc', content: [{ type: 'paragraph' }] }), {
    total: 0,
    openCount: 0,
    closedCount: 0,
    nextOpen: true,
  });

  const mixedDoc = {
    type: 'doc',
    content: [
      {
        type: 'toggle',
        attrs: { open: true },
        content: [
          { type: 'toggleTitle' },
          {
            type: 'toggleBody',
            content: [
              {
                type: 'toggle',
                attrs: { open: false },
                content: [{ type: 'toggleTitle' }, { type: 'toggleBody', content: [{ type: 'paragraph' }] }],
              },
            ],
          },
        ],
      },
      {
        type: 'toggle',
        attrs: { open: true },
        content: [{ type: 'toggleTitle' }, { type: 'toggleBody', content: [{ type: 'paragraph' }] }],
      },
    ],
  };

  assert.deepEqual(summarizeToggleOpenStates(mixedDoc), {
    total: 3,
    openCount: 2,
    closedCount: 1,
    nextOpen: true,
  });

  const allOpenDoc = {
    type: 'doc',
    content: [
      { type: 'toggle', attrs: { open: true }, content: [] },
      { type: 'toggle', attrs: {}, content: [] },
    ],
  };

  assert.deepEqual(summarizeToggleOpenStates(allOpenDoc), {
    total: 2,
    openCount: 2,
    closedCount: 0,
    nextOpen: false,
  });
});

