import React, { useEffect, useMemo, useState } from 'react';
import { AppSettings, Folder } from '../../types';
import { saveExpandedFolders } from '../../utils/sidebarStateHelpers';
import {
  clearTransientLocalStorageCache,
  matchesSettingsTab,
} from '../../utils/settingsHelpers';
import {
  MediaImagesSettingsTab,
  EditorReadingSettingsTab,
  ModulesExportSettingsTab,
  SettingsPortabilityCard,
  AiShamelaSettingsTab,
} from './ExtendedSettingsTabs';
import { AutoDbBackupsCard } from './AutoDbBackupsCard';
import { UnusedAttachmentsCard } from './UnusedAttachmentsCard';
import { DbCompressionCard } from './DbCompressionCard';
import {
  Type,
  Palette,
  Cpu,
  Database,
  Download,
  Check,
  RefreshCw,
  Eye,
  Sliders,
  FolderOpen,
  Layout,
  Sparkles,
  Upload,
  BookOpen,
  RotateCcw,
  Zap,
  PanelRight,
  Maximize2,
  Minimize2,
  ArrowRight,
  Search,
  Film,
  BookOpenCheck,
  Layers,
  X,
} from 'lucide-react';

interface Props {
  settings: AppSettings;
  onUpdateSettings: (newSettings: Partial<AppSettings>) => void;
  onResetSettings?: () => void;
  onOpenBulkExport?: () => void;
  onOpenImport?: () => void;
  onReturnToJami3?: () => void;
  onReloadVault?: () => Promise<void> | void;
  onTrimMemoryNow?: () => Promise<{ trimmedDatabases: number } | void> | void;
  folders?: Folder[];
  masailCount?: number;
  enabledModules: Record<string, boolean>;
  onToggleModule: (moduleId: string) => void;
}

type SettingsTabId =
  | 'layout_spacing'
  | 'sidebar_cards'
  | 'editor_typography'
  | 'visibility_declutter'
  | 'paper_theme'
  | 'workflow_ram'
  | 'vault_backup'
  | 'media_images'
  | 'editor_reading'
  | 'modules_export'
  | 'ai_shamela';

export const SettingsWorkspace: React.FC<Props> = ({
  settings,
  onUpdateSettings,
  onResetSettings,
  onOpenBulkExport,
  onOpenImport,
  onReturnToJami3,
  onReloadVault,
  onTrimMemoryNow,
  folders = [],
  masailCount = 0,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('layout_spacing');
  const [settingsSearch, setSettingsSearch] = useState('');
  const [cacheCleared, setCacheCleared] = useState(false);
  const [trimmingMemory, setTrimmingMemory] = useState(false);
  const [memoryTrimNotice, setMemoryTrimNotice] = useState<string | null>(null);
  const [foldersCollapsedNotice, setFoldersCollapsedNotice] = useState<string | null>(null);
  const [presetNotice, setPresetNotice] = useState<string | null>(null);
  const [vaultPathDraft, setVaultPathDraft] = useState(settings.vaultPath || '');
  const [switchingVault, setSwitchingVault] = useState(false);
  const [vaultSwitchNotice, setVaultSwitchNotice] = useState<string | null>(null);

  useEffect(() => {
    setVaultPathDraft(settings.vaultPath || '');
  }, [settings.vaultPath]);

  const timersRef = React.useRef<ReturnType<typeof setTimeout>[]>([]);
  const scheduleNoticeClear = (fn: () => void, ms: number) => {
    const id = setTimeout(fn, ms);
    timersRef.current.push(id);
  };
  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => clearTimeout(id));
    };
  }, []);

  const showPresetToast = (label: string) => {
    setPresetNotice(`تم تطبيق نمط "${label}" فوراً`);
    scheduleNoticeClear(() => setPresetNotice(null), 2600);
  };

  // One-click Layout Presets to solve any spacing/sizing issue in 1 click
  const applyPreset = (preset: 'ultra_compact' | 'balanced' | 'large_readable' | 'zen_writer') => {
    if (preset === 'ultra_compact') {
      onUpdateSettings({
        sidebarWidth: 260,
        drawerWidth: 330,
        editorMaxWidth: 1180,
        fullWidthEditor: false,
        paperPaddingX: 28,
        paperPaddingY: 24,
        headerDensity: 'compact',
        sidebarFontSize: 13.5,
        sidebarFontWeight: 'bold',
        sidebarItemPaddingY: 6,
        sidebarSectionGap: 10,
        folderIndentSize: 12,
        drawerTitleFontSize: 15,
        drawerSnippetFontSize: 12.5,
        drawerSnippetLines: 1,
        drawerCardPadding: 10,
        drawerCardGap: 7,
        fontSize: 17,
        lineHeight: 1.65,
        titleFontSize: 28,
        paragraphSpacing: 10,
        showSidebarHeaderSubtitle: false,
        showEditorFooterNote: false,
        showRelatedCardsBelowDocument: false,
      });
      showPresetToast('مضغوط لتوفير المساحة القصوى');
    } else if (preset === 'balanced') {
      onUpdateSettings({
        sidebarWidth: 320,
        drawerWidth: 400,
        editorMaxWidth: 960,
        fullWidthEditor: false,
        paperPaddingX: 48,
        paperPaddingY: 44,
        headerDensity: 'comfortable',
        sidebarFontSize: 15,
        sidebarFontWeight: 'extrabold',
        sidebarItemPaddingY: 9,
        sidebarSectionGap: 16,
        folderIndentSize: 16,
        drawerTitleFontSize: 16.5,
        drawerSnippetFontSize: 13.5,
        drawerSnippetLines: 2,
        drawerCardPadding: 15,
        drawerCardGap: 10,
        fontSize: 18,
        lineHeight: 1.8,
        titleFontSize: 34,
        paragraphSpacing: 14,
        showSidebarHeaderSubtitle: true,
        showSidebarSearch: true,
        showQuickDraftButton: true,
        showSidebarNavCounts: true,
        showFolderCounts: true,
        showSidebarTagsSection: true,
        showEditorToolbar: true,
        showDocumentMetaBar: true,
        showTagsRibbon: true,
        showRelatedCardsBelowDocument: true,
        showEditorFooterNote: true,
      });
      showPresetToast('الوضع المتوازن الافتراضي');
    } else if (preset === 'large_readable') {
      onUpdateSettings({
        sidebarWidth: 360,
        drawerWidth: 440,
        editorMaxWidth: 1120,
        fullWidthEditor: false,
        paperPaddingX: 56,
        paperPaddingY: 50,
        headerDensity: 'comfortable',
        sidebarFontSize: 16.5,
        sidebarFontWeight: 'extrabold',
        sidebarItemPaddingY: 11,
        sidebarSectionGap: 18,
        folderIndentSize: 18,
        drawerTitleFontSize: 18,
        drawerSnippetFontSize: 14.5,
        drawerSnippetLines: 3,
        drawerCardPadding: 18,
        drawerCardGap: 12,
        fontSize: 21,
        lineHeight: 2.0,
        editorFontWeight: 'medium',
        titleFontSize: 38,
        paragraphSpacing: 18,
      });
      showPresetToast('خطوط كبيرة وواضحة ومريحة للعين');
    } else if (preset === 'zen_writer') {
      onUpdateSettings({
        sidebarWidth: 280,
        drawerWidth: 360,
        fullWidthEditor: true,
        paperPaddingX: 64,
        paperPaddingY: 48,
        paperBackground: 'warm-cream',
        paperBorderVisible: false,
        paperShadowVisible: false,
        showSidebarHeaderSubtitle: false,
        showSidebarTagsSection: false,
        showTagsRibbon: false,
        showRelatedCardsBelowDocument: false,
        showEditorFooterNote: false,
      });
      showPresetToast('وضع الكتابة الصافية بلا حدود');
    }
  };

  const handleClearCache = () => {
    clearTransientLocalStorageCache(typeof window !== 'undefined' ? window.localStorage : null);
    setCacheCleared(true);
    scheduleNoticeClear(() => setCacheCleared(false), 2500);
  };

  const handleTrimMemoryNow = async () => {
    if (!onTrimMemoryNow || trimmingMemory) return;
    setTrimmingMemory(true);
    try {
      await onTrimMemoryNow();
      setMemoryTrimNotice('تم تحرير ذاكرة الكاش وضغط ذاكرة SQLite مع الإبقاء على عملك المفتوح');
      scheduleNoticeClear(() => setMemoryTrimNotice(null), 3500);
    } finally {
      setTrimmingMemory(false);
    }
  };

  const handleCollapseOrExpandAllFolders = (expand: boolean) => {
    const map: Record<string, boolean> = {};
    if (expand) {
      folders.forEach((f) => {
        map[f.id] = true;
      });
    }
    saveExpandedFolders(map);
    setFoldersCollapsedNotice(
      expand ? 'تم فتح وتوسيع جميع المجلدات في الشريط الجانبي' : 'تم طي جميع المجلدات لتوفير المساحة'
    );
    scheduleNoticeClear(() => setFoldersCollapsedNotice(null), 2800);
  };

  const navTabs: {
    id: SettingsTabId;
    label: string;
    sub: string;
    icon: React.ReactNode;
    keywords: string[];
  }[] = [
    {
      id: 'layout_spacing',
      label: 'أبعاد اللوحات والمسافات',
      sub: 'عرض القوائم، الهوامش، والمساحة الحرة',
      icon: <Layout className="w-4 h-4 text-amber-400" />,
      keywords: ['أبعاد', 'مسافات', 'هوامش', 'عرض', 'الشريط الجانبي', 'المحرر', 'الورقة', 'العلوي', 'layout', 'width', 'padding', 'header'],
    },
    {
      id: 'sidebar_cards',
      label: 'خطوط القوائم والبطاقات',
      sub: 'حجم وسماكة خط الشريط الجانبي والدرج',
      icon: <PanelRight className="w-4 h-4 text-emerald-400" />,
      keywords: ['القوائم', 'البطاقات', 'الشريط الجانبي', 'الدرج', 'مقتطف', 'المجلدات', 'sidebar', 'drawer', 'cards'],
    },
    {
      id: 'editor_typography',
      label: 'طباعة المحرر والفقرات',
      sub: 'نوع الخط، التباعد، العناوين، والمحاذاة',
      icon: <Type className="w-4 h-4 text-sky-400" />,
      keywords: ['خط', 'خطوط', 'الأميري', 'القاهرة', 'شهرزاد', 'النسخ', 'تجوال', 'حجم', 'سماكة', 'تباعد', 'أسطر', 'حروف', 'كلمات', 'فقرات', 'محاذاة', 'font', 'typography', 'letter', 'spacing'],
    },
    {
      id: 'visibility_declutter',
      label: 'إظهار وإخفاء العناصر',
      sub: 'إزالة أي شريط أو عنصر يأخذ مساحة',
      icon: <Eye className="w-4 h-4 text-purple-400" />,
      keywords: ['إظهار', 'إخفاء', 'عناصر', 'شريط', 'وسوم', 'مسودة', 'عداد', 'مساحة', 'visibility', 'declutter', 'hide'],
    },
    {
      id: 'paper_theme',
      label: 'المظهر والورقة والحدود',
      sub: 'لون الورقة، الحواف، الظلال، والسمات',
      icon: <Palette className="w-4 h-4 text-rose-400" />,
      keywords: ['مظهر', 'لون', 'ورقة', 'حدود', 'ظل', 'سيبيا', 'كريمي', 'أبيض', 'حواف', 'paper', 'theme', 'border', 'shadow'],
    },
    {
      id: 'workflow_ram',
      label: 'المسودات والمجلدات والرام',
      sub: 'سلوك + Draft، شاشة البداية، طي المجلدات، والذاكرة',
      icon: <Cpu className="w-4 h-4 text-cyan-400" /> ,
      keywords: ['مسودة', 'لصق', 'حافظة', 'حفظ تلقائي', 'مجلدات', 'طي', 'رام', 'ذاكرة', 'أداء', 'بداية', 'طاولة العمل', 'startup', 'workbench', 'draft', 'ram', 'autosave', 'folder'],
    },
    {
      id: 'media_images',
      label: 'الصوت والفيديو والصور',
      sub: 'السرعة، القفز، التكرار، والعرض والمصدر',
      icon: <Film className="w-4 h-4 text-orange-400" />,
      keywords: ['صوت', 'فيديو', 'صور', 'صورة', 'سرعة', 'تكرار', 'قفز', 'ثواني', 'مصدر', 'رمادي', 'تعليق', 'مقطع', 'mp3', 'mp4', 'video', 'audio', 'image', 'loop', 'speed', 'skip', 'caption'],
    },
    {
      id: 'editor_reading',
      label: 'سلوك المحرر والحواشي والقراءة',
      sub: 'الحواشي، الكلمات، التدقيق، والمطويات',
      icon: <BookOpenCheck className="w-4 h-4 text-indigo-400" />,
      keywords: ['محرر', 'كتل', 'نوشن', 'notion', 'blocks', 'مقابض', 'ظاهرة', 'إزاحة', 'سحب', 'حاشية', 'حواشي', 'هامش', 'معاينة', 'كلمات', 'وقت القراءة', 'تدقيق إملائي', 'مطوية', 'مطويات', 'أسهم', 'شبكة', 'حذف', 'تأكيد', 'تلوين', 'اختصار', 'حبر', 'لون', 'quickInkColor', 'quickInkShortcut', 'color', 'shortcut', 'footnote', 'word', 'count', 'spellcheck', 'toggle', 'indent', 'always', 'reading', 'grid'],
    },
    {
      id: 'modules_export',
      label: 'الأقسام والتصدير والاختصارات',
      sub: 'الحديث، القرآن، مقاس الصفحة، خط التصدير، البسملة والمؤلف',
      icon: <Layers className="w-4 h-4 text-emerald-400" />,
      keywords: ['أقسام', 'حديث', 'تخريج', 'متن', 'سند', 'فروق', 'تدبر', 'قرآن', 'المصحف', 'ترتيب التبويبات', 'التبويبات', 'المساعد العلمي', 'ذكاء', 'تعطيل', 'تفعيل', 'ai', 'خريطة المعرفة', 'حافظ الصحابة', 'المكتبة', 'الفواصل', 'تصدير', 'فهرس', 'بسملة', 'مؤلف', 'صفحة', 'a4', 'b5', 'letter', 'اختصارات', 'لوحة المفاتيح', 'quran', 'hadith', 'tabs', 'graph', 'sahabah', 'bookmarks', 'export', 'font', 'toc', 'shortcuts'],
    },
    {
      id: 'vault_backup',
      label: 'الخزانة والتصدير والنسخ',
      sub: 'تصدير شامل، الاحتفاظ بالنسخ، تنظيف المهملات، والضغط',
      icon: <Database className="w-4 h-4 text-teal-400" />,
      keywords: ['خزانة', 'نسخ احتياطي', 'احتفاظ', 'تلقائية', 'سلة المهملات', 'حذف تلقائي', 'استيراد', 'تصدير', 'مسار', 'كاش', 'مرفقات', 'صور', 'غير مستخدمة', 'تنظيف', 'ضغط', 'دليل الضغط', 'مساحة', 'وسائط', 'hadith.db', 'zip', 'json', 'vault', 'backup', 'retention', 'trash', 'cache', 'restore', 'attachments', 'unused', 'cleanup', 'media', 'zstd', 'compress', 'compression', 'vacuum'],
    },
    {
      id: 'ai_shamela',
      label: 'المساعد العلمي والشاملة',
      sub: 'LM Studio، Ollama، Gemini، المكتبة الشاملة والتشخيص',
      icon: <Sparkles className="w-4 h-4 text-amber-400" />,
      keywords: [
        'ذكاء',
        'مساعد',
        'علمي',
        'شاملة',
        'المكتبة الشاملة',
        'موديل',
        'نماذج',
        'تشخيص',
        'ai',
        'shamela',
        'mcp',
        'lm studio',
        'ollama',
        'gemini',
        'openai',
        'model',
        'diagnostics',
      ],
    },
  ];

  const isSearching = settingsSearch.trim().length > 0;

  const matchingTabIds = useMemo(() => {
    if (!isSearching) return new Set<SettingsTabId>([activeTab]);
    const matched = new Set<SettingsTabId>();
    for (const tab of navTabs) {
      if (matchesSettingsTab(settingsSearch, [tab.label, tab.sub, ...tab.keywords])) {
        matched.add(tab.id);
      }
    }
    return matched;
  }, [isSearching, settingsSearch, activeTab]);

  const shouldShowTab = (tabId: SettingsTabId) => {
    if (isSearching) return matchingTabIds.has(tabId);
    return activeTab === tabId;
  };

  return (
    <div id="settings-workspace" className="h-full flex flex-col bg-slate-950 text-slate-100" dir="rtl">
      {/* Top Action Header */}
      <div className="border-b border-slate-800 bg-slate-900/90 px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onReturnToJami3 && (
            <button
              id="settings-back-to-editor-btn"
              type="button"
              onClick={onReturnToJami3}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-extrabold transition cursor-pointer shadow-sm"
              title="العودة إلى جامع المسائل ومشاهدة التعديلات"
            >
              <ArrowRight className="w-4 h-4" />
              <span>العودة للمحرر</span>
            </button>
          )}
          <div className="p-2 rounded-xl bg-slate-800 text-amber-400 border border-slate-700">
            <Sliders className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-white">
              مركز التحكم الشامل وتخصيص المسافات والخطوط والأبعاد
            </h1>
            <p className="text-xs text-slate-400">
              تحكم كامل في عرض كل لوحة، حجم كل خط، الهوامش، وإخفاء أي جزء لا تحتاجه لتوفير المساحة فوراً
            </p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          {presetNotice && (
            <span className="px-3 py-1.5 rounded-lg bg-emerald-950 border border-emerald-700 text-emerald-300 text-xs font-bold">
              {presetNotice}
            </span>
          )}

          {onOpenBulkExport && (
            <button
              id="settings-bulk-export-btn"
              type="button"
              onClick={onOpenBulkExport}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-950/80 hover:bg-amber-900/80 text-amber-200 border border-amber-700/70 text-xs font-bold transition cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-amber-400" />
              <span>تصدير شامل</span>
            </button>
          )}

          {onOpenImport && (
            <button
              id="settings-import-btn"
              type="button"
              onClick={onOpenImport}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold transition cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-amber-400" />
              <span>استيراد نسخة</span>
            </button>
          )}

          {onResetSettings && (
            <button
              id="settings-reset-defaults-btn"
              type="button"
              onClick={() => {
                onResetSettings();
                showPresetToast('الإعدادات الافتراضية');
              }}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-950/60 hover:bg-rose-900/70 text-rose-200 border border-rose-800/70 text-xs font-bold transition cursor-pointer"
              title="إعادة جميع المسافات والخطوط والأبعاد إلى الوضع الافتراضي"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>استعادة الافتراضي</span>
            </button>
          )}
        </div>
      </div>

      {/* Quick One-Click Layout Presets Bar */}
      <div className="bg-slate-900/50 border-b border-slate-800/80 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-300">
          <Sparkles className="w-4 h-4 text-amber-400" />
          <span>أنماط جاهزة سريعة (ضغطة واحدة):</span>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          <button
            id="preset-ultra-compact"
            type="button"
            onClick={() => applyPreset('ultra_compact')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-amber-600/20 hover:border-amber-500/60 border border-slate-700 text-xs font-bold text-slate-200 transition cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
            <span>مضغوط لتوفير أقصى مساحة</span>
          </button>

          <button
            id="preset-balanced"
            type="button"
            onClick={() => applyPreset('balanced')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-emerald-600/20 hover:border-emerald-500/60 border border-slate-700 text-xs font-bold text-slate-200 transition cursor-pointer"
          >
            <Check className="w-3.5 h-3.5 text-emerald-400" />
            <span>متوازن (الافتراضي)</span>
          </button>

          <button
            id="preset-large-readable"
            type="button"
            onClick={() => applyPreset('large_readable')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-sky-600/20 hover:border-sky-500/60 border border-slate-700 text-xs font-bold text-slate-200 transition cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5 text-sky-400" />
            <span>خطوط كبيرة وعريضة وواضحة</span>
          </button>

          <button
            id="preset-zen-writer"
            type="button"
            onClick={() => applyPreset('zen_writer')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-purple-600/20 hover:border-purple-500/60 border border-slate-700 text-xs font-bold text-slate-200 transition cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-purple-400" />
            <span>ورقة صافية بلا حدود ولا زوائد</span>
          </button>
        </div>
      </div>

      {/* Main Layout: Right Navigation + Left Scrollable Settings Controls */}
      <div className="flex-1 flex overflow-hidden max-w-7xl mx-auto w-full p-4 sm:p-6 gap-6">
        {/* Category Navigation Sidebar */}
        <div className="w-72 flex flex-col gap-2 shrink-0 overflow-y-auto custom-scrollbar-dark">
          <div className="relative mb-1">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute right-3 top-2.5" />
            <input
              id="settings-search-input"
              type="text"
              value={settingsSearch}
              onChange={(e) => setSettingsSearch(e.target.value)}
              placeholder="ابحث داخل الإعدادات (مثلاً: فيديو، حواشي، خط)..."
              aria-label="البحث داخل الإعدادات"
              className="w-full bg-slate-900 border border-slate-800 rounded-xl pr-8 pl-8 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            />
            {isSearching && (
              <button
                id="settings-search-clear-btn"
                type="button"
                onClick={() => setSettingsSearch('')}
                aria-label="مسح البحث"
                title="مسح البحث"
                className="absolute left-2.5 top-2 p-0.5 text-slate-400 hover:text-white rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {isSearching && (
            <div className="px-2 py-1 text-[11px] font-bold text-amber-300 flex items-center justify-between">
              <span>الأقسام المطابقة: {matchingTabIds.size}</span>
              <button
                type="button"
                onClick={() => setSettingsSearch('')}
                className="text-slate-400 hover:text-white underline cursor-pointer"
              >
                مسح البحث
              </button>
            </div>
          )}

          {navTabs.map((t) => {
            const isMatched = !isSearching || matchingTabIds.has(t.id);
            return (
              <button
                key={t.id}
                id={`settings-tab-${t.id}`}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  setSettingsSearch('');
                }}
                className={`w-full text-right p-2.5 rounded-xl transition flex items-start gap-2.5 cursor-pointer ${
                  activeTab === t.id && !isSearching
                    ? 'bg-slate-800 text-white border border-amber-500/50 shadow-sm'
                    : isMatched
                      ? 'text-slate-300 hover:bg-slate-900 hover:text-white border border-transparent'
                      : 'text-slate-600 opacity-45 hover:opacity-80 border border-transparent'
                }`}
              >
                <div className="mt-0.5 shrink-0">{t.icon}</div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-extrabold text-slate-100">{t.label}</div>
                  <div className="text-[11px] text-slate-400 truncate mt-0.5">{t.sub}</div>
                </div>
              </button>
            );
          })}

          {/* Live Mini Status Summary Box */}
          <div className="mt-auto p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-2 text-[11px]">
            <div className="font-extrabold text-amber-400 flex items-center justify-between">
              <span>ملخص الأبعاد الحالية</span>
              <span>مباشر</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-slate-300">
              <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800/80">
                <span className="text-slate-500 block text-[10px]">الشريط الجانبي</span>
                <span className="font-mono font-bold">{settings.sidebarWidth || 320}px</span>
              </div>
              <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800/80">
                <span className="text-slate-500 block text-[10px]">لوحة المسائل</span>
                <span className="font-mono font-bold">{settings.drawerWidth || 400}px</span>
              </div>
              <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800/80">
                <span className="text-slate-500 block text-[10px]">عرض المحرر</span>
                <span className="font-mono font-bold">
                  {settings.fullWidthEditor ? '100%' : `${settings.editorMaxWidth || 960}px`}
                </span>
              </div>
              <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800/80">
                <span className="text-slate-500 block text-[10px]">خط القوائم / النص</span>
                <span className="font-mono font-bold">
                  {settings.sidebarFontSize || 15} / {settings.fontSize}px
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Settings Main Content Area */}
        <div className="flex-1 bg-slate-900/60 border border-slate-800 rounded-2xl p-6 overflow-y-auto custom-scrollbar-dark space-y-8">
          {isSearching && matchingTabIds.size === 0 && (
            <div className="py-16 flex flex-col items-center justify-center text-center space-y-3">
              <Search className="w-10 h-10 text-slate-600" />
              <div className="text-sm font-extrabold text-slate-300">
                لا توجد إعدادات مطابقة لـ «{settingsSearch}»
              </div>
              <p className="text-xs text-slate-500">
                جرّب البحث بكلمات مثل: خط، فيديو، حواشي، خريطة، تصدير، رام، أو مسودة.
              </p>
              <button
                type="button"
                onClick={() => setSettingsSearch('')}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer transition"
              >
                عرض جميع الإعدادات
              </button>
            </div>
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 1: LAYOUT & PANEL DIMENSIONS                              */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('layout_spacing') && (
            <div className="space-y-6">
              <div className="border-b border-slate-800 pb-3">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Layout className="w-4 h-4 text-amber-400" />
                  <span>1. أبعاد اللوحات والمسافات والهوامش (Panels & Spacing)</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  تحكم بالبكسل في عرض الشريط الجانبي، لوحة المسائل، مساحة الورقة، والهوامش الداخلية.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Sidebar Width */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">عرض الشريط الجانبي الأيمن (Sidebar Width)</span>
                    <span className="text-amber-400 font-mono">{settings.sidebarWidth ?? 320}px</span>
                  </div>
                  <input
                    id="slider-sidebar-width"
                    type="range"
                    min={220}
                    max={480}
                    step={5}
                    value={settings.sidebarWidth ?? 320}
                    onChange={(e) => onUpdateSettings({ sidebarWidth: parseInt(e.target.value, 10) })}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>نحيف (220px)</span>
                    <span>متوسط (320px)</span>
                    <span>عريض جداً (480px)</span>
                  </div>
                </div>

                {/* Masail Drawer Width */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">عرض لوحة قائمة المسائل (Drawer Width)</span>
                    <span className="text-amber-400 font-mono">{settings.drawerWidth ?? 400}px</span>
                  </div>
                  <input
                    id="slider-drawer-width"
                    type="range"
                    min={280}
                    max={600}
                    step={10}
                    value={settings.drawerWidth ?? 400}
                    onChange={(e) => onUpdateSettings({ drawerWidth: parseInt(e.target.value, 10) })}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>مضغوط (280px)</span>
                    <span>افتراضي (400px)</span>
                    <span>واسع (600px)</span>
                  </div>
                </div>

                {/* Editor Max Width */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">أقصى عرض لورقة الكتابة (Editor Max Width)</span>
                    <span className="text-emerald-400 font-mono">
                      {settings.fullWidthEditor ? 'ملء الشاشة 100%' : `${settings.editorMaxWidth ?? 960}px`}
                    </span>
                  </div>
                  <input
                    id="slider-editor-max-width"
                    type="range"
                    min={650}
                    max={1600}
                    step={20}
                    disabled={Boolean(settings.fullWidthEditor)}
                    value={settings.editorMaxWidth ?? 960}
                    onChange={(e) =>
                      onUpdateSettings({
                        editorMaxWidth: parseInt(e.target.value, 10),
                        fullWidthEditor: false,
                      })
                    }
                    className="w-full accent-emerald-500 cursor-pointer disabled:opacity-40"
                  />
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-slate-400">تمديد الورقة لملء كامل المساحة المتبقية (100%)</span>
                    <input
                      id="toggle-full-width-editor"
                      type="checkbox"
                      checked={Boolean(settings.fullWidthEditor)}
                      onChange={(e) => onUpdateSettings({ fullWidthEditor: e.target.checked })}
                      className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                    />
                  </div>
                </div>

                {/* Top App Header Density */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <span className="text-xs font-bold text-white block">
                    حجم الشريط العلوي الرئيسي (Top App Bar)
                  </span>
                  <p className="text-[11px] text-slate-400">
                    يمكنك تصغير الشريط العلوي لتوفير مساحة رأسية إضافية للمحرر.
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {[
                      { id: 'comfortable', label: 'مريح قياسي (56px)' },
                      { id: 'compact', label: 'مضغوط نحيف (40px)' },
                    ].map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => onUpdateSettings({ headerDensity: h.id as any })}
                        className={`py-2 px-3 rounded-lg text-xs font-bold border transition cursor-pointer ${
                          (settings.headerDensity || 'comfortable') === h.id
                            ? 'bg-amber-600 text-white border-amber-500'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {h.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Paper Horizontal Padding */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">الهامش الداخلي الأفقي للورقة ( يمين ويسار )</span>
                    <span className="text-amber-400 font-mono">{settings.paperPaddingX ?? 48}px</span>
                  </div>
                  <input
                    id="slider-paper-padding-x"
                    type="range"
                    min={12}
                    max={96}
                    step={4}
                    value={settings.paperPaddingX ?? 48}
                    onChange={(e) => onUpdateSettings({ paperPaddingX: parseInt(e.target.value, 10) })}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>ضيق جداً (12px)</span>
                    <span>قياسي (48px)</span>
                    <span>واسع (96px)</span>
                  </div>
                </div>

                {/* Paper Vertical Padding */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">الهامش الداخلي الرأسي للورقة ( أعلى وأسفل )</span>
                    <span className="text-amber-400 font-mono">{settings.paperPaddingY ?? 44}px</span>
                  </div>
                  <input
                    id="slider-paper-padding-y"
                    type="range"
                    min={12}
                    max={88}
                    step={4}
                    value={settings.paperPaddingY ?? 44}
                    onChange={(e) => onUpdateSettings({ paperPaddingY: parseInt(e.target.value, 10) })}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>مضغوط (12px)</span>
                    <span>قياسي (44px)</span>
                    <span>مريح (88px)</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 2: SIDEBAR & DRAWER TYPOGRAPHY & SPACING                  */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('sidebar_cards') && (
            <div className="space-y-6">
              <div className="border-b border-slate-800 pb-3">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <PanelRight className="w-4 h-4 text-emerald-400" />
                  <span>2. خطوط ومسافات الشريط الجانبي وبطاقات المسائل</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  كبّر أو صغّر خط المجلدات والأبواب، وتحكم في المسافات بين العناصر والبطاقات.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Sidebar Font Size */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">حجم خط الشريط الجانبي والمجلدات</span>
                    <span className="text-emerald-400 font-mono">{settings.sidebarFontSize ?? 15}px</span>
                  </div>
                  <input
                    id="slider-sidebar-font-size"
                    type="range"
                    min={12}
                    max={20}
                    step={0.5}
                    value={settings.sidebarFontSize ?? 15}
                    onChange={(e) => onUpdateSettings({ sidebarFontSize: parseFloat(e.target.value) })}
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>صغير (12px)</span>
                    <span>واضح (15px)</span>
                    <span>كبير جداً (20px)</span>
                  </div>
                </div>

                {/* Sidebar Font Weight */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <span className="text-xs font-bold text-white block">سماكة خط الشريط الجانبي (Font Weight)</span>
                  <div className="grid grid-cols-4 gap-2 pt-1">
                    {[
                      { id: 'normal', label: 'عادي' },
                      { id: 'semibold', label: 'متوسط' },
                      { id: 'bold', label: 'عريض' },
                      { id: 'extrabold', label: 'فائق الوضوح' },
                    ].map((fw) => (
                      <button
                        key={fw.id}
                        type="button"
                        onClick={() => onUpdateSettings({ sidebarFontWeight: fw.id as any })}
                        className={`py-2 px-2 rounded-lg text-xs font-bold border transition cursor-pointer ${
                          (settings.sidebarFontWeight || 'extrabold') === fw.id
                            ? 'bg-emerald-600 text-white border-emerald-500'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {fw.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sidebar Item Vertical Padding */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">تباعد أزرار ومجلدات الشريط الجانبي رأسياً</span>
                    <span className="text-emerald-400 font-mono">{settings.sidebarItemPaddingY ?? 9}px</span>
                  </div>
                  <input
                    id="slider-sidebar-item-padding"
                    type="range"
                    min={4}
                    max={16}
                    step={1}
                    value={settings.sidebarItemPaddingY ?? 9}
                    onChange={(e) => onUpdateSettings({ sidebarItemPaddingY: parseInt(e.target.value, 10) })}
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>متراص لتوفير المساحة (4px)</span>
                    <span>متوازن (9px)</span>
                    <span>واسع (16px)</span>
                  </div>
                </div>

                {/* Sidebar Section Gap & Folder Indent */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                  <div>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span className="text-white">المسافة بين أقسام الشريط الجانبي</span>
                      <span className="text-emerald-400 font-mono">{settings.sidebarSectionGap ?? 16}px</span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={28}
                      step={2}
                      value={settings.sidebarSectionGap ?? 16}
                      onChange={(e) => onUpdateSettings({ sidebarSectionGap: parseInt(e.target.value, 10) })}
                      className="w-full accent-emerald-500 cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span className="text-white">إزاحة المجلدات الفرعية (Subfolder Indent)</span>
                      <span className="text-emerald-400 font-mono">{settings.folderIndentSize ?? 16}px</span>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={32}
                      step={2}
                      value={settings.folderIndentSize ?? 16}
                      onChange={(e) => onUpdateSettings({ folderIndentSize: parseInt(e.target.value, 10) })}
                      className="w-full accent-emerald-500 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Drawer Card Title & Snippet Font Sizes */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                  <div>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span className="text-white">حجم خط عنوان المسألة في اللوحة الجانبية</span>
                      <span className="text-amber-400 font-mono">{settings.drawerTitleFontSize ?? 16.5}px</span>
                    </div>
                    <input
                      type="range"
                      min={13}
                      max={22}
                      step={0.5}
                      value={settings.drawerTitleFontSize ?? 16.5}
                      onChange={(e) => onUpdateSettings({ drawerTitleFontSize: parseFloat(e.target.value) })}
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span className="text-white">حجم خط مقتطف المسألة (Snippet)</span>
                      <span className="text-amber-400 font-mono">{settings.drawerSnippetFontSize ?? 13.5}px</span>
                    </div>
                    <input
                      type="range"
                      min={11}
                      max={18}
                      step={0.5}
                      value={settings.drawerSnippetFontSize ?? 13.5}
                      onChange={(e) => onUpdateSettings({ drawerSnippetFontSize: parseFloat(e.target.value) })}
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Drawer Card Padding, Gap & Snippet Lines */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                  <div>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span className="text-white">عدد أسطر المقتطف داخل البطاقة (0 = إخفاء المقتطف)</span>
                      <span className="text-amber-400 font-mono">{settings.drawerSnippetLines ?? 2} أسطر</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={4}
                      step={1}
                      value={settings.drawerSnippetLines ?? 2}
                      onChange={(e) => onUpdateSettings({ drawerSnippetLines: parseInt(e.target.value, 10) })}
                      className="w-full accent-amber-500 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-[11px] font-bold mb-1">
                        <span className="text-slate-300">حشوة البطاقة</span>
                        <span className="text-amber-400 font-mono">{settings.drawerCardPadding ?? 15}px</span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={24}
                        step={1}
                        value={settings.drawerCardPadding ?? 15}
                        onChange={(e) => onUpdateSettings({ drawerCardPadding: parseInt(e.target.value, 10) })}
                        className="w-full accent-amber-500 cursor-pointer"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-[11px] font-bold mb-1">
                        <span className="text-slate-300">المسافة بين البطاقات</span>
                        <span className="text-amber-400 font-mono">{settings.drawerCardGap ?? 10}px</span>
                      </div>
                      <input
                        type="range"
                        min={4}
                        max={20}
                        step={1}
                        value={settings.drawerCardGap ?? 10}
                        onChange={(e) => onUpdateSettings({ drawerCardGap: parseInt(e.target.value, 10) })}
                        className="w-full accent-amber-500 cursor-pointer"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 3: EDITOR TYPOGRAPHY & PARAGRAPH SPACING                  */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('editor_typography') && (
            <div className="space-y-6">
              <div className="border-b border-slate-800 pb-3">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Type className="w-4 h-4 text-sky-400" />
                  <span>3. طباعة المحرر وتباعد الفقرات والأسطر (Editor Typography)</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  اختر نوع الخط وحجمه وسماكته والمسافة بين الفقرات والكلمات والحروف مع معاينة حيّة فورية.
                </p>
              </div>

              {/* Font Family Cards (8 Arabic Fonts) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { id: 'Amiri', name: 'الأميري (Amiri)' },
                  { id: 'Cairo', name: 'القاهرة (Cairo)' },
                  { id: 'Scheherazade New', name: 'شهرزاد (Scheherazade)' },
                  { id: 'Noto Naskh Arabic', name: 'النسخ (Noto Naskh)' },
                  { id: 'Tajawal', name: 'تجوال (Tajawal)' },
                  { id: 'Traditional Arabic', name: 'تراثي (Traditional)' },
                  { id: 'Readex Pro', name: 'ريدكس (Readex Pro)' },
                  { id: 'Segoe UI Arabic', name: 'عصري (Segoe Arabic)' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => onUpdateSettings({ fontFamily: f.id as any })}
                    className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                      settings.fontFamily === f.id
                        ? 'bg-sky-950/40 border-sky-500 text-sky-300 font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                    style={{ fontFamily: f.id }}
                  >
                    <span className="text-xs block font-bold">{f.name}</span>
                    <span className="text-sm text-slate-400 mt-1 block">بسم الله الرحمن الرحيم</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Main Text Font Size */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">حجم خط متن المسألة (Body Font Size)</span>
                    <span className="text-sky-400 font-mono">{settings.fontSize}px</span>
                  </div>
                  <input
                    id="slider-editor-font-size"
                    type="range"
                    min={14}
                    max={32}
                    step={1}
                    value={settings.fontSize}
                    onChange={(e) => onUpdateSettings({ fontSize: parseInt(e.target.value, 10) })}
                    className="w-full accent-sky-500 cursor-pointer"
                  />
                </div>

                {/* Title Font Size */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">حجم خط عنوان المسألة الرئيسي (Title Size)</span>
                    <span className="text-sky-400 font-mono">{settings.titleFontSize ?? 34}px</span>
                  </div>
                  <input
                    id="slider-title-font-size"
                    type="range"
                    min={22}
                    max={48}
                    step={1}
                    value={settings.titleFontSize ?? 34}
                    onChange={(e) => onUpdateSettings({ titleFontSize: parseInt(e.target.value, 10) })}
                    className="w-full accent-sky-500 cursor-pointer"
                  />
                </div>

                {/* Line Height */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">تباعد الأسطر (Line Height)</span>
                    <span className="text-sky-400 font-mono">{settings.lineHeight}</span>
                  </div>
                  <input
                    type="range"
                    min={1.3}
                    max={2.6}
                    step={0.05}
                    value={settings.lineHeight}
                    onChange={(e) => onUpdateSettings({ lineHeight: parseFloat(e.target.value) })}
                    className="w-full accent-sky-500 cursor-pointer"
                  />
                </div>

                {/* Paragraph Spacing */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">المسافة الرأسية بين الفقرات (Paragraph Gap)</span>
                    <span className="text-sky-400 font-mono">{settings.paragraphSpacing ?? 14}px</span>
                  </div>
                  <input
                    id="slider-paragraph-spacing"
                    type="range"
                    min={4}
                    max={36}
                    step={2}
                    value={settings.paragraphSpacing ?? 14}
                    onChange={(e) => onUpdateSettings({ paragraphSpacing: parseInt(e.target.value, 10) })}
                    className="w-full accent-sky-500 cursor-pointer"
                  />
                </div>

                {/* Editor Font Weight */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <span className="text-xs font-bold text-white block">سماكة خط متن المحرر</span>
                  <div className="grid grid-cols-4 gap-2 pt-1">
                    {[
                      { id: 'normal', label: 'عادي' },
                      { id: 'medium', label: 'متوسط' },
                      { id: 'semibold', label: 'شبه عريض' },
                      { id: 'bold', label: 'عريض' },
                    ].map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => onUpdateSettings({ editorFontWeight: w.id as any })}
                        className={`py-2 px-2 rounded-lg text-xs font-bold border transition cursor-pointer ${
                          (settings.editorFontWeight || 'normal') === w.id
                            ? 'bg-sky-600 text-white border-sky-500'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Word Spacing, Letter Spacing & Justify */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                  <div>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span className="text-white">تباعد الكلمات (Word Spacing)</span>
                      <span className="text-sky-400 font-mono">{settings.wordSpacing ?? 0}px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={0.5}
                      value={settings.wordSpacing ?? 0}
                      onChange={(e) => onUpdateSettings({ wordSpacing: parseFloat(e.target.value) })}
                      className="w-full accent-sky-500 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-xs font-bold mb-1">
                      <span className="text-white">تباعد الحروف (Letter Spacing)</span>
                      <span className="text-sky-400 font-mono">{settings.letterSpacing ?? 0}px</span>
                    </div>
                    <input
                      id="slider-letter-spacing"
                      type="range"
                      min={-0.5}
                      max={2.5}
                      step={0.1}
                      value={settings.letterSpacing ?? 0}
                      onChange={(e) => onUpdateSettings({ letterSpacing: parseFloat(e.target.value) })}
                      className="w-full accent-sky-500 cursor-pointer"
                    />
                  </div>

                  <label className="flex items-center justify-between text-xs font-bold text-slate-300 cursor-pointer pt-1">
                    <span>محاذاة النص بالتساوي على الجانبين (Justify Text)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.textAlignJustify)}
                      onChange={(e) => onUpdateSettings({ textAlignJustify: e.target.checked })}
                      className="w-4 h-4 accent-sky-500 rounded cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              {/* Live Typography Preview Card */}
              <div className="p-5 rounded-2xl bg-[#FBF9F3] text-stone-900 border border-stone-300 shadow-inner space-y-2">
                <div className="flex items-center justify-between text-[11px] font-sans text-stone-500 border-b border-stone-200 pb-2">
                  <span className="font-bold">معاينة حيّة لطباعة الورقة الحالية</span>
                  <span className="font-mono">
                    {settings.fontFamily} · {settings.fontSize}px · سطر {settings.lineHeight}
                  </span>
                </div>
                <div
                  style={{
                    fontFamily: `"${settings.fontFamily}", "Amiri", serif`,
                    fontSize: `${settings.fontSize}px`,
                    lineHeight: settings.lineHeight,
                    fontWeight:
                      settings.editorFontWeight === 'bold'
                        ? 700
                        : settings.editorFontWeight === 'semibold'
                          ? 600
                          : settings.editorFontWeight === 'medium'
                            ? 500
                            : 400,
                    wordSpacing: settings.wordSpacing ? `${settings.wordSpacing}px` : undefined,
                    letterSpacing: settings.letterSpacing ? `${settings.letterSpacing}px` : undefined,
                    textAlign: settings.textAlignJustify ? 'justify' : 'right',
                  }}
                >
                  <p style={{ marginBottom: `${settings.paragraphSpacing ?? 14}px` }}>
                    قال الإمام الشافعي رحمه الله: «العلمُ صيدٌ والكتابةُ قيدُه، قيّد صيودَك بالحبالِ الواثقة».
                  </p>
                  <p>
                    هذه فقرة تجريبية توضّح تباعد الأسطر والمسافة الرأسية بين الفقرات ونوع الخط المختار قبل العودة إلى المحرر.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 4: UI VISIBILITY & DECLUTTERING (SPACE SAVER)             */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('visibility_declutter') && (
            <div className="space-y-6">
              <div className="border-b border-slate-800 pb-3">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Eye className="w-4 h-4 text-purple-400" />
                  <span>4. إظهار وإخفاء عناصر الواجهة لتوفير المساحة (Declutter & Space Saver)</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  أي قسم أو شريط تشعر أنه يأخذ مساحة غير ضرورية يمكنك إخفاؤه فوراً بضغطة زر.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {[
                  {
                    key: 'showSidebarHeaderSubtitle',
                    label: 'إظهار الوصف الفرعي تحت عنوان "جامع المسائل" في الشريط الجانبي',
                    desc: 'إخفاؤه يوفر مساحة رأسية في أعلى الشريط الجانبي',
                  },
                  {
                    key: 'showSidebarSearch',
                    label: 'إظهار حقل البحث السريع في الشريط الجانبي',
                    desc: 'يمكنك الاعتماد على Ctrl+K وإخفاء حقل البحث لتوفير مساحة للمجلدات',
                  },
                  {
                    key: 'showQuickDraftButton',
                    label: 'إظهار زر (+ Draft) الأخضر بجانب زر مسألة جديدة',
                    desc: 'زر الإنشاء السريع للمسودات والاقتباسات',
                  },
                  {
                    key: 'showSidebarNavCounts',
                    label: 'إظهار عدادات الأرقام بجانب القوائم العامة (كافة المسائل / المفضلة)',
                    desc: 'إخفاء الأرقام يجعل القائمة أنظف وأقل ازدحاماً',
                  },
                  {
                    key: 'showFolderCounts',
                    label: 'إظهار عدد المسائل بجانب كل مجلد وباب',
                    desc: 'إخفاؤه يترك مساحة أكبر لأسماء المجلدات الطويلة',
                  },
                  {
                    key: 'showSidebarTagsSection',
                    label: 'إظهار قسم "الوسوم الموضوعية" في أسفل الشريط الجانبي',
                    desc: 'إخفاؤه يمنح شجرة المجلدات كامل طول الشريط الجانبي',
                  },
                  {
                    key: 'showEditorToolbar',
                    label: 'إظهار شريط أدوات التنسيق العلوي في المحرر',
                    desc: 'إخفاؤه يوسع مساحة القراءة والكتابة (تظل اختصارات الكيبورد و / تعمل)',
                  },
                  {
                    key: 'showOpenTabsBar',
                    label: 'إظهار شريط التبويبات المفتوحة الرفيع أعلى المحرر',
                    desc: 'شريط تبويبات رفيع (~30px) للتنقل السريع بين المسائل المفتوحة مع تذكر موضع التمرير',
                  },
                  {
                    key: 'showDocumentMetaBar',
                    label: 'إظهار شريط بيانات المسألة (المجلد، التاريخ، التصدير، التثبيت)',
                    desc: 'إخفاؤه يجعل العنوان في أعلى الورقة مباشرة',
                  },
                  {
                    key: 'showTagsRibbon',
                    label: 'إظهار شريط الوسوم (#Tags) تحت عنوان المسألة',
                    desc: 'إخفاؤه يقرب بداية النص من عنوان المسألة',
                  },
                  {
                    key: 'showRelatedCardsBelowDocument',
                    label: 'إظهار شبكة "بطاقات المبحث ذات الصلة" أسفل الورقة',
                    desc: 'إخفاؤه يمنع ظهور البطاقات المقترحة في نهاية المستند',
                  },
                  {
                    key: 'showEditorFooterNote',
                    label: 'إظهار سطر حالة الحفظ التلقائي أسفل الورقة',
                    desc: 'إخفاء التذييل السفلي تحت الورقة',
                  },
                ].map((item) => {
                  const isChecked = (settings as any)[item.key] !== false;
                  return (
                    <label
                      key={item.key}
                      className="flex items-start justify-between gap-3 p-4 rounded-xl bg-slate-950 border border-slate-800 hover:border-slate-700 cursor-pointer transition select-none"
                    >
                      <div className="space-y-1">
                        <span className="text-xs font-extrabold text-white block">{item.label}</span>
                        <span className="text-[11px] text-slate-400 block">{item.desc}</span>
                      </div>
                      <input
                        id={`toggle-${item.key}`}
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => onUpdateSettings({ [item.key]: e.target.checked } as any)}
                        className="w-4 h-4 mt-0.5 accent-purple-500 rounded cursor-pointer shrink-0"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 5: PAPER SURFACE, BORDERS & THEME                         */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('paper_theme') && (
            <div className="space-y-6">
              <div className="border-b border-slate-800 pb-3">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Palette className="w-4 h-4 text-rose-400" />
                  <span>5. لون الورقة والحدود والظلال (Paper Surface & Borders)</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  خصص لون ورقة القراءة والكتابة، وتخلص من الحواف أو الظلال حسب رغبتك.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { id: 'pure-white', label: 'أبيض ناصع (#FFFFFF)', previewBg: '#FFFFFF' },
                  { id: 'warm-cream', label: 'كريمي دافئ (#FBF9F3)', previewBg: '#FBF9F3' },
                  { id: 'sepia', label: 'ورق تراثي (#F4ECD8)', previewBg: '#F4ECD8' },
                  { id: 'soft-stone', label: 'حجري هادئ (#F6F5F2)', previewBg: '#F6F5F2' },
                ].map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => onUpdateSettings({ paperBackground: bg.id as any })}
                    className={`p-3.5 rounded-xl border text-right transition cursor-pointer flex flex-col gap-2 ${
                      (settings.paperBackground || 'pure-white') === bg.id
                        ? 'bg-rose-950/30 border-rose-500 text-white font-extrabold'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div
                      className="w-full h-8 rounded-lg border border-stone-300"
                      style={{ backgroundColor: bg.previewBg }}
                    />
                    <span className="text-xs">{bg.label}</span>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <label className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-bold text-white">إظهار إطار وحدود الورقة</span>
                  <input
                    type="checkbox"
                    checked={settings.paperBorderVisible !== false}
                    onChange={(e) => onUpdateSettings({ paperBorderVisible: e.target.checked })}
                    className="w-4 h-4 accent-rose-500 rounded cursor-pointer"
                  />
                </label>

                <label className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-bold text-white">إظهار ظل الورقة (Shadow)</span>
                  <input
                    type="checkbox"
                    checked={settings.paperShadowVisible !== false}
                    onChange={(e) => onUpdateSettings({ paperShadowVisible: e.target.checked })}
                    className="w-4 h-4 accent-rose-500 rounded cursor-pointer"
                  />
                </label>

                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">استدارة زوايا الورقة</span>
                    <span className="text-rose-400 font-mono">{settings.paperBorderRadius ?? 16}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={32}
                    step={2}
                    value={settings.paperBorderRadius ?? 16}
                    onChange={(e) => onUpdateSettings({ paperBorderRadius: parseInt(e.target.value, 10) })}
                    className="w-full accent-rose-500 cursor-pointer"
                  />
                </div>
              </div>
            </div>
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 6: WORKFLOW, DRAFTS, FOLDERS & RAM                        */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('workflow_ram') && (
            <div className="space-y-6">
              <div className="border-b border-slate-800 pb-3">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Zap className="w-4 h-4 text-cyan-400" />
                  <span>6. سلوك المسودات (+ Draft) والمجلدات وتوفير الرام</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  تخصيص أداة اللصق السريع للمسودات والاقتباسات، التحكم في فتح المجلدات، وإدارة الذاكرة.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <span className="text-xs font-extrabold text-white block">
                      لصق الحافظة تلقائياً فور الضغط على (+ Draft)
                    </span>
                    <span className="text-[11px] text-slate-400 block mt-0.5">
                      ينشئ مسودة جديدة في مجلد Draft ويلصق ما نسخته فوراً بضغطة واحدة
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.autoPasteOnDraft)}
                    onChange={(e) => {
                      const next = e.target.checked;
                      onUpdateSettings({ autoPasteOnDraft: next });
                      try {
                        window.localStorage.setItem('aljami_auto_paste_on_draft', next ? 'true' : 'false');
                      } catch {
                        // ignore
                      }
                    }}
                    className="w-4 h-4 mt-0.5 accent-cyan-500 rounded cursor-pointer shrink-0"
                  />
                </label>

                <label className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <span className="text-xs font-extrabold text-white block">
                      لصق المسودة داخل صندوق اقتباس علمي مؤطر
                    </span>
                    <span className="text-[11px] text-slate-400 block mt-0.5">
                      مفيد جداً عند جمع النقولات والاقتباسات السريعة
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.draftPasteAsQuote)}
                    onChange={(e) => onUpdateSettings({ draftPasteAsQuote: e.target.checked })}
                    className="w-4 h-4 mt-0.5 accent-cyan-500 rounded cursor-pointer shrink-0"
                  />
                </label>

                <label className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <span className="text-xs font-extrabold text-white block">
                      تسمية المسودة تلقائياً من أول سطر عند اللصق التلقائي
                    </span>
                    <span className="text-[11px] text-slate-400 block mt-0.5">
                      إن كان معطلاً، تُرقّم تلقائياً: مسألة جديدة 1، مسألة جديدة 2...
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.autoTitleDraftFromText)}
                    onChange={(e) => onUpdateSettings({ autoTitleDraftFromText: e.target.checked })}
                    className="w-4 h-4 mt-0.5 accent-cyan-500 rounded cursor-pointer shrink-0"
                  />
                </label>

                <label className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <span className="text-xs font-extrabold text-white block">
                      فتح لوحة المسائل تلقائياً عند النقر على أي مجلد
                    </span>
                    <span className="text-[11px] text-slate-400 block mt-0.5">
                      يعرض مسائل القسم فوراً في اللوحة الجانبية بدون تمرير
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.autoOpenDrawerOnFolderClick !== false}
                    onChange={(e) => onUpdateSettings({ autoOpenDrawerOnFolderClick: e.target.checked })}
                    className="w-4 h-4 mt-0.5 accent-cyan-500 rounded cursor-pointer shrink-0"
                  />
                </label>

                {/* Default Masala Title Prefix */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <span className="text-xs font-bold text-white block">
                    البادئة الافتراضية لترقيم المسائل الجديدة (مثلاً: مسألة جديدة 1)
                  </span>
                  <input
                    type="text"
                    value={settings.defaultMasalaTitlePrefix ?? 'مسألة جديدة'}
                    onChange={(e) => onUpdateSettings({ defaultMasalaTitlePrefix: e.target.value })}
                    placeholder="مسألة جديدة"
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-cyan-500"
                  />
                </div>

                {/* Auto-save delay */}
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">سرعة الحفظ التلقائي بعد التوقف عن الكتابة</span>
                    <span className="text-cyan-400 font-mono">{settings.autoSaveDelay}ms</span>
                  </div>
                  <input
                    type="range"
                    min={400}
                    max={3000}
                    step={200}
                    value={settings.autoSaveDelay}
                    onChange={(e) => onUpdateSettings({ autoSaveDelay: parseInt(e.target.value, 10) })}
                    className="w-full accent-cyan-500 cursor-pointer"
                  />
                </div>
              </div>

              {/* Folder Expand/Collapse Quick Control & Low-RAM Mode */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                  <span className="text-xs font-extrabold text-white block">
                    التحكم السريع في طي أو فتح شجرة المجلدات
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCollapseOrExpandAllFolders(false)}
                      className="flex-1 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 transition cursor-pointer"
                    >
                      طي جميع المجلدات (توفير مساحة)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCollapseOrExpandAllFolders(true)}
                      className="flex-1 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 transition cursor-pointer"
                    >
                      توسيع جميع المجلدات
                    </button>
                  </div>
                  {foldersCollapsedNotice && (
                    <p className="text-[11px] text-emerald-400 font-bold">{foldersCollapsedNotice}</p>
                  )}
                </div>

                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3">
                  <div>
                    <span className="text-xs font-extrabold text-white block">
                      وضع التوفير الفائق للذاكرة (Low-RAM Mode)
                    </span>
                    <span className="text-[11px] text-slate-400 block mt-0.5">
                      تقليص الكاش وإيقاف الزخارف مع إبقاء تسريع GPU 60fps نشطاً
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.lowRamMode)}
                    onChange={(e) => onUpdateSettings({ lowRamMode: e.target.checked })}
                    className="w-5 h-5 accent-cyan-500 rounded cursor-pointer shrink-0"
                  />
                </div>

                {onTrimMemoryNow && (
                  <div className="md:col-span-2 p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <span className="text-xs font-extrabold text-white block">
                          تحرير الذاكرة الفوري في الخلفية (Idle RAM Trim)
                        </span>
                        <span className="text-[11px] text-slate-400 block mt-0.5">
                          يقوم التطبيق تلقائياً بتحرير الذاكرة عند التصغير أو الانتقال إلى تطبيق أو لعبة أخرى (Alt-Tab)، ويمكنك تشغيله يدوياً الآن دون إغلاق المسألة المفتوحة.
                        </span>
                      </div>
                      <button
                        type="button"
                        data-testid="settings-trim-memory-btn"
                        disabled={trimmingMemory}
                        onClick={() => void handleTrimMemoryNow()}
                        className="px-3.5 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-300 text-xs font-bold transition whitespace-nowrap cursor-pointer disabled:opacity-60 shrink-0"
                      >
                        {trimmingMemory ? 'جارٍ التحرير...' : 'تحرير الذاكرة الآن'}
                      </button>
                    </div>
                    {memoryTrimNotice && (
                      <p
                        data-testid="settings-trim-memory-notice"
                        className="text-[11px] text-emerald-400 font-bold"
                      >
                        {memoryTrimNotice}
                      </p>
                    )}
                  </div>
                )}

                {/* Startup View Selector */}
                <div className="md:col-span-2 p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                  <span className="text-xs font-extrabold text-white block">
                    الواجهة الافتراضية عند تشغيل التطبيق (Startup View)
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {[
                      {
                        id: 'restore' as const,
                        label: 'المحرر واستعادة التبويبات (الوضع الحالي)',
                      },
                      {
                        id: 'workbench' as const,
                        label: 'فتح طاولة العمل والمختارات تلقائياً (Workbench)',
                      },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        id={`setting-startup-view-${opt.id}`}
                        type="button"
                        onClick={() => onUpdateSettings({ startupView: opt.id })}
                        className={`p-2.5 rounded-lg border text-xs font-bold text-right transition cursor-pointer ${
                          (settings.startupView ?? 'restore') === opt.id
                            ? 'bg-cyan-950/60 border-cyan-500 text-cyan-200'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 8: MEDIA, AUDIO/VIDEO & IMAGES                            */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('media_images') && (
            <MediaImagesSettingsTab settings={settings} onUpdateSettings={onUpdateSettings} />
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 9: EDITOR BEHAVIOR, FOOTNOTES & READING                   */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('editor_reading') && (
            <EditorReadingSettingsTab settings={settings} onUpdateSettings={onUpdateSettings} />
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 10: MODULES, HEADER, EXPORT & SHORTCUTS                   */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('modules_export') && (
            <ModulesExportSettingsTab settings={settings} onUpdateSettings={onUpdateSettings} />
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 7: VAULT, BULK EXPORT & BACKUP                            */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('vault_backup') && (
            <div className="space-y-6">
              <div className="border-b border-slate-800 pb-3">
                <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                  <Database className="w-4 h-4 text-teal-400" />
                  <span>10. الخزانة والتصدير الشامل والنسخ الاحتياطي (Vault & Backup)</span>
                </h2>
                <p className="text-xs text-slate-400 mt-1">
                  جميع أدوات التصدير الشامل والاستيراد ومسار الخزانة (التي أُزيلت من أسفل الشريط الجانبي لتوفير المساحة) متاحة هنا بالكامل.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {onOpenBulkExport && (
                  <button
                    type="button"
                    onClick={onOpenBulkExport}
                    className="p-5 rounded-2xl bg-amber-950/40 hover:bg-amber-900/50 border border-amber-700/60 text-right transition cursor-pointer space-y-2"
                  >
                    <BookOpen className="w-6 h-6 text-amber-400" />
                    <div className="text-sm font-extrabold text-white">تصدير شامل للمسائل والأبواب</div>
                    <p className="text-xs text-slate-400">
                      تصدير جميع المسائل ({masailCount}) أو أبواب محددة ككتاب موحد (Word / HTML / Markdown / JSON).
                    </p>
                  </button>
                )}

                {onOpenImport && (
                  <button
                    type="button"
                    onClick={onOpenImport}
                    className="p-5 rounded-2xl bg-slate-950 hover:bg-slate-900 border border-slate-800 text-right transition cursor-pointer space-y-2"
                  >
                    <Upload className="w-6 h-6 text-emerald-400" />
                    <div className="text-sm font-extrabold text-white">استيراد نسخة أو ملفات</div>
                    <p className="text-xs text-slate-400">
                      استعادة نسخة احتياطية سابقة أو دمج ملفات مسائل داخل خزانتك الحالية بأمان.
                    </p>
                  </button>
                )}

                <a
                  href="/api/backup/universal"
                  className="p-5 rounded-2xl bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-700/60 text-right transition cursor-pointer space-y-2 block"
                >
                  <Download className="w-6 h-6 text-emerald-400" />
                  <div className="text-sm font-extrabold text-white">تنزيل أرشيف الخزانة الكامل (.ZIP)</div>
                  <p className="text-xs text-slate-400">
                    نسخة احتياطية مضغوطة تجمع كافة المسائل والمجلدات وبيانات حافظ الصحابة.
                  </p>
                </a>
              </div>

              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-white flex items-center gap-2">
                    <FolderOpen className="w-4 h-4 text-amber-400" />
                    <span>مسار الخزانة المحلية على الجهاز (AlJami_Vault)</span>
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800 text-[10px] font-bold">
                    الخزانة نشطة
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    value={vaultPathDraft}
                    onChange={(e) => setVaultPathDraft(e.target.value)}
                    className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-emerald-400 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    disabled={switchingVault || !vaultPathDraft.trim() || vaultPathDraft.trim() === (settings.vaultPath || '').trim()}
                    onClick={async () => {
                      const nextPath = vaultPathDraft.trim();
                      if (!nextPath) return;
                      setSwitchingVault(true);
                      setVaultSwitchNotice(null);
                      try {
                        const res = await fetch('/api/vault/switch-path', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ vaultPath: nextPath }),
                        });
                        const data = await res.json().catch(() => null);
                        if (!res.ok || !data?.success) {
                          setVaultSwitchNotice(data?.error || 'تعذر تبديل مسار الخزانة');
                        } else {
                          setVaultPathDraft(data.vaultPath || nextPath);
                          setVaultSwitchNotice('تم تبديل الخزانة النشطة بنجاح');
                          await onReloadVault?.();
                        }
                      } catch {
                        setVaultSwitchNotice('تعذر الاتصال بالخادم لتبديل المسار');
                      } finally {
                        setSwitchingVault(false);
                      }
                    }}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold shrink-0 cursor-pointer"
                  >
                    {switchingVault ? 'جارٍ التبديل...' : 'تبديل المسار'}
                  </button>
                </div>
                {vaultSwitchNotice && (
                  <p className="text-[11px] text-amber-300 font-semibold">{vaultSwitchNotice}</p>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-slate-900">
                  <span className="text-xs text-slate-400">إعادة تعيين الكاش المحلي للمتصفح</span>
                  <button
                    type="button"
                    onClick={handleClearCache}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    {cacheCleared ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>تم التفريغ!</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
                        <span>تفريغ الكاش المؤقت</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              <AutoDbBackupsCard onReloadVault={onReloadVault} />

              {/* Backup Retention & Trash Auto-Purge */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-white">الحد الأقصى للنسخ التلقائية المحفوظة</span>
                    <span className="text-teal-400 font-mono">{settings.maxAutoBackups ?? 5}</span>
                  </div>
                  <input
                    id="slider-max-auto-backups"
                    type="range"
                    min={3}
                    max={30}
                    step={1}
                    value={settings.maxAutoBackups ?? 5}
                    onChange={(e) =>
                      onUpdateSettings({ maxAutoBackups: parseInt(e.target.value, 10) })
                    }
                    className="w-full accent-teal-500 cursor-pointer"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500">
                    <span>3 نسخ</span>
                    <span>الافتراضي (5)</span>
                    <span>30 نسخة</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                  <span className="text-xs font-extrabold text-white block">
                    الحذف النهائي التلقائي لسلة المهملات (Auto-Purge)
                  </span>
                  <select
                    id="select-trash-retention-days"
                    value={settings.trashRetentionDays ?? 0}
                    onChange={(e) =>
                      onUpdateSettings({
                        trashRetentionDays: parseInt(e.target.value, 10) as AppSettings['trashRetentionDays'],
                      })
                    }
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-teal-500"
                  >
                    <option value={0}>أبداً — احتفاظ دائم حتى تحذفها يدوياً (افتراضي)</option>
                    <option value={7}>تنظيف المسائل المحذوفة الأقدم من 7 أيام</option>
                    <option value={30}>تنظيف المسائل المحذوفة الأقدم من 30 يوماً</option>
                    <option value={90}>تنظيف المسائل المحذوفة الأقدم من 90 يوماً</option>
                  </select>
                </div>
              </div>

              <DbCompressionCard />

              <UnusedAttachmentsCard />

              <SettingsPortabilityCard settings={settings} onUpdateSettings={onUpdateSettings} />
            </div>
          )}

          {/* ------------------------------------------------------------- */}
          {/* TAB 11: AI RESEARCH COPILOT & SHAMELA MCP                     */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('ai_shamela') && (
            <AiShamelaSettingsTab settings={settings} onUpdateSettings={onUpdateSettings} />
          )}
        </div>
      </div>
    </div>
  );
};
