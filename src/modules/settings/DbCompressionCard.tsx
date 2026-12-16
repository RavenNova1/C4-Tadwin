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
        else await loadStats();
        const before = res.dbSizeBefore ?? 0;
        const after = res.dbSizeAfter ?? res.stats?.dbSizeBytes ?? 0;
        const reclaimed = Math.max(0, before - after);
        setNotice({
          kind: 'success',
          text:
            reclaimed > 0
              ? `تمت إعادة الحساب وتنظيف القاعدة (VACUUM): من ${formatBytes(before)} إلى ${formatBytes(after)} — تم استرداد ${formatBytes(reclaimed)}.`
              : res.rowsCompressed > 0
                ? `تم ضغط ${res.rowsCompressed} سجل وإعادة فحص الحجم الفعلي (${formatBytes(after)}).`
                : `تمت إعادة فحص القاعدة بالكامل — الحجم الفعلي مضغوط ومُحسَّن (${formatBytes(after)}).`,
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
      className="p-5 rounded-2xl bg-[#E9E5DC] border border-[#D5CEC2] space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-stone-900 flex items-center gap-2">
            <Minimize2 className="w-4 h-4 text-stone-600 shrink-0" />
            <span>إعادة حساب الحجم وضغط القاعدة (Zstd + VACUUM)</span>
          </h3>
          <p className="text-[13px] text-stone-700 leading-relaxed max-w-2xl">
            يُضغط محتوى المسائل واللقطات واللوحات تلقائياً في{' '}
            <code dir="ltr" className="text-stone-800 font-mono bg-stone-200/60 px-1 py-0.5 rounded">
              aljami.db
            </code>{' '}
            بخوارزمية <strong className="text-stone-800">Zstd</strong>، كما يتيح لك زر إعادة الحساب تفريغ الصفحات الفارغة (VACUUM) ودمج سجل WAL لإظهار الحجم الفعلي الأصغر على القرص.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadStats()}
            disabled={loading}
            title="إعادة قياس الإحصائيات"
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-700 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث القياس</span>
          </button>
          <button
            type="button"
            data-testid="open-compression-blueprint-btn"
            onClick={() => setBlueprintOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#F5F2EB] hover:bg-[#E3DDD2] border border-[#CFC8BB] text-stone-700 text-xs font-semibold transition cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5 text-stone-600" />
            <span>دليل الضغط للذكاء الاصطناعي</span>
          </button>
          <button
            type="button"
            data-testid="optimize-db-now-btn"
            onClick={() => void handleOptimizeNow()}
            disabled={optimizing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-semibold transition cursor-pointer disabled:opacity-60"
          >
            {optimizing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{optimizing ? 'جارٍ إعادة الحساب والضغط...' : 'إعادة الحساب وتقليص الحجم'}</span>
          </button>
        </div>
      </div>

      {stats && (
        <div
          data-testid="db-compression-stats"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs"
        >
          <div className="p-2.5 rounded-xl bg-[#F5F2EB] border border-[#D5CEC2]">
            <div className="text-stone-600 text-xs">الحجم الفعلي على القرص</div>
            <div dir="ltr" className="text-stone-900 font-bold font-mono mt-0.5 text-right">
              {formatBytes(stats.dbSizeBytes)}
              {(stats.walSizeBytes ?? 0) > 0 && (
                <span className="text-[10.5px] font-normal text-amber-700 ml-1">
                  (+{formatBytes(stats.walSizeBytes ?? 0)} WAL)
                </span>
              )}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F5F2EB] border border-[#D5CEC2]">
            <div className="text-stone-600 text-xs">بيانات فعّالة / سجلات مضغوطة</div>
            <div className="text-emerald-700 font-bold font-mono mt-0.5">
              {stats.activeDataBytes ? `${formatBytes(stats.activeDataBytes)} • ` : ''}
              {stats.compressedBlobs}/{stats.totalBlobs}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F5F2EB] border border-[#D5CEC2]">
            <div className="text-stone-600 text-xs">مساحة النصوص الموفرة</div>
            <div dir="ltr" className="text-emerald-700 font-bold font-mono mt-0.5 text-right">
              {formatBytes(stats.savedBytes)} ({stats.savedPercent}%)
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#F5F2EB] border border-[#D5CEC2]">
            <div className="text-stone-600 text-xs">فراغات قابلة للاسترداد</div>
            <div
              dir="ltr"
              className={`font-bold font-mono mt-0.5 text-right ${
                stats.freelistBytes > 4096 ? 'text-amber-700' : 'text-stone-700'
              }`}
            >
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

      {blueprintOpen && (
        <Suspense fallback={null}>
          <CompressionBlueprintModal isOpen={blueprintOpen} onClose={() => setBlueprintOpen(false)} />
        </Suspense>
      )}
    </div>
  );
};
