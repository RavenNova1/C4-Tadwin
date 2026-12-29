import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CalendarDays,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Sparkles,
  X,
} from 'lucide-react';
import {
  addDaysIso,
  buildCalendarMonthGrid,
  diffDaysIso,
  doesEventOccurOnDate,
  DueCalendarReminder,
  DueReminderBucket,
  formatCalendarDigits,
  formatHumanGregorianDate,
  formatHumanHijriDate,
  getNextOccurrenceIso,
  getRelativeDayLabel,
  GREGORIAN_MONTH_NAMES_AR,
  gregorianToHijri,
  makeReminderOccurrenceKey,
  MISC_COLOR_STYLES,
  MiscCalendarEvent,
  MiscCategoryDef,
  MiscSettings,
  WEEKDAY_NAMES_AR,
} from '../../utils/miscHelpers';

interface CalendarReminderModalProps {
  isOpen: boolean;
  items: DueCalendarReminder[];
  allEvents: MiscCalendarEvent[];
  acknowledgedKeys: readonly string[];
  categories: MiscCategoryDef[];
  todayIso: string;
  hijriOffsetDays?: -2 | -1 | 0 | 1 | 2;
  weekStartsOn?: MiscSettings['weekStartsOn'];
  numeralStyle?: 'western' | 'arabic';
  onAcknowledge: (key: string) => void;
  onAcknowledgeAll: (keys: string[]) => void;
  onDismissSession: () => void;
  onOpenCalendar: () => void;
  onInteractCalendar?: () => void;
}

const BUCKET_META: Record<
  DueReminderBucket,
  {
    label: string;
    chipCls: string;
    dotCls: string;
  }
> = {
  yesterday: {
    label: 'أمس',
    chipCls: 'text-rose-800 bg-rose-50/90 border-rose-200/80',
    dotCls: 'bg-rose-500',
  },
  today: {
    label: 'اليوم',
    chipCls: 'text-amber-900 bg-amber-50/95 border-amber-300/80',
    dotCls: 'bg-amber-500',
  },
  tomorrow: {
    label: 'غداً',
    chipCls: 'text-emerald-800 bg-emerald-50/90 border-emerald-200/80',
    dotCls: 'bg-emerald-600',
  },
};

const WEEK_ORDER_MAP: Record<MiscSettings['weekStartsOn'], number[]> = {
  saturday: [6, 0, 1, 2, 3, 4, 5],
  sunday: [0, 1, 2, 3, 4, 5, 6],
  monday: [1, 2, 3, 4, 5, 6, 0],
};

export const CalendarReminderModal: React.FC<CalendarReminderModalProps> = ({
  isOpen,
  items,
  allEvents,
  acknowledgedKeys,
  categories,
  todayIso,
  hijriOffsetDays = 0,
  weekStartsOn = 'saturday',
  numeralStyle = 'western',
  onAcknowledge,
  onAcknowledgeAll,
  onDismissSession,
  onOpenCalendar,
  onInteractCalendar,
}) => {
  const initialParts = useMemo(() => {
    const [y, m] = todayIso.split('-').map(Number);
    return { year: y || 2026, month: m || 12 };
  }, [todayIso]);

  const [calYear, setCalYear] = useState(initialParts.year);
  const [calMonth, setCalMonth] = useState(initialParts.month);
  const [selectedIso, setSelectedIso] = useState(todayIso);

  useEffect(() => {
    if (isOpen) {
      setCalYear(initialParts.year);
      setCalMonth(initialParts.month);
      setSelectedIso(todayIso);
    }
  }, [isOpen, initialParts.year, initialParts.month, todayIso]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onDismissSession();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onDismissSession]);

  const catMap = useMemo(() => {
    const map = new Map<string, MiscCategoryDef>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const ackSet = useMemo(() => new Set(acknowledgedKeys), [acknowledgedKeys]);

  const yesterdayIso = useMemo(() => addDaysIso(todayIso, -1), [todayIso]);
  const tomorrowIso = useMemo(() => addDaysIso(todayIso, 1), [todayIso]);

  const monthCells = useMemo(
    () =>
      buildCalendarMonthGrid(calYear, calMonth, todayIso, {
        weekStartsOn,
        hijriOffsetDays,
      }),
    [calYear, calMonth, todayIso, weekStartsOn, hijriOffsetDays]
  );

  // Map each visible day ISO -> matching events (so dot indicators render instantly)
  const cellEventsMap = useMemo(() => {
    const map = new Map<string, MiscCalendarEvent[]>();
    if (!allEvents.length) return map;
    for (const cell of monthCells) {
      const hits: MiscCalendarEvent[] = [];
      for (const ev of allEvents) {
        if (doesEventOccurOnDate(ev, cell.iso, hijriOffsetDays)) {
          hits.push(ev);
        }
      }
      if (hits.length > 0) map.set(cell.iso, hits);
    }
    return map;
  }, [monthCells, allEvents, hijriOffsetDays]);

  const selectedDayEvents = useMemo(() => {
    const list: MiscCalendarEvent[] = [];
    for (const ev of allEvents) {
      if (doesEventOccurOnDate(ev, selectedIso, hijriOffsetDays)) {
        list.push(ev);
      }
    }
    return list.sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
  }, [allEvents, selectedIso, hijriOffsetDays]);

  // Next upcoming events AFTER tomorrow (gives instant forward visibility!)
  const upcomingAhead = useMemo(() => {
    const afterTomorrow = addDaysIso(todayIso, 2);
    const out: Array<{ ev: MiscCalendarEvent; iso: string; diff: number }> = [];
    for (const ev of allEvents) {
      if (ev.isDone) continue;
      const nextIso = getNextOccurrenceIso(ev, afterTomorrow, hijriOffsetDays);
      if (!nextIso) continue;
      out.push({ ev, iso: nextIso, diff: diffDaysIso(todayIso, nextIso) });
    }
    out.sort((a, b) => a.iso.localeCompare(b.iso));
    return out.slice(0, 4);
  }, [allEvents, todayIso, hijriOffsetDays]);

  const hijriMonthSpan = useMemo(() => {
    const inMonth = monthCells.filter((c) => c.isCurrentMonth);
    if (!inMonth.length) return '';
    const first = inMonth[0].hijri;
    const last = inMonth[inMonth.length - 1].hijri;
    if (first.month === last.month) {
      return `${first.monthNameAr} ${formatCalendarDigits(first.year, numeralStyle)} هـ`;
    }
    return `${first.monthNameAr} – ${last.monthNameAr} ${formatCalendarDigits(last.year, numeralStyle)} هـ`;
  }, [monthCells, numeralStyle]);

  const grouped: Record<DueReminderBucket, DueCalendarReminder[]> = useMemo(() => {
    const g: Record<DueReminderBucket, DueCalendarReminder[]> = {
      yesterday: [],
      today: [],
      tomorrow: [],
    };
    for (const it of items) g[it.bucket].push(it);
    return g;
  }, [items]);

  if (!isOpen) return null;

  const shiftMonth = (delta: number) => {
    onInteractCalendar?.();
    let m = calMonth + delta;
    let y = calYear;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    setCalYear(y);
    setCalMonth(m);
  };

  const jumpToday = () => {
    onInteractCalendar?.();
    setCalYear(initialParts.year);
    setCalMonth(initialParts.month);
    setSelectedIso(todayIso);
  };

  const selectDay = (iso: string, inCurrentMonth: boolean) => {
    onInteractCalendar?.();
    setSelectedIso(iso);
    if (!inCurrentMonth) {
      const [y, m] = iso.split('-').map(Number);
      if (y && m) {
        setCalYear(y);
        setCalMonth(m);
      }
    }
  };

  const orderedBuckets: DueReminderBucket[] = ['yesterday', 'today', 'tomorrow'];
  const weekdayHeaders = WEEK_ORDER_MAP[weekStartsOn] || WEEK_ORDER_MAP.saturday;
  const selectedDiff = diffDaysIso(todayIso, selectedIso);
  const selectedHijri = gregorianToHijri(selectedIso, hijriOffsetDays);

  return (
    <div
      dir="rtl"
      data-testid="calendar-reminder-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onDismissSession();
      }}
      className="fixed inset-0 z-[9995] bg-[#1C140C]/45 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="calendar-reminder-title"
        data-testid="calendar-reminder-modal"
        className="w-full max-w-[900px] max-h-[88vh] rounded-2xl border-[1.5px] border-[#D5C3A5] bg-[#FBF6EC] shadow-[0_28px_70px_rgba(24,16,8,0.3)] flex flex-col overflow-hidden text-[#2B2118]"
      >
        {/* Clean Minimal Header */}
        <div className="px-5 py-3.5 bg-[#F4ECDD] border-b border-[#E0D2BA] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#8A4A1F] text-[#FFFBF4] flex items-center justify-center shadow-xs shrink-0">
              <Bell className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="calendar-reminder-title"
                  className="text-[15.5px] font-extrabold text-[#2B2118] leading-tight"
                >
                  تذكيرات التقويم
                </h2>
                {items.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#8A4A1F]/12 text-[#7A3F16] border border-[#D4B48C] font-mono text-[10.5px] font-extrabold">
                    {formatCalendarDigits(items.length, numeralStyle)}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#7D6852] mt-0.5 truncate">
                {formatHumanGregorianDate(todayIso, numeralStyle)} ·{' '}
                {formatHumanHijriDate(gregorianToHijri(todayIso, hijriOffsetDays), numeralStyle)}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="calendar-reminder-close-x"
            onClick={onDismissSession}
            title="إغلاق مؤقت (سيعود التذكير عند إعادة فتح البرنامج)"
            aria-label="إغلاق مؤقت"
            className="h-8 w-8 rounded-lg bg-[#EAE0CC] hover:bg-[#DFD1B6] text-[#4A3B2C] inline-flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Two-Pane Body: Due Reminders (Right) + Interactive Mini Calendar (Left) */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[minmax(0,1.15fr)_335px] divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-[#E2D4BC] overflow-hidden">
          {/* Pane 1: Yesterday / Today / Tomorrow Reminders */}
          <div className="overflow-y-auto p-4 sm:p-5 space-y-4 custom-scrollbar">
            {items.length === 0 ? (
              <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center gap-2.5 px-4">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div className="text-[14.5px] font-extrabold text-[#2B2118]">
                  تمت مراجعة جميع التذكيرات
                </div>
                <p className="text-[12px] text-[#7D6852] max-w-[260px] leading-relaxed">
                  لا توجد مناسبات معلّقة لأمس أو اليوم أو غداً. يمكنك تصفح الأيام القادمة من التقويم المصغّر.
                </p>
              </div>
            ) : (
              orderedBuckets.map((bucket) => {
                const group = grouped[bucket];
                if (group.length === 0) return null;
                const meta = BUCKET_META[bucket];
                const sampleIso = group[0].occurrenceIso;
                const isSelectedBucket = selectedIso === sampleIso;

                return (
                  <section key={bucket} className="space-y-2">
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <button
                        type="button"
                        onClick={() => selectDay(sampleIso, true)}
                        className="inline-flex items-center gap-2 cursor-pointer group"
                        title="عرض هذا اليوم في التقويم المصغّر"
                      >
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-extrabold transition-colors ${meta.chipCls} ${
                            isSelectedBucket ? 'ring-1 ring-[#8A4A1F]/35' : ''
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${meta.dotCls}`} />
                          <span>{meta.label}</span>
                        </span>
                        <span className="text-[11px] text-[#8A755E] group-hover:text-[#524234] transition-colors">
                          {formatHumanGregorianDate(sampleIso, numeralStyle)}
                        </span>
                      </button>
                      <span className="text-[10.5px] text-[#9A856D]">
                        {formatHumanHijriDate(
                          gregorianToHijri(sampleIso, hijriOffsetDays),
                          numeralStyle
                        )}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {group.map((item) => {
                        const ev = item.event;
                        const cat = catMap.get(ev.categoryId);
                        const colorStyle = MISC_COLOR_STYLES[ev.color] || MISC_COLOR_STYLES.amber;

                        return (
                          <div
                            key={item.key}
                            data-testid={`reminder-item-${ev.id}`}
                            className={`rounded-xl border border-[#DFD2BC] border-r-[3.5px] ${colorStyle.borderLeft} bg-[#FFFEFA] hover:bg-[#FCF8EE] transition-colors p-3.5 flex items-start justify-between gap-3 shadow-[0_1px_2px_rgba(68,46,24,0.04)]`}
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[14px] leading-none">
                                  {cat?.emoji || '📌'}
                                </span>
                                <span className="text-[14px] font-extrabold text-[#2B2118] leading-snug">
                                  {ev.title}
                                </span>
                                {ev.time && (
                                  <span
                                    dir="ltr"
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#F4E9D2] border border-[#E2CCA2] text-[#6F3E13] font-mono text-[10px] font-bold"
                                  >
                                    <Clock className="w-2.5 h-2.5" />
                                    {ev.time}
                                  </span>
                                )}
                              </div>
                              {ev.note && (
                                <p className="text-[11.5px] leading-relaxed text-[#625240] whitespace-pre-line">
                                  {ev.note}
                                </p>
                              )}
                            </div>

                            <button
                              type="button"
                              data-testid={`reminder-ack-${ev.id}`}
                              onClick={() => onAcknowledge(item.key)}
                              title="إيقاف هذا التذكير نهائياً"
                              className="shrink-0 h-8 px-3 rounded-lg bg-[#8A4A1F] hover:bg-[#723B16] text-[#FFFBF4] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>شكراً</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })
            )}
          </div>

          {/* Pane 2: Interactive Mini Calendar + Future Days Preview */}
          <aside className="bg-[#F5EEE0]/80 p-4 flex flex-col gap-3 overflow-y-auto custom-scrollbar">
            {/* Mini Month Controls */}
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[13.5px] font-extrabold text-[#2B2118] leading-tight truncate">
                  {GREGORIAN_MONTH_NAMES_AR[calMonth - 1]}{' '}
                  {formatCalendarDigits(calYear, numeralStyle)}
                </div>
                <div className="text-[10.5px] text-[#836F58] truncate">{hijriMonthSpan}</div>
              </div>

              <div dir="ltr" className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  title="الشهر السابق"
                  className="h-7 w-7 rounded-lg bg-[#FFFDF8] hover:bg-[#EDE2CE] border border-[#DACBB1] text-[#4E3D2D] inline-flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={jumpToday}
                  title="العودة لليوم"
                  className="h-7 px-2 rounded-lg bg-[#FFFDF8] hover:bg-[#EDE2CE] border border-[#DACBB1] text-[#6F3E13] text-[10.5px] font-bold cursor-pointer transition-colors"
                >
                  اليوم
                </button>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  title="الشهر التالي"
                  className="h-7 w-7 rounded-lg bg-[#FFFDF8] hover:bg-[#EDE2CE] border border-[#DACBB1] text-[#4E3D2D] inline-flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Weekday Row & Days Grid (LTR English organization) */}
            <div dir="ltr" className="rounded-xl border border-[#DFD2BC] bg-[#FFFEFA] p-2">
              <div className="grid grid-cols-7 gap-0.5 mb-1">
                {weekdayHeaders.map((wd) => (
                  <div
                    key={wd}
                    className="text-center text-[9.5px] font-bold text-[#958068] py-0.5 truncate"
                  >
                    {(WEEKDAY_NAMES_AR[wd] || '').replace(/^ال/, '').slice(0, 3)}
                  </div>
                ))}
              </div>

              {/* Days Grid */}
              <div className="grid grid-cols-7 gap-0.5">
                {monthCells.map((cell) => {
                  const hits = cellEventsMap.get(cell.iso) || [];
                  const isSelected = cell.iso === selectedIso;
                  const isWindowDay =
                    cell.iso === yesterdayIso ||
                    cell.iso === todayIso ||
                    cell.iso === tomorrowIso;
                  const dotColors = hits
                    .slice(0, 3)
                    .map((ev) => (MISC_COLOR_STYLES[ev.color] || MISC_COLOR_STYLES.amber).dot);

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      data-testid={`mini-cal-day-${cell.iso}`}
                      onClick={() => selectDay(cell.iso, cell.isCurrentMonth)}
                      className={`relative h-9 rounded-lg flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#8A4A1F] text-[#FFFBF4] shadow-2xs'
                          : cell.isToday
                            ? 'bg-amber-100/90 text-amber-950 ring-1 ring-amber-400/90 hover:bg-amber-200/80'
                            : cell.isCurrentMonth
                              ? isWindowDay
                                ? 'bg-[#F5ECDA]/75 text-[#3B2E22] hover:bg-[#ECE0C6]'
                                : 'text-[#3B2E22] hover:bg-[#F3EBD9]'
                              : 'text-[#B5A590] hover:bg-[#F3EBD9]/60'
                      }`}
                    >
                      <span className="leading-none">
                        {formatCalendarDigits(cell.gregDay, numeralStyle)}
                      </span>
                      <span className="flex items-center gap-[2px] h-[5px]">
                        {dotColors.map((dotCls, idx) => (
                          <span
                            key={idx}
                            className={`w-[4px] h-[4px] rounded-full ${
                              isSelected ? 'bg-[#FFE7BF]' : dotCls
                            }`}
                          />
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selected Day Events Preview */}
            <div className="rounded-xl border border-[#DFD2BC] bg-[#FFFEFA] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 border-b border-[#EFE6D6] pb-1.5">
                <div className="min-w-0">
                  <div className="text-[12px] font-extrabold text-[#2B2118] truncate">
                    {formatHumanGregorianDate(selectedIso, numeralStyle)}
                  </div>
                  <div className="text-[10px] text-[#836F58] truncate">
                    {formatHumanHijriDate(selectedHijri, numeralStyle)}
                  </div>
                </div>
                <span className="shrink-0 px-2 py-0.5 rounded-full bg-[#F4ECE0] border border-[#E2D4BC] text-[10px] font-bold text-[#6F3E13]">
                  {getRelativeDayLabel(selectedDiff, numeralStyle)}
                </span>
              </div>

              {selectedDayEvents.length === 0 ? (
                <p className="text-[11px] text-[#9A8872] text-center py-2">
                  لا توجد مناسبات في هذا اليوم
                </p>
              ) : (
                <div className="space-y-1.5 max-h-[120px] overflow-y-auto custom-scrollbar">
                  {selectedDayEvents.map((ev) => {
                    const cat = catMap.get(ev.categoryId);
                    const colorStyle = MISC_COLOR_STYLES[ev.color] || MISC_COLOR_STYLES.amber;
                    const key = makeReminderOccurrenceKey(ev.id, selectedIso);
                    const isAck = ackSet.has(key);
                    return (
                      <div
                        key={ev.id}
                        className={`rounded-lg border border-[#E6DAC5] border-r-[3px] ${colorStyle.borderLeft} bg-[#FCF9F2] px-2.5 py-1.5 flex items-center justify-between gap-2`}
                      >
                        <div className="min-w-0 flex items-center gap-1.5">
                          <span className="text-xs leading-none">{cat?.emoji || '📌'}</span>
                          <span
                            className={`text-[11.5px] font-bold truncate ${
                              ev.isDone ? 'line-through text-[#9A8872]' : 'text-[#2B2118]'
                            }`}
                          >
                            {ev.title}
                          </span>
                        </div>
                        {ev.isDone ? (
                          <span className="text-[9.5px] font-bold text-emerald-700 shrink-0">
                            منجز
                          </span>
                        ) : isAck ? (
                          <span className="text-[9.5px] font-bold text-[#8A755E] shrink-0">
                            تمت
                          </span>
                        ) : ev.time ? (
                          <span dir="ltr" className="font-mono text-[9.5px] text-[#6F3E13] shrink-0">
                            {ev.time}
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Upcoming Ahead Peek (after tomorrow) */}
            {upcomingAhead.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-extrabold text-[#7A6550] px-0.5">
                  قادم بعد ذلك
                </div>
                <div className="space-y-1">
                  {upcomingAhead.map(({ ev, iso, diff }) => {
                    const cat = catMap.get(ev.categoryId);
                    return (
                      <button
                        key={`${ev.id}_${iso}`}
                        type="button"
                        onClick={() => selectDay(iso, false)}
                        className="w-full rounded-lg border border-[#E5D9C4] bg-[#FFFEFA] hover:bg-[#F3EBD9] px-2.5 py-1.5 flex items-center justify-between gap-2 text-right cursor-pointer transition-colors"
                      >
                        <span className="min-w-0 flex items-center gap-1.5">
                          <span className="text-xs leading-none">{cat?.emoji || '📌'}</span>
                          <span className="text-[11px] font-bold text-[#3B2E22] truncate">
                            {ev.title}
                          </span>
                        </span>
                        <span className="text-[10px] font-bold text-[#8A4A1F] shrink-0 whitespace-nowrap">
                          {getRelativeDayLabel(diff, numeralStyle)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>
        </div>

        {/* Clean Single-Row Footer */}
        <div className="px-5 py-2.5 bg-[#F4ECDD] border-t border-[#E0D2BA] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={onOpenCalendar}
              className="h-8 px-3 rounded-lg bg-[#FFFEFA] hover:bg-[#ECE1CC] border border-[#D4C4A8] text-[#4E3D2D] text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <CalendarDays className="w-3.5 h-3.5 text-[#8A4A1F]" />
              <span>فتح التقويم</span>
            </button>
            <span className="text-[10.5px] text-[#8A755E] hidden sm:inline">
              (×) يعود عند إعادة الفتح · «شكراً» يُسكته نهائياً
            </span>
          </div>

          <div className="flex items-center gap-2">
            {items.length > 1 && (
              <button
                type="button"
                data-testid="calendar-reminder-ack-all"
                onClick={() => onAcknowledgeAll(items.map((i) => i.key))}
                className="h-8 px-3 rounded-lg bg-[#2E6247] hover:bg-[#244E38] text-[#FFFBF4] text-[11.5px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>شكراً للكل ({formatCalendarDigits(items.length, numeralStyle)})</span>
              </button>
            )}
            <button
              type="button"
              onClick={onDismissSession}
              className="h-8 px-3.5 rounded-lg bg-[#E9DEC9] hover:bg-[#DFD0B5] text-[#3B2E22] text-[11.5px] font-bold cursor-pointer transition-colors"
            >
              {items.length === 0 ? 'إغلاق' : 'لاحقاً'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
