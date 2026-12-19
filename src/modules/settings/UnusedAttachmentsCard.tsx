import React, { useCallback, useEffect, useState } from 'react';
import {
  FileSearch,
  RefreshCw,
  Trash2,
  Check,
  AlertTriangle,
  Loader2,
  Image as ImageIcon,
  Film,
  Headphones,
  FileText,
  ExternalLink,
  Clock,
  Minimize2,
} from 'lucide-react';
import { AttachmentsAuditResponse, UnusedAttachmentItem } from '../../shared/apiContract';
import { vaultService } from '../../services/vaultService';
import { optimizeImagePayloadToWebp } from '../../utils/imageOptimizer';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatArabicDateTime(iso: string): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('ar-SA', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const UnusedAttachmentsCard: React.FC = () => {
  const [audit, setAudit] = useState<AttachmentsAuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmFilename, setConfirmFilename] = useState<string | null>(null);
  const [deletingFilename, setDeletingFilename] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<UnusedAttachmentItem | null>(null);
  const [optimizingImages, setOptimizingImages] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const runAudit = useCallback(async () => {
    setLoading(true);
    try {
      const res = await vaultService.auditAttachments();
      if (res?.success) {
        setAudit(res);
      } else {
        setNotice({
          kind: 'error',
          text: res?.error || 'تعذر فحص مجلد المرفقات.',
        });
      }
    } catch {
      setNotice({ kind: 'error', text: 'تعذر الاتصال بالخادم المحلي لفحص المرفقات.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void runAudit();
  }, [runAudit]);

  const handleConfirmDelete = async (filename: string) => {
    if (deletingFilename) return;
    setDeletingFilename(filename);
    setNotice(null);
    try {
      const res = await vaultService.deleteAttachment(filename);
      if (res?.success) {
        setConfirmFilename(null);
        if (previewItem?.filename === filename) setPreviewItem(null);
        setAudit((prev) => {
          if (!prev) return prev;
          const nextUnused = prev.unusedFiles.filter((f) => f.filename !== filename);
          const freed = res.freedBytes ?? 0;
          return {
            ...prev,
            totalCount: Math.max(0, prev.totalCount - 1),
            totalSize: Math.max(0, prev.totalSize - freed),
            unusedCount: nextUnused.length,
            unusedSize: nextUnused.reduce((sum, f) => sum + f.size, 0),
            unusedFiles: nextUnused,
          };
        });
        setNotice({
          kind: 'success',
          text: `تم حذف المرفق "${filename}" (${formatBytes(res.freedBytes ?? 0)}) نهائياً.`,
        });
      } else {
        setNotice({
          kind: 'error',
          text: res?.error || `تعذر حذف الملف "${filename}".`,
        });
      }
    } catch {
      setNotice({ kind: 'error', text: `حدث خطأ أثناء حذف "${filename}".` });
    } finally {
      setDeletingFilename(null);
    }
  };

  const handleOptimizeImagesToWebp = async () => {
    if (optimizingImages) return;
    setOptimizingImages(true);
    setNotice(null);
    try {
      const images = await vaultService.listImageAttachments();
      const candidates = images.filter(
        (img) =>
          img.size >= 32 * 1024 &&
          !/\.(webp|gif|svg)$/i.test(img.filename)
      );
      if (candidates.length === 0) {
        setNotice({
          kind: 'success',
          text: 'جميع الصور الكبيرة مضغوطة بصيغة WebP بالفعل.',
        });
        return;
      }

      let convertedCount = 0;
      let totalSaved = 0;
      for (const img of candidates) {
        try {
          const resp = await fetch(img.url, { cache: 'no-store' });
          if (!resp.ok) continue;
          const blob = await resp.blob();
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => reject(new Error('read failed'));
            reader.readAsDataURL(blob);
          });
          if (!dataUrl) continue;
          const opt = await optimizeImagePayloadToWebp(dataUrl, img.filename, 0.9);
          if (!opt.converted || opt.base64Data === dataUrl) continue;
          const res = await vaultService.replaceOptimizedAttachment(img.filename, opt.base64Data);
          if (res?.success && !res.skipped && res.savedBytes > 0) {
            convertedCount += 1;
            totalSaved += res.savedBytes;
          }
        } catch {
          // continue next candidate safely
        }
      }

      await runAudit();
      setNotice({
        kind: 'success',
        text:
          convertedCount > 0
            ? `تم تحويل وضغط ${convertedCount} صورة إلى WebP وتحديث الروابط تلقائياً (توفير ${formatBytes(totalSaved)}).`
            : 'الصور الحالية بأفضل حجم ممكن بالفعل دون الحاجة لإعادة الضغط.',
      });
    } catch {
      setNotice({ kind: 'error', text: 'تعذر ضغط صور المرفقات.' });
    } finally {
      setOptimizingImages(false);
    }
  };

  const unusedFiles = audit?.unusedFiles || [];

  return (
    <div
      data-testid="unused-attachments-card"
      className="p-5 rounded-2xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <FileSearch className="w-4 h-4 text-stone-600 shrink-0" />
            <span>فاحص المرفقات غير المستخدمة</span>
          </h3>
          <p className="text-[13px] text-stone-700 leading-relaxed leading-relaxed max-w-2xl">
            يفحص جميع ملفات مجلد{' '}
            <code dir="ltr" className="text-stone-800 font-mono bg-stone-200/60 px-1 py-0.5 rounded">
              Attachments/
            </code>{' '}
            ويقارنها بكل المسائل وتدبر القرآن وبيانات الخزانة لإظهار الملفات غير المرتبطة بأي مسألة نشطة، مع إتاحة معاينة وحذف كل ملف على حدة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="optimize-attachment-images-btn"
            onClick={() => void handleOptimizeImagesToWebp()}
            disabled={optimizingImages || loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-800 text-xs font-semibold transition cursor-pointer disabled:opacity-60"
          >
            {optimizingImages ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Minimize2 className="w-3.5 h-3.5" />
            )}
            <span>{optimizingImages ? 'جارٍ ضغط الصور...' : 'ضغط الصور إلى WebP'}</span>
          </button>

          <button
            type="button"
            data-testid="check-unused-attachments-btn"
            onClick={() => {
              setNotice(null);
              void runAudit();
            }}
            disabled={loading || optimizingImages}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'جارٍ الفحص...' : 'فحص الآن'}</span>
          </button>
        </div>
      </div>

      {audit && (
        <div
          data-testid="attachments-audit-summary"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs"
        >
          <div className="p-2.5 rounded-xl bg-[#F5F2EB] border border-[#D5CEC2]">
            <div className="text-stone-600 text-xs">إجمالي المرفقات</div>
            <div className="text-stone-900 font-bold font-mono mt-0.5">
              {audit.totalCount}{' '}
              <span className="text-xs text-stone-600 font-normal">
                ({formatBytes(audit.totalSize)})
              </span>
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F5F2EB] border border-[#D5CEC2]">
            <div className="text-stone-600 text-xs">مستخدمة فعلياً</div>
            <div className="text-emerald-700 font-bold font-mono mt-0.5">{audit.usedCount}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F5F2EB] border border-[#D5CEC2]">
            <div className="text-stone-600 text-xs">غير مستخدمة</div>
            <div
              className={`font-bold font-mono mt-0.5 ${
                audit.unusedCount > 0 ? 'text-amber-700' : 'text-emerald-700'
              }`}
            >
              {audit.unusedCount}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F5F2EB] border border-[#D5CEC2]">
            <div className="text-stone-600 text-xs">مساحة قابلة للتوفير</div>
            <div dir="ltr" className="text-stone-800 font-bold font-mono mt-0.5 text-right">
              {formatBytes(audit.unusedSize)}
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div
          data-testid="unused-attachments-notice"
          className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 border ${
            notice.kind === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {notice.kind === 'success' ? (
            <Check className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {previewItem && previewItem.kind === 'image' && (
        <div className="p-3 rounded-xl bg-[#F5F2EB] border border-[#CFC8BB] space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span dir="ltr" className="font-mono text-stone-800 truncate">
              {previewItem.filename}
            </span>
            <button
              type="button"
              onClick={() => setPreviewItem(null)}
              className="px-2 py-0.5 rounded bg-[#E3DDD2] hover:bg-[#DAD3C6] text-stone-700 text-xs cursor-pointer"
            >
              إغلاق المعاينة
            </button>
          </div>
          <div className="max-h-72 overflow-auto rounded-lg bg-[#E9E5DC] border border-[#D5CEC2] p-2 flex items-center justify-center">
            <img
              src={previewItem.url}
              alt={previewItem.filename}
              className="max-h-64 max-w-full object-contain rounded"
            />
          </div>
        </div>
      )}

      {loading && !audit ? (
        <div className="py-6 flex items-center justify-center gap-2 text-[13px] text-stone-700 leading-relaxed">
          <Loader2 className="w-4 h-4 animate-spin text-stone-600" />
          <span>جارٍ فحص المرفقات وقواعد البيانات...</span>
        </div>
      ) : audit && unusedFiles.length === 0 ? (
        <div
          data-testid="no-unused-attachments-msg"
          className="py-6 text-center text-xs text-emerald-800 border border-dashed border-emerald-200 bg-emerald-50/70 rounded-xl flex items-center justify-center gap-2"
        >
          <Check className="w-4 h-4 text-emerald-600" />
          <span>جميع الملفات داخل مجلد المرفقات مستخدمة — لا توجد ملفات مهملة.</span>
        </div>
      ) : (
        <div className="space-y-2" data-testid="unused-attachments-list">
          {unusedFiles.map((item) => {
            const isConfirming = confirmFilename === item.filename;
            const isDeleting = deletingFilename === item.filename;

            return (
              <div
                key={item.filename}
                data-testid={`unused-attachment-row-${item.filename}`}
                className="rounded-xl border border-[#D5CEC2] bg-[#F5F2EB] px-3.5 py-2.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {item.kind === 'image' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewItem((prev) =>
                            prev?.filename === item.filename ? null : item
                          )
                        }
                        title="معاينة الصورة"
                        className="w-11 h-11 rounded-lg border border-[#CFC8BB] bg-stone-50 overflow-hidden shrink-0 cursor-pointer hover:border-stone-400 transition"
                      >
                        <img
                          src={item.url}
                          alt={item.filename}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-[#E3DDD2] border border-[#CFC8BB] text-stone-600 flex items-center justify-center shrink-0">
                        {item.kind === 'video' ? (
                          <Film className="w-4 h-4" />
                        ) : item.kind === 'audio' ? (
                          <Headphones className="w-4 h-4" />
                        ) : (
                          <FileText className="w-4 h-4" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          dir="ltr"
                          className="text-xs font-mono font-bold text-stone-900 truncate max-w-[320px]"
                          title={item.filename}
                        >
                          {item.filename}
                        </span>
                        {item.inTrashOnly && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold">
                            في سلة المهملات فقط
                          </span>
                        )}
                        {item.inSnapshots && !item.inTrashOnly && (
                          <span className="px-1.5 py-0.5 rounded bg-[#E3DDD2] text-stone-700 border border-[#CFC8BB] text-xs font-semibold">
                            في لقطة قديمة فقط
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-stone-600 mt-0.5 flex-wrap">
                        <span dir="ltr" className="font-mono text-stone-700 font-semibold">
                          {formatBytes(item.size)}
                        </span>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>{formatArabicDateTime(item.modifiedAt)}</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.kind === 'image' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewItem((prev) =>
                            prev?.filename === item.filename ? null : item
                          )
                        }
                        title="معاينة الصورة"
                        className="p-1.5 rounded-lg bg-[#E3DDD2] hover:bg-[#DAD3C6] text-stone-700 text-xs cursor-pointer"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        title="فتح الملف"
                        className="p-1.5 rounded-lg bg-[#E3DDD2] hover:bg-[#DAD3C6] text-stone-700 text-xs"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}

                    {!isConfirming && (
                      <button
                        type="button"
                        data-testid={`delete-unused-attachment-${item.filename}`}
                        disabled={Boolean(deletingFilename)}
                        onClick={() => setConfirmFilename(item.filename)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-rose-50 hover:text-rose-700 border border-[#CFC8BB] hover:border-rose-300 text-stone-700 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    )}
                  </div>
                </div>

                {isConfirming && (
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] text-rose-900 leading-relaxed">
                      حذف{' '}
                      <span dir="ltr" className="font-mono font-bold">
                        {item.filename}
                      </span>{' '}
                      نهائياً من مجلد{' '}
                      <span dir="ltr" className="font-mono">
                        Attachments/
                      </span>
                      ؟ لا يمكن التراجع عن الحذف.
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmFilename(null)}
                        className="px-2.5 py-1 rounded-md bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-700 text-xs font-semibold cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        data-testid={`confirm-delete-attachment-${item.filename}`}
                        disabled={isDeleting}
                        onClick={() => void handleConfirmDelete(item.filename)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        {isDeleting ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                        <span>تأكيد الحذف</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
