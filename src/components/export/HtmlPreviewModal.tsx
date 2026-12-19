import React, { useEffect, useState } from 'react';
import {
  X,
  Copy,
  Check,
  Download,
  FileCode,
  Eye,
  Code,
} from 'lucide-react';
import { downloadFile } from '../../utils/exporter';

interface HtmlPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  filename: string;
  htmlContent: string;
}

export const HtmlPreviewModal: React.FC<HtmlPreviewModalProps> = ({
  isOpen,
  onClose,
  title,
  filename,
  htmlContent,
}) => {
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [copied, setCopied] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(htmlContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy', err);
    }
  };

  const handleDownload = () => {
    downloadFile(`${filename}.html`, htmlContent, 'text/html;charset=utf-8');
  };

  const handleDownloadPdf = async () => {
    if (exportingPdf) return;
    setExportingPdf(true);
    try {
      const { exportHtmlToPdf, loadPdfExportPrefs } = await import('../../utils/pdfExport');
      await exportHtmlToPdf(htmlContent, filename, title, loadPdfExportPrefs());
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-enter select-none"
      dir="rtl"
    >
      <div className="relative w-full max-w-5xl max-h-[92vh] flex flex-col bg-white border border-gray-200 rounded-2xl shadow-2xl overflow-hidden modal-enter">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-200 bg-gray-50/80">
          <div className="flex items-center gap-2">
            <FileCode className="text-amber-700" size={20} />
            <div>
              <h2 className="text-sm font-bold text-gray-900">{title}</h2>
              <span className="text-[11px] font-mono text-gray-500">{filename}.html</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* View Mode Tabs */}
            <div className="flex items-center bg-gray-200/80 p-0.5 rounded-lg text-xs font-semibold">
              <button
                type="button"
                onClick={() => setTab('preview')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md transition-colors cursor-pointer ${
                  tab === 'preview'
                    ? 'bg-white text-amber-900 shadow-2xs font-bold'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Eye size={13} />
                <span>معاينة المقروءة</span>
              </button>
              <button
                type="button"
                onClick={() => setTab('code')}
                className={`flex items-center gap-1.5 px-3 py-1 rounded-md transition-colors cursor-pointer ${
                  tab === 'code'
                    ? 'bg-white text-amber-900 shadow-2xs font-bold'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <Code size={13} />
                <span>كود HTML المصدر</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-hidden p-0 relative bg-gray-100">
          {tab === 'preview' ? (
            <iframe
              srcDoc={htmlContent}
              title="HTML Preview"
              className="w-full h-[68vh] border-0 bg-white"
              sandbox="allow-scripts allow-modals allow-popups"
            />
          ) : (
            <div className="p-4 h-[60vh] overflow-auto custom-scrollbar">
              <pre className="text-xs font-mono text-gray-800 bg-white p-4 rounded-xl border border-gray-200 whitespace-pre-wrap break-all dir-ltr text-left">
                {htmlContent}
              </pre>
            </div>
          )}
        </div>

        {/* Actions Footer */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-gray-200 bg-white">
          <div className="text-xs text-gray-500">
            جاهز ومضمّن بالخطوط والتنسيقات العربية RTL بالكامل
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
            >
              {copied ? (
                <>
                  <Check size={14} className="text-emerald-600" />
                  <span className="text-emerald-600">تم النسخ بنجاح!</span>
                </>
              ) : (
                <>
                  <Copy size={14} />
                  <span>نسخ كود HTML</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleDownloadPdf()}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-700 hover:bg-rose-800 disabled:opacity-60 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
            >
              <Download size={14} />
              <span>{exportingPdf ? 'جارٍ تجهيز PDF...' : 'تحميل PDF (.pdf)'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="flex items-center gap-1.5 px-4 py-1.5 bg-amber-700 hover:bg-amber-800 text-white rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
            >
              <Download size={14} />
              <span>تحميل ملف .html</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
