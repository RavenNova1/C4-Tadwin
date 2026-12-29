import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import {
  Link2,
  Columns2,
  Folder as FolderIcon,
  Clock,
  Tag,
  ExternalLink,
  Timer,
} from 'lucide-react';
import {
  useEditorWorkspace,
  masalaQuickPeekCache,
  MasalaLinkTargetAnchor,
  scheduleMasalaTargetJump,
} from './EditorWorkspaceContext';
import { extractBlockContextPreview } from '../../utils/sectionTransclusionHelpers';
import { vaultService } from '../../services/vaultService';
import { Masala } from '../../types';
import {
  buildYouTubeUrlWithTimestamp,
  formatMediaTimestamp,
  mediaPlayerRegistry,
} from '../../utils/timestampHelpers';
import { fileApi } from '../../services/fileApi';

function extractWordsExcerpt(text: string, maxWords = 150): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const words = clean.split(' ');
  if (words.length <= maxWords) return clean;
  return words.slice(0, maxWords).join(' ') + '…';
}

function formatArabicShortDate(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('ar-SA', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

const MasalaLinkView: React.FC<any> = ({ node }) => {
  const { masail, folders, onOpenMasala, onOpenInNewTab, onOpenInSplitView } = useEditorWorkspace();
  const masalaId: string = node.attrs?.masalaId || '';
  const fallbackTitle: string = node.attrs?.title || 'مسألة';
  const targetKind: string = node.attrs?.targetKind || '';
  const targetLabel: string = node.attrs?.targetLabel || '';
  const targetBlockIndex: number | null =
    typeof node.attrs?.targetBlockIndex === 'number' ? node.attrs.targetBlockIndex : null;
  const targetBlockText: string = node.attrs?.targetBlockText || '';
  const targetToggleId: string = node.attrs?.targetToggleId || '';
  const targetCommentId: string = node.attrs?.targetCommentId || '';
  const hasLineTarget = Boolean(
    targetCommentId ||
      targetToggleId ||
      targetLabel ||
      targetBlockText ||
      (typeof targetBlockIndex === 'number' && targetBlockIndex >= 0)
  );
  const targetAnchor: MasalaLinkTargetAnchor | null = hasLineTarget
    ? {
        targetKind: (targetKind as MasalaLinkTargetAnchor['targetKind']) || 'block',
        targetLabel,
        targetBlockIndex,
        targetBlockText,
        targetToggleId,
        targetCommentId,
      }
    : null;

  const liveMasala = masail.find((m) => m.id === masalaId);
  const displayTitle = liveMasala?.title || fallbackTitle;
  const isUnavailable = Boolean(liveMasala && (liveMasala.isDeleted || liveMasala.isArchived));

  const chipRef = useRef<HTMLSpanElement>(null);
  const [hoverOpen, setHoverOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; rectHeight: number }>({
    top: 0,
    left: 0,
    rectHeight: 24,
  });
  const [previewMasala, setPreviewMasala] = useState<Masala | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearTimers = () => {
    if (openTimerRef.current) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => clearTimers();
  }, []);

  const openHoverCard = () => {
    clearTimers();
    openTimerRef.current = window.setTimeout(async () => {
      if (!chipRef.current) return;
      const rect = chipRef.current.getBoundingClientRect();
      setCoords({ top: rect.bottom + 8, left: rect.left, rectHeight: rect.height || 24 });
      setHoverOpen(true);

      if (masalaId) {
        const cached = masalaQuickPeekCache.get(masalaId);
        if (cached && (!hasLineTarget || cached.content)) {
          setPreviewMasala(cached);
        } else if (liveMasala && !liveMasala.isSummary && (liveMasala.content || (!hasLineTarget && liveMasala.plainText))) {
          masalaQuickPeekCache.set(masalaId, liveMasala);
          setPreviewMasala(liveMasala);
        } else {
          try {
            const full = await vaultService.getMasala(masalaId);
            if (full) {
              masalaQuickPeekCache.set(masalaId, full);
              setPreviewMasala(full);
            }
          } catch {
            // Fall back to summary
          }
        }
      }
    }, 190);
  };

  const scheduleClose = () => {
    clearTimers();
    closeTimerRef.current = window.setTimeout(() => {
      setHoverOpen(false);
      setPreviewMasala(null);
    }, 220);
  };

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!masalaId) return;
    setHoverOpen(false);
    scheduleMasalaTargetJump(masalaId, targetAnchor);
    if ((e.ctrlKey || e.metaKey) && onOpenInNewTab) {
      onOpenInNewTab(masalaId);
    } else if (onOpenMasala) {
      onOpenMasala(masalaId);
    }
  };

  const detail = previewMasala || liveMasala;
  const folder = detail?.folderId ? folders.find((f) => f.id === detail.folderId) : undefined;
  const blockContext =
    hasLineTarget && detail?.content
      ? extractBlockContextPreview(detail.content, {
          targetKind,
          targetLabel,
          targetBlockIndex: targetBlockIndex ?? undefined,
          targetBlockText,
          targetToggleId,
          targetCommentId,
        })
      : null;
  const excerpt = extractWordsExcerpt(detail?.plainText || detail?.snippet || '', 150);
  const editedAt = formatArabicShortDate(detail?.lastEditedAt || detail?.updatedAt);

  const cardWidth = 360;
  const estimatedCardHeight = 295;
  const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
  const safeLeft = Math.min(Math.max(14, coords.left - cardWidth / 2 + 40), viewportW - cardWidth - 14);
  const safeTop =
    coords.top + estimatedCardHeight > viewportH - 16
      ? Math.max(14, coords.top - coords.rectHeight - estimatedCardHeight - 16)
      : coords.top;

  return (
    <NodeViewWrapper as="span" className="inline align-baseline">
      <span
        ref={chipRef}
        data-testid={`masala-link-chip-${masalaId}`}
        role="button"
        tabIndex={0}
        aria-label={
          hasLineTarget
            ? `${displayTitle} - ${targetLabel || targetBlockText}`
            : `${displayTitle} — انقر للفتح`
        }
        onClick={handleClick}
        onMouseEnter={openHoverCard}
        onMouseLeave={scheduleClose}
        className={`inline-flex items-center gap-1 px-2 py-[1px] mx-[2px] rounded-md text-[0.91em] font-semibold cursor-pointer select-none transition-colors border align-baseline leading-snug ${
          isUnavailable
            ? 'bg-stone-100 text-stone-500 border-stone-200 line-through'
            : 'bg-[#F4F8F7]/90 text-[#115E59] border-[#CFE3DF] hover:bg-[#E7F3F1] hover:border-[#99C8BF]'
        }`}
      >
        <Link2 className="w-3 h-3 text-teal-700/80 shrink-0 inline-block" />
        <span>{displayTitle}</span>
        {hasLineTarget && (blockContext?.matchedLine || targetLabel || targetBlockText) && (
          <>
            <span className="text-stone-400 text-[0.85em]" aria-hidden="true">
              ‹
            </span>
            <span className="text-[0.87em] font-semibold text-[#6E3B1B] max-w-[170px] truncate">
              {targetToggleId && blockContext?.matchedLine
                ? blockContext.matchedLine
                : targetLabel || targetBlockText}
            </span>
          </>
        )}
      </span>

      {hoverOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            dir="rtl"
            data-testid="masala-link-hover-card"
            onMouseEnter={clearTimers}
            onMouseLeave={scheduleClose}
            style={{
              position: 'fixed',
              top: `${safeTop}px`,
              left: `${safeLeft}px`,
              width: `${cardWidth}px`,
              zIndex: 9998,
            }}
            className="bg-white border border-stone-200/95 rounded-xl shadow-[0_14px_36px_rgba(28,25,23,0.16)] overflow-hidden text-right"
          >
            {/* Header */}
            <div className="px-3.5 py-2.5 bg-stone-50/95 border-b border-stone-200/75 flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-extrabold text-stone-900 leading-snug line-clamp-2">
                  {displayTitle}
                </div>
                <div className="flex items-center flex-wrap gap-1.5 mt-1.5">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-stone-200/80 text-[10.5px] font-medium text-stone-600">
                    <FolderIcon
                      className="w-2.5 h-2.5 shrink-0"
                      style={folder?.color ? { color: folder.color } : undefined}
                    />
                    <span>{folder?.name || 'غير مصنف'}</span>
                  </span>
                  {hasLineTarget && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50/90 border border-amber-200/80 text-[10.5px] font-semibold text-amber-800 max-w-[175px] truncate">
                      <span>{targetKind === 'section' ? '#' : '¶'}</span>
                      <span className="truncate">
                        {blockContext?.sectionTitle || targetLabel || 'سطر محدد'}
                      </span>
                    </span>
                  )}
                  {editedAt && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-stone-400">
                      <Clock className="w-2.5 h-2.5" />
                      <span>{editedAt}</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {onOpenInSplitView && masalaId && (
                  <button
                    type="button"
                    data-testid="hover-card-split-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHoverOpen(false);
                      scheduleMasalaTargetJump(masalaId, targetAnchor);
                      onOpenInSplitView(masalaId);
                    }}
                    title="فتح في العرض المنقسم"
                    className="p-1.5 rounded-lg bg-white border border-stone-200/90 text-stone-600 hover:text-teal-700 hover:border-teal-300 hover:bg-teal-50/60 transition-colors cursor-pointer"
                  >
                    <Columns2 className="w-3.5 h-3.5" />
                  </button>
                )}
                {onOpenInNewTab && masalaId && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHoverOpen(false);
                      scheduleMasalaTargetJump(masalaId, targetAnchor);
                      onOpenInNewTab(masalaId);
                    }}
                    title="فتح في تبويب جديد"
                    className="p-1.5 rounded-lg bg-white border border-stone-200/90 text-stone-600 hover:text-amber-700 hover:border-amber-300 hover:bg-amber-50/60 transition-colors cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Tags */}
            {detail?.tags && detail.tags.length > 0 && (
              <div className="px-3.5 pt-2 flex items-center flex-wrap gap-1">
                {detail.tags.slice(0, 5).map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50/80 text-amber-800 border border-amber-200/60 text-[10px] font-semibold"
                  >
                    <Tag className="w-2.5 h-2.5" />
                    <span>{tag}</span>
                  </span>
                ))}
              </div>
            )}

            {/* Targeted Line / Block Context or Document Body Excerpt */}
            <div className="px-3.5 py-2.5 max-h-[180px] overflow-y-auto space-y-1.5">
              {blockContext ? (
                <>
                  {blockContext.beforeLine && (
                    <p className="text-[11.5px] text-stone-400 leading-relaxed line-clamp-2">
                      {blockContext.beforeLine}
                    </p>
                  )}
                  <div
                    data-testid="hover-card-targeted-line"
                    className="px-2.5 py-1.5 rounded-lg bg-amber-50/85 border-r-2 border-amber-500 text-[12.5px] font-medium text-stone-900 leading-relaxed"
                  >
                    {blockContext.matchedLine}
                  </div>
                  {blockContext.afterLine && (
                    <p className="text-[11.5px] text-stone-400 leading-relaxed line-clamp-2">
                      {blockContext.afterLine}
                    </p>
                  )}
                </>
              ) : excerpt ? (
                <p className="text-[12.5px] text-stone-700 leading-relaxed whitespace-pre-line">
                  {excerpt}
                </p>
              ) : (
                <p className="text-[11.5px] text-stone-400 italic">لا يوجد نص معاينة متاح.</p>
              )}
            </div>

            {/* Subtle Footer Hint (replaces colliding OS native chip tooltip) */}
            <div className="px-3.5 py-1.5 bg-stone-50/80 border-t border-stone-100 flex items-center justify-between text-[10px] text-stone-400">
              <span>
                {hasLineTarget ? 'انقر للانتقال إلى هذا السطر' : 'انقر لفتح المسألة'}
              </span>
              <span dir="ltr" className="font-mono text-[9.5px] text-stone-400/90">
                Ctrl+Click ↗
              </span>
            </div>
          </div>,
          document.body
        )}
    </NodeViewWrapper>
  );
};

export const MasalaLink = Node.create({
  name: 'masalaLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      masalaId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-masala-id') || '',
        renderHTML: (attrs) => ({ 'data-masala-id': attrs.masalaId || '' }),
      },
      title: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-masala-title') || el.textContent || '',
        renderHTML: (attrs) => ({ 'data-masala-title': attrs.title || '' }),
      },
      targetKind: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-target-kind') || '',
        renderHTML: (attrs) => (attrs.targetKind ? { 'data-target-kind': attrs.targetKind } : {}),
      },
      targetLabel: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-target-label') || '',
        renderHTML: (attrs) => (attrs.targetLabel ? { 'data-target-label': attrs.targetLabel } : {}),
      },
      targetBlockIndex: {
        default: null,
        parseHTML: (el) => {
          const raw = el.getAttribute('data-target-block-index');
          if (raw === null || raw === '') return null;
          const n = Number(raw);
          return Number.isFinite(n) ? n : null;
        },
        renderHTML: (attrs) =>
          typeof attrs.targetBlockIndex === 'number'
            ? { 'data-target-block-index': String(attrs.targetBlockIndex) }
            : {},
      },
      targetBlockText: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-target-block-text') || '',
        renderHTML: (attrs) =>
          attrs.targetBlockText ? { 'data-target-block-text': attrs.targetBlockText } : {},
      },
      targetToggleId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-target-toggle-id') || '',
        renderHTML: (attrs) =>
          attrs.targetToggleId ? { 'data-target-toggle-id': attrs.targetToggleId } : {},
      },
      targetCommentId: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-target-comment-id') || '',
        renderHTML: (attrs) =>
          attrs.targetCommentId ? { 'data-target-comment-id': attrs.targetCommentId } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-masala-link]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    const label = node.attrs.targetLabel ? ` ◂ ${node.attrs.targetLabel}` : '';
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-masala-link': 'true' }),
      `[[${node.attrs.title || ''}${label}]]`,
    ];
  },

  renderText({ node }) {
    const label = node.attrs.targetLabel ? `#${node.attrs.targetLabel}` : '';
    return `[[${node.attrs.title || ''}${label}]]`;
  },

  addNodeView() {
    return ReactNodeViewRenderer(MasalaLinkView);
  },
});

const MediaTimestampView: React.FC<any> = ({ node }) => {
  const { paneId } = useEditorWorkspace();
  const chipRef = useRef<HTMLButtonElement>(null);
  const [pulsing, setPulsing] = useState(false);

  const seconds = typeof node.attrs?.seconds === 'number' ? node.attrs.seconds : 0;
  const label = node.attrs?.label || formatMediaTimestamp(seconds);
  const mediaSrc: string = node.attrs?.mediaSrc || '';
  const mediaTitle: string = node.attrs?.mediaTitle || '';

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const found = mediaPlayerRegistry.seekAndPlay(paneId, seconds, mediaSrc || undefined, chipRef.current);
    // If no embedded player matched and this chip links to YouTube, open straight in Chrome at &t=XXXXs!
    if (!found && mediaSrc) {
      const ytUrl = buildYouTubeUrlWithTimestamp(mediaSrc, seconds);
      if (ytUrl) {
        void fileApi.openExternalUrl(ytUrl);
      }
    }
    setPulsing(true);
    window.setTimeout(() => setPulsing(false), found || mediaSrc ? 700 : 350);
  };

  return (
    <NodeViewWrapper as="span" className="inline align-baseline">
      <button
        ref={chipRef}
        type="button"
        dir="ltr"
        data-testid={`media-timestamp-chip-${label}`}
        onClick={handleClick}
        title={
          mediaTitle
            ? `الانتقال إلى ${label} في «${mediaTitle}»`
            : `الانتقال والتشغيل عند ${label}`
        }
        className={`inline-flex items-center gap-1 px-1.5 py-[1px] mx-[2px] rounded-md font-mono text-[0.84em] font-bold cursor-pointer select-none transition-all border align-baseline leading-snug ${
          pulsing
            ? 'bg-[#8A4A1F] text-[#FFFBF4] border-[#703B17] scale-105'
            : 'bg-[#F5EBD6]/90 text-[#7A4416] border-[#D4B98A]/85 hover:bg-[#ECE0C4] hover:border-[#BE995E]'
        }`}
      >
        <Timer className="w-3 h-3 shrink-0 opacity-85" />
        <span>{label}</span>
        {mediaTitle && (
          <span
            dir="rtl"
            className={`font-sans text-[0.88em] font-semibold max-w-[96px] truncate border-r pr-1 mr-0.5 ${
              pulsing
                ? 'text-[#FCEFD9] border-[#B88052]/60'
                : 'text-[#6A4A2E]/85 border-[#D4B98A]/75'
            }`}
          >
            {mediaTitle}
          </span>
        )}
      </button>
    </NodeViewWrapper>
  );
};

export const MediaTimestamp = Node.create({
  name: 'mediaTimestamp',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      seconds: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute('data-seconds') || 0),
        renderHTML: (attrs) => ({ 'data-seconds': String(attrs.seconds ?? 0) }),
      },
      label: {
        default: '00:00',
        parseHTML: (el) => el.getAttribute('data-label') || '00:00',
        renderHTML: (attrs) => ({ 'data-label': attrs.label || '00:00' }),
      },
      mediaSrc: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-media-src') || '',
        renderHTML: (attrs) => (attrs.mediaSrc ? { 'data-media-src': attrs.mediaSrc } : {}),
      },
      mediaTitle: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-media-title') || '',
        renderHTML: (attrs) => (attrs.mediaTitle ? { 'data-media-title': attrs.mediaTitle } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-media-timestamp]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      'span',
      mergeAttributes(HTMLAttributes, { 'data-media-timestamp': 'true' }),
      `[${node.attrs.label || '00:00'}]`,
    ];
  },

  renderText({ node }) {
    return `[${node.attrs.label || '00:00'}]`;
  },

  addNodeView() {
    return ReactNodeViewRenderer(MediaTimestampView);
  },
});
