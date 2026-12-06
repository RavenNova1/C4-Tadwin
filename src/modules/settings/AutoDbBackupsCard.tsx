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
      className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-400 shrink-0" />
            <span>النسخ الاحتياطي التلقائي لقاعدة البيانات</span>
          </h3>
          <p className="text-xs text-slate-400 leading-relaxed max-w-2xl">
            يُنشئ النظام تلقائياً نسخة يومية خفيفة لملف <code dir="ltr" className="text-teal-300 font-mono">aljami.db</code> فقط (دون نسخ ملفات الوسائط في <code dir="ltr" className="text-slate-300 font-mono">Attachments/</code>)، مع الاحتفاظ بآخر 5 نسخ دوّارة داخل مجلد <code dir="ltr" className="text-slate-300 font-mono">Backups/</code>.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void refreshList()}
            disabled={loading}
            title="تحديث القائمة"
            className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            data-testid="run-auto-backup-now-btn"
            onClick={() => void handleRunBackupNow()}
            disabled={runningNow}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-extrabold transition cursor-pointer disabled:opacity-60"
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

      {loading && backups.length === 0 ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-teal-400" />
          <span>جارٍ قراءة النسخ التلقائية المحفوظة...</span>
        </div>
      ) : backups.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-xl">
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
                className="rounded-xl border border-slate-800/90 bg-slate-900/70 px-3.5 py-2.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-teal-950/80 border border-teal-800/60 text-teal-400 flex items-center justify-center shrink-0">
                      <HardDrive className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span dir="ltr" className="text-xs font-mono font-bold text-slate-100 truncate">
                          {item.filename}
                        </span>
                        {idx === 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-teal-950 text-teal-300 border border-teal-800/70 text-[10px] font-bold">
                            الأحدث
                          </span>
                        )}
                        {item.filename.endsWith('.zst') && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800/70 text-[10px] font-bold">
                            مضغوط Zstd
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>{formatArabicDateTime(item.createdAt)}</span>
                        </span>
                        <span>•</span>
                        <span dir="ltr" className="font-mono text-slate-300">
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
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-amber-900/60 hover:text-amber-200 border border-slate-700 hover:border-amber-700/70 text-slate-200 text-xs font-bold transition cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>استعادة</span>
                    </button>
                  )}
                </div>

                {isConfirming && (
                  <div className="p-3 rounded-lg bg-amber-950/40 border border-amber-800/70 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11.5px] text-amber-200 leading-relaxed">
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
                        className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        data-testid={`confirm-restore-auto-backup-${item.filename}`}
                        disabled={isRestoring}
                        onClick={() => void handleConfirmRestore(item.filename)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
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
