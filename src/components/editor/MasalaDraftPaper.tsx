import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Editor, EditorContent, useEditor } from '@tiptap/react';
import { trackVaultWrite, type CloseFlushDetail } from '../../services/hostBridge';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import { Highlight } from '@tiptap/extension-highlight';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Table, TableRow, TableHeader, TableCell, TableView } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import {
  AlertCircle,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  ArrowRight,
  Bold,
  BookOpen,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronDownSquare,
  ChevronsDownUp,
  ChevronsUpDown,
  Code,
  Copy,
  FileText,
  Globe,
  Highlighter,
  Italic,
  Lightbulb,
  List,
  ListOrdered,
  Minus,
  Palette,
  Pin,
  PinOff,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  RotateCcw,
  Strikethrough,
  Table2,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from 'lucide-react';
import { AppSettings, MasalaDraftNote } from '../../types';
import { EditorSettingsContext, EditorContextSettings } from './EditorSettingsContext';
import {
  CalloutBlock,
  DividerBlock,
  FontSize,
  ScholarlyFootnote,
  ScholarlyLink,
  ScholarlyQuote,
  SuperBold,
  TextAlignDir,
  EdgeBookmarkAttr,
  ToggleBlock,
  ToggleBody,
  ToggleTitle,
  WordLikeKeymap,
} from './extensions';
import { DateChip, SallallahuAutoExpand } from './DateChipNode';
import { QuranVerse } from './QuranVerseNode';
import { AudioBlock, ScholarlyImage, VideoBlock } from './MediaNodes';
import { ExternalFileBlock } from './FilePointerNode';
import { BookmarkBlock, EmbedBlock, LinkMention } from './EmbedNodes';
import { MasalaLink, MediaTimestamp } from './CrossLinkAndTimestampNodes';
import { SectionTransclusion } from './SectionTransclusionNode';
import { SubPaperDeck } from './SubPaperDeckNode';
import { SelectionBubbleMenu } from './SelectionBubbleMenu';
import { SlashCommandMenu } from './SlashCommandMenu';
import { tryExpandDotToggleShortcut, useSimpleWikiLinkMenu } from './useSimpleWikiLinkMenu';
import { NotionBlockOverlay } from './NotionBlockOverlay';
import {
  EditorLinkOverlays,
  QuickLinkToolbarControl,
  useEditorLinkTools,
} from './EditorLinkSupport';
import {
  HEADING_LEVEL_OPTIONS,
  SCHOLARLY_COLOR_GROUPS,
  SCHOLARLY_HIGHLIGHT_COLORS,
} from './EditorToolbar';
import { getTodayIsoDate } from '../../utils/dateChipHelpers';
import { summarizeToggleOpenStates } from '../../utils/toggleHelpers';
import { resolveMasailCanvasColor } from '../../utils/settingsHelpers';
import {
  DEFAULT_QUICK_INK_COLOR,
  DEFAULT_QUICK_INK_SHORTCUT,
  cleanPastedHtml,
  detectSlashTrigger,
  sanitizeTipTapContent,
  serializeProseMirrorNodeToText,
  setEditorContentCleanly,
} from '../../utils/editorHelpers';
import { tryHandleMarkdownPaste } from '../../utils/markdownHelpers';
import {
  buildDraftDocFromLegacyNotes,
  computeDraftWordCount,
  extractPlainTextFromDraftDoc,
  hasNonEmptyDraftDoc,
  parseDraftPaperStorageJson,
} from '../../utils/masalaDraftHelpers';

const GLOBAL_DRAFT_STORAGE_KEY = 'jami_global_draft_doc_v1';
const DRAFT_PAPER_BG_KEY = 'jami_draft_paper_bg_v1';
const DRAFT_PAPER_FONT_DELTA_KEY = 'jami_draft_paper_font_delta_v1';
const GLOBAL_DRAFT_EVENT = 'jami-global-draft-doc-changed';
const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] };

type DraftScope = 'local' | 'global';
type PaperWidthPreset = 'compact' | 'half' | 'wide';
type DraftPaperTheme = 'warm-ivory' | 'pure-white' | 'soft-sepia' | 'calm-stone';

const DRAFT_PAPER_THEMES: Array<{ id: DraftPaperTheme; label: string; bg: string; dot: string }> = [
  { id: 'warm-ivory', label: 'عاجي دافئ', bg: '#FFFDF8', dot: 'bg-[#FAF3E0]' },
  { id: 'pure-white', label: 'أبيض نقي', bg: '#FFFFFF', dot: 'bg-white' },
  { id: 'soft-sepia', label: 'سيبيا هادئ', bg: '#F8F3E6', dot: 'bg-[#EADFC6]' },
  { id: 'calm-stone', label: 'حجري لطيف', bg: '#F7F7F5', dot: 'bg-stone-200' },
];

interface MasalaDraftPaperProps {
  mainEditor: Editor | null;
  masalaId: string;
  masalaTitle: string;
  isMasalaSummary?: boolean;
  draftContent?: any;
  draftPlainText?: string;
  legacyDraftNotes?: MasalaDraftNote[];
  onSaveMasalaDraft: (
    targetMasalaId: string,
    payload: {
      draftContent: any;
      draftPlainText: string;
      draftWordCount: number;
      hasDraft: boolean;
    }
  ) => Promise<void> | void;
  settings?: AppSettings;
  readOnly?: boolean;
  isOpen: boolean;
  onClose: () => void;
  isPinned?: boolean;
  onTogglePinned?: () => void;
}

export const MasalaDraftPaper: React.FC<MasalaDraftPaperProps> = ({
  mainEditor,
  masalaId,
  masalaTitle,
  isMasalaSummary = false,
  draftContent,
  draftPlainText,
  legacyDraftNotes,
  onSaveMasalaDraft,
  settings,
  readOnly = false,
  isOpen,
  onClose,
  isPinned = true,
  onTogglePinned,
}) => {
  const [scope, setScope] = useState<DraftScope>('local');
  const [widthPreset, setWidthPreset] = useState<PaperWidthPreset>('half');
  const [paperTheme, setPaperTheme] = useState<DraftPaperTheme>(() => {
    try {
      const saved = localStorage.getItem(DRAFT_PAPER_BG_KEY);
      if (
        saved === 'warm-ivory' ||
        saved === 'pure-white' ||
        saved === 'soft-sepia' ||
        saved === 'calm-stone'
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'warm-ivory';
  });
  const [fontDelta, setFontDelta] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem(DRAFT_PAPER_FONT_DELTA_KEY) || '-1');
      if (Number.isFinite(n) && n >= -5 && n <= 8) return n;
    } catch {
      // ignore
    }
    return -1;
  });

  const [saveBadge, setSaveBadge] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const inFlightDraftSavesRef = useRef<Set<Promise<void>>>(new Set());
  const [wordCount, setWordCount] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedPaper, setCopiedPaper] = useState(false);
  const [, setFormatTick] = useState(0);
  const formatTickRafRef = useRef<number | null>(null);
  const scheduleFormatTick = useCallback(() => {
    if (formatTickRafRef.current !== null) return;
    formatTickRafRef.current = window.requestAnimationFrame(() => {
      formatTickRafRef.current = null;
      setFormatTick((t) => (t + 1) % 100000);
    });
  }, []);
  useEffect(() => {
    return () => {
      if (formatTickRafRef.current !== null) {
        window.cancelAnimationFrame(formatTickRafRef.current);
      }
    };
  }, []);

  // Dropdown menus inside draft toolbar
  const [showStyleMenu, setShowStyleMenu] = useState(false);
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [showHighlightMenu, setShowHighlightMenu] = useState(false);
  const [showBlocksMenu, setShowBlocksMenu] = useState(false);
  const [showSendMenu, setShowSendMenu] = useState(false);

  // Slash Command state for Draft Paper
  const [slashMenuState, setSlashMenuState] = useState<{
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
    position: { top: 200, left: 200 },
  });
  const slashMenuOpenRef = useRef(false);
  slashMenuOpenRef.current = slashMenuState.isOpen;
  const slashKeyHandlerRef = useRef<((key: string) => boolean) | null>(null);
  const wikiMenuOpenRefProxy = useRef(false);
  const wikiKeyHandlerRefProxy = useRef<((key: string) => boolean) | null>(null);

  const [globalDraftDoc, setGlobalDraftDoc] = useState<any>(() => {
    try {
      const parsed = parseDraftPaperStorageJson(localStorage.getItem(GLOBAL_DRAFT_STORAGE_KEY));
      return parsed.doc || EMPTY_DOC;
    } catch {
      return EMPTY_DOC;
    }
  });

  const isHydratingRef = useRef(false);
  const loadedKeyRef = useRef<string>('');
  const dirtyRef = useRef(false);
  const pendingTimerRef = useRef<number | null>(null);
  const loadedScopeRef = useRef<DraftScope>('local');
  const loadedMasalaIdRef = useRef<string>(masalaId);
  const onSaveMasalaDraftRef = useRef(onSaveMasalaDraft);
  onSaveMasalaDraftRef.current = onSaveMasalaDraft;
  const draftSurfaceRef = useRef<HTMLDivElement | null>(null);
  const draftEditorRef = useRef<Editor | null>(null);
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const saveChainByKeyRef = useRef<Record<string, Promise<void>>>({});
  const latestRevByKeyRef = useRef<Record<string, number>>({});
  const persistedRevByKeyRef = useRef<Record<string, number>>({});
  const failedGlobalDraftRef = useRef<{ docJson: any; plainText: string; rev: number } | null>(null);
  const failedLocalDraftIdsRef = useRef<Set<string>>(new Set());

  const wikiMenu = useSimpleWikiLinkMenu(draftEditorRef, { enabled: !readOnly });
  wikiMenuOpenRefProxy.current = wikiMenu.wikiMenuOpenRef.current;
  wikiKeyHandlerRefProxy.current = wikiMenu.wikiKeyHandlerRef.current;

  const linkTools = useEditorLinkTools({
    editorRef: draftEditorRef,
    isOpen,
    readOnly,
    defaultEmbedWidth: settings?.defaultVideoWidth || 'full',
    onAfterOpenPopover: () => {
      setShowStyleMenu(false);
      setShowColorMenu(false);
      setShowHighlightMenu(false);
      setShowBlocksMenu(false);
      setShowSendMenu(false);
    },
  });

  const showTempNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  // Load persisted global scratchpad from aljami.db kv on mount
  useEffect(() => {
    let cancelled = false;
    fetch('/api/vault/draft-scratchpad', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.doc) return;
        setGlobalDraftDoc((prev: any) => {
          if (hasNonEmptyDraftDoc(prev)) return prev;
          return sanitizeTipTapContent(data.doc);
        });
      })
      .catch(() => {
        // safe fallback via localStorage
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync global draft across panes
  useEffect(() => {
    const sync = () => {
      if (scope === 'global' && dirtyRef.current) return;
      try {
        const parsed = parseDraftPaperStorageJson(localStorage.getItem(GLOBAL_DRAFT_STORAGE_KEY));
        if (parsed.doc) setGlobalDraftDoc(parsed.doc);
      } catch {
        // ignore
      }
    };
    window.addEventListener(GLOBAL_DRAFT_EVENT, sync);
    return () => window.removeEventListener(GLOBAL_DRAFT_EVENT, sync);
  }, [scope]);

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        dropcursor: { color: '#B45309', width: 2 },
        link: false,
        undoRedo: { depth: 60 },
      }),
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlignDir,
      EdgeBookmarkAttr,
      Table.extend({
        addNodeView() {
          return ({ node, view, getPos, HTMLAttributes }) => {
            class DeletableDraftTableView extends TableView {
              private deleteBtn: HTMLButtonElement;
              constructor() {
                super(node, 45, view, HTMLAttributes);
                this.dom.classList.add('tableWrapper-with-delete');
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.contentEditable = 'false';
                btn.className = 'table-delete-x-btn';
                btn.setAttribute('aria-label', 'حذف الجدول');
                btn.title = 'حذف الجدول';
                btn.textContent = '×';
                btn.addEventListener('mousedown', (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                });
                btn.addEventListener('click', (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!view?.editable) return;
                  const pos = typeof getPos === 'function' ? getPos() : undefined;
                  if (typeof pos !== 'number') return;
                  const cur = view.state.doc.nodeAt(pos);
                  if (!cur || cur.type.name !== 'table') return;
                  view.dispatch(view.state.tr.delete(pos, pos + cur.nodeSize).scrollIntoView());
                  view.focus();
                });
                this.dom.appendChild(btn);
                this.deleteBtn = btn;
                if (!view?.editable) btn.style.display = 'none';
              }
              ignoreMutation(mutation: any) {
                if (
                  this.deleteBtn &&
                  (mutation.target === this.deleteBtn || this.deleteBtn.contains(mutation.target))
                ) {
                  return true;
                }
                return super.ignoreMutation(mutation);
              }
            }
            return new DeletableDraftTableView();
          };
        },
      }).configure({
        resizable: true,
        allowTableNodeSelection: true,
      }),
      TableRow,
      TableHeader,
      TableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      ScholarlyLink,
      SuperBold,
      ScholarlyImage.configure({ allowBase64: true }),
      ScholarlyQuote,
      CalloutBlock,
      ToggleBlock,
      ToggleTitle,
      ToggleBody,
      DividerBlock,
      AudioBlock,
      VideoBlock,
      ExternalFileBlock,
      EmbedBlock,
      BookmarkBlock,
      LinkMention,
      MasalaLink,
      SectionTransclusion,
      SubPaperDeck,
      MediaTimestamp,
      DateChip,
      QuranVerse,
      SallallahuAutoExpand,
      FontSize,
      ScholarlyFootnote.configure({
        getPaneId: () => 'draft-paper',
      }),
      Placeholder.configure({
        placeholder:
          'ورقة مسودة كاملة الصلاحيات... اكتب / أو \\ لإدراج قائمة مطوية، فائدة، تنبيه، نقل، أو جدول...',
        includeChildren: false,
        showOnlyCurrent: false,
      }),
      WordLikeKeymap.configure({
        getSlashMenuOpen: () => slashMenuOpenRef.current,
        getSlashKeyHandler: () => slashKeyHandlerRef.current,
        getWikiMenuOpen: () => wikiMenuOpenRefProxy.current,
        getWikiKeyHandler: () => wikiKeyHandlerRefProxy.current,
        onInsertTimestamp: () => false,
      }),
    ],
    []
  );

  const persistGlobalDoc = useCallback(async (docJson: any, plainText: string, rev: number): Promise<void> => {
    const res = await fetch('/api/vault/draft-scratchpad', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doc: docJson, plainText }),
      keepalive: true,
    });
    if (!res.ok) {
      throw new Error(`فشل حفظ المسودة العامة (HTTP ${res.status})`);
    }
    // Commit React/localStorage/event state ONLY after SQLite confirms persistence,
    // and ONLY if no newer revision has been queued (prevents rev=1 from wiping rev=2 in the editor).
    if (rev === (latestRevByKeyRef.current['global'] || 0)) {
      setGlobalDraftDoc(docJson);
      try {
        localStorage.setItem(
          GLOBAL_DRAFT_STORAGE_KEY,
          JSON.stringify({ doc: docJson, plainText, updatedAt: new Date().toISOString() })
        );
        window.dispatchEvent(new Event(GLOBAL_DRAFT_EVENT));
      } catch {
        // ignore localStorage quota errors
      }
    }
  }, []);

  const commitSaveFromEditor = useCallback(
    async (
      ed: Editor | null,
      targetScope: DraftScope,
      targetMasalaId: string,
      throwOnError = false
    ): Promise<void> => {
      if (!ed || ed.isDestroyed) return;
      if (targetScope === 'local' && !targetMasalaId) return;

      let docJson: any;
      let plainText = '';
      try {
        docJson = sanitizeTipTapContent(ed.getJSON());
        plainText = extractPlainTextFromDraftDoc(docJson);
      } catch (readErr) {
        if (throwOnError) throw readErr;
        return;
      }

      const wc = computeDraftWordCount(plainText);
      const nonEmpty = hasNonEmptyDraftDoc(docJson, plainText);
      const savedDoc = nonEmpty ? docJson : null;
      const targetKey = targetScope === 'local' ? `local:${targetMasalaId}` : 'global';

      const rev = (latestRevByKeyRef.current[targetKey] || 0) + 1;
      latestRevByKeyRef.current[targetKey] = rev;
      const prevChain = saveChainByKeyRef.current[targetKey] || Promise.resolve();

      dirtyRef.current = false;
      if (loadedKeyRef.current === targetKey) {
        setSaveBadge('saving');
      }

      const writePromise = prevChain
        .catch(() => undefined)
        .then(async () => {
          if (rev < (persistedRevByKeyRef.current[targetKey] || 0)) {
            return;
          }
          if (targetScope === 'local') {
            await Promise.resolve(
              onSaveMasalaDraftRef.current(targetMasalaId, {
                draftContent: savedDoc,
                draftPlainText: plainText,
                draftWordCount: wc,
                hasDraft: nonEmpty,
              })
            );
            persistedRevByKeyRef.current[targetKey] = Math.max(
              persistedRevByKeyRef.current[targetKey] || 0,
              rev
            );
            failedLocalDraftIdsRef.current.delete(targetMasalaId);
            if (loadedKeyRef.current === targetKey && rev === latestRevByKeyRef.current[targetKey]) {
              hydratedSignatureRef.current = JSON.stringify([savedDoc, plainText]);
            }
          } else {
            await persistGlobalDoc(docJson, plainText, rev);
            persistedRevByKeyRef.current[targetKey] = Math.max(
              persistedRevByKeyRef.current[targetKey] || 0,
              rev
            );
            if (failedGlobalDraftRef.current && rev >= failedGlobalDraftRef.current.rev) {
              failedGlobalDraftRef.current = null;
            }
            if (loadedKeyRef.current === targetKey && rev === latestRevByKeyRef.current[targetKey]) {
              hydratedSignatureRef.current = JSON.stringify(docJson);
            }
          }
        });

      saveChainByKeyRef.current[targetKey] = writePromise;
      const trackedWrite = writePromise.catch((err) => {
        const queued = saveChainByKeyRef.current[targetKey];
        if (latestRevByKeyRef.current[targetKey] > rev && queued && queued !== writePromise) {
          return queued;
        }
        throw err;
      });
      inFlightDraftSavesRef.current.add(trackedWrite);
      trackVaultWrite(trackedWrite);
      try {
        await writePromise;
        if (loadedKeyRef.current === targetKey && rev === latestRevByKeyRef.current[targetKey]) {
          setSaveBadge('saved');
          window.setTimeout(() => {
            setSaveBadge((prev) => (prev === 'saved' ? 'idle' : prev));
          }, 1500);
        }
      } catch (err) {
        console.error('Draft save failed:', err);
        const superseded = latestRevByKeyRef.current[targetKey] > rev;
        if (!superseded) {
          if (targetScope === 'global') {
            if (!failedGlobalDraftRef.current || rev >= failedGlobalDraftRef.current.rev) {
              failedGlobalDraftRef.current = { docJson, plainText, rev };
            }
          } else {
            failedLocalDraftIdsRef.current.add(targetMasalaId);
          }
          if (loadedKeyRef.current === targetKey) {
            dirtyRef.current = true;
            setSaveBadge('error');
          }
        }
        if (throwOnError && !superseded) throw err;
      } finally {
        inFlightDraftSavesRef.current.delete(trackedWrite);
        if (saveChainByKeyRef.current[targetKey] === writePromise) {
          delete saveChainByKeyRef.current[targetKey];
        }
      }
    },
    [persistGlobalDoc]
  );

  const flushPendingDraftSave = useCallback(
    async (ed: Editor | null, throwOnError = false): Promise<void> => {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      if (!dirtyRef.current) {
        if (inFlightDraftSavesRef.current.size > 0) {
          const pending = Array.from(inFlightDraftSavesRef.current);
          if (throwOnError) {
            await Promise.all(pending);
          } else {
            await Promise.allSettled(pending);
          }
        }
        return;
      }
      await commitSaveFromEditor(ed, loadedScopeRef.current, loadedMasalaIdRef.current, throwOnError);
    },
    [commitSaveFromEditor]
  );

  const syncDraftSlashMenu = useCallback((ed: Editor) => {
    if (readOnlyRef.current) return;
    const { selection } = ed.state;
    if (!selection.empty || selection.$from.parent.type.name === 'toggleTitle') {
      if (slashMenuOpenRef.current) {
        setSlashMenuState((s) => ({ ...s, isOpen: false }));
      }
      return;
    }
    const textBefore = selection.$from.parent.textBetween(0, selection.$from.parentOffset, '\uFFFC');
    const detected = detectSlashTrigger(textBefore);
    if (detected.active) {
      let left = 200;
      let top = 200;
      try {
        const coords = ed.view.coordsAtPos(selection.from);
        top = coords.bottom + 8;
        left = coords.left - 160;
      } catch {
        // ignore transient coord error
      }
      setSlashMenuState({
        isOpen: true,
        query: detected.query,
        triggerLength: detected.triggerLength,
        triggerChar: detected.triggerChar || '/',
        position: { top, left },
      });
    } else if (slashMenuOpenRef.current) {
      setSlashMenuState((s) => ({ ...s, isOpen: false }));
    }
  }, []);

  const draftEditor = useEditor({
    extensions,
    shouldRerenderOnTransaction: false,
    content: EMPTY_DOC,
    editable: !readOnly,
    editorProps: {
      attributes: {
        class:
          'focus:outline-none min-h-[460px] text-gray-900 leading-relaxed font-normal selection:bg-amber-100 selection:text-amber-900',
        dir: 'rtl',
      },
      clipboardTextSerializer: (slice: any) => {
        try {
          const json = slice?.content?.toJSON ? slice.content.toJSON() : null;
          if (json) {
            const serialized = serializeProseMirrorNodeToText(json);
            if (serialized) return serialized;
          }
        } catch {
          // fallback
        }
        return slice?.content?.textBetween
          ? slice.content.textBetween(0, slice.content.size, '\n\n')
          : '';
      },
      transformPastedHTML: (html: string) => cleanPastedHtml(html),
      handlePaste: (_view: any, event: ClipboardEvent) =>
        linkTools.handlePasteStandaloneUrl(event) ||
        tryHandleMarkdownPaste(draftEditorRef.current, event),
      handleClickOn: (view: any, pos: number, _node: any, _nodePos: number, event: MouseEvent) =>
        linkTools.handleClickOnLink(view, pos, event),
    },
    onSelectionUpdate: ({ editor: ed }) => {
      wikiMenu.syncWikiMenu(ed);
      if (wikiMenu.wikiMenuOpenRef.current) {
        if (slashMenuOpenRef.current) setSlashMenuState((s) => ({ ...s, isOpen: false }));
      } else {
        syncDraftSlashMenu(ed);
      }
      scheduleFormatTick();
    },
    onUpdate: ({ editor: ed, transaction }) => {
      scheduleFormatTick();
      if (!isHydratingRef.current) {
        tryExpandDotToggleShortcut(ed);
      }
      wikiMenu.syncWikiMenu(ed);
      if (wikiMenu.wikiMenuOpenRef.current) {
        if (slashMenuOpenRef.current) setSlashMenuState((s) => ({ ...s, isOpen: false }));
      } else {
        syncDraftSlashMenu(ed);
      }
      linkTools.syncPastePopoverOnUpdate(ed, transaction);

      if (isHydratingRef.current) return;
      const plain = ed.getText().trim();
      setWordCount(computeDraftWordCount(plain));
      dirtyRef.current = true;
      setSaveBadge('saving');
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
      }
      const capturedScope = loadedScopeRef.current;
      const capturedMasalaId = loadedMasalaIdRef.current;
      pendingTimerRef.current = window.setTimeout(() => {
        pendingTimerRef.current = null;
        commitSaveFromEditor(ed, capturedScope, capturedMasalaId);
      }, 450);
    },
  });

  draftEditorRef.current = draftEditor;

  // Load content whenever Mas'alah switches or Scope changes (or external store/restore updates while clean)
  const hydratedSignatureRef = useRef<string>('');
  useEffect(() => {
    if (!draftEditor || draftEditor.isDestroyed) return;
    if (scope === 'local' && isMasalaSummary) return;

    const targetKey = scope === 'local' ? `local:${masalaId}` : 'global';
    let initialDoc: any = EMPTY_DOC;
    if (scope === 'local') {
      if (draftContent && typeof draftContent === 'object' && draftContent.type === 'doc') {
        initialDoc = sanitizeTipTapContent(draftContent);
      } else if (typeof draftPlainText === 'string' && draftPlainText.trim()) {
        const lines = draftPlainText.replace(/\r\n/g, '\n').split('\n');
        initialDoc = {
          type: 'doc',
          content: lines.map((l) =>
            l.trim()
              ? { type: 'paragraph', content: [{ type: 'text', text: l }] }
              : { type: 'paragraph' }
          ),
        };
      } else if (Array.isArray(legacyDraftNotes) && legacyDraftNotes.length > 0) {
        initialDoc = buildDraftDocFromLegacyNotes(legacyDraftNotes);
      }
    } else {
      const pendingFailedGlobal = failedGlobalDraftRef.current;
      initialDoc = pendingFailedGlobal
        ? sanitizeTipTapContent(pendingFailedGlobal.docJson)
        : globalDraftDoc && typeof globalDraftDoc === 'object' && globalDraftDoc.type === 'doc'
          ? sanitizeTipTapContent(globalDraftDoc)
          : EMPTY_DOC;
    }

    const incomingNonEmpty = hasNonEmptyDraftDoc(initialDoc, draftPlainText || '');
    const nextSignature =
      scope === 'local'
        ? JSON.stringify([
            draftContent && typeof draftContent === 'object' && draftContent.type === 'doc'
              ? initialDoc
              : null,
            typeof draftPlainText === 'string' ? draftPlainText : '',
          ])
        : JSON.stringify(globalDraftDoc ?? null);

    if (loadedKeyRef.current === targetKey) {
      // Never re-hydrate from echo props while dirty OR while a save for this key is actively in flight!
      if (dirtyRef.current || Boolean(saveChainByKeyRef.current[targetKey]) || hydratedSignatureRef.current === nextSignature) return;
      // Never wipe/teleport an actively focused draft editor on an echo prop update
      if (draftEditor.isFocused) {
        const liveDoc = sanitizeTipTapContent(draftEditor.getJSON());
        const liveSanitized = JSON.stringify([
          incomingNonEmpty ? liveDoc : null,
          extractPlainTextFromDraftDoc(liveDoc),
        ]);
        if (liveSanitized === nextSignature) {
          hydratedSignatureRef.current = nextSignature;
          return;
        }
      }
    } else {
      flushPendingDraftSave(draftEditor);
    }

    isHydratingRef.current = true;
    loadedKeyRef.current = targetKey;
    hydratedSignatureRef.current = nextSignature;
    loadedScopeRef.current = scope;
    loadedMasalaIdRef.current = masalaId;
    const restoredFailedGlobal = scope === 'global' && Boolean(failedGlobalDraftRef.current);
    const restoredFailedLocal = scope === 'local' && failedLocalDraftIdsRef.current.has(masalaId);
    const restoredFailed = restoredFailedGlobal || restoredFailedLocal;
    dirtyRef.current = restoredFailedGlobal;
    setConfirmClear(false);
    setSlashMenuState((s) => ({ ...s, isOpen: false }));

    try {
      setEditorContentCleanly(draftEditor, initialDoc);
    } catch {
      setEditorContentCleanly(draftEditor, EMPTY_DOC);
    }
    const plain = draftEditor.getText().trim();
    setWordCount(computeDraftWordCount(plain));
    setSaveBadge(restoredFailed ? 'error' : 'idle');
    isHydratingRef.current = false;
  }, [
    draftEditor,
    scope,
    masalaId,
    isMasalaSummary,
    draftContent,
    draftPlainText,
    legacyDraftNotes,
    globalDraftDoc,
    flushPendingDraftSave,
  ]);

  // Flush cleanly on close / unmount
  useEffect(() => {
    if (!isOpen && draftEditor) {
      flushPendingDraftSave(draftEditor);
    }
  }, [isOpen, draftEditor, flushPendingDraftSave]);

  useEffect(() => {
    const flushNow = (ev?: Event) => {
      const detail = (ev as CustomEvent<CloseFlushDetail> | undefined)?.detail;
      const isCloseEvent = ev?.type === 'jami-flush-before-close';
      if (draftEditor && !draftEditor.isDestroyed) {
        const res = flushPendingDraftSave(draftEditor, isCloseEvent);
        detail?.checks?.push(() => !dirtyRef.current && !failedGlobalDraftRef.current);
        if (detail && Array.isArray(detail.promises)) {
          detail.promises.push(res);
        }
      }
      if (isCloseEvent && detail && Array.isArray(detail.retries)) {
        detail.retries.push(async () => {
          const pending = failedGlobalDraftRef.current;
          if (!pending) return;
          // Skip stale retry if a newer revision already superseded it.
          if ((latestRevByKeyRef.current['global'] || 0) > pending.rev) return;
          const retryRev = (latestRevByKeyRef.current['global'] || 0) + 1;
          latestRevByKeyRef.current['global'] = retryRev;
          // Keep failedGlobalDraftRef.rev synchronized so a failed retry can be retried again on the next close.
          const updatedPending = { ...pending, rev: retryRev };
          failedGlobalDraftRef.current = updatedPending;
          const prevChain = saveChainByKeyRef.current['global'] || Promise.resolve();
          const retryPromise = prevChain
            .catch(() => undefined)
            .then(async () => {
              await persistGlobalDoc(updatedPending.docJson, updatedPending.plainText, retryRev);
              persistedRevByKeyRef.current['global'] = Math.max(
                persistedRevByKeyRef.current['global'] || 0,
                retryRev
              );
              if (failedGlobalDraftRef.current && retryRev >= failedGlobalDraftRef.current.rev) {
                failedGlobalDraftRef.current = null;
              }
              if (loadedKeyRef.current === 'global' && retryRev === latestRevByKeyRef.current['global']) {
                dirtyRef.current = false;
                setSaveBadge('saved');
              }
            })
            .catch((err) => {
              const superseded = (latestRevByKeyRef.current['global'] || 0) > retryRev;
              if (!superseded) {
                if (!failedGlobalDraftRef.current || retryRev >= failedGlobalDraftRef.current.rev) {
                  failedGlobalDraftRef.current = updatedPending;
                }
                if (loadedKeyRef.current === 'global') {
                  dirtyRef.current = true;
                  setSaveBadge('error');
                }
                throw err;
              }
            });
          saveChainByKeyRef.current['global'] = retryPromise;
          inFlightDraftSavesRef.current.add(retryPromise);
          trackVaultWrite(retryPromise);
          try {
            await retryPromise;
          } finally {
            inFlightDraftSavesRef.current.delete(retryPromise);
            if (saveChainByKeyRef.current['global'] === retryPromise) {
              delete saveChainByKeyRef.current['global'];
            }
          }
        });
      }
    };
    window.addEventListener('pagehide', flushNow);
    window.addEventListener('beforeunload', flushNow);
    window.addEventListener('jami-flush-before-close', flushNow);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      window.removeEventListener('beforeunload', flushNow);
      window.removeEventListener('jami-flush-before-close', flushNow);
      flushNow();
    };
  }, [draftEditor, flushPendingDraftSave, persistGlobalDoc]);

  // Close all popovers on outside click
  useEffect(() => {
    const anyOpen =
      showStyleMenu ||
      showColorMenu ||
      showHighlightMenu ||
      showBlocksMenu ||
      showSendMenu ||
      linkTools.showLinkPopover;
    if (!anyOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[data-draft-popover="true"]')) return;
      setShowStyleMenu(false);
      setShowColorMenu(false);
      setShowHighlightMenu(false);
      setShowBlocksMenu(false);
      setShowSendMenu(false);
      linkTools.setShowLinkPopover(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [
    showStyleMenu,
    showColorMenu,
    showHighlightMenu,
    showBlocksMenu,
    showSendMenu,
    linkTools.showLinkPopover,
  ]);

  const closeAllMenus = () => {
    setShowStyleMenu(false);
    setShowColorMenu(false);
    setShowHighlightMenu(false);
    setShowBlocksMenu(false);
    setShowSendMenu(false);
    linkTools.setShowLinkPopover(false);
  };

  const editorContextValue: EditorContextSettings = useMemo(
    () => ({
      fontFamily: settings?.fontFamily,
      fontSize: settings?.fontSize,
      lineHeight: settings?.lineHeight,
      defaultMediaSpeed: settings?.defaultMediaSpeed ?? 1,
      mediaSkipSeconds: settings?.mediaSkipSeconds ?? 5,
      mediaDefaultLoop: settings?.mediaDefaultLoop ?? false,
      defaultVideoWidth: settings?.defaultVideoWidth ?? 'full',
      defaultImageWidth: settings?.defaultImageWidth ?? 'full',
      showMediaSourceBar: false,
      autoExpandMediaAdvancedTray: false,
      enableFootnoteHoverPreview: true,
      newToggleDefaultOpen: settings?.newToggleDefaultOpen !== false,
      __isReadingMode: false,
    }),
    [settings]
  );

  const toggleSummary = useMemo(() => {
    if (!draftEditor || draftEditor.isDestroyed) return { total: 0, nextOpen: false };
    try {
      return summarizeToggleOpenStates(draftEditor.state.doc);
    } catch {
      return { total: 0, nextOpen: false };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftEditor, wordCount]);

  if (!isOpen) return null;

  const activeHeadingLevel =
    HEADING_LEVEL_OPTIONS.find((opt) =>
      opt.level === 0
        ? !draftEditor?.isActive('heading')
        : Boolean(draftEditor?.isActive('heading', { level: opt.level }))
    ) || HEADING_LEVEL_OPTIONS[0];

  const activeColor = (draftEditor?.getAttributes('textStyle')?.color as string | undefined) || '';
  const activeHighlight =
    (draftEditor?.getAttributes('highlight')?.color as string | undefined) || '';

  const handleToggleAllTogglesInDraft = () => {
    if (!draftEditor || draftEditor.isDestroyed || toggleSummary.total === 0) return;
    const nextOpen = toggleSummary.nextOpen;
    const { tr, doc } = draftEditor.state;
    let changed = false;
    doc.descendants((node, pos) => {
      if (node.type.name === 'toggle' && (node.attrs.open !== false) !== nextOpen) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, open: nextOpen });
        changed = true;
      }
      return true;
    });
    if (changed) draftEditor.view.dispatch(tr);
  };

  const extractDraftPayloadNodes = (): { nodes: any[]; titleHint: string } => {
    if (!draftEditor || draftEditor.isDestroyed) return { nodes: [], titleHint: 'من المسودة' };
    const { from, to, empty } = draftEditor.state.selection;
    if (!empty && to > from) {
      const slice = draftEditor.state.doc.slice(from, to);
      const rawJson = slice.content.toJSON() as any[];
      const nodes = Array.isArray(rawJson) && rawJson.length > 0 ? rawJson : [];
      const firstText = draftEditor.state.doc.textBetween(from, to, '\n').trim().split('\n')[0] || '';
      return {
        nodes,
        titleHint: firstText.slice(0, 56) || 'مقتطع من المسودة',
      };
    }

    const fullJson = sanitizeTipTapContent(draftEditor.getJSON());
    const contentNodes = Array.isArray(fullJson?.content) ? fullJson.content : [];
    const firstLine = draftEditor.getText().trim().split('\n').find((l) => l.trim()) || '';
    return {
      nodes: contentNodes,
      titleHint: firstLine.slice(0, 56) || `مسودة: ${masalaTitle || 'المسألة'}`,
    };
  };

  const handleSendToMainEditor = (mode: 'blocks' | 'quote' | 'toggle' | 'benefit') => {
    setShowSendMenu(false);
    if (!mainEditor || mainEditor.isDestroyed || readOnly) return;
    const { nodes, titleHint } = extractDraftPayloadNodes();
    if (!nodes || nodes.length === 0) {
      showTempNotice('ورقة المسودة فارغة');
      return;
    }

    if (mode === 'blocks') {
      mainEditor.chain().focus().insertContent(nodes).run();
      showTempNotice('تم إرسال المحتوى إلى المسألة عند موضع المؤشر');
      return;
    }

    if (mode === 'quote') {
      mainEditor
        .chain()
        .focus()
        .insertContent({
          type: 'scholarlyQuote',
          attrs: { source: '' },
          content: nodes,
        })
        .run();
      showTempNotice('تم إدراج المحتوى كنص مقتبس في المسألة');
      return;
    }

    if (mode === 'benefit') {
      mainEditor
        .chain()
        .focus()
        .insertContent({
          type: 'callout',
          attrs: { type: 'benefit' },
          content: nodes,
        })
        .run();
      showTempNotice('تم إدراج المحتوى كفائدة نفيسة في المسألة');
      return;
    }

    mainEditor
      .chain()
      .focus()
      .insertContent({
        type: 'toggle',
        attrs: { title: titleHint, open: true },
        content: [
          {
            type: 'toggleTitle',
            attrs: { level: 0 },
            content: [{ type: 'text', text: titleHint }],
          },
          {
            type: 'toggleBody',
            content: nodes,
          },
        ],
      })
      .run();
    showTempNotice('تم إدراج المحتوى داخل قائمة مطوية في المسألة');
  };

  const handlePullFromMainEditor = () => {
    if (!mainEditor || mainEditor.isDestroyed || !draftEditor || draftEditor.isDestroyed) return;
    const { from, to, empty } = mainEditor.state.selection;
    if (empty || to <= from) {
      showTempNotice('ظلّل نصاً أو فقرة داخل المسألة أولاً لجلبه هنا');
      return;
    }
    const slice = mainEditor.state.doc.slice(from, to);
    const jsonNodes = slice.content.toJSON() as any[];
    if (!Array.isArray(jsonNodes) || jsonNodes.length === 0) return;
    draftEditor.chain().focus().insertContent(jsonNodes).run();
    showTempNotice('تم جلب المحدد إلى ورقة المسودة');
  };

  const handleCopyWholeDraft = async () => {
    setShowSendMenu(false);
    if (!draftEditor || draftEditor.isDestroyed) return;
    const txt = draftEditor.getText().trim();
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopiedPaper(true);
      window.setTimeout(() => setCopiedPaper(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleClearPaper = () => {
    if (!draftEditor || draftEditor.isDestroyed) return;
    draftEditor.commands.setContent(EMPTY_DOC, { emitUpdate: true });
    setConfirmClear(false);
    showTempNotice('تم تفريغ ورقة المسودة');
  };

  const activePaperBg =
    DRAFT_PAPER_THEMES.find((t) => t.id === paperTheme)?.bg || '#FFFDF8';
  const deskCanvasColor = resolveMasailCanvasColor(settings?.readingCanvasWarmth);
  const effectiveDraftFontSize = Math.max(14, Math.min(28, (settings?.fontSize || 19) + fontDelta));

  const paperFontStyle: React.CSSProperties = {
    fontFamily: `"${settings?.fontFamily || 'Amiri'}", "Amiri", "Traditional Arabic", serif`,
    fontSize: `${effectiveDraftFontSize}px`,
    lineHeight: settings?.lineHeight || 1.85,
    backgroundColor: activePaperBg,
    ['--paper-pad-x' as any]: '44px',
    ['--paper-pad-y' as any]: '28px',
    ['--editor-p-spacing' as any]: `${settings?.paragraphSpacing ?? 10}px`,
  };

  const widthClass = isPinned
    ? widthPreset === 'compact'
      ? 'w-80 md:w-[400px]'
      : widthPreset === 'wide'
        ? 'w-full md:w-[62%]'
        : 'w-full md:w-[49%]'
    : widthPreset === 'compact'
      ? 'w-80 md:w-[420px]'
      : widthPreset === 'wide'
        ? 'w-[92vw] md:w-[780px]'
        : 'w-[92vw] md:w-[600px]';

  const containerClass = isPinned
    ? `relative top-0 bottom-auto h-full border-r border-[#DFD2BC] shadow-none flex flex-col transition-[width] duration-150 z-10 panel-enter shrink-0 ${widthClass}`
    : `absolute top-3 bottom-3 left-3 z-40 border border-[#DFD2BC] rounded-2xl overflow-hidden shadow-2xl shadow-stone-900/15 flex flex-col transition-[width] duration-150 modal-enter ${widthClass}`;

  const fmtBtn = (active: boolean) =>
    `h-7 min-w-7 px-1 inline-flex items-center justify-center rounded-md transition-colors cursor-pointer ${
      active
        ? 'bg-[#8A4A1F] text-[#FFFBF4] shadow-2xs'
        : 'text-[#524234] hover:text-[#2E241B] hover:bg-[#EAE0CE]'
    }`;

  const handleChangePaperTheme = (id: DraftPaperTheme) => {
    setPaperTheme(id);
    try {
      localStorage.setItem(DRAFT_PAPER_BG_KEY, id);
    } catch {
      // ignore
    }
  };

  const handleStepFontDelta = (step: number) => {
    setFontDelta((prev) => {
      const next = Math.max(-5, Math.min(8, prev + step));
      try {
        localStorage.setItem(DRAFT_PAPER_FONT_DELTA_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  return (
    <aside
      id="masala-draft-paper"
      data-testid="masala-draft-paper"
      data-editor-pane-id="draft-paper"
      className={containerClass}
      style={{ direction: 'rtl', backgroundColor: deskCanvasColor }}
    >
      {/* Top Paper Desk Header (warm parchment matching the main editor) */}
      <div className="px-3 py-2 border-b border-[#DFD2BC] bg-[#F7F1E5]/95 flex items-center justify-between gap-2 shrink-0 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <div className="inline-flex items-center p-0.5 rounded-lg bg-stone-200/60 border border-stone-200/80">
            <button
              type="button"
              onClick={() => setScope('local')}
              className={`inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                scope === 'local'
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
              title="مسودة خاصة بهذه المسألة وتُحفظ داخلها"
            >
              <FileText size={11.5} className={scope === 'local' ? 'text-amber-700' : ''} />
              <span>مسودة المسألة</span>
            </button>
            <button
              type="button"
              onClick={() => setScope('global')}
              className={`inline-flex items-center gap-1 h-6 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                scope === 'global'
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-500 hover:text-stone-800'
              }`}
              title="ورقة مسودة عامة مشتركة عبر جميع المسائل"
            >
              <Globe size={11.5} className={scope === 'global' ? 'text-sky-700' : ''} />
              <span>عامة</span>
            </button>
          </div>

          <span className="text-[11px] text-stone-500 font-mono tabular-nums">
            {wordCount} كلمة
          </span>

          {saveBadge === 'saving' && (
            <span className="text-[10.5px] text-amber-700 font-medium">حفظ...</span>
          )}
          {saveBadge === 'saved' && (
            <span className="text-[10.5px] text-emerald-700 font-medium">تم الحفظ</span>
          )}
          {saveBadge === 'error' && (
            <span className="text-[10.5px] text-rose-700 font-bold">فشل الحفظ</span>
          )}
        </div>

        {/* Right Controls: Paper Tint, Font Size, Width Presets, Pin, Close */}
        <div className="flex items-center gap-1 shrink-0">
          {/* Paper tint swatches */}
          <div
            className="hidden sm:inline-flex items-center gap-1 px-1.5 h-6 rounded-lg bg-stone-100 border border-stone-200/80"
            title="لون خلفية ورقة المسودة"
          >
            {DRAFT_PAPER_THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => handleChangePaperTheme(t.id)}
                title={t.label}
                aria-label={t.label}
                className={`w-3.5 h-3.5 rounded-full border border-stone-300/90 cursor-pointer transition-transform ${t.dot} ${
                  paperTheme === t.id ? 'ring-2 ring-amber-600 scale-110' : 'opacity-75 hover:opacity-100'
                }`}
              />
            ))}
          </div>

          {/* Font size stepper */}
          <div className="inline-flex items-center rounded-lg bg-stone-100 border border-stone-200/80 h-6 px-0.5 text-[10.5px] text-stone-600">
            <button
              type="button"
              onClick={() => handleStepFontDelta(-1)}
              title="تصغير خط المسودة"
              className="px-1.5 hover:text-stone-900 font-bold cursor-pointer"
            >
              A-
            </button>
            <span className="font-mono text-[10px] text-stone-400 px-0.5 tabular-nums">
              {effectiveDraftFontSize}
            </span>
            <button
              type="button"
              onClick={() => handleStepFontDelta(1)}
              title="تكبير خط المسودة"
              className="px-1.5 hover:text-stone-900 font-bold cursor-pointer"
            >
              A+
            </button>
          </div>

          <div
            className="hidden sm:inline-flex items-center p-0.5 rounded-lg bg-stone-100 border border-stone-200/80"
            title="عرض ورقة المسودة"
          >
            {(
              [
                ['compact', 'ضيق'],
                ['half', 'نصف'],
                ['wide', 'واسع'],
              ] as Array<[PaperWidthPreset, string]>
            ).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                onClick={() => setWidthPreset(preset)}
                className={`px-1.5 h-5 rounded text-[10.5px] font-medium transition-colors cursor-pointer ${
                  widthPreset === preset
                    ? 'bg-stone-900 text-white'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {onTogglePinned && (
            <button
              type="button"
              onClick={onTogglePinned}
              title={isPinned ? 'فك التثبيت كورقة عائمة' : 'تثبيت كورقة موازية للمسألة'}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isPinned
                  ? 'text-amber-900 bg-amber-50 ring-1 ring-inset ring-amber-200/80'
                  : 'text-stone-400 hover:text-stone-800 hover:bg-stone-200/60'
              }`}
            >
              {isPinned ? <Pin size={13.5} /> : <PinOff size={13.5} />}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              flushPendingDraftSave(draftEditor);
              onClose();
            }}
            title="إغلاق ورقة المسودة (Ctrl+Shift+D)"
            className="p-1.5 text-stone-400 hover:text-stone-800 hover:bg-stone-200/60 rounded-lg transition-colors cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Full Scholarly Draft Toolbar (Toggles, Scholarly Ink Colors, Highlights, Callouts, Align, Bridge) */}
      {!readOnly && draftEditor && (
        <div className="px-3 py-1.5 border-b border-[#DFD2BC] bg-[#FAF4E8]/95 space-y-1.5 shrink-0">
          {/* Row 1: Core Formatting, Toggles, Ink Colors, Highlights, Lists & Blocks */}
          <div className="flex items-center gap-0.5 flex-wrap">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().undo().run()}
              disabled={!draftEditor.can().undo()}
              title="تراجع (Ctrl+Z)"
              className={`${fmtBtn(false)} disabled:opacity-30`}
            >
              <Undo2 size={13} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().redo().run()}
              disabled={!draftEditor.can().redo()}
              title="إعادة (Ctrl+Y)"
              className={`${fmtBtn(false)} disabled:opacity-30`}
            >
              <Redo2 size={13} />
            </button>

            <span className="h-4 w-px bg-stone-200 mx-0.5" />

            {/* Style / Heading Dropdown */}
            <div className="relative" data-draft-popover="true">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = !showStyleMenu;
                  closeAllMenus();
                  setShowStyleMenu(next);
                }}
                className="h-7 px-2 rounded-md border border-stone-200/80 bg-stone-50/70 hover:bg-stone-100 text-[11px] font-semibold text-stone-700 inline-flex items-center gap-1 cursor-pointer"
                title="نوع الفقرة أو العنوان"
              >
                <span>{activeHeadingLevel.shortLabel}</span>
                <ChevronDown size={11} />
              </button>

              {showStyleMenu && (
                <div
                  data-draft-popover="true"
                  className="absolute right-0 top-full mt-1 w-56 bg-white border border-stone-200/90 rounded-xl shadow-xl p-1.5 z-50 space-y-0.5"
                >
                  {HEADING_LEVEL_OPTIONS.map((opt) => {
                    const active =
                      opt.level === 0
                        ? !draftEditor.isActive('heading')
                        : draftEditor.isActive('heading', { level: opt.level });
                    return (
                      <button
                        key={opt.level}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          if (opt.level === 0) {
                            draftEditor.chain().focus().setParagraph().run();
                          } else {
                            draftEditor
                              .chain()
                              .focus()
                              .toggleHeading({ level: opt.level as 1 | 2 | 3 | 4 | 5 | 6 })
                              .run();
                          }
                          setShowStyleMenu(false);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-right cursor-pointer ${
                          active ? 'bg-amber-50 text-amber-950' : 'hover:bg-stone-50'
                        }`}
                      >
                        <span className={opt.previewClass}>{opt.shortLabel}</span>
                        <span className="font-mono text-[10px] text-stone-400">{opt.tag}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <span className="h-4 w-px bg-stone-200 mx-0.5" />

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().toggleBold().run()}
              title="عريض (Ctrl+B)"
              className={fmtBtn(draftEditor.isActive('bold'))}
            >
              <Bold size={13} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().toggleItalic().run()}
              title="مائل (Ctrl+I)"
              className={fmtBtn(draftEditor.isActive('italic'))}
            >
              <Italic size={13} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().toggleUnderline().run()}
              title="تسطير (Ctrl+U)"
              className={fmtBtn(draftEditor.isActive('underline'))}
            >
              <UnderlineIcon size={13} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().toggleStrike().run()}
              title="يتوسطه خط"
              className={fmtBtn(draftEditor.isActive('strike'))}
            >
              <Strikethrough size={13} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().toggleCode().run()}
              title="نص برمجي / مميز"
              className={fmtBtn(draftEditor.isActive('code'))}
            >
              <Code size={13} />
            </button>

            <span className="h-4 w-px bg-stone-200 mx-0.5" />

            {/* Full 20-Ink Text Color Picker */}
            <div className="relative" data-draft-popover="true">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = !showColorMenu;
                  closeAllMenus();
                  setShowColorMenu(next);
                }}
                title="ألوان الحبر العلمي للنص"
                className={fmtBtn(showColorMenu || Boolean(activeColor))}
              >
                <span className="flex flex-col items-center leading-none">
                  <Palette size={12.5} />
                  <span
                    className="w-3.5 h-[2.5px] rounded-full mt-0.5"
                    style={{ backgroundColor: activeColor || '#78350F' }}
                  />
                </span>
              </button>

              {showColorMenu && (
                <div
                  data-draft-popover="true"
                  className="absolute right-0 top-full mt-1 w-64 bg-white border border-stone-200/90 rounded-xl shadow-xl p-2.5 z-50 space-y-2"
                >
                  <div className="flex items-center justify-between text-[11px] font-bold text-stone-600 border-b border-stone-100 pb-1">
                    <span>ألوان الحبر العلمي</span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        draftEditor.chain().focus().unsetColor().run();
                        setShowColorMenu(false);
                      }}
                      className="inline-flex items-center gap-1 text-[10.5px] text-stone-500 hover:text-stone-900 cursor-pointer"
                    >
                      <RotateCcw size={10.5} />
                      <span>افتراضي</span>
                    </button>
                  </div>
                  {SCHOLARLY_COLOR_GROUPS.map((grp) => (
                    <div key={grp.title} className="space-y-1">
                      <div className="text-[10px] text-stone-400 font-semibold">{grp.title}</div>
                      <div className="grid grid-cols-5 gap-1.5">
                        {grp.colors.map((c) => (
                          <button
                            key={c.color}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              draftEditor.chain().focus().setColor(c.color).run();
                              setShowColorMenu(false);
                            }}
                            title={c.name}
                            className={`h-6 rounded-md border transition-transform hover:scale-105 cursor-pointer flex items-center justify-center ${
                              activeColor === c.color
                                ? 'ring-2 ring-stone-900 border-white'
                                : 'border-stone-200/80'
                            }`}
                            style={{ backgroundColor: c.color }}
                          >
                            {activeColor === c.color && <Check size={11} className="text-white" />}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Full 9-Ink Highlight Picker */}
            <div className="relative" data-draft-popover="true">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = !showHighlightMenu;
                  closeAllMenus();
                  setShowHighlightMenu(next);
                }}
                title="ألوان التظليل خلف النص"
                className={fmtBtn(showHighlightMenu || Boolean(activeHighlight))}
              >
                <span className="flex flex-col items-center leading-none">
                  <Highlighter size={12.5} />
                  <span
                    className="w-3.5 h-[2.5px] rounded-full mt-0.5"
                    style={{ backgroundColor: activeHighlight || '#FACC15' }}
                  />
                </span>
              </button>

              {showHighlightMenu && (
                <div
                  data-draft-popover="true"
                  className="absolute right-0 top-full mt-1 w-60 bg-white border border-stone-200/90 rounded-xl shadow-xl p-2.5 z-50 space-y-2"
                >
                  <div className="flex items-center justify-between text-[11px] font-bold text-stone-600 border-b border-stone-100 pb-1">
                    <span>ألوان التظليل</span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        draftEditor.chain().focus().unsetHighlight().run();
                        setShowHighlightMenu(false);
                      }}
                      className="inline-flex items-center gap-1 text-[10.5px] text-rose-600 hover:text-rose-800 cursor-pointer"
                    >
                      <X size={10.5} />
                      <span>إزالة</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {SCHOLARLY_HIGHLIGHT_COLORS.map((h) => (
                      <button
                        key={h.color}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          draftEditor.chain().focus().toggleHighlight({ color: h.color }).run();
                          setShowHighlightMenu(false);
                        }}
                        title={h.name}
                        className={`px-1.5 py-1 rounded-lg border text-[10.5px] font-semibold text-stone-800 flex items-center justify-center transition-transform hover:scale-[1.03] cursor-pointer ${
                          activeHighlight === h.color
                            ? 'ring-2 ring-stone-900 border-white'
                            : 'border-stone-200/90'
                        }`}
                        style={{ backgroundColor: h.color }}
                      >
                        {h.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <span className="h-4 w-px bg-stone-200 mx-0.5" />

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().toggleBulletList().run()}
              title="قائمة نقطية"
              className={fmtBtn(draftEditor.isActive('bulletList'))}
            >
              <List size={13} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().toggleOrderedList().run()}
              title="قائمة مرقمة"
              className={fmtBtn(draftEditor.isActive('orderedList'))}
            >
              <ListOrdered size={13} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().toggleTaskList().run()}
              title="قائمة مهام"
              className={fmtBtn(draftEditor.isActive('taskList'))}
            >
              <CheckSquare size={13} />
            </button>

            <span className="h-4 w-px bg-stone-200 mx-0.5" />

            {/* Dedicated Toggle Insert + Collapse/Expand All */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                draftEditor
                  .chain()
                  .focus()
                  .insertToggleBlock({
                    title: '',
                    open: settings?.newToggleDefaultOpen !== false,
                  })
                  .run()
              }
              title="إدراج قائمة مطوية (Toggle)"
              className="h-7 px-2 rounded-md border border-stone-200/90 bg-stone-50 hover:bg-amber-50 hover:border-amber-300 text-stone-700 hover:text-amber-900 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <ChevronDownSquare size={13} className="text-amber-700" />
              <span>مطوية</span>
            </button>

            {toggleSummary.total > 0 && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleToggleAllTogglesInDraft}
                title={toggleSummary.nextOpen ? 'فتح جميع المطويات' : 'طي جميع المطويات'}
                className={fmtBtn(false)}
              >
                {toggleSummary.nextOpen ? (
                  <ChevronsUpDown size={13} />
                ) : (
                  <ChevronsDownUp size={13} />
                )}
              </button>
            )}

            {/* Rich Blocks Menu (Quote, Callouts, Table, Divider, Date) */}
            <div className="relative" data-draft-popover="true">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const next = !showBlocksMenu;
                  closeAllMenus();
                  setShowBlocksMenu(next);
                }}
                title="إدراج كتل علمية (اقتباس، فائدة، تنبيه، جدول، تاريخ...)"
                className="h-7 px-2 rounded-md border border-stone-200/80 bg-stone-50/70 hover:bg-stone-100 text-[11px] font-semibold text-stone-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus size={12} className="text-emerald-700" />
                <span>كتلة</span>
                <ChevronDown size={10.5} />
              </button>

              {showBlocksMenu && (
                <div
                  data-draft-popover="true"
                  className="absolute right-0 top-full mt-1 w-52 bg-white border border-stone-200/90 rounded-xl shadow-xl p-1.5 z-50 text-xs space-y-0.5"
                >
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      draftEditor
                        .chain()
                        .focus()
                        .insertContent({
                          type: 'scholarlyQuote',
                          attrs: { source: '' },
                          content: [{ type: 'paragraph' }],
                        })
                        .run();
                      setShowBlocksMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-stone-100 rounded-lg cursor-pointer"
                  >
                    <Quote size={13.5} className="text-amber-700 shrink-0" />
                    <span>نص مقتبس وموثّق</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      draftEditor
                        .chain()
                        .focus()
                        .insertContent({
                          type: 'callout',
                          attrs: { type: 'benefit' },
                          content: [{ type: 'paragraph' }],
                        })
                        .run();
                      setShowBlocksMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-emerald-50/70 rounded-lg cursor-pointer"
                  >
                    <Lightbulb size={13.5} className="text-emerald-600 shrink-0" />
                    <span>فائدة نفيسة</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      draftEditor
                        .chain()
                        .focus()
                        .insertContent({
                          type: 'callout',
                          attrs: { type: 'alert' },
                          content: [{ type: 'paragraph' }],
                        })
                        .run();
                      setShowBlocksMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-rose-50/70 rounded-lg cursor-pointer"
                  >
                    <AlertCircle size={13.5} className="text-rose-600 shrink-0" />
                    <span>تنبيه محقق</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      draftEditor
                        .chain()
                        .focus()
                        .insertContent({
                          type: 'callout',
                          attrs: { type: 'quote' },
                          content: [{ type: 'paragraph' }],
                        })
                        .run();
                      setShowBlocksMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-blue-50/70 rounded-lg cursor-pointer"
                  >
                    <BookOpen size={13.5} className="text-blue-600 shrink-0" />
                    <span>نقل وتحقيق</span>
                  </button>
                  <div className="my-1 border-t border-stone-100" />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      draftEditor
                        .chain()
                        .focus()
                        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                        .run();
                      setShowBlocksMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-stone-100 rounded-lg cursor-pointer"
                  >
                    <Table2 size={13.5} className="text-teal-700 shrink-0" />
                    <span>إدراج جدول (3×3)</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      draftEditor
                        .chain()
                        .focus()
                        .insertContent({
                          type: 'dateChip',
                          attrs: { isoDate: getTodayIsoDate(), calendarMode: 'gregorian' },
                        })
                        .run();
                      setShowBlocksMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-stone-100 rounded-lg cursor-pointer"
                  >
                    <Calendar size={13.5} className="text-amber-700 shrink-0" />
                    <span>تاريخ اليوم</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      draftEditor
                        .chain()
                        .focus()
                        .insertContent([{ type: 'divider' }, { type: 'paragraph' }])
                        .run();
                      setShowBlocksMenu(false);
                    }}
                    className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-600 hover:bg-stone-100 rounded-lg cursor-pointer"
                  >
                    <Minus size={13.5} className="text-stone-400 shrink-0" />
                    <span>فاصل مباحث</span>
                  </button>
                </div>
              )}
            </div>

            <QuickLinkToolbarControl
              editor={draftEditor}
              isOpen={linkTools.showLinkPopover}
              onToggle={() => {
                closeAllMenus();
                linkTools.toggleLinkPopover();
              }}
              onClose={() => linkTools.setShowLinkPopover(false)}
              buttonClassName={fmtBtn(linkTools.showLinkPopover || draftEditor.isActive('link'))}
              popoverAttr={{ 'data-draft-popover': 'true' }}
            />

            <span className="h-4 w-px bg-stone-200 mx-0.5" />

            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().setTextAlign('right').run()}
              title="محاذاة لليمين"
              className={fmtBtn(draftEditor.isActive({ textAlign: 'right' }))}
            >
              <AlignRight size={12.5} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().setTextAlign('center').run()}
              title="توسيط"
              className={fmtBtn(draftEditor.isActive({ textAlign: 'center' }))}
            >
              <AlignCenter size={12.5} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().setTextAlign('left').run()}
              title="محاذاة لليسار"
              className={fmtBtn(draftEditor.isActive({ textAlign: 'left' }))}
            >
              <AlignLeft size={12.5} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().setTextAlign('justify').run()}
              title="ضبط"
              className={fmtBtn(draftEditor.isActive({ textAlign: 'justify' }))}
            >
              <AlignJustify size={12.5} />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => draftEditor.chain().focus().unsetAllMarks().clearNodes().run()}
              title="إزالة التنسيق"
              className={fmtBtn(false)}
            >
              <RemoveFormatting size={12.5} />
            </button>
          </div>

          {/* Row 2: Bidirectional Bridge with Main Mas'alah Paper */}
          <div className="flex items-center justify-between gap-1.5 flex-wrap pt-1 border-t border-stone-100">
            <div className="flex items-center gap-1 flex-wrap">
              {mainEditor && (
                <button
                  type="button"
                  onClick={handlePullFromMainEditor}
                  title="جلب النص المحدد من المسألة الرئيسية إلى ورقة المسودة"
                  className="inline-flex items-center gap-1 h-6.5 px-2 rounded-md border border-stone-200/90 bg-stone-50 hover:bg-stone-100 text-[11px] font-medium text-stone-700 cursor-pointer transition-colors"
                >
                  <ArrowLeft size={11.5} className="text-stone-500" />
                  <span>جلب المحدد من المسألة</span>
                </button>
              )}

              {mainEditor && (
                <div className="relative flex items-center" data-draft-popover="true">
                  <button
                    type="button"
                    onClick={() => handleSendToMainEditor('blocks')}
                    title="إدراج المحدد (أو المسودة كاملة) في المسألة عند موضع المؤشر"
                    className="inline-flex items-center gap-1 h-6.5 px-2.5 rounded-r-md border border-amber-300/80 bg-amber-50/80 hover:bg-amber-100 text-[11px] font-semibold text-amber-900 cursor-pointer transition-colors"
                  >
                    <ArrowRight size={11.5} />
                    <span>إدراج في المسألة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !showSendMenu;
                      closeAllMenus();
                      setShowSendMenu(next);
                    }}
                    title="خيارات الإدراج في المسألة"
                    className="inline-flex items-center justify-center h-6.5 w-5 rounded-l-md border border-r-0 border-amber-300/80 bg-amber-50/80 hover:bg-amber-100 text-amber-800 cursor-pointer transition-colors"
                  >
                    <ChevronDown size={11} />
                  </button>

                  {showSendMenu && (
                    <div
                      data-draft-popover="true"
                      className="absolute right-0 top-full mt-1 w-56 bg-white border border-stone-200/90 rounded-xl shadow-xl p-1.5 z-50 text-xs space-y-0.5"
                    >
                      <button
                        type="button"
                        onClick={() => handleSendToMainEditor('blocks')}
                        className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-stone-100 rounded-lg cursor-pointer"
                      >
                        <FileText size={13} className="text-stone-500" />
                        <span>إدراج كمتن حر عند المؤشر</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSendToMainEditor('quote')}
                        className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-stone-100 rounded-lg cursor-pointer"
                      >
                        <Quote size={13} className="text-amber-700" />
                        <span>إدراج كنص مقتبس وموثّق</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSendToMainEditor('benefit')}
                        className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-emerald-50/70 rounded-lg cursor-pointer"
                      >
                        <Lightbulb size={13} className="text-emerald-600" />
                        <span>إدراج كفائدة نفيسة</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSendToMainEditor('toggle')}
                        className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-stone-100 rounded-lg cursor-pointer"
                      >
                        <ChevronDownSquare size={13} className="text-stone-600" />
                        <span>إدراج كقائمة مطوية (Toggle)</span>
                      </button>
                      <div className="my-1 border-t border-stone-100" />
                      <button
                        type="button"
                        onClick={() => void handleCopyWholeDraft()}
                        className="w-full flex items-center gap-2 px-2 py-1.5 text-right text-stone-700 hover:bg-stone-100 rounded-lg cursor-pointer"
                      >
                        <Copy size={13} className="text-stone-500" />
                        <span>نسخ كل نص الورقة</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCopyWholeDraft()}
                title="نسخ نص المسودة"
                className="p-1 text-stone-400 hover:text-stone-800 hover:bg-stone-100 rounded-md cursor-pointer transition-colors"
              >
                {copiedPaper ? (
                  <Check size={13} className="text-emerald-600" />
                ) : (
                  <Copy size={13} />
                )}
              </button>

              {confirmClear ? (
                <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-md px-1.5 py-0.5 text-[10.5px]">
                  <button
                    type="button"
                    onClick={handleClearPaper}
                    className="text-rose-700 font-bold hover:underline cursor-pointer"
                  >
                    تأكيد المسح
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="text-stone-500 hover:text-stone-800 cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  title="تفريغ ورقة المسودة"
                  className="p-1 text-stone-400 hover:text-rose-600 hover:bg-rose-50 rounded-md cursor-pointer transition-colors"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div className="px-3 py-1 bg-amber-50 border-b border-amber-200/70 text-[11px] font-medium text-amber-900 shrink-0">
          {notice}
        </div>
      )}

      {/* Floating Selection Bubble Menu & Slash Commands inside Draft Paper */}
      {!readOnly && draftEditor && !draftEditor.isDestroyed && !(scope === 'local' && isMasalaSummary) && (
        <>
          <SelectionBubbleMenu
            editor={draftEditor}
            isSuppressed={slashMenuState.isOpen || linkTools.hasActiveOverlay}
            quickInkColor={settings?.quickInkColor || DEFAULT_QUICK_INK_COLOR}
            quickInkShortcut={settings?.quickInkShortcut || DEFAULT_QUICK_INK_SHORTCUT}
          />
          <SlashCommandMenu
            editor={draftEditor}
            isOpen={slashMenuState.isOpen}
            filterQuery={slashMenuState.query}
            triggerLength={slashMenuState.triggerLength}
            triggerChar={slashMenuState.triggerChar}
            onClose={() => setSlashMenuState((s) => ({ ...s, isOpen: false }))}
            position={slashMenuState.position}
            onTriggerImageUpload={() => showTempNotice('لإدراج صورة أو ملف استخدم المسألة الرئيسية')}
            onTriggerLinkInsert={() => linkTools.openLinkPopover()}
            onTriggerEmbedInsert={() => linkTools.setEmbedDialogMode('embed')}
            onTriggerBookmarkInsert={() => linkTools.setEmbedDialogMode('bookmark')}
            onTriggerDateInsert={() => {
              draftEditor
                .chain()
                .focus()
                .insertContent({
                  type: 'dateChip',
                  attrs: { isoDate: getTodayIsoDate(), calendarMode: 'gregorian' },
                })
                .run();
            }}
            keyHandlerRef={slashKeyHandlerRef}
            paneId="draft-paper"
          />
          {wikiMenu.popoverElement}
          <EditorLinkOverlays
            editor={draftEditor}
            readOnly={readOnly}
            pasteLinkState={linkTools.pasteLinkState}
            onChoosePaste={linkTools.handlePasteLinkChoice}
            onDismissPaste={() => linkTools.setPasteLinkState(null)}
            embedDialogMode={linkTools.embedDialogMode}
            onConfirmEmbed={linkTools.handleConfirmEmbedDialog}
            onCloseEmbed={() => linkTools.setEmbedDialogMode(null)}
            activeLinkCard={linkTools.activeLinkCard}
            onCloseLinkCard={() => linkTools.setActiveLinkCard(null)}
          />
        </>
      )}

      {/* Actual Editable Paper Surface with Notion 6-Dot Handles */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-3 sm:p-4">
        <EditorSettingsContext.Provider value={editorContextValue}>
          <div
            ref={draftSurfaceRef}
            data-testid="draft-paper-surface"
            data-notion-blocks-active={!readOnly ? 'true' : 'false'}
            onClick={(e) => {
              const target = e.target as HTMLElement | null;
              if (target?.closest('.ProseMirror')) return;
              if (draftEditor && !draftEditor.isDestroyed && !draftEditor.isFocused) {
                draftEditor.commands.focus();
              }
            }}
            style={paperFontStyle}
            className="document-surface notion-blocks-enabled overflow-visible relative min-h-[560px] rounded-2xl border border-[#DFD2BC]/90 shadow-[0_1px_3px_rgba(28,25,23,0.04)] cursor-text select-text"
          >
            {scope === 'local' && isMasalaSummary && (
              <div className="p-10 space-y-3 select-none">
                <div className="h-3.5 w-2/3 bg-stone-200/50 rounded" />
                <div className="h-3.5 w-full bg-stone-200/40 rounded" />
                <div className="h-3.5 w-4/5 bg-stone-200/35 rounded" />
              </div>
            )}
            <div className={scope === 'local' && isMasalaSummary ? 'hidden' : undefined}>
              <EditorContent editor={draftEditor} className="min-h-[480px]" />
            </div>

            {!readOnly && draftEditor && !draftEditor.isDestroyed && !(scope === 'local' && isMasalaSummary) && (
              <NotionBlockOverlay
                editor={draftEditor}
                surfaceRef={draftSurfaceRef}
                enabled={true}
                readOnly={false}
                paperPadX={44}
              />
            )}
          </div>
        </EditorSettingsContext.Provider>
      </div>
    </aside>
  );
};
