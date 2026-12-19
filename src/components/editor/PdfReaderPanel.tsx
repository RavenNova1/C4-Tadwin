import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Maximize2,
  Minimize2,
  ExternalLink,
  FolderOpen,
  BookmarkPlus,
  Bookmark,
  Columns2,
  FileText,
  Check,
  Sun,
  Moon,
  BookOpen,
  Quote,
} from 'lucide-react';
import {
  buildPdfStreamUrl,
  ExternalFileBookmark,
  formatPdfCitationText,
  parsePdfPageInput,
} from '../../utils/externalFileHelpers';
import { fileApi } from '../../services/fileApi';

export interface PdfReaderState {
  filePath: string;
  displayName: string;
  page: number;
  pdfPageCount?: number | null;
  mode: 'split' | 'modal';
  nodePos?: number;
  bookmarks?: ExternalFileBookmark[];
}

type PdfTone = 'light' | 'sepia' | 'dark';

const SPLIT_WIDTH_STORAGE_KEY = 'aljami_pdf_split_width_pct_v1';
const PDF_TONE_STORAGE_KEY = 'aljami_pdf_reader_tone_v1';

interface PdfReaderPanelProps {
  reader: PdfReaderState;
  onClose: () => void;
  onChangeMode: (nextMode: 'split' | 'modal') => void;
  onChangePage: (nextPage: number) => void;
  onSaveBookmark?: (page: number, label: string) => void;
  onInsertCitation?: (citationText: string) => void;
}

export const PdfReaderPanel: React.FC<PdfReaderPanelProps> = ({
  reader,
  onClose,
  onChangeMode,
  onChangePage,
  onSaveBookmark,
  onInsertCitation,
}) => {
  // Maintain an explicit navigation state ONLY for initial open or user clicking a saved bookmark,
  // so toggling Split<->Modal, changing paper tone, resizing, or citing NEVER reloads the iframe.
  const [navState, setNavState] = useState<{ filePath: string; page: number; nonce: number }>(() => ({
    filePath: reader.filePath,
    page: reader.page || 1,
    nonce: 0,
  }));

  useEffect(() => {
    setNavState((prev) => {
      if (prev.filePath !== reader.filePath) {
        return { filePath: reader.filePath, page: reader.page || 1, nonce: prev.nonce + 1 };
      }
      if (prev.page !== reader.page && reader.page >= 1) {
        return { filePath: reader.filePath, page: reader.page, nonce: prev.nonce + 1 };
      }
      return prev;
    });
  }, [reader.filePath, reader.page]);

  const [tone, setTone] = useState<PdfTone>(() => {
    try {
      const saved = window.localStorage.getItem(PDF_TONE_STORAGE_KEY);
      if (saved === 'sepia' || saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore
    }
    return 'light';
  });

  const [splitWidthPct, setSplitWidthPct] = useState<number>(() => {
    try {
      const v = Number(window.localStorage.getItem(SPLIT_WIDTH_STORAGE_KEY));
      if (Number.isFinite(v) && v >= 28 && v <= 72) return v;
    } catch {
      // ignore
    }
    return 46;
  });

  const [isResizing, setIsResizing] = useState(false);
  const [showBookmarkForm, setShowBookmarkForm] = useState(false);
  const [bmPageInput, setBmPageInput] = useState(String(reader.page || 1));
  const [bookmarkLabel, setBookmarkLabel] = useState('');
  const [showBookmarksMenu, setShowBookmarksMenu] = useState(false);
  const [noticeBadge, setNoticeBadge] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const splitPanelRef = useRef<HTMLDivElement>(null);
  const bookmarksMenuRef = useRef<HTMLDivElement>(null);

  const flashNotice = (msg: string) => {
    setNoticeBadge(msg);
    setTimeout(() => setNoticeBadge((cur) => (cur === msg ? null : cur)), 1700);
  };

  useEffect(() => {
    try {
      window.localStorage.setItem(PDF_TONE_STORAGE_KEY, tone);
    } catch {
      // ignore
    }
  }, [tone]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showBookmarksMenu) {
        e.preventDefault();
        setShowBookmarksMenu(false);
        return;
      }
      if (reader.mode === 'modal') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [reader.mode, showBookmarksMenu, onClose]);

  useEffect(() => {
    if (!showBookmarksMenu) return;
    const onOutside = (e: MouseEvent) => {
      if (bookmarksMenuRef.current && !bookmarksMenuRef.current.contains(e.target as globalThis.Node)) {
        setShowBookmarksMenu(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [showBookmarksMenu]);

  const handleStartResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitPanelRef.current?.parentElement;
    if (!container) return;
    setIsResizing(true);

    const onMove = (moveEvt: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const fromLeft = moveEvt.clientX - rect.left;
      const pct = Math.max(28, Math.min(72, (fromLeft / rect.width) * 100));
      setSplitWidthPct(Math.round(pct * 10) / 10);
    };

    const onUp = () => {
      setIsResizing(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setSplitWidthPct((latest) => {
        try {
          window.localStorage.setItem(SPLIT_WIDTH_STORAGE_KEY, String(latest));
        } catch {
          // ignore
        }
        return latest;
      });
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const handleJumpBookmark = (pageNum: number) => {
    const clamped =
      reader.pdfPageCount && reader.pdfPageCount > 0
        ? Math.max(1, Math.min(reader.pdfPageCount, pageNum))
        : Math.max(1, pageNum);
    onChangePage(clamped);
    setNavState((prev) => ({
      filePath: reader.filePath,
      page: clamped,
      nonce: prev.nonce + 1,
    }));
  };

  const handleSaveBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveBookmark) return;
    const targetPage = parsePdfPageInput(bmPageInput, reader.pdfPageCount) || 1;
    const cleanLabel = bookmarkLabel.trim() || `صفحة ${targetPage}`;
    onSaveBookmark(targetPage, cleanLabel);
    setBookmarkLabel('');
    setShowBookmarkForm(false);
    flashNotice(`حُفظت ص ${targetPage}`);
  };

  const handleCiteBook = async () => {
    const citation = formatPdfCitationText(reader.displayName);
    if (onInsertCitation) {
      onInsertCitation(citation);
      flashNotice('أُدرجت الإحالة');
      return;
    }
    try {
      await navigator.clipboard.writeText(citation);
      flashNotice('نُسخت الإحالة');
    } catch {
      // ignore
    }
  };

  const handleOpenExternal = async () => {
    setActionError(null);
    try {
      await fileApi.openExternal(reader.filePath, navState.page);
    } catch (err: any) {
      setActionError(err?.message || 'تعذر فتح الملف خارجياً');
    }
  };

  const handleReveal = async () => {
    setActionError(null);
    try {
      await fileApi.revealInExplorer(reader.filePath);
    } catch (err: any) {
      setActionError(err?.message || 'تعذر فتح المجلد');
    }
  };

  const cycleTone = () => {
    setTone((cur) => (cur === 'light' ? 'sepia' : cur === 'sepia' ? 'dark' : 'light'));
  };

  // Chromium PDFium ignores pure hash-only updates when already loaded; appending an explicit nav nonce
  // ONLY when jumping via bookmarks guarantees bookmark clicks scroll accurately, while Split/Modal/Tone
  // NEVER change iframe key or src at all!
  const streamUrl = useMemo(() => {
    const base = buildPdfStreamUrl(navState.filePath);
    const joinChar = base.includes('?') ? '&' : '?';
    const withNonce = `${base}${joinChar}nav=${navState.nonce}`;
    return navState.page >= 1 ? `${withNonce}#page=${navState.page}&toolbar=1` : `${withNonce}#toolbar=1`;
  }, [navState.filePath, navState.page, navState.nonce]);

  const toneFilterClass =
    tone === 'dark'
      ? 'invert-[0.89] hue-rotate-180 contrast-[1.04]'
      : tone === 'sepia'
      ? 'sepia-[0.26] brightness-[0.97] contrast-[1.02]'
      : '';

  const isModal = reader.mode === 'modal';
  const bookmarks = reader.bookmarks || [];

  return (
    <div
      ref={splitPanelRef}
      role={isModal ? 'dialog' : undefined}
      aria-modal={isModal ? true : undefined}
      style={isModal ? undefined : { width: `${splitWidthPct}%` }}
      onClick={
        isModal
          ? (e) => {
              if (e.target === e.currentTarget) onClose();
            }
          : undefined
      }
      className={
        isModal
          ? 'fixed inset-0 z-[120] bg-stone-950/45 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5'
          : 'hidden lg:flex relative min-w-[320px] shrink-0 h-full bg-[#FAF9F6] border-r border-stone-200/80'
      }
    >
      {/* Smooth Vertical Drag Resizer (Split Mode) */}
      {!isModal && (
        <div
          role="separator"
          aria-orientation="vertical"
          title="اسحب لتغيير عرض القارئ (نقر مزدوج للإعادة)"
          onMouseDown={handleStartResize}
          onDoubleClick={() => {
            setSplitWidthPct(46);
            try {
              window.localStorage.setItem(SPLIT_WIDTH_STORAGE_KEY, '46');
            } catch {
              // ignore
            }
          }}
          className="absolute right-0 top-0 bottom-0 w-1.5 -mr-0.5 z-20 cursor-col-resize group flex items-center justify-center hover:bg-amber-400/40 transition-colors"
        >
          <span className="w-0.5 h-10 rounded-full bg-stone-300/75 group-hover:bg-amber-600 transition-colors" />
        </div>
      )}

      <div
        data-testid="pdf-reader-panel"
        dir="rtl"
        className={`flex flex-col bg-[#F6F5F1] text-stone-800 overflow-hidden ${
          isModal
            ? 'w-[94vw] max-w-[1440px] h-[92vh] rounded-2xl border border-stone-200/90 shadow-2xl'
            : 'h-full w-full'
        }`}
      >
        {/* Ultra-Light Calm Header (No duplicated page/zoom boxes fighting Chromium PDFium) */}
        <div className="px-3 py-1.5 bg-[#FAF9F6] border-b border-stone-200/75 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-md bg-rose-50/80 border border-rose-200/60 text-rose-700/90 flex items-center justify-center shrink-0">
              <FileText size={13} />
            </span>
            <span
              className="text-xs font-bold text-stone-800 truncate max-w-[240px]"
              title={reader.filePath}
            >
              {reader.displayName}
            </span>
            {reader.pdfPageCount ? (
              <span className="text-[11px] text-stone-400 font-medium tabular-nums">
                · {reader.pdfPageCount} صفحة
              </span>
            ) : null}
            {noticeBadge && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50/80 border border-emerald-200/70 text-emerald-800 text-[10.5px] font-semibold">
                <Check size={10} />
                <span>{noticeBadge}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 flex-wrap">
            {/* Paper Reading Tone (Zero Reload CSS Filter) */}
            <button
              type="button"
              onClick={cycleTone}
              title="تبديل إضاءة الورق: عادي / دافئ / ليلي"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-medium border transition-colors cursor-pointer ${
                tone === 'dark'
                  ? 'bg-stone-800 border-stone-700 text-amber-200'
                  : tone === 'sepia'
                  ? 'bg-amber-50/80 border-amber-200/80 text-amber-900'
                  : 'bg-white/85 hover:bg-stone-100/70 border-stone-200/75 text-stone-600'
              }`}
            >
              {tone === 'dark' ? (
                <Moon size={12} />
              ) : tone === 'sepia' ? (
                <BookOpen size={12} />
              ) : (
                <Sun size={12} />
              )}
              <span>{tone === 'dark' ? 'ليلي' : tone === 'sepia' ? 'دافئ' : 'عادي'}</span>
            </button>

            {/* Cite Book into Note (Zero Reload) */}
            <button
              type="button"
              onClick={() => void handleCiteBook()}
              title="إدراج إحالة لاسم الكتاب داخل المسألة"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-medium bg-white/85 hover:bg-amber-50/70 border border-stone-200/75 text-stone-700 transition-colors cursor-pointer"
            >
              <Quote size={11} className="text-amber-700/80" />
              <span>إحالة</span>
            </button>

            {/* Saved Bookmarks Dropdown & Add */}
            {(bookmarks.length > 0 || onSaveBookmark) && (
              <div className="relative flex items-center" ref={bookmarksMenuRef}>
                {bookmarks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowBookmarksMenu((v) => !v)}
                    title="العلامات المحفوظة"
                    className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg text-[10.5px] font-medium bg-amber-50/70 hover:bg-amber-100/70 border border-amber-200/70 text-amber-900 cursor-pointer"
                  >
                    <Bookmark size={11} />
                    <span>{bookmarks.length}</span>
                  </button>
                )}
                {onSaveBookmark && (
                  <button
                    type="button"
                    onClick={() => setShowBookmarkForm((v) => !v)}
                    title="إضافة علامة صفحة للبطاقة"
                    className="p-1.5 mr-0.5 rounded-lg bg-white/85 hover:bg-amber-50/70 border border-stone-200/75 text-stone-500 hover:text-amber-800 transition-colors cursor-pointer"
                  >
                    <BookmarkPlus size={12} />
                  </button>
                )}

                {showBookmarksMenu && bookmarks.length > 0 && (
                  <div className="absolute left-0 top-full mt-1.5 z-50 w-60 bg-white border border-stone-200/90 rounded-xl shadow-lg p-1.5 space-y-0.5">
                    <div className="text-[10.5px] font-bold text-stone-400 px-2 py-1">علامات الكتاب</div>
                    {bookmarks.map((bm) => (
                      <button
                        key={bm.id}
                        type="button"
                        onClick={() => {
                          if (bm.page) handleJumpBookmark(bm.page);
                          setShowBookmarksMenu(false);
                        }}
                        className="w-full text-right px-2 py-1.5 rounded-lg hover:bg-amber-50/80 text-xs text-stone-700 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="truncate font-medium">{bm.label}</span>
                        {bm.page ? (
                          <span className="text-[10.5px] font-semibold text-rose-700 shrink-0">
                            ص {bm.page}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Split <-> Fullscreen Modal (Zero Reload!) */}
            <button
              type="button"
              onClick={() => onChangeMode(isModal ? 'split' : 'modal')}
              title={isModal ? 'عرض مجاور للمسألة' : 'توسيع في نافذة'}
              className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 bg-white/85 hover:bg-stone-100/70 border border-stone-200/75 transition-colors cursor-pointer"
            >
              {isModal ? <Columns2 size={12} /> : <Maximize2 size={12} />}
            </button>

            <button
              type="button"
              onClick={() => void handleOpenExternal()}
              title="فتح في البرنامج الافتراضي"
              className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 bg-white/85 hover:bg-stone-100/70 border border-stone-200/75 transition-colors cursor-pointer"
            >
              <ExternalLink size={12} />
            </button>

            <button
              type="button"
              onClick={() => void handleReveal()}
              title="فتح المجلد"
              className="p-1.5 text-stone-500 hover:text-stone-900 bg-white/85 hover:bg-stone-100/70 border border-stone-200/75 rounded-lg transition-colors cursor-pointer"
            >
              <FolderOpen size={12} />
            </button>

            <button
              type="button"
              onClick={onClose}
              title="إغلاق"
              aria-label="إغلاق عارض PDF"
              className="p-1.5 text-stone-400 hover:text-rose-700 hover:bg-rose-50/80 rounded-lg transition-colors cursor-pointer"
            >
              {isModal ? <Minimize2 size={13} /> : <X size={13} />}
            </button>
          </div>
        </div>

        {/* Inline Bookmark Prompt (Zero Reload) */}
        {showBookmarkForm && (
          <form
            onSubmit={handleSaveBookmark}
            className="px-3.5 py-2 bg-amber-50/60 border-b border-amber-200/70 flex items-center gap-2 shrink-0"
          >
            <span className="text-[11px] font-semibold text-amber-900 shrink-0">ص:</span>
            <input
              type="text"
              dir="ltr"
              value={bmPageInput}
              onChange={(e) => setBmPageInput(e.target.value)}
              className="w-12 px-1.5 py-1 text-center text-xs font-mono bg-white border border-amber-200/90 rounded-lg text-stone-800 focus:outline-none focus:border-amber-400"
            />
            <input
              type="text"
              value={bookmarkLabel}
              onChange={(e) => setBookmarkLabel(e.target.value)}
              placeholder="عنوان الموضع..."
              autoFocus
              className="flex-1 bg-white border border-amber-200/90 rounded-lg px-2.5 py-1 text-xs text-stone-800 focus:outline-none focus:border-amber-400"
            />
            <button
              type="submit"
              className="px-2.5 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold cursor-pointer"
            >
              حفظ
            </button>
            <button
              type="button"
              onClick={() => setShowBookmarkForm(false)}
              className="px-2 py-1 text-[11px] text-stone-500 hover:text-stone-800 cursor-pointer"
            >
              إلغاء
            </button>
          </form>
        )}

        {actionError && (
          <div className="px-3.5 py-1.5 bg-rose-50/90 border-b border-rose-200/80 text-rose-800 text-xs flex items-center justify-between shrink-0">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-rose-500 hover:text-rose-800 cursor-pointer"
            >
              <X size={12} />
            </button>
          </div>
        )}

        {/* Native Chromium / Edge PDFium Engine (Razor-sharp Arabic fonts + native page/zoom/search/outline!) */}
        <div className="flex-1 min-h-0 bg-stone-200 relative overflow-hidden">
          {isResizing && <div className="absolute inset-0 z-50 cursor-col-resize" />}
          <iframe
            key={navState.filePath}
            src={streamUrl}
            title={reader.displayName}
            className={`w-full h-full border-0 transition-[filter] duration-150 ${toneFilterClass}`}
          />
        </div>
      </div>
    </div>
  );
};
