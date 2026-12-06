import React, { useId, useState } from 'react';
import { Database, FolderOpen, Loader2, RefreshCw, ScrollText } from 'lucide-react';
import { hubApi } from '../../services/hubApi';
import type { HadithStatusResponse } from '../../shared/apiContract';

interface HadithSetupCardProps {
  status: HadithStatusResponse | null;
  onConnected: (nextStatus: HadithStatusResponse) => void;
  onCancelChange?: () => void;
  isRelinking?: boolean;
}

export const HadithSetupCard: React.FC<HadithSetupCardProps> = ({
  status,
  onConnected,
  onCancelChange,
  isRelinking = false,
}) => {
  const inputId = useId();
  const [manualPath, setManualPath] = useState(
    status?.dbPath || status?.defaultSuggestedPath || ''
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const connectPath = async (rawPath: string) => {
    const trimmed = rawPath.trim();
    if (!trimmed) {
      setErrorMsg('يرجى إدخال مسار ملف hadith.db أو hadith.db.zst');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const updated = await hubApi.hadith.setPath(trimmed);
      onConnected(updated);
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر قراءة قاعدة بيانات الحديث من هذا المسار');
    } finally {
      setBusy(false);
    }
  };

  const handleBrowse = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const picked = await hubApi.hadith.browseFile();
      if (!picked.cancelled && picked.path) {
        setManualPath(picked.path);
        const updated = await hubApi.hadith.setPath(picked.path);
        onConnected(updated);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر فتح نافذة اختيار الملف');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void connectPath(manualPath);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        e.preventDefault();
        return;
      }
    }
  };

  return (
    <div
      dir="rtl"
      className="h-full w-full flex items-center justify-center p-6 bg-[#101318] text-slate-200 overflow-y-auto"
    >
      <div className="w-full max-w-xl rounded-2xl border border-slate-800 bg-[#161b22] shadow-2xl p-6 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <ScrollText className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-white">
                {isRelinking
                  ? 'تغيير موقع قاعدة بيانات الحديث (hadith.db)'
                  : 'ربط قاعدة بيانات الحديث والتخريج (hadith.db)'}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                قاعدة الحديث منفصلة تماماً عن خزانة <code className="text-amber-300">aljami.db</code> حتى لا تثقل النسخ الاحتياطي.
              </p>
            </div>
          </div>
          {isRelinking && onCancelChange && (
            <button
              type="button"
              onClick={onCancelChange}
              className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white bg-slate-800/70 hover:bg-slate-800 cursor-pointer"
            >
              إلغاء
            </button>
          )}
        </div>

        <div className="rounded-xl bg-[#0d1117] border border-slate-800/90 p-4 text-xs text-slate-300 space-y-2 leading-relaxed">
          <div className="flex items-center gap-2 text-amber-300 font-bold">
            <Database className="w-4 h-4 shrink-0" />
            <span>
              {isRelinking
                ? 'الملف الحالي مرتبط — يمكنك اختيار ملف أو مجلد آخر'
                : 'لم يُعثر على ملف hadith.db تلقائياً في المسار الافتراضي'}
            </span>
          </div>
          {isRelinking && status?.dbPath && (
            <p className="text-[11px] text-emerald-300/90 font-mono truncate" dir="ltr" title={status.dbPath}>
              المسار الحالي: {status.dbPath}
            </p>
          )}
          <p className="text-slate-400">
            اختر ملف <code dir="ltr" className="text-emerald-300">hadith.db</code> (أو الأرشيف المضغوط{' '}
            <code dir="ltr" className="text-sky-300">hadith.db.zst</code> ليتم فك ضغطه تلقائياً لمرة واحدة)، أو الصق مسار المجلد الذي يحويه.
          </p>
          {status?.defaultSuggestedPath && !isRelinking && (
            <p className="text-[11px] text-slate-500 font-mono truncate" dir="ltr">
              المسار الافتراضي: {status.defaultSuggestedPath}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleBrowse()}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-extrabold transition cursor-pointer"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderOpen className="w-4 h-4" />}
            <span>اختيار ملف hadith.db أو hadith.db.zst...</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-2.5">
          <label htmlFor={inputId} className="block text-xs font-semibold text-slate-300">
            أو أدخل المسار يدوياً:
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id={inputId}
              dir="ltr"
              type="text"
              value={manualPath}
              onChange={(e) => setManualPath(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="C:\Users\...\hadith.db"
              className="flex-1 px-3 py-2 rounded-xl bg-[#0d1117] border border-slate-700 focus:border-amber-500 outline-none text-xs font-mono text-slate-100"
            />
            <button
              type="submit"
              disabled={busy || !manualPath.trim()}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              <span>ربط وتشغيل</span>
            </button>
          </div>
        </form>

        {errorMsg && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs"
          >
            {errorMsg}
          </div>
        )}
      </div>
    </div>
  );
};
