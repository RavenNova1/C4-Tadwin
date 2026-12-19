import React, { useEffect, useState } from 'react';
import { X, Copy, Check, Download, FileCode2 } from 'lucide-react';
import { MarkdownViewer } from '../../components/common/MarkdownViewer';
import compressionBlueprintDoc from '../../../Manuals/01_Compression_Blueprint.md?raw';

export const COMPRESSION_BLUEPRINT_MARKDOWN = compressionBlueprintDoc;

interface CompressionBlueprintModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const CompressionBlueprintModal: React.FC<CompressionBlueprintModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(COMPRESSION_BLUEPRINT_MARKDOWN);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = COMPRESSION_BLUEPRINT_MARKDOWN;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      } finally {
        document.body.removeChild(ta);
      }
    }
  };

  const handleDownload = () => {
    const blob = new Blob([COMPRESSION_BLUEPRINT_MARKDOWN], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aljami_compression_blueprint.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-950/45 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="compression-blueprint-title"
    >
      <div
        className="w-full max-w-4xl max-h-[86vh] rounded-2xl bg-[#F5F2EB] border border-[#CFC8BB] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-[#E9E5DC] border-b border-[#CFC8BB] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileCode2 className="w-4 h-4 text-stone-600 shrink-0" />
            <h3 id="compression-blueprint-title" className="text-sm font-bold text-stone-900 truncate">
              دليل وبنية الضغط الكاملة (لإعادة الإنشاء بواسطة الذكاء الاصطناعي)
            </h3>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowRaw((r) => !r)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-700 text-xs font-semibold transition cursor-pointer"
            >
              <span>{showRaw ? 'عرض منسّق' : 'Markdown خام'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-700 text-xs font-semibold transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تنزيل .md</span>
            </button>
            <button
              type="button"
              data-testid="copy-compression-blueprint-btn"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold transition cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'تم النسخ!' : 'نسخ الدليل للذكاء الاصطناعي'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق الدليل"
              className="p-1.5 rounded-lg text-stone-600 hover:text-stone-800 hover:bg-[#DAD3C6]/60 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-5 py-2.5 bg-[#F5F2EB] border-b border-[#D5CEC2] text-xs text-stone-600">
          يحتوي هذا المستند على كافة تفاصيل الخوارزميات، المعادلات، الصيغ الثنائية، وإعدادات البناء المستخدمة لضغط{' '}
          <code dir="ltr" className="text-stone-800 font-mono bg-[#E3DDD2] px-1 py-0.5 rounded">hadith.db</code> و{' '}
          <code dir="ltr" className="text-stone-800 font-mono bg-[#E3DDD2] px-1 py-0.5 rounded">aljami.db</code> والملف التنفيذي{' '}
          <code dir="ltr" className="text-stone-800 font-mono bg-[#E3DDD2] px-1 py-0.5 rounded">.exe</code>.
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 bg-[#E9E5DC] custom-scrollbar">
          {showRaw ? (
            <pre
              dir="ltr"
              className="text-left text-xs leading-relaxed font-mono text-stone-800 whitespace-pre-wrap break-words select-all bg-[#F5F2EB] border border-[#CFC8BB] rounded-xl p-4"
            >
              {COMPRESSION_BLUEPRINT_MARKDOWN}
            </pre>
          ) : (
            <div className="bg-[#FAF8F4] border border-[#CFC8BB] rounded-xl p-5">
              <MarkdownViewer content={COMPRESSION_BLUEPRINT_MARKDOWN} dir="ltr" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
