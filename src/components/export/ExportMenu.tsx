import React, { useState, useRef, useEffect, useMemo, lazy, Suspense } from 'react';
import {
  Download,
  FileText,
  FileCode,
  FileCheck,
  ChevronDown,
  Eye,
  BookOpen,
  FileSpreadsheet,
  Database,
  Copy,
  Check,
} from 'lucide-react';
import { Masala, AppSettings } from '../../types';
import { resolveExportFontFamily } from '../../utils/settingsHelpers';

const HtmlPreviewModal = lazy(() =>
  import('./HtmlPreviewModal').then((m) => ({ default: m.HtmlPreviewModal }))
);

interface ExportMenuProps {
  masala: Masala;
  settings: AppSettings;
  onOpenBulkExport?: () => void;
}

export const ExportMenu: React.FC<ExportMenuProps> = ({
  masala,
  settings,
  onOpenBulkExport,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [pdfProgressText, setPdfProgressText] = useState('');
  const [copiedMd, setCopiedMd] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const safeFilename = (masala.title || 'مسألة').replace(/[/\\?%*:|"<>]/g, '_').slice(0, 50);
  const exportFont = resolveExportFontFamily(settings);
  const exportOpts = useMemo(
    () => ({
      includeToc: settings.exportIncludeToc !== false,
      includeFootnotes: settings.exportIncludeFootnotes !== false,
      showBismillahHeader: Boolean(settings.exportShowBismillahHeader),
      authorName: settings.exportAuthorName || '',
    }),
    [
      settings.exportIncludeToc,
      settings.exportIncludeFootnotes,
      settings.exportShowBismillahHeader,
      settings.exportAuthorName,
    ]
  );

  // Only serialize full printable HTML when the preview modal is actually open
  const [previewHtml, setPreviewHtml] = useState('');
  useEffect(() => {
    if (!isPreviewOpen) {
      setPreviewHtml('');
      return;
    }
    let cancelled = false;
    void import('../../utils/exporter').then(({ masalaToPrintableHtml }) => {
      if (!cancelled) {
        setPreviewHtml(masalaToPrintableHtml(masala, exportFont, exportOpts));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isPreviewOpen, masala, exportFont, exportOpts]);

  const handleExportDocx = async () => {
    if (isExportingDocx) return;
    setIsExportingDocx(true);
    try {
      const { exportMasalaToDocx } = await import('../../utils/docxExport');
      await exportMasalaToDocx(masala, exportFont);
    } catch (err) {
      console.error('DOCX export error:', err);
    } finally {
      setIsExportingDocx(false);
      setIsOpen(false);
    }
  };

  const handleExportMarkdown = async () => {
    const { masalaToMarkdown, downloadFile } = await import('../../utils/exporter');
    const md = masalaToMarkdown(masala, exportOpts);
    downloadFile(`${safeFilename}.md`, md, 'text/markdown;charset=utf-8');
    setIsOpen(false);
  };

  const handleExportPlainText = async () => {
    const { masalaToPlainText, downloadFile } = await import('../../utils/exporter');
    const txt = masalaToPlainText(masala);
    downloadFile(`${safeFilename}.txt`, txt, 'text/plain;charset=utf-8');
    setIsOpen(false);
  };

  const handleExportHtml = async () => {
    const { masalaToPrintableHtml, downloadFile } = await import('../../utils/exporter');
    const html = masalaToPrintableHtml(masala, exportFont, exportOpts);
    downloadFile(`${safeFilename}.html`, html, 'text/html;charset=utf-8');
    setIsOpen(false);
  };

  const handleExportJson = async () => {
    const { masalaToJson, downloadFile } = await import('../../utils/exporter');
    const json = masalaToJson(masala);
    downloadFile(`${safeFilename}.json`, json, 'application/json;charset=utf-8');
    setIsOpen(false);
  };

  const handleCopyMarkdown = async () => {
    try {
      const { masalaToMarkdown } = await import('../../utils/exporter');
      await navigator.clipboard.writeText(masalaToMarkdown(masala, exportOpts));
      setCopiedMd(true);
      setTimeout(() => {
        setCopiedMd(false);
        setIsOpen(false);
      }, 900);
    } catch (err) {
      console.error('Copy Markdown error:', err);
    }
  };

  const handleDownloadPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    setPdfProgressText('جاري التهيئة...');
    try {
      const { exportMasalaToPdf, loadPdfExportPrefs } = await import('../../utils/pdfExport');
      const prefs = loadPdfExportPrefs();
      await exportMasalaToPdf(masala, exportFont, {
        ...prefs,
        pageSize: settings.exportPageSize ?? prefs.pageSize ?? 'a4',
        includeToc: exportOpts.includeToc,
        includeFootnotes: exportOpts.includeFootnotes,
        showBismillahHeader: exportOpts.showBismillahHeader,
        authorName: exportOpts.authorName,
        onProgress: (info) => setPdfProgressText(info.message),
      });
    } catch (err) {
      console.error('PDF export error:', err);
    } finally {
      setIsExportingPdf(false);
      setPdfProgressText('');
      setIsOpen(false);
    }
  };

  return (
    <>
      <div ref={menuRef} className="relative select-none">
        <button
          id="export-masala-menu-btn"
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 rounded-xl text-xs font-semibold shadow-2xs transition-colors cursor-pointer"
        >
          <Download size={14} className="text-amber-700" />
          <span>تصدير المسألة</span>
          <ChevronDown size={12} className="text-gray-400" />
        </button>

        {isOpen && (
          <div className="absolute top-full left-0 mt-1.5 w-68 bg-white border border-gray-200 rounded-2xl shadow-2xl p-2 z-40 space-y-1 text-right">
            {/* Native Microsoft Word (.docx) Export */}
            <button
              id="export-menu-docx-btn"
              type="button"
              onClick={() => void handleExportDocx()}
              disabled={isExportingDocx}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-blue-950 bg-blue-50/70 hover:bg-blue-100/80 border border-blue-200/70 rounded-xl transition-colors text-right cursor-pointer"
            >
              <FileSpreadsheet size={17} className="text-blue-700 shrink-0" />
              <div className="truncate">
                <div className="font-bold">
                  {isExportingDocx ? 'جارٍ تجهيز ملف Word...' : 'تصدير Word (.docx)'}
                </div>
                <div className="text-[10px] text-blue-700/80 truncate">
                  مستند وورد عربي RTL منسق مع الحواشي والاقتباسات
                </div>
              </div>
            </button>

            {/* Direct PDF Download */}
            <button
              id="export-menu-pdf-btn"
              type="button"
              onClick={() => void handleDownloadPdf()}
              disabled={isExportingPdf}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-rose-950 bg-rose-50/60 hover:bg-rose-100/70 border border-rose-200/60 rounded-xl transition-colors text-right cursor-pointer disabled:opacity-60"
            >
              <Download size={17} className="text-rose-700 shrink-0" />
              <div className="truncate">
                <div className="font-bold">
                  {isExportingPdf ? pdfProgressText || 'جارٍ تجهيز وتحميل ملف PDF...' : 'تحميل ملف PDF (.pdf)'}
                </div>
                <div className="text-[10px] text-rose-700/80 truncate">
                  ملف PDF منسق بمقاس A4 مع الفهرس التفاعلي وترقيم الصفحات
                </div>
              </div>
            </button>

            {/* Direct HTML Download */}
            <button
              id="export-menu-html-btn"
              type="button"
              onClick={handleExportHtml}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-gray-800 hover:bg-amber-50 rounded-xl transition-colors text-right cursor-pointer"
            >
              <FileCode size={17} className="text-amber-700 shrink-0" />
              <div className="truncate">
                <div className="font-bold">تحميل صفحة HTML (.html)</div>
                <div className="text-[10px] text-gray-500 truncate">تنسيق عربي RTL جاهز للحفظ والفتح</div>
              </div>
            </button>

            {/* In-app Preview & Copy HTML */}
            <button
              type="button"
              onClick={() => {
                setIsPreviewOpen(true);
                setIsOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-50/80 rounded-xl transition-colors text-right cursor-pointer"
            >
              <Eye size={17} className="text-amber-600 shrink-0" />
              <div className="truncate">
                <div className="font-bold">معاينة ونسخ كود HTML</div>
                <div className="text-[10px] text-gray-500 truncate">معاينة مقروءة ونسخ بنقرة واحدة</div>
              </div>
            </button>

            {/* Markdown Export */}
            <button
              id="export-menu-md-btn"
              type="button"
              onClick={handleExportMarkdown}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-gray-800 hover:bg-gray-100 rounded-xl transition-colors text-right cursor-pointer"
            >
              <FileText size={17} className="text-indigo-600 shrink-0" />
              <div className="truncate">
                <div className="font-bold">ملف ماركداون (.md)</div>
                <div className="text-[10px] text-gray-500 truncate">مهيأ لـ Obsidian ومحررات Markdown</div>
              </div>
            </button>

            {/* Plain Text Export */}
            <button
              id="export-menu-txt-btn"
              type="button"
              onClick={handleExportPlainText}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-gray-800 hover:bg-gray-100 rounded-xl transition-colors text-right cursor-pointer"
            >
              <FileCheck size={17} className="text-emerald-600 shrink-0" />
              <div className="truncate">
                <div className="font-bold">نص خام (.txt)</div>
                <div className="text-[10px] text-gray-500 truncate">سجل نصي مقروء مع الجداول والمهام</div>
              </div>
            </button>

            {/* JSON Export */}
            <button
              id="export-menu-json-btn"
              type="button"
              onClick={handleExportJson}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-gray-800 hover:bg-purple-50/70 rounded-xl transition-colors text-right cursor-pointer"
            >
              <Database size={17} className="text-purple-600 shrink-0" />
              <div className="truncate">
                <div className="font-bold">ملف بيانات (.json)</div>
                <div className="text-[10px] text-gray-500 truncate">نسخة هيكلية مع إحصاءات المسألة</div>
              </div>
            </button>

            {/* Quick Copy Markdown */}
            <button
              id="export-menu-copy-md-btn"
              type="button"
              onClick={handleCopyMarkdown}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-indigo-900 hover:bg-indigo-50/70 rounded-xl transition-colors text-right cursor-pointer"
            >
              {copiedMd ? (
                <Check size={17} className="text-emerald-600 shrink-0" />
              ) : (
                <Copy size={17} className="text-indigo-500 shrink-0" />
              )}
              <div className="truncate">
                <div className="font-bold">
                  {copiedMd ? 'تم نسخ نص Markdown!' : 'نسخ النص بصيغة Markdown'}
                </div>
                <div className="text-[10px] text-gray-500 truncate">جاهز للّصق في Obsidian وNotion</div>
              </div>
            </button>

            {/* Option to open bulk / multi-select export */}
            {onOpenBulkExport && (
              <div className="border-t border-gray-100 my-1 pt-1">
                <button
                  id="export-menu-bulk-btn"
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    onOpenBulkExport();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100/60 rounded-xl transition-colors text-right cursor-pointer"
                >
                  <BookOpen size={17} className="text-amber-700 shrink-0" />
                  <div>
                    <div>تصدير مخصص أو شامل (تحديد مسائل أو الكل)</div>
                    <div className="text-[10px] text-amber-600/80 font-normal">
                      اختر مسألة، مسألتين، باباً كاملاً، أو كل المسائل
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* In-app HTML Preview & Copy Modal (lazy-mounted only when open) */}
      {isPreviewOpen && (
        <Suspense fallback={null}>
          <HtmlPreviewModal
            isOpen={isPreviewOpen}
            onClose={() => setIsPreviewOpen(false)}
            title={masala.title}
            filename={safeFilename}
            htmlContent={previewHtml}
          />
        </Suspense>
      )}
    </>
  );
};
