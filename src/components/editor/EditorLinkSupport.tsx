import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Editor } from '@tiptap/react';
import { ExternalLink, Link2, Unlink, X } from 'lucide-react';
import { clampFloatingPosition, sanitizeLinkUrl } from '../../utils/editorHelpers';
import { buildLinkMentionAttrs, extractStandaloneUrl, parseEmbedTarget } from '../../utils/embedHelpers';
import { InsertEmbedUrlDialog, PasteLinkChoice, PasteLinkPopover } from './PasteLinkPopover';

export interface ActiveLinkCardState {
  href: string;
  from: number;
  to: number;
  text: string;
  top: number;
  left: number;
}

export interface PasteLinkOverlayState {
  url: string;
  from: number;
  to: number;
  position: { top: number; left: number };
}

export function resolveClickedLinkCard(
  view: any,
  pos: number,
  event: MouseEvent
): ActiveLinkCardState | null {
  const targetEl = (event.target as HTMLElement | null)?.closest?.('a.scholarly-link') as
    | HTMLAnchorElement
    | null;
  if (!targetEl) return null;

  event.preventDefault();
  const rawHref = targetEl.getAttribute('href') || '';
  const safeHref = sanitizeLinkUrl(rawHref);
  if (!safeHref) return null;

  let rangeFrom = pos;
  let rangeTo = pos;
  const doc = view?.state?.doc;
  if (doc) {
    const clampPos = Math.max(0, Math.min(pos, doc.content.size));
    const $p = doc.resolve(clampPos);
    const parentStart = $p.start();
    $p.parent.forEach((child: any, childOffset: number) => {
      const start = parentStart + childOffset;
      const end = start + child.nodeSize;
      if (
        clampPos >= start &&
        clampPos <= end &&
        child.isText &&
        child.marks?.some((m: any) => m.type.name === 'link')
      ) {
        rangeFrom = start;
        rangeTo = end;
      }
    });
  }

  const rect = targetEl.getBoundingClientRect();
  const safePos = clampFloatingPosition(
    { top: rect.bottom + 8, left: rect.left },
    { width: 320, height: 84 },
    { width: window.innerWidth, height: window.innerHeight, padding: 12 }
  );

  return {
    href: safeHref,
    from: rangeFrom,
    to: rangeTo,
    text: (targetEl.textContent || '').trim(),
    top: safePos.top,
    left: safePos.left,
  };
}

export function useEditorLinkTools({
  editorRef,
  isOpen = true,
  readOnly = false,
  defaultEmbedWidth = 'full',
  onAfterOpenPopover,
}: {
  editorRef: React.MutableRefObject<Editor | null>;
  isOpen?: boolean;
  readOnly?: boolean;
  defaultEmbedWidth?: string;
  onAfterOpenPopover?: () => void;
}) {
  const [showLinkPopover, setShowLinkPopover] = useState(false);
  const [pasteLinkState, setPasteLinkState] = useState<PasteLinkOverlayState | null>(null);
  const pasteLinkStateRef = useRef(pasteLinkState);
  pasteLinkStateRef.current = pasteLinkState;
  const skipNextPasteDismissRef = useRef(false);

  const [activeLinkCard, setActiveLinkCard] = useState<ActiveLinkCardState | null>(null);
  const [embedDialogMode, setEmbedDialogMode] = useState<'embed' | 'bookmark' | null>(null);

  const openLinkPopover = useCallback(() => {
    if (readOnly) return;
    onAfterOpenPopover?.();
    setShowLinkPopover(true);
  }, [readOnly, onAfterOpenPopover]);

  const toggleLinkPopover = useCallback(() => {
    if (readOnly) return;
    setShowLinkPopover((prev) => {
      const next = !prev;
      if (next) onAfterOpenPopover?.();
      return next;
    });
  }, [readOnly, onAfterOpenPopover]);

  // Ctrl+K shortcut scoped cleanly when this editor holds focus
  useEffect(() => {
    if (!isOpen || readOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed || !ed.isEditable) return;
      const mod = e.ctrlKey || e.metaKey;
      const isK = e.code === 'KeyK' || e.key.toLowerCase() === 'k' || e.key === 'ن';
      if (!mod || e.shiftKey || e.altKey || !isK) return;

      const ae = document.activeElement as HTMLElement | null;
      let editorHasFocus = ed.isFocused;
      try {
        if (!editorHasFocus && ae && ed.view?.dom) {
          editorHasFocus = ed.view.dom === ae || ed.view.dom.contains(ae);
        }
      } catch {
        // ignore unmounted view
      }
      if (!editorHasFocus) return;

      e.preventDefault();
      e.stopPropagation();
      openLinkPopover();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, readOnly, editorRef, openLinkPopover]);

  const handlePasteStandaloneUrl = useCallback(
    (event: ClipboardEvent): boolean => {
      if (readOnly) return false;
      const rawText = event.clipboardData?.getData('text/plain') || '';
      const standaloneUrl = extractStandaloneUrl(rawText);
      const ed = editorRef.current;
      if (!standaloneUrl || !ed || ed.isDestroyed || !ed.isEditable) return false;

      event.preventDefault();
      const startPos = ed.state.selection.from;
      skipNextPasteDismissRef.current = true;
      ed.chain()
        .focus()
        .insertContent({
          type: 'text',
          text: standaloneUrl,
          marks: [{ type: 'link', attrs: { href: standaloneUrl } }],
        })
        .run();

      const endPos = ed.state.selection.from;
      const computePos = () => {
        try {
          const domInfo = ed.view.domAtPos(Math.max(startPos, endPos - 1));
          let el = domInfo.node as HTMLElement | null;
          if (el && el.nodeType !== 1) el = el.parentElement;
          const anchorEl = el?.closest?.('a.scholarly-link') as HTMLElement | null;
          if (anchorEl) {
            const rect = anchorEl.getBoundingClientRect();
            return {
              top: rect.bottom + 8,
              left: Math.max(12, rect.right - 256),
            };
          }
          const coords = ed.view.coordsAtPos(Math.max(startPos, endPos));
          return { top: coords.bottom + 8, left: coords.left - 120 };
        } catch {
          return { top: 220, left: 260 };
        }
      };

      setActiveLinkCard(null);
      setPasteLinkState({
        url: standaloneUrl,
        from: startPos,
        to: Math.max(startPos, endPos),
        position: computePos(),
      });
      return true;
    },
    [editorRef, readOnly]
  );

  const syncPastePopoverOnUpdate = useCallback(
    (ed: Editor, transaction?: any) => {
      if (skipNextPasteDismissRef.current) {
        skipNextPasteDismissRef.current = false;
        return;
      }
      const cur = pasteLinkStateRef.current;
      if (!cur) return;
      try {
        const mappedFrom = transaction ? transaction.mapping.map(cur.from) : cur.from;
        const mappedTo = transaction ? transaction.mapping.map(cur.to) : cur.to;
        const docSize = ed.state.doc.content.size;
        const intact =
          mappedFrom >= 0 &&
          mappedTo <= docSize &&
          mappedTo >= mappedFrom &&
          ed.state.selection.from === mappedTo &&
          ed.state.doc.textBetween(mappedFrom, mappedTo) === cur.url;
        if (!intact) {
          setPasteLinkState(null);
        } else if (mappedFrom !== cur.from || mappedTo !== cur.to) {
          setPasteLinkState({ ...cur, from: mappedFrom, to: mappedTo });
        }
      } catch {
        setPasteLinkState(null);
      }
    },
    []
  );

  const handleClickOnLink = useCallback(
    (view: any, pos: number, event: MouseEvent): boolean => {
      const card = resolveClickedLinkCard(view, pos, event);
      if (card) {
        setActiveLinkCard(card);
        return false;
      }
      setActiveLinkCard(null);
      return false;
    },
    []
  );

  const handlePasteLinkChoice = useCallback(
    (choice: PasteLinkChoice) => {
      const state = pasteLinkStateRef.current;
      const ed = editorRef.current;
      setPasteLinkState(null);
      if (!state || !ed || ed.isDestroyed || choice === 'url') return;

      const { url, from, to } = state;
      const target = parseEmbedTarget(url);
      const docSize = ed.state.doc.content.size;
      const safeFrom = Math.max(0, Math.min(from, docSize));
      const safeTo = Math.max(safeFrom, Math.min(to, docSize));

      if (choice === 'mention') {
        const attrs = buildLinkMentionAttrs(url);
        if (!attrs) return;
        ed.chain()
          .focus()
          .deleteRange({ from: safeFrom, to: safeTo })
          .insertContent([
            { type: 'linkMention', attrs },
            { type: 'text', text: ' ' },
          ])
          .run();
        return;
      }

      if (choice === 'embed') {
        ed.chain()
          .focus()
          .deleteRange({ from: safeFrom, to: safeTo })
          .insertContent([
            {
              type: 'embedBlock',
              attrs: {
                url,
                embedUrl: target.embedUrl,
                title: target.defaultTitle,
                provider: target.provider,
                kind: target.kind,
                width: defaultEmbedWidth,
                metaFetched: false,
              },
            },
            { type: 'paragraph' },
          ])
          .run();
        return;
      }

      if (choice === 'bookmark') {
        ed.chain()
          .focus()
          .deleteRange({ from: safeFrom, to: safeTo })
          .insertContent([
            {
              type: 'bookmarkBlock',
              attrs: {
                url,
                title: target.defaultTitle,
                description: '',
                image: target.thumbnailUrl || '',
                favicon: target.faviconUrl,
                siteName: target.providerLabel,
                provider: target.provider,
                metaFetched: false,
              },
            },
            { type: 'paragraph' },
          ])
          .run();
      }
    },
    [editorRef, defaultEmbedWidth]
  );

  const handleConfirmEmbedDialog = useCallback(
    (url: string, mode: 'embed' | 'bookmark') => {
      setEmbedDialogMode(null);
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;
      const target = parseEmbedTarget(url);
      if (mode === 'embed') {
        ed.chain()
          .focus()
          .insertContent([
            {
              type: 'embedBlock',
              attrs: {
                url,
                embedUrl: target.embedUrl,
                title: target.defaultTitle,
                provider: target.provider,
                kind: target.kind,
                width: defaultEmbedWidth,
                metaFetched: false,
              },
            },
            { type: 'paragraph' },
          ])
          .run();
        return;
      }
      ed.chain()
        .focus()
        .insertContent([
          {
            type: 'bookmarkBlock',
            attrs: {
              url,
              title: target.defaultTitle,
              description: '',
              image: target.thumbnailUrl || '',
              favicon: target.faviconUrl,
              siteName: target.providerLabel,
              provider: target.provider,
              metaFetched: false,
            },
          },
          { type: 'paragraph' },
        ])
        .run();
    },
    [editorRef, defaultEmbedWidth]
  );

  return {
    showLinkPopover,
    setShowLinkPopover,
    openLinkPopover,
    toggleLinkPopover,
    pasteLinkState,
    setPasteLinkState,
    activeLinkCard,
    setActiveLinkCard,
    embedDialogMode,
    setEmbedDialogMode,
    handlePasteStandaloneUrl,
    syncPastePopoverOnUpdate,
    handleClickOnLink,
    handlePasteLinkChoice,
    handleConfirmEmbedDialog,
    hasActiveOverlay: Boolean(pasteLinkState || activeLinkCard || embedDialogMode),
  };
}

interface QuickLinkToolbarControlProps {
  editor: Editor;
  isOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  buttonClassName: string;
  popoverAttr?: Record<string, string>;
}

export const QuickLinkToolbarControl: React.FC<QuickLinkToolbarControlProps> = ({
  editor,
  isOpen,
  onToggle,
  onClose,
  buttonClassName,
  popoverAttr,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [insertMode, setInsertMode] = useState<'chip' | 'text'>('chip');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !editor || editor.isDestroyed) return;
    const { from, to, empty } = editor.state.selection;
    const selected = !empty ? editor.state.doc.textBetween(from, to, ' ').trim() : '';
    const existingHref = (editor.getAttributes('link')?.href as string) || '';
    const looksLikeUrl = /^(?:https?:\/\/|www\.)/i.test(selected);
    setUrlInput(existingHref || (looksLikeUrl ? selected : ''));
    setLabelInput(!looksLikeUrl && selected ? selected : '');
    setInsertMode(empty || looksLikeUrl ? 'chip' : 'text');
    setError('');
  }, [isOpen, editor]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const safe = sanitizeLinkUrl(urlInput);
    if (!safe) {
      setError('أدخل رابطاً صالحاً (مثل: https://shamela.ws)');
      return;
    }

    if (insertMode === 'chip') {
      const attrs = buildLinkMentionAttrs(safe, labelInput);
      if (attrs) {
        const { from, to, empty } = editor.state.selection;
        const chain = editor.chain().focus();
        if (!empty) {
          chain.deleteRange({ from, to });
        }
        chain
          .insertContent([
            { type: 'linkMention', attrs },
            { type: 'text', text: ' ' },
          ])
          .run();
      }
      onClose();
      return;
    }

    const customText = labelInput.trim();
    if (editor.state.selection.empty) {
      const displayText = customText || buildLinkMentionAttrs(safe)?.title || safe;
      editor
        .chain()
        .focus()
        .insertContent({
          type: 'text',
          text: displayText,
          marks: [{ type: 'link', attrs: { href: safe } }],
        })
        .run();
    } else if (customText) {
      const { from, to } = editor.state.selection;
      editor
        .chain()
        .focus()
        .deleteRange({ from, to })
        .insertContent({
          type: 'text',
          text: customText,
          marks: [{ type: 'link', attrs: { href: safe } }],
        })
        .run();
    } else {
      editor.chain().focus().setScholarlyLink(safe).run();
    }
    onClose();
  };

  const isLinkActive = editor.isActive('link');

  return (
    <div className="relative" {...popoverAttr}>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onToggle}
        title="إدراج رابط أو زر صغير (Ctrl+K)"
        aria-label="إدراج رابط أو زر صغير"
        aria-expanded={isOpen}
        className={buttonClassName}
      >
        <Link2 size={13} />
      </button>

      {isOpen && (
        <form
          {...popoverAttr}
          onSubmit={handleSubmit}
          className="misc-light-surface absolute right-0 top-full mt-1 w-80 bg-white border border-stone-200/90 rounded-xl shadow-xl p-3 z-50 space-y-2 text-stone-900"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-stone-700">إدراج رابط أو زر صغير</span>
            <div className="inline-flex items-center rounded-md bg-stone-100 p-0.5 border border-stone-200/80 text-[10.5px] font-bold">
              <button
                type="button"
                onClick={() => setInsertMode('chip')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  insertMode === 'chip'
                    ? 'bg-amber-700 text-white shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                زر صغير
              </button>
              <button
                type="button"
                onClick={() => setInsertMode('text')}
                className={`px-2 py-0.5 rounded transition-colors cursor-pointer ${
                  insertMode === 'text'
                    ? 'bg-stone-900 text-white shadow-2xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                رابط نصي
              </button>
            </div>
          </div>

          <input
            type="text"
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
                editor.commands.focus();
              }
            }}
            placeholder={
              insertMode === 'chip'
                ? 'اسم الزر (اختياري — مثل: المرجع، الشاملة...)'
                : 'النص الظاهر للرابط (اختياري)'
            }
            className="w-full px-2.5 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:border-amber-600"
          />

          <input
            type="text"
            dir="ltr"
            value={urlInput}
            onChange={(e) => {
              setUrlInput(e.target.value);
              setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
                editor.commands.focus();
              }
            }}
            placeholder="https://shamela.ws/..."
            autoFocus
            className="w-full px-2.5 py-1.5 text-xs bg-stone-50 border border-stone-300 rounded-lg text-stone-900 focus:outline-none focus:bg-white focus:border-amber-600"
          />

          <p className="text-[10.5px] text-stone-400">
            تلميح: أثناء الكتابة اكتب{' '}
            <span dir="ltr" className="font-mono text-stone-500">
              [الاسم](الرابط)
            </span>{' '}
            أو <span dir="ltr" className="font-mono text-stone-500">Ctrl+K</span>
          </p>

          {error && <p className="text-[11px] text-rose-600 font-medium">{error}</p>}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="submit"
              className="px-3 py-1 bg-stone-900 hover:bg-stone-800 text-white rounded-md text-xs font-semibold cursor-pointer"
            >
              {insertMode === 'chip' ? 'إدراج زر' : 'حفظ الرابط'}
            </button>
            {isLinkActive && (
              <button
                type="button"
                onClick={() => {
                  editor.chain().focus().unsetScholarlyLink().run();
                  onClose();
                }}
                className="flex items-center gap-1 px-2.5 py-1 text-rose-600 hover:bg-rose-50 rounded-md text-xs font-semibold cursor-pointer"
              >
                <Unlink size={12} />
                <span>إزالة</span>
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
};

interface EditorLinkOverlaysProps {
  editor: Editor | null;
  readOnly?: boolean;
  pasteLinkState: PasteLinkOverlayState | null;
  onChoosePaste: (choice: PasteLinkChoice) => void;
  onDismissPaste: () => void;
  embedDialogMode: 'embed' | 'bookmark' | null;
  onConfirmEmbed: (url: string, mode: 'embed' | 'bookmark') => void;
  onCloseEmbed: () => void;
  activeLinkCard: ActiveLinkCardState | null;
  onCloseLinkCard: () => void;
}

export const EditorLinkOverlays: React.FC<EditorLinkOverlaysProps> = ({
  editor,
  readOnly = false,
  pasteLinkState,
  onChoosePaste,
  onDismissPaste,
  embedDialogMode,
  onConfirmEmbed,
  onCloseEmbed,
  activeLinkCard,
  onCloseLinkCard,
}) => {
  return (
    <>
      <PasteLinkPopover
        isOpen={Boolean(pasteLinkState)}
        url={pasteLinkState?.url || ''}
        position={pasteLinkState?.position || { top: 200, left: 200 }}
        onChoose={onChoosePaste}
        onDismiss={onDismissPaste}
      />

      <InsertEmbedUrlDialog
        mode={embedDialogMode}
        onConfirm={onConfirmEmbed}
        onClose={onCloseEmbed}
      />

      {activeLinkCard && (
        <div
          style={{ top: `${activeLinkCard.top}px`, left: `${activeLinkCard.left}px` }}
          className="fixed z-50 bg-white border border-gray-200 rounded-xl shadow-xl p-2 flex items-center gap-2 text-xs modal-enter text-stone-900"
          dir="rtl"
        >
          <a
            href={activeLinkCard.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onCloseLinkCard}
            className="flex items-center gap-1.5 text-amber-800 hover:text-amber-950 font-medium max-w-[180px] truncate"
            dir="ltr"
          >
            <ExternalLink size={13} className="shrink-0" />
            <span className="truncate">{activeLinkCard.href}</span>
          </a>
          {!readOnly && activeLinkCard.to > activeLinkCard.from && (
            <button
              type="button"
              onClick={() => {
                const mentionAttrs = buildLinkMentionAttrs(
                  activeLinkCard.href,
                  activeLinkCard.text
                );
                if (editor && !editor.isDestroyed && mentionAttrs) {
                  editor
                    .chain()
                    .focus()
                    .deleteRange({ from: activeLinkCard.from, to: activeLinkCard.to })
                    .insertContent([
                      { type: 'linkMention', attrs: mentionAttrs },
                      { type: 'text', text: ' ' },
                    ])
                    .run();
                }
                onCloseLinkCard();
              }}
              title="تحويل هذا الرابط إلى زر صغير مدمج"
              className="px-2 py-1 rounded-md bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/80 font-bold text-[11px] cursor-pointer shrink-0"
            >
              تصغير كزر
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              editor?.chain().focus().unsetScholarlyLink().run();
              onCloseLinkCard();
            }}
            title="إزالة الرابط"
            className="p-1 text-gray-500 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
          >
            <Unlink size={13} />
          </button>
          <button
            type="button"
            onClick={onCloseLinkCard}
            className="p-1 text-gray-400 hover:text-gray-700 rounded cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      )}
    </>
  );
};
