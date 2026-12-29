import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  ExternalLink,
  FileText,
  GripVertical,
  MessageSquareText,
  Pencil,
  Pin,
  Plus,
  Search,
  Tag,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatMediaTimestamp,
  parseMediaTimestamp,
} from '../../utils/timestampHelpers';
import {
  CommentBlock,
  MEDIA_COMMENT_COLORS,
  MEDIA_COMMENT_COLOR_KEYS,
  MediaCommentColorKey,
  MediaTimestampNoteItem,
  formatCommentForClipboard,
  formatTimeRangeBadge,
  getCommentColorStyle,
  normalizeArabicFilterText,
  normalizeMediaTimestampNotes,
  parseCommentBlocks,
  parseInlineRichTokens,
  reorderMediaCommentsManually,
} from '../../utils/mediaCommentHelpers';
import {
  CommentRichEditor,
  RichTipTapDocView,
  hasNonEmptyCommentDoc,
} from './CommentRichEditor';

export { normalizeMediaTimestampNotes };
export type { MediaTimestampNoteItem, MediaCommentColorKey };

export interface MediaCommentInsertPayload {
  seconds: number;
  endTime?: number;
  commentTitle?: string;
  commentBody: string;
  commentDoc?: any;
  colorKey?: MediaCommentColorKey;
  asToggle?: boolean;
}

interface MediaTimestampNotesTrayProps {
  notes: MediaTimestampNoteItem[];
  isEditable: boolean;
  mediaTitle: string;
  externalUrl?: string;
  getCurrentTime?: () => number;
  onChangeNotes: (next: MediaTimestampNoteItem[]) => void;
  onJumpToTime: (seconds: number) => void;
  onOpenInBrowser?: (seconds: number) => void;
  onInsertInlineChip?: (seconds: number, label: string, extra?: Omit<MediaCommentInsertPayload, 'seconds' | 'commentBody'>) => void;
  onInsertBatch?: (items: MediaCommentInsertPayload[]) => void;
  /** Programmatically reveal, uncollapse, scroll to, and flash a specific comment card (e.g. from [[ link jump) */
  revealCommentRequest?: { id: string; nonce: number } | null;
}

// =========================================================================
// Safe Zero-XSS Rich Comment Renderer (bold, italic, highlight, colors,
// quotes, bullets, AND real interactive nested collapsible toggles!)
// =========================================================================

const RichInlineLine: React.FC<{ text: string }> = ({ text }) => {
  const tokens = parseInlineRichTokens(text);
  return (
    <>
      {tokens.map((t, i) => {
        if (!t.bold && !t.italic && !t.highlight && !t.color) {
          return <React.Fragment key={i}>{t.text}</React.Fragment>;
        }
        return (
          <span
            key={i}
            style={t.color ? { color: t.color } : undefined}
            className={`${t.bold ? 'font-extrabold' : ''} ${t.italic ? 'italic' : ''} ${
              t.highlight ? 'bg-[#F0DEB2]/85 text-[#2E241B] px-1 rounded' : ''
            }`}
          >
            {t.text}
          </span>
        );
      })}
    </>
  );
};

const NestedCommentToggle: React.FC<{ title: string; blocks: CommentBlock[] }> = ({
  title,
  blocks,
}) => {
  const [open, setOpen] = useState(true);
  return (
    <div className="my-1.5 rounded-lg border border-[#D8CBB4]/85 bg-[#FBF6EC]/75 overflow-hidden">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="w-full px-2.5 py-1.5 flex items-center gap-1.5 text-right text-[12.5px] font-bold text-[#3B2E22] hover:bg-[#EFE5D3]/70 transition-colors cursor-pointer"
      >
        {open ? (
          <ChevronDown size={13} className="text-[#8A4A1F] shrink-0" />
        ) : (
          <ChevronLeft size={13} className="text-[#8C7963] shrink-0" />
        )}
        <span className="truncate">
          <RichInlineLine text={title} />
        </span>
      </button>
      {open && (
        <div className="px-3 py-2 border-t border-[#DFD2BC]/70 space-y-1.5 text-[12.5px]">
          <RichCommentBlocks blocks={blocks} />
        </div>
      )}
    </div>
  );
};

const RichCommentBlocks: React.FC<{ blocks: CommentBlock[] }> = ({ blocks }) => {
  return (
    <>
      {blocks.map((b, idx) => {
        if (b.type === 'paragraph') {
          return (
            <p key={idx} className="m-0 leading-relaxed text-[#33271D] break-words">
              <RichInlineLine text={b.text} />
            </p>
          );
        }
        if (b.type === 'quote') {
          return (
            <blockquote
              key={idx}
              className="m-0 pr-3 py-1 border-r-[2.5px] border-[#B98544]/75 bg-[#F2E7D1]/50 rounded-l-md text-[#524234] space-y-1"
            >
              {b.lines.map((l, li) => (
                <p key={li} className="m-0 leading-relaxed break-words">
                  <RichInlineLine text={l} />
                </p>
              ))}
            </blockquote>
          );
        }
        if (b.type === 'bullets') {
          return (
            <ul key={idx} className="m-0 pr-4 space-y-0.5 list-disc text-[#33271D]">
              {b.items.map((item, ii) => (
                <li key={ii} className="leading-relaxed break-words">
                  <RichInlineLine text={item} />
                </li>
              ))}
            </ul>
          );
        }
        return <NestedCommentToggle key={b.id || idx} title={b.title} blocks={b.blocks} />;
      })}
    </>
  );
};

// =========================================================================
// Main Upgraded Tray Component
// =========================================================================

export const MediaTimestampNotesTray: React.FC<MediaTimestampNotesTrayProps> = ({
  notes,
  isEditable,
  mediaTitle,
  externalUrl,
  getCurrentTime,
  onChangeNotes,
  onJumpToTime,
  onOpenInBrowser,
  onInsertInlineChip,
  onInsertBatch,
  revealCommentRequest = null,
}) => {
  const listWrapRef = useRef<HTMLDivElement | null>(null);
  const lastRevealNonceRef = useRef<number>(0);
  const [flashedCommentId, setFlashedCommentId] = useState<string | null>(null);
  // Composer state (tucked cleanly behind a button when notes already exist)
  const [composerOpen, setComposerOpen] = useState(notes.length === 0);
  const [composerResetNonce, setComposerResetNonce] = useState(0);
  const [timeInput, setTimeInput] = useState('');
  const [endTimeInput, setEndTimeInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [commentInput, setCommentInput] = useState('');
  const [commentDocInput, setCommentDocInput] = useState<any | null>(null);
  const [colorInput, setColorInput] = useState<MediaCommentColorKey>('amber');
  const [tagsInput, setTagsInput] = useState('');
  const [pinnedInput, setPinnedInput] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Inline Edit state (ONLY 1 live CommentRichEditor ever mounted for resting vs editing)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTime, setEditTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editLabel, setEditLabel] = useState('');
  const [editDoc, setEditDoc] = useState<any | null>(null);
  const [editColor, setEditColor] = useState<MediaCommentColorKey>('amber');
  const [editTags, setEditTags] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  // Filter / Search / Sort / Confirm states
  const [searchQ, setSearchQ] = useState('');
  const [filterColor, setFilterColor] = useState<MediaCommentColorKey | 'all'>('all');
  const [filterPinnedOnly, setFilterPinnedOnly] = useState(false);
  const [filterTag, setFilterTag] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'time' | 'manual' | 'pinned' | 'newest'>(() =>
    notes.some((n) => typeof n.order === 'number') ? 'manual' : 'time'
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [dragCommentId, setDragCommentId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; pos: 'before' | 'after' } | null>(null);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) {
      if (n.tags) n.tags.forEach((t) => set.add(t));
    }
    return Array.from(set);
  }, [notes]);

  // Reveal, clear filters, uncollapse, scroll to & flash a specific comment card when jumped to via [[ link
  useEffect(() => {
    if (!revealCommentRequest || !revealCommentRequest.id) return;
    if (lastRevealNonceRef.current === revealCommentRequest.nonce) return;
    lastRevealNonceRef.current = revealCommentRequest.nonce;

    const target = notes.find((n) => n.id === revealCommentRequest.id);
    if (!target) return;

    setSearchQ('');
    setFilterColor('all');
    setFilterPinnedOnly(false);
    setFilterTag('all');

    if (target.collapsed) {
      onChangeNotes(notes.map((n) => (n.id === target.id ? { ...n, collapsed: false } : n)));
    }

    setFlashedCommentId(target.id);
    const t1 = window.setTimeout(() => {
      const el = listWrapRef.current?.querySelector<HTMLElement>(
        `[data-comment-id="${target.id}"]`
      );
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 60);
    const t2 = window.setTimeout(() => {
      setFlashedCommentId((prev) => (prev === target.id ? null : prev));
    }, 2000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [revealCommentRequest, notes, onChangeNotes]);

  const displayedNotes = useMemo(() => {
    const q = normalizeArabicFilterText(searchQ);
    let list = notes.filter((n) => {
      if (filterPinnedOnly && !n.pinned) return false;
      if (filterColor !== 'all' && (n.color || 'amber') !== filterColor) return false;
      if (filterTag !== 'all' && !(n.tags || []).includes(filterTag)) return false;
      if (q) {
        const hay = normalizeArabicFilterText(
          `${n.title || ''} ${n.label} ${(n.tags || []).join(' ')}`
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'manual') {
      list = [...list].sort((a, b) => {
        const ao = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
        const bo = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
        if (ao !== bo) return ao - bo;
        return a.time - b.time;
      });
    } else if (sortBy === 'pinned') {
      list = [...list].sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return a.time - b.time;
      });
    } else if (sortBy === 'newest') {
      list = [...list].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } else {
      list = [...list].sort((a, b) => a.time - b.time);
    }
    return list;
  }, [notes, searchQ, filterColor, filterPinnedOnly, filterTag, sortBy]);

  const anyExpanded = notes.some((n) => !n.collapsed);

  const parseTagList = (raw: string): string[] =>
    Array.from(
      new Set(
        raw
          .split(/[,،\s]+/)
          .map((t) => t.trim().replace(/^#+/, ''))
          .filter(Boolean)
      )
    ).slice(0, 8);

  const handleAdd = () => {
    const rawTime = timeInput.trim();
    let sec: number | null = null;
    if (rawTime) {
      sec = parseMediaTimestamp(rawTime);
      if (sec === null) {
        setErrorMsg('اكتب وقت بداية صحيحاً مثل 1:33:4 أو 01:33:04 أو 45:12');
        return;
      }
    } else if (getCurrentTime) {
      sec = Math.max(0, Math.floor(getCurrentTime() || 0));
    } else {
      sec = 0;
    }

    let endSec: number | undefined;
    if (endTimeInput.trim()) {
      const parsedEnd = parseMediaTimestamp(endTimeInput.trim());
      if (parsedEnd === null || parsedEnd <= sec) {
        setErrorMsg('وقت النهاية يجب أن يكون بصيغة صحيحة وبعد وقت البداية.');
        return;
      }
      endSec = parsedEnd;
    }

    const cleanTitle = titleInput.trim();
    const body = commentInput.trim();
    const hasRichDoc = hasNonEmptyCommentDoc(commentDocInput);
    if (!cleanTitle && !body && !hasRichDoc) {
      setErrorMsg('اكتب عنواناً أو تعليقاً أولاً.');
      return;
    }

    setErrorMsg(null);
    const nextItem: MediaTimestampNoteItem = {
      id: `tn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      time: sec,
      ...(endSec !== undefined ? { endTime: endSec } : {}),
      ...(cleanTitle ? { title: cleanTitle } : {}),
      label: body,
      ...(hasRichDoc ? { doc: commentDocInput } : {}),
      color: colorInput,
      ...(pinnedInput ? { pinned: true } : {}),
      ...(parseTagList(tagsInput).length > 0 ? { tags: parseTagList(tagsInput) } : {}),
      createdAt: Date.now(),
    };

    onChangeNotes([...notes, nextItem].sort((a, b) => a.time - b.time));
    setTimeInput('');
    setEndTimeInput('');
    setTitleInput('');
    setCommentInput('');
    setCommentDocInput(null);
    setComposerResetNonce((n) => n + 1);
    setTagsInput('');
    setPinnedInput(false);
  };

  const startEdit = (item: MediaTimestampNoteItem) => {
    setEditingId(item.id);
    setEditTime(formatMediaTimestamp(item.time));
    setEditEndTime(item.endTime ? formatMediaTimestamp(item.endTime) : '');
    setEditTitle(item.title || '');
    setEditLabel(item.label);
    setEditDoc(null);
    setEditColor(item.color || 'amber');
    setEditTags((item.tags || []).join(' '));
    setEditError(null);
  };

  const saveEdit = () => {
    if (!editingId) return;
    const sec = parseMediaTimestamp(editTime);
    if (sec === null) {
      setEditError('وقت البداية غير صحيح');
      return;
    }
    let endSec: number | undefined;
    if (editEndTime.trim()) {
      const pEnd = parseMediaTimestamp(editEndTime.trim());
      if (pEnd === null || pEnd <= sec) {
        setEditError('وقت النهاية يجب أن يكون بعد البداية');
        return;
      }
      endSec = pEnd;
    }
    const existingItem = notes.find((x) => x.id === editingId);
    const resolvedDoc =
      editDoc !== null
        ? hasNonEmptyCommentDoc(editDoc)
          ? editDoc
          : undefined
        : existingItem?.doc;
    if (!editTitle.trim() && !editLabel.trim() && !hasNonEmptyCommentDoc(resolvedDoc)) {
      setEditError('اكتب عنواناً أو تعليقاً');
      return;
    }

    const next = notes
      .map((n) =>
        n.id === editingId
          ? {
              ...n,
              time: sec,
              endTime: endSec,
              title: editTitle.trim() || undefined,
              label: editLabel,
              doc: resolvedDoc,
              color: editColor,
              tags: parseTagList(editTags).length > 0 ? parseTagList(editTags) : undefined,
            }
          : n
      )
      .sort((a, b) => a.time - b.time);
    onChangeNotes(next);
    setEditingId(null);
    setEditDoc(null);
    setEditError(null);
  };

  const updateNoteField = (id: string, patch: Partial<MediaTimestampNoteItem>) => {
    onChangeNotes(notes.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  };

  const handleCopyText = (id: string, text: string) => {
    try {
      void navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {}
  };

  const handleCollapseAll = (collapsed: boolean) => {
    onChangeNotes(notes.map((n) => ({ ...n, collapsed })));
  };

  const handleInsertNote = (n: MediaTimestampNoteItem, asToggle: boolean) => {
    if (!onInsertInlineChip) return;
    onInsertInlineChip(n.time, n.label, {
      endTime: n.endTime,
      commentTitle: n.title,
      commentDoc: n.doc,
      colorKey: n.color,
      asToggle,
    });
  };

  if (!isEditable && notes.length === 0) return null;

  return (
    <div
      data-embed-interactive="true"
      data-media-interactive="true"
      className="scholarly-media-tray px-4 py-3 border-t space-y-2.5 font-sans"
    >
      {/* Top Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-extrabold text-[#3B2E22]">
          <MessageSquareText size={14} className="text-[#8A4A1F]" />
          <span>التعليقات والفوائد الزمنية</span>
          <span className="px-1.5 py-0.2 rounded-full bg-[#E9DEC9]/90 border border-[#D4C3A6] text-[#6B4A2B] font-mono text-[10.5px] font-bold">
            {notes.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {notes.length > 0 && (
            <button
              type="button"
              onClick={() => handleCollapseAll(anyExpanded)}
              title={anyExpanded ? 'طي جميع التعليقات' : 'توسيع جميع التعليقات'}
              className="h-7 px-2 rounded-lg bg-[#FDF9F1]/80 hover:bg-[#EFE5D3] border border-[#D8CBB4]/85 text-[#574534] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              {anyExpanded ? <ChevronsDownUp size={12} /> : <ChevronsUpDown size={12} />}
              <span>{anyExpanded ? 'طي الكل' : 'توسيع الكل'}</span>
            </button>
          )}

          {notes.length > 0 && (
            <button
              type="button"
              onClick={() =>
                handleCopyText(
                  '__all__',
                  displayedNotes.map((n) => formatCommentForClipboard(n, mediaTitle)).join('\n\n---\n\n')
                )
              }
              className="h-7 px-2 rounded-lg bg-[#FDF9F1]/80 hover:bg-[#EFE5D3] border border-[#D8CBB4]/85 text-[#574534] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              {copiedId === '__all__' ? <Check size={12} className="text-[#3E7458]" /> : <Copy size={12} />}
              <span>{copiedId === '__all__' ? 'تم النسخ' : 'نسخ الكل'}</span>
            </button>
          )}

          {isEditable && (onInsertBatch || onInsertInlineChip) && displayedNotes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (onInsertBatch) {
                  onInsertBatch(
                    displayedNotes.map((n) => ({
                      seconds: n.time,
                      endTime: n.endTime,
                      commentTitle: n.title,
                      commentBody: n.label,
                      commentDoc: n.doc,
                      colorKey: n.color,
                      asToggle: true,
                    }))
                  );
                } else {
                  displayedNotes.forEach((n) => handleInsertNote(n, true));
                }
              }}
              title="إدراج جميع التعليقات الظاهرة داخل المحرر كطيات مستقلة أسفل الفيديو"
              className="h-7 px-2.5 rounded-lg bg-[#F5EBD6]/85 hover:bg-[#EBDCB9] border border-[#D4B98A]/85 text-[#6F3E13] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <FileText size={12} />
              <span>إدراج الكل كطيات</span>
            </button>
          )}

          {isEditable && (
            <button
              type="button"
              onClick={() => setComposerOpen((v) => !v)}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors border ${
                composerOpen
                  ? 'bg-[#E9DEC9] hover:bg-[#DFD0B5] border-[#CEBD9F] text-[#4E3D2D]'
                  : 'bg-[#8A4A1F] hover:bg-[#703B17] border-[#763E18] text-[#FFFBF4]'
              }`}
            >
              {composerOpen ? <X size={12} /> : <Plus size={12} />}
              <span>{composerOpen ? 'إخفاء' : 'تعليق جديد'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Warm Parchment Rich Composer */}
      {isEditable && composerOpen && (
        <div
          className={`p-3 rounded-xl border shadow-2xs space-y-2 ${MEDIA_COMMENT_COLORS[colorInput].cardBg} ${MEDIA_COMMENT_COLORS[colorInput].border} ${MEDIA_COMMENT_COLORS[colorInput].accentBar}`}
        >
          {/* Row 1: Start / End Time + Title + Pin */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1">
              <Timer size={13} className="text-[#8A4A1F] shrink-0" />
              <input
                type="text"
                dir="ltr"
                value={timeInput}
                onChange={(e) => {
                  setTimeInput(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder={getCurrentTime ? formatMediaTimestamp(getCurrentTime() || 0) : '1:33:04'}
                title="وقت البداية (مثال: 1:33:4 أو 45:12)"
                className="w-[86px] h-7.5 bg-[#FDFBF6]/95 border border-[#D8CBB4] rounded-lg px-2 text-[11.5px] font-mono font-bold text-[#2E241B] placeholder:text-[#9C8972] focus:outline-none focus:border-[#B47032] text-center"
              />
              <span className="text-[11px] text-[#9E8B73]">–</span>
              <input
                type="text"
                dir="ltr"
                value={endTimeInput}
                onChange={(e) => setEndTimeInput(e.target.value)}
                placeholder="نهاية اختيارية"
                title="وقت النهاية (اختياري لعمل نطاق زمني)"
                className="w-[88px] h-7.5 bg-[#FDFBF6]/95 border border-[#D8CBB4] rounded-lg px-2 text-[11px] font-mono text-[#3E3024] placeholder:text-[#9C8972] focus:outline-none focus:border-[#B47032] text-center"
              />
            </div>

            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="عنوان مختصر للفائدة (يظهر عند طي التعليق)..."
              className="flex-1 min-w-[160px] h-7.5 bg-[#FDFBF6]/95 border border-[#D8CBB4] rounded-lg px-2.5 text-xs font-bold text-[#2E241B] placeholder:text-[#9C8972] placeholder:font-normal focus:outline-none focus:border-[#B47032]"
            />

            <button
              type="button"
              onClick={() => setPinnedInput((p) => !p)}
              title="تثبيت التعليق كمهم"
              className={`h-7.5 px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                pinnedInput
                  ? 'bg-[#A6651D] border-[#8A5013] text-[#FFFBF4]'
                  : 'bg-[#FDFBF6]/90 border-[#D8CBB4] text-[#6B5946] hover:bg-[#F3E5CA]'
              }`}
            >
              <Pin size={12} />
            </button>
          </div>

          {/* Row 2: Muted Scholarly Ink Color Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {MEDIA_COMMENT_COLOR_KEYS.map((ck) => {
                const st = MEDIA_COMMENT_COLORS[ck];
                const active = colorInput === ck;
                return (
                  <button
                    key={ck}
                    type="button"
                    onClick={() => setColorInput(ck)}
                    title={st.label}
                    className={`h-6 px-2 rounded-full border text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition ${
                      active
                        ? `${st.badgeBg} ${st.badgeBorder} ${st.badgeText} ring-1 ring-offset-1 ring-[#A68E6C]`
                        : 'bg-[#FDFBF6]/75 border-[#DDD0BA] text-[#75624E] hover:text-[#33271D]'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                    <span>{st.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="inline-flex items-center gap-1">
              <Tag size={11} className="text-[#8E7B64]" />
              <input
                type="text"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                placeholder="وسوم (كفر توحيد)"
                className="w-[130px] h-6 bg-[#FDFBF6]/90 border border-[#D8CBB4] rounded-md px-2 text-[10.5px] text-[#3B2E22] placeholder:text-[#9C8972] focus:outline-none focus:border-[#B47032]"
              />
            </div>
          </div>

          {/* Row 3: Embedded Mini TipTap Editor (toggles, [[ masala links, [url], colors, checklists) */}
          <CommentRichEditor
            key="comment-composer"
            resetNonce={composerResetNonce}
            minHeightPx={88}
            placeholder="اكتب تعليقك... (اكتب .toggle أو / لإدراج طية، و [[ لربط مسألة، و [نص](رابط) لزر رابط)"
            onChange={({ doc, plainText }) => {
              setCommentDocInput(doc);
              setCommentInput(plainText);
              if (errorMsg) setErrorMsg(null);
            }}
            onCtrlEnter={handleAdd}
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10.5px] text-[#7D6A56]">
              {externalUrl ? 'النقر على التوقيت يفتحه في المتصفح • ' : ''}.toggle للطيات • [[ لربط مسألة • Ctrl+Enter للحفظ
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {onInsertInlineChip && (commentInput.trim() || titleInput.trim() || hasNonEmptyCommentDoc(commentDocInput)) && (
                <button
                  type="button"
                  onClick={() => {
                    const rawTime = timeInput.trim();
                    const sec = rawTime
                      ? parseMediaTimestamp(rawTime)
                      : getCurrentTime
                        ? Math.max(0, Math.floor(getCurrentTime() || 0))
                        : 0;
                    if (sec === null) {
                      setErrorMsg('وقت غير صحيح');
                      return;
                    }
                    const endP = endTimeInput.trim() ? parseMediaTimestamp(endTimeInput.trim()) : null;
                    onInsertInlineChip(sec, commentInput.trim(), {
                      endTime: endP && endP > sec ? endP : undefined,
                      commentTitle: titleInput.trim() || undefined,
                      commentDoc: hasNonEmptyCommentDoc(commentDocInput) ? commentDocInput : undefined,
                      colorKey: colorInput,
                      asToggle: true,
                    });
                    setTimeInput('');
                    setEndTimeInput('');
                    setTitleInput('');
                    setCommentInput('');
                    setCommentDocInput(null);
                    setComposerResetNonce((n) => n + 1);
                    setTagsInput('');
                  }}
                  className="h-8 px-3 rounded-lg bg-[#F5EBD6] hover:bg-[#EBDCB9] border border-[#D4B98A] text-[#6F3E13] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <FileText size={12} />
                  <span>إدراج مباشر كطية</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleAdd}
                className="h-8 px-4 rounded-lg bg-[#8A4A1F] hover:bg-[#703B17] border border-[#763E18] text-[#FFFBF4] text-[11.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <Plus size={13} />
                <span>حفظ التعليق</span>
              </button>
            </div>
          </div>

          {errorMsg && <div className="text-[11px] font-bold text-[#8E3535]">{errorMsg}</div>}
        </div>
      )}

      {/* Search / Filter / Sort Bar (shown when >= 2 comments) */}
      {notes.length >= 2 && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-[#FAF4E8]/75 border border-[#DDD0BA]/85">
          <div className="relative flex-1 min-w-[140px]">
            <Search size={12} className="absolute right-2.5 top-2 text-[#94806A]" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="بحث في التعليقات..."
              className="w-full h-7 pr-7 pl-2 rounded-lg bg-[#FDFBF6]/90 border border-[#D8CBB4]/85 text-[11.5px] text-[#2E241B] placeholder:text-[#9C8972] focus:outline-none focus:border-[#B47032]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setFilterPinnedOnly((v) => !v)}
              title="المثبتة فقط"
              className={`h-6.5 px-2 rounded-full border text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                filterPinnedOnly
                  ? 'bg-[#A6651D] border-[#8A5013] text-[#FFFBF4]'
                  : 'bg-[#FDFBF6]/80 border-[#D8CBB4] text-[#665441] hover:bg-[#F3E5CA]'
              }`}
            >
              <Pin size={10} />
              <span>المثبتة</span>
            </button>

            <button
              type="button"
              onClick={() => setFilterColor('all')}
              className={`h-6.5 px-2 rounded-full border text-[10.5px] font-bold cursor-pointer transition-colors ${
                filterColor === 'all'
                  ? 'bg-[#7A4416] border-[#66360F] text-[#FFFBF4]'
                  : 'bg-[#FDFBF6]/80 border-[#D8CBB4] text-[#665441] hover:bg-[#F1E7D5]'
              }`}
            >
              الكل
            </button>
            {MEDIA_COMMENT_COLOR_KEYS.map((ck) => {
              const st = MEDIA_COMMENT_COLORS[ck];
              const count = notes.filter((n) => (n.color || 'amber') === ck).length;
              if (count === 0 && filterColor !== ck) return null;
              return (
                <button
                  key={ck}
                  type="button"
                  onClick={() => setFilterColor((prev) => (prev === ck ? 'all' : ck))}
                  title={`${st.label} (${count})`}
                  className={`h-6.5 px-1.5 rounded-full border inline-flex items-center gap-1 text-[10px] font-bold cursor-pointer transition-colors ${
                    filterColor === ck
                      ? `${st.badgeBg} ${st.badgeBorder} ${st.badgeText} ring-1 ring-[#A68E6C]`
                      : 'bg-[#FDFBF6]/80 border-[#D8CBB4] text-[#665441] hover:bg-[#F1E7D5]'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                  <span className="font-mono">{count}</span>
                </button>
              );
            })}

            {allTags.length > 0 && (
              <select
                value={filterTag}
                onChange={(e) => setFilterTag(e.target.value)}
                className="h-6.5 px-1.5 rounded-lg border border-[#D8CBB4] bg-[#FDFBF6]/90 text-[10.5px] font-bold text-[#524234] cursor-pointer"
              >
                <option value="all">كل الوسوم</option>
                {allTags.map((t) => (
                  <option key={t} value={t}>
                    #{t}
                  </option>
                ))}
              </select>
            )}

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'time' | 'manual' | 'pinned' | 'newest')}
              className="h-6.5 px-1.5 rounded-lg border border-[#D8CBB4] bg-[#FDFBF6]/90 text-[10.5px] font-bold text-[#524234] cursor-pointer"
            >
              <option value="time">الترتيب الزمني</option>
              <option value="manual">ترتيب مخصص (سحب)</option>
              <option value="pinned">المثبتة أولاً</option>
              <option value="newest">الأحدث</option>
            </select>
          </div>
        </div>
      )}

      {/* Rich Collapsible Comments List */}
      {displayedNotes.length === 0 && notes.length > 0 ? (
        <div className="py-4 text-center text-xs text-[#7D6A56]">لا توجد تعليقات مطابقة للتصفية الحالية.</div>
      ) : (
        <div ref={listWrapRef} className="scholarly-media-scroll space-y-2 max-h-[520px] overflow-y-auto pl-0.5">
          {displayedNotes.map((n) => {
            const st = getCommentColorStyle(n.color);
            const isEditing = editingId === n.id;
            const isCollapsed = Boolean(n.collapsed) && !isEditing;
            const isFlashed = flashedCommentId === n.id;
            const previewFirstLine = (n.title || n.label || '')
              .split('\n')[0]
              .replace(/^(>>|<<|>|-|•)\s*/, '')
              .replace(/(\*\*|==|\*|\[[rgbva]:|\])/g, '');

            const isDropBefore = dropTarget?.id === n.id && dropTarget.pos === 'before';
            const isDropAfter = dropTarget?.id === n.id && dropTarget.pos === 'after';

            return (
              <div
                key={n.id}
                data-comment-id={n.id}
                onDragOver={(e) => {
                  if (!isEditable || !dragCommentId || dragCommentId === n.id) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const pos: 'before' | 'after' =
                    e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                  if (dropTarget?.id !== n.id || dropTarget.pos !== pos) {
                    setDropTarget({ id: n.id, pos });
                  }
                }}
                onDragLeave={() => {
                  if (dropTarget?.id === n.id) setDropTarget(null);
                }}
                onDrop={(e) => {
                  if (!isEditable || !dragCommentId || dragCommentId === n.id) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const pos: 'before' | 'after' =
                    e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                  const baseOrdered =
                    sortBy === 'manual' ? displayedNotes : notes;
                  const next = reorderMediaCommentsManually(baseOrdered, dragCommentId, n.id, pos);
                  setSortBy('manual');
                  onChangeNotes(next);
                  setDragCommentId(null);
                  setDropTarget(null);
                }}
                className={`group/card relative rounded-xl border shadow-2xs transition-all overflow-hidden ${st.cardBg} ${st.border} ${st.accentBar} ${
                  isFlashed ? 'search-jump-flash ring-2 ring-[#C9A46B]' : ''
                } ${dragCommentId === n.id ? 'opacity-50 scale-[0.99]' : ''} ${
                  isDropBefore ? 'border-t-[3px] border-t-[#B47032]' : ''
                } ${isDropAfter ? 'border-b-[3px] border-b-[#B47032]' : ''}`}
              >
                {isEditing ? (
                  <div className="p-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        dir="ltr"
                        value={editTime}
                        onChange={(e) => {
                          setEditTime(e.target.value);
                          setEditError(null);
                        }}
                        className="w-[88px] h-7.5 px-2 rounded-lg border border-[#C9A46B] bg-[#FDFBF6] font-mono text-xs font-bold text-center text-[#2E241B] focus:outline-none"
                      />
                      <span className="text-[#9E8B73]">–</span>
                      <input
                        type="text"
                        dir="ltr"
                        value={editEndTime}
                        onChange={(e) => setEditEndTime(e.target.value)}
                        placeholder="نهاية"
                        className="w-[84px] h-7.5 px-2 rounded-lg border border-[#D8CBB4] bg-[#FDFBF6] font-mono text-[11px] text-center text-[#3E3024] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="عنوان الفائدة..."
                        className="flex-1 min-w-[140px] h-7.5 px-2.5 rounded-lg border border-[#D8CBB4] bg-[#FDFBF6] text-xs font-bold text-[#2E241B] focus:outline-none"
                      />
                      {editError && <span className="text-[11px] text-[#8E3535] font-bold">{editError}</span>}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {MEDIA_COMMENT_COLOR_KEYS.map((ck) => {
                          const cs = MEDIA_COMMENT_COLORS[ck];
                          return (
                            <button
                              key={ck}
                              type="button"
                              onClick={() => setEditColor(ck)}
                              title={cs.label}
                              className={`h-5.5 px-2 rounded-full border text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                                editColor === ck
                                  ? `${cs.badgeBg} ${cs.badgeBorder} ${cs.badgeText} ring-1 ring-[#A68E6C]`
                                  : 'bg-[#FDFBF6]/80 border-[#DDD0BA] text-[#75624E]'
                              }`}
                            >
                              <span className={`w-2 h-2 rounded-full ${cs.dot}`} />
                              <span>{cs.label}</span>
                            </button>
                          );
                        })}
                      </div>
                      <input
                        type="text"
                        value={editTags}
                        onChange={(e) => setEditTags(e.target.value)}
                        placeholder="وسوم..."
                        className="w-[120px] h-6 px-2 rounded-md border border-[#D8CBB4] bg-[#FDFBF6] text-[10.5px] text-[#3B2E22]"
                      />
                    </div>

                    <CommentRichEditor
                      key={`edit-${n.id}`}
                      initialDoc={n.doc}
                      initialLabel={n.label}
                      autoFocus={true}
                      minHeightPx={110}
                      onChange={({ doc, plainText }) => {
                        setEditDoc(doc);
                        setEditLabel(plainText);
                        setEditError(null);
                      }}
                      onCtrlEnter={saveEdit}
                    />

                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="h-7 px-3 rounded-lg bg-[#EFE7D8] hover:bg-[#E5D9C4] text-[#524234] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <X size={12} />
                        <span>إلغاء</span>
                      </button>
                      <button
                        type="button"
                        onClick={saveEdit}
                        className="h-7 px-3.5 rounded-lg bg-[#3E7458] hover:bg-[#315D46] text-[#FFFBF4] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Check size={12} />
                        <span>حفظ التعديل</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-2.5 space-y-2">
                    {/* Header Row (always visible — acts as toggle bar when collapsed!) */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                        {isEditable && (
                          <button
                            type="button"
                            draggable={true}
                            onDragStart={(e) => {
                              e.stopPropagation();
                              setDragCommentId(n.id);
                              try {
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', n.id);
                              } catch {}
                            }}
                            onDragEnd={() => {
                              setDragCommentId(null);
                              setDropTarget(null);
                            }}
                            title="اسحب لإعادة ترتيب التعليق"
                            className="h-6 w-4 rounded hover:bg-[#E7DAC3]/60 text-[#A89680] hover:text-[#574534] inline-flex items-center justify-center shrink-0 cursor-grab active:cursor-grabbing transition-colors"
                          >
                            <GripVertical size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => updateNoteField(n.id, { collapsed: !n.collapsed })}
                          title={isCollapsed ? 'توسيع التعليق' : 'طي التعليق'}
                          className="h-6 w-6 rounded-md hover:bg-[#E7DAC3]/60 text-[#75624E] inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                        >
                          {isCollapsed ? <ChevronLeft size={14} /> : <ChevronDown size={14} />}
                        </button>

                        <button
                          type="button"
                          dir="ltr"
                          onClick={() => onJumpToTime(n.time)}
                          title={
                            onOpenInBrowser
                              ? `فتح ${formatMediaTimestamp(n.time)} من «${mediaTitle}»`
                              : `الانتقال إلى ${formatMediaTimestamp(n.time)}`
                          }
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border font-mono text-[11.5px] font-extrabold tabular-nums cursor-pointer shrink-0 transition-colors ${st.badgeBg} ${st.badgeBorder} ${st.badgeText}`}
                        >
                          <Timer size={11} />
                          <span>{formatTimeRangeBadge(n.time, n.endTime)}</span>
                        </button>

                        {n.pinned && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#A6651D] text-[#FFFBF4] text-[9.5px] font-bold shrink-0">
                            <Pin size={9} />
                            <span>مثبت</span>
                          </span>
                        )}

                        {n.title ? (
                          <button
                            type="button"
                            onClick={() => updateNoteField(n.id, { collapsed: !n.collapsed })}
                            className="text-[12.5px] font-extrabold text-[#2E241B] truncate cursor-pointer text-right"
                          >
                            {n.title}
                          </button>
                        ) : isCollapsed ? (
                          <button
                            type="button"
                            onClick={() => updateNoteField(n.id, { collapsed: false })}
                            className="text-[12px] text-[#6B5946] truncate cursor-pointer text-right"
                          >
                            {previewFirstLine}
                          </button>
                        ) : null}

                        {n.tags && n.tags.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {n.tags.map((tg) => (
                              <button
                                key={tg}
                                type="button"
                                onClick={() => setFilterTag((p) => (p === tg ? 'all' : tg))}
                                className="px-1.5 py-0.5 rounded bg-[#EFE7D8]/90 hover:bg-[#E5D9C4] text-[#665441] text-[10px] font-bold cursor-pointer transition-colors"
                              >
                                #{tg}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Quiet Theme-Matched Quick Action Buttons */}
                      <div className="flex flex-wrap items-center gap-1 shrink-0 opacity-85 group-hover/card:opacity-100 transition-opacity">
                        {onOpenInBrowser && (
                          <button
                            type="button"
                            onClick={() => onOpenInBrowser(n.time)}
                            title="فتح هذه اللحظة في المتصفح"
                            className="h-6.5 w-6.5 rounded-lg bg-[#F4ECE0]/85 hover:bg-[#E4EDF4] border border-[#DDD0BA] hover:border-[#AAC2D4] text-[#6B5946] hover:text-[#284B66] inline-flex items-center justify-center cursor-pointer transition-colors"
                          >
                            <ExternalLink size={11} />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleCopyText(n.id, formatCommentForClipboard(n, mediaTitle))}
                          title="نسخ التعليق مع التوقيت"
                          className="h-6.5 w-6.5 rounded-lg bg-[#F4ECE0]/85 hover:bg-[#EAE0CE] border border-[#DDD0BA] text-[#6B5946] inline-flex items-center justify-center cursor-pointer transition-colors"
                        >
                          {copiedId === n.id ? <Check size={11} className="text-[#3E7458]" /> : <Copy size={11} />}
                        </button>

                        {isEditable && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                window.dispatchEvent(
                                  new CustomEvent('aljami:edit-comment-bookmark', {
                                    detail: { commentId: n.id, nonce: Date.now() },
                                  })
                                );
                              }}
                              title={
                                n.edgeBookmark
                                  ? `تعديل العلامة الورقية (${n.edgeBookmark.label || 'بدون نص'})`
                                  : 'إضافة شريط علامة ورقية جانبية لهذا التعليق'
                              }
                              className={`h-6.5 w-6.5 rounded-lg border inline-flex items-center justify-center cursor-pointer transition-colors ${
                                n.edgeBookmark
                                  ? 'bg-[#FDFBF6] border-[#C9A46B] shadow-2xs'
                                  : 'bg-[#F4ECE0]/85 hover:bg-[#F5E4E1] border-[#DDD0BA] text-[#7A6854] hover:text-[#A64444]'
                              }`}
                            >
                              <Bookmark
                                size={11}
                                style={
                                  n.edgeBookmark
                                    ? { color: n.edgeBookmark.color, fill: n.edgeBookmark.color }
                                    : undefined
                                }
                              />
                            </button>

                            <button
                              type="button"
                              onClick={() => updateNoteField(n.id, { pinned: !n.pinned })}
                              title={n.pinned ? 'إلغاء التثبيت' : 'تثبيت'}
                              className={`h-6.5 w-6.5 rounded-lg border inline-flex items-center justify-center cursor-pointer transition-colors ${
                                n.pinned
                                  ? 'bg-[#A6651D] border-[#8A5013] text-[#FFFBF4]'
                                  : 'bg-[#F4ECE0]/85 hover:bg-[#F3E5CA] border-[#DDD0BA] text-[#7A6854]'
                              }`}
                            >
                              <Pin size={11} />
                            </button>

                            {onInsertInlineChip && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleInsertNote(n, true)}
                                  title="إدراج هذا التعليق كطية (Toggle) داخل المحرر أسفل الفيديو"
                                  className="h-6.5 px-2 rounded-lg bg-[#E5EFE7]/85 hover:bg-[#D5E6D9] border border-[#AFC8B6]/90 text-[#27513B] text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                >
                                  <ChevronDown size={11} />
                                  <span>كطية</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleInsertNote(n, false)}
                                  title="إدراج داخل المحرر أسفل الفيديو (بألوانه وتنسيقه)"
                                  className="h-6.5 px-2 rounded-lg bg-[#F5EBD6]/90 hover:bg-[#ECE0C4] border border-[#D4B98A]/85 text-[#7A4416] text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                                >
                                  <FileText size={11} />
                                  <span>إدراج</span>
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              onClick={() => startEdit(n)}
                              title="تعديل التعليق واللون والوسوم"
                              className="h-6.5 w-6.5 rounded-lg bg-[#F4ECE0]/85 hover:bg-[#EAE0CE] border border-[#DDD0BA] text-[#6B5946] inline-flex items-center justify-center cursor-pointer transition-colors"
                            >
                              <Pencil size={11} />
                            </button>

                            {confirmDeleteId === n.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onChangeNotes(notes.filter((x) => x.id !== n.id));
                                    setConfirmDeleteId(null);
                                  }}
                                  className="h-6.5 px-2 rounded-lg bg-[#8E3535] hover:bg-[#772A2A] text-[#FFFBF4] text-[10px] font-bold cursor-pointer"
                                >
                                  تأكيد؟
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="h-6.5 px-1.5 rounded-lg bg-[#EFE7D8] text-[#574534] text-[10px] font-bold cursor-pointer"
                                >
                                  لا
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(n.id)}
                                title="حذف التعليق"
                                className="h-6.5 w-6.5 rounded-lg bg-[#F4ECE0]/85 hover:bg-[#F5E4E1] border border-[#DDD0BA] hover:border-[#D5AAA4] text-[#8E7B64] hover:text-[#7C2D2D] inline-flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <Trash2 size={11} />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Full Formatted Body (with bold/italic/highlight/colors/quotes/bullets/nested toggles!) */}
                    {!isCollapsed && (
                      <div
                        onClick={() => {
                          if (isEditable && window.getSelection()?.toString() === '') startEdit(n);
                        }}
                        className={`pr-7 pl-1 space-y-1.5 text-[13.5px] ${
                          isEditable ? 'cursor-text' : ''
                        }`}
                      >
                        {n.doc ? (
                          <RichTipTapDocView doc={n.doc} />
                        ) : (
                          <RichCommentBlocks blocks={parseCommentBlocks(n.label)} />
                        )}

                        {/* 1-click quick color switcher dots on card bottom */}
                        {isEditable && (
                          <div
                            className="pt-1 flex items-center gap-1 opacity-0 group-hover/card:opacity-100 focus-within:opacity-100 transition-opacity"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {MEDIA_COMMENT_COLOR_KEYS.map((ck) => {
                              const cs = MEDIA_COMMENT_COLORS[ck];
                              return (
                                <button
                                  key={ck}
                                  type="button"
                                  onClick={() => updateNoteField(n.id, { color: ck })}
                                  title={`تلوين: ${cs.label}`}
                                  className={`w-3 h-3 rounded-full ${cs.dot} cursor-pointer transition-transform hover:scale-125 ${
                                    (n.color || 'amber') === ck ? 'ring-2 ring-offset-1 ring-[#8A7356]' : 'opacity-65'
                                  }`}
                                />
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
