import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ArrowLeftRight, Check, Copy, X, Sparkles } from 'lucide-react';
import {
  DateCalendarMode,
  DateChipAttributes,
  DateDisplayFormat,
  DateNumeralStyle,
  HIJRI_MONTHS_AR,
  formatDateChipLabel,
  getGregorianDateParts,
  getTodayIsoDate,
  gregorianToHijri,
  hijriToGregorian,
  normalizeIsoDate,
} from '../../utils/dateChipHelpers';
import { clampFloatingPosition } from '../../utils/editorHelpers';

interface DatePickerPopoverProps {
  isOpen: boolean;
  position: { top: number; left: number };
  mode: 'insert' | 'edit';
  initialAttrs?: Partial<DateChipAttributes> | null;
  onConfirm: (attrs: DateChipAttributes) => void;
  onClose: () => void;
}

export const DatePickerPopover: React.FC<DatePickerPopoverProps> = ({
  isOpen,
  position,
  mode,
  initialAttrs,
  onConfirm,
  onClose,
}) => {
  const popoverRef = useRef<HTMLDivElement>(null);

  const [isoDate, setIsoDate] = useState<string>(() =>
    normalizeIsoDate(initialAttrs?.isoDate || getTodayIsoDate())
  );
  const [calendarMode, setCalendarMode] = useState<DateCalendarMode>(
    initialAttrs?.calendarMode || 'hijri'
  );
  const [format, setFormat] = useState<DateDisplayFormat>(initialAttrs?.format || 'full');
  const [numeralStyle, setNumeralStyle] = useState<DateNumeralStyle>(
    initialAttrs?.numeralStyle || 'arabic-indic'
  );

  // Synced Hijri editable inputs
  const initialHijri = useMemo(() => gregorianToHijri(isoDate), [isoDate]);
  const [hijriYear, setHijriYear] = useState<number>(initialHijri.year);
  const [hijriMonth, setHijriMonth] = useState<number>(initialHijri.month);
  const [hijriDay, setHijriDay] = useState<number>(initialHijri.day);
  const [copiedTarget, setCopiedTarget] = useState<'hijri' | 'gregorian' | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const nextIso = normalizeIsoDate(initialAttrs?.isoDate || getTodayIsoDate());
    setIsoDate(nextIso);
    setCalendarMode(initialAttrs?.calendarMode || 'hijri');
    setFormat(initialAttrs?.format || 'full');
    setNumeralStyle(initialAttrs?.numeralStyle || 'arabic-indic');
    const h = gregorianToHijri(nextIso);
    setHijriYear(h.year);
    setHijriMonth(h.month);
    setHijriDay(h.day);
  }, [isOpen, initialAttrs]);

  // Close on Escape or outside click
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [isOpen, onClose]);

  const handleGregorianChange = (nextIsoValue: string) => {
    if (!nextIsoValue) return;
    const normalized = normalizeIsoDate(nextIsoValue);
    setIsoDate(normalized);
    const h = gregorianToHijri(normalized);
    setHijriYear(h.year);
    setHijriMonth(h.month);
    setHijriDay(h.day);
  };

  const handleHijriChange = (nextY: number, nextM: number, nextD: number) => {
    const safeY = Math.max(1, Math.min(2500, Math.floor(nextY || 1448)));
    const safeM = Math.max(1, Math.min(12, Math.floor(nextM || 1)));
    const safeD = Math.max(1, Math.min(30, Math.floor(nextD || 1)));
    setHijriYear(safeY);
    setHijriMonth(safeM);
    setHijriDay(safeD);
    const convertedIso = hijriToGregorian(safeY, safeM, safeD);
    setIsoDate(convertedIso);
  };

  const handlePickToday = () => {
    handleGregorianChange(getTodayIsoDate());
  };

  const previewLabel = useMemo(
    () => formatDateChipLabel(isoDate, calendarMode, format, numeralStyle),
    [isoDate, calendarMode, format, numeralStyle]
  );

  const fullHijriConverted = useMemo(
    () => formatDateChipLabel(isoDate, 'hijri', 'weekday', numeralStyle),
    [isoDate, numeralStyle]
  );

  const fullGregorianConverted = useMemo(
    () => formatDateChipLabel(isoDate, 'gregorian', 'weekday', numeralStyle),
    [isoDate, numeralStyle]
  );

  const gregParts = useMemo(() => getGregorianDateParts(isoDate), [isoDate]);

  const handleCopyText = async (text: string, which: 'hijri' | 'gregorian') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(which);
      setTimeout(() => setCopiedTarget(null), 1500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleConfirm = () => {
    onConfirm({
      isoDate,
      calendarMode,
      format,
      numeralStyle,
      label: previewLabel,
    });
  };

  if (!isOpen || typeof document === 'undefined') return null;

  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const estimatedHeight = Math.min(680, viewportH - 28);
  const safePos = clampFloatingPosition(
    position,
    { width: 390, height: estimatedHeight },
    { width: viewportW, height: viewportH, padding: 14 }
  );
  const availableHeight = Math.max(280, viewportH - safePos.top - 14);

  const formatOptions: Array<{ id: DateDisplayFormat; label: string; sample: string }> = [
    {
      id: 'numeric',
      label: 'رقمي',
      sample: formatDateChipLabel(
        isoDate,
        calendarMode === 'dual' ? 'hijri' : calendarMode,
        'numeric',
        numeralStyle
      ),
    },
    {
      id: 'full',
      label: 'الشهر كامل',
      sample: formatDateChipLabel(
        isoDate,
        calendarMode === 'dual' ? 'hijri' : calendarMode,
        'full',
        numeralStyle
      ),
    },
    {
      id: 'weekday',
      label: 'مع اليوم',
      sample: formatDateChipLabel(
        isoDate,
        calendarMode === 'dual' ? 'hijri' : calendarMode,
        'weekday',
        numeralStyle
      ),
    },
    {
      id: 'compact_dual',
      label: 'مزدوج مختصر',
      sample: formatDateChipLabel(isoDate, 'dual', 'compact_dual', numeralStyle),
    },
  ];

  return createPortal(
    <div
      ref={popoverRef}
      id="date-picker-popover"
      dir="rtl"
      style={{ top: `${safePos.top}px`, left: `${safePos.left}px`, maxHeight: `${availableHeight}px` }}
      className="fixed z-[95] w-[390px] max-w-[calc(100vw-24px)] flex flex-col bg-white rounded-2xl shadow-2xl shadow-stone-900/18 border border-stone-200/95 overflow-hidden font-sans text-right modal-enter"
      role="dialog"
      aria-label="منتقي ومحول التاريخ الهجري والميلادي"
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 bg-[#FAF9F6] border-b border-stone-200/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-teal-50 border border-teal-200/80 text-teal-700 flex items-center justify-center shrink-0">
            <Calendar size={14} />
          </div>
          <div className="min-w-0">
            <h4 className="text-[13px] font-bold text-stone-900 leading-tight truncate">
              {mode === 'edit' ? 'تعديل بطاقة التاريخ' : 'إدراج تاريخ ومحول هجري ↔ ميلادي'}
            </h4>
            <p className="text-[10.5px] text-stone-500 leading-tight">
              تقويم أم القرى المزامن لحظياً في الاتجاهين
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handlePickToday}
            className="px-2 py-1 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80 hover:bg-amber-100 transition-colors cursor-pointer"
          >
            اليوم
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1 rounded-md text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="p-3.5 space-y-3 flex-1 min-h-0 overflow-y-auto custom-scrollbar">
        {/* Live Chip Preview */}
        <div className="rounded-xl bg-stone-50/90 border border-stone-200/80 px-3 py-2 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-stone-500 shrink-0">المعاينة:</span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-teal-50/90 border border-teal-200/90 text-teal-800 text-[12.5px] font-bold truncate">
            <span aria-hidden="true">📅</span>
            <span className="truncate">{previewLabel}</span>
          </span>
        </div>

        {/* Bidirectional Hijri <-> Gregorian Quick Converter */}
        <div className="rounded-xl border border-stone-200/90 bg-white p-2.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] font-bold text-stone-700 flex items-center gap-1.5">
              <ArrowLeftRight size={13} className="text-teal-700" />
              محوّل هجري ↔ ميلادي المباشر
            </span>
            <span className="text-[10.5px] font-semibold text-stone-400">
              {gregParts.weekdayName}
            </span>
          </div>

          {/* Hijri inputs */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-semibold text-stone-600">التاريخ الهجري (أم القرى)</label>
              <button
                type="button"
                onClick={() => handleCopyText(fullHijriConverted, 'hijri')}
                className="inline-flex items-center gap-1 text-[10.5px] text-teal-700 hover:text-teal-900 cursor-pointer"
                title="نسخ التاريخ الهجري"
              >
                {copiedTarget === 'hijri' ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedTarget === 'hijri' ? 'نُسخ' : 'نسخ'}</span>
              </button>
            </div>
            <div className="grid grid-cols-12 gap-1.5">
              <input
                type="number"
                min={1}
                max={30}
                value={hijriDay}
                aria-label="اليوم الهجري"
                onChange={(e) => handleHijriChange(hijriYear, hijriMonth, Number(e.target.value))}
                className="col-span-3 px-2 py-1.5 rounded-lg border border-stone-200 text-xs font-semibold text-stone-800 text-center focus:outline-none focus:border-teal-500"
              />
              <select
                value={hijriMonth}
                aria-label="الشهر الهجري"
                onChange={(e) => handleHijriChange(hijriYear, Number(e.target.value), hijriDay)}
                className="col-span-5 px-2 py-1.5 rounded-lg border border-stone-200 text-xs font-semibold text-stone-800 bg-white focus:outline-none focus:border-teal-500"
              >
                {HIJRI_MONTHS_AR.map((mName, idx) => (
                  <option key={mName} value={idx + 1}>
                    {idx + 1} - {mName}
                  </option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                max={2500}
                value={hijriYear}
                aria-label="السنة الهجرية"
                onChange={(e) => handleHijriChange(Number(e.target.value), hijriMonth, hijriDay)}
                className="col-span-4 px-2 py-1.5 rounded-lg border border-stone-200 text-xs font-semibold text-stone-800 text-center focus:outline-none focus:border-teal-500"
              />
            </div>
            <div className="text-[11px] text-teal-700/90 font-medium px-1">
              {fullHijriConverted}
            </div>
          </div>

          {/* Gregorian input */}
          <div className="space-y-1 pt-1 border-t border-stone-100">
            <div className="flex items-center justify-between">
              <label htmlFor="date-chip-gregorian-input" className="text-[11px] font-semibold text-stone-600">
                التاريخ الميلادي
              </label>
              <button
                type="button"
                onClick={() => handleCopyText(fullGregorianConverted, 'gregorian')}
                className="inline-flex items-center gap-1 text-[10.5px] text-amber-700 hover:text-amber-900 cursor-pointer"
                title="نسخ التاريخ الميلادي"
              >
                {copiedTarget === 'gregorian' ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedTarget === 'gregorian' ? 'نُسخ' : 'نسخ'}</span>
              </button>
            </div>
            <input
              id="date-chip-gregorian-input"
              type="date"
              dir="ltr"
              value={isoDate}
              onChange={(e) => handleGregorianChange(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-stone-200 text-xs font-mono font-semibold text-stone-800 bg-white focus:outline-none focus:border-teal-500"
            />
            <div className="text-[11px] text-stone-600 font-medium px-1">
              {fullGregorianConverted}
            </div>
          </div>
        </div>

        {/* Calendar Mode */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold text-stone-600">التقويم المعروض</div>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'hijri', label: 'هجري فقط' },
                { id: 'gregorian', label: 'ميلادي فقط' },
                { id: 'dual', label: 'هجري + ميلادي' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setCalendarMode(opt.id)}
                className={`px-2 py-1.5 rounded-lg text-[11.5px] font-semibold border transition-colors cursor-pointer ${
                  calendarMode === opt.id
                    ? 'bg-stone-900 text-white border-stone-900'
                    : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Display Format */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold text-stone-600">صيغة العرض</div>
          <div className="grid grid-cols-2 gap-1.5">
            {formatOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setFormat(opt.id);
                  if (opt.id === 'compact_dual') setCalendarMode('dual');
                }}
                className={`px-2.5 py-1.5 rounded-lg border text-right transition-colors cursor-pointer ${
                  format === opt.id
                    ? 'bg-teal-50 border-teal-400 text-teal-900'
                    : 'bg-white border-stone-200 text-stone-700 hover:bg-stone-50'
                }`}
              >
                <div className="text-[11px] font-bold">{opt.label}</div>
                <div className="text-[10px] text-stone-500 truncate mt-0.5">{opt.sample}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Numerals */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="text-[11px] font-bold text-stone-600">نوع الأرقام</span>
          <div className="inline-flex rounded-lg border border-stone-200 p-0.5 bg-stone-50">
            <button
              type="button"
              onClick={() => setNumeralStyle('arabic-indic')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                numeralStyle === 'arabic-indic'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              عربية (١٢٣)
            </button>
            <button
              type="button"
              onClick={() => setNumeralStyle('western')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                numeralStyle === 'western'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
            >
              غربية (123)
            </button>
          </div>
        </div>
      </div>

      {/* Footer CTA */}
      <div className="px-3.5 py-2.5 bg-[#FAF9F6] border-t border-stone-200/80 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onClose}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-stone-600 hover:bg-stone-200/60 transition-colors cursor-pointer"
        >
          إلغاء
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white shadow-sm transition-colors cursor-pointer"
        >
          <Sparkles size={13} />
          <span>{mode === 'edit' ? 'تحديث التاريخ' : 'إدراج في النص'}</span>
        </button>
      </div>
    </div>,
    document.body
  );
};
