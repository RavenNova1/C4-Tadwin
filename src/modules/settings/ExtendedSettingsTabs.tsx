import React, { useRef, useState } from 'react';
import { AiDiagnosticsReport, AiProviderType, AiSettings, AppSettings } from '../../types';
import {
  Film,
  BookOpenCheck,
  Layers,
  Keyboard,
  FileJson,
  Upload,
  Download,
  Check,
  AlertCircle,
  Volume2,
  Image as ImageIcon,
  Bookmark,
  FileOutput,
  Sparkles,
  RefreshCw,
  Activity,
  Server,
  BookOpen,
} from 'lucide-react';
import {
  DEFAULT_MAIN_TAB_ORDER,
  VALID_MEDIA_SKIP_SECONDS,
  VALID_MEDIA_SPEEDS,
  parseImportedSettingsJson,
  serializeSettingsForExport,
} from '../../utils/settingsHelpers';
import {
  AI_PERSONA_PRESETS,
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_SETTINGS,
  getDefaultEndpointForProvider,
  sanitizeAiSettings,
} from '../../utils/aiHelpers';
import { aiService } from '../../services/aiService';
import { downloadFile } from '../../utils/exporter';
import { SCHOLARLY_BUBBLE_INK_COLORS } from '../../components/editor/EditorToolbar';
import {
  DEFAULT_QUICK_INK_COLOR,
  DEFAULT_QUICK_INK_SHORTCUT,
  normalizeShortcutSpec,
  sanitizeHexColor,
  shortcutFromKeyboardEvent,
} from '../../utils/editorHelpers';

interface TabProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

export const MediaImagesSettingsTab: React.FC<TabProps> = ({ settings, onUpdateSettings }) => {
  const currentSpeed = settings.defaultMediaSpeed ?? 1;
  const currentSkip = settings.mediaSkipSeconds ?? 5;
  const currentVideoWidth = settings.defaultVideoWidth ?? 'full';
  const currentImageWidth = settings.defaultImageWidth ?? 'full';

  return (
    <div className="space-y-6" data-testid="settings-section-media-images">
      <div className="border-b border-[#D5CEC2] pb-3">
        <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
          <Film className="w-4 h-4 text-stone-600" />
          <span>7. إعدادات الصوت والفيديو والصور (Media &amp; Images)</span>
        </h2>
        <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
          تحكم كامل في سرعة التشغيل الافتراضية، مدة القفز بالثواني، التكرار (Loop / A→B)، عرض الفيديو والصور، وشريط المصدر الرمادي.
        </p>
      </div>

      {/* Playback Speed & Skip Interval */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-stone-600" />
              <span>سرعة التشغيل الافتراضية للصوت والفيديو</span>
            </span>
            <span className="text-stone-600 font-mono text-[13px] font-semibold" dir="ltr">
              {currentSpeed}x
            </span>
          </div>
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5" dir="ltr">
            {VALID_MEDIA_SPEEDS.map((spd) => (
              <button
                key={spd}
                id={`setting-media-speed-${String(spd).replace('.', '_')}`}
                type="button"
                onClick={() => onUpdateSettings({ defaultMediaSpeed: spd })}
                className={`py-2 px-1.5 rounded-lg text-xs font-mono font-bold border transition cursor-pointer ${
                  currentSpeed === spd
                    ? 'bg-stone-900 text-white border-stone-900 shadow-2xs'
                    : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-700 hover:text-stone-900 hover:border-[#CFC8BB]'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
          <p className="text-xs text-stone-600">
            تُطبّق تلقائياً على مشغلات MP3 و MP4 مع إمكانية تغيير السرعة لكل مقطع على حدة.
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold text-stone-900">
              مدة القفز عند التقديم والترجيع (-/+ ثوانٍ)
            </span>
            <span className="text-stone-600 font-mono text-[13px] font-semibold">
              {currentSkip} ثوانٍ
            </span>
          </div>
          <div className="grid grid-cols-5 gap-1.5" dir="ltr">
            {VALID_MEDIA_SKIP_SECONDS.map((sec) => (
              <button
                key={sec}
                id={`setting-media-skip-${sec}`}
                type="button"
                onClick={() => onUpdateSettings({ mediaSkipSeconds: sec })}
                className={`py-2 px-2 rounded-lg text-xs font-mono font-bold border transition cursor-pointer ${
                  currentSkip === sec
                    ? 'bg-stone-900 text-white border-stone-900 shadow-2xs'
                    : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-700 hover:text-stone-900 hover:border-[#CFC8BB]'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>
          <p className="text-xs text-stone-600">
            يُغيّر أزرار التقديم والترجيع فوراً داخل جميع مشغلات الصوت والفيديو (-{currentSkip} / +{currentSkip}).
          </p>
        </div>
      </div>

      {/* Default Width Presets for Video & Images */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
          <span className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5 text-stone-600" />
            <span>العرض الافتراضي لمشغّل الفيديو (MP4)</span>
          </span>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'sm', label: 'صغير', desc: '460px' },
                { id: 'md', label: 'متوسط', desc: '680px' },
                { id: 'full', label: 'كامل', desc: '100%' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateSettings({ defaultVideoWidth: opt.id })}
                className={`p-2.5 rounded-xl border text-center transition cursor-pointer ${
                  currentVideoWidth === opt.id
                    ? 'bg-stone-900 border-stone-900 text-white'
                    : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-600 hover:text-stone-900'
                }`}
              >
                <span className="text-[13px] font-semibold block">{opt.label}</span>
                <span className="text-xs font-mono text-stone-600">{opt.desc}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
          <span className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-emerald-700" />
            <span>العرض الافتراضي للصور المرفقة</span>
          </span>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'sm', label: 'صغير', desc: '340px' },
                { id: 'md', label: 'متوسط', desc: '540px' },
                { id: 'full', label: 'كامل', desc: '100%' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onUpdateSettings({ defaultImageWidth: opt.id })}
                className={`p-2.5 rounded-xl border text-center transition cursor-pointer ${
                  currentImageWidth === opt.id
                    ? 'bg-stone-900 border-stone-900 text-white'
                    : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-600 hover:text-stone-900'
                }`}
              >
                <span className="text-[13px] font-semibold block">{opt.label}</span>
                <span className="text-xs font-mono text-stone-600">{opt.desc}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Media Toggles */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer">
          <div>
            <span className="text-sm font-bold text-stone-900 block">
              إظهار شريط المصدر الرمادي الصغير أسفل الصور والوسائط
            </span>
            <span className="text-xs text-stone-600 block mt-0.5">
              يتيح كتابة مصدر الصورة أو المقطع الصوتي/المرئي بخط هادئ أسفلها (بدون حاشية)
            </span>
          </div>
          <input
            id="toggle-show-media-source-bar"
            type="checkbox"
            checked={settings.showMediaSourceBar !== false}
            onChange={(e) => onUpdateSettings({ showMediaSourceBar: e.target.checked })}
            className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
          />
        </label>

        <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer">
          <div>
            <span className="text-sm font-bold text-stone-900 block">
              تفعيل التكرار الكامل (Loop) تلقائياً للوسائط الجديدة
            </span>
            <span className="text-xs text-stone-600 block mt-0.5">
              عند إدراج ملف صوتي MP3 أو فيديو MP4 جديد يُضبط خيار التكرار على الوضع النشط
            </span>
          </div>
          <input
            id="toggle-media-default-loop"
            type="checkbox"
            checked={Boolean(settings.mediaDefaultLoop)}
            onChange={(e) => onUpdateSettings({ mediaDefaultLoop: e.target.checked })}
            className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
          />
        </label>

        <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer md:col-span-2">
          <div>
            <span className="text-sm font-bold text-stone-900 block">
              فتح لوحة التكرار المقطعي (A→B) والعلامات الزمنية تلقائياً
            </span>
            <span className="text-xs text-stone-600 block mt-0.5">
              مفيد لمراجعة المتون الصوتية أو تكرار مقاطع محددة من ثانية إلى ثانية دون الحاجة لفتح القائمة في كل مرة
            </span>
          </div>
          <input
            id="toggle-auto-expand-media-tray"
            type="checkbox"
            checked={Boolean(settings.autoExpandMediaAdvancedTray)}
            onChange={(e) => onUpdateSettings({ autoExpandMediaAdvancedTray: e.target.checked })}
            className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
          />
        </label>

        {/* Default PDF Viewer Mode */}
        <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3 md:col-span-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <span className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-rose-700" />
                <span>الوضع الافتراضي لفتح ملفات PDF المربوطة داخل المسائل</span>
              </span>
              <span className="text-xs text-stone-600 block mt-0.5">
                اختر بين القارئ المدمج داخل التطبيق (مع العرض المجاور للكتابة) أو برنامج PDF الافتراضي في ويندوز — ويمكنك التبديل لكل بطاقة على حدة.
              </span>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              id="setting-pdf-mode-in-app"
              type="button"
              onClick={() => onUpdateSettings({ defaultPdfOpenMode: 'in-app' })}
              className={`py-2.5 px-3 rounded-lg text-[13px] font-semibold border text-right transition cursor-pointer ${
                (settings.defaultPdfOpenMode ?? 'in-app') === 'in-app'
                  ? 'bg-stone-900 text-white border-stone-900 shadow-2xs'
                  : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-700 hover:text-stone-900 hover:border-[#CFC8BB]'
              }`}
            >
              العارض المدمج داخل التطبيق (Split View / نافذة)
            </button>
            <button
              id="setting-pdf-mode-external"
              type="button"
              onClick={() => onUpdateSettings({ defaultPdfOpenMode: 'external' })}
              className={`py-2.5 px-3 rounded-lg text-[13px] font-semibold border text-right transition cursor-pointer ${
                settings.defaultPdfOpenMode === 'external'
                  ? 'bg-stone-900 text-white border-stone-900 shadow-2xs'
                  : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-700 hover:text-stone-900 hover:border-[#CFC8BB]'
              }`}
            >
              البرنامج الافتراضي في ويندوز (Adobe / Edge)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const EditorReadingSettingsTab: React.FC<TabProps> = ({ settings, onUpdateSettings }) => {
  const defaultView = settings.defaultReadingViewMode ?? 'document';
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const quickInkColor = sanitizeHexColor(settings.quickInkColor, DEFAULT_QUICK_INK_COLOR);
  const quickInkShortcut = normalizeShortcutSpec(
    settings.quickInkShortcut,
    DEFAULT_QUICK_INK_SHORTCUT
  );

  const items: {
    id: string;
    key: keyof AppSettings;
    label: string;
    desc: string;
    defaultTrue: boolean;
  }[] = [
    {
      id: 'toggle-enable-notion-blocks',
      key: 'enableNotionBlocks',
      label: 'تفعيل وضع الكتل التفاعلي على هامش المحرر (نمط Notion: ⋮⋮ و +)',
      desc: 'يُظهر مقابض (+) و(⋮⋮) بجانب كل فقرة أو عنوان أو جدول لسحبها وترتيبها أو تحويلها وتكرارها. يمكنك إيقافه في أي لحظة للعودة إلى الشكل الكلاسيكي تماماً',
      defaultTrue: true,
    },
    {
      id: 'toggle-footnote-hover-preview',
      key: 'enableFootnoteHoverPreview',
      label: 'بطاقة المعاينة العائمة للحواشي العلمية عند التمرير على [1]',
      desc: 'عند إيقافها لن تظهر البطاقة المنبثقة عند مرور الفأرة، وتبقى الحاشية قابلة للفتح بالنقر',
      defaultTrue: true,
    },
    {
      id: 'toggle-show-word-count',
      key: 'showWordCount',
      label: 'إظهار عدّاد الكلمات في شريط أدوات المحرر',
      desc: 'يعرض إجمالي عدد كلمات المسألة الحالية بشكل فوري في الشريط العلوي',
      defaultTrue: true,
    },
    {
      id: 'toggle-show-reading-time',
      key: 'showReadingTimeEstimate',
      label: 'إظهار الوقت التقديري للقراءة (~دقائق) في الشريط',
      desc: 'يحسب مدة القراءة التقريبية للمسألة بمعدل 180 كلمة عربية في الدقيقة',
      defaultTrue: false,
    },
    {
      id: 'toggle-show-line-move-arrows',
      key: 'showLineMoveArrows',
      label: 'إظهار أزرار تحريك السطر للأعلى والأسفل (↑ ↓) في الشريط',
      desc: 'يمكنك إخفاؤها لتبسيط الشريط والاستمرار في استخدام الاختصار (Alt+↑ / Alt+↓)',
      defaultTrue: true,
    },
    {
      id: 'toggle-new-toggle-open',
      key: 'newToggleDefaultOpen',
      label: 'فتح القوائم المطوية الجديدة (/toggle) تلقائياً عند الإدراج',
      desc: 'عند إيقافها تُدرج القائمة المطوية الجديدة مغلقة لتبقى الورقة مرتبة ومختصرة',
      defaultTrue: true,
    },
    {
      id: 'toggle-toggles-collapsed-on-load',
      key: 'togglesStartCollapsedOnLoad',
      label: 'طي جميع القوائم المطوية تلقائياً عند فتح المسألة',
      desc: 'يعرض المسائل الطويلة كفهرس مطوي منظم عند الفتح مع بقاء الحفظ التلقائي سليماً',
      defaultTrue: false,
    },
    {
      id: 'toggle-notion-handles-always-visible',
      key: 'notionHandlesAlwaysVisible',
      label: 'إظهار مقابض الكتل (+ و ⋮⋮) باستمرار على الفقرة النشطة',
      desc: 'يُبقي أزرار الإدراج والتحريك ظاهرة بوضوح دون انتظار تمرير الفأرة على السطر',
      defaultTrue: false,
    },
    {
      id: 'toggle-enable-spellcheck',
      key: 'enableSpellcheck',
      label: 'تفعيل التدقيق الإملائي للمتصفح داخل المحرر (Spellcheck)',
      desc: 'يُظهر خطوطاً حمراء تحت الأخطاء الإملائية (قد يُفضّل إيقافها مع المتون التراثية المشكولة)',
      defaultTrue: false,
    },
    {
      id: 'toggle-confirm-before-delete',
      key: 'confirmBeforeDelete',
      label: 'طلب تأكيد قبل نقل المسألة إلى سلة المهملات',
      desc: 'يمنع الحذف غير المقصود بعرض رسالة تأكيد مصغّرة قبل النقل للمهملات',
      defaultTrue: true,
    },
  ];

  return (
    <div className="space-y-6" data-testid="settings-section-editor-reading">
      <div className="border-b border-[#D5CEC2] pb-3">
        <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
          <BookOpenCheck className="w-4 h-4 text-stone-600" />
          <span>8. سلوك المحرر والحواشي والقراءة (Editor &amp; Reading)</span>
        </h2>
        <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
          خصّص تجربة الكتابة والقراءة ومعاينة الحواشي والقوائم المطوية ووضع العرض الافتراضي.
        </p>
      </div>

      {/* Default Reading Layout Mode */}
      <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
        <span className="text-sm font-bold text-stone-900 block">
          وضع العرض الافتراضي للمسألة عند الفتح
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[
            {
              id: 'document' as const,
              label: 'عرض المستند المتصل (Document)',
              desc: 'الورقة الكاملة المعتادة للتحرير المتواصل والكتابة المريحة',
            },
            {
              id: 'grid' as const,
              label: 'عرض شبكة البطاقات (Grid Cards)',
              desc: 'تقسيم الفصول والمباحث في بطاقات متجاوبة للاستعراض السريع',
            },
          ].map((mode) => (
            <button
              key={mode.id}
              id={`setting-reading-mode-${mode.id}`}
              type="button"
              onClick={() => onUpdateSettings({ defaultReadingViewMode: mode.id })}
              className={`p-3.5 rounded-xl border text-right transition cursor-pointer ${
                defaultView === mode.id
                  ? 'bg-[#E3DDD2] border-stone-900 text-stone-900'
                  : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-700 hover:border-[#CFC8BB]'
              }`}
            >
              <div className="text-sm font-bold">{mode.label}</div>
              <div className="text-xs text-stone-600 mt-1">{mode.desc}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Nested Toggle Indentation */}
      <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
        <span className="text-sm font-bold text-stone-900 block">
          مسافة الإزاحة للمطويات المتداخلة (Toggle Indentation)
        </span>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[
            {
              id: 'normal' as const,
              label: 'قياسي مريح (الشكل الافتراضي)',
              desc: 'يحافظ على الإزاحة الكلاسيكية الواضحة بين المستويات المتداخلة',
            },
            {
              id: 'compact' as const,
              label: 'مضغوط للمطويات العميقة (Compact)',
              desc: 'يقلص المسافة الجانبية داخل المطويات لتوسيع مساحة الكتابة في التداخلات المتعددة',
            },
          ].map((opt) => (
            <button
              key={opt.id}
              id={`setting-toggle-indent-${opt.id}`}
              type="button"
              onClick={() => onUpdateSettings({ toggleIndentDensity: opt.id })}
              className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                (settings.toggleIndentDensity ?? 'normal') === opt.id
                  ? 'bg-[#E3DDD2] border-stone-900 text-stone-900'
                  : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-700 hover:border-[#CFC8BB]'
              }`}
            >
              <div className="text-sm font-bold">{opt.label}</div>
              <div className="text-xs text-stone-600 mt-0.5">{opt.desc}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Quick Ink Color & Shortcut Card */}
      <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-sm font-bold text-stone-900 block">
              اختصار التلوين السريع للنص المحدد (Quick Ink Shortcut)
            </span>
            <span className="text-xs text-stone-600 block mt-0.5">
              ظلّل أي سطر أو عبارة في المحرر واضغط الاختصار (أو زر النقطة الملوّنة) لتلوينها فوراً باللون المختار.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="settings-quick-ink-shortcut-btn"
              data-shortcut-recorder={recordingShortcut ? 'true' : undefined}
              onClick={() => setRecordingShortcut(true)}
              onBlur={() => setRecordingShortcut(false)}
              onKeyDown={(e) => {
                if (!recordingShortcut) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.key === 'Escape') {
                  setRecordingShortcut(false);
                  return;
                }
                const captured = shortcutFromKeyboardEvent(e);
                if (captured) {
                  onUpdateSettings({ quickInkShortcut: captured });
                  setRecordingShortcut(false);
                }
              }}
              dir="ltr"
              className={`px-3 py-1.5 rounded-lg font-mono text-[13px] font-semibold border transition-colors cursor-pointer ${
                recordingShortcut
                  ? 'bg-stone-900 border-stone-900 text-white animate-pulse'
                  : 'bg-[#F5F2EB] border-[#CFC8BB] text-stone-700 hover:border-stone-400'
              }`}
            >
              {recordingShortcut ? 'اضغط الاختصار الآن...' : quickInkShortcut}
            </button>
            {quickInkShortcut !== DEFAULT_QUICK_INK_SHORTCUT && (
              <button
                type="button"
                onClick={() => onUpdateSettings({ quickInkShortcut: DEFAULT_QUICK_INK_SHORTCUT })}
                className="px-2.5 py-1.5 rounded-lg bg-[#F5F2EB] border border-[#CFC8BB] text-xs text-stone-700 hover:text-stone-900 cursor-pointer"
              >
                افتراضي (Alt+C)
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {SCHOLARLY_BUBBLE_INK_COLORS.map((swatch) => {
            const isSelected = quickInkColor.toLowerCase() === swatch.color.toLowerCase();
            return (
              <button
                key={swatch.color}
                type="button"
                title={swatch.name}
                aria-label={swatch.name}
                onClick={() => onUpdateSettings({ quickInkColor: swatch.color })}
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-transform hover:scale-110 cursor-pointer ${
                  isSelected
                    ? 'ring-2 ring-stone-900 ring-offset-2 ring-offset-[#FAF9F6] scale-105'
                    : 'ring-1 ring-white/15'
                }`}
                style={{ backgroundColor: swatch.color }}
              >
                {isSelected && <Check size={13} className="text-stone-900 drop-shadow" />}
              </button>
            );
          })}
          <label className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#F5F2EB] border border-[#CFC8BB] cursor-pointer mr-1">
            <input
              type="color"
              value={quickInkColor}
              onChange={(e) => onUpdateSettings({ quickInkColor: e.target.value.toUpperCase() })}
              aria-label="اختيار لون مخصص لاختصار التلوين"
              className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent p-0"
            />
            <span dir="ltr" className="text-xs font-mono text-stone-700">
              {quickInkColor}
            </span>
          </label>
        </div>
      </div>

      {/* Behavior Toggles */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {items.map((item) => {
          const isChecked = item.defaultTrue
            ? settings[item.key] !== false
            : Boolean(settings[item.key]);
          return (
            <label
              key={item.id}
              className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer"
            >
              <div>
                <span className="text-sm font-bold text-stone-900 block">{item.label}</span>
                <span className="text-xs text-stone-600 block mt-0.5">{item.desc}</span>
              </div>
              <input
                id={item.id}
                type="checkbox"
                checked={isChecked}
                onChange={(e) => onUpdateSettings({ [item.key]: e.target.checked })}
                className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
              />
            </label>
          );
        })}
      </div>
    </div>
  );
};

export const ModulesExportSettingsTab: React.FC<TabProps> = ({ settings, onUpdateSettings }) => {
  const quickInkShortcut = normalizeShortcutSpec(
    settings.quickInkShortcut,
    DEFAULT_QUICK_INK_SHORTCUT
  );
  const shortcuts = [
    { keys: quickInkShortcut, desc: 'تلوين السطر أو النص المحدد فوراً باللون المختار للتلوين السريع' },
    { keys: 'Ctrl + K', desc: 'فتح نافذة البحث الشامل السريع في كافة المسائل والأقسام' },
    { keys: 'Ctrl + S', desc: 'حفظ فوري للمسألة الحالية في الخزانة المحلية' },
    { keys: 'Ctrl + F', desc: 'فتح شريط البحث والاستبدال داخل نص المسألة الحالية' },
    { keys: 'Ctrl + Alt + F', desc: 'إدراج حاشية وهامش علمي [1] عند موضع المؤشر' },
    { keys: 'Alt + ↑ / ↓', desc: 'تحريك السطر أو الفقرة الحالية للأعلى أو للأسفل' },
    { keys: '/ أو \\', desc: 'فتح قائمة الأوامر السريعة بالعربية والإنجليزية (مثل \\آية، \\تاريخ، \\قائمة، \\فائدة)' },
    { keys: 'Esc', desc: 'الخروج السريع من وضع القراءة المريحة أو إغلاق القوائم المنبثقة' },
  ];

  return (
    <div className="space-y-6" data-testid="settings-section-modules-export">
      <div className="border-b border-[#D5CEC2] pb-3">
        <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
          <Layers className="w-4 h-4 text-emerald-700" />
          <span>9. الأقسام العلوية وتفضيلات التصدير والاختصارات</span>
        </h2>
        <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
          اختر الأقسام التي تظهر في الشريط العلوي للبرنامج واضبط خيارات التصدير الافتراضية وتعرّف على اختصارات لوحة المفاتيح.
        </p>
      </div>

      {/* Header Modules Visibility */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-emerald-700 flex items-center gap-1.5">
          <Bookmark className="w-3.5 h-3.5" />
          <span>أقسام وأزرار الشريط العلوي للتطبيق</span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* Master AI Assistant Toggle (Disabled by default) */}
          <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#CFC8BB] hover:border-stone-300 flex items-start justify-between gap-3 cursor-pointer md:col-span-2">
            <div>
              <span className="text-sm font-bold text-stone-900 flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-stone-600" />
                <span>تفعيل المساعد العلمي الذكي (AI Assistant)</span>
                <span
                  className={`text-xs px-2 py-0.5 rounded-full font-bold ${
                    settings.ai?.enabled === true
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-[#E3DDD2] text-stone-600 border border-[#CFC8BB]'
                  }`}
                >
                  {settings.ai?.enabled === true ? 'مفعّل' : 'معطّل'}
                </span>
              </span>
              <span className="text-xs text-stone-600 block mt-1">
                عند تعطيله يُخفى زر ولوحة المساعد العلمي بالكامل من المحرر. يمكنك تفعيله أو تعطيله في أي وقت وتُحفظ حالتك تلقائياً.
              </span>
            </div>
            <input
              id="toggle-module-ai-assistant"
              type="checkbox"
              checked={settings.ai?.enabled === true}
              onChange={(e) => {
                const nextAi = sanitizeAiSettings(
                  { ...(settings.ai || DEFAULT_AI_SETTINGS), enabled: e.target.checked },
                  DEFAULT_AI_SETTINGS
                );
                onUpdateSettings({ ai: nextAi });
              }}
              className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
            />
          </label>

          {[
            {
              id: 'toggle-module-graph',
              key: 'showGraphTab' as const,
              label: 'إظهار زر "خريطة المعرفة" بجوار الأبواب والمجلدات',
              desc: 'عرض زر الشبكة التفاعلية للعلاقات بين المسائل والمجلدات والوسوم داخل الشريط الجانبي',
            },
            {
              id: 'toggle-module-hadith',
              key: 'showHadithTab' as const,
              label: 'إظهار تبويب "الحديث والتخريج" (الكتب التسعة والأسانيد)',
              desc: 'محرك بحث فوري في الكتب التسعة مع سلاسل الإسناد ومراتب الرواة والتخريج عبر قاعدة hadith.db المستقلة',
            },
            {
              id: 'toggle-module-quran',
              key: 'showQuranTab' as const,
              label: 'إظهار تبويب "تدبر القرآن" (١١٤ سورة + محرر التدبر)',
              desc: 'تصفح المصحف الشريف كاملاً بدون اتصال وتدوين الفوائد والتدبر بجانب كل سورة',
            },
            {
              id: 'toggle-module-tilawa',
              key: 'showTilawaTab' as const,
              label: 'إظهار تبويب "تلاوة" (الخط الزمني لمقاطع الحفظ ودمج القرّاء)',
              desc: 'حفظ المقاطع المختارة على خط زمني لكل سورة ودمج القراء وتشغيلها مع ضغط Opus 16kbps خارج القاعدة',
            },
            {
              id: 'toggle-module-sahabah',
              key: 'showSahabahTab' as const,
              label: 'إظهار تبويب "حافظ الصحابة" (الاختبار والمراجعة)',
              desc: 'إخفاؤه يركّز الشريط العلوي على جامع المسائل فقط دون حذف بياناتك',
            },
            {
              id: 'toggle-module-bookmarks',
              key: 'showBookmarksTab' as const,
              label: 'إظهار تبويب "المكتبة والفواصل"',
              desc: 'إدارة الروابط والفواصل المرجعية المحفوظة في الخزانة',
            },
            {
              id: 'toggle-module-vibevault',
              key: 'showVibeVaultTab' as const,
              label: 'إظهار تبويب "VibeVault" (إدارة نسخ الأكواد والمقتطفات)',
              desc: 'مساحة تتبع إصدارات الأكواد ومقارنة الفروقات وحفظ المقتطفات داخل aljami.db',
            },
            {
              id: 'toggle-module-misc',
              key: 'showMiscTab' as const,
              label: 'إظهار تبويب "Misc" (التقويم المزدوج والمسودة السريعة)',
              desc: 'تقويم هجري/ميلادي بعلامات وعدّادات للمناسبات والألعاب ومسودة سريعة بإعدادات شاملة',
            },
          ].map((mod) => (
            <label
              key={mod.id}
              className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer"
            >
              <div>
                <span className="text-sm font-bold text-stone-900 block">{mod.label}</span>
                <span className="text-xs text-stone-600 block mt-0.5">{mod.desc}</span>
              </div>
              <input
                id={mod.id}
                type="checkbox"
                checked={settings[mod.key] !== false}
                onChange={(e) => onUpdateSettings({ [mod.key]: e.target.checked })}
                className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
              />
            </label>
          ))}
        </div>

        {/* Reset Main Header Tab Order */}
        <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-sm font-bold text-stone-900 block">
              ترتيب تبويبات الشريط العلوي (السحب والإفلات)
            </span>
            <span className="text-xs text-stone-600 block mt-0.5">
              يمكنك سحب وإفلات أي تبويب رئيسي في الشريط العلوي مباشرة لإعادة ترتيبه، أو استعادة الترتيب الافتراضي هنا.
            </span>
          </div>
          <button
            id="reset-main-tab-order-btn"
            type="button"
            onClick={() => onUpdateSettings({ mainTabOrder: [...DEFAULT_MAIN_TAB_ORDER] })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E3DDD2] hover:bg-[#DAD3C6] border border-[#CFC8BB] text-stone-800 text-[13px] font-semibold transition cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 text-stone-600" />
            <span>إعادة ترتيب التبويبات الافتراضي</span>
          </button>
        </div>
      </div>

      {/* Export Defaults */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-stone-600 flex items-center gap-1.5">
          <FileOutput className="w-3.5 h-3.5" />
          <span>التفضيلات الافتراضية عند تصدير المسألة (PDF / Word / HTML / Markdown)</span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-sm font-bold text-stone-900 block">
                تضمين فهرس الفصول والعناوين (Table of Contents)
              </span>
              <span className="text-xs text-stone-600 block mt-0.5">
                إدراج جدول محتويات تفاعلي بالروابط السريعة في أعلى الملفات المصدّرة
              </span>
            </div>
            <input
              id="toggle-export-include-toc"
              type="checkbox"
              checked={settings.exportIncludeToc !== false}
              onChange={(e) => onUpdateSettings({ exportIncludeToc: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
            />
          </label>

          <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-sm font-bold text-stone-900 block">
                تضمين قسم الهوامش والحواشي العلمية في نهاية الملف
              </span>
              <span className="text-xs text-stone-600 block mt-0.5">
                جمع كافة الحواشي المرقمة [1]، [2]... وترتيبها تلقائياً في ذيل المستند المصدّر
              </span>
            </div>
            <input
              id="toggle-export-include-footnotes"
              type="checkbox"
              checked={settings.exportIncludeFootnotes !== false}
              onChange={(e) => onUpdateSettings({ exportIncludeFootnotes: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
            />
          </label>

          <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-sm font-bold text-stone-900 block">
                إدراج ترويسة البسملة (﷽ — بسم الله الرحمن الرحيم)
              </span>
              <span className="text-xs text-stone-600 block mt-0.5">
                تُضاف في صدر التصدير عند التفعيل (معطّلة افتراضياً)
              </span>
            </div>
            <input
              id="toggle-export-bismillah"
              type="checkbox"
              checked={Boolean(settings.exportShowBismillahHeader)}
              onChange={(e) => onUpdateSettings({ exportShowBismillahHeader: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
            />
          </label>

          <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
            <span className="text-sm font-bold text-stone-900 block">
              مقاس صفحة التصدير (PDF Page Size)
            </span>
            <select
              id="select-export-page-size"
              value={settings.exportPageSize ?? 'a4'}
              onChange={(e) =>
                onUpdateSettings({ exportPageSize: e.target.value as AppSettings['exportPageSize'] })
              }
              className="w-full bg-[#F5F2EB] border border-[#CFC8BB] rounded-lg px-3 py-1.5 text-xs text-stone-900 focus:outline-none focus:border-stone-400"
            >
              <option value="a4">A4 قياسي (210 × 297 مم — افتراضي)</option>
              <option value="b5">B5 مقاس الكتب التراثية (176 × 250 مم)</option>
              <option value="letter">Letter (215.9 × 279.4 مم)</option>
            </select>
          </div>

          <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
            <span className="text-sm font-bold text-stone-900 block">
              خط مستقل للملفات المصدّرة (Export Font)
            </span>
            <select
              id="select-export-font-family"
              value={settings.exportFontFamily ?? ''}
              onChange={(e) => onUpdateSettings({ exportFontFamily: e.target.value })}
              className="w-full bg-[#F5F2EB] border border-[#CFC8BB] rounded-lg px-3 py-1.5 text-xs text-stone-900 focus:outline-none focus:border-stone-400"
            >
              <option value="">نفس خط المحرر الحالي ({settings.fontFamily})</option>
              <option value="Amiri">Amiri (الأميري التراثي)</option>
              <option value="Traditional Arabic">Traditional Arabic (الخط العربي التقليدي)</option>
              <option value="Cairo">Cairo (القاهرة العصري)</option>
              <option value="Noto Naskh Arabic">Noto Naskh Arabic (نوتو نسخ)</option>
              <option value="Scheherazade New">Scheherazade New (شهرزاد)</option>
            </select>
          </div>

          <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
            <span className="text-sm font-bold text-stone-900 block">
              اسم المُعدّ أو الباحث في التصدير (اختياري)
            </span>
            <input
              id="input-export-author-name"
              type="text"
              value={settings.exportAuthorName ?? ''}
              onChange={(e) => onUpdateSettings({ exportAuthorName: e.target.value })}
              placeholder="اتركه فارغاً لعدم الإدراج"
              className="w-full bg-[#F5F2EB] border border-[#CFC8BB] rounded-lg px-3 py-1.5 text-xs text-stone-900 placeholder:text-stone-600 focus:outline-none focus:border-stone-400"
            />
          </div>
        </div>
      </div>

      {/* Hadith Workspace Defaults */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-stone-600 flex items-center gap-1.5">
          <BookOpen className="w-3.5 h-3.5" />
          <span>تفضيلات وحدة الحديث والتخريج (Hadith Defaults)</span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2 md:col-span-2">
            <span className="text-sm font-bold text-stone-900 block">
              نطاق البحث الافتراضي عند فتح وحدة الحديث
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { id: 'all' as const, label: 'السند والمتن معاً (الافتراضي)' },
                { id: 'matn' as const, label: 'المتن النبوي فقط' },
              ].map((s) => (
                <button
                  key={s.id}
                  id={`setting-hadith-scope-${s.id}`}
                  type="button"
                  onClick={() => onUpdateSettings({ hadithDefaultSearchScope: s.id })}
                  className={`py-2 px-3 rounded-lg border text-[13px] font-semibold transition cursor-pointer ${
                    (settings.hadithDefaultSearchScope ?? 'all') === s.id
                      ? 'bg-[#E3DDD2] border-stone-900 text-stone-900'
                      : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-700 hover:border-[#CFC8BB]'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-sm font-bold text-stone-900 block">
                تضمين التخريج والكتاب تلقائياً عند النسخ أو الإدراج
              </span>
              <span className="text-xs text-stone-600 block mt-0.5">
                إرفاق بيانات المصدر والباب عند إدراج الحديث في المسألة
              </span>
            </div>
            <input
              id="toggle-hadith-include-takhreej"
              type="checkbox"
              checked={settings.hadithInsertIncludeTakhreej !== false}
              onChange={(e) => onUpdateSettings({ hadithInsertIncludeTakhreej: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
            />
          </label>

          <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-sm font-bold text-stone-900 block">
                تفعيل مقارنة فروق الألفاظ بين الروايات افتراضياً
              </span>
              <span className="text-xs text-stone-600 block mt-0.5">
                تمييز الزيادات والفروق اللفظية في نافذة التخريج تلقائياً
              </span>
            </div>
            <input
              id="toggle-hadith-compare-diff"
              type="checkbox"
              checked={settings.hadithCompareDiffDefault !== false}
              onChange={(e) => onUpdateSettings({ hadithCompareDiffDefault: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
            />
          </label>
        </div>
      </div>

      {/* Keyboard Shortcuts Guide */}
      <div className="p-4 rounded-2xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-stone-600">
          <Keyboard className="w-4 h-4" />
          <span>دليل اختصارات لوحة المفاتيح السريعة</span>
        </div>
        <div className="divide-y divide-stone-200/80">
          {shortcuts.map((s) => (
            <div key={s.keys} className="py-2.5 flex items-center justify-between gap-4 text-xs">
              <span className="text-stone-700">{s.desc}</span>
              <kbd
                dir="ltr"
                className="px-2.5 py-1 rounded-lg bg-[#F5F2EB] border border-[#CFC8BB] text-stone-700 font-mono text-xs font-bold shrink-0"
              >
                {s.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const SettingsPortabilityCard: React.FC<TabProps> = ({ settings, onUpdateSettings }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const handleExportSettings = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    const json = serializeSettingsForExport(settings);
    downloadFile(`aljami-settings-${dateStamp}.json`, json, 'application/json;charset=utf-8');
    setStatus({ type: 'ok', msg: 'تم تنزيل ملف الإعدادات (.json) بنجاح — يمكنك نقله لأي جهاز آخر.' });
    setTimeout(() => setStatus(null), 4000);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = parseImportedSettingsJson(text, settings);
      if (!result.ok) {
        setStatus({ type: 'err', msg: (result as { ok: false; error: string }).error });
        return;
      }
      onUpdateSettings(result.settings);
      setStatus({
        type: 'ok',
        msg: `تم استيراد وتطبيق ${result.appliedKeys} إعداداً بنجاح.`,
      });
      setTimeout(() => setStatus(null), 4500);
    } catch {
      setStatus({ type: 'err', msg: 'تعذر قراءة ملف الإعدادات المختار.' });
    }
  };

  return (
    <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleImportFile}
        className="hidden"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <FileJson className="w-4 h-4 text-stone-600" />
            <span>نقل إعدادات الواجهة والخطوط بين الأجهزة (JSON)</span>
          </span>
          <p className="text-xs text-stone-600 mt-0.5">
            صدّر تفضيلات الخطوط والمسافات والوسائط كملف خفيف مستقل لاستعادتها فوراً على أي حاسوب آخر.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            id="settings-export-json-btn"
            type="button"
            onClick={handleExportSettings}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-700 text-[13px] font-semibold transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير الإعدادات</span>
          </button>
          <button
            id="settings-import-json-btn"
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E3DDD2] hover:bg-[#DAD3C6] border border-[#CFC8BB] text-stone-800 text-[13px] font-semibold transition cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-emerald-700" />
            <span>استيراد إعدادات</span>
          </button>
        </div>
      </div>

      {status && (
        <div
          className={`flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] font-semibold border ${
            status.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {status.type === 'ok' ? <Check className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
          <span>{status.msg}</span>
        </div>
      )}
    </div>
  );
};

export const AiShamelaSettingsTab: React.FC<TabProps> = ({ settings, onUpdateSettings }) => {
  const aiConfig: AiSettings = sanitizeAiSettings(settings.ai, DEFAULT_AI_SETTINGS);
  const [isRefreshingModels, setIsRefreshingModels] = useState(false);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [modelsFeedback, setModelsFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [diagnostics, setDiagnostics] = useState<AiDiagnosticsReport | null>(null);

  const patchAi = (patch: Partial<AiSettings>) => {
    onUpdateSettings({
      ai: {
        ...aiConfig,
        ...patch,
      },
    });
  };

  const handleProviderChange = (provider: AiProviderType) => {
    patchAi({
      provider,
      endpoint: getDefaultEndpointForProvider(provider),
      selectedModel: '',
      availableModels: [],
    });
    setModelsFeedback(null);
    setDiagnostics(null);
  };

  const handleRefreshModels = async () => {
    setIsRefreshingModels(true);
    setModelsFeedback(null);
    try {
      const res = await aiService.fetchModels(aiConfig.provider, aiConfig.endpoint, aiConfig.apiKey);
      if (res.success && res.models.length > 0) {
        const nextModel = res.models.includes(aiConfig.selectedModel)
          ? aiConfig.selectedModel
          : res.models[0];
        patchAi({
          availableModels: res.models,
          selectedModel: nextModel,
        });
        setModelsFeedback({
          type: 'ok',
          msg: `تم اكتشاف ${res.models.length} نموذجاً متاحاً من الخادم بنجاح.`,
        });
      } else {
        setModelsFeedback({
          type: 'err',
          msg: res.error || 'لم يتم العثور على نماذج محمّلة حالياً على هذا الخادم.',
        });
      }
    } catch {
      setModelsFeedback({
        type: 'err',
        msg: 'تعذر الاتصال بخادم النماذج لجلب القائمة.',
      });
    } finally {
      setIsRefreshingModels(false);
    }
  };

  const handleRunDiagnostics = async () => {
    setIsTestingConnection(true);
    try {
      const report = await aiService.runDiagnostics(aiConfig);
      setDiagnostics(report);
      if (report.detectedModels.length > 0) {
        patchAi({
          availableModels: report.detectedModels,
          selectedModel: aiConfig.selectedModel || report.detectedModels[0],
        });
      }
    } catch {
      setModelsFeedback({
        type: 'err',
        msg: 'تعذر تشغيل فحص الاتصال بخادم المساعد العلمي.',
      });
    } finally {
      setIsTestingConnection(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="settings-section-ai-shamela">
      <div className="border-b border-[#D5CEC2] pb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-stone-600" />
            <span>11. المساعد العلمي المحلي والمكتبة الشاملة (AI &amp; Shamela MCP)</span>
          </h2>
          <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
            ربط محركات الذكاء الاصطناعي المحلية (LM Studio / Ollama) وخادم المكتبة الشاملة (MCP) للتحقيق العلمي المباشر.
          </p>
        </div>

        <label
          className={`flex items-center gap-2.5 px-3.5 py-2 rounded-xl border cursor-pointer transition ${
            aiConfig.enabled
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-[#E9E5DC] border-[#CFC8BB] text-stone-700 hover:border-stone-400'
          }`}
        >
          <input
            id="toggle-ai-assistant-enabled"
            type="checkbox"
            checked={aiConfig.enabled}
            onChange={(e) => patchAi({ enabled: e.target.checked })}
            className="accent-stone-900 w-4 h-4 cursor-pointer"
          />
          <span className="text-sm font-bold">
            {aiConfig.enabled ? 'المساعد العلمي مفعّل' : 'المساعد العلمي معطّل'}
          </span>
        </label>
      </div>

      {!aiConfig.enabled && (
        <div
          data-testid="ai-disabled-banner"
          className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] flex flex-wrap items-center justify-between gap-3"
        >
          <div className="space-y-1">
            <div className="text-sm font-bold text-stone-800">
              المساعد العلمي معطّل حالياً ومخفي من شريط المحرر
            </div>
            <p className="text-xs text-stone-600">
              لتفعيل زر «المساعد العلمي» واللوحة الجانبية في المحرر، اضغط على زر التفعيل. تُحفظ هذه الإعدادات تلقائياً عند إغلاق التطبيق وإعادة فتحه.
            </p>
          </div>
          <button
            type="button"
            onClick={() => patchAi({ enabled: true })}
            className="px-3.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-sm font-bold transition cursor-pointer shrink-0"
          >
            تفعيل المساعد العلمي الآن
          </button>
        </div>
      )}

      {/* Provider Selection */}
      <div className={`grid grid-cols-1 md:grid-cols-2 gap-3 ${!aiConfig.enabled ? 'opacity-55' : ''}`}>
        {(Object.keys(AI_PROVIDER_PRESETS) as AiProviderType[]).map((providerId) => {
          const preset = AI_PROVIDER_PRESETS[providerId];
          const active = aiConfig.provider === providerId;
          return (
            <button
              key={providerId}
              type="button"
              onClick={() => handleProviderChange(providerId)}
              className={`p-3.5 rounded-xl border text-right transition cursor-pointer ${
                active
                  ? 'bg-[#E3DDD2] border-stone-900 text-stone-900'
                  : 'bg-[#E9E5DC] border-[#D5CEC2] text-stone-700 hover:border-[#CFC8BB]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold">{preset.label}</span>
                <span className="text-xs px-2 py-0.5 rounded bg-[#F5F2EB] text-stone-700 border border-[#D5CEC2]">
                  {preset.isLocal ? 'محلي' : 'سحابي'}
                </span>
              </div>
              <p className="text-xs text-stone-600 mt-1.5 leading-relaxed">{preset.description}</p>
            </button>
          );
        })}
      </div>

      {/* Endpoint & Model Discovery */}
      <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-4">
        <div className="space-y-1.5">
          <label className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
            <Server className="w-3.5 h-3.5 text-stone-600" />
            <span>عنوان الخادم (Endpoint URL)</span>
          </label>
          <input
            type="text"
            dir="ltr"
            value={aiConfig.endpoint}
            onChange={(e) => patchAi({ endpoint: e.target.value })}
            placeholder={getDefaultEndpointForProvider(aiConfig.provider)}
            className="w-full bg-[#F5F2EB] border border-[#D5CEC2] rounded-lg px-3 py-2 text-xs font-mono text-stone-700 focus:outline-none focus:border-stone-400"
          />
          {(aiConfig.provider === 'gemini' || aiConfig.provider === 'custom_openai') && (
            <div className="pt-2 space-y-1">
              <label className="text-xs font-bold text-stone-800 block">
                مفتاح API ({aiConfig.provider === 'gemini' ? 'Google Gemini API Key' : 'Bearer API Key'})
              </label>
              <input
                type="password"
                dir="ltr"
                value={aiConfig.apiKey || ''}
                onChange={(e) => patchAi({ apiKey: e.target.value })}
                placeholder={
                  aiConfig.provider === 'gemini'
                    ? 'AIza... (أو عبر متغير البيئة GEMINI_API_KEY)'
                    : 'sk-...'
                }
                className="w-full bg-[#F5F2EB] border border-[#D5CEC2] rounded-lg px-3 py-1.5 text-xs font-mono text-stone-700 focus:outline-none focus:border-stone-400"
              />
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold text-stone-900">النموذج النشط (Dynamic Discovery)</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRefreshModels}
                disabled={isRefreshingModels}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E3DDD2] hover:bg-[#DAD3C6] text-stone-800 text-[13px] font-semibold transition cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-stone-600 ${isRefreshingModels ? 'animate-spin' : ''}`} />
                <span>تحديث الموديلات</span>
              </button>
              <button
                type="button"
                onClick={handleRunDiagnostics}
                disabled={isTestingConnection}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-[13px] font-semibold transition cursor-pointer disabled:opacity-60"
              >
                <Activity className={`w-3.5 h-3.5 ${isTestingConnection ? 'animate-pulse' : ''}`} />
                <span>فحص الاتصال</span>
              </button>
            </div>
          </div>

          {aiConfig.availableModels.length > 0 ? (
            <select
              dir="ltr"
              value={aiConfig.selectedModel}
              onChange={(e) => patchAi({ selectedModel: e.target.value })}
              className="w-full bg-[#F5F2EB] border border-[#D5CEC2] rounded-lg px-3 py-2 text-xs font-mono text-emerald-700 focus:outline-none focus:border-stone-400"
            >
              {aiConfig.availableModels.map((modelId) => (
                <option key={modelId} value={modelId}>
                  {modelId}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              dir="ltr"
              value={aiConfig.selectedModel}
              onChange={(e) => patchAi({ selectedModel: e.target.value })}
              placeholder="اضغط «تحديث الموديلات» لاكتشاف النماذج المحمّلة تلقائياً..."
              className="w-full bg-[#F5F2EB] border border-[#D5CEC2] rounded-lg px-3 py-2 text-xs font-mono text-stone-800 focus:outline-none focus:border-stone-400"
            />
          )}

          {modelsFeedback && (
            <div
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] font-semibold border ${
                modelsFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {modelsFeedback.type === 'ok' ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{modelsFeedback.msg}</span>
            </div>
          )}

          {diagnostics && (
            <div className="p-3 rounded-lg bg-[#F5F2EB] border border-[#D5CEC2] space-y-2 text-xs">
              <div className="font-extrabold text-stone-900">{diagnostics.message}</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="px-2.5 py-1.5 rounded bg-[#E9E5DC] border border-[#D5CEC2]">
                  <span className={diagnostics.engineOk ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                    {diagnostics.checks.engine.label}: {diagnostics.engineOk ? 'متصل' : 'غير متصل'}
                  </span>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-[#E9E5DC] border border-[#D5CEC2]">
                  <span className={diagnostics.modelOk ? 'text-emerald-700 font-bold' : 'text-stone-600 font-bold'}>
                    {diagnostics.checks.model.label}: {diagnostics.detectedModels.length}
                  </span>
                </div>
                <div className="px-2.5 py-1.5 rounded bg-[#E9E5DC] border border-[#D5CEC2]">
                  <span className={diagnostics.shamelaOk ? 'text-emerald-700 font-bold' : 'text-stone-600 font-bold'}>
                    {diagnostics.checks.shamela.label}: {diagnostics.shamelaOk ? 'نشط' : 'غير متصل'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Temperature & Max Tokens */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#D5CEC2]">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-stone-700">درجة الدقة والإبداع (Temperature)</span>
              <span className="font-mono text-stone-600 font-bold" dir="ltr">
                {aiConfig.temperature}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1.2}
              step={0.1}
              value={aiConfig.temperature}
              onChange={(e) => patchAi({ temperature: parseFloat(e.target.value) })}
              className="w-full accent-stone-900"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-stone-700">الحد الأقصى للرموز (Max Tokens)</span>
              <span className="font-mono text-stone-600 font-bold" dir="ltr">
                {aiConfig.maxTokens}
              </span>
            </div>
            <input
              type="range"
              min={256}
              max={8192}
              step={256}
              value={aiConfig.maxTokens}
              onChange={(e) => patchAi({ maxTokens: parseInt(e.target.value, 10) })}
              className="w-full accent-stone-900"
            />
          </div>
        </div>
      </div>

      {/* Shamela MCP Configuration */}
      <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-bold text-stone-900 flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-emerald-700" />
            <span>جسر المكتبة الشاملة (Shamela MCP)</span>
          </span>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={aiConfig.enableShamelaMcp}
              onChange={(e) => patchAi({ enableShamelaMcp: e.target.checked })}
              className="accent-stone-900 w-4 h-4"
            />
            <span className="text-[13px] font-semibold text-stone-700">تفعيل البحث الموثق</span>
          </label>
        </div>
        <input
          type="text"
          dir="ltr"
          value={aiConfig.shamelaMcpEndpoint || 'http://localhost:3100'}
          onChange={(e) => patchAi({ shamelaMcpEndpoint: e.target.value })}
          placeholder="http://localhost:3100"
          className="w-full bg-[#F5F2EB] border border-[#D5CEC2] rounded-lg px-3 py-2 text-xs font-mono text-emerald-700 focus:outline-none focus:border-stone-400"
        />
      </div>

      {/* Persona Presets & System Prompt */}
      <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-bold text-stone-900">شخصية المحقق العلمي (System Prompt)</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {AI_PERSONA_PRESETS.map((persona) => (
              <button
                key={persona.id}
                type="button"
                onClick={() => patchAi({ systemPrompt: persona.prompt })}
                className="px-2.5 py-1 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#D5CEC2] text-xs font-bold text-stone-700 transition cursor-pointer"
              >
                {persona.label}
              </button>
            ))}
          </div>
        </div>
        <textarea
          rows={5}
          value={aiConfig.systemPrompt}
          onChange={(e) => patchAi({ systemPrompt: e.target.value })}
          className="w-full bg-[#F5F2EB] border border-[#D5CEC2] rounded-lg px-3 py-2 text-xs text-stone-800 leading-relaxed focus:outline-none focus:border-stone-400"
        />
      </div>
    </div>
  );
};

