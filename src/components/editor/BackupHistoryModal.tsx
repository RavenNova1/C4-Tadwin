import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookmarkCheck,
  Check,
  Copy,
  Database,
  Eye,
  FileText,
  GitCompare,
  History,
  Loader2,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Masala } from '../../types';
import { vaultService } from '../../services/vaultService';
import {
  MasalaBackupSummary,
  computeSnapshotLineDiff,
  extractSnapshotParagraphs,
  formatBackupSize,
  formatWordDeltaArabic,
  getBackupReasonLabel,
} from '../../utils/backupSnapshotHelpers';

interface BackupHistoryModalProps {
  isOpen: boolean;
  masalaId: string;
  masalaTitle: string;
  currentText?: string;
  currentWordCount?: number;
  onClose: () => void;
  onBeforeManualBackup?: () => Promise<void> | void;
  onRestoredFromDisk: (restored: Masala, backupFilename: string) => void;
  onBackupCreated?: (snapshot: { backupFilename: string; timestamp: string }) => void;
  onInsertFragment?: (textOrNode: { text: string; tipTapNode?: any }) => void;
  onJumpToMasala?: (masalaId: string) => void;
}

type VaultScope = 'current' | 'all';
type ReasonFilter = 'all' | 'manual' | 'auto_guard' | 'pinned';
type InspectorTab = 'preview' | 'diff';

const AR_DATETIME_FMT = new Intl.DateTimeFormat('ar-SA', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatRelativeArabic(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'الآن';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `منذ ${diffMin} د`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `منذ ${diffHours} س`;
  const diffDays = Math.round(diffHours / 24);
  if (diffDays < 30) return `منذ ${diffDays} ي`;
  return '';
}

export const BackupHistoryModal: React.FC<BackupHistoryModalProps> = ({
  isOpen,
  masalaId,
  masalaTitle,
  currentText = '',
  currentWordCount,
  onClose,
  onBeforeManualBackup,
  onRestoredFromDisk,
  onBackupCreated,
  onInsertFragment,
  onJumpToMasala,
}) => {
  const [scope, setScope] = useState<VaultScope>('current');
  const [reasonFilter, setReasonFilter] = useState<ReasonFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [backups, setBackups] = useState<MasalaBackupSummary[]>([]);
  const [allVaultSnapshots, setAllVaultSnapshots] = useState<MasalaBackupSummary[]>([]);
  const [loading, setLoading] = useState(false);

  // Create Snapshot Form
  const [newLabel, setNewLabel] = useState('');
  const [pinOnCreate, setPinOnCreate] = useState(false);
  const [creating, setCreating] = useState(false);

  // Selected Snapshot & Inspector Detail
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<Masala | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('preview');
  const [diffChangesOnly, setDiffChangesOnly] = useState(false);

  // Rename / Delete / Restore State
  const [renamingFilename, setRenamingFilename] = useState<string | null>(null);
  const [renamingValue, setRenamingValue] = useState('');
  const [restoringFilename, setRestoringFilename] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const showTempStatus = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const fetchBackups = useCallback(async () => {
    if (!masalaId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [localList, globalList] = await Promise.all([
        vaultService.listMasalaBackups(masalaId),
        scope === 'all' ? vaultService.listAllVaultSnapshots() : Promise.resolve([]),
      ]);
      setBackups(localList);
      if (scope === 'all') {
        setAllVaultSnapshots(globalList);
      }
      const activePool = scope === 'all' ? globalList : localList;
      if (activePool.length > 0) {
        setSelectedKey((prev) => {
          if (prev && activePool.some((b) => b.backupFilename === prev)) return prev;
          return activePool[0].backupFilename;
        });
      } else {
        setSelectedKey(null);
        setSelectedDetail(null);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذّر قراءة خزنة اللقطات.');
    } finally {
      setLoading(false);
    }
  }, [masalaId, scope]);

  useEffect(() => {
    if (isOpen) {
      setStatusNotice(null);
      setErrorMsg(null);
      setRenamingFilename(null);
      void fetchBackups();
    }
  }, [isOpen, fetchBackups]);

  const activeSourceList = scope === 'all' ? allVaultSnapshots : backups;

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeSourceList.filter((item) => {
      if (reasonFilter === 'manual' && item.reason !== 'manual') return false;
      if (reasonFilter === 'auto_guard' && item.reason !== 'auto_guard' && item.reason !== 'pre_restore') {
        return false;
      }
      if (reasonFilter === 'pinned' && !item.pinned) return false;
      if (q) {
        const hay = `${item.label || ''}\n${item.title || ''}\n${item.masalaTitle || ''}\n${item.backupFilename}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeSourceList, reasonFilter, searchQuery]);

  const selectedSummary = useMemo(
    () => activeSourceList.find((b) => b.backupFilename === selectedKey) || null,
    [activeSourceList, selectedKey]
  );

  // Fetch full snapshot payload whenever selected snapshot changes
  useEffect(() => {
    if (!isOpen || !selectedSummary) {
      setSelectedDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    vaultService
      .getMasalaBackupDetail(selectedSummary.masalaId, selectedSummary.backupFilename)
      .then((res) => {
        if (!cancelled) {
          setSelectedDetail(res.masala);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSelectedDetail(null);
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedSummary]);

  // Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (renamingFilename) {
          setRenamingFilename(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, renamingFilename, onClose]);

  const previewBlocks = useMemo(
    () =>
      selectedDetail
        ? extractSnapshotParagraphs({
            content: selectedDetail.content,
            plainText: selectedDetail.plainText,
            draftContent: selectedDetail.draftContent,
            draftPlainText: selectedDetail.draftPlainText,
          })
        : [],
    [selectedDetail]
  );

  const previewStats = useMemo(() => {
    let mediaCount = 0;
    let commentsCount = 0;
    let hasDraft = false;
    for (const b of previewBlocks) {
      if (b.kind === 'media') {
        mediaCount++;
        commentsCount += b.meta?.comments?.length || 0;
      } else if (b.kind === 'draft') {
        hasDraft = true;
      }
    }
    return { mediaCount, commentsCount, hasDraft };
  }, [previewBlocks]);

  const fullReadablePreviewText = useMemo(() => {
    if (previewBlocks.length === 0) return selectedDetail?.plainText || '';
    return previewBlocks
      .map((b) => {
        const parts: string[] = [];
        if (b.meta?.badge) parts.push(`[${b.meta.badge}]`);
        if (b.text) parts.push(b.text);
        if (b.meta?.url) parts.push(b.meta.url);
        if (b.meta?.comments?.length) {
          for (const c of b.meta.comments) {
            const head = [`[${c.timeLabel}]`, c.pinned ? '📌' : '', c.title || ''].filter(Boolean).join(' ');
            parts.push(`  • ${head}${c.body ? `\n    ${c.body}` : ''}`);
          }
        }
        return parts.join('\n');
      })
      .join('\n\n');
  }, [previewBlocks, selectedDetail]);

  const lineDiff = useMemo(() => {
    if (!selectedDetail) return null;
    return computeSnapshotLineDiff(selectedDetail.plainText || '', currentText || '');
  }, [selectedDetail, currentText]);

  const handleCreateManualBackup = async () => {
    if (!masalaId || creating) return;
    setCreating(true);
    setErrorMsg(null);
    try {
      await onBeforeManualBackup?.();
      const created = await vaultService.createMasalaBackup(
        masalaId,
        'manual',
        newLabel.trim() || undefined,
        pinOnCreate
      );
      setNewLabel('');
      setPinOnCreate(false);
      onBackupCreated?.({ backupFilename: created.backupFilename, timestamp: created.timestamp });
      setScope('current');
      await fetchBackups();
      setSelectedKey(created.backupFilename);
      showTempStatus('تم حفظ لقطة جديدة في خزنة المسائل بأمان.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذّر حفظ اللقطة.');
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async (target: MasalaBackupSummary) => {
    if (restoringFilename) return;
    setRestoringFilename(target.backupFilename);
    setErrorMsg(null);
    try {
      // Flush live edits cleanly first so automatic pre-restore safety snapshot captures latest text
      if (target.masalaId === masalaId) {
        await onBeforeManualBackup?.();
      }
      const restored = await vaultService.restoreMasalaBackup(target.masalaId, target.backupFilename);
      onRestoredFromDisk(restored, target.backupFilename);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذّرت استعادة اللقطة المحددة.');
    } finally {
      setRestoringFilename(null);
    }
  };

  const handleTogglePin = async (item: MasalaBackupSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const nextPinned = !item.pinned;
      await vaultService.updateMasalaBackupMeta(item.masalaId, item.backupFilename, {
        pinned: nextPinned,
      });
      await fetchBackups();
      showTempStatus(nextPinned ? 'تم تثبيت اللقطة لحمايتها من الحذف' : 'تم فك تثبيت اللقطة');
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذّر تحديث التثبيت');
    }
  };

  const handleCommitRename = async (item: MasalaBackupSummary) => {
    try {
      await vaultService.updateMasalaBackupMeta(item.masalaId, item.backupFilename, {
        label: renamingValue.trim() || null,
      });
      setRenamingFilename(null);
      await fetchBackups();
      showTempStatus('تم تحديث وصف اللقطة');
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذّر تعديل الاسم');
    }
  };

  const handleDeleteSnapshot = async (item: MasalaBackupSummary, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await vaultService.deleteMasalaBackup(item.masalaId, item.backupFilename);
      await fetchBackups();
      showTempStatus('تم حذف اللقطة من الخزنة');
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذّر حذف اللقطة');
    }
  };

  const handleCopyText = async (text: string, id: string) => {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1500);
    } catch {
      // ignore
    }
  };

  const handleInsertSelectedFromPreview = () => {
    if (!onInsertFragment) return;
    const sel = window.getSelection()?.toString()?.trim() || '';
    if (!sel) {
      showTempStatus('ظلّل أي جزء من النص داخل المعاينة أو المقارنة أولاً لإدراجه');
      return;
    }
    onInsertFragment({ text: sel });
    showTempStatus('تم إدراج النص المحدد داخل المسألة عند موضع المؤشر');
  };

  if (!isOpen) return null;

  const badgeStyleForReason = (reason: MasalaBackupSummary['reason']) => {
    switch (reason) {
      case 'manual':
        return 'bg-amber-50 text-amber-900 border-amber-200/80';
      case 'auto_guard':
        return 'bg-sky-50 text-sky-900 border-sky-200/80';
      case 'pre_restore':
        return 'bg-stone-100 text-stone-700 border-stone-200';
      case 'pre_ai_edit':
      default:
        return 'bg-emerald-50 text-emerald-900 border-emerald-200/80';
    }
  };

  return (
    <div
      id="backup-history-modal-backdrop"
      dir="rtl"
      className="fixed inset-0 z-50 bg-stone-950/50 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 backdrop-enter"
      onClick={onClose}
    >
      <div
        id="backup-history-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-history-title"
        className="w-full max-w-5xl bg-white border border-stone-200/90 rounded-2xl shadow-2xl overflow-hidden flex flex-col h-[86vh] modal-enter"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#FAF9F6] border-b border-stone-200/80 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200/90 text-emerald-700 flex items-center justify-center shrink-0">
              <ShieldCheck size={19} />
            </div>
            <div className="min-w-0">
              <h2
                id="backup-history-title"
                className="text-base font-bold text-stone-900 font-serif truncate flex items-center gap-2"
              >
                <span>خزنة اللقطات والنسخ التاريخية</span>
                <span className="text-[11px] font-sans font-semibold px-2 py-0.5 rounded-full bg-white border border-stone-200 text-stone-600">
                  ضغط الفروقات الذكي (Delta + Zstd)
                </span>
              </h2>
              <p className="text-xs text-stone-500 mt-0.5 truncate">
                المسألة الحالية:{' '}
                <span className="font-semibold text-stone-800">{masalaTitle || 'بدون عنوان'}</span>
                {typeof currentWordCount === 'number' && (
                  <span className="font-mono text-[11px] text-stone-400">
                    {' '}
                    · {currentWordCount} كلمة
                  </span>
                )}
                {activeSourceList.length > 0 && (() => {
                  let logicalTotal = 0;
                  let storedTotal = 0;
                  for (const b of activeSourceList) {
                    logicalTotal += b.size || 0;
                    storedTotal += typeof b.storedSize === 'number' && b.storedSize > 0 ? b.storedSize : b.size || 0;
                  }
                  const savedPct = logicalTotal > 0 ? Math.max(0, Math.round((1 - storedTotal / logicalTotal) * 100)) : 0;
                  return (
                    <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                      {' '}
                      · المحفوظ فعلياً: {formatBackupSize(storedTotal)}
                      {savedPct > 0 ? ` (توفير ${savedPct}%)` : ''}
                    </span>
                  );
                })()}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-stone-200/60 border border-stone-200/80">
              <button
                type="button"
                onClick={() => setScope('current')}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  scope === 'current'
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                <FileText size={12.5} className="text-emerald-700" />
                <span>لقطات هذه المسألة ({backups.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  scope === 'all'
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                <Database size={12.5} className="text-amber-700" />
                <span>خزنة كل المسائل</span>
              </button>
            </div>

            <button
              id="backup-history-close-btn"
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-1.5 text-stone-400 hover:text-stone-800 hover:bg-stone-200/60 rounded-lg transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Create Snapshot Strip */}
        <div className="px-5 py-2.5 bg-white border-b border-stone-200/75 flex items-center justify-between gap-2.5 flex-wrap shrink-0">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreateManualBackup();
            }}
            className="flex-1 flex items-center gap-2 min-w-[260px]"
          >
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="اكتب اسماً أو علامة للقطة (اختياري، مثلاً: قبل تعديل الخاتمة)..."
              className="flex-1 h-8 px-3 rounded-lg bg-[#FAF9F6] border border-stone-200/90 text-xs text-stone-800 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-emerald-500"
            />

            <button
              type="button"
              onClick={() => setPinOnCreate((v) => !v)}
              title="تثبيت هذه اللقطة لحمايتها دائماً"
              className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                pinOnCreate
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-stone-50 border-stone-200 text-stone-500 hover:text-stone-800'
              }`}
            >
              <Pin size={12.5} />
              <span>تثبيت</span>
            </button>

            <button
              id="backup-create-manual-btn"
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold transition-colors cursor-pointer shadow-2xs shrink-0"
            >
              {creating ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13.5} />}
              <span>حفظ لقطة في الخزنة</span>
            </button>
          </form>

          {(errorMsg || statusNotice) && (
            <div className="flex items-center gap-2">
              {errorMsg && (
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
                  <AlertCircle size={13} className="shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
              {statusNotice && (
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium">
                  <ShieldCheck size={13} className="shrink-0 text-emerald-700" />
                  <span>{statusNotice}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Main Split Body */}
        <div className="flex-1 flex overflow-hidden min-h-0">
          {/* Right Pane: Snapshot Timeline List */}
          <div className="w-80 md:w-[370px] border-l border-stone-200/80 bg-[#FAF9F6]/60 flex flex-col shrink-0">
            {/* Search & Filter */}
            <div className="p-2.5 border-b border-stone-200/70 bg-white space-y-2 shrink-0">
              <div className="relative">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    scope === 'all' ? 'بحث بعنوان المسألة أو اسم اللقطة...' : 'بحث في اللقطات...'
                  }
                  className="w-full h-7 bg-stone-50 border border-stone-200/85 rounded-lg pr-7 pl-6 text-xs text-stone-800 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-emerald-500"
                />
                <Search
                  size={12}
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 right-2 text-stone-400"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute top-1/2 -translate-y-1/2 left-1.5 text-stone-400 hover:text-stone-700 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 text-[11px] flex-wrap">
                {(
                  [
                    ['all', 'الكل'],
                    ['manual', 'يدوية'],
                    ['auto_guard', 'تلقائية'],
                    ['pinned', 'مثبتة'],
                  ] as Array<[ReasonFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setReasonFilter(key)}
                    className={`px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                      reasonFilter === key
                        ? 'bg-stone-900 text-white'
                        : 'text-stone-500 hover:text-stone-800 hover:bg-stone-100'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Cards */}
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2 custom-scrollbar">
              {loading ? (
                <div className="py-12 flex flex-col items-center justify-center text-stone-400 gap-2">
                  <Loader2 size={20} className="animate-spin text-emerald-700" />
                  <span className="text-xs font-medium">جاري فتح خزنة اللقطات...</span>
                </div>
              ) : filteredList.length === 0 ? (
                <div className="py-10 px-4 text-center border border-dashed border-stone-200 rounded-xl bg-white/70">
                  <History size={24} className="mx-auto text-stone-300 mb-2" />
                  <p className="text-xs font-bold text-stone-700">لا توجد لقطات مطابقة</p>
                  <p className="text-[11px] text-stone-400 mt-1 leading-relaxed">
                    يُنشئ التطبيق لقطة حماية تلقائياً عند الحذف أو التغييرات الكبيرة، ويمكنك حفظ لقطة يدوية في أي لحظة.
                  </p>
                </div>
              ) : (
                filteredList.map((item, idx) => {
                  const isSelected = selectedKey === item.backupFilename;
                  const delta =
                    scope === 'current'
                      ? formatWordDeltaArabic(item.wordCount, currentWordCount)
                      : null;
                  const rel = formatRelativeArabic(item.timestamp);
                  const d = new Date(item.timestamp);
                  const exactDate = Number.isNaN(d.getTime())
                    ? item.timestamp
                    : AR_DATETIME_FMT.format(d);

                  return (
                    <div
                      key={item.backupFilename}
                      data-backup-filename={item.backupFilename}
                      onClick={() => setSelectedKey(item.backupFilename)}
                      className={`group rounded-xl border p-2.5 transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-white border-emerald-500 ring-2 ring-emerald-500/15 shadow-xs'
                          : 'bg-white/85 border-stone-200/80 hover:border-stone-300 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10.5px] font-bold border ${badgeStyleForReason(
                              item.reason
                            )}`}
                          >
                            {item.reason === 'pre_ai_edit' ? (
                              <Sparkles size={10} />
                            ) : (
                              <BookmarkCheck size={10} />
                            )}
                            <span>{getBackupReasonLabel(item.reason)}</span>
                          </span>
                          {idx === 0 && !item.pinned && (
                            <span className="text-[10px] font-bold text-emerald-700">الأحدث</span>
                          )}
                          {rel && <span className="text-[10.5px] text-stone-400">{rel}</span>}
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => void handleTogglePin(item, e)}
                            title={item.pinned ? 'فك التثبيت' : 'تثبيت لحمايتها'}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              item.pinned
                                ? 'text-amber-700 bg-amber-50'
                                : 'text-stone-300 hover:text-stone-700 opacity-0 group-hover:opacity-100'
                            }`}
                          >
                            <Pin size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRenamingFilename(item.backupFilename);
                              setRenamingValue(item.label || '');
                            }}
                            title="تعديل الوصف"
                            className="p-1 text-stone-300 hover:text-stone-700 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                          >
                            <Pencil size={11.5} />
                          </button>
                          {!item.pinned && (
                            <button
                              type="button"
                              onClick={(e) => void handleDeleteSnapshot(item, e)}
                              title="حذف اللقطة"
                              className="p-1 text-stone-300 hover:text-rose-600 rounded opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                            >
                              <Trash2 size={11.5} />
                            </button>
                          )}
                        </div>
                      </div>

                      {renamingFilename === item.backupFilename ? (
                        <div
                          className="mt-1.5 flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            value={renamingValue}
                            onChange={(e) => setRenamingValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleCommitRename(item);
                              }
                            }}
                            autoFocus
                            placeholder="وصف اللقطة..."
                            className="flex-1 h-6.5 px-2 bg-stone-50 border border-emerald-400 rounded text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCommitRename(item)}
                            className="h-6.5 px-2 bg-emerald-700 text-white rounded text-[11px] font-semibold cursor-pointer"
                          >
                            حفظ
                          </button>
                        </div>
                      ) : (
                        <>
                          {item.label && (
                            <div className="mt-1 text-xs font-bold text-stone-900 leading-snug">
                              {item.label}
                            </div>
                          )}
                          {scope === 'all' && (item.masalaTitle || item.title) && (
                            <div className="mt-0.5 text-[11px] font-semibold text-emerald-800 truncate">
                              {item.masalaTitle || item.title}
                            </div>
                          )}
                        </>
                      )}

                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[10.5px] text-stone-500">
                        <span className="tabular-nums truncate">{exactDate}</span>
                        <div className="flex items-center gap-1.5 shrink-0 font-mono">
                          {typeof item.wordCount === 'number' && <span>{item.wordCount} كلمة</span>}
                          {typeof item.storedSize === 'number' && item.storedSize > 0 && item.storedSize < item.size ? (
                            <span
                              dir="ltr"
                              title={`الحجم الكامل ${formatBackupSize(item.size)} ← المحفوظ فعلياً ${formatBackupSize(item.storedSize)}`}
                              className="px-1 py-px rounded bg-emerald-50 text-emerald-800 border border-emerald-200/70 font-semibold"
                            >
                              {item.isDelta ? 'Δ ' : ''}
                              {formatBackupSize(item.storedSize)}
                            </span>
                          ) : (
                            <span dir="ltr" className="text-stone-400">
                              {formatBackupSize(item.size)}
                            </span>
                          )}
                        </div>
                      </div>

                      {delta && delta.tone !== 'neutral' && (
                        <div
                          className={`mt-1 text-[10.5px] font-medium ${
                            delta.tone === 'positive' ? 'text-amber-800' : 'text-stone-500'
                          }`}
                        >
                          {delta.label}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Left Pane: Snapshot Inspector (Reader + Diff + Partial Rescue) */}
          <div className="flex-1 flex flex-col bg-white overflow-hidden min-w-0">
            {!selectedSummary ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-stone-400">
                <ShieldCheck size={36} className="text-stone-200 mb-3" />
                <p className="text-sm font-bold text-stone-600">اختر لقطة من القائمة لعرضها</p>
                <p className="text-xs text-stone-400 mt-1 max-w-sm leading-relaxed">
                  يمكنك قراءة أي لقطة بالكامل، مقارنتها مع النسخة الحالية لمعرفة ما حُذف أو تغيّر، أو نسخ فقرة واحدة وإدراجها فقط دون استبدال بقية المسألة.
                </p>
              </div>
            ) : detailLoading ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-stone-400">
                <Loader2 size={22} className="animate-spin text-emerald-700" />
                <span className="text-xs font-medium">جاري فك ضغط اللقطة وعرض المحتوى...</span>
              </div>
            ) : !selectedDetail ? (
              <div className="flex-1 flex items-center justify-center text-xs text-rose-700 p-6">
                تعذّر تحميل نص هذه اللقطة.
              </div>
            ) : (
              <>
                {/* Inspector Toolbar */}
                <div className="px-4 py-2.5 border-b border-stone-200/75 bg-[#FAF9F6]/70 flex items-center justify-between gap-2 flex-wrap shrink-0">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setInspectorTab('preview')}
                      className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        inspectorTab === 'preview'
                          ? 'bg-stone-900 text-white'
                          : 'bg-white border border-stone-200 text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <Eye size={13} />
                      <span>قراءة اللقطة ({previewBlocks.length} فقرة)</span>
                    </button>

                    {selectedSummary.masalaId === masalaId && lineDiff && (
                      <button
                        type="button"
                        onClick={() => setInspectorTab('diff')}
                        className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          inspectorTab === 'diff'
                            ? 'bg-stone-900 text-white'
                            : 'bg-white border border-stone-200 text-stone-600 hover:text-stone-900'
                        }`}
                      >
                        <GitCompare size={13} />
                        <span>مقارنة مع الحالي</span>
                        {(lineDiff.removedCount > 0 || lineDiff.addedCount > 0) && (
                          <span className="text-[10px] font-mono bg-amber-100 text-amber-900 px-1.5 rounded">
                            -{lineDiff.removedCount} / +{lineDiff.addedCount}
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {inspectorTab === 'diff' && lineDiff && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-stone-600 cursor-pointer px-2">
                        <input
                          type="checkbox"
                          checked={diffChangesOnly}
                          onChange={(e) => setDiffChangesOnly(e.target.checked)}
                          className="accent-stone-900"
                        />
                        <span>الفروقات فقط</span>
                      </label>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText(
                          fullReadablePreviewText,
                          `all_${selectedSummary.backupFilename}`
                        )
                      }
                      className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-white border border-stone-200 hover:bg-stone-50 text-xs font-medium text-stone-700 cursor-pointer"
                    >
                      {copiedId === `all_${selectedSummary.backupFilename}` ? (
                        <Check size={12.5} className="text-emerald-600" />
                      ) : (
                        <Copy size={12.5} />
                      )}
                      <span>نسخ كل النص</span>
                    </button>

                    {scope === 'all' &&
                      selectedSummary.masalaId !== masalaId &&
                      onJumpToMasala && (
                        <button
                          type="button"
                          onClick={() => {
                            onJumpToMasala(selectedSummary.masalaId);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-amber-50 border border-amber-200 hover:bg-amber-100 text-xs font-semibold text-amber-900 cursor-pointer"
                        >
                          <span>فتح هذه المسألة</span>
                        </button>
                      )}
                  </div>
                </div>

                {/* Inspector Content */}
                <div className="flex-1 overflow-y-auto p-5 bg-[#FCFBF8] custom-scrollbar select-text">
                  {inspectorTab === 'preview' ? (
                    <div className="max-w-3xl mx-auto space-y-2.5">
                      <div className="pb-3 mb-3 border-b border-stone-200/75">
                        <h3 className="text-lg font-bold font-serif text-stone-900">
                          {selectedDetail.title || 'بدون عنوان'}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] font-medium text-stone-500">
                          {previewStats.mediaCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-[#F5EBD6] border border-[#D4B98A] text-[#7A4416] font-bold">
                              {previewStats.mediaCount} وسائط / فيديو
                            </span>
                          )}
                          {previewStats.commentsCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-[#E5EFE7] border border-[#AFC8B6] text-[#27513B] font-bold">
                              {previewStats.commentsCount} تعليق زمني
                            </span>
                          )}
                          {previewStats.hasDraft && (
                            <span className="px-2 py-0.5 rounded-full bg-[#EFE7D8] border border-[#D6CABA] text-[#574534] font-bold">
                              تحتوي على مسودة
                            </span>
                          )}
                          {selectedSummary.label && (
                            <span className="text-amber-800">
                              وصف اللقطة: {selectedSummary.label}
                            </span>
                          )}
                        </div>
                      </div>

                      {previewBlocks.length === 0 ? (
                        <div className="text-xs text-stone-400 py-8 text-center">
                          هذه اللقطة فارغة تماماً (لا نصوص ولا وسائط ولا مسودة).
                        </div>
                      ) : (
                        previewBlocks.map((block, i) => (
                          <div
                            key={i}
                            className={`group relative rounded-xl px-3.5 py-2.5 transition-colors border ${
                              block.kind === 'heading'
                                ? 'bg-amber-50/35 border-amber-200/60 font-serif font-bold text-stone-900 text-[15.5px]'
                                : block.kind === 'quote'
                                  ? 'bg-stone-50 border-stone-200/80 border-r-4 border-r-amber-600/60 text-stone-800 text-[14px]'
                                  : block.kind === 'callout'
                                    ? 'bg-emerald-50/35 border-emerald-200/70 text-stone-800 text-[14px]'
                                    : block.kind === 'media'
                                      ? 'bg-[#FBF6EC] border-[#DFD2BC] border-r-[3px] border-r-[#8A4A1F] text-[#2E241B] text-[13.5px]'
                                      : block.kind === 'draft'
                                        ? 'bg-[#F7F1E5]/80 border-[#D9CCB5] border-dashed text-[#4A3929] text-[13.5px] leading-relaxed'
                                        : 'bg-white border-stone-200/60 hover:border-stone-300 text-stone-800 text-[14.5px] leading-loose'
                            }`}
                          >
                            {block.meta?.badge && (
                              <div className="mb-1 flex items-center gap-2 flex-wrap">
                                <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-[#EFE4D1] border border-[#D4B98A]/80 text-[#6B3A14]">
                                  {block.meta.badge}
                                </span>
                                {block.meta.url && (
                                  <span dir="ltr" className="text-[10px] font-mono text-[#8E7B64] truncate max-w-[320px]">
                                    {block.meta.url}
                                  </span>
                                )}
                              </div>
                            )}

                            <div className="whitespace-pre-wrap break-words pl-24">{block.text}</div>

                            {block.meta?.comments && block.meta.comments.length > 0 && (
                              <div className="mt-2 pt-2 border-t border-[#DFD2BC]/75 space-y-1.5">
                                {block.meta.comments.map((cm) => (
                                  <div
                                    key={cm.id}
                                    className="rounded-lg bg-[#FDF9F0] border border-[#DCC69E]/85 px-2.5 py-1.5 text-[12.5px] space-y-0.5"
                                  >
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span dir="ltr" className="font-mono text-[10.5px] font-bold px-1.5 py-0.2 rounded bg-[#F5EBD6] border border-[#D4B98A] text-[#7A4416]">
                                        {cm.timeLabel}
                                      </span>
                                      {cm.pinned && (
                                        <span className="text-[9.5px] font-bold px-1.5 py-0.2 rounded bg-[#A6651D] text-[#FFFBF4]">
                                          مثبت
                                        </span>
                                      )}
                                      {cm.title && <span className="font-bold text-[#2E241B]">{cm.title}</span>}
                                      {cm.tags?.map((tg) => (
                                        <span key={tg} className="text-[10px] px-1 rounded bg-[#EFE7D8] text-[#665441]">
                                          #{tg}
                                        </span>
                                      ))}
                                    </div>
                                    {cm.body && (
                                      <div className="text-[#3E3024] whitespace-pre-wrap leading-relaxed">
                                        {cm.body}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}

                            <div className="absolute left-2 top-2 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 bg-white/95 rounded-lg border border-stone-200 p-0.5 shadow-2xs">
                              {onInsertFragment && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onInsertFragment({
                                      text: block.text,
                                      tipTapNode: block.tipTapNode,
                                    });
                                    showTempStatus('تم إدراج الفقرة في المسألة عند المؤشر');
                                  }}
                                  title="إدراج هذه الفقرة فقط داخل المسألة عند موضع المؤشر"
                                  className="px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-700 text-emerald-900 hover:text-white text-[11px] font-bold transition-colors cursor-pointer"
                                >
                                  إدراج
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleCopyText(block.text, `blk_${i}`)}
                                title="نسخ هذه الفقرة"
                                className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
                              >
                                {copiedId === `blk_${i}` ? (
                                  <Check size={12} className="text-emerald-600" />
                                ) : (
                                  <Copy size={12} />
                                )}
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  ) : (
                    lineDiff && (
                      <div className="max-w-3xl mx-auto space-y-2">
                        <div className="p-3 rounded-xl bg-white border border-stone-200/80 flex items-center justify-between gap-2 text-xs flex-wrap mb-3">
                          <div className="flex items-center gap-3">
                            <span className="inline-flex items-center gap-1 text-rose-800 font-semibold">
                              <span className="w-2.5 h-2.5 rounded-sm bg-rose-200 border border-rose-400" />
                              موجود في اللقطة ومحذوف من الحالي ({lineDiff.removedCount})
                            </span>
                            <span className="inline-flex items-center gap-1 text-emerald-800 font-semibold">
                              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-200 border border-emerald-400" />
                              مُضاف في الحالي ({lineDiff.addedCount})
                            </span>
                          </div>
                          <span className="text-stone-400">
                            متطابق: {lineDiff.sameCount} سطر
                          </span>
                        </div>

                        {lineDiff.removedCount === 0 && lineDiff.addedCount === 0 ? (
                          <div className="py-10 text-center text-xs text-stone-500 bg-white rounded-xl border border-stone-200/70">
                            النص في هذه اللقطة مطابق تماماً للنص الحالي.
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            {lineDiff.segments
                              .filter((seg) => !diffChangesOnly || seg.kind !== 'same')
                              .map((seg, i) => (
                                <div
                                  key={i}
                                  className={`group relative rounded-lg px-3.5 py-2 text-[13.5px] leading-relaxed border ${
                                    seg.kind === 'removed'
                                      ? 'bg-rose-50/85 border-rose-200/80 text-rose-950'
                                      : seg.kind === 'added'
                                        ? 'bg-emerald-50/75 border-emerald-200/80 text-emerald-950'
                                        : 'bg-white border-stone-200/50 text-stone-600'
                                  }`}
                                >
                                  <span className="font-mono text-[11px] font-bold ml-2 select-none opacity-65">
                                    {seg.kind === 'removed' ? '−' : seg.kind === 'added' ? '+' : '·'}
                                  </span>
                                  <span>{seg.text}</span>
                                  {seg.kind === 'removed' && onInsertFragment && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onInsertFragment({ text: seg.text });
                                        showTempStatus('تم استرجاع السطر المحذوف وإدراجه عند المؤشر');
                                      }}
                                      className="float-left opacity-0 group-hover:opacity-100 px-2 py-0.5 rounded bg-white border border-rose-300 text-rose-800 hover:bg-rose-700 hover:text-white text-[10.5px] font-bold transition-all cursor-pointer"
                                    >
                                      استرجاع وإدراج
                                    </button>
                                  )}
                                </div>
                              ))}
                          </div>
                        )}
                      </div>
                    )
                  )}
                </div>

                {/* Bottom Restore & Selection Rescue Footer */}
                <div className="px-4 py-3 bg-[#FAF9F6] border-t border-stone-200/80 flex items-center justify-between gap-2 flex-wrap shrink-0">
                  <div className="text-[11px] text-stone-500">
                    <ShieldCheck size={13} className="inline ml-1 text-emerald-700" />
                    <span>عند الاستعادة الكاملة يُحفظ الوضع الحالي تلقائياً في الخزنة أولاً.</span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {onInsertFragment && (
                      <button
                        type="button"
                        onClick={handleInsertSelectedFromPreview}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white border border-stone-200 hover:border-amber-400 hover:bg-amber-50/50 text-xs font-semibold text-stone-800 transition-colors cursor-pointer"
                        title="ظلّل أي جزء داخل المعاينة واضغط هنا لإدراجه في المسألة دون استبدالها"
                      >
                        <Plus size={13} className="text-amber-700" />
                        <span>إدراج المحدد فقط</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={Boolean(restoringFilename)}
                      onClick={() => void handleRestore(selectedSummary)}
                      className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-bold transition-colors cursor-pointer shadow-2xs"
                    >
                      {restoringFilename === selectedSummary.backupFilename ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <RotateCcw size={13} />
                      )}
                      <span>
                        {restoringFilename === selectedSummary.backupFilename
                          ? 'جاري الاستعادة...'
                          : 'استعادة هذه اللقطة بالكامل'}
                      </span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
