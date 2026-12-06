import React from 'react';
import { ShieldCheck, Check, RotateCcw, History } from 'lucide-react';

interface AiSafetyBarProps {
  actionLabel?: string;
  backupSavedToDisk: boolean;
  backupFilename?: string | null;
  onKeepChanges: () => void;
  onRevertChanges: () => void;
  onOpenBackupHistory: () => void;
}

export const AiSafetyBar: React.FC<AiSafetyBarProps> = ({
  actionLabel,
  backupSavedToDisk,
  backupFilename,
  onKeepChanges,
  onRevertChanges,
  onOpenBackupHistory,
}) => {
  return (
    <div
      id="ai-safety-floating-bar"
      dir="rtl"
      role="region"
      aria-label="شريط أمان التعديلات واستعادة النسخ الاحتياطية"
      className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,760px)] bg-white/95 backdrop-blur-md border border-emerald-200/90 rounded-2xl shadow-2xl px-4 py-3 flex flex-col gap-2.5 modal-enter"
    >
      {/* Discreet Safety Indicator Line */}
      <div className="flex items-center justify-between gap-2 flex-wrap border-b border-stone-100 pb-2">
        <div
          id="ai-backup-safety-badge"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-900 bg-emerald-50 border border-emerald-200/80 px-2.5 py-1 rounded-lg"
          title={backupFilename ? `الملف المحفوظ: ${backupFilename}` : undefined}
        >
          <ShieldCheck size={14} className="text-emerald-700 shrink-0" />
          <span>
            {backupSavedToDisk
              ? 'تم حفظ نسخة احتياطية تلقائياً في مجلد Backups'
              : 'تم حفظ نسخة فورية في الذاكرة — جاري المزامنة مع مجلد Backups'}
          </span>
        </div>

        {actionLabel && (
          <span className="text-[11px] font-semibold text-stone-500 truncate max-w-[260px]">
            التعديل المطبق: <strong className="text-stone-700">{actionLabel}</strong>
          </span>
        )}
      </div>

      {/* Action Controls */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            id="ai-safety-keep-btn"
            type="button"
            onClick={onKeepChanges}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition-colors active:scale-[0.98] cursor-pointer shadow-xs"
          >
            <Check size={14} />
            <span>قبول وحفظ التعديلات</span>
          </button>

          <button
            id="ai-safety-revert-btn"
            type="button"
            onClick={onRevertChanges}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-800 hover:text-white border border-rose-200 hover:border-rose-600 text-xs font-bold transition-colors active:scale-[0.98] cursor-pointer"
          >
            <RotateCcw size={14} />
            <span>تراجع واستعادة الأصل</span>
          </button>
        </div>

        <button
          id="ai-safety-history-btn"
          type="button"
          onClick={onOpenBackupHistory}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-stone-50 hover:bg-amber-50 text-stone-700 hover:text-amber-950 border border-stone-200 hover:border-amber-300 text-xs font-bold transition-colors cursor-pointer"
        >
          <History size={14} className="text-amber-700" />
          <span>النسخ السابقة في Backups</span>
        </button>
      </div>
    </div>
  );
};

interface BackupSafetyBadgeProps {
  visible: boolean;
  backupFilename?: string | null;
  onOpenHistory: () => void;
}

export const BackupSafetyBadge: React.FC<BackupSafetyBadgeProps> = ({
  visible,
  backupFilename,
  onOpenHistory,
}) => {
  if (!visible) return null;
  return (
    <button
      id="backup-auto-safety-toast"
      type="button"
      onClick={onOpenHistory}
      dir="rtl"
      title={backupFilename ? `تم حفظ: ${backupFilename} — انقر لاستعراض النسخ السابقة` : 'انقر لاستعراض النسخ السابقة'}
      className="fixed bottom-5 left-5 z-40 inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-950/95 text-emerald-50 border border-emerald-700/70 shadow-lg text-xs font-semibold hover:bg-emerald-900 transition-colors cursor-pointer modal-enter"
    >
      <ShieldCheck size={14} className="text-emerald-300 shrink-0" />
      <span>تم حفظ نسخة احتياطية تلقائياً في مجلد Backups</span>
    </button>
  );
};
