import React, { useCallback, useEffect, useState } from 'react';
import {
  Database,
  RefreshCw,
  RotateCcw,
  Check,
  AlertTriangle,
  ShieldCheck,
  Loader2,
  Clock,
  HardDrive,
} from 'lucide-react';
import { AutoBackupItem } from '../../types';
import { vaultService } from '../../services/vaultService';

interface AutoDbBackupsCardProps {
  onReloadVault?: () => Promise<void> | void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatArabicDateTime(iso: string): string {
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

export const AutoDbBackupsCard: React.FC<AutoDbBackupsCardProps> = ({ onReloadVault }) => {
  const [backups, setBackups] = useState<AutoBackupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningNow, setRunningNow] = useState(false);
  const [confirmFilename, setConfirmFilename] = useState<string | null>(null);
  const [restoringFilename, setRestoringFilename] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const refreshList = useCallback(async () => {
    setLoading(true);
    try {
      const list = await vaultService.listAutoBackups();
      setBackups(list);
    } catch {
      setNotice({ kind: 'error', text: 'تعذر جلب قائمة النسخ الاحتياطية التلقائية.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  const handleRunBackupNow = async () => {
    if (runningNow) return;
    setRunningNow(true);
    setNotice(null);
    try {
      const res = await vaultService.runAutoBackupNow();
      if (res.success) {
        if (Array.isArray(res.backups)) {
          setBackups(res.backups);
        } else {
          await refreshList();
        }
        setNotice({
          kind: 'success',
          text: `تم إنشاء نسخة احتياطية نظيفة لقاعدة البيانات (${res.filename || 'aljami_auto'}) بنجاح.`,
        });
      } else {
        setNotice({ kind: 'error', text: res.error || 'تعذر إنشاء النسخة الاحتياطية.' });
      }
    } finally {
      setRunningNow(false);
    }
  };

  const handleConfirmRestore = async (filename: string) => {
    if (restoringFilename) return;
    setRestoringFilename(filename);
    setNotice(null);
    try {
      const res = await vaultService.restoreAutoBackup(filename);
      if (res.success) {
        setConfirmFilename(null);
        await refreshList();
        await onReloadVault?.();
        setNotice({
          kind: 'success',
          text: `تمت استعادة قاعدة البيانات من ${filename} بنجاح (وحُفظت نسخة أمان تلقائية: ${res.safetySnapshotFilename || 'pre_restore'}).`,
        });
      } else {
        setNotice({ kind: 'error', text: res.error || 'فشل استعادة النسخة الاحتياطية.' });
      }
    } finally {
      setRestoringFilename(null);
    }
  };

  return (
    <div
      data-testid="auto-db-backups-card"
      className="p-5 rounded-2xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-stone-600 shrink-0" />
            <span>النسخ الاحتياطي التلقائي لقاعدة البيانات</span>
          </h3>
          <p className="text-[13px] text-stone-700 leading-relaxed leading-relaxed max-w-2xl">
            يُنشئ النظام تلقائياً نسخة يومية خفيفة لملف <code dir="ltr" className="text-stone-800 font-mono bg-stone-200/60 px-1 py-0.5 rounded">aljami.db</code> فقط (دون نسخ ملفات الوسائط في <code dir="ltr" className="text-stone-700 font-mono bg-stone-200/60 px-1 py-0.5 rounded">Attachments/</code>)، مع الاحتفاظ بآخر 5 نسخ دوّارة داخل مجلد <code dir="ltr" className="text-stone-700 font-mono bg-stone-200/60 px-1 py-0.5 rounded">Backups/</code>.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void refreshList()}
            disabled={loading}
            title="تحديث القائمة"
            className="p-2 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-600 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            data-testid="run-auto-backup-now-btn"
            onClick={() => void handleRunBackupNow()}
            disabled={runningNow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-60"
          >
            {runningNow ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Database className="w-3.5 h-3.5" />
            )}
            <span>نسخ احتياطي الآن</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          data-testid="auto-backup-notice"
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

      {loading && backups.length === 0 ? (
        <div className="py-6 flex items-center justify-center gap-2 text-[13px] text-stone-700 leading-relaxed">
          <Loader2 className="w-4 h-4 animate-spin text-stone-600" />
          <span>جارٍ قراءة النسخ التلقائية المحفوظة...</span>
        </div>
      ) : backups.length === 0 ? (
        <div className="py-6 text-center text-[13px] text-stone-700 leading-relaxed border border-dashed border-stone-300 rounded-xl bg-[#F5F2EB]/60">
          لا توجد نسخ تلقائية محفوظة بعد. اضغط «نسخ احتياطي الآن» لإنشاء أول نسخة لقاعدة البيانات.
        </div>
      ) : (
        <div className="space-y-2" data-testid="auto-backup-list">
          {backups.map((item, idx) => {
            const isConfirming = confirmFilename === item.filename;
            const isRestoring = restoringFilename === item.filename;

            return (
              <div
                key={item.filename}
                data-testid={`auto-backup-row-${item.filename}`}
                className="rounded-xl border border-[#D5CEC2] bg-[#F5F2EB] px-3.5 py-2.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[#E3DDD2] border border-[#CFC8BB] text-stone-600 flex items-center justify-center shrink-0">
                      <HardDrive className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span dir="ltr" className="text-xs font-mono font-bold text-stone-900 truncate">
                          {item.filename}
                        </span>
                        {idx === 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-[#E3DDD2] text-stone-700 border border-[#CFC8BB] text-xs font-semibold">
                            الأحدث
                          </span>
                        )}
                        {item.filename.endsWith('.zst') && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-semibold">
                            مضغوط Zstd
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-stone-600 mt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>{formatArabicDateTime(item.createdAt)}</span>
                        </span>
                        <span>•</span>
                        <span dir="ltr" className="font-mono text-stone-700">
                          {formatBytes(item.size)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {!isConfirming && (
                    <button
                      type="button"
                      data-testid={`restore-auto-backup-btn-${item.filename}`}
                      disabled={Boolean(restoringFilename)}
                      onClick={() => setConfirmFilename(item.filename)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F2EB] hover:bg-amber-50 hover:text-amber-800 border border-[#CFC8BB] hover:border-amber-300 text-stone-700 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>استعادة</span>
                    </button>
                  )}
                </div>

                {isConfirming && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] text-amber-900 leading-relaxed">
                      سيتم حفظ نسخة أمان تلقائية لقاعدة البيانات الحالية أولاً قبل الاستعادة من{' '}
                      <span dir="ltr" className="font-mono font-bold">
                        {item.filename}
                      </span>
                      .
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isRestoring}
                        onClick={() => setConfirmFilename(null)}
                        className="px-2.5 py-1 rounded-md bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-700 text-xs font-semibold cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        data-testid={`confirm-restore-auto-backup-${item.filename}`}
                        disabled={isRestoring}
                        onClick={() => void handleConfirmRestore(item.filename)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        {isRestoring ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3 h-3" />
                        )}
                        <span>تأكيد الاستعادة</span>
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
