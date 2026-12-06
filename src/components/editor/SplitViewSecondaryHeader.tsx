import React from 'react';
import { ArrowLeftRight, Lock, Unlock, X, BookOpen } from 'lucide-react';
import { Masala, Folder } from '../../types';

interface SplitViewSecondaryHeaderProps {
  selectedMasalaId: string | null;
  primaryMasalaId: string | null;
  masail: Masala[];
  folders: Folder[];
  isReadOnly: boolean;
  isSameAsPrimary: boolean;
  onSelectPrimaryMasala?: (id: string) => void;
  onSelectSecondaryMasala: (id: string) => void;
  onSwapPanes: () => void;
  onToggleReadOnly: () => void;
  onClose: () => void;
}

export const SplitViewSecondaryHeader: React.FC<SplitViewSecondaryHeaderProps> = ({
  selectedMasalaId,
  primaryMasalaId,
  masail,
  folders,
  isReadOnly,
  isSameAsPrimary,
  onSelectPrimaryMasala,
  onSelectSecondaryMasala,
  onSwapPanes,
  onToggleReadOnly,
  onClose,
}) => {
  const activeMasail = masail.filter((m) => !m.isDeleted && !m.isArchived);
  const folderNameById = new Map<string, string>();
  for (const f of folders) {
    folderNameById.set(f.id, f.name);
  }

  return (
    <div
      dir="rtl"
      data-testid="split-view-secondary-header"
      className="h-9 shrink-0 bg-[#EFECE5] border-b border-stone-300/80 px-2.5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 select-none"
    >
      {/* Right Half (Primary Pane Selector — symmetrically mirrors Secondary Pane) */}
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="hidden lg:inline-flex items-center px-1.5 py-0.5 rounded bg-stone-800 text-amber-200 text-[10px] font-bold shrink-0">
          الأساسية
        </span>
        <BookOpen className="w-3.5 h-3.5 text-stone-700 shrink-0" />
        <select
          data-testid="split-view-primary-select"
          value={primaryMasalaId || ''}
          onChange={(e) => {
            if (e.target.value && onSelectPrimaryMasala) {
              onSelectPrimaryMasala(e.target.value);
            }
          }}
          aria-label="اختيار المسألة في اللوحة الأساسية"
          className="flex-1 min-w-0 max-w-[320px] h-7 px-2 rounded-md bg-white border border-stone-300/80 text-[12px] font-bold text-stone-800 focus:outline-none focus:ring-1 focus:ring-amber-500/50 truncate cursor-pointer"
        >
          {activeMasail.map((m) => {
            const folderLabel = m.folderId ? folderNameById.get(m.folderId) : '';
            return (
              <option key={m.id} value={m.id}>
                {m.title || 'مسألة بدون عنوان'}
                {folderLabel ? ` — [${folderLabel}]` : ''}
              </option>
            );
          })}
        </select>
      </div>

      {/* Exact Center (Swap Panes aligned cleanly over the split divider) */}
      <div className="flex items-center justify-center shrink-0">
        <button
          type="button"
          data-testid="split-view-swap-btn"
          onClick={onSwapPanes}
          disabled={!selectedMasalaId || isSameAsPrimary}
          title="تبديل الجهتين (نقل المسألة المرجعية للوحة الأساسية)"
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-white hover:bg-stone-100 border border-stone-300/85 text-stone-800 text-[11px] font-bold shadow-2xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <ArrowLeftRight className="w-3 h-3 text-teal-700" />
          <span className="hidden sm:inline">تبديل الجهتين</span>
        </button>
      </div>

      {/* Left Half (Secondary Pane Selector + Read-Only Lock + Close) */}
      <div className="flex items-center justify-between gap-1.5 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span className="hidden lg:inline-flex items-center px-1.5 py-0.5 rounded bg-teal-700/10 text-teal-900 border border-teal-700/20 text-[10px] font-bold shrink-0">
            المرجعية
          </span>
          <BookOpen className="w-3.5 h-3.5 text-amber-700 shrink-0" />
          <select
            data-testid="split-view-masala-select"
            value={selectedMasalaId || ''}
            onChange={(e) => {
              if (e.target.value) onSelectSecondaryMasala(e.target.value);
            }}
            aria-label="اختيار المسألة في اللوحة الثانوية"
            className="flex-1 min-w-0 max-w-[300px] h-7 px-2 rounded-md bg-white border border-stone-300/80 text-[12px] font-bold text-stone-800 focus:outline-none focus:ring-1 focus:ring-amber-500/50 truncate cursor-pointer"
          >
            {activeMasail.map((m) => {
              const folderLabel = m.folderId ? folderNameById.get(m.folderId) : '';
              const isPrimary = m.id === primaryMasalaId;
              return (
                <option key={m.id} value={m.id}>
                  {m.title || 'مسألة بدون عنوان'}
                  {folderLabel ? ` — [${folderLabel}]` : ''}
                  {isPrimary ? ' (مفتوحة أساسياً)' : ''}
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="split-view-readonly-btn"
            onClick={onToggleReadOnly}
            disabled={isSameAsPrimary}
            aria-pressed={isReadOnly}
            title={
              isSameAsPrimary
                ? 'القراءة فقط مفعّلة تلقائياً عند عرض نفس المسألة لمنع تعارض الحفظ'
                : isReadOnly
                  ? 'مقفول للقراءة فقط — انقر للسماح بالتحرير'
                  : 'التحرير متاح — انقر لقفل اللوحة للقراءة فقط'
            }
            className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
              isReadOnly
                ? 'bg-amber-50 border-amber-300/90 text-amber-800'
                : 'bg-white border-stone-300/80 text-stone-700 hover:bg-stone-100'
            }`}
          >
            {isReadOnly ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            <span className="hidden md:inline">{isReadOnly ? 'قراءة فقط' : 'قابل للتحرير'}</span>
          </button>

          <button
            type="button"
            data-testid="split-view-close-btn"
            onClick={onClose}
            title="إغلاق العرض المنقسم"
            aria-label="إغلاق العرض المنقسم"
            className="h-7 w-7 rounded-md inline-flex items-center justify-center text-stone-600 hover:text-rose-700 hover:bg-rose-50 border border-transparent hover:border-rose-200/80 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
