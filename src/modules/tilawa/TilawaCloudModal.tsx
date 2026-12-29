import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  CloudUpload,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Search,
  Server,
  Smartphone,
  Square,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { hubApi } from '../../services/hubApi';
import { QuranDataset } from '../../utils/quranHelpers';
import {
  DEFAULT_TILAWA_TRACKS,
  evaluateClipCloudSyncStatus,
  normalizeRecitationStyle,
  TILAWA_RECITATION_STYLE_META,
  TilawaClip,
  TilawaCloudSyncLedgerEntry,
  TilawaTrackDef,
} from '../../utils/tilawaHelpers';

export interface TilawaCloudItemSummary {
  id: string;
  kind: 'clip' | 'merged_chain';
  surahNumber: number;
  surahName: string;
  ayahStart: number;
  ayahEnd: number;
  isFullSurah?: boolean;
  reciter: string;
  title?: string;
  note?: string;
  trackIndex?: number;
  trackLabel?: string;
  trackPurpose?: string;
  trackColor?: string;
  hifzStatus?: string;
  recitationStyle?: string;
  durationSec?: number | null;
  sizeBytes: number;
  bitrateKbps?: number;
  extension: string;
  fileName: string;
  sha256: string;
  uploadedAt: string;
}

interface TilawaCloudModalProps {
  isOpen: boolean;
  surahNumber: number;
  surahName: string;
  surahClips: TilawaClip[];
  allClips: TilawaClip[];
  tracks?: TilawaTrackDef[];
  dataset: QuranDataset | null;
  onClose: () => void;
  onSyncStateUpdated: (configured: boolean, syncedIds: Set<string>) => void;
  onShowToast: (text: string, kind?: 'ok' | 'err') => void;
}

type ModalTab = 'upload' | 'server';
type UploadScope = 'surah' | 'all';
type ServerFilterKind = 'all' | 'clip' | 'merged_chain';

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const TilawaCloudModal: React.FC<TilawaCloudModalProps> = ({
  isOpen,
  surahNumber,
  surahName,
  surahClips,
  allClips,
  tracks = DEFAULT_TILAWA_TRACKS as unknown as TilawaTrackDef[],
  dataset,
  onClose,
  onSyncStateUpdated,
  onShowToast,
}) => {
  const [serverUrl, setServerUrl] = useState('https://raven.yabalashoffers.com/QAudio/api.php');
  const [apiToken, setApiToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [loadingItems, setLoadingItems] = useState(false);
  const [bulkUploading, setBulkUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [singleUploadingId, setSingleUploadingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [items, setItems] = useState<TilawaCloudItemSummary[]>([]);
  const [syncLedger, setSyncLedger] = useState<Record<string, TilawaCloudSyncLedgerEntry>>({});
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [activeTab, setActiveTab] = useState<ModalTab>('upload');
  const [uploadScope, setUploadScope] = useState<UploadScope>('surah');
  const [uploadQuery, setUploadQuery] = useState('');
  const [selectedUploadIds, setSelectedUploadIds] = useState<Set<string>>(new Set());

  const [serverKindFilter, setServerKindFilter] = useState<ServerFilterKind>('all');
  const [serverQuery, setServerQuery] = useState('');
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<Set<string>>(new Set());

  const surahNameLookup = useMemo(() => {
    const map = new Map<number, string>();
    if (dataset?.surahs) {
      for (const s of dataset.surahs) {
        map.set(s.number, s.name);
      }
    }
    if (surahName) map.set(surahNumber, surahName);
    return map;
  }, [dataset, surahNumber, surahName]);

  const surahAyahLookup = useMemo(() => {
    const map = new Map<number, number>();
    if (dataset?.surahs) {
      for (const s of dataset.surahs) {
        map.set(s.number, s.ayahCount);
      }
    }
    return map;
  }, [dataset]);

  const onSyncStateUpdatedRef = useRef(onSyncStateUpdated);
  onSyncStateUpdatedRef.current = onSyncStateUpdated;

  const refreshServerItems = useCallback(
    async (override?: { serverUrl?: string; apiToken?: string }) => {
      setLoadingItems(true);
      try {
        const res = await hubApi.listTilawaCloudItems(override);
        const list = res.items || [];
        setItems(list);
        const ids = new Set<string>(list.map((x) => x.id));
        onSyncStateUpdatedRef.current(true, ids);
        setSelectedDeleteIds((prev) => {
          const next = new Set<string>();
          for (const id of prev) {
            if (ids.has(id)) next.add(id);
          }
          return next;
        });
        return list;
      } catch (err: any) {
        setStatusMsg({ kind: 'err', text: err?.message || 'تعذر جلب القائمة من السيرفر' });
        return null;
      } finally {
        setLoadingItems(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!isOpen) return;
    setStatusMsg(null);
    setConfirmDeleteId(null);
    setConfirmBulkDelete(false);
    setSelectedUploadIds(new Set());
    setSelectedDeleteIds(new Set());
    let cancelled = false;
    hubApi
      .getTilawaCloudConfig()
      .then((cfg) => {
        if (cancelled) return;
        if (cfg.serverUrl) setServerUrl(cfg.serverUrl);
        if (cfg.apiToken) setApiToken(cfg.apiToken);
        setSyncLedger(cfg.ledger && typeof cfg.ledger === 'object' ? cfg.ledger : {});
        if (cfg.configured) {
          void refreshServerItems();
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isOpen, refreshServerItems]);

  const syncedIdSet = useMemo(() => new Set(items.map((x) => x.id)), [items]);
  const serverItemMap = useMemo(() => {
    const map = new Map<string, TilawaCloudItemSummary>();
    for (const it of items) {
      map.set(it.id, it);
    }
    return map;
  }, [items]);

  const visibleLocalClips = useMemo(() => {
    const base = uploadScope === 'surah' ? surahClips : allClips;
    const q = uploadQuery.trim().toLowerCase();
    const sorted = [...base].sort((a, b) => {
      if (a.surahNumber !== b.surahNumber) return a.surahNumber - b.surahNumber;
      return a.ayahStart - b.ayahStart;
    });
    if (!q) return sorted;
    return sorted.filter((c) => {
      const sName = surahNameLookup.get(c.surahNumber) || `سورة ${c.surahNumber}`;
      return (
        c.reciter.toLowerCase().includes(q) ||
        (c.title || '').toLowerCase().includes(q) ||
        sName.toLowerCase().includes(q) ||
        `${c.ayahStart}-${c.ayahEnd}`.includes(q)
      );
    });
  }, [uploadScope, surahClips, allClips, uploadQuery, surahNameLookup]);

  const visibleServerItems = useMemo(() => {
    const q = serverQuery.trim().toLowerCase();
    return items.filter((it) => {
      if (serverKindFilter !== 'all' && it.kind !== serverKindFilter) return false;
      if (!q) return true;
      return (
        it.reciter.toLowerCase().includes(q) ||
        (it.surahName || '').toLowerCase().includes(q) ||
        (it.title || '').toLowerCase().includes(q) ||
        `${it.ayahStart}-${it.ayahEnd}`.includes(q)
      );
    });
  }, [items, serverKindFilter, serverQuery]);

  const totalServerBytes = useMemo(
    () => items.reduce((sum, it) => sum + (it.sizeBytes || 0), 0),
    [items]
  );

  if (!isOpen) return null;

  const isBusy = bulkUploading || bulkDeleting || Boolean(singleUploadingId) || Boolean(deletingId);
  const canConnect = Boolean(apiToken.trim()) && Boolean(serverUrl.trim());

  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingConfig) return;
    setSavingConfig(true);
    setStatusMsg(null);
    try {
      const saved = await hubApi.saveTilawaCloudConfig({ serverUrl, apiToken });
      setServerUrl(saved.serverUrl);
      if (!saved.configured) {
        onSyncStateUpdatedRef.current(false, new Set());
        setStatusMsg({ kind: 'err', text: 'تم حفظ المسار — يرجى إدخال رمز API لتفعيل الاتصال.' });
        return;
      }
      const ping = await hubApi.testTilawaCloudConnection({
        serverUrl: saved.serverUrl,
        apiToken,
      });
      setStatusMsg({
        kind: 'ok',
        text: `تم الاتصال بنجاح ✓ (${ping.count} تلاوة على السيرفر)`,
      });
      await refreshServerItems({ serverUrl: saved.serverUrl, apiToken });
    } catch (err: any) {
      setStatusMsg({ kind: 'err', text: err?.message || 'فشل اختبار الاتصال بالسيرفر' });
    } finally {
      setSavingConfig(false);
    }
  };

  const uploadSingleClip = async (c: TilawaClip) => {
    const sName = surahNameLookup.get(c.surahNumber) || '';
    const ayahTotal = surahAyahLookup.get(c.surahNumber);
    const isFull = Boolean(ayahTotal && c.ayahStart <= 1 && c.ayahEnd >= ayahTotal);
    const trDef = tracks.find((t) => t.index === c.trackIndex);
    const res = await hubApi.uploadTilawaClipToCloud({
      id: c.id,
      surahNumber: c.surahNumber,
      surahName: sName,
      ayahStart: c.ayahStart,
      ayahEnd: c.ayahEnd,
      reciter: c.reciter,
      title: c.title,
      note: c.note,
      trackIndex: c.trackIndex,
      trackLabel: trDef?.label || '',
      trackPurpose: trDef?.purpose || 'standard',
      trackColor: trDef?.color || 'default',
      hifzStatus: c.hifzStatus,
      recitationStyle: normalizeRecitationStyle(c.recitationStyle),
      color: c.color,
      filePath: c.filePath,
      trimStartSec: c.trimStartSec ?? null,
      trimEndSec: c.trimEndSec ?? null,
      bitrateKbps: 24,
      ...(isFull ? { isFullSurah: true } : {}),
    } as any);
    if ((res as any)?.ledgerEntry) {
      setSyncLedger((prev) => ({
        ...prev,
        [c.id]: (res as any).ledgerEntry as TilawaCloudSyncLedgerEntry,
      }));
    }
    return res;
  };

  const handleUploadOneClip = async (c: TilawaClip) => {
    if (isBusy) return;
    setSingleUploadingId(c.id);
    setStatusMsg(null);
    try {
      await uploadSingleClip(c);
      await refreshServerItems();
      setSelectedUploadIds((prev) => {
        const next = new Set(prev);
        next.delete(c.id);
        return next;
      });
      onShowToast(`تم رفع "${c.reciter}" إلى السيرفر`, 'ok');
      setStatusMsg({ kind: 'ok', text: `تم رفع "${c.reciter}" (${c.ayahStart}–${c.ayahEnd}) بنجاح.` });
    } catch (err: any) {
      setStatusMsg({ kind: 'err', text: err?.message || 'تعذر رفع المقطع' });
    } finally {
      setSingleUploadingId(null);
    }
  };

  const handleUploadSelected = async () => {
    const chosen = allClips.filter((c) => selectedUploadIds.has(c.id));
    if (isBusy || chosen.length === 0) return;
    setBulkUploading(true);
    setStatusMsg(null);
    setUploadProgress({ done: 0, total: chosen.length });
    let okCount = 0;
    try {
      for (const c of chosen) {
        await uploadSingleClip(c);
        okCount++;
        setUploadProgress({ done: okCount, total: chosen.length });
      }
      await refreshServerItems();
      setSelectedUploadIds(new Set());
      setStatusMsg({
        kind: 'ok',
        text: `تم رفع ${okCount} مقطعاً مختاراً بنجاح إلى السيرفر.`,
      });
      onShowToast(`تم رفع ${okCount} مقطعاً مختاراً للهاتف`, 'ok');
    } catch (err: any) {
      await refreshServerItems();
      setStatusMsg({
        kind: 'err',
        text:
          okCount > 0
            ? `تم رفع ${okCount} من ${chosen.length} ثم توقف: ${err?.message || 'خطأ'}`
            : err?.message || 'تعذر رفع المقاطع المختارة',
      });
    } finally {
      setBulkUploading(false);
      setUploadProgress(null);
    }
  };

  const handleUpdateAllOutdated = async () => {
    const targetIds = new Set(visibleNeedsUpdateIds);
    const clipsToUpdate = visibleLocalClips.filter((c) => targetIds.has(c.id));
    if (isBusy || clipsToUpdate.length === 0) return;
    setBulkUploading(true);
    setStatusMsg(null);
    setUploadProgress({ done: 0, total: clipsToUpdate.length });
    let okCount = 0;
    try {
      for (const c of clipsToUpdate) {
        await uploadSingleClip(c);
        okCount++;
        setUploadProgress({ done: okCount, total: clipsToUpdate.length });
      }
      await refreshServerItems();
      setStatusMsg({
        kind: 'ok',
        text: `تم تحديث ${okCount} مقطعاً بنجاح — أصبحت الآن مطابقة 100% للسيرفر ✓`,
      });
      onShowToast(`تم تحديث ${okCount} مقطعاً على السيرفر بنجاح ✓`, 'ok');
    } catch (err: any) {
      await refreshServerItems();
      setStatusMsg({
        kind: 'err',
        text:
          okCount > 0
            ? `تم تحديث ${okCount} من ${clipsToUpdate.length} ثم توقف: ${err?.message || 'خطأ'}`
            : err?.message || 'تعذر تحديث المقاطع',
      });
    } finally {
      setBulkUploading(false);
      setUploadProgress(null);
    }
  };

  const handleDeleteCloudItem = async (id: string) => {
    if (isBusy) return;
    setConfirmDeleteId(null);
    setDeletingId(id);
    setStatusMsg(null);
    try {
      await hubApi.deleteTilawaCloudItem(id);
      const nextItems = items.filter((x) => x.id !== id);
      setItems(nextItems);
      setSelectedDeleteIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      onSyncStateUpdatedRef.current(true, new Set(nextItems.map((x) => x.id)));
      onShowToast('تم حذف المقطع من السيرفر', 'ok');
    } catch (err: any) {
      setStatusMsg({ kind: 'err', text: err?.message || 'تعذر الحذف من السيرفر' });
    } finally {
      setDeletingId(null);
    }
  };

  const handleBulkDeleteSelected = async () => {
    const targetIds = Array.from(selectedDeleteIds);
    if (isBusy || targetIds.length === 0) return;
    setBulkDeleting(true);
    setConfirmBulkDelete(false);
    setStatusMsg(null);
    let deletedCount = 0;
    try {
      for (const id of targetIds) {
        await hubApi.deleteTilawaCloudItem(id);
        deletedCount++;
      }
      await refreshServerItems();
      setSelectedDeleteIds(new Set());
      setStatusMsg({ kind: 'ok', text: `تم حذف ${deletedCount} عنصراً من السيرفر.` });
      onShowToast(`تم حذف ${deletedCount} عنصراً من السيرفر`, 'ok');
    } catch (err: any) {
      await refreshServerItems();
      setStatusMsg({
        kind: 'err',
        text:
          deletedCount > 0
            ? `تم حذف ${deletedCount} ثم توقف: ${err?.message || 'خطأ'}`
            : err?.message || 'تعذر الحذف من السيرفر',
      });
    } finally {
      setBulkDeleting(false);
    }
  };

  const toggleUploadSelect = (id: string) => {
    setSelectedUploadIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleDeleteSelect = (id: string) => {
    setConfirmBulkDelete(false);
    setSelectedDeleteIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleClipEvaluations = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluateClipCloudSyncStatus>>();
    for (const c of visibleLocalClips) {
      map.set(
        c.id,
        evaluateClipCloudSyncStatus(
          c,
          serverItemMap.get(c.id),
          syncLedger[c.id],
          surahAyahLookup.get(c.surahNumber)
        )
      );
    }
    return map;
  }, [visibleLocalClips, serverItemMap, syncLedger, surahAyahLookup]);

  const visiblePendingIds = visibleLocalClips
    .filter((c) => visibleClipEvaluations.get(c.id)?.status === 'new')
    .map((c) => c.id);
  const visibleNeedsUpdateIds = visibleLocalClips
    .filter((c) => visibleClipEvaluations.get(c.id)?.status === 'needs_update')
    .map((c) => c.id);
  const visibleUpToDateIds = visibleLocalClips
    .filter((c) => visibleClipEvaluations.get(c.id)?.status === 'up_to_date')
    .map((c) => c.id);
  const visibleSyncedIds = visibleLocalClips
    .filter((c) => syncedIdSet.has(c.id))
    .map((c) => c.id);

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl bg-[#FAF8F4] border border-[#D8CFC0] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#F2ECE1] border-b border-[#DDD3C3] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-sky-700" />
            <h2 className="text-sm font-bold text-stone-900">مزامنة تلاوة مع الهاتف (سيرفر QAudio)</h2>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-stone-500 hover:text-stone-900 hover:bg-stone-200/70 transition cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {statusMsg && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold ${
                statusMsg.kind === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          {/* Server Connection & Secret Token Form */}
          <form
            onSubmit={handleSaveAndTest}
            className="p-3.5 rounded-xl bg-[#F3EFE6] border border-[#DFD7C8] space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-stone-900 flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-sky-700" />
                إعدادات الربط (تُحفظ محلياً في aljami.db فقط)
              </span>
              <span className="text-[10.5px] text-stone-500">
                {items.length} تلاوة على السيرفر ({formatSize(totalServerBytes)})
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-stone-700 mb-1">
                  رابط السيرفر (QAudio api.php)
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://raven.yabalashoffers.com/QAudio/api.php"
                  className="w-full h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-mono text-stone-900"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-stone-700 mb-1">
                  رمز الحماية السري (API Token)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type={showToken ? 'text' : 'password'}
                    dir="ltr"
                    value={apiToken}
                    onChange={(e) => setApiToken(e.target.value)}
                    placeholder="أدخل التوكن السري هنا..."
                    className="flex-1 h-8 px-2.5 rounded-lg bg-white border border-stone-300 text-xs font-mono text-stone-900"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    title={showToken ? 'إخفاء' : 'إظهار'}
                    className="h-8 w-8 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-stone-600 inline-flex items-center justify-center cursor-pointer"
                  >
                    {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="submit"
                disabled={savingConfig || isBusy}
                className="h-8 px-3.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {savingConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wifi className="w-3.5 h-3.5" />}
                <span>حفظ واختبار الاتصال</span>
              </button>

              <button
                type="button"
                disabled={loadingItems || !canConnect}
                onClick={() => void refreshServerItems()}
                className="h-8 px-3 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-xs font-semibold text-stone-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingItems ? 'animate-spin' : ''}`} />
                <span>تحديث حالة السيرفر</span>
              </button>
            </div>
          </form>

          {/* Clean Mode Tabs: Selective Upload vs Server Manage/Delete */}
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#EAE2D3] border border-[#D8CFC0]">
            <button
              type="button"
              onClick={() => setActiveTab('upload')}
              className={`h-9 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                activeTab === 'upload'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <CloudUpload className="w-3.5 h-3.5 text-sky-700" />
              <span>اختيار المقاطع للرفع ({allClips.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('server')}
              className={`h-9 rounded-lg text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                activeTab === 'server'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-700" />
              <span>إدارة السيرفر والحذف ({items.length})</span>
            </button>
          </div>

          {/* TAB 1: SELECTIVE UPLOAD */}
          {activeTab === 'upload' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setUploadScope('surah')}
                    className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                      uploadScope === 'surah'
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-100'
                    }`}
                  >
                    {surahName ? `${surahName} (${surahClips.length})` : `السورة الحالية (${surahClips.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setUploadScope('all')}
                    className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                      uploadScope === 'all'
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-100'
                    }`}
                  >
                    كل السور ({allClips.length})
                  </button>
                </div>

                <div className="relative flex-1 min-w-[160px] max-w-[230px]">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={uploadQuery}
                    onChange={(e) => setUploadQuery(e.target.value)}
                    placeholder="بحث بالقارئ أو السورة..."
                    className="w-full h-7 pr-8 pl-2 rounded-lg bg-white border border-stone-300 text-[11px] text-stone-800"
                  />
                </div>
              </div>

              {/* Selection Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F3EFE6] border border-[#DFD7C8]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedUploadIds(new Set(visiblePendingIds))}
                    className="h-7 px-2 rounded-md bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-semibold text-stone-800 cursor-pointer"
                  >
                    تحديد الجديد فقط ({visiblePendingIds.length})
                  </button>
                  {visibleNeedsUpdateIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedUploadIds(new Set(visibleNeedsUpdateIds))}
                      className="h-7 px-2 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[11px] font-bold text-amber-900 cursor-pointer"
                    >
                      تحديد المحتاج تحديث ({visibleNeedsUpdateIds.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedUploadIds(new Set(visibleSyncedIds))}
                    className="h-7 px-2 rounded-md bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-semibold text-stone-800 cursor-pointer"
                  >
                    تحديد المرفوع ({visibleSyncedIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedUploadIds(new Set(visibleLocalClips.map((c) => c.id)))}
                    className="h-7 px-2 rounded-md bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-semibold text-stone-800 cursor-pointer"
                  >
                    تحديد الكل
                  </button>
                  {selectedUploadIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedUploadIds(new Set())}
                      className="h-7 px-2 rounded-md bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-semibold text-stone-600 cursor-pointer"
                    >
                      إلغاء التحديد
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {visibleNeedsUpdateIds.length > 0 ? (
                    <button
                      type="button"
                      disabled={!canConnect || isBusy}
                      onClick={() => void handleUpdateAllOutdated()}
                      title="تحديث المقاطع التي تغيّرت بياناتها أو ملفاتها على السيرفر"
                      className="h-7 px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {bulkUploading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {uploadProgress
                          ? `جاري التحديث ${uploadProgress.done}/${uploadProgress.total}...`
                          : `تحديث الكل (${visibleNeedsUpdateIds.length})`}
                      </span>
                    </button>
                  ) : (
                    visibleUpToDateIds.length > 0 && (
                      <span className="h-7 px-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>كل المرفوع محدَّث ({visibleUpToDateIds.length})</span>
                      </span>
                    )
                  )}

                  <button
                    type="button"
                    disabled={!canConnect || selectedUploadIds.size === 0 || isBusy}
                    onClick={() => void handleUploadSelected()}
                    className="h-7 px-3 rounded-lg bg-sky-700 hover:bg-sky-800 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {bulkUploading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CloudUpload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {uploadProgress
                        ? `جاري الرفع ${uploadProgress.done}/${uploadProgress.total}...`
                        : `رفع المحدد فقط (${selectedUploadIds.size})`}
                    </span>
                  </button>
                </div>
              </div>

              {visibleLocalClips.length === 0 ? (
                <div className="p-6 rounded-xl border border-dashed border-stone-300 bg-white/60 text-center text-xs text-stone-500">
                  لا توجد مقاطع محلية مطابقة لهذا العرض.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-64 overflow-y-auto pl-1">
                  {visibleLocalClips.map((clip) => {
                    const checked = selectedUploadIds.has(clip.id);
                    const evalRes = visibleClipEvaluations.get(clip.id) || {
                      status: 'new' as const,
                      reasons: [],
                    };
                    const syncStatus = evalRes.status;
                    const sLabel = surahNameLookup.get(clip.surahNumber) || `سورة ${clip.surahNumber}`;
                    const uploadingThis = singleUploadingId === clip.id;
                    const cStyle = normalizeRecitationStyle(clip.recitationStyle);
                    const cStyleMeta = cStyle ? TILAWA_RECITATION_STYLE_META[cStyle] : null;

                    return (
                      <div
                        key={clip.id}
                        onClick={() => toggleUploadSelect(clip.id)}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs transition cursor-pointer ${
                          checked
                            ? 'bg-sky-50/70 border-sky-300'
                            : 'bg-white border-[#DFD7C8] hover:bg-stone-50'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-sky-700 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-stone-400 shrink-0" />
                          )}

                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-stone-900 truncate">{clip.reciter}</span>
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[10.5px] font-bold">
                                {sLabel} ({clip.ayahStart}–{clip.ayahEnd})
                              </span>
                              {cStyleMeta && (
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${cStyleMeta.badgeClass}`}
                                >
                                  {cStyleMeta.label}
                                </span>
                              )}
                              {syncStatus === 'up_to_date' ? (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                                  <CheckCircle2 className="w-3 h-3" />
                                  محدَّث على السيرفر
                                </span>
                              ) : syncStatus === 'needs_update' ? (
                                <span
                                  title={evalRes.reasons.join(' · ')}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-900 text-[10px] font-bold"
                                >
                                  <RefreshCw className="w-2.5 h-2.5" />
                                  {evalRes.reasons[0] || 'يحتاج تحديث'}
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-stone-100 border border-stone-200 text-stone-600 text-[10px] font-bold">
                                  جديد
                                </span>
                              )}
                            </div>
                            {(clip.title || clip.fileSize) && (
                              <div className="text-[10.5px] text-stone-500 flex items-center gap-2">
                                {clip.title && <span className="truncate">{clip.title}</span>}
                                {clip.fileSize ? <span dir="ltr">{formatSize(clip.fileSize)}</span> : null}
                              </div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={!canConnect || isBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleUploadOneClip(clip);
                          }}
                          title={
                            syncStatus === 'up_to_date'
                              ? 'مطابق لنسخة السيرفر حالياً (انقر لإعادة الرفع القسري فقط)'
                              : syncStatus === 'needs_update'
                                ? `رفع التحديث للسيرفر (${evalRes.reasons.join(' · ')})`
                                : 'رفع هذا المقطع الآن'
                          }
                          className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50 ${
                            syncStatus === 'up_to_date'
                              ? 'bg-emerald-50/70 hover:bg-emerald-100 border-emerald-200 text-emerald-800'
                              : syncStatus === 'needs_update'
                                ? 'bg-amber-600 hover:bg-amber-700 border-amber-600 text-white'
                                : 'bg-sky-700 hover:bg-sky-800 border-sky-700 text-white'
                          }`}
                        >
                          {uploadingThis ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : syncStatus === 'up_to_date' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : syncStatus === 'needs_update' ? (
                            <RefreshCw className="w-3 h-3" />
                          ) : (
                            <CloudUpload className="w-3 h-3" />
                          )}
                          <span>
                            {syncStatus === 'up_to_date'
                              ? 'محدَّث ✓'
                              : syncStatus === 'needs_update'
                                ? 'تحديث'
                                : 'رفع'}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[11px] text-stone-500">
                ملاحظة: لرفع <b>سلسلة مدمجة</b> من عدة قراء، أضف المقاطع في الشريط المتصل داخل السورة واضغط <b>«رفع مدمجة»</b>.
              </p>
            </div>
          )}

          {/* TAB 2: SERVER LIST & SELECTIVE DELETE */}
          {activeTab === 'server' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ['all', `الكل (${items.length})`],
                      ['clip', 'مقاطع مفردة'],
                      ['merged_chain', 'سلاسل مدمجة'],
                    ] as Array<[ServerFilterKind, string]>
                  ).map(([kind, label]) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => setServerKindFilter(kind)}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                        serverKindFilter === kind
                          ? 'bg-stone-900 text-white border-stone-900'
                          : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="relative flex-1 min-w-[160px] max-w-[230px]">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={serverQuery}
                    onChange={(e) => setServerQuery(e.target.value)}
                    placeholder="بحث في ملفات السيرفر..."
                    className="w-full h-7 pr-8 pl-2 rounded-lg bg-white border border-stone-300 text-[11px] text-stone-800"
                  />
                </div>
              </div>

              {/* Bulk Delete Toolbar */}
              {items.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[#F3EFE6] border border-[#DFD7C8]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmBulkDelete(false);
                        setSelectedDeleteIds(new Set(visibleServerItems.map((x) => x.id)));
                      }}
                      className="h-7 px-2 rounded-md bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-semibold text-stone-800 cursor-pointer"
                    >
                      تحديد الظاهر ({visibleServerItems.length})
                    </button>
                    {selectedDeleteIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmBulkDelete(false);
                          setSelectedDeleteIds(new Set());
                        }}
                        className="h-7 px-2 rounded-md bg-white hover:bg-stone-100 border border-stone-300 text-[11px] font-semibold text-stone-600 cursor-pointer"
                      >
                        إلغاء التحديد
                      </button>
                    )}
                  </div>

                  {selectedDeleteIds.size > 0 && (
                    confirmBulkDelete ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleBulkDeleteSelected()}
                          className="h-7 px-3 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          {bulkDeleting ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Trash2 className="w-3 h-3" />
                          )}
                          <span>تأكيد حذف {selectedDeleteIds.size} من السيرفر</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmBulkDelete(false)}
                          className="h-7 px-2 rounded-md bg-white border border-stone-300 text-[11px] font-semibold text-stone-700 cursor-pointer"
                        >
                          تراجع
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmBulkDelete(true)}
                        className="h-7 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف المحدد من السيرفر ({selectedDeleteIds.size})</span>
                      </button>
                    )
                  )}
                </div>
              )}

              {visibleServerItems.length === 0 ? (
                <div className="p-6 rounded-xl border border-dashed border-stone-300 bg-white/60 text-center text-xs text-stone-500">
                  {items.length === 0
                    ? 'لا توجد تلاوات مرفوعة على السيرفر حالياً.'
                    : 'لا توجد عناصر مطابقة للبحث.'}
                </div>
              ) : (
                <div className="space-y-1.5 max-h-64 overflow-y-auto pl-1">
                  {visibleServerItems.map((item) => {
                    const checked = selectedDeleteIds.has(item.id);
                    const itemStyle = normalizeRecitationStyle(item.recitationStyle);
                    const itemStyleMeta = itemStyle ? TILAWA_RECITATION_STYLE_META[itemStyle] : null;
                    return (
                      <div
                        key={item.id}
                        onClick={() => toggleDeleteSelect(item.id)}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs transition cursor-pointer ${
                          checked
                            ? 'bg-rose-50/70 border-rose-300'
                            : 'bg-white border-[#DFD7C8] hover:bg-stone-50'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-rose-700 shrink-0" />
                          ) : (
                            <Square className="w-4 h-4 text-stone-400 shrink-0" />
                          )}
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-stone-900 truncate">{item.reciter}</span>
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 text-[10.5px] font-bold">
                                {item.surahName || `سورة ${item.surahNumber}`} ({item.ayahStart}–{item.ayahEnd})
                              </span>
                              {itemStyleMeta && (
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${itemStyleMeta.badgeClass}`}
                                >
                                  {itemStyleMeta.label}
                                </span>
                              )}
                              {item.kind === 'merged_chain' && (
                                <span className="px-1.5 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-bold">
                                  سلسلة مدمجة
                                </span>
                              )}
                            </div>
                            <div className="text-[10.5px] text-stone-500 flex items-center gap-2">
                              {item.title && <span className="truncate">{item.title}</span>}
                              <span dir="ltr">{formatSize(item.sizeBytes)}</span>
                            </div>
                          </div>
                        </div>

                        {confirmDeleteId === item.id ? (
                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteCloudItem(item.id)}
                              className="h-7 px-2.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              {deletingId === item.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Trash2 className="w-3 h-3" />
                              )}
                              <span>تأكيد</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                              className="h-7 px-2 rounded-lg bg-white hover:bg-stone-100 border border-stone-300 text-stone-700 text-[11px] font-semibold cursor-pointer"
                            >
                              تراجع
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(item.id);
                            }}
                            title="حذف هذا الملف من السيرفر"
                            className="h-7 px-2.5 rounded-lg bg-white hover:bg-rose-50 border border-stone-300 text-rose-700 text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {deletingId === item.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                            <span>حذف</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
