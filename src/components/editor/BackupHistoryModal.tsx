import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  History,
  RotateCcw,
  X,
  HardDrive,
  Plus,
  Loader2,
  FolderOpen,
  FileText,
  Sparkles,
  BookmarkCheck,
  AlertCircle,
} from 'lucide-react';
import { Masala } from '../../types';
import { vaultService } from '../../services/vaultService';
import {
  MasalaBackupSummary,
  formatBackupSize,
  getBackupReasonLabel,
} from '../../utils/backupSnapshotHelpers';

interface BackupHistoryModalProps {
  isOpen: boolean;
  masalaId: string;
  masalaTitle: string;
  onClose: () => void;
  onBeforeManualBackup?: () => Promise<void> | void;
  onRestoredFromDisk: (restored: Masala, backupFilename: string) => void;
  onBackupCreated?: (snapshot: { backupFilename: string; timestamp: string }) => void;
}

const AR_DATETIME_FMT = new Intl.DateTimeFormat('ar-SA', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

export const BackupHistoryModal: React.FC<BackupHistoryModalProps> = ({
  isOpen,
  masalaId,
  masalaTitle,
  onClose,
  onBeforeManualBackup,
  onRestoredFromDisk,
  onBackupCreated,
}) => {
  const [backups, setBackups] = useState<MasalaBackupSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [restoringFilename, setRestoringFilename] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const fetchBackups = useCallback(async () => {
    if (!masalaId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await vaultService.listMasalaBackups(masalaId);
      setBackups(list);
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذّر قراءة النسخ الاحتياطية من مجلد Backups.');
    } finally {
      setLoading(false);
    }
  }, [masalaId]);

  useEffect(() => {
    if (isOpen) {
      setStatusNotice(null);
      setErrorMsg(null);
      void fetchBackups();
    }
  }, [isOpen, fetchBackups]);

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

  const handleCreateManualBackup = async () => {
    if (!masalaId || creating) return;
    setCreating(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      await onBeforeManualBackup?.();
      const created = await vaultService.createMasalaBackup(masalaId, 'manual', 'نسخة احتياطية يدوية');
      setStatusNotice('تم حفظ نسخة احتياطية جديدة في مجلد Backups بنجاح.');
      onBackupCreated?.({ backupFilename: created.backupFilename, timestamp: created.timestamp });
      await fetchBackups();
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذّر إنشاء النسخة الاحتياطية.');
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async (backupFilename: string) => {
    if (!masalaId || restoringFilename) return;
    setRestoringFilename(backupFilename);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const restored = await vaultService.restoreMasalaBackup(masalaId, backupFilename);
      onRestoredFromDisk(restored, backupFilename);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذّرت استعادة النسخة المحددة.');
    } finally {
      setRestoringFilename(null);
    }
  };

  const handleOpenBackupsFolder = () => {
    void vaultService.openFolder('Backups');
  };

  if (!isOpen) return null;

  return (
    <div
      id="backup-history-modal-backdrop"
      dir="rtl"
      className="fixed inset-0 z-50 bg-stone-950/55 backdrop-blur-[2px] flex items-center justify-center p-4 backdrop-enter"
      onClick={onClose}
    >
      <div
        id="backup-history-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-history-title"
        className="w-full max-w-2xl bg-white border border-stone-200 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh] modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-stone-50/90 border-b border-stone-200 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
              <ShieldCheck size={19} />
            </div>
            <div className="min-w-0">
              <h2
                id="backup-history-title"
                className="text-base font-bold text-stone-900 font-serif truncate"
              >
                النسخ الاحتياطية السابقة في Backups
              </h2>
              <p className="text-xs text-stone-500 mt-0.5 truncate">
                المسألة: <span className="font-semibold text-stone-700">{masalaTitle || 'بدون عنوان'}</span>
                {' · '}
                <span dir="ltr" className="font-mono text-[11px] text-stone-500">
                  AlJami_Vault/Backups/
                </span>
              </p>
            </div>
          </div>

          <button
            id="backup-history-close-btn"
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-stone-400 hover:text-stone-700 hover:bg-stone-200/60 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Action Strip */}
        <div className="px-5 py-3 bg-white border-b border-stone-100 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 text-xs text-stone-600">
            <HardDrive size={14} className="text-emerald-700 shrink-0" />
            <span>
              عدد النسخ المحفوظة على القرص:{' '}
              <strong className="font-mono tabular-nums text-stone-900">{backups.length}</strong>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              id="backup-open-folder-btn"
              type="button"
              onClick={handleOpenBackupsFolder}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 text-xs font-semibold transition-colors cursor-pointer"
              title="فتح مجلد Backups على جهازك"
            >
              <FolderOpen size={13} className="text-amber-700" />
              <span>فتح مجلد Backups</span>
            </button>

            <button
              id="backup-create-manual-btn"
              type="button"
              onClick={handleCreateManualBackup}
              disabled={creating}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold transition-colors cursor-pointer shadow-2xs"
            >
              {creating ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
              <span>حفظ نسخة احتياطية الآن</span>
            </button>
          </div>
        </div>

        {/* Notices */}
        {(errorMsg || statusNotice) && (
          <div className="px-5 pt-3">
            {errorMsg && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
                <AlertCircle size={14} className="shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}
            {statusNotice && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium">
                <ShieldCheck size={14} className="shrink-0 text-emerald-700" />
                <span>{statusNotice}</span>
              </div>
            )}
          </div>
        )}

        {/* Snapshot List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5 custom-scrollbar">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-stone-400 gap-2">
              <Loader2 size={22} className="animate-spin text-emerald-700" />
              <span className="text-xs font-medium">جاري قراءة النسخ المحفوظة من القرص...</span>
            </div>
          ) : backups.length === 0 ? (
            <div className="py-12 px-4 text-center border border-dashed border-stone-200 rounded-xl bg-stone-50/50">
              <History size={28} className="mx-auto text-stone-300 mb-2.5" />
              <p className="text-sm font-bold text-stone-700">لا توجد نسخ احتياطية محفوظة لهذه المسألة بعد</p>
              <p className="text-xs text-stone-500 mt-1 max-w-md mx-auto leading-relaxed">
                يُنشئ النظام تلقائياً نسخة احتياطية على القرص قبل أي تعديل آلي أو بالذكاء الاصطناعي، ويمكنك أيضاً حفظ نسخة يدوية في أي لحظة من الزر أعلاه.
              </p>
            </div>
          ) : (
            backups.map((item, idx) => {
              const isRestoring = restoringFilename === item.backupFilename;
              const isPreAi = item.reason === 'pre_ai_edit';
              const formattedDate = (() => {
                const d = new Date(item.timestamp);
                return Number.isNaN(d.getTime()) ? item.timestamp : AR_DATETIME_FMT.format(d);
              })();

              return (
                <div
                  key={item.backupFilename}
                  data-backup-filename={item.backupFilename}
                  className="group p-3.5 rounded-xl border border-stone-200 hover:border-emerald-300 bg-white hover:bg-emerald-50/20 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                          isPreAi
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                            : 'bg-amber-50 text-amber-900 border-amber-200'
                        }`}
                      >
                        {isPreAi ? (
                          <Sparkles size={11} className="text-emerald-700" />
                        ) : (
                          <BookmarkCheck size={11} className="text-amber-700" />
                        )}
                        <span>{item.label || getBackupReasonLabel(item.reason)}</span>
                      </span>

                      {idx === 0 && (
                        <span className="text-[10px] font-bold text-stone-500">الأحدث</span>
                      )}

                      <span className="text-xs font-semibold text-stone-800 tabular-nums">
                        {formattedDate}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-stone-500 flex-wrap">
                      {item.title && (
                        <span className="inline-flex items-center gap-1 text-stone-700 font-medium truncate max-w-[260px]">
                          <FileText size={11} className="text-stone-400 shrink-0" />
                          <span className="truncate">{item.title}</span>
                        </span>
                      )}
                      {typeof item.wordCount === 'number' && (
                        <span className="font-mono tabular-nums">{item.wordCount} كلمة</span>
                      )}
                      <span className="font-mono tabular-nums" dir="ltr">
                        {formatBackupSize(item.size)}
                      </span>
                      <span
                        dir="ltr"
                        className="font-mono text-[10px] text-stone-400 truncate max-w-[220px]"
                        title={item.backupFilename}
                      >
                        {item.backupFilename}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(restoringFilename)}
                    onClick={() => void handleRestore(item.backupFilename)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-700 text-emerald-900 hover:text-white disabled:opacity-50 text-xs font-bold transition-colors cursor-pointer shrink-0"
                    title="استعادة هذه النسخة فوراً واستبدال النص الحالي"
                  >
                    {isRestoring ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <RotateCcw size={13} />
                    )}
                    <span>{isRestoring ? 'جاري الاستعادة...' : 'استعادة'}</span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-stone-50 border-t border-stone-200 flex items-center justify-between text-[11px] text-stone-500">
          <span>الاستعادة تُعيد كامل النص والتنسيق من ملف النسخة المحفوظ على القرص الصلب بأمان تام.</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded-lg bg-white border border-stone-200 hover:bg-stone-100 text-stone-700 font-semibold cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};
