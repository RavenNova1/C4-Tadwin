import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Download,
  BookOpen,
  FileCode,
  FileText,
  Database,
  Copy,
  Check,
  Eye,
  FileSpreadsheet,
  Search,
  CheckSquare,
  Square,
  Folder as FolderIcon,
  Star,
} from 'lucide-react';
import { Masala, Folder, AppSettings } from '../../types';
import { resolveExportFontFamily } from '../../utils/settingsHelpers';
import { getTodayIsoDate } from '../../utils/dateChipHelpers';
import { vaultService } from '../../services/vaultService';
import {
  allMasailToCompendiumHtml,
  allMasailToCompendiumMarkdown,
  allMasailToCompendiumPlainText,
  allMasailToCompendiumJson,
  downloadFile,
} from '../../utils/exporter';
import {
  loadPdfExportPrefs,
  savePdfExportPrefs,
  type PdfTheme,
  type PdfQuality,
  type PdfNumeralStyle,
} from '../../utils/pdfPrefs';

interface BulkExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  masail: Masala[];
  folders: Folder[];
  settings: AppSettings;
}

export const BulkExportModal: React.FC<BulkExportModalProps> = ({
  isOpen,
  onClose,
  masail,
  folders,
  settings,
}) => {
  const [copiedType, setCopiedType] = useState<string | null>(null);
  const [showHtmlPreview, setShowHtmlPreview] = useState(false);
  const [fullMasail, setFullMasail] = useState<Masala[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchFilter, setSearchFilter] = useState('');
  const [folderFilter, setFolderFilter] = useState<string>('ALL');
  const [isLoadingFull, setIsLoadingFull] = useState(false);
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfProgressMsg, setPdfProgressMsg] = useState('');
  const [pdfTheme, setPdfTheme] = useState<PdfTheme>(() => loadPdfExportPrefs().theme);
  const [pdfQuality, setPdfQuality] = useState<PdfQuality>(() => loadPdfExportPrefs().quality);
  const [pdfNumerals, setPdfNumerals] = useState<PdfNumeralStyle>(() => loadPdfExportPrefs().numerals);
  const [pdfIncludeCover, setPdfIncludeCover] = useState<boolean>(() => loadPdfExportPrefs().includeCoverPage);

  const rawMasail = fullMasail || masail;
  const activeMasail = useMemo(
    () => rawMasail.filter((m) => !m.isDeleted && !m.isArchived),
    [rawMasail]
  );

  const masailRef = useRef<Masala[]>(masail);
  masailRef.current = masail;
  const fullLoadPromiseRef = useRef<Promise<Masala[]> | null>(null);

  useEffect(() => {
    if (!isOpen) {
      fullLoadPromiseRef.current = null;
      setFullMasail(null);
      setShowHtmlPreview(false);
      setSearchFilter('');
      setFolderFilter('ALL');
      return;
    }
    const snapshotMasail = masailRef.current;
    // Select all non-deleted, non-archived Masail by default when modal opens
    const initialIds = new Set(snapshotMasail.filter((m) => !m.isDeleted && !m.isArchived).map((m) => m.id));
    setSelectedIds(initialIds);

    let active = true;
    setIsLoadingFull(true);
    const loadPromise = vaultService.listMasail({ summary: false });
    fullLoadPromiseRef.current = loadPromise;
    loadPromise
      .then((loaded) => {
        if (active && Array.isArray(loaded)) {
          setFullMasail(loaded);
          setSelectedIds((prev) => {
            if (prev.size > 0) return prev;
            return new Set(loaded.filter((m) => !m.isDeleted && !m.isArchived).map((m) => m.id));
          });
        }
      })
      .catch(() => {
        fullLoadPromiseRef.current = null;
      })
      .finally(() => {
        if (active) setIsLoadingFull(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const folderMap = useMemo(() => {
    const map = new Map<string, string>();
    folders.forEach((f) => map.set(f.id, f.name));
    return map;
  }, [folders]);

  const filteredMasail = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    return activeMasail.filter((m) => {
      if (folderFilter !== 'ALL') {
        if (folderFilter === 'UNCLASSIFIED' && m.folderId) return false;
        if (folderFilter !== 'UNCLASSIFIED' && m.folderId !== folderFilter) return false;
      }
      if (!q) return true;
      return (
        (m.title || '').toLowerCase().includes(q) ||
        (m.plainText || '').toLowerCase().includes(q) ||
        (m.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [activeMasail, folderFilter, searchFilter]);

  const selectedMasail = useMemo(
    () => activeMasail.filter((m) => selectedIds.has(m.id)),
    [activeMasail, selectedIds]
  );

  const exportFont = resolveExportFontFamily(settings);
  const compendiumOpts = useMemo(
    () => ({
      showBismillahHeader: Boolean(settings.exportShowBismillahHeader),
      authorName: settings.exportAuthorName || '',
    }),
    [settings.exportShowBismillahHeader, settings.exportAuthorName]
  );

  const previewHtml = useMemo(() => {
    if (!isOpen || !showHtmlPreview || selectedMasail.length === 0) return '';
    return allMasailToCompendiumHtml(selectedMasail, folders, exportFont, compendiumOpts);
  }, [isOpen, showHtmlPreview, selectedMasail, folders, exportFont, compendiumOpts]);

  if (!isOpen) return null;

  const safeDate = getTodayIsoDate();
  const baseFilename =
    selectedMasail.length === 1
      ? (selectedMasail[0].title || 'مسألة').replace(/[/\\?%*:|"<>]/g, '_').slice(0, 50)
      : selectedMasail.length === activeMasail.length
        ? `جامع_المسائل_الموسوعة_الكاملة_${safeDate}`
        : `جامع_المسائل_${selectedMasail.length}_مسألة_${safeDate}`;

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filteredMasail.forEach((m) => next.add(m.id));
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const resolveFullSelectedMasail = async (): Promise<Masala[]> => {
    if (fullMasail) return selectedMasail;
    try {
      const loaded = await (fullLoadPromiseRef.current || vaultService.listMasail({ summary: false }));
      if (Array.isArray(loaded)) {
        setFullMasail(loaded);
        return loaded.filter((m) => !m.isDeleted && !m.isArchived && selectedIds.has(m.id));
      }
    } catch {
      // fallback below
    }
    return selectedMasail;
  };

  const getCompendiumHtml = () =>
    previewHtml || allMasailToCompendiumHtml(selectedMasail, folders, exportFont, compendiumOpts);

  const handleExportDocx = async () => {
    if (selectedMasail.length === 0 || isExportingDocx) return;
    setIsExportingDocx(true);
    try {
      const targetMasail = await resolveFullSelectedMasail();
      const { exportMultipleMasailToDocx } = await import('../../utils/docxExport');
      await exportMultipleMasailToDocx(targetMasail, folders, exportFont, baseFilename);
    } catch (err) {
      console.error('Bulk DOCX export error:', err);
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleExportHtml = async () => {
    if (selectedMasail.length === 0) return;
    const targetMasail = await resolveFullSelectedMasail();
    const html =
      fullMasail && previewHtml
        ? previewHtml
        : allMasailToCompendiumHtml(targetMasail, folders, exportFont, compendiumOpts);
    downloadFile(`${baseFilename}.html`, html, 'text/html;charset=utf-8');
  };

  const handleExportMarkdown = async () => {
    if (selectedMasail.length === 0) return;
    const targetMasail = await resolveFullSelectedMasail();
    const md = allMasailToCompendiumMarkdown(targetMasail, folders, compendiumOpts);
    downloadFile(`${baseFilename}.md`, md, 'text/markdown;charset=utf-8');
  };

  const handleExportPlainText = async () => {
    if (selectedMasail.length === 0) return;
    const targetMasail = await resolveFullSelectedMasail();
    const txt = allMasailToCompendiumPlainText(targetMasail, folders);
    downloadFile(`${baseFilename}.txt`, txt, 'text/plain;charset=utf-8');
  };

  const handleExportJson = async () => {
    if (selectedMasail.length === 0) return;
    const targetMasail = await resolveFullSelectedMasail();
    const json = allMasailToCompendiumJson(targetMasail, folders, settings);
    downloadFile(`${baseFilename}.json`, json, 'application/json;charset=utf-8');
  };

  const handleCopyMarkdown = async () => {
    if (selectedMasail.length === 0) return;
    try {
      const targetMasail = await resolveFullSelectedMasail();
      await navigator.clipboard.writeText(allMasailToCompendiumMarkdown(targetMasail, folders, compendiumOpts));
      setCopiedType('md');
      setTimeout(() => setCopiedType(null), 2500);
    } catch (e) {
      console.error(e);
    }
  };

  const selectedWordStats = useMemo(() => {
    let words = 0;
    for (const m of selectedMasail) {
      const txt = (m.plainText || m.title || '').trim();
      if (txt) words += txt.split(/\s+/).filter(Boolean).length;
    }
    return {
      words,
      minutes: Math.max(1, Math.ceil(words / 200)),
    };
  }, [selectedMasail]);

  const handleSelectFavorites = () => {
    const favIds = activeMasail.filter((m) => m.isFavorite).map((m) => m.id);
    setSelectedIds(new Set(favIds));
  };

  const handleCopyHtml = async () => {
    if (selectedMasail.length === 0) return;
    try {
      const targetMasail = await resolveFullSelectedMasail();
      const html =
        fullMasail && previewHtml
          ? previewHtml
          : allMasailToCompendiumHtml(targetMasail, folders, exportFont, compendiumOpts);
      await navigator.clipboard.writeText(html);
      setCopiedType('html');
      setTimeout(() => setCopiedType(null), 2500);
    } catch (e) {
      console.error(e);
    }
  };

  const handleDownloadCompendiumPdf = async () => {
    if (selectedMasail.length === 0 || isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfProgressMsg('جاري تهيئة الصفحات...');
    try {
      savePdfExportPrefs({
        theme: pdfTheme,
        quality: pdfQuality,
        numerals: pdfNumerals,
        includeCoverPage: pdfIncludeCover,
      });
      const targetMasail = await resolveFullSelectedMasail();
      const { exportMultipleMasailToPdf, loadPdfExportPrefs: getLatestPrefs } = await import(
        '../../utils/pdfExport'
      );
      await exportMultipleMasailToPdf(
        targetMasail,
        folders,
        exportFont,
        baseFilename,
        {
          ...getLatestPrefs(),
          theme: pdfTheme,
          quality: pdfQuality,
          numerals: pdfNumerals,
          pageSize: settings.exportPageSize ?? getLatestPrefs().pageSize ?? 'a4',
          includeCoverPage: pdfIncludeCover,
          showBismillahHeader: compendiumOpts.showBismillahHeader,
          authorName: compendiumOpts.authorName,
          onProgress: (info) => setPdfProgressMsg(info.message),
        }
      );
    } catch (err) {
      console.error('Bulk PDF export error:', err);
    } finally {
      setIsExportingPdf(false);
      setPdfProgressMsg('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-enter select-none"
      dir="rtl"
    >
      <div className="relative w-full max-w-3xl bg-white border border-gray-200 rounded-2xl shadow-2xl overflow-hidden modal-enter">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 bg-amber-50/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-600/10 flex items-center justify-center text-amber-700">
              <BookOpen size={22} />
            </div>
            <div>
              <h2 className="text-base font-bold text-gray-900">
                تصدير المسائل والأبحاث (مفرد، مخصص، أو شامل)
              </h2>
              <p className="text-xs text-gray-500">
                اختر مسألة واحدة، مسألتين، باباً معيناً، أو كافة المسائل ({selectedMasail.length} من أصل{' '}
                {activeMasail.length} محددة للتصدير)
                {isLoadingFull ? ' • جارٍ تحميل النصوص الكاملة...' : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content Options */}
        <div className="p-5 space-y-4 max-h-[76vh] overflow-y-auto custom-scrollbar">
          {/* Masail Selection Box (1, 2, Folder, or All) */}
          <div className="p-3.5 bg-gray-50 border border-gray-200 rounded-xl space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-extrabold text-gray-800">
                  تحديد المسائل المراد تصديرها:
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900">
                  {selectedMasail.length} مسألة محددة
                </span>
                {selectedMasail.length > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-white border border-amber-200 text-amber-800">
                    {selectedWordStats.words.toLocaleString('en-US')} كلمة • ~{selectedWordStats.minutes} د قراءة
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  id="bulk-select-all-btn"
                  type="button"
                  onClick={handleSelectAllFiltered}
                  className="flex items-center gap-1 px-2.5 py-1 bg-white border border-gray-200 hover:bg-amber-50 text-amber-900 rounded-lg text-[11px] font-bold transition-colors cursor-pointer"
                >
                  <CheckSquare size={12} className="text-amber-700" />
                  <span>تحديد الكل ({filteredMasail.length})</span>
                </button>
                <button
                  id="bulk-select-favorites-btn"
                  type="button"
                  onClick={handleSelectFavorites}
                  className="flex items-center gap-1 px-2.5 py-1 bg-white border border-gray-200 hover:bg-amber-50 text-amber-800 rounded-lg text-[11px] font-bold transition-colors cursor-pointer"
                  title="اختيار المسائل المفضلة فقط"
                >
                  <Star size={12} className="text-amber-500" />
                  <span>المفضلة فقط</span>
                </button>
                <button
                  id="bulk-clear-selection-btn"
                  type="button"
                  onClick={handleClearSelection}
                  className="flex items-center gap-1 px-2.5 py-1 bg-white border border-gray-200 hover:bg-rose-50 text-gray-600 hover:text-rose-700 rounded-lg text-[11px] font-bold transition-colors cursor-pointer"
                >
                  <Square size={12} />
                  <span>إلغاء التحديد</span>
                </button>
              </div>
            </div>

            {/* Filter by Search + Folder */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="relative">
                <Search
                  size={13}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none"
                />
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="ابحث لتصفية المسائل بالاسم أو الوسم..."
                  className="w-full pr-8 pl-2.5 py-1.5 bg-white border border-gray-200 rounded-lg text-xs text-gray-800 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="relative flex items-center">
                <FolderIcon
                  size={13}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-amber-700 pointer-events-none"
                />
                <select
                  value={folderFilter}
                  onChange={(e) => setFolderFilter(e.target.value)}
                  className="w-full pr-8 pl-2.5 py-1.5 bg-white border border-gray-200 rounded-lg text-xs font-semibold text-gray-800 focus:outline-none focus:border-amber-500 cursor-pointer"
                >
                  <option value="ALL">كافة الأبواب والمجلدات ({activeMasail.length})</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      باب: {f.name}
                    </option>
                  ))}
                  <option value="UNCLASSIFIED">غير مصنفة (بدون مجلد)</option>
                </select>
              </div>
            </div>

            {/* Scrollable Checklist of Masail */}
            <div className="max-h-40 overflow-y-auto bg-white border border-gray-200 rounded-lg divide-y divide-gray-100 custom-scrollbar">
              {filteredMasail.length === 0 ? (
                <div className="py-4 text-center text-xs text-gray-400">
                  لا توجد مسائل مطابقة للتصفية الحالية
                </div>
              ) : (
                filteredMasail.map((m, idx) => {
                  const isChecked = selectedIds.has(m.id);
                  const folderName = m.folderId ? folderMap.get(m.folderId) : 'عام';
                  return (
                    <label
                      key={m.id}
                      className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs cursor-pointer transition-colors ${
                        isChecked ? 'bg-amber-50/60 text-gray-900 font-bold' : 'hover:bg-gray-50 text-gray-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOne(m.id)}
                          className="w-3.5 h-3.5 accent-amber-700 rounded cursor-pointer shrink-0"
                        />
                        <span className="text-[11px] text-gray-400 font-mono shrink-0">
                          {idx + 1}.
                        </span>
                        <span className="truncate">{m.title || 'مسألة بدون عنوان'}</span>
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded bg-gray-100 text-gray-600 shrink-0">
                        {folderName || 'عام'}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {selectedMasail.length === 0 && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-bold text-center">
              يرجى تحديد مسألة واحدة على الأقل لتفعيل أزرار التصدير أدناه.
            </div>
          )}

          {/* Option 1: Native Word (.docx) & PDF (.pdf) Primary Export Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Word (.docx) Card */}
            <div className="p-4 border border-blue-200 bg-blue-50/40 rounded-xl flex flex-col justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <FileSpreadsheet className="text-blue-700 shrink-0 mt-0.5" size={22} />
                <div>
                  <h3 className="text-sm font-bold text-gray-900">
                    مستند Microsoft Word (.docx)
                  </h3>
                  <p className="text-xs text-gray-600">
                    ملف وورد عربي RTL أصيل يضم المسائل المحددة ({selectedMasail.length}) مع الفهرس والحواشي والاقتباسات.
                  </p>
                </div>
              </div>
              <button
                id="bulk-export-docx-btn"
                type="button"
                disabled={selectedMasail.length === 0 || isExportingDocx}
                onClick={() => void handleExportDocx()}
                className="w-full flex items-center justify-center gap-1.5 px-3.5 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-2xs transition-colors cursor-pointer"
              >
                <Download size={14} />
                <span>
                  {isExportingDocx
                    ? 'جارٍ إنشاء ملف Word...'
                    : `تصدير Word (.docx) (${selectedMasail.length})`}
                </span>
              </button>
            </div>

            {/* PDF (.pdf) Card */}
            <div className="p-4 border border-rose-200 bg-rose-50/40 rounded-xl flex flex-col justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <Download className="text-rose-700 shrink-0 mt-0.5" size={22} />
                <div>
                  <h3 className="text-sm font-bold text-gray-900">
                    كتاب PDF مباشر (.pdf)
                  </h3>
                  <p className="text-xs text-gray-600">
                    تنزيل مباشر بمقاس {(settings.exportPageSize ?? 'a4').toUpperCase()} ({selectedMasail.length}) مع أرقام صفحات الفهرس، روابط تفاعلية، وفواصل جداول ذكية.
                  </p>
                </div>
              </div>

              {/* Compact PDF Customization Bar */}
              <div className="grid grid-cols-3 gap-1.5 bg-white/80 border border-rose-200/70 rounded-lg p-1.5 text-[11px]">
                <select
                  aria-label="نمط ورق PDF"
                  value={pdfTheme}
                  onChange={(e) => {
                    const v = e.target.value as PdfTheme;
                    setPdfTheme(v);
                    savePdfExportPrefs({ theme: v });
                  }}
                  className="bg-transparent border border-rose-200/60 rounded px-1.5 py-1 text-gray-700 font-medium focus:outline-none"
                >
                  <option value="classic">نمط كلاسيكي</option>
                  <option value="parchment">ورق تراثي</option>
                  <option value="academic">أكاديمي حديث</option>
                </select>
                <select
                  aria-label="دقة PDF"
                  value={pdfQuality}
                  onChange={(e) => {
                    const v = e.target.value as PdfQuality;
                    setPdfQuality(v);
                    savePdfExportPrefs({ quality: v });
                  }}
                  className="bg-transparent border border-rose-200/60 rounded px-1.5 py-1 text-gray-700 font-medium focus:outline-none"
                >
                  <option value="standard">دقة قياسية</option>
                  <option value="high">دقة عالية</option>
                  <option value="ultra">دقة فائقة</option>
                </select>
                <select
                  aria-label="أرقام صفحات PDF"
                  value={pdfNumerals}
                  onChange={(e) => {
                    const v = e.target.value as PdfNumeralStyle;
                    setPdfNumerals(v);
                    savePdfExportPrefs({ numerals: v });
                  }}
                  className="bg-transparent border border-rose-200/60 rounded px-1.5 py-1 text-gray-700 font-medium focus:outline-none"
                >
                  <option value="arabic">أرقام عربية (١٢)</option>
                  <option value="latin">أرقام (12)</option>
                </select>
              </div>
              <label className="flex items-center gap-1.5 text-[11px] text-gray-700 cursor-pointer select-none px-0.5">
                <input
                  type="checkbox"
                  checked={pdfIncludeCover}
                  onChange={(e) => {
                    setPdfIncludeCover(e.target.checked);
                    savePdfExportPrefs({ includeCoverPage: e.target.checked });
                  }}
                  className="accent-rose-700"
                />
                <span>إدراج صفحة غلاف مزخرفة وفهرس بأرقام الصفحات</span>
              </label>

              <button
                id="bulk-export-pdf-btn"
                type="button"
                disabled={selectedMasail.length === 0 || isExportingPdf}
                onClick={() => void handleDownloadCompendiumPdf()}
                className="w-full flex items-center justify-center gap-1.5 px-3.5 py-2 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-2xs transition-colors cursor-pointer"
              >
                <Download size={14} />
                <span>
                  {isExportingPdf
                    ? pdfProgressMsg || 'جارٍ تجهيز وتحميل ملف PDF...'
                    : `تصدير وتحميل PDF (.pdf) (${selectedMasail.length})`}
                </span>
              </button>
            </div>
          </div>

          {/* Option 2: Complete HTML Book */}
          <div className="p-4 border border-amber-200 bg-amber-50/40 rounded-xl space-y-2">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-2.5">
                <FileCode className="text-amber-700 shrink-0" size={22} />
                <div>
                  <h3 className="text-sm font-bold text-gray-900">
                    كتاب رقمي تفاعلي HTML ({selectedMasail.length} مسألة)
                  </h3>
                  <p className="text-xs text-gray-600">
                    ملف مستقل يضم المسائل المحددة مع فهرس تفاعلي للأبواب وتنسيق قراءة فاخر.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 flex-wrap">
              <button
                id="bulk-export-html-btn"
                type="button"
                disabled={selectedMasail.length === 0}
                onClick={handleExportHtml}
                className="flex items-center gap-1.5 px-3.5 py-1.5 bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-2xs transition-colors cursor-pointer"
              >
                <Download size={14} />
                <span>تحميل (.html)</span>
              </button>

              <button
                type="button"
                disabled={selectedMasail.length === 0}
                onClick={() => setShowHtmlPreview(!showHtmlPreview)}
                className="flex items-center gap-1 px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-100 disabled:opacity-50 text-gray-700 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
              >
                <Eye size={14} />
                <span>{showHtmlPreview ? 'إخفاء المعاينة' : 'معاينة داخل التطبيق'}</span>
              </button>

              <button
                type="button"
                disabled={selectedMasail.length === 0}
                onClick={handleCopyHtml}
                className="flex items-center gap-1 px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-100 disabled:opacity-50 text-gray-700 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
              >
                {copiedType === 'html' ? (
                  <>
                    <Check size={14} className="text-emerald-600" />
                    <span className="text-emerald-600 font-bold">تم نسخ الكود!</span>
                  </>
                ) : (
                  <>
                    <Copy size={14} />
                    <span>نسخ كود HTML</span>
                  </>
                )}
              </button>
            </div>

            {showHtmlPreview && selectedMasail.length > 0 && (
              <div className="mt-3 border border-gray-300 rounded-xl overflow-hidden shadow-inner">
                <iframe
                  srcDoc={previewHtml}
                  sandbox="allow-same-origin"
                  title="Compendium Preview"
                  className="w-full h-72 bg-white"
                />
              </div>
            )}
          </div>

          {/* Option 3: Markdown, Copy Markdown, Plain Text & JSON Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <button
              id="bulk-export-md-btn"
              type="button"
              disabled={selectedMasail.length === 0}
              onClick={handleExportMarkdown}
              className="p-3 border border-gray-200 bg-gray-50/70 hover:bg-indigo-50/60 disabled:opacity-50 rounded-xl flex items-center justify-between gap-2 transition-colors cursor-pointer text-right"
            >
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="text-indigo-600 shrink-0" size={18} />
                <div className="truncate">
                  <div className="text-xs font-bold text-gray-900">ملف Markdown (.md)</div>
                  <div className="text-[10px] text-gray-500">Obsidian / Frontmatter</div>
                </div>
              </div>
              <Download size={14} className="text-indigo-600 shrink-0" />
            </button>

            <button
              id="bulk-copy-md-btn"
              type="button"
              disabled={selectedMasail.length === 0}
              onClick={handleCopyMarkdown}
              className="p-3 border border-gray-200 bg-gray-50/70 hover:bg-indigo-50/60 disabled:opacity-50 rounded-xl flex items-center justify-between gap-2 transition-colors cursor-pointer text-right"
            >
              <div className="flex items-center gap-2 min-w-0">
                {copiedType === 'md' ? (
                  <Check className="text-emerald-600 shrink-0" size={18} />
                ) : (
                  <Copy className="text-indigo-500 shrink-0" size={18} />
                )}
                <div className="truncate">
                  <div className="text-xs font-bold text-gray-900">
                    {copiedType === 'md' ? 'تم نسخ Markdown!' : 'نسخ كـ Markdown'}
                  </div>
                  <div className="text-[10px] text-gray-500">للّصق الفوري في المحررات</div>
                </div>
              </div>
            </button>

            <button
              id="bulk-export-txt-btn"
              type="button"
              disabled={selectedMasail.length === 0}
              onClick={handleExportPlainText}
              className="p-3 border border-gray-200 bg-gray-50/70 hover:bg-emerald-50/60 disabled:opacity-50 rounded-xl flex items-center justify-between gap-2 transition-colors cursor-pointer text-right"
            >
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="text-emerald-600 shrink-0" size={18} />
                <div className="truncate">
                  <div className="text-xs font-bold text-gray-900">سجل نصي (.txt)</div>
                  <div className="text-[10px] text-gray-500">نص خام مفهرس وجداول</div>
                </div>
              </div>
              <Download size={14} className="text-emerald-600 shrink-0" />
            </button>

            <button
              id="bulk-export-json-btn"
              type="button"
              disabled={selectedMasail.length === 0}
              onClick={handleExportJson}
              className="p-3 border border-gray-200 bg-gray-50/70 hover:bg-purple-50/60 disabled:opacity-50 rounded-xl flex items-center justify-between gap-2 transition-colors cursor-pointer text-right"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Database className="text-purple-600 shrink-0" size={18} />
                <div className="truncate">
                  <div className="text-xs font-bold text-gray-900">نسخة بيانات (.json)</div>
                  <div className="text-[10px] text-gray-500">حزمة v2.0 مع إحصاءات</div>
                </div>
              </div>
              <Download size={14} className="text-purple-600 shrink-0" />
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-6 py-3.5 border-t border-gray-200 bg-gray-50">
          <span className="text-xs text-gray-500">
            جامع المسائل — تصدير محلي فوري بصيغ Word (.docx) و PDF و HTML و Markdown
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-xl text-xs font-bold transition-colors cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};
