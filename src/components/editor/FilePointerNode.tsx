import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import {
  FileText,
  FileSpreadsheet,
  Presentation,
  BookOpen,
  Music,
  Film,
  Image as ImageIcon,
  Archive,
  FileCode2,
  File as FileIcon,
  ExternalLink,
  FolderOpen,
  Copy,
  Check,
  SlidersHorizontal,
  Trash2,
  Bookmark,
  Plus,
  X,
  Columns2,
  Maximize2,
  RefreshCw,
  AlertTriangle,
  Link2,
  Sparkles,
  Eye,
} from 'lucide-react';
import {
  classifyExternalFile,
  extractFileExtension,
  extractParentDirectory,
  FileCardLayout,
  FileCardTheme,
  FileOpenMode,
  formatFileSizeArabic,
  getFileDisplayName,
  normalizeExternalFileBookmarks,
  parsePdfPageInput,
  ExternalFileBookmark,
  ExternalFileCategory,
} from '../../utils/externalFileHelpers';
import { fileApi } from '../../services/fileApi';
import { useEditorSettings } from './EditorSettingsContext';
import { useEditorWorkspace } from './EditorWorkspaceContext';

function fileControlStopEvent({ event }: { event: Event }): boolean {
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('button, input, textarea, select, a, [data-file-interactive="true"]'));
}

const CategoryIcon: React.FC<{ category: ExternalFileCategory; size?: number }> = ({
  category,
  size = 18,
}) => {
  switch (category) {
    case 'pdf':
      return <FileText size={size} />;
    case 'word':
    case 'text':
      return <FileText size={size} />;
    case 'spreadsheet':
      return <FileSpreadsheet size={size} />;
    case 'presentation':
      return <Presentation size={size} />;
    case 'ebook':
      return <BookOpen size={size} />;
    case 'audio':
      return <Music size={size} />;
    case 'video':
      return <Film size={size} />;
    case 'image':
      return <ImageIcon size={size} />;
    case 'archive':
      return <Archive size={size} />;
    case 'code':
      return <FileCode2 size={size} />;
    default:
      return <FileIcon size={size} />;
  }
};

type ResolvedTheme = Exclude<FileCardTheme, 'auto'>;

const THEME_CLASSES: Record<
  ResolvedTheme,
  {
    card: string;
    iconBox: string;
    badge: string;
    primaryBtn: string;
    pillWrap: string;
    dot: string;
  }
> = {
  crimson: {
    card: 'bg-[#FCFBF8] hover:bg-white border-stone-200/75 hover:border-rose-200/80',
    iconBox: 'bg-rose-50/75 text-rose-700/90 border-rose-200/60',
    badge: 'bg-rose-100 text-rose-800 border border-rose-200/80',
    primaryBtn: 'bg-rose-50/85 hover:bg-rose-100/85 text-rose-900 border border-rose-200/80',
    pillWrap: 'bg-rose-50/55 hover:bg-rose-50/90 border-rose-200/70 text-rose-950',
    dot: 'bg-rose-500/80',
  },
  parchment: {
    card: 'bg-[#FCFBF8] hover:bg-white border-stone-200/75 hover:border-amber-200/80',
    iconBox: 'bg-amber-50/75 text-amber-800/90 border-amber-200/60',
    badge: 'bg-amber-100 text-amber-900 border border-amber-200/80',
    primaryBtn: 'bg-amber-50/85 hover:bg-amber-100/85 text-amber-950 border border-amber-200/80',
    pillWrap: 'bg-amber-50/55 hover:bg-amber-50/90 border-amber-200/70 text-amber-950',
    dot: 'bg-amber-500/80',
  },
  emerald: {
    card: 'bg-[#FCFBF8] hover:bg-white border-stone-200/75 hover:border-emerald-200/80',
    iconBox: 'bg-emerald-50/75 text-emerald-700/90 border-emerald-200/60',
    badge: 'bg-emerald-100 text-emerald-900 border border-emerald-200/80',
    primaryBtn: 'bg-emerald-50/85 hover:bg-emerald-100/85 text-emerald-950 border border-emerald-200/80',
    pillWrap: 'bg-emerald-50/55 hover:bg-emerald-50/90 border-emerald-200/70 text-emerald-950',
    dot: 'bg-emerald-500/80',
  },
  sapphire: {
    card: 'bg-[#FCFBF8] hover:bg-white border-stone-200/75 hover:border-sky-200/80',
    iconBox: 'bg-sky-50/75 text-sky-700/90 border-sky-200/60',
    badge: 'bg-sky-100 text-sky-900 border border-sky-200/80',
    primaryBtn: 'bg-sky-50/85 hover:bg-sky-100/85 text-sky-950 border border-sky-200/80',
    pillWrap: 'bg-sky-50/55 hover:bg-sky-50/90 border-sky-200/70 text-sky-950',
    dot: 'bg-sky-500/80',
  },
  slate: {
    card: 'bg-[#FCFBF8] hover:bg-white border-stone-200/75 hover:border-stone-300/80',
    iconBox: 'bg-stone-100/75 text-stone-600 border-stone-200/70',
    badge: 'bg-stone-200/80 text-stone-800 border border-stone-300/60',
    primaryBtn: 'bg-stone-100/85 hover:bg-stone-200/70 text-stone-800 border border-stone-200/90',
    pillWrap: 'bg-stone-100/60 hover:bg-stone-100 border-stone-200/80 text-stone-900',
    dot: 'bg-stone-500/80',
  },
};

const THEME_LABELS: Array<{ id: FileCardTheme; label: string }> = [
  { id: 'auto', label: 'تلقائي حسب النوع' },
  { id: 'crimson', label: 'أحمر كتابي (PDF)' },
  { id: 'parchment', label: 'رقّ ذهبي' },
  { id: 'sapphire', label: 'نيلي علمي' },
  { id: 'emerald', label: 'زمردي' },
  { id: 'slate', label: 'رمادي هادئ' },
];

export const ExternalFileNodeView: React.FC<any> = ({
  node,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
}) => {
  const editorSettings = useEditorSettings();
  const workspace = useEditorWorkspace();
  const isReadingMode = Boolean(editorSettings?.__isReadingMode) || !editor?.isEditable;

  const filePath = String(node.attrs.filePath || '').trim();
  const fileName = String(node.attrs.fileName || '').trim() || 'ملف';
  const displayName = getFileDisplayName(fileName || filePath, node.attrs.displayName);
  const ext = String(node.attrs.extension || extractFileExtension(fileName || filePath)).toLowerCase();
  const fileSize = Number(node.attrs.fileSize) || 0;
  const pdfPageCount =
    typeof node.attrs.pdfPageCount === 'number' && node.attrs.pdfPageCount > 0
      ? node.attrs.pdfPageCount
      : null;
  const targetPage =
    typeof node.attrs.targetPage === 'number' && node.attrs.targetPage >= 1
      ? node.attrs.targetPage
      : null;
  const cardNote = String(node.attrs.note || '');
  const openMode = (node.attrs.openMode || 'default') as FileOpenMode;
  const cardStyle = (node.attrs.cardStyle || 'rich') as FileCardLayout;
  const accentTheme = (node.attrs.accentTheme || 'auto') as FileCardTheme;
  const bookmarks = useMemo(
    () => normalizeExternalFileBookmarks(node.attrs.bookmarks),
    [node.attrs.bookmarks]
  );

  const catInfo = useMemo(() => classifyExternalFile(fileName || filePath), [fileName, filePath]);
  const isPdf = catInfo.category === 'pdf' || ext === 'pdf';
  const resolvedTheme: ResolvedTheme =
    accentTheme === 'auto' ? catInfo.defaultTheme : (accentTheme as ResolvedTheme);
  const palette = THEME_CLASSES[resolvedTheme] || THEME_CLASSES.crimson;

  const globalDefaultPdfMode =
    editorSettings?.defaultPdfOpenMode === 'external' ? 'external' : 'in-app';
  const effectivePdfAction: 'in-app' | 'external' =
    openMode === 'default' ? globalDefaultPdfMode : openMode;

  const [fileExists, setFileExists] = useState<boolean | null>(filePath ? null : false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [draftTitle, setDraftTitle] = useState(displayName);
  const [draftNote, setDraftNote] = useState(cardNote);
  const [draftPage, setDraftPage] = useState(targetPage ? String(targetPage) : '');
  const [addingBookmark, setAddingBookmark] = useState(false);
  const [newBmPage, setNewBmPage] = useState(targetPage ? String(targetPage) : '1');
  const [newBmLabel, setNewBmLabel] = useState('');
  const [copiedPath, setCopiedPath] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const optionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftTitle(displayName);
    setDraftNote(cardNote);
    setDraftPage(targetPage ? String(targetPage) : '');
  }, [displayName, cardNote, targetPage]);

  // Lightweight live file verification on mount / path change (zero copying)
  useEffect(() => {
    if (!filePath) {
      setFileExists(false);
      return;
    }
    let cancelled = false;
    fileApi
      .inspect(filePath)
      .then((meta) => {
        if (cancelled) return;
        setFileExists(meta.exists);
        if (meta.exists) {
          const patch: Record<string, any> = {};
          if (meta.size && meta.size !== fileSize) patch.fileSize = meta.size;
          if (meta.pdfPageCount && meta.pdfPageCount !== pdfPageCount) {
            patch.pdfPageCount = meta.pdfPageCount;
          }
          if (Object.keys(patch).length > 0 && !isReadingMode) {
            updateAttributes(patch);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setFileExists(null);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath]);

  useEffect(() => {
    if (!optionsOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (optionsRef.current && !optionsRef.current.contains(e.target as globalThis.Node)) {
        setOptionsOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [optionsOpen]);

  const currentPos = typeof getPos === 'function' ? getPos() : undefined;

  const launchInAppPdf = (pageOverride?: number | null, mode: 'split' | 'modal' = 'split') => {
    if (!filePath) return;
    setStatusError(null);
    const pageToOpen = pageOverride ?? targetPage ?? 1;
    if (workspace.onOpenPdfReader) {
      workspace.onOpenPdfReader({
        filePath,
        displayName,
        page: pageToOpen,
        pdfPageCount,
        mode,
        nodePos: currentPos,
        bookmarks,
      });
    } else {
      void fileApi.openExternal(filePath, pageToOpen).catch((err) => {
        setStatusError(err?.message || 'تعذر فتح الملف');
      });
    }
  };

  const handlePrimaryOpen = async (pageOverride?: number | null) => {
    setStatusError(null);
    if (!filePath) {
      await handleRelinkFile();
      return;
    }
    if (isPdf && effectivePdfAction === 'in-app' && workspace.onOpenPdfReader) {
      launchInAppPdf(pageOverride ?? targetPage ?? 1, 'split');
      return;
    }
    try {
      await fileApi.openExternal(filePath, pageOverride ?? targetPage);
      setFileExists(true);
    } catch (err: any) {
      setFileExists(false);
      setStatusError(err?.message || 'تعذر فتح الملف — ربما نُقل من مساره');
    }
  };

  const handleReveal = async () => {
    if (!filePath) return;
    setStatusError(null);
    try {
      await fileApi.revealInExplorer(filePath);
    } catch (err: any) {
      setStatusError(err?.message || 'تعذر إظهار الملف في المجلد');
    }
  };

  const handleRecheck = async () => {
    if (!filePath) return;
    setChecking(true);
    setStatusError(null);
    try {
      const meta = await fileApi.inspect(filePath);
      setFileExists(meta.exists);
      if (meta.exists) {
        updateAttributes({
          fileSize: meta.size,
          pdfPageCount: meta.pdfPageCount ?? pdfPageCount,
        });
      } else {
        setStatusError('الملف غير موجود في هذا المسار حالياً');
      }
    } catch (err: any) {
      setStatusError(err?.message || 'تعذر التحقق من المسار');
    } finally {
      setChecking(false);
    }
  };

  const handleRelinkFile = async () => {
    try {
      const res = await fileApi.browse({
        title: `تحديد موقع "${fileName}" للربط المباشر (دون نسخ)`,
        multiple: false,
        filterPreset: isPdf ? 'pdf' : 'all',
        initialFileName: fileName,
      });
      if (res.cancelled || res.files.length === 0) return;
      const picked = res.files[0];
      updateAttributes({
        filePath: picked.path,
        fileName: picked.name,
        displayName:
          node.attrs.displayName && node.attrs.displayName !== getFileDisplayName(fileName)
            ? node.attrs.displayName
            : getFileDisplayName(picked.name),
        extension: picked.extension,
        fileSize: picked.size,
        pdfPageCount: picked.pdfPageCount ?? null,
      });
      setFileExists(true);
      setStatusError(null);
    } catch (err: any) {
      setStatusError(err?.message || 'تعذر تحديد الملف');
    }
  };

  const handleCopyPath = async () => {
    if (!filePath || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(filePath);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleSaveMeta = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPage = isPdf ? parsePdfPageInput(draftPage, pdfPageCount) : null;
    updateAttributes({
      displayName: draftTitle.trim() || getFileDisplayName(fileName),
      note: draftNote.trim(),
      targetPage: parsedPage,
    });
    setEditingMeta(false);
  };

  const handleAddBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    const pageNum = isPdf ? parsePdfPageInput(newBmPage, pdfPageCount) : undefined;
    const label = newBmLabel.trim() || (pageNum ? `صفحة ${pageNum}` : 'موضع مهم');
    const nextList: ExternalFileBookmark[] = [
      ...bookmarks,
      {
        id: `bm_${Date.now().toString(36)}`,
        page: pageNum || undefined,
        label,
      },
    ];
    updateAttributes({ bookmarks: JSON.stringify(nextList) });
    setNewBmLabel('');
    setAddingBookmark(false);
  };

  const handleRemoveBookmark = (id: string) => {
    const nextList = bookmarks.filter((b) => b.id !== id);
    updateAttributes({ bookmarks: JSON.stringify(nextList) });
  };

  const parentDir = extractParentDirectory(filePath);
  const formattedSize = formatFileSizeArabic(fileSize);

  // ==========================================================
  // COMPACT PILL BUTTON LAYOUT
  // ==========================================================
  if (cardStyle === 'pill') {
    return (
      <NodeViewWrapper
        as="div"
        data-external-file="true"
        data-layout="pill"
        className="my-2 select-none"
        dir="rtl"
      >
        <div
          contentEditable={false}
          className={`inline-flex items-center gap-2 max-w-full rounded-full border px-3 py-1.5 transition-all shadow-2xs ${palette.pillWrap}`}
        >
          <button
            type="button"
            onClick={() => void handlePrimaryOpen()}
            className="inline-flex items-center gap-2 min-w-0 cursor-pointer"
            title={filePath || 'اضغط لتحديد مسار الملف'}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${fileExists === false ? 'bg-rose-500' : palette.dot}`} />
            <CategoryIcon category={catInfo.category} size={15} />
            <span className="text-xs font-bold truncate max-w-[300px]">{displayName}</span>
            {ext && (
              <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-extrabold bg-white/80 border border-current/15 font-mono uppercase">
                {ext}
              </span>
            )}
            {isPdf && targetPage && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-white/90 border border-current/15">
                ص {targetPage}
              </span>
            )}
          </button>

          {isPdf && filePath && (
            <button
              type="button"
              onClick={() => launchInAppPdf(targetPage, 'split')}
              title="فتح داخل التطبيق"
              className="p-1 rounded-full hover:bg-white/75 text-current/80 hover:text-current cursor-pointer"
            >
              <Eye size={13} />
            </button>
          )}

          {!isReadingMode && (
            <button
              type="button"
              onClick={() => updateAttributes({ cardStyle: 'rich' })}
              title="توسيع إلى بطاقة كاملة بخيارات متقدمة"
              className="p-1 rounded-full hover:bg-white/75 text-current/70 hover:text-current cursor-pointer"
            >
              <SlidersHorizontal size={12} />
            </button>
          )}
        </div>
      </NodeViewWrapper>
    );
  }

  // ==========================================================
  // RICH CARD / COMPACT BAR LAYOUT
  // ==========================================================
  const isCompact = cardStyle === 'compact';

  return (
    <NodeViewWrapper
      as="div"
      data-external-file="true"
      data-layout={cardStyle}
      className="group/file-card my-2.5 select-none"
      dir="rtl"
    >
      <div
        contentEditable={false}
        className={`relative rounded-xl border transition-all ${
          isCompact ? 'px-3.5 py-2.5' : 'px-4 py-3.5 shadow-xs'
        } ${palette.card}`}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap sm:flex-nowrap">
          {/* File Emblem + Metadata */}
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => void handlePrimaryOpen()}
              title="فتح الملف"
              className={`relative flex flex-col items-center justify-center rounded-xl border shrink-0 transition-transform hover:scale-[1.03] active:scale-95 cursor-pointer ${
                isCompact ? 'w-10 h-10' : 'w-12 h-12'
              } ${palette.iconBox}`}
            >
              <CategoryIcon category={catInfo.category} size={isCompact ? 18 : 21} />
              <span
                className={`absolute -bottom-1.5 px-1.5 py-[1px] rounded text-[8.5px] font-extrabold font-mono uppercase tracking-wide shadow-2xs ${palette.badge}`}
              >
                {catInfo.badgeText}
              </span>
            </button>

            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => void handlePrimaryOpen()}
                  className="text-right font-serif font-bold text-[15px] text-stone-900 hover:text-rose-800 transition-colors truncate max-w-full cursor-pointer"
                  title={filePath || 'اضغط لتحديد مسار الملف'}
                >
                  {displayName}
                </button>

                {isPdf && targetPage && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100/80 border border-rose-200 text-rose-900 text-[10.5px] font-bold">
                    ص {targetPage}
                    {pdfPageCount ? <span className="opacity-70">/ {pdfPageCount}</span> : null}
                  </span>
                )}

                {!filePath ? (
                  <button
                    type="button"
                    onClick={() => void handleRelinkFile()}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 text-[10.5px] font-bold cursor-pointer"
                  >
                    <Link2 size={11} />
                    <span>تحديد المسار</span>
                  </button>
                ) : fileExists === false ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 border border-rose-200 text-rose-800 text-[10.5px] font-bold">
                    <AlertTriangle size={11} />
                    <span>غير موجود بالمسار</span>
                  </span>
                ) : null}
              </div>

              {/* Meta Row (Size, Page Count, Folder) */}
              {!isCompact && (formattedSize || (isPdf && pdfPageCount) || parentDir) && (
                <div className="flex items-center gap-2 flex-wrap text-[11px] text-stone-500">
                  {formattedSize && <span dir="ltr">{formattedSize}</span>}
                  {isPdf && pdfPageCount && (
                    <>
                      {formattedSize && <span>·</span>}
                      <span>{pdfPageCount} صفحة</span>
                    </>
                  )}
                  {parentDir && (
                    <>
                      {(formattedSize || (isPdf && pdfPageCount)) && <span>·</span>}
                      <span
                        dir="ltr"
                        title={filePath}
                        className="font-mono text-[10px] text-stone-400 truncate max-w-[260px]"
                      >
                        {parentDir}
                      </span>
                    </>
                  )}
                </div>
              )}

              {cardNote && (
                <p className="text-xs text-stone-700 leading-relaxed pt-0.5">{cardNote}</p>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {fileExists === false || !filePath ? (
              <button
                type="button"
                onClick={() => void handleRelinkFile()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
              >
                <Link2 size={13} />
                <span>تحديد / إعادة ربط</span>
              </button>
            ) : (
              <>
                {/* Main Open Button */}
                <button
                  type="button"
                  onClick={() => void handlePrimaryOpen()}
                  data-testid="file-pointer-open-btn"
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${palette.primaryBtn}`}
                >
                  {isPdf && effectivePdfAction === 'in-app' ? (
                    <>
                      <BookOpen size={13} />
                      <span>قراءة هنا</span>
                    </>
                  ) : (
                    <>
                      <ExternalLink size={13} />
                      <span>فتح الملف</span>
                    </>
                  )}
                </button>

                {/* Quick Secondary PDF Buttons: Fullscreen / External / Reveal */}
                {isPdf && (
                  <>
                    <button
                      type="button"
                      onClick={() => launchInAppPdf(targetPage, 'modal')}
                      title="ملء النافذة"
                      className="p-1.5 rounded-lg bg-white/90 hover:bg-white border border-stone-200/90 text-stone-600 hover:text-stone-950 opacity-75 group-hover/file-card:opacity-100 transition-all cursor-pointer"
                    >
                      <Maximize2 size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void fileApi.openExternal(filePath, targetPage)}
                      title="فتح بالبرنامج الافتراضي"
                      className="p-1.5 rounded-lg bg-white/90 hover:bg-white border border-stone-200/90 text-stone-600 hover:text-stone-950 opacity-75 group-hover/file-card:opacity-100 transition-all cursor-pointer"
                    >
                      <ExternalLink size={13} />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => void handleReveal()}
                  title="فتح المجلد"
                  className="p-1.5 rounded-lg bg-white/90 hover:bg-white border border-stone-200/90 text-stone-500 hover:text-stone-900 opacity-75 group-hover/file-card:opacity-100 transition-all cursor-pointer"
                >
                  <FolderOpen size={13} />
                </button>
              </>
            )}

            {/* Options Popover Trigger (Edit Mode Only) */}
            {!isReadingMode && (
              <div className="relative" ref={optionsRef}>
                <button
                  type="button"
                  onClick={() => setOptionsOpen((v) => !v)}
                  data-testid="file-pointer-options-btn"
                  title="خيارات متقدمة للبطاقة"
                  className="p-1.5 rounded-lg bg-white/90 hover:bg-white border border-stone-200/90 text-stone-600 hover:text-stone-900 transition-colors cursor-pointer"
                >
                  <SlidersHorizontal size={13} />
                </button>

                {optionsOpen && (
                  <div
                    data-testid="file-pointer-options-menu"
                    className="absolute left-0 top-full mt-1.5 z-50 w-72 bg-white border border-stone-200 rounded-xl shadow-xl p-2.5 space-y-2.5 text-xs"
                  >
                    {/* Layout Styles */}
                    <div>
                      <div className="text-[10.5px] font-bold text-stone-500 mb-1">شكل العرض</div>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            ['rich', 'بطاقة غنية'],
                            ['compact', 'مختصر'],
                            ['pill', 'زر مضغوط'],
                          ] as Array<[FileCardLayout, string]>
                        ).map(([styleId, label]) => (
                          <button
                            key={styleId}
                            type="button"
                            onClick={() => {
                              updateAttributes({ cardStyle: styleId });
                              setOptionsOpen(false);
                            }}
                            className={`px-2 py-1 rounded-lg font-semibold border transition-colors cursor-pointer ${
                              cardStyle === styleId
                                ? 'bg-amber-50 border-amber-300 text-amber-900'
                                : 'bg-stone-50 hover:bg-stone-100 border-stone-200 text-stone-700'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* PDF Default Action Override */}
                    {isPdf && (
                      <div>
                        <div className="text-[10.5px] font-bold text-stone-500 mb-1">
                          سلوك زر الفتح الرئيسي (PDF)
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              ['default', 'الافتراضي'],
                              ['in-app', 'داخل التطبيق'],
                              ['external', 'خارجي'],
                            ] as Array<[FileOpenMode, string]>
                          ).map(([modeId, label]) => (
                            <button
                              key={modeId}
                              type="button"
                              onClick={() => updateAttributes({ openMode: modeId })}
                              className={`px-1.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                                openMode === modeId
                                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                                  : 'bg-stone-50 hover:bg-stone-100 border-stone-200 text-stone-700'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Theme Selector */}
                    <div>
                      <div className="text-[10.5px] font-bold text-stone-500 mb-1">لون البطاقة</div>
                      <div className="flex flex-wrap gap-1">
                        {THEME_LABELS.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => updateAttributes({ accentTheme: t.id })}
                            className={`px-2 py-0.5 rounded-md text-[10.5px] font-semibold border cursor-pointer ${
                              accentTheme === t.id
                                ? 'bg-stone-900 text-white border-stone-900'
                                : 'bg-stone-50 hover:bg-stone-100 border-stone-200 text-stone-700'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Utility Actions */}
                    <div className="pt-1.5 border-t border-stone-100 space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMeta(true);
                          setOptionsOpen(false);
                        }}
                        className="w-full text-right px-2 py-1.5 rounded-lg hover:bg-stone-100 text-stone-800 font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        <Sparkles size={13} className="text-amber-600" />
                        <span>تعديل العنوان / الملحوظة / الصفحة</span>
                      </button>

                      {isPdf && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              launchInAppPdf(targetPage, 'split');
                              setOptionsOpen(false);
                            }}
                            className="w-full text-right px-2 py-1.5 rounded-lg hover:bg-stone-100 text-stone-800 font-semibold flex items-center gap-2 cursor-pointer"
                          >
                            <Columns2 size={13} className="text-rose-700" />
                            <span>فتح مجاور للمسألة (Split View)</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAddingBookmark(true);
                              setOptionsOpen(false);
                            }}
                            className="w-full text-right px-2 py-1.5 rounded-lg hover:bg-stone-100 text-stone-800 font-semibold flex items-center gap-2 cursor-pointer"
                          >
                            <Bookmark size={13} className="text-amber-600" />
                            <span>إضافة علامة صفحة مرجعية</span>
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          void handleCopyPath();
                          setOptionsOpen(false);
                        }}
                        className="w-full text-right px-2 py-1.5 rounded-lg hover:bg-stone-100 text-stone-800 font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        {copiedPath ? (
                          <Check size={13} className="text-emerald-600" />
                        ) : (
                          <Copy size={13} className="text-stone-500" />
                        )}
                        <span>{copiedPath ? 'تم نسخ المسار' : 'نسخ المسار الكامل'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          void handleRecheck();
                          setOptionsOpen(false);
                        }}
                        className="w-full text-right px-2 py-1.5 rounded-lg hover:bg-stone-100 text-stone-800 font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        <RefreshCw size={13} className={checking ? 'animate-spin text-amber-600' : 'text-stone-500'} />
                        <span>التحقق من وجود الملف</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          void handleRelinkFile();
                          setOptionsOpen(false);
                        }}
                        className="w-full text-right px-2 py-1.5 rounded-lg hover:bg-stone-100 text-stone-800 font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        <Link2 size={13} className="text-stone-500" />
                        <span>تغيير / إعادة ربط الملف</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setOptionsOpen(false);
                          deleteNode();
                        }}
                        className="w-full text-right px-2 py-1.5 rounded-lg hover:bg-rose-50 text-rose-700 font-semibold flex items-center gap-2 cursor-pointer"
                      >
                        <Trash2 size={13} />
                        <span>إزالة هذه الإشارة من المسألة</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Inline Edit Title / Note / Page Number */}
        {!isReadingMode && editingMeta && (
          <form
            onSubmit={handleSaveMeta}
            className="mt-3 pt-2.5 border-t border-stone-200/80 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
          >
            <div className={isPdf ? 'sm:col-span-5' : 'sm:col-span-6'}>
              <label className="block text-[10.5px] font-bold text-stone-600 mb-0.5">عنوان الزر</label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-lg text-stone-900 focus:outline-none focus:border-amber-500"
              />
            </div>
            <div className={isPdf ? 'sm:col-span-5' : 'sm:col-span-6'}>
              <label className="block text-[10.5px] font-bold text-stone-600 mb-0.5">ملحوظة مختصرة</label>
              <input
                type="text"
                value={draftNote}
                onChange={(e) => setDraftNote(e.target.value)}
                placeholder="مثال: الطبعة المحققة / المجلد الثاني..."
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded-lg text-stone-900 focus:outline-none focus:border-amber-500"
              />
            </div>
            {isPdf && (
              <div className="sm:col-span-2">
                <label className="block text-[10.5px] font-bold text-stone-600 mb-0.5">رقم الصفحة</label>
                <input
                  type="text"
                  dir="ltr"
                  value={draftPage}
                  onChange={(e) => setDraftPage(e.target.value)}
                  placeholder="1"
                  className="w-full px-2 py-1.5 text-xs font-mono text-center bg-white border border-stone-300 rounded-lg text-stone-900 focus:outline-none focus:border-rose-400"
                />
              </div>
            )}
            <div className="sm:col-span-12 flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEditingMeta(false)}
                className="px-2.5 py-1 rounded-lg text-xs text-stone-600 hover:bg-stone-100 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-3 py-1 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold cursor-pointer"
              >
                حفظ التعديلات
              </button>
            </div>
          </form>
        )}

        {/* PDF Page Bookmarks Tray */}
        {(bookmarks.length > 0 || (!isReadingMode && isPdf && !isCompact)) && (
          <div className="mt-2.5 pt-2 border-t border-stone-200/70 flex items-center gap-1.5 flex-wrap">
            {bookmarks.map((bm) => (
              <span
                key={bm.id}
                className="inline-flex items-center gap-1 bg-white/90 hover:bg-amber-50 border border-stone-200/90 hover:border-amber-300 rounded-full px-2 py-0.5 text-[11px] text-stone-800 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (isPdf && workspace.onOpenPdfReader) {
                      launchInAppPdf(bm.page ?? 1, 'split');
                    } else {
                      void handlePrimaryOpen(bm.page);
                    }
                  }}
                  className="inline-flex items-center gap-1 font-medium cursor-pointer"
                >
                  <Bookmark size={10} className="text-amber-600" />
                  {bm.page ? <span className="font-bold text-rose-800">ص {bm.page}:</span> : null}
                  <span>{bm.label}</span>
                </button>
                {!isReadingMode && (
                  <button
                    type="button"
                    onClick={() => handleRemoveBookmark(bm.id)}
                    aria-label="حذف العلامة"
                    className="text-stone-400 hover:text-rose-600 cursor-pointer"
                  >
                    <X size={10} />
                  </button>
                )}
              </span>
            ))}

            {!isReadingMode && isPdf && !addingBookmark && (
              <button
                type="button"
                onClick={() => setAddingBookmark(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold text-stone-500 hover:text-amber-900 hover:bg-amber-50/80 border border-dashed border-stone-300 hover:border-amber-300 transition-colors cursor-pointer"
              >
                <Plus size={10} />
                <span>إضافة علامة صفحة</span>
              </button>
            )}
          </div>
        )}

        {/* Inline Add PDF Bookmark Form */}
        {!isReadingMode && addingBookmark && (
          <form
            onSubmit={handleAddBookmark}
            className="mt-2 flex items-center gap-1.5 flex-wrap bg-white/90 border border-amber-200 rounded-lg p-2"
          >
            <span className="text-[11px] font-bold text-stone-600">ص:</span>
            <input
              type="text"
              dir="ltr"
              value={newBmPage}
              onChange={(e) => setNewBmPage(e.target.value)}
              className="w-14 px-2 py-1 text-xs font-mono text-center bg-stone-50 border border-stone-300 rounded text-stone-900 focus:outline-none focus:border-amber-500"
            />
            <input
              type="text"
              value={newBmLabel}
              onChange={(e) => setNewBmLabel(e.target.value)}
              placeholder="عنوان الموضع في الكتاب..."
              autoFocus
              className="flex-1 min-w-[140px] px-2.5 py-1 text-xs bg-stone-50 border border-stone-300 rounded text-stone-900 focus:outline-none focus:border-amber-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1 rounded bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold cursor-pointer"
            >
              إضافة
            </button>
            <button
              type="button"
              onClick={() => setAddingBookmark(false)}
              className="px-2 py-1 text-[11px] text-stone-500 hover:text-stone-800 cursor-pointer"
            >
              إلغاء
            </button>
          </form>
        )}

        {statusError && (
          <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[11px] flex items-center justify-between gap-2">
            <span>{statusError}</span>
            <button
              type="button"
              onClick={() => setStatusError(null)}
              className="text-rose-500 hover:text-rose-800 cursor-pointer"
            >
              <X size={11} />
            </button>
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
};

export const ExternalFileBlock = Node.create({
  name: 'externalFile',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      filePath: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-file-path') || '',
        renderHTML: (attrs) => (attrs.filePath ? { 'data-file-path': attrs.filePath } : {}),
      },
      fileName: {
        default: 'ملف',
        parseHTML: (el) => el.getAttribute('data-file-name') || 'ملف',
        renderHTML: (attrs) => (attrs.fileName ? { 'data-file-name': attrs.fileName } : {}),
      },
      displayName: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-display-name') || '',
        renderHTML: (attrs) => (attrs.displayName ? { 'data-display-name': attrs.displayName } : {}),
      },
      extension: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-extension') || '',
        renderHTML: (attrs) => (attrs.extension ? { 'data-extension': attrs.extension } : {}),
      },
      fileSize: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute('data-file-size') || 0) || 0,
        renderHTML: (attrs) => (attrs.fileSize ? { 'data-file-size': String(attrs.fileSize) } : {}),
      },
      pdfPageCount: {
        default: null,
        parseHTML: (el) => {
          const v = Number(el.getAttribute('data-pdf-pages') || 0);
          return Number.isInteger(v) && v > 0 ? v : null;
        },
        renderHTML: (attrs) =>
          attrs.pdfPageCount ? { 'data-pdf-pages': String(attrs.pdfPageCount) } : {},
      },
      targetPage: {
        default: null,
        parseHTML: (el) => {
          const v = Number(el.getAttribute('data-target-page') || 0);
          return Number.isInteger(v) && v >= 1 ? v : null;
        },
        renderHTML: (attrs) =>
          attrs.targetPage ? { 'data-target-page': String(attrs.targetPage) } : {},
      },
      note: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-note') || '',
        renderHTML: (attrs) => (attrs.note ? { 'data-note': attrs.note } : {}),
      },
      openMode: {
        default: 'default',
        parseHTML: (el) => el.getAttribute('data-open-mode') || 'default',
        renderHTML: (attrs) =>
          attrs.openMode && attrs.openMode !== 'default' ? { 'data-open-mode': attrs.openMode } : {},
      },
      cardStyle: {
        default: 'rich',
        parseHTML: (el) => el.getAttribute('data-card-style') || 'rich',
        renderHTML: (attrs) =>
          attrs.cardStyle && attrs.cardStyle !== 'rich'
            ? { 'data-card-style': attrs.cardStyle }
            : {},
      },
      accentTheme: {
        default: 'auto',
        parseHTML: (el) => el.getAttribute('data-accent-theme') || 'auto',
        renderHTML: (attrs) =>
          attrs.accentTheme && attrs.accentTheme !== 'auto'
            ? { 'data-accent-theme': attrs.accentTheme }
            : {},
      },
      bookmarks: {
        default: '[]',
        parseHTML: (el) => el.getAttribute('data-bookmarks') || '[]',
        renderHTML: (attrs) =>
          attrs.bookmarks && attrs.bookmarks !== '[]'
            ? { 'data-bookmarks': String(attrs.bookmarks) }
            : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="external-file"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'external-file',
        class: 'external-file-pointer-block',
      }),
      HTMLAttributes['data-display-name'] || HTMLAttributes['data-file-name'] || 'ملف خارجي',
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ExternalFileNodeView, {
      stopEvent: fileControlStopEvent,
    });
  },
});
