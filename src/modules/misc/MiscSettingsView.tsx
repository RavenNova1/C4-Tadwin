import React, { useState } from 'react';
import {
  Calendar,
  Download,
  FileText,
  Moon,
  Plus,
  RotateCcw,
  Settings,
  Sliders,
  Tag,
  Timer,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  buildCalendarIcsExport,
  DEFAULT_MISC_SETTINGS,
  MISC_COLOR_STYLES,
  MiscCalendarEvent,
  MiscCategoryDef,
  MiscDrawingBg,
  MiscEventColor,
  MiscSettings,
  MiscStoreData,
  sanitizeMiscStore,
} from '../../utils/miscHelpers';

interface MiscSettingsViewProps {
  store: MiscStoreData;
  onUpdateSettings: (patch: Partial<MiscSettings>) => void;
  onChangeCategories: (next: MiscCategoryDef[], toast?: string) => void;
  onImportStore: (imported: MiscStoreData) => void;
  onResetSettings: () => void;
}

const ToggleRow: React.FC<{
  label: string;
  desc: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ label, desc, checked, onChange }) => (
  <label className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] hover:border-[#CFC5B2] flex items-start justify-between gap-3 cursor-pointer">
    <div>
      <span className="text-xs font-extrabold text-stone-900 block">{label}</span>
      <span className="text-[11px] text-stone-600 block mt-0.5">{desc}</span>
    </div>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
    />
  </label>
);

export const MiscSettingsView: React.FC<MiscSettingsViewProps> = ({
  store,
  onUpdateSettings,
  onChangeCategories,
  onImportStore,
  onResetSettings,
}) => {
  const { settings, categories, events } = store;

  const [newCatLabel, setNewCatLabel] = useState('');
  const [newCatEmoji, setNewCatEmoji] = useState('🎯');
  const [newCatColor, setNewCatColor] = useState<MiscEventColor>('amber');

  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const label = newCatLabel.trim();
    if (!label) return;
    const newCat: MiscCategoryDef = {
      id: `cat_${Date.now()}`,
      label,
      emoji: newCatEmoji.trim() || '📌',
      color: newCatColor,
    };
    onChangeCategories([...categories, newCat], `تمت إضافة تصنيف «${label}»`);
    setNewCatLabel('');
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(store, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aljami-misc-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportIcs = (evs: MiscCalendarEvent[]) => {
    const ics = buildCalendarIcsExport(evs);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aljami-calendar-${new Date().toISOString().slice(0, 10)}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      onImportStore(sanitizeMiscStore(parsed));
    } catch {
      // ignore invalid file
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="misc-light-surface flex-1 h-full overflow-y-auto bg-[#FAF8F4] p-5 lg:p-6 text-stone-900" dir="rtl">
      <div className="max-w-4xl mx-auto space-y-6 pb-8">
        {/* Top Banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E0D8C8]">
          <div>
            <h1 className="text-lg font-extrabold text-stone-900 flex items-center gap-2">
              <Settings className="w-5 h-5 text-amber-700" />
              <span>إعدادات المنوّعات (Misc) الشاملة</span>
            </h1>
            <p className="text-xs text-stone-600 mt-0.5">
              تحكّم كامل في التقويم الهجري والميلادي، العدّادات، المؤشرات الإسلامية، وإعدادات المسودة السريعة
            </p>
          </div>

          <button
            type="button"
            onClick={onResetSettings}
            className="h-8 px-3 rounded-lg bg-[#EFEAE0] hover:bg-[#E5DEC9] border border-[#D4CBB9] text-xs font-bold text-stone-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>استعادة الافتراضي</span>
          </button>
        </div>

        {/* SECTION 1: Calendar Engine & Hijri Calibration */}
        <section className="space-y-3">
          <h2 className="text-xs font-extrabold text-stone-600 flex items-center gap-1.5">
            <Calendar className="w-4 h-4 text-amber-700" />
            <span>١. محرك التقويم المزدوج والمعايرة الهجرية</span>
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">الأداة الافتراضية عند فتح Misc</label>
              <select
                value={settings.defaultSubTab}
                onChange={(e) => onUpdateSettings({ defaultSubTab: e.target.value as 'calendar' | 'scratchpad' | 'drawing' })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="calendar">التقويم والعدّادات</option>
                <option value="scratchpad">المسودة السريعة</option>
                <option value="drawing">لوحة الرسم والتخطيط</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">التقويم الأساسي الأبرز في المربعات</label>
              <select
                value={settings.primaryCalendarSystem}
                onChange={(e) => onUpdateSettings({ primaryCalendarSystem: e.target.value as 'gregorian' | 'hijri' })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="gregorian">الميلادي أولاً + الهجري بجانبه</option>
                <option value="hijri">الهجري أولاً + الميلادي بجانبه</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">معايرة الرؤية الشرعية للهلال</label>
              <select
                value={settings.hijriOffsetDays}
                onChange={(e) => onUpdateSettings({ hijriOffsetDays: Number(e.target.value) as -2 | -1 | 0 | 1 | 2 })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value={-2}>تقديم -٢ يوم</option>
                <option value={-1}>تقديم -١ يوم</option>
                <option value={0}>تقويم أم القرى القياسي (٠)</option>
                <option value={1}>تأخير +١ يوم</option>
                <option value={2}>تأخير +٢ يوم</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">بداية الأسبوع</label>
              <select
                value={settings.weekStartsOn}
                onChange={(e) => onUpdateSettings({ weekStartsOn: e.target.value as 'saturday' | 'sunday' | 'monday' })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="saturday">السبت</option>
                <option value="sunday">الأحد</option>
                <option value="monday">الإثنين</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">نوع الأرقام</label>
              <select
                value={settings.calendarNumeralStyle}
                onChange={(e) => onUpdateSettings({ calendarNumeralStyle: e.target.value as 'western' | 'arabic' })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="western">إنجليزية (1, 2, 3)</option>
                <option value="arabic">عربية هندية (١, ٢, ٣)</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">حجم خلايا التقويم</label>
              <select
                value={settings.calendarDensity}
                onChange={(e) => onUpdateSettings({ calendarDensity: e.target.value as 'compact' | 'comfortable' | 'spacious' })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="compact">مضغوط (Compact)</option>
                <option value="comfortable">مريح (متوازن)</option>
                <option value="spacious">واسع لعرض علامات كثيرة</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">العرض الافتراضي للتقويم</label>
              <select
                value={settings.defaultCalendarView}
                onChange={(e) =>
                  onUpdateSettings({
                    defaultCalendarView: e.target.value as 'month' | 'week' | 'year' | 'agenda',
                  })
                }
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="month">الشهر (Month)</option>
                <option value="week">الأسبوع (Week)</option>
                <option value="year">السنة الكاملة (Year)</option>
                <option value="agenda">قائمة الأجندة المتتالية</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">اتجاه أسهم التنقل بين الأشهر</label>
              <select
                value={settings.calendarNavDirection}
                onChange={(e) =>
                  onUpdateSettings({
                    calendarNavDirection: e.target.value as 'left_forward' | 'right_forward',
                  })
                }
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="right_forward">اليمين للأمام (نمط إنجليزي — افتراضي)</option>
                <option value="left_forward">اليسار للأمام (التالي يسار / السابق يمين)</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">عرض الهجري داخل الأيام</label>
              <select
                value={settings.hijriCellDisplayMode}
                onChange={(e) =>
                  onUpdateSettings({
                    hijriCellDisplayMode: e.target.value as 'smart' | 'compact' | 'full',
                  })
                }
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="smart">ذكي (اسم الشهر عند غرة الشهر فقط — أنظف)</option>
                <option value="compact">أرقام مختصرة فقط</option>
                <option value="full">اسم الشهر في كل يوم</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">الحد الأقصى للعلامات داخل اليوم</label>
              <select
                value={settings.maxEventsPerCell}
                onChange={(e) => onUpdateSettings({ maxEventsPerCell: Number(e.target.value) as 2 | 3 | 4 | 6 })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value={2}>علامتان (2)</option>
                <option value={3}>٣ علامات (موصى به)</option>
                <option value={4}>٤ علامات</option>
                <option value={6}>٦ علامات</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <ToggleRow
              label="إظهار التاريخ الثانوي في كل مربع"
              desc="عرض الهجري والميلادي معاً في نفس الخلية"
              checked={settings.showSecondaryCalendarDate}
              onChange={(v) => onUpdateSettings({ showSecondaryCalendarDate: v })}
            />
            <ToggleRow
              label="إظهار عمود أرقام الأسابيع"
              desc="عرض رقم الأسبوع السنوي (١–٥٢) على يمين الصفوف"
              checked={settings.showWeekNumbers}
              onChange={(v) => onUpdateSettings({ showWeekNumbers: v })}
            />
            <ToggleRow
              label="تبهيت الأيام الماضية"
              desc="تخفيف سطوع الأيام الفائتة للتركيز على الأيام القادمة"
              checked={settings.dimPastDays}
              onChange={(v) => onUpdateSettings({ dimPastDays: v })}
            />
            <ToggleRow
              label="تمييز يومي الجمعة والسبت"
              desc="خلفية دافئة خفيفة لعطلة نهاية الأسبوع"
              checked={settings.highlightWeekends}
              onChange={(v) => onUpdateSettings({ highlightWeekends: v })}
            />
          </div>
        </section>

        {/* SECTION 2: Islamic & Fasting Auto-Highlights */}
        <section className="space-y-3">
          <h2 className="text-xs font-extrabold text-stone-600 flex items-center gap-1.5">
            <Moon className="w-4 h-4 text-emerald-700" />
            <span>٢. المواسم الإسلامية والصيام التلقائي</span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <ToggleRow
              label="إبراز المواسم الإسلامية الكبرى"
              desc="أول رمضان، العشر الأواخر، عيد الفطر، يوم عرفة، عيد الأضحى، وعاشوراء"
              checked={settings.showMajorIslamicHolidays}
              onChange={(v) => onUpdateSettings({ showMajorIslamicHolidays: v })}
            />
            <ToggleRow
              label="إبراز الأيام البيض (١٣، ١٤، ١٥)"
              desc="تمييز منتصف كل شهر هجري تلقائياً على التقويم"
              checked={settings.showWhiteFastingDays}
              onChange={(v) => onUpdateSettings({ showWhiteFastingDays: v })}
            />
            <ToggleRow
              label="شارة صيام الإثنين والخميس"
              desc="تذكير خفيف في كل إثنين وخميس أسبوعياً"
              checked={settings.showMonThuFasting}
              onChange={(v) => onUpdateSettings({ showMonThuFasting: v })}
            />
            <ToggleRow
              label="عدّاد تلقائي لرمضان القادم"
              desc="إظهار الأيام المتبقية على دخول رمضان في شريط العدّادات دائماً"
              checked={settings.autoCountdownRamadan}
              onChange={(v) => onUpdateSettings({ autoCountdownRamadan: v })}
            />
          </div>
        </section>

        {/* SECTION 3: Countdowns & Event Creation Defaults */}
        <section className="space-y-3">
          <h2 className="text-xs font-extrabold text-stone-600 flex items-center gap-1.5">
            <Timer className="w-4 h-4 text-indigo-700" />
            <span>٣. شريط العدّادات وافتراضيات العلامات</span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">ترتيب العدّادات التنازلية</label>
              <select
                value={settings.countdownSortBy}
                onChange={(e) => onUpdateSettings({ countdownSortBy: e.target.value as 'nearest' | 'pinned_first' })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="nearest">الأقرب موعداً أولاً</option>
                <option value="pinned_first">المميزة بنجمة أولاً</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">التصنيف الافتراضي للعلامات الجديدة</label>
              <select
                value={settings.defaultEventCategory}
                onChange={(e) => onUpdateSettings({ defaultEventCategory: e.target.value })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.emoji} {c.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <ToggleRow
              label="إظهار شريط العدّادات"
              desc="الشريط العلوي للعدّ التنازلي للألعاب ورمضان"
              checked={settings.showCountdownStrip}
              onChange={(v) => onUpdateSettings({ showCountdownStrip: v })}
            />
            <ToggleRow
              label="تلوين المربع افتراضياً"
              desc="تلوين خلفية اليوم تلقائياً عند إضافة علامة"
              checked={settings.defaultEventHighlightCell}
              onChange={(v) => onUpdateSettings({ defaultEventHighlightCell: v })}
            />
            <ToggleRow
              label="تأكيد قبل الحذف"
              desc="طلب نقرة تأكيد قبل حذف أي حدث"
              checked={settings.confirmBeforeDeleteEvent}
              onChange={(v) => onUpdateSettings({ confirmBeforeDeleteEvent: v })}
            />
          </div>
        </section>

        {/* SECTION 4: Scratchpad Settings */}
        <section className="space-y-3">
          <h2 className="text-xs font-extrabold text-stone-600 flex items-center gap-1.5">
            <FileText className="w-4 h-4 text-amber-700" />
            <span>٤. المسودة السريعة (Scratchpad)</span>
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">نوع الخط</label>
              <select
                value={settings.scratchpadFontFamily}
                onChange={(e) => onUpdateSettings({ scratchpadFontFamily: e.target.value as MiscSettings['scratchpadFontFamily'] })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="Cairo">Cairo (عصري واضح)</option>
                <option value="Amiri">Amiri (نسخ تراثي)</option>
                <option value="Tajawal">Tajawal (نظيف)</option>
                <option value="Segoe UI">Segoe UI</option>
                <option value="monospace">Monospace (ثابت العرض)</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">
                حجم الخط ({settings.scratchpadFontSize}px)
              </label>
              <input
                type="range"
                min={12}
                max={28}
                step={1}
                value={settings.scratchpadFontSize}
                onChange={(e) => onUpdateSettings({ scratchpadFontSize: Number(e.target.value) })}
                className="w-full accent-stone-900 cursor-pointer"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">
                تباعد الأسطر ({settings.scratchpadLineHeight})
              </label>
              <input
                type="range"
                min={1.3}
                max={2.2}
                step={0.1}
                value={settings.scratchpadLineHeight}
                onChange={(e) => onUpdateSettings({ scratchpadLineHeight: Number(e.target.value) })}
                className="w-full accent-stone-900 cursor-pointer"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">نمط ورق المسودة</label>
              <select
                value={settings.scratchpadPaperTheme}
                onChange={(e) => onUpdateSettings({ scratchpadPaperTheme: e.target.value as MiscSettings['scratchpadPaperTheme'] })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="warm">ورق كريمي دافئ</option>
                <option value="white">أبيض ناصع</option>
                <option value="ruled">دفتر مسطّر</option>
                <option value="dark">وضع ليلي داكن</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">اتجاه الكتابة</label>
              <select
                value={settings.scratchpadDirection}
                onChange={(e) => onUpdateSettings({ scratchpadDirection: e.target.value as 'auto' | 'rtl' | 'ltr' })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="auto">تلقائي حسب لغة السطر</option>
                <option value="rtl">من اليمين لليسار (عربي)</option>
                <option value="ltr">من اليسار لليمين (English)</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">الوضع الافتراضي للمسودات الجديدة</label>
              <select
                value={settings.scratchpadDefaultMode}
                onChange={(e) => onUpdateSettings({ scratchpadDefaultMode: e.target.value as 'text' | 'checklist' })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="text">نص حر سريع</option>
                <option value="checklist">قائمة مهام (Checklist)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <ToggleRow
              label="إظهار أرقام الأسطر"
              desc="عمود ترقيم جانبي للأسطر"
              checked={settings.scratchpadShowLineNumbers}
              onChange={(v) => onUpdateSettings({ scratchpadShowLineNumbers: v })}
            />
            <ToggleRow
              label="التفاف الأسطر الطويلة"
              desc="احتواء النص داخل الصفحة دون تمرير أفقي"
              checked={settings.scratchpadWordWrap}
              onChange={(v) => onUpdateSettings({ scratchpadWordWrap: v })}
            />
            <ToggleRow
              label="التدقيق الإملائي"
              desc="تفعيل تصحيح المتصفح أثناء الكتابة"
              checked={settings.scratchpadSpellcheck}
              onChange={(v) => onUpdateSettings({ scratchpadSpellcheck: v })}
            />
            <ToggleRow
              label="شريط الإحصائيات"
              desc="عدد الكلمات والأسطر والأحرف أسفل المسودة"
              checked={settings.scratchpadShowStatsBar}
              onChange={(v) => onUpdateSettings({ scratchpadShowStatsBar: v })}
            />
            <ToggleRow
              label="استخراج الروابط تلقائياً"
              desc="عرض شريط جانبي بكل الروابط المكتوبة لفتحها فوراً"
              checked={settings.scratchpadDetectLinksPanel}
              onChange={(v) => onUpdateSettings({ scratchpadDetectLinksPanel: v })}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">خلفية لوحات الرسم الجديدة</label>
              <select
                value={settings.drawingDefaultBg}
                onChange={(e) => onUpdateSettings({ drawingDefaultBg: e.target.value as MiscDrawingBg })}
                className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                <option value="dots">نقاط (Excalidraw)</option>
                <option value="warm">ورق كريمي دافئ</option>
                <option value="white">ورق أبيض</option>
                <option value="grid">شبكة مربعات</option>
                <option value="ruled">دفتر مسطّر</option>
                <option value="dark">سبورة داكنة</option>
              </select>
            </div>

            <div className="p-3.5 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-1.5">
              <label className="text-xs font-extrabold text-stone-900 block">
                سُمك القلم الافتراضي ({settings.drawingDefaultStrokeWidth}px)
              </label>
              <input
                type="range"
                min={1}
                max={16}
                step={1}
                value={settings.drawingDefaultStrokeWidth}
                onChange={(e) => onUpdateSettings({ drawingDefaultStrokeWidth: Number(e.target.value) })}
                className="w-full accent-stone-900 cursor-pointer"
              />
            </div>
          </div>
        </section>

        {/* SECTION 5: Custom Categories Editor */}
        <section className="space-y-3">
          <h2 className="text-xs font-extrabold text-stone-600 flex items-center gap-1.5">
            <Tag className="w-4 h-4 text-rose-700" />
            <span>٥. تصنيفات التقويم المخصصة</span>
          </h2>

          <div className="p-4 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] space-y-3">
            <div className="flex flex-wrap gap-2">
              {categories.map((cat) => {
                const pal = MISC_COLOR_STYLES[cat.color] || MISC_COLOR_STYLES.stone;
                return (
                  <div
                    key={cat.id}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 ${pal.pill}`}
                  >
                    <span>{cat.emoji}</span>
                    <span>{cat.label}</span>
                    {categories.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          onChangeCategories(
                            categories.filter((c) => c.id !== cat.id),
                            `تم حذف تصنيف «${cat.label}»`
                          )
                        }
                        title="حذف التصنيف"
                        className="opacity-60 hover:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <form onSubmit={handleAddCategory} className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#DCD3C2]">
              <input
                type="text"
                value={newCatEmoji}
                onChange={(e) => setNewCatEmoji(e.target.value)}
                className="w-12 h-8 text-center rounded-lg bg-white border border-stone-300 text-sm"
                title="رمز التصنيف"
              />
              <input
                type="text"
                value={newCatLabel}
                onChange={(e) => setNewCatLabel(e.target.value)}
                placeholder="تصنيف جديد (مثلاً: أفلام / أجهزة)..."
                className="flex-1 min-w-[160px] h-8 px-3 rounded-lg bg-white border border-stone-300 text-xs"
              />
              <select
                value={newCatColor}
                onChange={(e) => setNewCatColor(e.target.value as MiscEventColor)}
                className="h-8 px-2 rounded-lg bg-white border border-stone-300 text-xs font-semibold"
              >
                {(Object.keys(MISC_COLOR_STYLES) as MiscEventColor[]).map((c) => (
                  <option key={c} value={c}>
                    {MISC_COLOR_STYLES[c].label}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="h-8 px-3 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة تصنيف</span>
              </button>
            </form>
          </div>
        </section>

        {/* SECTION 6: Backup & Export */}
        <section className="space-y-3">
          <h2 className="text-xs font-extrabold text-stone-600 flex items-center gap-1.5">
            <Sliders className="w-4 h-4 text-stone-700" />
            <span>٦. النسخ الاحتياطي وتصدير التقويم</span>
          </h2>
          <div className="p-4 rounded-xl bg-[#EFEAE0] border border-[#DDD4C4] flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleExportIcs(events)}
              className="h-9 px-3.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-xs font-bold text-stone-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-emerald-700" />
              <span>تصدير التقويم (.ics)</span>
            </button>

            <button
              type="button"
              onClick={handleExportJson}
              className="h-9 px-3.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-xs font-bold text-stone-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-amber-700" />
              <span>تصدير بيانات Misc (.json)</span>
            </button>

            <label className="h-9 px-3.5 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-xs font-bold text-stone-800 inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-sky-700" />
              <span>استيراد JSON</span>
              <input type="file" accept=".json,application/json" onChange={(e) => void handleImportJsonFile(e)} className="hidden" />
            </label>

            <span className="text-[11px] text-stone-600 mr-auto">
              إجمالي الأحداث: <strong>{events.length}</strong> • المسودات: <strong>{store.pads.length}</strong> • لوحات الرسم: <strong>{store.drawings.length}</strong>
            </span>
          </div>
          {JSON.stringify(settings) !== JSON.stringify(DEFAULT_MISC_SETTINGS) && (
            <p className="text-[11px] text-stone-500">
              يتم حفظ جميع تعديلات الإعدادات تلقائياً ومضغوطة في قاعدة البيانات.
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
