import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Editor, EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import { Highlight } from '@tiptap/extension-highlight';
import { Placeholder } from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import {
  Bold,
  ChevronDown,
  ChevronLeft,
  Highlighter,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Quote,
  Sparkles,
  Underline as UnderlineIcon,
} from 'lucide-react';
import {
  CalloutBlock,
  DividerBlock,
  FontSize,
  ScholarlyLink,
  ScholarlyQuote,
  SuperBold,
  TextAlignDir,
  ToggleBlock,
  ToggleBody,
  ToggleTitle,
  WordLikeKeymap,
} from './extensions';
import { DateChip, SallallahuAutoExpand } from './DateChipNode';
import { QuranVerse } from './QuranVerseNode';
import { LinkMention } from './EmbedNodes';
import { MasalaLink } from './CrossLinkAndTimestampNodes';
import { SlashCommandMenu } from './SlashCommandMenu';
import { NotionBlockOverlay } from './NotionBlockOverlay';
import { tryExpandDotToggleShortcut, useSimpleWikiLinkMenu } from './useSimpleWikiLinkMenu';
import { detectSlashTrigger, sanitizeTipTapContent } from '../../utils/editorHelpers';
import { extractPlainTextFromDraftDoc } from '../../utils/masalaDraftHelpers';
import { buildCommentTipTapDocFromLegacyLabel } from '../../utils/mediaCommentHelpers';
import { formatQuranVerseCitation } from '../../utils/quranHelpers';
import { useEditorWorkspace } from './EditorWorkspaceContext';
import { fileApi } from '../../services/fileApi';

const EMPTY_COMMENT_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };

const COMMENT_INK_SWATCHES = [
  { hex: '#8E3535', title: 'حبر عقيقي (تحذير / مهم)' },
  { hex: '#2E6247', title: 'حبر زيتوني (دليل / حكم)' },
  { hex: '#2F5977', title: 'حبر نيلي (شرح / تفصيل)' },
  { hex: '#5F4375', title: 'حبر بنفسجي هادئ (سؤال / إشكال)' },
  { hex: '#9A5B13', title: 'حبر ذهبي (تنبيه)' },
] as const;

export function hasNonEmptyCommentDoc(doc: any): boolean {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.content)) return false;
  const plain = extractPlainTextFromDraftDoc(doc).trim();
  if (plain.length > 0) return true;
  // Also consider non-text atoms (toggles with titles, masalaLink, linkMention, quranVerse, dateChip)
  const hasContentNode = (node: any): boolean => {
    if (!node || typeof node !== 'object') return false;
    if (
      node.type === 'masalaLink' ||
      node.type === 'linkMention' ||
      node.type === 'quranVerse' ||
      node.type === 'dateChip' ||
      node.type === 'toggle'
    ) {
      return true;
    }
    if (node.type === 'text' && typeof node.text === 'string' && node.text.trim()) {
      return true;
    }
    if (Array.isArray(node.content)) {
      return node.content.some(hasContentNode);
    }
    return false;
  };
  return doc.content.some(hasContentNode);
}

export function extractCommentPlainTextFromDoc(doc: any): string {
  if (!doc || typeof doc !== 'object') return '';
  const parts: string[] = [];
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'text' && typeof n.text === 'string') {
      parts.push(n.text);
      return;
    }
    if (n.type === 'masalaLink') {
      parts.push(`[[${n.attrs?.title || 'مسألة'}]]`);
      return;
    }
    if (n.type === 'linkMention') {
      parts.push(`${n.attrs?.title || n.attrs?.url || 'رابط'}`);
      return;
    }
    if (n.type === 'dateChip') {
      parts.push(`${n.attrs?.label || n.attrs?.isoDate || ''}`);
      return;
    }
    if (n.type === 'quranVerse') {
      const t = String(n.attrs?.text || '').trim();
      const s = String(n.attrs?.surahName || '').trim();
      parts.push(s ? `﴿${t}﴾ [${s}]` : t);
      return;
    }
    if (n.type === 'hardBreak') {
      parts.push('\n');
      return;
    }
    if (Array.isArray(n.content)) {
      for (const child of n.content) {
        walk(child);
      }
      if (
        n.type === 'paragraph' ||
        n.type === 'heading' ||
        n.type === 'toggleTitle' ||
        n.type === 'listItem' ||
        n.type === 'taskItem'
      ) {
        parts.push('\n');
      }
    }
  };
  walk(doc);
  return parts
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface CommentRichEditorProps {
  initialDoc?: any;
  initialLabel?: string;
  placeholder?: string;
  autoFocus?: boolean;
  minHeightPx?: number;
  resetNonce?: number;
  onChange: (payload: { doc: any; plainText: string }) => void;
  onCtrlEnter?: () => void;
}

/**
 * Lightweight embedded TipTap mini-editor for Video/YouTube timestamp comments.
 * Mounts ONLY for the single active composer or single comment being edited (~0 RAM overhead).
 * Supports real native toggles (.toggle / >> / /toggle), [[ Masala links, [title](url) link mentions,
 * quotes, callouts, checklists, colors, highlights, and zero-leak event isolation inside NodeViews.
 */
export const CommentRichEditor: React.FC<CommentRichEditorProps> = ({
  initialDoc,
  initialLabel,
  placeholder = 'اكتب تعليقك... (جرّب .toggle أو / لإدراج طية، و [[ لربط مسألة، و [نص](رابط) لزر رابط)',
  autoFocus = false,
  minHeightPx = 88,
  resetNonce = 0,
  onChange,
  onCtrlEnter,
}) => {
  const editorRef = useRef<Editor | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const slashMenuOpenRef = useRef(false);
  const slashKeyHandlerRef = useRef<((key: string) => boolean) | null>(null);
  const onChangeRef = useRef(onChange);
  const onCtrlEnterRef = useRef(onCtrlEnter);
  onChangeRef.current = onChange;
  onCtrlEnterRef.current = onCtrlEnter;

  const [slashState, setSlashState] = useState<{
    isOpen: boolean;
    query: string;
    triggerLength: number;
    triggerChar: '/' | '\\';
    position: { top: number; left: number };
  }>({
    isOpen: false,
    query: '',
    triggerLength: 1,
    triggerChar: '/',
    position: { top: 140, left: 140 },
  });
  slashMenuOpenRef.current = slashState.isOpen;

  const wiki = useSimpleWikiLinkMenu(editorRef, { enabled: true });

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [3, 4] },
        link: false,
      }),
      TextStyle,
      Color,
      FontSize,
      TextAlignDir,
      Highlight.configure({ multicolor: true }),
      SuperBold,
      ScholarlyLink,
      LinkMention,
      MasalaLink,
      DateChip,
      QuranVerse,
      SallallahuAutoExpand,
      TaskList,
      TaskItem.configure({ nested: true }),
      ScholarlyQuote,
      CalloutBlock,
      ToggleBlock,
      ToggleTitle,
      ToggleBody,
      DividerBlock,
      Placeholder.configure({
        placeholder,
        includeChildren: false,
        showOnlyCurrent: false,
      }),
      WordLikeKeymap.configure({
        getSlashMenuOpen: () => slashMenuOpenRef.current,
        getSlashKeyHandler: () => slashKeyHandlerRef.current,
        getWikiMenuOpen: () => wiki.wikiMenuOpenRef.current,
        getWikiKeyHandler: () => wiki.wikiKeyHandlerRef.current,
        onInsertTimestamp: () => false,
      }),
    ],
    [placeholder]
  );

  const resolvedInitialDoc = useMemo(() => {
    if (initialDoc && typeof initialDoc === 'object' && initialDoc.type === 'doc') {
      return sanitizeTipTapContent(initialDoc);
    }
    if (initialLabel && initialLabel.trim()) {
      return buildCommentTipTapDocFromLegacyLabel(initialLabel);
    }
    return EMPTY_COMMENT_DOC;
  }, [resetNonce]);

  const syncSlashMenu = useCallback((ed: Editor) => {
    try {
      const { selection } = ed.state;
      if (!selection.empty || selection.$from.parent.type.name === 'toggleTitle') {
        if (slashMenuOpenRef.current) {
          setSlashState((s) => ({ ...s, isOpen: false }));
        }
        return;
      }
      const textBefore = selection.$from.parent.textBetween(0, selection.$from.parentOffset, '\uFFFC');
      const detected = detectSlashTrigger(textBefore);
      if (detected.active) {
        let top = 160;
        let left = 160;
        try {
          const coords = ed.view.coordsAtPos(selection.from);
          top = Math.min(window.innerHeight - 280, Math.max(12, coords.bottom + 8));
          left = Math.min(window.innerWidth - 320, Math.max(12, coords.left - 140));
        } catch {
          // ignore
        }
        setSlashState({
          isOpen: true,
          query: detected.query,
          triggerLength: detected.triggerLength,
          triggerChar: detected.triggerChar || '/',
          position: { top, left },
        });
      } else if (slashMenuOpenRef.current) {
        setSlashState((s) => ({ ...s, isOpen: false }));
      }
    } catch {
      if (slashMenuOpenRef.current) {
        setSlashState((s) => ({ ...s, isOpen: false }));
      }
    }
  }, []);

  const editor = useEditor({
    extensions,
    content: resolvedInitialDoc,
    autofocus: autoFocus ? 'end' : false,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        dir: 'rtl',
        class:
          'focus:outline-none pr-12 pl-3 py-2 text-[13px] leading-relaxed text-[#2E241B] font-sans prose-sm max-w-none',
        style: `min-height:${minHeightPx}px;`,
      },
      handleKeyDown: (_view, event) => {
        // Keep keystrokes completely isolated from outer document ProseMirror
        if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          onCtrlEnterRef.current?.();
          return true;
        }
        return false;
      },
    },
    onSelectionUpdate: ({ editor: ed }) => {
      wiki.syncWikiMenu(ed);
      if (!wiki.wikiMenuOpenRef.current) {
        syncSlashMenu(ed);
      } else if (slashMenuOpenRef.current) {
        setSlashState((s) => ({ ...s, isOpen: false }));
      }
    },
    onUpdate: ({ editor: ed }) => {
      if (tryExpandDotToggleShortcut(ed)) {
        return;
      }
      wiki.syncWikiMenu(ed);
      if (!wiki.wikiMenuOpenRef.current) {
        syncSlashMenu(ed);
      } else if (slashMenuOpenRef.current) {
        setSlashState((s) => ({ ...s, isOpen: false }));
      }
      try {
        const cleanDoc = sanitizeTipTapContent(ed.getJSON());
        const plainText = extractCommentPlainTextFromDoc(cleanDoc);
        onChangeRef.current({ doc: cleanDoc, plainText });
      } catch {
        // never crash while typing
      }
    },
  });

  editorRef.current = editor;

  // Reset editor cleanly after saving a new comment in the composer
  const lastNonceRef = useRef(resetNonce);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (lastNonceRef.current !== resetNonce) {
      lastNonceRef.current = resetNonce;
      editor.commands.setContent(resolvedInitialDoc, { emitUpdate: false });
      wiki.closeWikiMenu();
      setSlashState((s) => ({ ...s, isOpen: false }));
    }
  }, [resetNonce, resolvedInitialDoc, editor, wiki]);

  const insertToggleNow = () => {
    if (!editor || editor.isDestroyed) return;
    const { from, to, empty } = editor.state.selection;
    const selectedText = !empty ? editor.state.doc.textBetween(from, to, ' ').trim() : '';
    const toggleNode = {
      type: 'toggle',
      attrs: { open: true },
      content: [
        {
          type: 'toggleTitle',
          content: selectedText ? [{ type: 'text', text: selectedText }] : [],
        },
        {
          type: 'toggleBody',
          content: [{ type: 'paragraph' }],
        },
      ],
    };
    editor.chain().focus().insertContent(toggleNode).run();
  };

  const insertLinkQuick = () => {
    if (!editor || editor.isDestroyed) return;
    const raw = window.prompt('أدخل الرابط (مثال: https://...):');
    if (!raw || !raw.trim()) return;
    const url = raw.trim();
    const { from, to, empty } = editor.state.selection;
    const label = !empty ? editor.state.doc.textBetween(from, to, ' ').trim() : '';
    if (label) {
      editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    } else {
      editor
        .chain()
        .focus()
        .insertContent([
          {
            type: 'linkMention',
            attrs: { url, title: url.replace(/^https?:\/\//i, '').slice(0, 48) },
          },
          { type: 'text', text: ' ' },
        ])
        .run();
    }
  };

  const btnCls =
    'h-6.5 w-6.5 rounded-md bg-[#EFE7D8]/80 hover:bg-[#E5D9C4] text-[#4E3D2D] inline-flex items-center justify-center cursor-pointer transition-colors';

  return (
    <div
      data-embed-interactive="true"
      data-media-interactive="true"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
      className="rounded-lg border border-[#D8CBB4] bg-[#FDFBF6]/95 overflow-visible relative"
    >
      {/* Compact Warm Parchment Mini-Toolbar */}
      <div className="px-2 py-1.5 bg-[#F4ECE0]/75 border-b border-[#DFD2BC]/80 rounded-t-lg flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleBold().run()}
          title="عريض (Bold)"
          className={btnCls}
        >
          <Bold size={12} />
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleItalic().run()}
          title="مائل (Italic)"
          className={btnCls}
        >
          <Italic size={12} />
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleUnderline().run()}
          title="تسطير (Underline)"
          className={btnCls}
        >
          <UnderlineIcon size={12} />
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleHighlight({ color: '#f3e3bd' }).run()}
          title="تظليل دافئ (Highlight)"
          className="h-6.5 w-6.5 rounded-md bg-[#F2E2BC]/90 hover:bg-[#EAD49F] text-[#6B3F0E] inline-flex items-center justify-center cursor-pointer transition-colors"
        >
          <Highlighter size={12} />
        </button>

        <span className="h-4 w-px bg-[#D8CBB4] mx-0.5" />

        {COMMENT_INK_SWATCHES.map((sw) => (
          <button
            key={sw.hex}
            type="button"
            onClick={() => editor?.chain().focus().setColor(sw.hex).run()}
            title={sw.title}
            className="h-6 px-1.5 rounded-md bg-[#EFE7D8]/70 hover:bg-[#E5D9C4] inline-flex items-center justify-center cursor-pointer transition-colors"
          >
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: sw.hex }} />
          </button>
        ))}

        <span className="h-4 w-px bg-[#D8CBB4] mx-0.5" />

        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          title="اقتباس"
          className={btnCls}
        >
          <Quote size={11} />
        </button>
        <button
          type="button"
          onClick={() =>
            editor
              ?.chain()
              .focus()
              .insertContent({
                type: 'callout',
                attrs: { type: 'benefit' },
                content: [{ type: 'paragraph' }],
              })
              .run()
          }
          title="صندوق فائدة"
          className={btnCls}
        >
          <Sparkles size={11} />
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
          title="قائمة نقطية"
          className={btnCls}
        >
          <List size={12} />
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          title="قائمة مرقمة"
          className={btnCls}
        >
          <ListOrdered size={12} />
        </button>
        <button
          type="button"
          onClick={() => editor?.chain().focus().toggleTaskList().run()}
          title="قائمة مهام"
          className={btnCls}
        >
          <ListChecks size={12} />
        </button>

        <span className="h-4 w-px bg-[#D8CBB4] mx-0.5" />

        <button
          type="button"
          onClick={insertToggleNow}
          title="إدراج طية حقيقية قابلة للفتح والإغلاق (أو اكتب .toggle أو /)"
          className="h-6.5 px-2 rounded-md bg-[#F3E5CA]/85 hover:bg-[#EAD8B4] border border-[#D4B98A]/80 text-[#6F3E13] inline-flex items-center gap-1 text-[10.5px] font-bold cursor-pointer transition-colors"
        >
          <ChevronDown size={11} />
          <span>طية</span>
        </button>

        <button
          type="button"
          onClick={insertLinkQuick}
          title="إدراج رابط خارجي (أو اكتب [نص](رابط))"
          className={btnCls}
        >
          <Link2 size={11} />
        </button>

        <button
          type="button"
          onClick={() => wiki.openWikiMenuManually(editor)}
          title="ربط مسألة أخرى (أو اكتب [[)"
          className="h-6.5 px-1.5 rounded-md bg-[#EFE7D8]/85 hover:bg-[#E5D9C4] border border-[#D8CBB4]/80 text-[#524234] inline-flex items-center text-[10.5px] font-mono font-bold cursor-pointer transition-colors"
        >
          [[
        </button>
      </div>

      {/* Embedded TipTap Surface with Level 1 Notion-style Block Handles (+ and ⋮⋮) */}
      <div
        ref={surfaceRef}
        className="relative max-h-[340px] overflow-y-auto scholarly-media-scroll"
      >
        <EditorContent editor={editor} />
        {editor && !editor.isDestroyed && (
          <NotionBlockOverlay
            editor={editor}
            surfaceRef={surfaceRef}
            enabled={true}
            readOnly={false}
            suppressed={slashState.isOpen || wiki.wikiMenuOpenRef.current}
            paperPadX={54}
          />
        )}
      </div>

      {/* Slash Commands (/) */}
      {slashState.isOpen && editor && (
        <SlashCommandMenu
          editor={editor}
          isOpen={slashState.isOpen}
          filterQuery={slashState.query}
          triggerLength={slashState.triggerLength}
          triggerChar={slashState.triggerChar}
          position={slashState.position}
          onClose={() => setSlashState((s) => ({ ...s, isOpen: false }))}
          onTriggerImageUpload={() => {}}
          onTriggerLinkInsert={insertLinkQuick}
          keyHandlerRef={slashKeyHandlerRef}
          paneId="comment-editor"
        />
      )}

      {/* Masala Cross-Link Popover ([[) */}
      {wiki.popoverElement}
    </div>
  );
};

// =========================================================================
// Pure Zero-XSS Static TipTap-JSON-to-React Renderer (for resting comment cards)
// Instant scrolling even with 50+ rich comments; interactive nested toggles!
// =========================================================================

const StaticToggleNode: React.FC<{ node: any }> = ({ node }) => {
  const [open, setOpen] = useState(Boolean(node?.attrs?.open !== false));
  const titleNode = Array.isArray(node?.content)
    ? node.content.find((c: any) => c?.type === 'toggleTitle')
    : null;
  const bodyNode = Array.isArray(node?.content)
    ? node.content.find((c: any) => c?.type === 'toggleBody')
    : null;
  const bodyChildren = Array.isArray(bodyNode?.content)
    ? bodyNode.content
    : Array.isArray(node?.content)
      ? node.content.filter((c: any) => c?.type !== 'toggleTitle')
      : [];

  return (
    <div
      className="my-1.5 rounded-lg border border-[#D8CBB4]/85 bg-[#FBF6EC]/80 overflow-hidden"
      onClick={(e) => e.stopPropagation()}
    >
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
        <span className="min-w-0 break-words">
          {titleNode?.content?.length ? (
            <StaticInlineNodes nodes={titleNode.content} />
          ) : (
            node?.attrs?.title || 'طية'
          )}
        </span>
      </button>
      {open && bodyChildren.length > 0 && (
        <div className="px-3 py-2 border-t border-[#DFD2BC]/70 space-y-1.5 text-[12.5px]">
          <StaticBlockNodes nodes={bodyChildren} />
        </div>
      )}
    </div>
  );
};

const StaticInlineNodes: React.FC<{ nodes?: any[] }> = ({ nodes }) => {
  const { onOpenMasala } = useEditorWorkspace();
  if (!Array.isArray(nodes) || nodes.length === 0) return null;

  return (
    <>
      {nodes.map((node, idx) => {
        if (!node || typeof node !== 'object') return null;
        if (node.type === 'hardBreak') return <br key={idx} />;
        if (node.type === 'masalaLink') {
          const mId = String(node.attrs?.masalaId || '');
          const label = String(node.attrs?.title || 'مسألة');
          return (
            <button
              key={idx}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (mId && onOpenMasala) onOpenMasala(mId);
              }}
              className="inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.2 rounded bg-[#E5EFE7] hover:bg-[#D5E6D9] border border-[#AFC8B6] text-[#27513B] text-[0.9em] font-bold cursor-pointer align-baseline"
            >
              <span>[[{label}]]</span>
            </button>
          );
        }
        if (node.type === 'linkMention') {
          const url = String(node.attrs?.url || '');
          const title = String(node.attrs?.title || url || 'رابط');
          return (
            <button
              key={idx}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (url) void fileApi.openExternalUrl(url);
              }}
              className="inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.2 rounded bg-[#F5EBD6] hover:bg-[#ECE0C4] border border-[#D4B98A] text-[#7A4416] text-[0.9em] font-semibold cursor-pointer align-baseline"
            >
              <span>🔗 {title}</span>
            </button>
          );
        }
        if (node.type === 'dateChip') {
          return (
            <span
              key={idx}
              className="inline-flex items-center mx-0.5 px-1.5 py-0.2 rounded bg-[#EFE7D8] border border-[#D6CABA] text-[#574534] text-[0.86em] font-bold"
            >
              {node.attrs?.label || node.attrs?.isoDate || ''}
            </span>
          );
        }
        if (node.type === 'text') {
          let content: React.ReactNode = node.text || '';
          const marks = Array.isArray(node.marks) ? node.marks : [];
          for (const mk of marks) {
            if (!mk || typeof mk !== 'object') continue;
            if (mk.type === 'bold' || mk.type === 'superBold') {
              content = <strong className="font-extrabold">{content}</strong>;
            } else if (mk.type === 'italic') {
              content = <em className="italic">{content}</em>;
            } else if (mk.type === 'underline') {
              content = <u className="underline">{content}</u>;
            } else if (mk.type === 'strike') {
              content = <s className="line-through opacity-75">{content}</s>;
            } else if (mk.type === 'code') {
              content = (
                <code className="px-1 rounded bg-[#EFE7D8] text-[#7A4416] font-mono text-[0.88em]">
                  {content}
                </code>
              );
            } else if (mk.type === 'highlight') {
              content = (
                <mark
                  style={{ backgroundColor: mk.attrs?.color || '#f3e3bd' }}
                  className="text-[#2E241B] px-1 rounded"
                >
                  {content}
                </mark>
              );
            } else if (mk.type === 'textStyle' && mk.attrs?.color) {
              content = <span style={{ color: mk.attrs.color }}>{content}</span>;
            } else if (mk.type === 'link' && mk.attrs?.href) {
              const href = String(mk.attrs.href);
              content = (
                <a
                  href={href}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void fileApi.openExternalUrl(href);
                  }}
                  className="underline text-[#8A4A1F] hover:text-[#6B3A14]"
                >
                  {content}
                </a>
              );
            }
          }
          return <React.Fragment key={idx}>{content}</React.Fragment>;
        }
        if (Array.isArray(node.content)) {
          return <StaticInlineNodes key={idx} nodes={node.content} />;
        }
        return null;
      })}
    </>
  );
};

const StaticBlockNodes: React.FC<{ nodes?: any[] }> = ({ nodes }) => {
  if (!Array.isArray(nodes) || nodes.length === 0) return null;
  return (
    <>
      {nodes.map((node, idx) => {
        if (!node || typeof node !== 'object') return null;
        if (node.type === 'toggle' || node.type === 'toggleBlock') {
          return <StaticToggleNode key={idx} node={node} />;
        }
        if (node.type === 'heading') {
          return (
            <h4 key={idx} className="m-0 font-extrabold text-[#2E241B] text-[13.5px]">
              <StaticInlineNodes nodes={node.content} />
            </h4>
          );
        }
        if (node.type === 'paragraph') {
          if (!Array.isArray(node.content) || node.content.length === 0) {
            return <div key={idx} className="h-1.5" />;
          }
          return (
            <p key={idx} className="m-0 leading-relaxed text-[#33271D] break-words">
              <StaticInlineNodes nodes={node.content} />
            </p>
          );
        }
        if (node.type === 'blockquote' || node.type === 'scholarlyQuote') {
          return (
            <blockquote
              key={idx}
              className="m-0 pr-3 py-1 border-r-[2.5px] border-[#B98544]/75 bg-[#F2E7D1]/50 rounded-l-md text-[#524234] space-y-1"
            >
              <StaticBlockNodes nodes={node.content} />
              {node.attrs?.source && (
                <div className="text-[11px] font-bold text-[#7A4416]">— {node.attrs.source}</div>
              )}
            </blockquote>
          );
        }
        if (node.type === 'callout') {
          const isAlert = node.attrs?.type === 'alert';
          return (
            <div
              key={idx}
              className={`px-3 py-1.5 rounded-lg border-r-[3px] space-y-1 ${
                isAlert
                  ? 'bg-[#FAF2F0] border-[#DFBEB9] border-r-[#A64444]'
                  : 'bg-[#F2F6F1] border-[#BCD0C1] border-r-[#3E7458]'
              }`}
            >
              <StaticBlockNodes nodes={node.content} />
            </div>
          );
        }
        if (node.type === 'bulletList') {
          return (
            <ul key={idx} className="m-0 pr-4 space-y-0.5 list-disc text-[#33271D]">
              {(Array.isArray(node.content) ? node.content : []).map((li: any, i: number) => (
                <li key={i} className="leading-relaxed break-words">
                  <StaticBlockNodes nodes={li?.content} />
                </li>
              ))}
            </ul>
          );
        }
        if (node.type === 'orderedList') {
          return (
            <ol key={idx} className="m-0 pr-4 space-y-0.5 list-decimal text-[#33271D]">
              {(Array.isArray(node.content) ? node.content : []).map((li: any, i: number) => (
                <li key={i} className="leading-relaxed break-words">
                  <StaticBlockNodes nodes={li?.content} />
                </li>
              ))}
            </ol>
          );
        }
        if (node.type === 'taskList') {
          return (
            <ul key={idx} className="m-0 pr-1 space-y-0.5 list-none text-[#33271D]">
              {(Array.isArray(node.content) ? node.content : []).map((ti: any, i: number) => (
                <li key={i} className="flex items-start gap-1.5 leading-relaxed">
                  <span className="text-[#8A4A1F] shrink-0">
                    {ti?.attrs?.checked ? '☑' : '☐'}
                  </span>
                  <div className={ti?.attrs?.checked ? 'line-through opacity-65' : ''}>
                    <StaticBlockNodes nodes={ti?.content} />
                  </div>
                </li>
              ))}
            </ul>
          );
        }
        if (node.type === 'quranVerse') {
          return (
            <div
              key={idx}
              className="px-3 py-1.5 rounded-lg bg-[#FAF3E3] border border-[#DCC69E] text-[#2E241B]"
            >
              <div className="font-serif leading-loose">﴿ {node.attrs?.text || ''} ﴾</div>
              <div className="text-[10.5px] font-bold text-[#7B4911] text-left">
                {formatQuranVerseCitation(
                  String(node.attrs?.surahName || ''),
                  Number(node.attrs?.ayahStart || 1),
                  Number(node.attrs?.ayahEnd || node.attrs?.ayahStart || 1)
                )}
              </div>
            </div>
          );
        }
        if (node.type === 'horizontalRule' || node.type === 'divider') {
          return <hr key={idx} className="my-1.5 border-0 border-t border-[#D8CBB4]" />;
        }
        if (Array.isArray(node.content)) {
          return <StaticBlockNodes key={idx} nodes={node.content} />;
        }
        return null;
      })}
    </>
  );
};

export const RichTipTapDocView: React.FC<{ doc: any }> = ({ doc }) => {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.content)) return null;
  return (
    <div className="space-y-1.5">
      <StaticBlockNodes nodes={doc.content} />
    </div>
  );
};
