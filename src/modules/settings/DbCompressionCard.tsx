import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Minimize2, RefreshCw, Check, AlertTriangle, Loader2, Sparkles, FileCode2 } from 'lucide-react';
import { DbCompressionStatsResponse } from '../../shared/apiContract';
import { vaultService } from '../../services/vaultService';

const CompressionBlueprintModal = lazy(() =>
  import('./CompressionBlueprintModal').then((m) => ({ default: m.CompressionBlueprintModal }))
);

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const DbCompressionCard: React.FC = () => {
  const [stats, setStats] = useState<DbCompressionStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [optimizing, setOptimizing] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [blueprintOpen, setBlueprintOpen] = useState(false);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const res = await vaultService.getDbStats();
      if (res?.success) {
        setStats(res);
      }
    } catch {
      // ignore initial error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleOptimizeNow = async () => {
    if (optimizing) return;
    setOptimizing(true);
    setNotice(null);
    try {
      const res = await vaultService.optimizeDb();
      if (res?.success) {
        if (res.stats) setStats(res.stats);
        const reclaimed = Math.max(0, (res.dbSizeBefore ?? 0) - (res.dbSizeAfter ?? 0));
        setNotice({
          kind: 'success',
          text:
            res.rowsCompressed > 0 || reclaimed > 0
              ? `تم ضغط ${res.rowsCompressed} سجلات بـ Zstd وتنظيف القاعدة (حجم القاعدة الآن: ${formatBytes(res.dbSizeAfter)}).`
              : `قاعدة البيانات مضغوطة ومُحسَّنة بالكامل بالفعل (${formatBytes(res.dbSizeAfter)}).`,
        });
      } else {
        setNotice({ kind: 'error', text: res?.error || 'تعذر تحسين قاعدة البيانات.' });
      }
    } catch {
      setNotice({ kind: 'error', text: 'حدث خطأ أثناء ضغط وتحسين قاعدة البيانات.' });
    } finally {
      setOptimizing(false);
    }
  };

  return (
    <div
      data-testid="db-compression-card"
      className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Minimize2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>ضغط النصوص التلقائي وتحسين قاعدة البيانات (Zstd + VACUUM)</span>
          </h3>
          <p className="text-xs text-slate-400 leading-relaxed max-w-2xl">
            يُضغط محتوى المسائل واللقطات تلقائياً في{' '}
            <code dir="ltr" className="text-emerald-300 font-mono">
              aljami.db
            </code>{' '}
            بخوارزمية <strong className="text-slate-200">Zstd</strong> السريعة لتوفير ~70–80% من مساحة النصوص الطويلة دون أي تأثير على سرعة البحث أو الكتابة.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadStats()}
            disabled={loading}
            title="تحديث الإحصائيات"
            className="p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            data-testid="open-compression-blueprint-btn"
            onClick={() => setBlueprintOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold transition cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5 text-cyan-400" />
            <span>دليل الضغط للذكاء الاصطناعي</span>
          </button>
          <button
            type="button"
            data-testid="optimize-db-now-btn"
            onClick={() => void handleOptimizeNow()}
            disabled={optimizing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold transition cursor-pointer disabled:opacity-60"
          >
            {optimizing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{optimizing ? 'جارٍ الضغط والتنظيف...' : 'ضغط وتنظيف القاعدة'}</span>
          </button>
        </div>
      </div>

      {stats && (
        <div
          data-testid="db-compression-stats"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs"
        >
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-slate-400 text-[11px]">حجم القاعدة على القرص</div>
            <div dir="ltr" className="text-white font-bold font-mono mt-0.5 text-right">
              {formatBytes(stats.dbSizeBytes)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-slate-400 text-[11px]">السجلات المضغوطة</div>
            <div className="text-emerald-400 font-bold font-mono mt-0.5">
              {stats.compressedBlobs} / {stats.totalBlobs}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-slate-400 text-[11px]">مساحة النصوص الموفرة</div>
            <div dir="ltr" className="text-emerald-300 font-bold font-mono mt-0.5 text-right">
              {formatBytes(stats.savedBytes)} ({stats.savedPercent}%)
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800">
            <div className="text-slate-400 text-[11px]">فراغات قابلة للاسترداد</div>
            <div dir="ltr" className="text-slate-300 font-bold font-mono mt-0.5 text-right">
              {formatBytes(stats.freelistBytes)}
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div
          data-testid="db-compression-notice"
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

      {blueprintOpen && (
        <Suspense fallback={null}>
          <CompressionBlueprintModal isOpen={blueprintOpen} onClose={() => setBlueprintOpen(false)} />
        </Suspense>
      )}
    </div>
  );
};
