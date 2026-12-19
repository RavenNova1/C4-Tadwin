import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar as CalendarIcon,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns,
  Grid3X3,
  List,
  Moon,
  Pencil,
  Pin,
  Plus,
  Search,
  Sparkles,
  Star,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import {
  addDaysIso,
  buildCalendarMonthGrid,
  buildCalendarWeekGrid,
  diffDaysIso,
  doesEventOccurOnDate,
  findNextHijriTargetDate,
  formatCalendarDigits,
  formatHumanGregorianDate,
  formatHumanHijriDate,
  formatIsoDateParts,
  getBuiltinIslamicMarkers,
  getNextOccurrenceIso,
  getRelativeDayLabel,
  getWeekdayIso,
  GREGORIAN_MONTH_NAMES_AR,
  gregorianToHijri,
  MISC_COLOR_STYLES,
  MiscCalendarEvent,
  MiscCategoryDef,
  MiscEventColor,
  MiscEventRecurrence,
  MiscSettings,
  RECURRENCE_LABELS,
  WEEKDAY_NAMES_AR,
} from '../../utils/miscHelpers';

interface MiscCalendarViewProps {
  events: MiscCalendarEvent[];
  categories: MiscCategoryDef[];
  settings: MiscSettings;
  todayIso: string;
  onChangeEvents: (next: MiscCalendarEvent[], toast?: string) => void;
  onUpdateSettings: (patch: Partial<MiscSettings>) => void;
}

type CalendarViewMode = 'month' | 'week' | 'year' | 'agenda';

interface EventFormState {
  editingId: string | null;
  date: string;
  title: string;
  note: string;
  time: string;
  categoryId: string;
  color: MiscEventColor;
  recurrence: MiscEventRecurrence;
  pinCountdown: boolean;
  highlightCell: boolean;
  isStarred: boolean;
}

export const MiscCalendarView: React.FC<MiscCalendarViewProps> = ({
  events,
  categories,
  settings,
  todayIso,
  onChangeEvents,
  onUpdateSettings,
}) => {
  const initialParts = useMemo(() => {
    const [y, m] = todayIso.split('-').map(Number);
    return { year: y || 2026, month: m || 12 };
  }, [todayIso]);

  const [viewYear, setViewYear] = useState(initialParts.year);
  const [viewMonth, setViewMonth] = useState(initialParts.month);
  const [selectedIso, setSelectedIso] = useState(todayIso);
  const [viewMode, setViewMode] = useState<CalendarViewMode>(settings.defaultCalendarView);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [monthPickerOpen, setMonthPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(initialParts.year);
  const [countdownsCollapsed, setCountdownsCollapsed] = useState(false);
  const [pastAgendaOpen, setPastAgendaOpen] = useState(false);
  const [draggedEventId, setDraggedEventId] = useState<string | null>(null);
  const [dragOverIso, setDragOverIso] = useState<string | null>(null);

  // Quick-add inline form inside Day Inspector
  const [quickTitle, setQuickTitle] = useState('');
  const [quickCatId, setQuickCatId] = useState(settings.defaultEventCategory || 'games');

  // Full detail modal
  const [modalOpen, setModalOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [form, setForm] = useState<EventFormState>({
    editingId: null,
    date: todayIso,
    title: '',
    note: '',
    time: '',
    categoryId: settings.defaultEventCategory || 'games',
    color: 'indigo',
    recurrence: 'once',
    pinCountdown: true,
    highlightCell: settings.defaultEventHighlightCell,
    isStarred: false,
  });

  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!monthPickerOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setMonthPickerOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [monthPickerOpen]);

  const catMap = useMemo(() => {
    const map = new Map<string, MiscCategoryDef>();
    for (const c of categories) map.set(c.id, c);
    return map;
  }, [categories]);

  const weekdayHeaders = useMemo(() => {
    const order =
      settings.weekStartsOn === 'saturday'
        ? [6, 0, 1, 2, 3, 4, 5]
        : settings.weekStartsOn === 'monday'
          ? [1, 2, 3, 4, 5, 6, 0]
          : [0, 1, 2, 3, 4, 5, 6];
    return order.map((dow) => ({
      dow,
      label: WEEKDAY_NAMES_AR[dow],
      isWeekend: dow === 5 || dow === 6,
    }));
  }, [settings.weekStartsOn]);

  const monthCells = useMemo(
    () =>
      buildCalendarMonthGrid(viewYear, viewMonth, todayIso, {
        weekStartsOn: settings.weekStartsOn,
        hijriOffsetDays: settings.hijriOffsetDays,
      }),
    [viewYear, viewMonth, todayIso, settings.weekStartsOn, settings.hijriOffsetDays]
  );

  const weekCells = useMemo(
    () =>
      buildCalendarWeekGrid(selectedIso, todayIso, {
        weekStartsOn: settings.weekStartsOn,
        hijriOffsetDays: settings.hijriOffsetDays,
      }),
    [selectedIso, todayIso, settings.weekStartsOn, settings.hijriOffsetDays]
  );

  // Header period title & Hijri span
  const periodSummary = useMemo(() => {
    const numStyle = settings.calendarNumeralStyle;
    if (viewMode === 'year') {
      const startH = gregorianToHijri(formatIsoDateParts(viewYear, 1, 1), settings.hijriOffsetDays);
      const endH = gregorianToHijri(formatIsoDateParts(viewYear, 12, 31), settings.hijriOffsetDays);
      return {
        primary: `عام ${formatCalendarDigits(viewYear, numStyle)} م`,
        hijri:
          startH.year === endH.year
            ? `${formatCalendarDigits(startH.year, numStyle)} هـ`
            : `${formatCalendarDigits(startH.year, numStyle)} – ${formatCalendarDigits(endH.year, numStyle)} هـ`,
      };
    }

    if (viewMode === 'week' && weekCells.length === 7) {
      const first = weekCells[0];
      const last = weekCells[6];
      const gSpan =
        first.gregMonth === last.gregMonth
          ? `${formatCalendarDigits(first.gregDay, numStyle)} – ${formatCalendarDigits(last.gregDay, numStyle)} ${GREGORIAN_MONTH_NAMES_AR[last.gregMonth - 1]} ${formatCalendarDigits(last.gregYear, numStyle)}`
          : `${formatCalendarDigits(first.gregDay, numStyle)} ${GREGORIAN_MONTH_NAMES_AR[first.gregMonth - 1]} – ${formatCalendarDigits(last.gregDay, numStyle)} ${GREGORIAN_MONTH_NAMES_AR[last.gregMonth - 1]} ${formatCalendarDigits(last.gregYear, numStyle)}`;
      const hSpan =
        first.hijri.month === last.hijri.month
          ? `${first.hijri.monthNameAr} ${formatCalendarDigits(first.hijri.year, numStyle)} هـ`
          : `${first.hijri.monthNameAr} – ${last.hijri.monthNameAr} ${formatCalendarDigits(last.hijri.year, numStyle)} هـ`;
      return { primary: gSpan, hijri: hSpan };
    }

    const first = gregorianToHijri(formatIsoDateParts(viewYear, viewMonth, 1), settings.hijriOffsetDays);
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
    const last = gregorianToHijri(formatIsoDateParts(viewYear, viewMonth, daysInMonth), settings.hijriOffsetDays);
    const hijri =
      first.month === last.month && first.year === last.year
        ? `${first.monthNameAr} ${formatCalendarDigits(first.year, numStyle)} هـ`
        : first.year === last.year
          ? `${first.monthNameAr} – ${last.monthNameAr} ${formatCalendarDigits(last.year, numStyle)} هـ`
          : `${first.monthNameAr} ${formatCalendarDigits(first.year, numStyle)} – ${last.monthNameAr} ${formatCalendarDigits(last.year, numStyle)} هـ`;

    return {
      primary: `${GREGORIAN_MONTH_NAMES_AR[viewMonth - 1]} ${formatCalendarDigits(viewYear, numStyle)}`,
      hijri,
    };
  }, [viewMode, viewYear, viewMonth, weekCells, settings.hijriOffsetDays, settings.calendarNumeralStyle]);

  const isViewingTodayPeriod = useMemo(() => {
    const [ty, tm] = todayIso.split('-').map(Number);
    if (viewMode === 'year') return viewYear === ty;
    if (viewMode === 'week') return weekCells.some((c) => c.isToday);
    return viewYear === ty && viewMonth === tm;
  }, [viewMode, viewYear, viewMonth, todayIso, weekCells]);

  // Filtered user events
  const visibleEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (categoryFilter !== 'all' && ev.categoryId !== categoryFilter) return false;
      if (!q) return true;
      return (
        ev.title.toLowerCase().includes(q) ||
        (ev.note || '').toLowerCase().includes(q)
      );
    });
  }, [events, searchQuery, categoryFilter]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of events) {
      map.set(ev.categoryId, (map.get(ev.categoryId) || 0) + 1);
    }
    return map;
  }, [events]);

  // Live Countdowns Strip
  const countdownItems = useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      emoji: string;
      targetIso: string;
      daysLeft: number;
      color: MiscEventColor;
      isPinned: boolean;
      isAutoRamadan?: boolean;
    }> = [];

    if (settings.autoCountdownRamadan) {
      const ram = findNextHijriTargetDate(9, 1, todayIso, settings.hijriOffsetDays);
      if (ram) {
        list.push({
          id: '__auto_ramadan',
          title: `رمضان ${formatCalendarDigits(ram.hijriYear, settings.calendarNumeralStyle)} هـ`,
          emoji: '🌙',
          targetIso: ram.iso,
          daysLeft: ram.daysUntil,
          color: 'emerald',
          isPinned: true,
          isAutoRamadan: true,
        });
      }
    }

    for (const ev of events) {
      if (!ev.pinCountdown || ev.isDone) continue;
      const nextIso = getNextOccurrenceIso(ev, todayIso, settings.hijriOffsetDays) || ev.date;
      const daysLeft = diffDaysIso(todayIso, nextIso);
      const cat = catMap.get(ev.categoryId);
      list.push({
        id: ev.id,
        title: ev.title,
        emoji: cat?.emoji || '📌',
        targetIso: nextIso,
        daysLeft,
        color: ev.color,
        isPinned: ev.isStarred,
      });
    }

    list.sort((a, b) => {
      if (settings.countdownSortBy === 'pinned_first' && a.isPinned !== b.isPinned) {
        return a.isPinned ? -1 : 1;
      }
      if (a.daysLeft >= 0 && b.daysLeft < 0) return -1;
      if (a.daysLeft < 0 && b.daysLeft >= 0) return 1;
      if (a.daysLeft >= 0) return a.daysLeft - b.daysLeft;
      return b.daysLeft - a.daysLeft;
    });

    return list;
  }, [
    events,
    todayIso,
    settings.autoCountdownRamadan,
    settings.hijriOffsetDays,
    settings.calendarNumeralStyle,
    settings.countdownSortBy,
    catMap,
  ]);

  const jumpToDate = (iso: string) => {
    const [y, m] = iso.split('-').map(Number);
    if (y && m) {
      setViewYear(y);
      setViewMonth(m);
    }
    setSelectedIso(iso);
  };

  const stepMonth = (delta: number) => {
    let nextM = viewMonth + delta;
    let nextY = viewYear;
    while (nextM > 12) {
      nextM -= 12;
      nextY += 1;
    }
    while (nextM < 1) {
      nextM += 12;
      nextY -= 1;
    }
    setViewYear(nextY);
    setViewMonth(nextM);
  };

  const stepPeriod = (delta: number) => {
    if (viewMode === 'year') {
      setViewYear((y) => y + delta);
      return;
    }
    if (viewMode === 'week') {
      const nextIso = addDaysIso(selectedIso, delta * 7);
      jumpToDate(nextIso);
      return;
    }
    stepMonth(delta);
  };

  const navLabels = useMemo(() => {
    const numStyle = settings.calendarNumeralStyle;
    const labelFor = (delta: number) => {
      if (viewMode === 'year') {
        return `${formatCalendarDigits(viewYear + delta, numStyle)}`;
      }
      if (viewMode === 'week') {
        return delta > 0 ? 'الأسبوع التالي' : 'الأسبوع السابق';
      }
      let m = viewMonth + delta;
      while (m > 12) m -= 12;
      while (m < 1) m += 12;
      return GREGORIAN_MONTH_NAMES_AR[m - 1] || (delta > 0 ? 'التالي' : 'السابق');
    };
    return {
      forward: labelFor(1),
      backward: labelFor(-1),
    };
  }, [viewMode, viewYear, viewMonth, settings.calendarNumeralStyle]);

  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (modalOpen) {
      if (e.key === 'Escape') setModalOpen(false);
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepPeriod(settings.calendarNavDirection === 'left_forward' ? 1 : -1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepPeriod(settings.calendarNavDirection === 'left_forward' ? -1 : 1);
    } else if (e.key === 'Home' || e.key.toLowerCase() === 't') {
      e.preventDefault();
      jumpToDate(todayIso);
    }
  };

  // Keyboard shortcuts: Left = Forward (by default), Right = Backward, T/Home = Today
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const openAddModal = (dateIso: string = selectedIso, prefillTitle: string = '') => {
    const defCat = catMap.get(settings.defaultEventCategory) || categories[0];
    setFormError(null);
    setForm({
      editingId: null,
      date: dateIso,
      title: prefillTitle,
      note: '',
      time: '',
      categoryId: defCat?.id || 'personal',
      color: defCat?.color || 'indigo',
      recurrence: 'once',
      pinCountdown: true,
      highlightCell: settings.defaultEventHighlightCell,
      isStarred: false,
    });
    setModalOpen(true);
  };

  const openEditModal = (ev: MiscCalendarEvent) => {
    setFormError(null);
    setForm({
      editingId: ev.id,
      date: ev.date,
      title: ev.title,
      note: ev.note || '',
      time: ev.time || '',
      categoryId: ev.categoryId,
      color: ev.color,
      recurrence: ev.recurrence,
      pinCountdown: ev.pinCountdown,
      highlightCell: ev.highlightCell,
      isStarred: ev.isStarred,
    });
    setModalOpen(true);
  };

  const handleQuickAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    const cat = catMap.get(quickCatId) || categories[0];
    const now = new Date().toISOString();
    const created: MiscCalendarEvent = {
      id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      date: selectedIso,
      title,
      categoryId: cat?.id || 'personal',
      color: cat?.color || 'indigo',
      recurrence: 'once',
      pinCountdown: true,
      highlightCell: settings.defaultEventHighlightCell,
      isStarred: false,
      isDone: false,
      createdAt: now,
      updatedAt: now,
    };
    onChangeEvents([created, ...events], `تمت إضافة «${title}»`);
    setQuickTitle('');
  };

  const handleSaveEvent = (e: React.FormEvent) => {
    e.preventDefault();
    const title = form.title.trim();
    if (!title) {
      setFormError('يرجى كتابة عنوان العلامة أو الموعد.');
      return;
    }
    if (!form.date) {
      setFormError('يرجى تحديد التاريخ.');
      return;
    }
    const now = new Date().toISOString();
    if (form.editingId) {
      const next = events.map((ev) =>
        ev.id === form.editingId
          ? {
              ...ev,
              date: form.date,
              title,
              note: form.note.trim() || undefined,
              time: form.time.trim() || undefined,
              categoryId: form.categoryId,
              color: form.color,
              recurrence: form.recurrence,
              pinCountdown: form.pinCountdown,
              highlightCell: form.highlightCell,
              isStarred: form.isStarred,
              updatedAt: now,
            }
          : ev
      );
      onChangeEvents(next, 'تم تحديث العلامة');
    } else {
      const created: MiscCalendarEvent = {
        id: `ev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        date: form.date,
        title,
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
        ...(form.time.trim() ? { time: form.time.trim() } : {}),
        categoryId: form.categoryId,
        color: form.color,
        recurrence: form.recurrence,
        pinCountdown: form.pinCountdown,
        highlightCell: form.highlightCell,
        isStarred: form.isStarred,
        isDone: false,
        createdAt: now,
        updatedAt: now,
      };
      onChangeEvents([created, ...events], `تمت إضافة «${title}»`);
    }
    jumpToDate(form.date);
    setModalOpen(false);
  };

  const handleMoveEventToDate = (eventId: string, targetIso: string) => {
    const existing = events.find((e) => e.id === eventId);
    if (!existing || existing.date === targetIso) return;
    const next = events.map((ev) =>
      ev.id === eventId
        ? { ...ev, date: targetIso, updatedAt: new Date().toISOString() }
        : ev
    );
    onChangeEvents(
      next,
      `تم نقل «${existing.title}» إلى ${formatHumanGregorianDate(targetIso, settings.calendarNumeralStyle)}`
    );
    setSelectedIso(targetIso);
  };

  const handleDeleteEvent = (id: string) => {
    if (settings.confirmBeforeDeleteEvent && pendingDeleteId !== id) {
      setPendingDeleteId(id);
      return;
    }
    setPendingDeleteId(null);
    onChangeEvents(
      events.filter((ev) => ev.id !== id),
      'تم حذف العلامة'
    );
  };

  // Selected Day Info & Occurring Events
  const selectedHijri = useMemo(
    () => gregorianToHijri(selectedIso, settings.hijriOffsetDays),
    [selectedIso, settings.hijriOffsetDays]
  );
  const selectedIslamicMarkers = useMemo(
    () => getBuiltinIslamicMarkers(selectedIso, selectedHijri, settings),
    [selectedIso, selectedHijri, settings]
  );
  const selectedDayEvents = useMemo(
    () => events.filter((ev) => doesEventOccurOnDate(ev, selectedIso, settings.hijriOffsetDays)),
    [events, selectedIso, settings.hijriOffsetDays]
  );
  const selectedDiffDays = diffDaysIso(todayIso, selectedIso);

  // Agenda Split (Upcoming grouped by month vs Past)
  const agendaGroups = useMemo(() => {
    const mapped = visibleEvents
      .map((ev) => {
        const nextIso = getNextOccurrenceIso(ev, todayIso, settings.hijriOffsetDays) || ev.date;
        return {
          ev,
          nextIso,
          hijri: gregorianToHijri(nextIso, settings.hijriOffsetDays),
          diff: diffDaysIso(todayIso, nextIso),
        };
      })
      .sort((a, b) => a.nextIso.localeCompare(b.nextIso));

    const upcoming = mapped.filter((x) => x.diff >= 0);
    const past = mapped.filter((x) => x.diff < 0).reverse();

    const groups: Array<{ monthKey: string; label: string; items: typeof upcoming }> = [];
    for (const item of upcoming) {
      const [y, m] = item.nextIso.split('-').map(Number);
      const monthKey = `${y}-${String(m).padStart(2, '0')}`;
      const label = `${GREGORIAN_MONTH_NAMES_AR[(m || 1) - 1]} ${formatCalendarDigits(y, settings.calendarNumeralStyle)}`;
      const last = groups[groups.length - 1];
      if (last && last.monthKey === monthKey) {
        last.items.push(item);
      } else {
        groups.push({ monthKey, label, items: [item] });
      }
    }

    return { upcomingGroups: groups, past, total: mapped.length };
  }, [visibleEvents, todayIso, settings.hijriOffsetDays, settings.calendarNumeralStyle]);

  // Year Overview months data
  const yearMiniMonths = useMemo(() => {
    if (viewMode !== 'year') return [];
    return Array.from({ length: 12 }, (_, idx) => {
      const month = idx + 1;
      const grid = buildCalendarMonthGrid(viewYear, month, todayIso, {
        weekStartsOn: settings.weekStartsOn,
        hijriOffsetDays: settings.hijriOffsetDays,
      });
      return { month, name: GREGORIAN_MONTH_NAMES_AR[idx], grid };
    });
  }, [viewMode, viewYear, todayIso, settings.weekStartsOn, settings.hijriOffsetDays]);

  const cellHeightClass =
    settings.calendarDensity === 'compact'
      ? 'min-h-[82px]'
      : settings.calendarDensity === 'spacious'
        ? 'min-h-[124px]'
        : 'min-h-[104px]';

  const modalHijriPreview = useMemo(
    () => (form.date ? gregorianToHijri(form.date, settings.hijriOffsetDays) : null),
    [form.date, settings.hijriOffsetDays]
  );

  // Explicit Left / Right buttons anchored physically via dir="ltr"
  const isLeftForward = settings.calendarNavDirection === 'left_forward';
  const leftDelta = isLeftForward ? 1 : -1;
  const rightDelta = isLeftForward ? -1 : 1;
  const leftLabel = isLeftForward ? navLabels.forward : navLabels.backward;
  const rightLabel = isLeftForward ? navLabels.backward : navLabels.forward;

  return (
    <div
      className="misc-light-surface flex-1 h-full flex overflow-hidden bg-[#EAE3D5] text-stone-900"
      dir="rtl"
      style={{ colorScheme: 'light' }}
    >
      {/* MAIN WORKSPACE */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        {/* Top Real-Calendar Control Header */}
        <div className="px-4 py-2.5 bg-[#FCFBF8] border-b border-[#DDD3C0] shadow-[0_1px_3px_rgba(28,25,23,0.04)] flex flex-wrap items-center justify-between gap-2.5 shrink-0 z-20">
          {/* Navigation + Clickable Month/Year Title */}
          <div className="flex flex-wrap items-center gap-3 relative" ref={pickerRef}>
            {/* Physical Left/Right Navigation Group: dir="ltr" locks Left=Left side, Right=Right side */}
            <div
              dir="ltr"
              className="inline-flex items-center rounded-xl bg-[#F4EFE6] border border-[#DFD7C8] p-0.5 shadow-2xs"
            >
              <button
                type="button"
                onClick={() => stepPeriod(leftDelta)}
                title={`${isLeftForward ? 'الأمام' : 'الخلف'}: ${leftLabel} (سهم يسار)`}
                className="h-7 px-2 rounded-lg hover:bg-white text-stone-800 inline-flex items-center gap-1 text-[11px] font-bold transition cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{leftLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => jumpToDate(todayIso)}
                title="الانتقال إلى اليوم (T)"
                className={`h-7 px-2.5 mx-0.5 rounded-lg text-[11px] font-extrabold transition cursor-pointer ${
                  isViewingTodayPeriod
                    ? 'bg-white/70 text-stone-600 hover:bg-white'
                    : 'bg-amber-600 text-white shadow-xs hover:bg-amber-700'
                }`}
              >
                اليوم
              </button>

              <button
                type="button"
                onClick={() => stepPeriod(rightDelta)}
                title={`${isLeftForward ? 'الخلف' : 'الأمام'}: ${rightLabel} (سهم يمين)`}
                className="h-7 px-2 rounded-lg hover:bg-white text-stone-800 inline-flex items-center gap-1 text-[11px] font-bold transition cursor-pointer"
              >
                <span className="hidden sm:inline">{rightLabel}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Interactive Month / Year Picker Trigger */}
            <button
              type="button"
              onClick={() => {
                setPickerYear(viewYear);
                setMonthPickerOpen((v) => !v);
              }}
              className="group text-right px-2.5 py-1 rounded-xl hover:bg-[#F5F0E6] transition cursor-pointer flex items-center gap-2"
              title="اضغط لاختيار أي شهر وسنة بسرعة"
            >
              <div>
                <div className="text-base sm:text-lg font-extrabold text-stone-900 leading-tight flex items-center gap-1.5">
                  <span>{periodSummary.primary}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-stone-400 group-hover:text-stone-700 transition-transform ${
                      monthPickerOpen ? 'rotate-180' : ''
                    }`}
                  />
                </div>
                <div className="text-[11px] font-bold text-emerald-800/90 leading-tight mt-0.5">
                  {periodSummary.hijri}
                </div>
              </div>
            </button>

            {/* Quick Month & Year Jump Popover */}
            {monthPickerOpen && (
              <div className="absolute top-full right-0 mt-1.5 z-40 w-72 rounded-2xl bg-white border border-[#DDD4C4] shadow-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between bg-[#F6F2E9] rounded-xl px-2 py-1" dir="ltr">
                  <button
                    type="button"
                    onClick={() => setPickerYear((y) => y + (isLeftForward ? 1 : -1))}
                    className="w-7 h-7 rounded-lg hover:bg-white text-stone-700 inline-flex items-center justify-center cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-sm font-extrabold text-stone-900">
                    {formatCalendarDigits(pickerYear, settings.calendarNumeralStyle)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPickerYear((y) => y + (isLeftForward ? -1 : 1))}
                    className="w-7 h-7 rounded-lg hover:bg-white text-stone-700 inline-flex items-center justify-center cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {GREGORIAN_MONTH_NAMES_AR.map((mName, idx) => {
                    const mNum = idx + 1;
                    const isActive = viewYear === pickerYear && viewMonth === mNum;
                    const [ty, tm] = todayIso.split('-').map(Number);
                    const isThisMonth = pickerYear === ty && mNum === tm;
                    return (
                      <button
                        key={mName}
                        type="button"
                        onClick={() => {
                          setViewYear(pickerYear);
                          setViewMonth(mNum);
                          if (viewMode === 'year') setViewMode('month');
                          setMonthPickerOpen(false);
                        }}
                        className={`py-2 px-1.5 rounded-xl text-xs font-bold transition cursor-pointer relative ${
                          isActive
                            ? 'bg-stone-900 text-white'
                            : isThisMonth
                              ? 'bg-amber-50 text-amber-900 border border-amber-300'
                              : 'hover:bg-[#F5F0E6] text-stone-800'
                        }`}
                      >
                        {mName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Quick Hijri Calibration Pill */}
            <div
              className="hidden xl:inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#F4EFE6] border border-[#E2DACB] text-[11px]"
              title="معايرة رؤية الهلال للتاريخ الهجري"
            >
              <Moon className="w-3 h-3 text-emerald-700" />
              <span className="text-stone-600 font-semibold">الهجري:</span>
              <select
                value={settings.hijriOffsetDays}
                onChange={(e) =>
                  onUpdateSettings({
                    hijriOffsetDays: Number(e.target.value) as -2 | -1 | 0 | 1 | 2,
                  })
                }
                className="bg-transparent text-stone-900 font-extrabold cursor-pointer focus:outline-none"
              >
                <option value={-2}>-٢ يوم</option>
                <option value={-1}>-١ يوم</option>
                <option value={0}>قياسي</option>
                <option value={1}>+١ يوم</option>
                <option value={2}>+٢ يوم</option>
              </select>
            </div>
          </div>

          {/* View Switcher + Add Event */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-0.5 rounded-xl bg-[#EFE9DC] border border-[#DED5C5]">
              {(
                [
                  { id: 'month', label: 'شهر', Icon: CalendarDays },
                  { id: 'week', label: 'أسبوع', Icon: Columns },
                  { id: 'year', label: 'سنة', Icon: Grid3X3 },
                  { id: 'agenda', label: 'أجندة', Icon: List },
                ] as const
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setViewMode(id)}
                  className={`h-7 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer ${
                    viewMode === id
                      ? 'bg-white text-stone-900 shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => openAddModal(selectedIso)}
              className="h-8 px-3.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>إضافة علامة</span>
            </button>
          </div>
        </div>

        {/* Category Filter Pills + Quick Search Subbar */}
        <div className="px-4 py-1.5 bg-[#F6F2EA] border-b border-[#DFD5C3] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1 overflow-x-auto py-0.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 transition cursor-pointer ${
                categoryFilter === 'all'
                  ? 'bg-stone-900 text-white'
                  : 'bg-white border border-[#E2DACB] text-stone-700 hover:bg-[#F3EFE6]'
              }`}
            >
              الكل ({formatCalendarDigits(events.length, settings.calendarNumeralStyle)})
            </button>
            {categories.map((cat) => {
              const cnt = categoryCounts.get(cat.id) || 0;
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(active ? 'all' : cat.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1 shrink-0 transition cursor-pointer ${
                    active
                      ? 'bg-stone-900 text-white'
                      : 'bg-white border border-[#E2DACB] text-stone-700 hover:bg-[#F3EFE6]'
                  }`}
                >
                  <span>{cat.emoji}</span>
                  <span>{cat.label}</span>
                  {cnt > 0 && (
                    <span className={`text-[10px] ${active ? 'text-stone-300' : 'text-stone-400'}`}>
                      {formatCalendarDigits(cnt, settings.calendarNumeralStyle)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="relative shrink-0">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث سريع..."
              className="w-40 sm:w-48 h-7 pr-8 pl-2 rounded-full bg-white border border-[#DDD4C4] text-[11px] focus:outline-none focus:ring-2 focus:ring-amber-500/35"
            />
          </div>
        </div>

        {/* Live Countdowns Hero Strip */}
        {settings.showCountdownStrip && countdownItems.length > 0 && (
          <div className="px-4 py-2 bg-[#EFE9DC] border-b border-[#DDD3C0] shrink-0">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-stone-700">
                <Timer className="w-3.5 h-3.5 text-amber-700" />
                <span>العدّادات التنازلية القادمة</span>
              </div>
              <button
                type="button"
                onClick={() => setCountdownsCollapsed((v) => !v)}
                className="text-[10.5px] font-bold text-stone-500 hover:text-stone-800 cursor-pointer"
              >
                {countdownsCollapsed ? 'إظهار العدّادات' : 'تصغير'}
              </button>
            </div>

            {!countdownsCollapsed && (
              <div className="flex items-stretch gap-2 overflow-x-auto pb-0.5">
                {countdownItems.map((item) => {
                  const pal = MISC_COLOR_STYLES[item.color] || MISC_COLOR_STYLES.amber;
                  const countText =
                    item.daysLeft === 0
                      ? 'اليوم'
                      : item.daysLeft === 1
                        ? 'غداً'
                        : item.daysLeft > 1
                          ? `${formatCalendarDigits(item.daysLeft, settings.calendarNumeralStyle)} يوم`
                          : `مضى ${formatCalendarDigits(Math.abs(item.daysLeft), settings.calendarNumeralStyle)} ي`;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        jumpToDate(item.targetIso);
                        if (viewMode === 'year') setViewMode('month');
                      }}
                      className={`min-w-[165px] max-w-[230px] px-3 py-2 rounded-xl bg-white border border-[#E2D9C9] border-r-[3px] ${pal.borderLeft} text-right flex items-center justify-between gap-2.5 shrink-0 transition cursor-pointer hover:shadow-sm hover:-translate-y-[1px]`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1 text-xs font-extrabold text-stone-900 truncate">
                          <span>{item.emoji}</span>
                          <span className="truncate">{item.title}</span>
                        </div>
                        <div className="text-[10px] font-semibold text-stone-500 mt-0.5 truncate">
                          {formatHumanGregorianDate(item.targetIso, settings.calendarNumeralStyle)}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-1 rounded-lg text-[11px] font-extrabold ${
                          item.daysLeft === 0
                            ? 'bg-amber-600 text-white'
                            : item.daysLeft > 0
                              ? 'bg-[#F5F1E8] text-stone-900 border border-[#E0D7C6]'
                              : 'bg-stone-100 text-stone-500'
                        }`}
                      >
                        {countText}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* MAIN VIEW BODY */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4">
          {/* 1. MONTH VIEW (Elevated Floating Card Sheet over Desk Backdrop) */}
          {viewMode === 'month' && (
            <div
              dir="ltr"
              className="rounded-2xl bg-white border border-[#D8CEBC] shadow-[0_14px_34px_-10px_rgba(28,25,23,0.12),0_2px_6px_rgba(28,25,23,0.06)] overflow-hidden"
            >
              {/* Weekday Strip */}
              <div
                className={`grid ${
                  settings.showWeekNumbers
                    ? 'grid-cols-[38px_repeat(7,minmax(0,1fr))]'
                    : 'grid-cols-7'
                } bg-[#F7F3EA] border-b border-[#E3DAC8]`}
              >
                {settings.showWeekNumbers && (
                  <div className="py-2.5 text-center text-[10px] font-extrabold text-stone-400 border-r border-[#EAE1D2]">
                    W
                  </div>
                )}
                {weekdayHeaders.map((w) => (
                  <div
                    key={w.dow}
                    className={`py-2.5 text-center text-xs font-extrabold tracking-wide border-r last:border-r-0 border-[#EAE1D2] ${
                      w.isWeekend ? 'text-amber-900 bg-amber-50/40' : 'text-stone-700'
                    }`}
                  >
                    {w.label}
                  </div>
                ))}
              </div>

              {/* Clean Days Matrix */}
              <div
                className={`grid ${
                  settings.showWeekNumbers
                    ? 'grid-cols-[38px_repeat(7,minmax(0,1fr))]'
                    : 'grid-cols-7'
                }`}
              >
                {monthCells.map((cell, idx) => {
                  const isRowStart = idx % 7 === 0;
                  const isRowEnd = idx % 7 === 6;
                  const dayEvents = visibleEvents.filter((ev) =>
                    doesEventOccurOnDate(ev, cell.iso, settings.hijriOffsetDays)
                  );
                  const islamicMarkers = getBuiltinIslamicMarkers(cell.iso, cell.hijri, settings);
                  const majorHoliday = islamicMarkers.find((m) => m.kind === 'holiday');
                  const subtleFasting = islamicMarkers.find((m) => m.kind !== 'holiday');

                  const isSelected = cell.iso === selectedIso;
                  const isDropTarget = dragOverIso === cell.iso;
                  const tintedEvent = dayEvents.find((e) => e.highlightCell && !e.isDone);
                  const tintStyle = tintedEvent
                    ? MISC_COLOR_STYLES[tintedEvent.color]?.cellTint
                    : '';

                  const primNum =
                    settings.primaryCalendarSystem === 'hijri' ? cell.hijri.day : cell.gregDay;
                  const primIsMonthStart =
                    settings.primaryCalendarSystem === 'hijri'
                      ? cell.hijri.day === 1
                      : cell.gregDay === 1;

                  // Smart Hijri labeling prevents repeating month name in all 30 squares
                  const secText = (() => {
                    if (!settings.showSecondaryCalendarDate) return '';
                    if (settings.primaryCalendarSystem === 'hijri') {
                      const showMonth =
                        settings.hijriCellDisplayMode === 'full' ||
                        (settings.hijriCellDisplayMode === 'smart' &&
                          (cell.gregDay === 1 || idx === 0 || cell.isToday));
                      return showMonth
                        ? `${formatCalendarDigits(cell.gregDay, settings.calendarNumeralStyle)} ${GREGORIAN_MONTH_NAMES_AR[cell.gregMonth - 1]}`
                        : formatCalendarDigits(cell.gregDay, settings.calendarNumeralStyle);
                    }
                    const showHijriMonth =
                      settings.hijriCellDisplayMode === 'full' ||
                      (settings.hijriCellDisplayMode === 'smart' &&
                        (cell.hijri.day === 1 || idx === 0 || cell.isToday || isSelected));
                    return showHijriMonth
                      ? `${formatCalendarDigits(cell.hijri.day, settings.calendarNumeralStyle)} ${cell.hijri.monthNameAr}`
                      : formatCalendarDigits(cell.hijri.day, settings.calendarNumeralStyle);
                  })();

                  const isHijriStart = cell.hijri.day === 1;
                  const visibleSlices = dayEvents.slice(0, settings.maxEventsPerCell);
                  const hiddenCount = Math.max(0, dayEvents.length - visibleSlices.length);

                  return (
                    <React.Fragment key={cell.iso}>
                      {settings.showWeekNumbers && isRowStart && (
                        <div className="border-b border-r border-[#F1ECE2] bg-[#FAF8F4] flex items-center justify-center text-[10px] font-mono text-stone-500">
                          {formatCalendarDigits(cell.weekNumber, settings.calendarNumeralStyle)}
                        </div>
                      )}

                      <div
                        onClick={() => setSelectedIso(cell.iso)}
                        onDoubleClick={() => openAddModal(cell.iso)}
                        onDragOver={(e) => {
                          if (!draggedEventId) return;
                          e.preventDefault();
                          setDragOverIso(cell.iso);
                        }}
                        onDragLeave={() => {
                          if (dragOverIso === cell.iso) setDragOverIso(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const evId = e.dataTransfer.getData('text/plain') || draggedEventId;
                          setDragOverIso(null);
                          setDraggedEventId(null);
                          if (evId) handleMoveEventToDate(evId, cell.iso);
                        }}
                        className={`group ${cellHeightClass} p-2 border-b ${
                          isRowEnd ? 'border-r-0' : 'border-r'
                        } border-[#EDE6D9] flex flex-col gap-1 transition cursor-pointer relative ${
                          isDropTarget
                            ? 'bg-amber-100/80 ring-2 ring-inset ring-amber-500 z-10'
                            : !cell.isCurrentMonth
                              ? 'bg-[#F4EFE5]/90 text-stone-400 hover:bg-[#EFE9DC]'
                              : tintStyle
                                ? `${tintStyle} hover:brightness-[0.98]`
                                : cell.isToday
                                  ? 'bg-gradient-to-b from-amber-50/90 to-amber-50/35 ring-1 ring-inset ring-amber-400/60'
                                  : settings.highlightWeekends && cell.isWeekend
                                    ? 'bg-[#FCF9F2] hover:bg-[#F9F4E8]'
                                    : 'bg-white hover:bg-[#FAF7F0]'
                        } ${
                          settings.dimPastDays && cell.isCurrentMonth && cell.isPast && !cell.isToday && !isSelected
                            ? 'bg-[#FAF8F4]/70 text-stone-500'
                            : ''
                        } ${
                          isSelected
                            ? 'ring-2 ring-inset ring-stone-900 bg-white shadow-[0_0_0_1px_rgba(28,25,23,0.08)] z-10'
                            : ''
                        }`}
                      >
                        {/* Top Date Header inside Cell */}
                        <div className="flex items-start justify-between gap-1">
                          <div className="flex items-center gap-1">
                            <span
                              className={`min-w-[26px] h-[26px] px-1 inline-flex items-center justify-center rounded-full text-[13.5px] font-extrabold leading-none transition ${
                                cell.isToday
                                  ? 'bg-amber-600 text-white shadow-xs'
                                  : isSelected
                                    ? 'bg-stone-900 text-white'
                                    : primIsMonthStart
                                      ? 'bg-stone-100 text-stone-900'
                                      : 'text-stone-800 group-hover:bg-stone-100'
                              }`}
                            >
                              {formatCalendarDigits(primNum, settings.calendarNumeralStyle)}
                            </span>

                            {/* Subtle Quick + Icon on Hover */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openAddModal(cell.iso);
                              }}
                              title="إضافة علامة لهذا اليوم"
                              className="opacity-0 group-hover:opacity-100 w-5 h-5 rounded-full bg-stone-900/85 hover:bg-stone-900 text-white inline-flex items-center justify-center transition cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>

                          <div className="flex items-center gap-1 min-w-0 flex-wrap justify-end">
                            {islamicMarkers
                              .filter((m) => m.kind !== 'holiday')
                              .map((marker) => (
                                <span
                                  key={marker.id}
                                  title={marker.label}
                                  className={`text-[9.5px] px-1 py-0.5 rounded font-bold shrink-0 ${
                                    marker.kind === 'white_day'
                                      ? 'text-amber-700 bg-amber-50'
                                      : 'text-stone-500 bg-stone-100/80'
                                  }`}
                                >
                                  {marker.kind === 'white_day' ? '⚪ البيض' : '🌙 صيام'}
                                </span>
                              ))}
                            {secText && (
                              <span
                                className={`text-[10.5px] font-bold truncate leading-tight px-1 rounded ${
                                  isHijriStart && settings.primaryCalendarSystem === 'gregorian'
                                    ? 'bg-emerald-100/85 text-emerald-900 py-0.5'
                                    : 'text-emerald-800/80'
                                }`}
                              >
                                {secText}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Major Islamic Holiday Ribbon */}
                        {majorHoliday && (
                          <div
                            dir="rtl"
                            className="px-1.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200/80 text-emerald-900 text-[10px] font-extrabold truncate flex items-center gap-1"
                          >
                            <Sparkles className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
                            <span className="truncate">{majorHoliday.label}</span>
                          </div>
                        )}

                        {/* Draggable Event Bars */}
                        <div className="space-y-1 overflow-hidden mt-0.5" dir="rtl">
                          {visibleSlices.map((ev) => {
                            const pal = MISC_COLOR_STYLES[ev.color] || MISC_COLOR_STYLES.amber;
                            const cat = catMap.get(ev.categoryId);
                            return (
                              <div
                                key={ev.id}
                                draggable
                                onDragStart={(e) => {
                                  setDraggedEventId(ev.id);
                                  e.dataTransfer.setData('text/plain', ev.id);
                                  e.dataTransfer.effectAllowed = 'move';
                                }}
                                onDragEnd={() => {
                                  setDraggedEventId(null);
                                  setDragOverIso(null);
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedIso(cell.iso);
                                }}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  openEditModal(ev);
                                }}
                                title={`${ev.title}${ev.time ? ` • ${ev.time}` : ''}${ev.note ? `\n${ev.note}` : ''}\n(اسحب ليوم آخر للنقل أو انقر مرتين للتعديل)`}
                                className={`px-1.5 py-0.5 rounded-md border border-r-[3px] text-[10.5px] font-bold truncate flex items-center gap-1 transition cursor-grab active:cursor-grabbing ${
                                  pal.pill
                                } ${pal.borderLeft} ${ev.isDone ? 'line-through opacity-50' : ''}`}
                              >
                                <span className="shrink-0 text-[10px]">{cat?.emoji || '📌'}</span>
                                {ev.time && (
                                  <span className="font-mono text-[9.5px] opacity-75 shrink-0">
                                    {ev.time}
                                  </span>
                                )}
                                <span className="truncate">{ev.title}</span>
                              </div>
                            );
                          })}
                          {hiddenCount > 0 && (
                            <div className="text-[10px] font-extrabold text-amber-800 px-1">
                              +{formatCalendarDigits(hiddenCount, settings.calendarNumeralStyle)} المزيد
                            </div>
                          )}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          )}

          {/* 2. WEEK VIEW (7 Spacious Day Planner Columns, LTR left->right progression) */}
          {viewMode === 'week' && (
            <div dir="ltr" className="grid grid-cols-1 md:grid-cols-7 gap-2.5 h-full min-h-[460px]">
              {weekCells.map((cell) => {
                const dayEvents = visibleEvents.filter((ev) =>
                  doesEventOccurOnDate(ev, cell.iso, settings.hijriOffsetDays)
                );
                const markers = getBuiltinIslamicMarkers(cell.iso, cell.hijri, settings);
                const isSelected = cell.iso === selectedIso;
                const dow = getWeekdayIso(cell.iso);
                return (
                  <div
                    key={cell.iso}
                    onClick={() => setSelectedIso(cell.iso)}
                    className={`rounded-2xl border bg-white flex flex-col overflow-hidden cursor-pointer transition ${
                      isSelected
                        ? 'border-amber-600 ring-2 ring-amber-500/25 shadow-sm'
                        : 'border-[#E2D9C9] hover:border-stone-400'
                    }`}
                  >
                    <div
                      className={`p-2.5 border-b border-[#EFE8DA] flex items-center justify-between ${
                        cell.isToday ? 'bg-amber-50' : 'bg-[#FBF9F5]'
                      }`}
                    >
                      <div>
                        <div className="text-[11px] font-bold text-stone-500">
                          {WEEKDAY_NAMES_AR[dow]}
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span
                            className={`text-lg font-extrabold ${
                              cell.isToday ? 'text-amber-700' : 'text-stone-900'
                            }`}
                          >
                            {formatCalendarDigits(cell.gregDay, settings.calendarNumeralStyle)}
                          </span>
                          <span className="text-[10px] font-bold text-emerald-800">
                            {formatCalendarDigits(cell.hijri.day, settings.calendarNumeralStyle)}{' '}
                            {cell.hijri.monthNameAr}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openAddModal(cell.iso);
                        }}
                        className="w-7 h-7 rounded-lg bg-white border border-stone-200 hover:bg-stone-900 hover:text-white text-stone-700 inline-flex items-center justify-center transition cursor-pointer"
                        title="إضافة علامة"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex-1 p-2 space-y-1.5 overflow-y-auto">
                      {markers.map((mk) => (
                        <div
                          key={mk.id}
                          className={`px-2 py-1 rounded-lg text-[10px] font-bold ${
                            mk.kind === 'holiday'
                              ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                              : 'bg-stone-100 text-stone-600'
                          }`}
                        >
                          {mk.label}
                        </div>
                      ))}

                      {dayEvents.length === 0 ? (
                        <div className="text-[10.5px] text-stone-400 text-center py-6">
                          لا توجد علامات
                        </div>
                      ) : (
                        dayEvents.map((ev) => {
                          const pal = MISC_COLOR_STYLES[ev.color] || MISC_COLOR_STYLES.amber;
                          const cat = catMap.get(ev.categoryId);
                          return (
                            <div
                              key={ev.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditModal(ev);
                              }}
                              className={`p-2 rounded-xl border border-r-[3px] ${pal.pill} ${pal.borderLeft} space-y-1 hover:shadow-xs`}
                            >
                              <div className="flex items-center gap-1 text-xs font-extrabold">
                                <span>{cat?.emoji || '📌'}</span>
                                <span className={ev.isDone ? 'line-through opacity-50' : ''}>
                                  {ev.title}
                                </span>
                              </div>
                              {ev.time && (
                                <div className="text-[10px] font-mono opacity-80">{ev.time}</div>
                              )}
                              {ev.note && (
                                <p className="text-[10.5px] opacity-85 line-clamp-2">{ev.note}</p>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 3. YEAR OVERVIEW (12-Month Bird's-Eye Planner, LTR progression) */}
          {viewMode === 'year' && (
            <div dir="ltr" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
              {yearMiniMonths.map((mm) => (
                <div
                  key={mm.month}
                  className="rounded-2xl bg-white border border-[#E3DCCE] p-3 shadow-2xs space-y-2"
                >
                  <button
                    type="button"
                    dir="rtl"
                    onClick={() => {
                      setViewMonth(mm.month);
                      setViewMode('month');
                    }}
                    className="w-full flex items-center justify-between text-right group cursor-pointer"
                  >
                    <span className="text-sm font-extrabold text-stone-900 group-hover:text-amber-700 transition">
                      {mm.name}
                    </span>
                    <span className="text-[10px] font-semibold text-stone-400 group-hover:text-stone-700">
                      فتح الشهر ←
                    </span>
                  </button>

                  <div className="grid grid-cols-7 gap-0.5 text-center text-[9.5px] font-bold text-stone-400">
                    {weekdayHeaders.map((w) => (
                      <div key={w.dow}>{w.label.replace(/^ال/, '').slice(0, 3)}</div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-0.5 text-center">
                    {mm.grid.map((c) => {
                      if (!c.isCurrentMonth) {
                        return <div key={c.iso} className="h-7" />;
                      }
                      const dayEvs = visibleEvents.filter((ev) =>
                        doesEventOccurOnDate(ev, c.iso, settings.hijriOffsetDays)
                      );
                      const hasHoliday = getBuiltinIslamicMarkers(c.iso, c.hijri, settings).some(
                        (m) => m.kind === 'holiday'
                      );
                      const firstEv = dayEvs[0];
                      const dotClass = firstEv
                        ? MISC_COLOR_STYLES[firstEv.color]?.dot || 'bg-amber-500'
                        : '';
                      return (
                        <button
                          key={c.iso}
                          type="button"
                          onClick={() => {
                            setSelectedIso(c.iso);
                            setViewYear(c.gregYear);
                            setViewMonth(c.gregMonth);
                          }}
                          onDoubleClick={() => {
                            jumpToDate(c.iso);
                            setViewMode('month');
                          }}
                          title={`${formatHumanGregorianDate(c.iso, settings.calendarNumeralStyle)}${
                            dayEvs.length > 0
                              ? `\n${dayEvs.map((e) => `• ${e.title}`).join('\n')}`
                              : ''
                          }`}
                          className={`h-7 rounded-lg text-[11px] font-bold flex flex-col items-center justify-center relative cursor-pointer transition ${
                            c.isToday
                              ? 'bg-amber-600 text-white'
                              : c.iso === selectedIso
                                ? 'bg-stone-900 text-white'
                                : dayEvs.length > 0
                                  ? 'bg-[#F5EFE3] text-stone-900 hover:bg-amber-100'
                                  : hasHoliday
                                    ? 'bg-emerald-50 text-emerald-900'
                                    : 'text-stone-700 hover:bg-stone-100'
                          }`}
                        >
                          <span className="leading-none">
                            {formatCalendarDigits(c.gregDay, settings.calendarNumeralStyle)}
                          </span>
                          {dayEvs.length > 0 && (
                            <span className={`w-1.5 h-1.5 rounded-full mt-0.5 ${dotClass}`} />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 4. AGENDA TIMELINE VIEW */}
          {viewMode === 'agenda' && (
            <div className="space-y-4 max-w-3xl mx-auto">
              {agendaGroups.total === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#D8CFC0] bg-white p-10 text-center space-y-2.5">
                  <CalendarIcon className="w-9 h-9 text-stone-400 mx-auto" />
                  <p className="text-sm font-extrabold text-stone-800">
                    لا توجد علامات أو مواعيد مطابقة للبحث
                  </p>
                  <button
                    type="button"
                    onClick={() => openAddModal(todayIso)}
                    className="h-8 px-4 rounded-xl bg-stone-900 text-white text-xs font-bold cursor-pointer"
                  >
                    + إضافة أول علامة
                  </button>
                </div>
              ) : (
                <>
                  {agendaGroups.upcomingGroups.map((grp) => (
                    <div key={grp.monthKey} className="space-y-2">
                      <div className="text-xs font-extrabold text-stone-600 px-1 flex items-center gap-2">
                        <span>{grp.label}</span>
                        <span className="h-px flex-1 bg-[#E2DACB]" />
                      </div>
                      <div className="space-y-2">
                        {grp.items.map(({ ev, nextIso, hijri, diff }) => {
                          const pal = MISC_COLOR_STYLES[ev.color] || MISC_COLOR_STYLES.amber;
                          const cat = catMap.get(ev.categoryId);
                          return (
                            <div
                              key={ev.id}
                              onClick={() => jumpToDate(nextIso)}
                              className={`p-3 rounded-2xl border border-[#E2D9C9] bg-white hover:shadow-sm transition cursor-pointer flex items-center justify-between gap-3 border-r-4 ${pal.borderLeft}`}
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span>{cat?.emoji || '📌'}</span>
                                  <span
                                    className={`text-sm font-extrabold ${
                                      ev.isDone ? 'line-through text-stone-400' : 'text-stone-900'
                                    }`}
                                  >
                                    {ev.title}
                                  </span>
                                  {ev.recurrence !== 'once' && (
                                    <span className="px-2 py-0.5 rounded-full bg-stone-100 text-[10px] font-bold text-stone-600">
                                      {RECURRENCE_LABELS[ev.recurrence]}
                                    </span>
                                  )}
                                </div>
                                <div className="text-xs font-semibold text-stone-500">
                                  {WEEKDAY_NAMES_AR[getWeekdayIso(nextIso)]}،{' '}
                                  {formatHumanGregorianDate(nextIso, settings.calendarNumeralStyle)} •{' '}
                                  <span className="text-emerald-800">
                                    {formatHumanHijriDate(hijri, settings.calendarNumeralStyle)}
                                  </span>
                                  {ev.time ? ` • ${ev.time}` : ''}
                                </div>
                                {ev.note && <p className="text-xs text-stone-700">{ev.note}</p>}
                              </div>

                              <div className="shrink-0 text-xs font-extrabold px-3 py-1.5 rounded-xl bg-[#F5F1E8] border border-[#E2D9C9] text-stone-900">
                                {getRelativeDayLabel(diff, settings.calendarNumeralStyle)}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  {agendaGroups.past.length > 0 && (
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => setPastAgendaOpen((v) => !v)}
                        className="text-xs font-bold text-stone-500 hover:text-stone-800 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            pastAgendaOpen ? 'rotate-180' : ''
                          }`}
                        />
                        <span>
                          أحداث ومواعيد ماضية ({formatCalendarDigits(agendaGroups.past.length, settings.calendarNumeralStyle)})
                        </span>
                      </button>

                      {pastAgendaOpen && (
                        <div className="space-y-2 mt-2 opacity-75">
                          {agendaGroups.past.map(({ ev, nextIso, hijri, diff }) => {
                            const cat = catMap.get(ev.categoryId);
                            return (
                              <div
                                key={ev.id}
                                onClick={() => jumpToDate(nextIso)}
                                className="p-2.5 rounded-xl border border-[#E5DDD0] bg-white/80 flex items-center justify-between gap-3 cursor-pointer"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-stone-800 flex items-center gap-1.5">
                                    <span>{cat?.emoji || '📌'}</span>
                                    <span>{ev.title}</span>
                                  </div>
                                  <div className="text-[11px] text-stone-500">
                                    {formatHumanGregorianDate(nextIso, settings.calendarNumeralStyle)} •{' '}
                                    {formatHumanHijriDate(hijri, settings.calendarNumeralStyle)}
                                  </div>
                                </div>
                                <span className="text-[11px] font-bold text-stone-500 shrink-0">
                                  {getRelativeDayLabel(diff, settings.calendarNumeralStyle)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* LEFT SIDEBAR: Floating Detached Day Planner Card */}
      <aside className="w-72 lg:w-80 xl:w-[360px] shrink-0 m-3.5 mr-0 rounded-2xl bg-[#FBF9F5] border border-[#D8CEBC] shadow-[0_12px_30px_-10px_rgba(28,25,23,0.11),0_2px_6px_rgba(28,25,23,0.05)] flex flex-col overflow-hidden">
        {/* Selected Date Hero Card */}
        <div className="p-4 border-b border-[#E5DDD0] bg-white space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-extrabold text-stone-500">
                  {WEEKDAY_NAMES_AR[getWeekdayIso(selectedIso)]}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-extrabold ${
                    selectedDiffDays === 0
                      ? 'bg-amber-600 text-white'
                      : selectedDiffDays > 0
                        ? 'bg-amber-50 text-amber-900 border border-amber-200'
                        : 'bg-stone-100 text-stone-600'
                  }`}
                >
                  {getRelativeDayLabel(selectedDiffDays, settings.calendarNumeralStyle)}
                </span>
              </div>

              <h2 className="text-lg font-extrabold text-stone-900 mt-1 leading-snug">
                {formatHumanGregorianDate(selectedIso, settings.calendarNumeralStyle)}
              </h2>
              <div className="text-xs font-bold text-emerald-800 mt-0.5 flex items-center gap-1">
                <Moon className="w-3 h-3" />
                <span>{formatHumanHijriDate(selectedHijri, settings.calendarNumeralStyle)}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => openAddModal(selectedIso)}
              className="h-8 px-2.5 rounded-xl bg-[#F3EFE6] hover:bg-[#E7E0D2] border border-[#DBD2C2] text-stone-900 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer shrink-0"
              title="فتح نافذة التفاصيل الكاملة (تكرار، وقت، لون، ملاحظة)"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>خيارات متقدمة</span>
            </button>
          </div>

          {selectedIslamicMarkers.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {selectedIslamicMarkers.map((mk) => (
                <span
                  key={mk.id}
                  className="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3 text-emerald-700" />
                  <span>{mk.label}</span>
                </span>
              ))}
            </div>
          )}

          {/* 1-Click Inline Quick Add inside Day Inspector */}
          <form onSubmit={handleQuickAddSubmit} className="pt-1 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                placeholder="أضف علامة أو إصداراً سريعاً هنا..."
                className="flex-1 h-8 px-3 rounded-xl bg-[#F7F4EC] border border-[#DDD4C4] text-xs font-semibold text-stone-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-amber-500/35"
              />
              <button
                type="submit"
                disabled={!quickTitle.trim()}
                className="h-8 px-3 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:opacity-40 text-white text-xs font-bold cursor-pointer shrink-0"
              >
                إضافة
              </button>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setQuickCatId(cat.id)}
                  title={cat.label}
                  className={`px-2 py-0.5 rounded-lg text-[10.5px] font-bold shrink-0 inline-flex items-center gap-1 cursor-pointer transition ${
                    quickCatId === cat.id
                      ? 'bg-stone-900 text-white'
                      : 'bg-[#F3EFE6] text-stone-700 hover:bg-[#E7E0D2]'
                  }`}
                >
                  <span>{cat.emoji}</span>
                  <span>{cat.label}</span>
                </button>
              ))}
            </div>
          </form>
        </div>

        {/* Selected Day Events List */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
          {selectedDayEvents.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#DAD1C1] bg-white/70 p-6 text-center space-y-2">
              <p className="text-xs font-semibold text-stone-600">
                لا توجد علامات محفوظة لهذا اليوم بعد.
              </p>
              <button
                type="button"
                onClick={() => openAddModal(selectedIso)}
                className="text-xs font-extrabold text-amber-800 hover:underline cursor-pointer"
              >
                + فتح نموذج علامة كاملة بالتفاصيل
              </button>
            </div>
          ) : (
            selectedDayEvents.map((ev) => {
              const pal = MISC_COLOR_STYLES[ev.color] || MISC_COLOR_STYLES.amber;
              const cat = catMap.get(ev.categoryId);
              const isConfirmDel = pendingDeleteId === ev.id;
              return (
                <div
                  key={ev.id}
                  className={`rounded-2xl border border-[#E3DCCE] bg-white p-3 space-y-2 shadow-2xs border-r-4 ${pal.borderLeft}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span>{cat?.emoji || '📌'}</span>
                        <span
                          className={`text-xs font-extrabold ${
                            ev.isDone ? 'line-through text-stone-400' : 'text-stone-900'
                          }`}
                        >
                          {ev.title}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10.5px] text-stone-500">
                        <span className={`px-1.5 py-0.5 rounded-md border font-semibold ${pal.pill}`}>
                          {cat?.label || 'عام'}
                        </span>
                        {ev.time && (
                          <span className="inline-flex items-center gap-0.5 font-mono">
                            <Clock className="w-3 h-3" />
                            {ev.time}
                          </span>
                        )}
                        {ev.recurrence !== 'once' && (
                          <span className="px-1.5 py-0.5 rounded-md bg-stone-100 text-stone-600 font-semibold">
                            {RECURRENCE_LABELS[ev.recurrence]}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onChangeEvents(
                            events.map((x) => (x.id === ev.id ? { ...x, isDone: !x.isDone } : x))
                          )
                        }
                        title={ev.isDone ? 'إعادة كنشط' : 'تم الانتهاء'}
                        className={`p-1 rounded-lg hover:bg-stone-100 cursor-pointer ${
                          ev.isDone ? 'text-emerald-600' : 'text-stone-400'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeEvents(
                            events.map((x) =>
                              x.id === ev.id ? { ...x, isStarred: !x.isStarred } : x
                            )
                          )
                        }
                        title="تمييز بنجمة"
                        className={`p-1 rounded-lg hover:bg-stone-100 cursor-pointer ${
                          ev.isStarred ? 'text-amber-500' : 'text-stone-400'
                        }`}
                      >
                        <Star className={`w-3.5 h-3.5 ${ev.isStarred ? 'fill-current' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeEvents(
                            events.map((x) =>
                              x.id === ev.id ? { ...x, pinCountdown: !x.pinCountdown } : x
                            )
                          )
                        }
                        title={ev.pinCountdown ? 'إزالة من العدّاد العلوي' : 'تثبيت في العدّاد العلوي'}
                        className={`p-1 rounded-lg hover:bg-stone-100 cursor-pointer ${
                          ev.pinCountdown ? 'text-indigo-600' : 'text-stone-400'
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {ev.note && (
                    <p className="text-xs text-stone-700 whitespace-pre-wrap leading-relaxed bg-[#FAF8F4] p-2 rounded-xl border border-[#EAE3D6]">
                      {ev.note}
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-1 pt-1 border-t border-stone-100">
                    <button
                      type="button"
                      onClick={() => openEditModal(ev)}
                      className="px-2 py-1 rounded-lg hover:bg-stone-100 text-[11px] font-semibold text-stone-600 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>تعديل</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteEvent(ev.id)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                        isConfirmDel
                          ? 'bg-rose-600 text-white'
                          : 'hover:bg-rose-50 text-stone-500 hover:text-rose-700'
                      }`}
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>{isConfirmDel ? 'تأكيد الحذف' : 'حذف'}</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Add/Edit Full Options Modal */}
      {modalOpen && (
        <div
          dir="rtl"
          style={{ colorScheme: 'light' }}
          className="misc-light-surface fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4 text-stone-900"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <form
            onSubmit={handleSaveEvent}
            className="w-full max-w-lg rounded-2xl bg-[#FAF8F4] border border-[#D8CFC0] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-[#EFE9DC] border-b border-[#DCD2C0] flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-stone-900">
                {form.editingId ? 'تعديل علامة / موعد' : 'إضافة علامة وملاحظة جديدة'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-7 h-7 rounded-lg hover:bg-stone-200/70 text-stone-500 inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 max-h-[75vh] overflow-y-auto">
              {formError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">العنوان *</label>
                <input
                  type="text"
                  autoFocus
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="مثال: إصدار لعبة GTA VI، أول رمضان، اختبار..."
                  className="w-full h-9 px-3 rounded-xl bg-white border border-stone-300 text-xs font-semibold text-stone-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1">التاريخ الميلادي</label>
                  <input
                    type="date"
                    dir="ltr"
                    value={form.date}
                    onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-xl bg-white border border-stone-300 text-xs font-mono text-stone-900"
                  />
                  {modalHijriPreview && (
                    <span className="block text-[10.5px] font-bold text-emerald-800 mt-1">
                      الموافق: {formatHumanHijriDate(modalHijriPreview, settings.calendarNumeralStyle)}
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1">الوقت (اختياري)</label>
                  <input
                    type="time"
                    dir="ltr"
                    value={form.time}
                    onChange={(e) => setForm((f) => ({ ...f, time: e.target.value }))}
                    className="w-full h-9 px-2.5 rounded-xl bg-white border border-stone-300 text-xs font-mono text-stone-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1">التصنيف</label>
                  <select
                    value={form.categoryId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      const cat = catMap.get(nextId);
                      setForm((f) => ({
                        ...f,
                        categoryId: nextId,
                        ...(cat ? { color: cat.color } : {}),
                      }));
                    }}
                    className="w-full h-9 px-2.5 rounded-xl bg-white border border-stone-300 text-xs font-semibold text-stone-900"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id} className="text-stone-900 bg-white">
                        {c.emoji} {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-stone-700 mb-1">التكرار</label>
                  <select
                    value={form.recurrence}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, recurrence: e.target.value as MiscEventRecurrence }))
                    }
                    className="w-full h-9 px-2.5 rounded-xl bg-white border border-stone-300 text-xs font-semibold text-stone-900"
                  >
                    {(Object.keys(RECURRENCE_LABELS) as MiscEventRecurrence[]).map((r) => (
                      <option key={r} value={r} className="text-stone-900 bg-white">
                        {RECURRENCE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">اللون</label>
                <div className="flex items-center gap-2">
                  {(Object.keys(MISC_COLOR_STYLES) as MiscEventColor[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, color: c }))}
                      title={MISC_COLOR_STYLES[c].label}
                      className={`w-6 h-6 rounded-full ${MISC_COLOR_STYLES[c].dot} cursor-pointer ${
                        form.color === c ? 'ring-2 ring-stone-900 ring-offset-2 scale-110' : 'opacity-70 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-stone-700 mb-1">ملاحظات وتفاصيل</label>
                <textarea
                  rows={3}
                  value={form.note}
                  onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="أضف رابطاً، منصة الإصدار، خطة، أو أي ملاحظة تريد تذكرها..."
                  className="w-full p-2.5 rounded-xl bg-white border border-stone-300 text-xs text-stone-900 leading-relaxed resize-y"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <label className="flex items-center gap-2 p-2 rounded-xl bg-white border border-stone-200 text-xs font-semibold text-stone-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.pinCountdown}
                    onChange={(e) => setForm((f) => ({ ...f, pinCountdown: e.target.checked }))}
                    className="accent-stone-900"
                  />
                  <span>عدّاد تنازلي</span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-xl bg-white border border-stone-200 text-xs font-semibold text-stone-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.highlightCell}
                    onChange={(e) => setForm((f) => ({ ...f, highlightCell: e.target.checked }))}
                    className="accent-stone-900"
                  />
                  <span>تلوين اليوم</span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-xl bg-white border border-stone-200 text-xs font-semibold text-stone-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.isStarred}
                    onChange={(e) => setForm((f) => ({ ...f, isStarred: e.target.checked }))}
                    className="accent-stone-900"
                  />
                  <span>نجمة مميزة</span>
                </label>
              </div>
            </div>

            <div className="px-5 py-3 bg-[#EFE9DC] border-t border-[#DCD2C0] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-8 px-4 rounded-xl bg-white border border-stone-300 text-xs font-semibold text-stone-800 hover:bg-stone-100 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="h-8 px-5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold cursor-pointer"
              >
                {form.editingId ? 'حفظ التعديلات' : 'إضافة للتقويم'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
