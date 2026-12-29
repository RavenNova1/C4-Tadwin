import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeReminderKeys,
  addDaysIso,
  buildCalendarIcsExport,
  buildCalendarMonthGrid,
  buildCalendarWeekGrid,
  buildDrawingSvgExport,
  checklistToPlainText,
  collectDueCalendarReminders,
  compactDrawingElementForStorage,
  compactMiscStoreForStorage,
  countScratchpadStats,
  decodeDeltaPoints,
  diffDaysIso,
  doesEventOccurOnDate,
  encodeDeltaPoints,
  extractUrlsFromText,
  findNextHijriTargetDate,
  formatHumanGregorianDate,
  formatHumanHijriDate,
  getBuiltinIslamicMarkers,
  getDrawingElementBounds,
  getDrawingElementsUnionBounds,
  getDrawingHandlePoints,
  getNextOccurrenceIso,
  getRelativeDayLabel,
  gregorianToHijri,
  hitTestDrawingElement,
  makeReminderOccurrenceKey,
  rdpSimplifyPoints,
  resizeDrawingElementByDelta,
  sanitizeMiscStore,
  seedTrialReminderEventsIfNeeded,
  simplifyStrokePoints,
  textLinesToChecklist,
  translateDrawingElement,
} from './miscHelpers';

test('gregorianToHijri honors moonsighting offset and produces valid Hijri dates', () => {
  const base = gregorianToHijri('2026-12-15', 0);
  const plus1 = gregorianToHijri('2026-12-15', 1);
  assert.ok(base.year >= 1440 && base.year <= 1455);
  assert.ok(base.month >= 1 && base.month <= 12);
  assert.ok(base.day >= 1 && base.day <= 30);
  assert.ok(base.monthNameAr.length > 0);
  assert.notEqual(plus1.day, base.day);
});

test('date arithmetic and buildCalendarMonthGrid keep exact grid dimensions and week starts', () => {
  assert.equal(addDaysIso('2026-12-31', 1), '2027-01-01');
  assert.equal(diffDaysIso('2026-12-15', '2026-12-25'), 10);

  const grid = buildCalendarMonthGrid(2026, 12, '2026-12-15', {
    weekStartsOn: 'saturday',
    hijriOffsetDays: 0,
  });
  assert.ok(grid.length === 35 || grid.length === 42);
  const todayCell = grid.find((c) => c.iso === '2026-12-15');
  assert.ok(todayCell?.isToday);
  assert.equal(grid.filter((c) => c.isCurrentMonth).length, 31);
});

test('recurrence matcher handles weekly, monthly_hijri, and yearly_hijri events plus next countdown date', () => {
  const weeklyEv = { date: '2026-12-15', recurrence: 'weekly' as const };
  assert.equal(doesEventOccurOnDate(weeklyEv, '2026-12-22', 0), true);
  assert.equal(doesEventOccurOnDate(weeklyEv, '2026-12-23', 0), false);

  const hToday = gregorianToHijri('2026-12-15', 0);
  const ramadanScan = findNextHijriTargetDate(9, 1, '2026-12-15', 0);
  assert.ok(ramadanScan !== null);
  assert.ok(ramadanScan.daysUntil >= 0 && ramadanScan.daysUntil <= 380);

  const hijriYearly = { date: '2026-12-15', recurrence: 'yearly_hijri' as const };
  assert.equal(doesEventOccurOnDate(hijriYearly, '2026-12-15', 0), true);
  const nextSame = getNextOccurrenceIso(hijriYearly, '2026-12-15', 0);
  assert.equal(nextSame, '2026-12-15');
  assert.ok(hToday.day >= 1);
});

test('builtin Islamic markers detect white days and Monday/Thursday fasting', () => {
  const whiteMarkers = getBuiltinIslamicMarkers(
    '2026-12-15',
    { year: 1448, month: 7, day: 14, monthNameAr: 'رجب' },
    { showMajorIslamicHolidays: true, showWhiteFastingDays: true, showMonThuFasting: false }
  );
  assert.ok(whiteMarkers.some((m) => m.id === 'isl_white'));

  const ramadanMarkers = getBuiltinIslamicMarkers(
    '2026-12-15',
    { year: 1448, month: 9, day: 1, monthNameAr: 'رمضان' },
    { showMajorIslamicHolidays: true, showWhiteFastingDays: true, showMonThuFasting: false }
  );
  assert.ok(ramadanMarkers.some((m) => m.id === 'isl_ramadan1'));
});

test('scratchpad helpers count stats, extract URLs, convert checklists, and export valid ICS', () => {
  const stats = countScratchpadStats('hello world\nhttps://example.com/game');
  assert.equal(stats.lines, 2);
  assert.equal(stats.words, 3);
  assert.deepEqual(extractUrlsFromText('check https://a.com and http://b.org/1!'), [
    'https://a.com',
    'http://b.org/1!',
  ]);

  const chk = textLinesToChecklist('[x] Buy mouse\n- Check release date');
  assert.equal(chk.length, 2);
  assert.equal(chk[0].done, true);
  assert.equal(chk[1].done, false);
  assert.equal(checklistToPlainText(chk), '[x] Buy mouse\n[ ] Check release date');

  const ics = buildCalendarIcsExport([
    {
      id: 'e1',
      date: '2026-12-20',
      title: 'GTA Release',
      categoryId: 'games',
      color: 'indigo',
      recurrence: 'once',
      pinCountdown: true,
      highlightCell: true,
      isStarred: false,
      isDone: false,
      createdAt: '2026-12-15T00:00:00Z',
      updatedAt: '2026-12-15T00:00:00Z',
    },
  ]);
  assert.ok(ics.includes('BEGIN:VCALENDAR') && ics.includes('DTSTART;VALUE=DATE:20261220'));
});

test('sanitizeMiscStore clamps bounds, ensures default scratchpad, and filters bad records', () => {
  const clean = sanitizeMiscStore({
    events: [
      { id: 'ev1', date: '2026-12-25', title: 'إصدار لعبة', pinCountdown: true },
      { id: 'bad', date: 'invalid', title: 'no' },
    ],
    settings: {
      hijriOffsetDays: 99,
      scratchpadFontSize: 100,
      maxEventsPerCell: 99,
      defaultCalendarView: 'week',
      calendarNavDirection: 'left_forward',
      hijriCellDisplayMode: 'smart',
    },
  });
  assert.equal(clean.events.length, 1);
  assert.equal(clean.pads.length, 1);
  assert.equal(clean.settings.hijriOffsetDays, 2);
  assert.equal(clean.settings.scratchpadFontSize, 28);
  assert.equal(clean.settings.maxEventsPerCell, 3);
  assert.equal(clean.settings.defaultCalendarView, 'week');
  // Legacy settings without settingsSchemaVersion >= 2 normalize to right_forward
  assert.equal(clean.settings.calendarNavDirection, 'right_forward');
  assert.equal(clean.settings.hijriCellDisplayMode, 'smart');

  const v2ExplicitLeft = sanitizeMiscStore({
    settings: { settingsSchemaVersion: 2, calendarNavDirection: 'left_forward' },
  });
  assert.equal(v2ExplicitLeft.settings.calendarNavDirection, 'left_forward');
  assert.equal(clean.drawings.length, 1);

  const simplified = simplifyStrokePoints([0.12, 0.14, 0.5, 0.6, 15.26, 20.84], 2);
  assert.deepEqual(simplified, [0.1, 0.1, 15.3, 20.8]);

  const penEl = {
    id: 'p1',
    type: 'pen' as const,
    color: '#1c1917',
    strokeWidth: 3,
    points: [10, 10, 50, 10],
  };
  assert.equal(hitTestDrawingElement(penEl, 30, 12), true);
  assert.equal(hitTestDrawingElement(penEl, 30, 90), false);
  const moved = translateDrawingElement(penEl, 5, -2);
  assert.deepEqual(moved.points, [15, 8, 55, 8]);

  const svg = buildDrawingSvgExport({
    id: 'b1',
    title: 'Test',
    bg: 'dots',
    isPinned: false,
    color: 'indigo',
    elements: [penEl],
    createdAt: '2026-12-16T00:00:00Z',
    updatedAt: '2026-12-16T00:00:00Z',
  });
  assert.ok(svg.includes('<svg') && svg.includes('<path d="M 10 10 L 50 10"'));

  const week = buildCalendarWeekGrid('2026-12-15', '2026-12-15', {
    weekStartsOn: 'saturday',
    hijriOffsetDays: 0,
  });
  assert.equal(week.length, 7);
  assert.ok(week.some((c) => c.isToday && c.iso === '2026-12-15'));
  assert.equal(formatHumanGregorianDate('2026-12-15', 'western'), '15 ديسمبر 2026');
  assert.equal(getRelativeDayLabel(0, 'western'), 'اليوم');
  assert.equal(getRelativeDayLabel(1, 'western'), 'غداً');
  assert.ok(formatHumanHijriDate(gregorianToHijri('2026-12-15', 0), 'western').includes('هـ'));
});

test('drawing bounds, resize handles, SVG image/transparent export, and scratchpad doc sanitize', () => {
  const rectEl = {
    id: 'r1',
    type: 'rect' as const,
    color: '#1c1917',
    strokeWidth: 3,
    x: 100,
    y: 100,
    w: 80,
    h: 40,
  };
  const rBounds = getDrawingElementBounds(rectEl);
  assert.deepEqual(rBounds, { x: 100, y: 100, w: 80, h: 40 });
  const rHandles = getDrawingHandlePoints(rectEl);
  assert.equal(rHandles.length, 8);
  const resizedRect = resizeDrawingElementByDelta(rectEl, 'se', 20, 10);
  assert.deepEqual({ x: resizedRect.x, y: resizedRect.y, w: resizedRect.w, h: resizedRect.h }, { x: 100, y: 100, w: 100, h: 50 });

  const arrowEl = {
    id: 'a1',
    type: 'arrow' as const,
    color: '#1d4ed8',
    strokeWidth: 3,
    x: 20,
    y: 30,
    w: 50,
    h: 0,
  };
  assert.equal(getDrawingHandlePoints(arrowEl).length, 2);
  const movedStart = resizeDrawingElementByDelta(arrowEl, 'start', 10, 10);
  assert.deepEqual({ x: movedStart.x, y: movedStart.y, w: movedStart.w, h: movedStart.h }, { x: 30, y: 40, w: 40, h: -10 });

  const union = getDrawingElementsUnionBounds([rectEl, arrowEl]);
  assert.ok(union && union.x <= 20 && union.w >= 160);

  const imgEl = {
    id: 'img1',
    type: 'image' as const,
    color: '#1c1917',
    strokeWidth: 2,
    x: 10,
    y: 10,
    w: 120,
    h: 90,
    src: '/api/attachments/img_hash_abc.webp',
  };
  const transparentSvg = buildDrawingSvgExport(
    {
      id: 'b2',
      title: 'Images',
      bg: 'dots',
      isPinned: false,
      color: 'indigo',
      elements: [imgEl],
      createdAt: '2026-12-16T00:00:00Z',
      updatedAt: '2026-12-16T00:00:00Z',
    },
    { transparent: true }
  );
  assert.ok(transparentSvg.includes('<image href="/api/attachments/img_hash_abc.webp"'));
  assert.equal(transparentSvg.includes('fill="#FFFFFF"'), false);

  const richStore = sanitizeMiscStore({
    pads: [
      {
        id: 'pad_rich',
        title: 'مسودة غنية',
        mode: 'text',
        content: 'فائدة نفيسة',
        doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'فائدة نفيسة' }] }] },
        checklist: [],
        isPinned: true,
        color: 'amber',
      },
    ],
    drawings: [
      {
        id: 'd_img',
        title: 'لوحة بالصور',
        bg: 'warm',
        isPinned: false,
        color: 'indigo',
        elements: [
          imgEl,
          { id: 'pen_t', type: 'pen', color: '#1c1917', strokeWidth: 4, tapered: true, points: [0, 0, 12, 8] },
        ],
      },
    ],
  });
  assert.equal(richStore.pads[0].doc?.type, 'doc');
  assert.equal(richStore.drawings[0].elements[0].src, '/api/attachments/img_hash_abc.webp');
  assert.equal(richStore.drawings[0].elements[1].tapered, true);

  // Tier 1 Compression: RDP simplification, integer delta points encoding, and default stripping
  const collinear = [0, 0, 10, 0, 20, 0, 30, 0, 40, 0, 50, 0, 60, 0, 70, 0, 80, 0];
  const rdpOut = rdpSimplifyPoints(collinear, 0.7);
  assert.deepEqual(rdpOut, [0, 0, 80, 0]);

  const absPts = [342.4, 189.2, 345.1, 191.6, 349.8, 194.2, 348.2, 196.1];
  const dp = encodeDeltaPoints(absPts);
  assert.deepEqual(dp, [342, 189, 3, 3, 5, 2, -2, 2]);
  assert.deepEqual(decodeDeltaPoints(dp), [342, 189, 345, 192, 350, 194, 348, 196]);

  const packedEl = compactDrawingElementForStorage({
    id: 'e1',
    type: 'rect',
    color: '#1c1917',
    fillColor: 'transparent',
    strokeWidth: 3,
    opacity: 1,
    dashed: false,
    x: 10.4,
    y: 20.6,
    w: 50,
    h: 30,
  });
  assert.equal('opacity' in packedEl, false);
  assert.equal('dashed' in packedEl, false);
  assert.equal('fillColor' in packedEl, false);

  const packedStore = compactMiscStoreForStorage(richStore);
  const unpacked = sanitizeMiscStore(packedStore);
  assert.deepEqual(unpacked.drawings[0].elements[1].points, [0, 0, 12, 8]);
  assert.equal(unpacked.drawings[0].elements[1].tapered, true);
});

test('multi-line drawing text bounds/SVG export and Hijri day-30 / past once recurrences work accurately', () => {
  const multiText = {
    id: 'txt_multi',
    type: 'text' as const,
    color: '#1c1917',
    strokeWidth: 2,
    x: 20,
    y: 50,
    fontSize: 20,
    text: 'السطر الأول\nالسطر الثاني طويل',
  };
  const b = getDrawingElementBounds(multiText);
  assert.ok(b.h > 40);
  const svg = buildDrawingSvgExport({
    id: 'd_multi',
    title: 'multi',
    bg: 'warm',
    isPinned: false,
    color: 'amber',
    elements: [multiText],
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
  });
  assert.equal(svg.includes('<tspan'), true);
  assert.equal(svg.includes('السطر الثاني طويل</tspan>'), true);

  // Past one-time event returns null instead of expired date
  assert.equal(
    getNextOccurrenceIso({ date: '2026-12-01', recurrence: 'once' }, '2026-12-15', 0),
    null
  );

  // Find a 30-day Hijri month origin and test a 29-day month for clamped monthly_hijri match
  const thirtyCandidates = ['2026-11-10', '2026-12-10', '2027-01-09', '2027-02-07'];
  const day30Iso = thirtyCandidates.find((d) => gregorianToHijri(d, 0).day === 30);
  if (day30Iso) {
    // Advance one synodic month; if that Hijri month has 29 days, day 29 should match clamped day 30
    const nextMonthEnd = ['2026-12-09', '2027-01-08', '2027-02-06', '2027-03-08'].find((d) => {
      const h = gregorianToHijri(d, 0);
      const hTomorrow = gregorianToHijri(addDaysIso(d, 1), 0);
      return h.day === 29 && hTomorrow.day === 1;
    });
    if (nextMonthEnd) {
      assert.equal(
        doesEventOccurOnDate({ date: day30Iso, recurrence: 'monthly_hijri' }, nextMonthEnd, 0),
        true
      );
    }
  }
});

test('calendar reminder popup collects yesterday/today/tomorrow, respects Thank You ack per occurrence, and seeds trial once', () => {
  const today = '2026-12-26';
  const base = sanitizeMiscStore({});

  // First call seeds 3 trial events (yesterday, today, tomorrow)
  const seeded = seedTrialReminderEventsIfNeeded(base, today);
  assert.equal(seeded.didSeed, true);
  assert.equal(seeded.store.reminderTrialSeeded, true);
  assert.equal(seeded.store.events.length, 3);

  // Second call never re-seeds even if user deleted events
  const emptied = { ...seeded.store, events: [] };
  const seededAgain = seedTrialReminderEventsIfNeeded(emptied, today);
  assert.equal(seededAgain.didSeed, false);
  assert.equal(seededAgain.store.events.length, 0);

  // Collect returns yesterday -> today -> tomorrow
  const initialDue = collectDueCalendarReminders(
    seeded.store.events,
    today,
    seeded.store.acknowledgedReminders || [],
    0
  );
  assert.deepEqual(
    initialDue.map((d) => d.bucket),
    ['yesterday', 'today', 'tomorrow']
  );

  // Acknowledge only "today" ("Thank you") -> yesterday & tomorrow remain
  const todayKey = makeReminderOccurrenceKey('trial_rem_today', today);
  const afterAck = acknowledgeReminderKeys(seeded.store, [todayKey]);
  const roundTripped = sanitizeMiscStore(afterAck);
  assert.equal(roundTripped.reminderTrialSeeded, true);
  assert.ok(roundTripped.acknowledgedReminders?.includes(todayKey));

  const remaining = collectDueCalendarReminders(
    roundTripped.events,
    today,
    roundTripped.acknowledgedReminders || [],
    0
  );
  assert.deepEqual(
    remaining.map((d) => d.bucket),
    ['yesterday', 'tomorrow']
  );

  // Recurring event acknowledged on one date still reminds on the next occurrence
  const weeklyStore = sanitizeMiscStore({
    events: [
      {
        id: 'ev_weekly',
        date: '2026-12-19',
        title: 'مراجعة أسبوعية',
        categoryId: 'study',
        color: 'sky',
        recurrence: 'weekly',
        pinCountdown: false,
        highlightCell: true,
        isStarred: false,
        isDone: false,
      },
    ],
    acknowledgedReminders: [makeReminderOccurrenceKey('ev_weekly', '2026-12-19')],
  });
  const weeklyDue = collectDueCalendarReminders(
    weeklyStore.events,
    '2026-12-26',
    weeklyStore.acknowledgedReminders || [],
    0
  );
  assert.equal(weeklyDue.length, 1);
  assert.equal(weeklyDue[0].bucket, 'today');
  assert.equal(weeklyDue[0].occurrenceIso, '2026-12-26');
});
