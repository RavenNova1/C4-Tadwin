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
} from 'lucide-react';
import { AttachmentsAuditResponse, UnusedAttachmentItem } from '../../shared/apiContract';
import { vaultService } from '../../services/vaultService';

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

  const unusedFiles = audit?.unusedFiles || [];

  return (
    <div
      data-testid="unused-attachments-card"
      className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <FileSearch className="w-4 h-4 text-amber-400 shrink-0" />
            <span>فاحص المرفقات غير المستخدمة</span>
          </h3>
          <p className="text-xs text-slate-400 leading-relaxed max-w-2xl">
            يفحص جميع ملفات مجلد{' '}
            <code dir="ltr" className="text-amber-300 font-mono">
              Attachments/
            </code>{' '}
            ويقارنها بكل المسائل وتدبر القرآن وبيانات الخزانة لإظهار الملفات غير المرتبطة بأي مسألة نشطة، مع إتاحة معاينة وحذف كل ملف على حدة.
          </p>
        </div>

        <button
          type="button"
          data-testid="check-unused-attachments-btn"
          onClick={() => {
            setNotice(null);
            void runAudit();
          }}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-extrabold transition cursor-pointer disabled:opacity-60 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{loading ? 'جارٍ الفحص...' : 'فحص الآن'}</span>
        </button>
      </div>

      {audit && (
        <div
          data-testid="attachments-audit-summary"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs"
        >
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-slate-400 text-[11px]">إجمالي المرفقات</div>
            <div className="text-white font-bold font-mono mt-0.5">
              {audit.totalCount}{' '}
              <span className="text-[10.5px] text-slate-400 font-normal">
                ({formatBytes(audit.totalSize)})
              </span>
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-slate-400 text-[11px]">مستخدمة فعلياً</div>
            <div className="text-emerald-400 font-bold font-mono mt-0.5">{audit.usedCount}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-slate-400 text-[11px]">غير مستخدمة</div>
            <div
              className={`font-bold font-mono mt-0.5 ${
                audit.unusedCount > 0 ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {audit.unusedCount}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-slate-400 text-[11px]">مساحة قابلة للتوفير</div>
            <div dir="ltr" className="text-amber-300 font-bold font-mono mt-0.5 text-right">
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
              ? 'bg-emerald-950/60 border-emerald-800/80 text-emerald-300'
              : 'bg-rose-950/60 border-rose-800/80 text-rose-300'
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
        <div className="p-3 rounded-xl bg-slate-900 border border-slate-700 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span dir="ltr" className="font-mono text-slate-200 truncate">
              {previewItem.filename}
            </span>
            <button
              type="button"
              onClick={() => setPreviewItem(null)}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer"
            >
              إغلاق المعاينة
            </button>
          </div>
          <div className="max-h-72 overflow-auto rounded-lg bg-slate-950 p-2 flex items-center justify-center">
            <img
              src={previewItem.url}
              alt={previewItem.filename}
              className="max-h-64 max-w-full object-contain rounded"
            />
          </div>
        </div>
      )}

      {loading && !audit ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
          <span>جارٍ فحص المرفقات وقواعد البيانات...</span>
        </div>
      ) : unusedFiles.length === 0 ? (
        <div
          data-testid="no-unused-attachments-msg"
          className="py-6 text-center text-xs text-emerald-300/90 border border-dashed border-emerald-800/50 bg-emerald-950/20 rounded-xl flex items-center justify-center gap-2"
        >
          <Check className="w-4 h-4 text-emerald-400" />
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
                className="rounded-xl border border-slate-800/90 bg-slate-900/70 px-3.5 py-2.5 space-y-2"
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
                        className="w-11 h-11 rounded-lg border border-slate-700 bg-slate-950 overflow-hidden shrink-0 cursor-pointer hover:border-amber-500 transition"
                      >
                        <img
                          src={item.url}
                          alt={item.filename}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-slate-950 border border-slate-800 text-amber-400 flex items-center justify-center shrink-0">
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
                          className="text-xs font-mono font-bold text-slate-100 truncate max-w-[320px]"
                          title={item.filename}
                        >
                          {item.filename}
                        </span>
                        {item.inTrashOnly && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800/70 text-[10px] font-bold">
                            في سلة المهملات فقط
                          </span>
                        )}
                        {item.inSnapshots && !item.inTrashOnly && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-semibold">
                            في لقطة قديمة فقط
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5 flex-wrap">
                        <span dir="ltr" className="font-mono text-amber-300 font-semibold">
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
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        title="فتح الملف"
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs"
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
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/70 hover:text-rose-200 border border-slate-700 hover:border-rose-700/70 text-slate-200 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    )}
                  </div>
                </div>

                {isConfirming && (
                  <div className="p-3 rounded-lg bg-rose-950/35 border border-rose-800/70 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11.5px] text-rose-200 leading-relaxed">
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
                        className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        data-testid={`confirm-delete-attachment-${item.filename}`}
                        disabled={isDeleting}
                        onClick={() => void handleConfirmDelete(item.filename)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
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
