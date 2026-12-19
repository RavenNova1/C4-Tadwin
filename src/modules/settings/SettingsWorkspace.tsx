import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
const ManualsHubTab = lazy(() =>
  import('./ManualsHubTab').then((m) => ({ default: m.ManualsHubTab }))
);
import { AppSettings, Folder } from '../../types';
import { saveExpandedFolders } from '../../utils/sidebarStateHelpers';
import {
  clearTransientLocalStorageCache,
  matchesSettingsTab,
  resolveMasailCanvasColor,
} from '../../utils/settingsHelpers';
import {
  downloadAndInstallFont,
  FontStatusItem,
  resolveFontFamilyCss,
  syncLocalFontsFromServer,
} from '../../utils/fontLoader';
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
  | 'ai_shamela'
  | 'manuals';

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
  const [activeTab, setActiveTab] = useState<SettingsTabId>('paper_theme');
  const [settingsSearch, setSettingsSearch] = useState('');
  const [cacheCleared, setCacheCleared] = useState(false);
  const [trimmingMemory, setTrimmingMemory] = useState(false);
  const [memoryTrimNotice, setMemoryTrimNotice] = useState<string | null>(null);
  const [foldersCollapsedNotice, setFoldersCollapsedNotice] = useState<string | null>(null);
  const [presetNotice, setPresetNotice] = useState<string | null>(null);
  const [vaultPathDraft, setVaultPathDraft] = useState(settings.vaultPath || '');
  const [switchingVault, setSwitchingVault] = useState(false);
  const [vaultSwitchNotice, setVaultSwitchNotice] = useState<string | null>(null);
  const [fontStatuses, setFontStatuses] = useState<Record<string, FontStatusItem>>({});
  const [downloadingFontId, setDownloadingFontId] = useState<string | null>(null);
  const [fontNotice, setFontNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    void syncLocalFontsFromServer().then((list) => {
      const map: Record<string, FontStatusItem> = {};
      for (const item of list) map[item.id] = item;
      setFontStatuses(map);
    });
  }, []);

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

  const handleDownloadFont = async (fontId: string) => {
    setDownloadingFontId(fontId);
    setFontNotice(null);
    const res = await downloadAndInstallFont(fontId);
    if (res.success && res.font) {
      setFontStatuses((prev) => ({ ...prev, [fontId]: res.font! }));
      onUpdateSettings({ fontFamily: fontId as any });
      setFontNotice({
        kind: 'ok',
        text: `تم تنزيل وتثبيت خط "${fontId}" (.ttf) في خطوط ويندوز وتفعيله فوراً.`,
      });
    } else {
      setFontNotice({
        kind: 'err',
        text: res.error || `تعذر تنزيل خط "${fontId}".`,
      });
    }
    setDownloadingFontId(null);
  };

  const navTabs: {
    id: SettingsTabId;
    label: string;
    sub: string;
    group: string;
    icon: React.ReactNode;
    keywords: string[];
  }[] = [
    {
      id: 'paper_theme',
      label: 'المظهر ولون الورقة',
      sub: 'لون خلفية المحرر، الحواف، والظلال',
      group: 'المظهر والخطوط',
      icon: <Palette className="w-4 h-4 text-stone-600" />,
      keywords: ['مظهر', 'لون', 'ورقة', 'حدود', 'ظل', 'سيبيا', 'كريمي', 'أبيض', 'حواف', 'paper', 'theme', 'border', 'shadow'],
    },
    {
      id: 'editor_typography',
      label: 'الخطوط والطباعة',
      sub: 'نوع الخط وتنزيله (.ttf)، الحجم، والتباعد',
      group: 'المظهر والخطوط',
      icon: <Type className="w-4 h-4 text-stone-600" />,
      keywords: ['خط', 'خطوط', 'الأميري', 'القاهرة', 'شهرزاد', 'النسخ', 'تجوال', 'حجم', 'سماكة', 'تباعد', 'أسطر', 'حروف', 'كلمات', 'فقرات', 'محاذاة', 'ttf', 'font', 'typography', 'letter', 'spacing'],
    },
    {
      id: 'sidebar_cards',
      label: 'خطوط القوائم والبطاقات',
      sub: 'حجم وسماكة خط الشريط الجانبي والدرج',
      group: 'المظهر والخطوط',
      icon: <PanelRight className="w-4 h-4 text-stone-600" />,
      keywords: ['القوائم', 'البطاقات', 'الشريط الجانبي', 'الدرج', 'مقتطف', 'المجلدات', 'sidebar', 'drawer', 'cards'],
    },
    {
      id: 'layout_spacing',
      label: 'أبعاد اللوحات والهوامش',
      sub: 'عرض القوائم، عرض الورقة، وكثافة الشريط',
      group: 'المساحة والعرض',
      icon: <Layout className="w-4 h-4 text-stone-600" />,
      keywords: ['أبعاد', 'مسافات', 'هوامش', 'عرض', 'الشريط الجانبي', 'المحرر', 'الورقة', 'العلوي', 'layout', 'width', 'padding', 'header'],
    },
    {
      id: 'visibility_declutter',
      label: 'إظهار وإخفاء العناصر',
      sub: 'إخفاء أي شريط أو عنصر لا تحتاجه',
      group: 'المساحة والعرض',
      icon: <Eye className="w-4 h-4 text-stone-600" />,
      keywords: ['إظهار', 'إخفاء', 'عناصر', 'شريط', 'وسوم', 'مسودة', 'عداد', 'مساحة', 'visibility', 'declutter', 'hide'],
    },
    {
      id: 'editor_reading',
      label: 'سلوك المحرر والقراءة',
      sub: 'الحواشي، التدقيق، المطويات، والتلوين',
      group: 'المحرر وسير العمل',
      icon: <BookOpenCheck className="w-4 h-4 text-stone-600" />,
      keywords: ['محرر', 'كتل', 'نوشن', 'notion', 'blocks', 'مقابض', 'ظاهرة', 'إزاحة', 'سحب', 'حاشية', 'حواشي', 'هامش', 'معاينة', 'كلمات', 'وقت القراءة', 'تدقيق إملائي', 'مطوية', 'مطويات', 'أسهم', 'شبكة', 'حذف', 'تأكيد', 'تلوين', 'اختصار', 'حبر', 'لون', 'quickInkColor', 'quickInkShortcut', 'color', 'shortcut', 'footnote', 'word', 'count', 'spellcheck', 'toggle', 'indent', 'always', 'reading', 'grid'],
    },
    {
      id: 'workflow_ram',
      label: 'سير العمل والذاكرة',
      sub: 'شاشة البداية، المسودات، طي المجلدات، والرام',
      group: 'المحرر وسير العمل',
      icon: <Cpu className="w-4 h-4 text-stone-600" />,
      keywords: ['مسودة', 'لصق', 'حافظة', 'حفظ تلقائي', 'مجلدات', 'طي', 'رام', 'ذاكرة', 'أداء', 'بداية', 'طاولة العمل', 'startup', 'workbench', 'draft', 'ram', 'autosave', 'folder'],
    },
    {
      id: 'media_images',
      label: 'الصوت والفيديو والصور',
      sub: 'السرعة، القفز، التكرار، وعرض الصور',
      group: 'الوسائط والأقسام',
      icon: <Film className="w-4 h-4 text-stone-600" />,
      keywords: ['صوت', 'فيديو', 'صور', 'صورة', 'سرعة', 'تكرار', 'قفز', 'ثواني', 'مصدر', 'رمادي', 'تعليق', 'مقطع', 'mp3', 'mp4', 'video', 'audio', 'image', 'loop', 'speed', 'skip', 'caption'],
    },
    {
      id: 'modules_export',
      label: 'الأقسام والتصدير والاختصارات',
      sub: 'ترتيب التبويبات، التصدير، والاختصارات',
      group: 'الوسائط والأقسام',
      icon: <Layers className="w-4 h-4 text-stone-600" />,
      keywords: ['أقسام', 'حديث', 'تخريج', 'متن', 'سند', 'فروق', 'تدبر', 'قرآن', 'المصحف', 'ترتيب التبويبات', 'التبويبات', 'المساعد العلمي', 'ذكاء', 'تعطيل', 'تفعيل', 'ai', 'خريطة المعرفة', 'حافظ الصحابة', 'المكتبة', 'الفواصل', 'تصدير', 'فهرس', 'بسملة', 'مؤلف', 'صفحة', 'a4', 'b5', 'letter', 'اختصارات', 'لوحة المفاتيح', 'quran', 'hadith', 'tabs', 'graph', 'sahabah', 'bookmarks', 'export', 'font', 'toc', 'shortcuts'],
    },
    {
      id: 'ai_shamela',
      label: 'المساعد العلمي والشاملة',
      sub: 'LM Studio، Ollama، Gemini، والمكتبة الشاملة',
      group: 'الوسائط والأقسام',
      icon: <Sparkles className="w-4 h-4 text-stone-600" />,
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
    {
      id: 'vault_backup',
      label: 'الخزانة والنسخ الاحتياطي',
      sub: 'مسار الخزانة، النسخ التلقائي، الضغط، والمرفقات',
      group: 'النظام والبيانات',
      icon: <Database className="w-4 h-4 text-stone-600" />,
      keywords: ['خزانة', 'نسخ احتياطي', 'احتفاظ', 'تلقائية', 'سلة المهملات', 'حذف تلقائي', 'استيراد', 'تصدير', 'مسار', 'كاش', 'مرفقات', 'صور', 'غير مستخدمة', 'تنظيف', 'ضغط', 'دليل الضغط', 'مساحة', 'وسائط', 'hadith.db', 'zip', 'json', 'vault', 'backup', 'retention', 'trash', 'cache', 'restore', 'attachments', 'unused', 'cleanup', 'media', 'zstd', 'compress', 'compression', 'vacuum'],
    },
    {
      id: 'manuals',
      label: 'الأدلة والمخططات',
      sub: 'دليل الضغط للذكاء الاصطناعي، README، والمواصفات',
      group: 'النظام والبيانات',
      icon: <BookOpenCheck className="w-4 h-4 text-emerald-700" />,
      keywords: ['أدلة', 'دليل', 'شروحات', 'مخطط', 'ضغط', 'readme', 'hadith.db', 'blueprint', 'manual', 'docs', 'الذكاء الاصطناعي', 'مواصفات'],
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
    <div id="settings-workspace" className="h-full flex flex-col bg-[#E6E1D8] text-stone-900" dir="rtl">
      {/* Top Action Header */}
      <div className="border-b border-[#D5CEC2] bg-[#EFECE6] px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {onReturnToJami3 && (
            <button
              id="settings-back-to-editor-btn"
              type="button"
              onClick={onReturnToJami3}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-sm font-bold transition cursor-pointer shadow-sm"
              title="العودة إلى جامع المسائل ومشاهدة التعديلات"
            >
              <ArrowRight className="w-4 h-4" />
              <span>العودة للمحرر</span>
            </button>
          )}
          <div className="p-2 rounded-xl bg-[#E3DDD2] text-stone-600 border border-[#CFC8BB]">
            <Sliders className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-stone-900">
              إعدادات جامع المسائل
            </h1>
            <p className="text-[13px] text-stone-600">
              تخصيص المظهر والخطوط، سلوك المحرر، الوسائط، النسخ الاحتياطي، والذكاء الاصطناعي
            </p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          {presetNotice && (
            <span className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[13px] font-semibold">
              {presetNotice}
            </span>
          )}

          {onOpenBulkExport && (
            <button
              id="settings-bulk-export-btn"
              type="button"
              onClick={onOpenBulkExport}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F5F2EB] hover:bg-[#E3DDD2] text-stone-700 border border-[#CFC8BB] text-xs font-semibold transition cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-stone-600" />
              <span>تصدير شامل</span>
            </button>
          )}

          {onOpenImport && (
            <button
              id="settings-import-btn"
              type="button"
              onClick={onOpenImport}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F5F2EB] hover:bg-[#E3DDD2] text-stone-700 border border-[#CFC8BB] text-xs font-semibold transition cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-stone-600" />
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
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F5F2EB] hover:bg-rose-50 text-rose-700 border border-[#CFC8BB] hover:border-rose-300 text-xs font-semibold transition cursor-pointer"
              title="إعادة جميع المسافات والخطوط والأبعاد إلى الوضع الافتراضي"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>استعادة الافتراضي</span>
            </button>
          )}
        </div>
      </div>

      {/* Quick One-Click Layout Presets Bar */}
      <div className="bg-[#E9E5DC] border-b border-[#D5CEC2] px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-stone-700">
          <Sparkles className="w-4 h-4 text-stone-600" />
          <span>أنماط جاهزة سريعة (ضغطة واحدة):</span>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          <button
            id="preset-ultra-compact"
            type="button"
            onClick={() => applyPreset('ultra_compact')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-[#EDE9E0] hover:border-stone-400 border border-[#D5CEC2] text-xs font-medium text-stone-700 shadow-2xs transition cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5 text-stone-600" />
            <span>مضغوط لتوفير أقصى مساحة</span>
          </button>

          <button
            id="preset-balanced"
            type="button"
            onClick={() => applyPreset('balanced')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-[#EDE9E0] hover:border-stone-400 border border-[#D5CEC2] text-xs font-medium text-stone-700 shadow-2xs transition cursor-pointer"
          >
            <Check className="w-3.5 h-3.5 text-stone-600" />
            <span>متوازن (الافتراضي)</span>
          </button>

          <button
            id="preset-large-readable"
            type="button"
            onClick={() => applyPreset('large_readable')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-[#EDE9E0] hover:border-stone-400 border border-[#D5CEC2] text-xs font-medium text-stone-700 shadow-2xs transition cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5 text-stone-600" />
            <span>خطوط كبيرة وعريضة وواضحة</span>
          </button>

          <button
            id="preset-zen-writer"
            type="button"
            onClick={() => applyPreset('zen_writer')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-[#EDE9E0] hover:border-stone-400 border border-[#D5CEC2] text-xs font-medium text-stone-700 shadow-2xs transition cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-stone-600" />
            <span>ورقة صافية بلا حدود ولا زوائد</span>
          </button>
        </div>
      </div>

      {/* Main Layout: Right Navigation + Left Scrollable Settings Controls */}
      <div className="flex-1 flex overflow-hidden max-w-7xl mx-auto w-full p-4 sm:p-6 gap-6">
        {/* Category Navigation Sidebar */}
        <div className="w-72 flex flex-col gap-2 shrink-0 overflow-y-auto custom-scrollbar">
          <div className="relative mb-1">
            <Search className="w-3.5 h-3.5 text-stone-600 absolute right-3 top-2.5" />
            <input
              id="settings-search-input"
              type="text"
              value={settingsSearch}
              onChange={(e) => setSettingsSearch(e.target.value)}
              placeholder="ابحث داخل الإعدادات (مثلاً: فيديو، حواشي، خط)..."
              aria-label="البحث داخل الإعدادات"
              className="w-full bg-[#F5F2EB] border border-[#D5CEC2] rounded-xl pr-8 pl-8 py-2 text-xs text-stone-900 placeholder:text-stone-600 focus:outline-none focus:border-stone-400"
            />
            {isSearching && (
              <button
                id="settings-search-clear-btn"
                type="button"
                onClick={() => setSettingsSearch('')}
                aria-label="مسح البحث"
                title="مسح البحث"
                className="absolute left-2.5 top-2 p-0.5 text-stone-600 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {isSearching && (
            <div className="px-2 py-1 text-xs font-bold text-stone-700 flex items-center justify-between">
              <span>الأقسام المطابقة: {matchingTabIds.size}</span>
              <button
                type="button"
                onClick={() => setSettingsSearch('')}
                className="text-stone-600 hover:text-stone-900 underline cursor-pointer"
              >
                مسح البحث
              </button>
            </div>
          )}

          {navTabs.map((t, idx) => {
            const isMatched = !isSearching || matchingTabIds.has(t.id);
            const showGroupHeader = !isSearching && (idx === 0 || navTabs[idx - 1].group !== t.group);
            return (
              <React.Fragment key={t.id}>
                {showGroupHeader && (
                  <div className={`px-2.5 text-[13px] font-semibold text-stone-600 ${idx > 0 ? 'pt-3' : 'pt-1'}`}>
                    {t.group}
                  </div>
                )}
                <button
                  id={`settings-tab-${t.id}`}
                  type="button"
                  onClick={() => {
                    setActiveTab(t.id);
                    setSettingsSearch('');
                  }}
                  className={`w-full text-right p-2.5 rounded-xl transition flex items-start gap-2.5 cursor-pointer ${
                    activeTab === t.id && !isSearching
                      ? 'bg-[#F5F2EB] text-stone-900 border border-[#C4BCB0] shadow-2xs font-semibold'
                      : isMatched
                        ? 'text-stone-700 hover:bg-[#DDD7CB]/60 hover:text-stone-900 border border-transparent'
                        : 'text-stone-600 opacity-50 hover:opacity-85 border border-transparent'
                  }`}
                >
                  <div className="mt-0.5 shrink-0">{t.icon}</div>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-bold text-stone-900">{t.label}</div>
                    <div className="text-[13px] text-stone-700 leading-relaxed truncate mt-0.5">{t.sub}</div>
                  </div>
                </button>
              </React.Fragment>
            );
          })}
        </div>

        {/* Settings Main Content Area */}
        <div className="flex-1 bg-[#F2EFE8] border border-[#D5CEC2] rounded-2xl p-6 overflow-y-auto custom-scrollbar space-y-8 shadow-[0_1px_3px_rgba(28,25,23,0.04)]">
          {isSearching && matchingTabIds.size === 0 && (
            <div className="py-16 flex flex-col items-center justify-center text-center space-y-3">
              <Search className="w-10 h-10 text-stone-600" />
              <div className="text-sm font-extrabold text-stone-700">
                لا توجد إعدادات مطابقة لـ «{settingsSearch}»
              </div>
              <p className="text-[13px] text-stone-700 leading-relaxed">
                جرّب البحث بكلمات مثل: خط، فيديو، حواشي، خريطة، تصدير، رام، أو مسودة.
              </p>
              <button
                type="button"
                onClick={() => setSettingsSearch('')}
                className="px-4 py-2 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-[13px] font-semibold cursor-pointer transition"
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
              <div className="border-b border-[#D5CEC2] pb-3">
                <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
                  <Layout className="w-4 h-4 text-stone-600" />
                  <span>1. أبعاد اللوحات والمسافات والهوامش (Panels & Spacing)</span>
                </h2>
                <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
                  تحكم بالبكسل في عرض الشريط الجانبي، لوحة المسائل، مساحة الورقة، والهوامش الداخلية.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Sidebar Width */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">عرض الشريط الجانبي الأيمن (Sidebar Width)</span>
                    <span className="text-stone-600 font-mono">{settings.sidebarWidth ?? 320}px</span>
                  </div>
                  <input
                    id="slider-sidebar-width"
                    type="range"
                    min={220}
                    max={480}
                    step={5}
                    value={settings.sidebarWidth ?? 320}
                    onChange={(e) => onUpdateSettings({ sidebarWidth: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-stone-600">
                    <span>نحيف (220px)</span>
                    <span>متوسط (320px)</span>
                    <span>عريض جداً (480px)</span>
                  </div>
                </div>

                {/* Masail Drawer Width */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">عرض لوحة قائمة المسائل (Drawer Width)</span>
                    <span className="text-stone-600 font-mono">{settings.drawerWidth ?? 400}px</span>
                  </div>
                  <input
                    id="slider-drawer-width"
                    type="range"
                    min={280}
                    max={600}
                    step={10}
                    value={settings.drawerWidth ?? 400}
                    onChange={(e) => onUpdateSettings({ drawerWidth: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-stone-600">
                    <span>مضغوط (280px)</span>
                    <span>افتراضي (400px)</span>
                    <span>واسع (600px)</span>
                  </div>
                </div>

                {/* Editor Max Width */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">أقصى عرض لورقة الكتابة (Editor Max Width)</span>
                    <span className="text-emerald-700 font-mono">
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
                    className="w-full accent-stone-900 cursor-pointer disabled:opacity-40"
                  />
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-xs text-stone-600">تمديد الورقة لملء كامل المساحة المتبقية (100%)</span>
                    <input
                      id="toggle-full-width-editor"
                      type="checkbox"
                      checked={Boolean(settings.fullWidthEditor)}
                      onChange={(e) => onUpdateSettings({ fullWidthEditor: e.target.checked })}
                      className="w-4 h-4 accent-stone-900 rounded cursor-pointer"
                    />
                  </div>
                </div>

                {/* Top App Header Density */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <span className="text-[13px] font-semibold text-stone-900 block">
                    حجم الشريط العلوي الرئيسي (Top App Bar)
                  </span>
                  <p className="text-xs text-stone-600">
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
                        className={`py-2 px-3 rounded-lg text-[13px] font-semibold border transition cursor-pointer ${
                          (settings.headerDensity || 'comfortable') === h.id
                            ? 'bg-stone-900 text-white border-stone-900'
                            : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-600 hover:text-stone-900'
                        }`}
                      >
                        {h.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Paper Horizontal Padding */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">الهامش الداخلي الأفقي للورقة ( يمين ويسار )</span>
                    <span className="text-stone-600 font-mono">{settings.paperPaddingX ?? 48}px</span>
                  </div>
                  <input
                    id="slider-paper-padding-x"
                    type="range"
                    min={12}
                    max={96}
                    step={4}
                    value={settings.paperPaddingX ?? 48}
                    onChange={(e) => onUpdateSettings({ paperPaddingX: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-stone-600">
                    <span>ضيق جداً (12px)</span>
                    <span>قياسي (48px)</span>
                    <span>واسع (96px)</span>
                  </div>
                </div>

                {/* Paper Vertical Padding */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">الهامش الداخلي الرأسي للورقة ( أعلى وأسفل )</span>
                    <span className="text-stone-600 font-mono">{settings.paperPaddingY ?? 44}px</span>
                  </div>
                  <input
                    id="slider-paper-padding-y"
                    type="range"
                    min={12}
                    max={88}
                    step={4}
                    value={settings.paperPaddingY ?? 44}
                    onChange={(e) => onUpdateSettings({ paperPaddingY: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-stone-600">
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
              <div className="border-b border-[#D5CEC2] pb-3">
                <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
                  <PanelRight className="w-4 h-4 text-emerald-700" />
                  <span>2. خطوط ومسافات الشريط الجانبي وبطاقات المسائل</span>
                </h2>
                <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
                  كبّر أو صغّر خط المجلدات والأبواب، وتحكم في المسافات بين العناصر والبطاقات.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Sidebar Font Size */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">حجم خط الشريط الجانبي والمجلدات</span>
                    <span className="text-emerald-700 font-mono">{settings.sidebarFontSize ?? 15}px</span>
                  </div>
                  <input
                    id="slider-sidebar-font-size"
                    type="range"
                    min={12}
                    max={20}
                    step={0.5}
                    value={settings.sidebarFontSize ?? 15}
                    onChange={(e) => onUpdateSettings({ sidebarFontSize: parseFloat(e.target.value) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-stone-600">
                    <span>صغير (12px)</span>
                    <span>واضح (15px)</span>
                    <span>كبير جداً (20px)</span>
                  </div>
                </div>

                {/* Sidebar Font Weight */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <span className="text-[13px] font-semibold text-stone-900 block">سماكة خط الشريط الجانبي (Font Weight)</span>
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
                        className={`py-2 px-2 rounded-lg text-[13px] font-semibold border transition cursor-pointer ${
                          (settings.sidebarFontWeight || 'extrabold') === fw.id
                            ? 'bg-stone-900 text-white border-stone-900'
                            : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-600 hover:text-stone-900'
                        }`}
                      >
                        {fw.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Sidebar Item Vertical Padding */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">تباعد أزرار ومجلدات الشريط الجانبي رأسياً</span>
                    <span className="text-emerald-700 font-mono">{settings.sidebarItemPaddingY ?? 9}px</span>
                  </div>
                  <input
                    id="slider-sidebar-item-padding"
                    type="range"
                    min={4}
                    max={16}
                    step={1}
                    value={settings.sidebarItemPaddingY ?? 9}
                    onChange={(e) => onUpdateSettings({ sidebarItemPaddingY: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-stone-600">
                    <span>متراص لتوفير المساحة (4px)</span>
                    <span>متوازن (9px)</span>
                    <span>واسع (16px)</span>
                  </div>
                </div>

                {/* Sidebar Section Gap & Folder Indent */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
                  <div>
                    <div className="flex justify-between text-[13px] font-semibold mb-1">
                      <span className="text-stone-900">المسافة بين أقسام الشريط الجانبي</span>
                      <span className="text-emerald-700 font-mono">{settings.sidebarSectionGap ?? 16}px</span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={28}
                      step={2}
                      value={settings.sidebarSectionGap ?? 16}
                      onChange={(e) => onUpdateSettings({ sidebarSectionGap: parseInt(e.target.value, 10) })}
                      className="w-full accent-stone-900 cursor-pointer"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[13px] font-semibold mb-1">
                      <span className="text-stone-900">إزاحة المجلدات الفرعية (Subfolder Indent)</span>
                      <span className="text-emerald-700 font-mono">{settings.folderIndentSize ?? 16}px</span>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={32}
                      step={2}
                      value={settings.folderIndentSize ?? 16}
                      onChange={(e) => onUpdateSettings({ folderIndentSize: parseInt(e.target.value, 10) })}
                      className="w-full accent-stone-900 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Drawer Card Title & Snippet Font Sizes */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
                  <div>
                    <div className="flex justify-between text-[13px] font-semibold mb-1">
                      <span className="text-stone-900">حجم خط عنوان المسألة في اللوحة الجانبية</span>
                      <span className="text-stone-600 font-mono">{settings.drawerTitleFontSize ?? 16.5}px</span>
                    </div>
                    <input
                      type="range"
                      min={13}
                      max={22}
                      step={0.5}
                      value={settings.drawerTitleFontSize ?? 16.5}
                      onChange={(e) => onUpdateSettings({ drawerTitleFontSize: parseFloat(e.target.value) })}
                      className="w-full accent-stone-900 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[13px] font-semibold mb-1">
                      <span className="text-stone-900">حجم خط مقتطف المسألة (Snippet)</span>
                      <span className="text-stone-600 font-mono">{settings.drawerSnippetFontSize ?? 13.5}px</span>
                    </div>
                    <input
                      type="range"
                      min={11}
                      max={18}
                      step={0.5}
                      value={settings.drawerSnippetFontSize ?? 13.5}
                      onChange={(e) => onUpdateSettings({ drawerSnippetFontSize: parseFloat(e.target.value) })}
                      className="w-full accent-stone-900 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Drawer Card Padding, Gap & Snippet Lines */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
                  <div>
                    <div className="flex justify-between text-[13px] font-semibold mb-1">
                      <span className="text-stone-900">عدد أسطر المقتطف داخل البطاقة (0 = إخفاء المقتطف)</span>
                      <span className="text-stone-600 font-mono">{settings.drawerSnippetLines ?? 2} أسطر</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={4}
                      step={1}
                      value={settings.drawerSnippetLines ?? 2}
                      onChange={(e) => onUpdateSettings({ drawerSnippetLines: parseInt(e.target.value, 10) })}
                      className="w-full accent-stone-900 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-xs font-bold mb-1">
                        <span className="text-stone-700">حشوة البطاقة</span>
                        <span className="text-stone-600 font-mono">{settings.drawerCardPadding ?? 15}px</span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={24}
                        step={1}
                        value={settings.drawerCardPadding ?? 15}
                        onChange={(e) => onUpdateSettings({ drawerCardPadding: parseInt(e.target.value, 10) })}
                        className="w-full accent-stone-900 cursor-pointer"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-bold mb-1">
                        <span className="text-stone-700">المسافة بين البطاقات</span>
                        <span className="text-stone-600 font-mono">{settings.drawerCardGap ?? 10}px</span>
                      </div>
                      <input
                        type="range"
                        min={4}
                        max={20}
                        step={1}
                        value={settings.drawerCardGap ?? 10}
                        onChange={(e) => onUpdateSettings({ drawerCardGap: parseInt(e.target.value, 10) })}
                        className="w-full accent-stone-900 cursor-pointer"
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
              <div className="border-b border-[#D5CEC2] pb-3">
                <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
                  <Type className="w-4 h-4 text-stone-600" />
                  <span>3. طباعة المحرر وتباعد الفقرات والأسطر (Editor Typography)</span>
                </h2>
                <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
                  اختر نوع الخط وحجمه وسماكته والمسافة بين الفقرات والكلمات والحروف مع معاينة حيّة فورية.
                </p>
              </div>

              {fontNotice && (
                <div
                  className={`px-4 py-2.5 rounded-xl text-[13px] font-semibold border ${
                    fontNotice.kind === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {fontNotice.text}
                </div>
              )}

              {/* Font Family Cards (8 Arabic Fonts + TTF Downloader) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { id: 'Amiri', name: 'الأميري (Amiri)', builtin: false },
                  { id: 'Cairo', name: 'القاهرة (Cairo)', builtin: false },
                  { id: 'Scheherazade New', name: 'شهرزاد (Scheherazade)', builtin: false },
                  { id: 'Noto Naskh Arabic', name: 'النسخ (Noto Naskh)', builtin: false },
                  { id: 'Tajawal', name: 'تجوال (Tajawal)', builtin: false },
                  { id: 'Traditional Arabic', name: 'تراثي (Traditional)', builtin: true },
                  { id: 'Readex Pro', name: 'ريدكس (Readex Pro)', builtin: false },
                  { id: 'Segoe UI Arabic', name: 'عصري (Segoe Arabic)', builtin: true },
                ].map((f) => {
                  const st = fontStatuses[f.id];
                  const isInstalled = f.builtin || Boolean(st?.installedWindows);
                  const isDownloading = downloadingFontId === f.id;
                  const isSelected = settings.fontFamily === f.id;

                  return (
                    <div
                      key={f.id}
                      onClick={() => onUpdateSettings({ fontFamily: f.id as any })}
                      className={`p-3.5 rounded-xl border text-right transition cursor-pointer flex flex-col justify-between gap-2.5 ${
                        isSelected
                          ? 'bg-[#F5F2EB] border-stone-800 text-stone-900 shadow-2xs'
                          : 'bg-[#E9E5DC] border-[#D5CEC2] text-stone-800 hover:border-[#B8B0A0]'
                      }`}
                    >
                      <div style={{ fontFamily: resolveFontFamilyCss(f.id) }}>
                        <span className="text-[13px] block font-bold">{f.name}</span>
                        <span className="text-base text-stone-700 mt-1.5 block">بسم الله الرحمن الرحيم</span>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#D5CEC2]/80">
                        {f.builtin ? (
                          <span className="text-[13px] text-stone-700 leading-relaxed font-medium">مضمّن في ويندوز</span>
                        ) : isInstalled ? (
                          <span className="text-xs text-emerald-700 font-semibold flex items-center gap-1">
                            <Check className="w-3.5 h-3.5" />
                            <span>مثبّت (.ttf)</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(downloadingFontId)}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleDownloadFont(f.id);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-stone-800 hover:bg-stone-900 text-[#F5F2EB] text-xs font-semibold transition cursor-pointer disabled:opacity-60"
                          >
                            <Download className={`w-3.5 h-3.5 ${isDownloading ? 'animate-bounce' : ''}`} />
                            <span>{isDownloading ? 'جارٍ التنزيل...' : 'تنزيل (.ttf)'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Main Text Font Size */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">حجم خط متن المسألة (Body Font Size)</span>
                    <span className="text-stone-600 font-mono">{settings.fontSize}px</span>
                  </div>
                  <input
                    id="slider-editor-font-size"
                    type="range"
                    min={14}
                    max={32}
                    step={1}
                    value={settings.fontSize}
                    onChange={(e) => onUpdateSettings({ fontSize: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                </div>

                {/* Title Font Size */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">حجم خط عنوان المسألة الرئيسي (Title Size)</span>
                    <span className="text-stone-600 font-mono">{settings.titleFontSize ?? 34}px</span>
                  </div>
                  <input
                    id="slider-title-font-size"
                    type="range"
                    min={22}
                    max={48}
                    step={1}
                    value={settings.titleFontSize ?? 34}
                    onChange={(e) => onUpdateSettings({ titleFontSize: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                </div>

                {/* Line Height */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">تباعد الأسطر (Line Height)</span>
                    <span className="text-stone-600 font-mono">{settings.lineHeight}</span>
                  </div>
                  <input
                    type="range"
                    min={1.3}
                    max={2.6}
                    step={0.05}
                    value={settings.lineHeight}
                    onChange={(e) => onUpdateSettings({ lineHeight: parseFloat(e.target.value) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                </div>

                {/* Paragraph Spacing */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">المسافة الرأسية بين الفقرات (Paragraph Gap)</span>
                    <span className="text-stone-600 font-mono">{settings.paragraphSpacing ?? 14}px</span>
                  </div>
                  <input
                    id="slider-paragraph-spacing"
                    type="range"
                    min={4}
                    max={36}
                    step={2}
                    value={settings.paragraphSpacing ?? 14}
                    onChange={(e) => onUpdateSettings({ paragraphSpacing: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                </div>

                {/* Editor Font Weight */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <span className="text-[13px] font-semibold text-stone-900 block">سماكة خط متن المحرر</span>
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
                        className={`py-2 px-2 rounded-lg text-[13px] font-semibold border transition cursor-pointer ${
                          (settings.editorFontWeight || 'normal') === w.id
                            ? 'bg-stone-900 text-white border-stone-900'
                            : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-600 hover:text-stone-900'
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Word Spacing, Letter Spacing & Justify */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
                  <div>
                    <div className="flex justify-between text-[13px] font-semibold mb-1">
                      <span className="text-stone-900">تباعد الكلمات (Word Spacing)</span>
                      <span className="text-stone-600 font-mono">{settings.wordSpacing ?? 0}px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={0.5}
                      value={settings.wordSpacing ?? 0}
                      onChange={(e) => onUpdateSettings({ wordSpacing: parseFloat(e.target.value) })}
                      className="w-full accent-stone-900 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[13px] font-semibold mb-1">
                      <span className="text-stone-900">تباعد الحروف (Letter Spacing)</span>
                      <span className="text-stone-600 font-mono">{settings.letterSpacing ?? 0}px</span>
                    </div>
                    <input
                      id="slider-letter-spacing"
                      type="range"
                      min={-0.5}
                      max={2.5}
                      step={0.1}
                      value={settings.letterSpacing ?? 0}
                      onChange={(e) => onUpdateSettings({ letterSpacing: parseFloat(e.target.value) })}
                      className="w-full accent-stone-900 cursor-pointer"
                    />
                  </div>

                  <label className="flex items-center justify-between text-[13px] font-semibold text-stone-700 cursor-pointer pt-1">
                    <span>محاذاة النص بالتساوي على الجانبين (Justify Text)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(settings.textAlignJustify)}
                      onChange={(e) => onUpdateSettings({ textAlignJustify: e.target.checked })}
                      className="w-4 h-4 accent-stone-900 rounded cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              {/* Live Typography Preview Card */}
              <div className="p-5 rounded-2xl bg-[#FBF9F3] text-stone-900 border border-stone-300 shadow-inner space-y-2">
                <div className="flex items-center justify-between text-xs font-sans text-stone-600 border-b border-[#CFC8BB] pb-2">
                  <span className="font-bold">معاينة حيّة لطباعة الورقة الحالية</span>
                  <span className="font-mono">
                    {settings.fontFamily} · {settings.fontSize}px · سطر {settings.lineHeight}
                  </span>
                </div>
                <div
                  style={{
                    fontFamily: resolveFontFamilyCss(settings.fontFamily || 'Amiri'),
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
              <div className="border-b border-[#D5CEC2] pb-3">
                <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
                  <Eye className="w-4 h-4 text-stone-600" />
                  <span>4. إظهار وإخفاء عناصر الواجهة لتوفير المساحة (Declutter & Space Saver)</span>
                </h2>
                <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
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
                      className="flex items-start justify-between gap-3 p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#CFC8BB] cursor-pointer transition select-none"
                    >
                      <div className="space-y-1">
                        <span className="text-sm font-bold text-stone-900 block">{item.label}</span>
                        <span className="text-xs text-stone-600 block">{item.desc}</span>
                      </div>
                      <input
                        id={`toggle-${item.key}`}
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => onUpdateSettings({ [item.key]: e.target.checked } as any)}
                        className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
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
              <div className="border-b border-[#D5CEC2] pb-3">
                <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
                  <Palette className="w-4 h-4 text-rose-700" />
                  <span>5. لون الورقة والحدود والظلال (Paper Surface & Borders)</span>
                </h2>
                <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
                  خصص لون ورقة القراءة والكتابة، وتخلص من الحواف أو الظلال حسب رغبتك.
                </p>
              </div>

              {/* Compact Workspace Mode Toggle (Default Off) */}
              <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] hover:border-[#B8B0A0] flex items-center justify-between gap-4 cursor-pointer">
                <div>
                  <span className="text-sm font-bold text-stone-900 block">
                    الوضع المختصر
                  </span>
                  <span className="text-[13px] text-stone-700 block mt-0.5">
                    اختصار شريط المحرر وأيقونات الشريط الجانبي في قوائم وصفّ واحد.
                  </span>
                </div>
                <input
                  id="toggle-compact-workspace-mode"
                  data-testid="toggle-compact-workspace-mode"
                  type="checkbox"
                  checked={Boolean(settings.compactWorkspaceMode)}
                  onChange={(e) => onUpdateSettings({ compactWorkspaceMode: e.target.checked })}
                  className="w-4 h-4 accent-stone-900 rounded cursor-pointer shrink-0"
                />
              </label>

              <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-bold text-stone-900 block">
                      خلفية المسائل الافتراضية (درجة الدفء حول الورقة)
                    </span>
                    <span className="text-[12px] text-stone-700 block mt-0.5">
                      الافتراضي الآن هو نفس درجة «القراءة المريحة» (#F3ECE0)، ويمكنك التدرج بينه وبين الأبيض النظيف.
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className="w-6 h-6 rounded-md border border-stone-400 shadow-2xs"
                      style={{ backgroundColor: resolveMasailCanvasColor(settings.readingCanvasWarmth) }}
                      title={resolveMasailCanvasColor(settings.readingCanvasWarmth)}
                    />
                    <span className="text-xs font-mono font-bold text-stone-900">
                      {settings.readingCanvasWarmth ?? 100}%
                    </span>
                  </div>
                </div>

                <input
                  id="slider-reading-canvas-warmth"
                  data-testid="slider-reading-canvas-warmth"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={settings.readingCanvasWarmth ?? 100}
                  onChange={(e) =>
                    onUpdateSettings({ readingCanvasWarmth: parseInt(e.target.value, 10) })
                  }
                  className="w-full accent-stone-900 cursor-pointer"
                />

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { pct: 0, label: 'أبيض نظيف (0%)' },
                    { pct: 35, label: 'دفء خفيف (35%)' },
                    { pct: 65, label: 'دفء متوسط (65%)' },
                    { pct: 100, label: 'القراءة المريحة (100%)' },
                  ].map((preset) => (
                    <button
                      key={preset.pct}
                      type="button"
                      onClick={() => onUpdateSettings({ readingCanvasWarmth: preset.pct })}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold flex items-center justify-between gap-2 cursor-pointer transition ${
                        (settings.readingCanvasWarmth ?? 100) === preset.pct
                          ? 'bg-stone-900 text-white border-stone-900'
                          : 'bg-[#F5F2EB] text-stone-800 border-[#CFC8BB] hover:bg-white'
                      }`}
                    >
                      <span>{preset.label}</span>
                      <span
                        className="w-3.5 h-3.5 rounded border border-stone-400 shrink-0"
                        style={{ backgroundColor: resolveMasailCanvasColor(preset.pct) }}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {[
                  { id: 'pure-white', label: 'أبيض ناصع (#FFFFFF)', previewBg: '#FFFFFF' },
                  { id: 'soft-cream', label: 'كريمي خفيف (#FDFBF6)', previewBg: '#FDFBF6' },
                  { id: 'warm-cream', label: 'كريمي دافئ (#F9F4E8)', previewBg: '#F9F4E8' },
                  { id: 'sepia', label: 'ورق تراثي (#F4ECD8)', previewBg: '#F4ECD8' },
                  { id: 'soft-stone', label: 'حجري هادئ (#F2EFE8)', previewBg: '#F2EFE8' },
                ].map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() =>
                      onUpdateSettings({
                        paperBackground: bg.id as any,
                        warmPaperMigrationDone: true,
                      })
                    }
                    className={`p-3.5 rounded-xl border text-right transition cursor-pointer flex flex-col gap-2 ${
                      (settings.paperBackground || 'warm-cream') === bg.id
                        ? 'bg-[#E3DDD2] border-stone-900 text-stone-900 font-bold'
                        : 'bg-[#E9E5DC] border-[#D5CEC2] text-stone-700 hover:border-[#CFC8BB]'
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
                <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] flex items-center justify-between cursor-pointer">
                  <span className="text-[13px] font-semibold text-stone-900">إظهار إطار وحدود الورقة</span>
                  <input
                    type="checkbox"
                    checked={settings.paperBorderVisible !== false}
                    onChange={(e) => onUpdateSettings({ paperBorderVisible: e.target.checked })}
                    className="w-4 h-4 accent-stone-900 rounded cursor-pointer"
                  />
                </label>

                <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] flex items-center justify-between cursor-pointer">
                  <span className="text-[13px] font-semibold text-stone-900">إظهار ظل الورقة (Shadow)</span>
                  <input
                    type="checkbox"
                    checked={settings.paperShadowVisible !== false}
                    onChange={(e) => onUpdateSettings({ paperShadowVisible: e.target.checked })}
                    className="w-4 h-4 accent-stone-900 rounded cursor-pointer"
                  />
                </label>

                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-1.5">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">استدارة زوايا الورقة</span>
                    <span className="text-rose-700 font-mono">{settings.paperBorderRadius ?? 16}px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={32}
                    step={2}
                    value={settings.paperBorderRadius ?? 16}
                    onChange={(e) => onUpdateSettings({ paperBorderRadius: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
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
              <div className="border-b border-[#D5CEC2] pb-3">
                <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
                  <Zap className="w-4 h-4 text-stone-600" />
                  <span>6. سلوك المسودات (+ Draft) والمجلدات وتوفير الرام</span>
                </h2>
                <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
                  تخصيص أداة اللصق السريع للمسودات والاقتباسات، التحكم في فتح المجلدات، وإدارة الذاكرة.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <span className="text-sm font-bold text-stone-900 block">
                      لصق الحافظة تلقائياً فور الضغط على (+ Draft)
                    </span>
                    <span className="text-xs text-stone-600 block mt-0.5">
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
                    className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
                  />
                </label>

                <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <span className="text-sm font-bold text-stone-900 block">
                      لصق المسودة داخل صندوق اقتباس علمي مؤطر
                    </span>
                    <span className="text-xs text-stone-600 block mt-0.5">
                      مفيد جداً عند جمع النقولات والاقتباسات السريعة
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.draftPasteAsQuote)}
                    onChange={(e) => onUpdateSettings({ draftPasteAsQuote: e.target.checked })}
                    className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
                  />
                </label>

                <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <span className="text-sm font-bold text-stone-900 block">
                      تسمية المسودة تلقائياً من أول سطر عند اللصق التلقائي
                    </span>
                    <span className="text-xs text-stone-600 block mt-0.5">
                      إن كان معطلاً، تُرقّم تلقائياً: مسألة جديدة 1، مسألة جديدة 2...
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.autoTitleDraftFromText)}
                    onChange={(e) => onUpdateSettings({ autoTitleDraftFromText: e.target.checked })}
                    className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
                  />
                </label>

                <label className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] flex items-start justify-between gap-3 cursor-pointer">
                  <div>
                    <span className="text-sm font-bold text-stone-900 block">
                      فتح لوحة المسائل تلقائياً عند النقر على أي مجلد
                    </span>
                    <span className="text-xs text-stone-600 block mt-0.5">
                      يعرض مسائل القسم فوراً في اللوحة الجانبية بدون تمرير
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.autoOpenDrawerOnFolderClick !== false}
                    onChange={(e) => onUpdateSettings({ autoOpenDrawerOnFolderClick: e.target.checked })}
                    className="w-4 h-4 mt-0.5 accent-stone-900 rounded cursor-pointer shrink-0"
                  />
                </label>

                {/* Default Masala Title Prefix */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <span className="text-[13px] font-semibold text-stone-900 block">
                    البادئة الافتراضية لترقيم المسائل الجديدة (مثلاً: مسألة جديدة 1)
                  </span>
                  <input
                    type="text"
                    value={settings.defaultMasalaTitlePrefix ?? 'مسألة جديدة'}
                    onChange={(e) => onUpdateSettings({ defaultMasalaTitlePrefix: e.target.value })}
                    placeholder="مسألة جديدة"
                    className="w-full bg-[#F5F2EB] border border-[#CFC8BB] rounded-lg px-3 py-1.5 text-xs text-stone-900 focus:outline-none focus:border-stone-400"
                  />
                </div>

                {/* Auto-save delay */}
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">سرعة الحفظ التلقائي بعد التوقف عن الكتابة</span>
                    <span className="text-stone-600 font-mono">{settings.autoSaveDelay}ms</span>
                  </div>
                  <input
                    type="range"
                    min={400}
                    max={3000}
                    step={200}
                    value={settings.autoSaveDelay}
                    onChange={(e) => onUpdateSettings({ autoSaveDelay: parseInt(e.target.value, 10) })}
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                </div>
              </div>

              {/* Folder Expand/Collapse Quick Control & Low-RAM Mode */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
                  <span className="text-sm font-bold text-stone-900 block">
                    التحكم السريع في طي أو فتح شجرة المجلدات
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCollapseOrExpandAllFolders(false)}
                      className="flex-1 py-2 px-3 rounded-lg bg-[#E3DDD2] hover:bg-[#DAD3C6] text-[13px] font-semibold text-stone-800 transition cursor-pointer"
                    >
                      طي جميع المجلدات (توفير مساحة)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCollapseOrExpandAllFolders(true)}
                      className="flex-1 py-2 px-3 rounded-lg bg-[#E3DDD2] hover:bg-[#DAD3C6] text-[13px] font-semibold text-stone-800 transition cursor-pointer"
                    >
                      توسيع جميع المجلدات
                    </button>
                  </div>
                  {foldersCollapsedNotice && (
                    <p className="text-xs text-emerald-700 font-bold">{foldersCollapsedNotice}</p>
                  )}
                </div>

                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] flex items-center justify-between gap-3">
                  <div>
                    <span className="text-sm font-bold text-stone-900 block">
                      وضع التوفير الفائق للذاكرة (Low-RAM Mode)
                    </span>
                    <span className="text-xs text-stone-600 block mt-0.5">
                      تقليص الكاش وإيقاف الزخارف مع إبقاء تسريع GPU 60fps نشطاً
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.lowRamMode)}
                    onChange={(e) => onUpdateSettings({ lowRamMode: e.target.checked })}
                    className="w-5 h-5 accent-stone-900 rounded cursor-pointer shrink-0"
                  />
                </div>

                {onTrimMemoryNow && (
                  <div className="md:col-span-2 p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <span className="text-sm font-bold text-stone-900 block">
                          تحرير الذاكرة الفوري في الخلفية (Idle RAM Trim)
                        </span>
                        <span className="text-xs text-stone-600 block mt-0.5">
                          يقوم التطبيق تلقائياً بتحرير الذاكرة عند التصغير أو الانتقال إلى تطبيق أو لعبة أخرى (Alt-Tab)، ويمكنك تشغيله يدوياً الآن دون إغلاق المسألة المفتوحة.
                        </span>
                      </div>
                      <button
                        type="button"
                        data-testid="settings-trim-memory-btn"
                        disabled={trimmingMemory}
                        onClick={() => void handleTrimMemoryNow()}
                        className="px-3.5 py-2 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-700 text-[13px] font-semibold transition whitespace-nowrap cursor-pointer disabled:opacity-60 shrink-0"
                      >
                        {trimmingMemory ? 'جارٍ التحرير...' : 'تحرير الذاكرة الآن'}
                      </button>
                    </div>
                    {memoryTrimNotice && (
                      <p
                        data-testid="settings-trim-memory-notice"
                        className="text-xs text-emerald-700 font-bold"
                      >
                        {memoryTrimNotice}
                      </p>
                    )}
                  </div>
                )}

                {/* Startup View Selector */}
                <div className="md:col-span-2 p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2.5">
                  <span className="text-sm font-bold text-stone-900 block">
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
                        className={`p-2.5 rounded-lg border text-[13px] font-semibold text-right transition cursor-pointer ${
                          (settings.startupView ?? 'restore') === opt.id
                            ? 'bg-stone-900 border-stone-900 text-white'
                            : 'bg-[#F5F2EB] border-[#D5CEC2] text-stone-700 hover:border-[#CFC8BB]'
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
              <div className="border-b border-[#D5CEC2] pb-3">
                <h2 className="text-lg font-bold text-stone-900 flex items-center gap-2">
                  <Database className="w-4 h-4 text-stone-600" />
                  <span>10. الخزانة والتصدير الشامل والنسخ الاحتياطي (Vault & Backup)</span>
                </h2>
                <p className="text-[13px] text-stone-700 leading-relaxed mt-1">
                  جميع أدوات التصدير الشامل والاستيراد ومسار الخزانة (التي أُزيلت من أسفل الشريط الجانبي لتوفير المساحة) متاحة هنا بالكامل.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {onOpenBulkExport && (
                  <button
                    type="button"
                    onClick={onOpenBulkExport}
                    className="p-5 rounded-2xl bg-[#E9E5DC] hover:bg-[#E3DDD2] border border-[#D5CEC2] text-right transition cursor-pointer space-y-2"
                  >
                    <BookOpen className="w-6 h-6 text-stone-600" />
                    <div className="text-sm font-extrabold text-stone-900">تصدير شامل للمسائل والأبواب</div>
                    <p className="text-[13px] text-stone-700 leading-relaxed">
                      تصدير جميع المسائل ({masailCount}) أو أبواب محددة ككتاب موحد (Word / HTML / Markdown / JSON).
                    </p>
                  </button>
                )}

                {onOpenImport && (
                  <button
                    type="button"
                    onClick={onOpenImport}
                    className="p-5 rounded-2xl bg-[#E9E5DC] hover:bg-[#F5F2EB] border border-[#D5CEC2] text-right transition cursor-pointer space-y-2"
                  >
                    <Upload className="w-6 h-6 text-emerald-700" />
                    <div className="text-sm font-extrabold text-stone-900">استيراد نسخة أو ملفات</div>
                    <p className="text-[13px] text-stone-700 leading-relaxed">
                      استعادة نسخة احتياطية سابقة أو دمج ملفات مسائل داخل خزانتك الحالية بأمان.
                    </p>
                  </button>
                )}

                <a
                  href="/api/backup/universal"
                  className="p-5 rounded-2xl bg-[#E9E5DC] hover:bg-[#E3DDD2] border border-[#D5CEC2] text-right transition cursor-pointer space-y-2 block"
                >
                  <Download className="w-6 h-6 text-emerald-700" />
                  <div className="text-sm font-extrabold text-stone-900">تنزيل أرشيف الخزانة الكامل (.ZIP)</div>
                  <p className="text-[13px] text-stone-700 leading-relaxed">
                    نسخة احتياطية مضغوطة تجمع كافة المسائل والمجلدات وبيانات حافظ الصحابة.
                  </p>
                </a>
              </div>

              <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-stone-900 flex items-center gap-2">
                    <FolderOpen className="w-4 h-4 text-stone-600" />
                    <span>مسار الخزانة المحلية على الجهاز (AlJami_Vault)</span>
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
                    الخزانة نشطة
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    value={vaultPathDraft}
                    onChange={(e) => setVaultPathDraft(e.target.value)}
                    className="flex-1 bg-[#F5F2EB] border border-[#D5CEC2] rounded-lg px-3 py-2 text-xs font-mono text-emerald-700 focus:outline-none focus:border-stone-400"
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
                    className="px-3.5 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 disabled:opacity-40 text-white text-[13px] font-semibold shrink-0 cursor-pointer"
                  >
                    {switchingVault ? 'جارٍ التبديل...' : 'تبديل المسار'}
                  </button>
                </div>
                {vaultSwitchNotice && (
                  <p className="text-xs text-stone-700 font-semibold">{vaultSwitchNotice}</p>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-[#D5CEC2]">
                  <span className="text-[13px] text-stone-700 leading-relaxed">إعادة تعيين الكاش المحلي للمتصفح</span>
                  <button
                    type="button"
                    onClick={handleClearCache}
                    className="px-3 py-1.5 rounded-lg bg-[#E3DDD2] hover:bg-[#DAD3C6] text-[13px] font-semibold text-stone-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    {cacheCleared ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                        <span>تم التفريغ!</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 text-stone-600" />
                        <span>تفريغ الكاش المؤقت</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              <AutoDbBackupsCard onReloadVault={onReloadVault} />

              {/* Backup Retention & Trash Auto-Purge */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <div className="flex justify-between text-[13px] font-semibold">
                    <span className="text-stone-900">الحد الأقصى للنسخ التلقائية المحفوظة</span>
                    <span className="text-stone-600 font-mono">{settings.maxAutoBackups ?? 5}</span>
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
                    className="w-full accent-stone-900 cursor-pointer"
                  />
                  <div className="flex justify-between text-xs text-stone-600">
                    <span>3 نسخ</span>
                    <span>الافتراضي (5)</span>
                    <span>30 نسخة</span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-2">
                  <span className="text-sm font-bold text-stone-900 block">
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
                    className="w-full bg-[#F5F2EB] border border-[#CFC8BB] rounded-lg px-3 py-1.5 text-xs text-stone-900 focus:outline-none focus:border-stone-400"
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

          {/* ------------------------------------------------------------- */}
          {/* TAB 12: BUILT-IN MANUALS & TECHNICAL BLUEPRINTS HUB           */}
          {/* ------------------------------------------------------------- */}
          {shouldShowTab('manuals') && (
            <Suspense fallback={null}>
              <ManualsHubTab />
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
};
