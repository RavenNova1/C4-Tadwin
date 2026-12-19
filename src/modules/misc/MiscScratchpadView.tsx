import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Editor, EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import { Highlight } from '@tiptap/extension-highlight';
import { Placeholder } from '@tiptap/extension-placeholder';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import {
  AlertCircle,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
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
  Download,
  ExternalLink,
  FileText,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Lightbulb,
  Link as LinkIcon,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Palette,
  Pin,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
  RotateCcw,
  Search,
  Sparkles,
  Strikethrough,
  Table2,
  Trash2,
  Underline as UnderlineIcon,
  Undo2,
  X,
} from 'lucide-react';
import {
  checklistToPlainText,
  countScratchpadStats,
  extractUrlsFromText,
  MISC_COLOR_STYLES,
  MiscEventColor,
  MiscScratchpadNote,
  MiscSettings,
  textLinesToChecklist,
} from '../../utils/miscHelpers';
import {
  DEFAULT_QUICK_INK_COLOR,
  DEFAULT_QUICK_INK_SHORTCUT,
  cleanPastedHtml,
  detectSlashTrigger,
  sanitizeTipTapContent,
  setEditorContentCleanly,
} from '../../utils/editorHelpers';
import { extractPlainTextFromDraftDoc } from '../../utils/masalaDraftHelpers';
import { summarizeToggleOpenStates } from '../../utils/toggleHelpers';
import { getTodayIsoDate } from '../../utils/dateChipHelpers';
import { optimizeImagePayloadToWebp } from '../../utils/imageOptimizer';
import { vaultService } from '../../services/vaultService';
import { EditorSettingsContext, EditorContextSettings } from '../../components/editor/EditorSettingsContext';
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
} from '../../components/editor/extensions';
import { DateChip, SallallahuAutoExpand } from '../../components/editor/DateChipNode';
import { ScholarlyImage } from '../../components/editor/MediaNodes';
import { BookmarkBlock, EmbedBlock, LinkMention } from '../../components/editor/EmbedNodes';
import { SelectionBubbleMenu } from '../../components/editor/SelectionBubbleMenu';
import { SlashCommandMenu } from '../../components/editor/SlashCommandMenu';
import { NotionBlockOverlay } from '../../components/editor/NotionBlockOverlay';
import {
  EditorLinkOverlays,
  QuickLinkToolbarControl,
  useEditorLinkTools,
} from '../../components/editor/EditorLinkSupport';
import { tryHandleMarkdownPaste } from '../../utils/markdownHelpers';
import {
  HEADING_LEVEL_OPTIONS,
  SCHOLARLY_COLOR_GROUPS,
  SCHOLARLY_HIGHLIGHT_COLORS,
  SuperBoldIcon,
} from '../../components/editor/EditorToolbar';

interface MiscScratchpadViewProps {
  pads: MiscScratchpadNote[];
  activePadId?: string;
  settings: MiscSettings;
  onChangePads: (nextPads: MiscScratchpadNote[], nextActiveId?: string, toast?: string) => void;
  onSelectPad: (padId: string) => void;
}

const EMPTY_SCRATCHPAD_DOC = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
};

function plainTextToTipTapDoc(text: string): Record<string, any> {
  const clean = (text || '').replace(/\r\n/g, '\n');
  if (!clean.trim()) return EMPTY_SCRATCHPAD_DOC;
  const lines = clean.split('\n');
  return {
    type: 'doc',
    content: lines.map((line) =>
      line.length > 0
        ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
        : { type: 'paragraph' }
    ),
  };
}

export const MiscScratchpadView: React.FC<MiscScratchpadViewProps> = ({
  pads,
  activePadId,
  settings,
  onChangePads,
  onSelectPad,
}) => {
  const [padSearch, setPadSearch] = useState('');
  const [newItemText, setNewItemText] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findTerm, setFindTerm] = useState('');
  const [replaceTerm, setReplaceTerm] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [fontDelta, setFontDelta] = useState(0);
  const [formatTick, setFormatTick] = useState(0);

  const [showStyleMenu, setShowStyleMenu] = useState(false);
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [showHighlightMenu, setShowHighlightMenu] = useState(false);
  const [showBlocksMenu, setShowBlocksMenu] = useState(false);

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

  const paperSurfaceRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const padsRef = useRef(pads);
  padsRef.current = pads;
  const onChangePadsRef = useRef(onChangePads);
  onChangePadsRef.current = onChangePads;

  const isHydratingRef = useRef(false);
  const dirtyRef = useRef(false);
  const loadedPadIdRef = useRef<string>('');
  const pendingSaveTimerRef = useRef<number | null>(null);

  const activePad = useMemo(
    () => pads.find((p) => p.id === activePadId) || pads[0],
    [pads, activePadId]
  );
  const activePadIdRef = useRef<string | undefined>(activePad?.id);
  activePadIdRef.current = activePad?.id;

  const sortedPads = useMemo(() => {
    const q = padSearch.trim().toLowerCase();
    return [...pads]
      .filter(
        (p) =>
          !q ||
          p.title.toLowerCase().includes(q) ||
          p.content.toLowerCase().includes(q)
      )
      .sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });
  }, [pads, padSearch]);

  const closeAllMenus = useCallback(() => {
    setShowStyleMenu(false);
    setShowColorMenu(false);
    setShowHighlightMenu(false);
    setShowBlocksMenu(false);
  }, []);

  const editorRef = useRef<Editor | null>(null);
  const linkTools = useEditorLinkTools({
    editorRef,
    isOpen: activePad?.mode === 'text',
    readOnly: false,
    defaultEmbedWidth: 'full',
    onAfterOpenPopover: closeAllMenus,
  });

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-pad-popover="true"]')) {
        closeAllMenus();
        linkTools.setShowLinkPopover(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [closeAllMenus, linkTools.setShowLinkPopover]);

  const commitEditorToPad = useCallback((ed: Editor | null, targetPadId: string) => {
    if (!ed || ed.isDestroyed || !targetPadId) return;
    const docJson = sanitizeTipTapContent(ed.getJSON());
    const plain = extractPlainTextFromDraftDoc(docJson);
    const now = new Date().toISOString();
    const currentPads = padsRef.current;
    if (!currentPads.some((p) => p.id === targetPadId)) return;
    const nextPads = currentPads.map((p) =>
      p.id === targetPadId ? { ...p, doc: docJson, content: plain, updatedAt: now } : p
    );
    dirtyRef.current = false;
    onChangePadsRef.current(nextPads, activePadIdRef.current);
  }, []);

  const flushPendingSave = useCallback(
    (ed: Editor | null) => {
      if (pendingSaveTimerRef.current !== null) {
        window.clearTimeout(pendingSaveTimerRef.current);
        pendingSaveTimerRef.current = null;
      }
      if (dirtyRef.current && loadedPadIdRef.current) {
        commitEditorToPad(ed, loadedPadIdRef.current);
      }
    },
    [commitEditorToPad]
  );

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
      Table.configure({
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
      EmbedBlock,
      BookmarkBlock,
      LinkMention,
      DateChip,
      SallallahuAutoExpand,
      FontSize,
      Placeholder.configure({
        placeholder:
          'اكتب بحرية... يمكنك كتابة / لإدراج مطوية، فائدة نفيسة، تنبيه، نقل، قائمة مهام، أو جدول...',
        includeChildren: false,
        showOnlyCurrent: false,
      }),
      WordLikeKeymap.configure({
        getSlashMenuOpen: () => slashMenuOpenRef.current,
        getSlashKeyHandler: () => slashKeyHandlerRef.current,
        getWikiMenuOpen: () => false,
        getWikiKeyHandler: () => null,
        onInsertTimestamp: () => false,
      }),
    ],
    []
  );

  const syncSlashMenu = useCallback((ed: Editor) => {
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
      let left = 220;
      let top = 220;
      try {
        const coords = ed.view.coordsAtPos(selection.from);
        top = coords.bottom + 8;
        left = coords.left - 160;
      } catch {
        // ignore coord errors
      }
      setSlashMenuState({
        isOpen: true,
        query: detected.query,
        triggerLength: detected.triggerLength,
        triggerChar: detected.triggerChar === '\\' ? '\\' : '/',
        position: { top, left },
      });
    } else if (slashMenuOpenRef.current) {
      setSlashMenuState((s) => ({ ...s, isOpen: false }));
    }
  }, []);

  const uploadAndInsertImage = useCallback(async (ed: Editor, dataUrl: string, filename?: string) => {
    try {
      const uploaded = await vaultService.saveClipboardImage(dataUrl, filename);
      const src = uploaded?.url || dataUrl;
      if (ed && !ed.isDestroyed) {
        ed.chain().focus().setImage({ src, alt: filename || 'صورة' }).run();
      }
    } catch {
      const opt = await optimizeImagePayloadToWebp(dataUrl, filename, 0.84);
      if (ed && !ed.isDestroyed) {
        ed.chain().focus().setImage({ src: opt.base64Data, alt: filename || 'صورة' }).run();
      }
    }
  }, []);

  const editor = useEditor({
    extensions,
    content: EMPTY_SCRATCHPAD_DOC,
    editorProps: {
      attributes: {
        class:
          'focus:outline-none min-h-[420px] leading-relaxed font-normal selection:bg-amber-200/70 selection:text-stone-900',
        dir: settings.scratchpadDirection === 'auto' ? 'rtl' : settings.scratchpadDirection,
        spellcheck: settings.scratchpadSpellcheck ? 'true' : 'false',
      },
      transformPastedHTML: (html: string) => cleanPastedHtml(html),
      handlePaste: (_view, event) => {
        const items = event.clipboardData?.items;
        if (items) {
          for (const item of Array.from(items)) {
            if (item.type.startsWith('image/')) {
              const file = item.getAsFile();
              if (!file) continue;
              event.preventDefault();
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === 'string' && editorRef.current) {
                  void uploadAndInsertImage(editorRef.current, reader.result, file.name);
                }
              };
              reader.readAsDataURL(file);
              return true;
            }
          }
        }
        return (
          linkTools.handlePasteStandaloneUrl(event) ||
          tryHandleMarkdownPaste(editorRef.current, event)
        );
      },
      handleClickOn: (view: any, pos: number, _node: any, _nodePos: number, event: MouseEvent) =>
        linkTools.handleClickOnLink(view, pos, event),
    },
    onSelectionUpdate: ({ editor: ed }) => {
      setFormatTick((t) => (t + 1) % 100000);
      syncSlashMenu(ed);
    },
    onUpdate: ({ editor: ed, transaction }) => {
      setFormatTick((t) => (t + 1) % 100000);
      syncSlashMenu(ed);
      linkTools.syncPastePopoverOnUpdate(ed, transaction);
      if (isHydratingRef.current) return;
      dirtyRef.current = true;
      if (pendingSaveTimerRef.current !== null) {
        window.clearTimeout(pendingSaveTimerRef.current);
      }
      const targetId = loadedPadIdRef.current;
      pendingSaveTimerRef.current = window.setTimeout(() => {
        pendingSaveTimerRef.current = null;
        commitEditorToPad(ed, targetId);
      }, 280);
    },
  });

  editorRef.current = editor;

  // Hydrate TipTap when switching pads or entering text mode
  useEffect(() => {
    if (!editor || editor.isDestroyed || !activePad) return;
    if (activePad.mode !== 'text') return;

    if (loadedPadIdRef.current === activePad.id) return;

    flushPendingSave(editor);

    const nextDoc =
      activePad.doc && typeof activePad.doc === 'object' && activePad.doc.type === 'doc'
        ? sanitizeTipTapContent(activePad.doc)
        : plainTextToTipTapDoc(activePad.content);

    isHydratingRef.current = true;
    try {
      setEditorContentCleanly(editor, nextDoc);
      loadedPadIdRef.current = activePad.id;
      dirtyRef.current = false;
      setFormatTick((t) => (t + 1) % 100000);
    } finally {
      isHydratingRef.current = false;
    }
  }, [editor, activePad, flushPendingSave]);

  // Flush pending edits on unmount
  useEffect(() => {
    return () => {
      flushPendingSave(editorRef.current);
    };
  }, [flushPendingSave]);

  const updateActivePad = (patch: Partial<MiscScratchpadNote>, toast?: string) => {
    if (!activePad) return;
    const now = new Date().toISOString();
    const next = pads.map((p) =>
      p.id === activePad.id ? { ...p, ...patch, updatedAt: now } : p
    );
    onChangePads(next, activePad.id, toast);
  };

  const handleAddPad = () => {
    flushPendingSave(editor);
    loadedPadIdRef.current = '';
    const now = new Date().toISOString();
    const num = pads.length + 1;
    const created: MiscScratchpadNote = {
      id: `pad_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: `مسودة ${num}`,
      mode: settings.scratchpadDefaultMode,
      content: '',
      doc: EMPTY_SCRATCHPAD_DOC,
      checklist: [],
      isPinned: false,
      color: 'amber',
      createdAt: now,
      updatedAt: now,
    };
    onChangePads([created, ...pads], created.id, 'تم إنشاء مسودة جديدة');
  };

  const handleSelectPadSafe = (padId: string) => {
    if (padId === activePad?.id) return;
    flushPendingSave(editor);
    loadedPadIdRef.current = '';
    onSelectPad(padId);
  };

  const handleDeletePad = (padId: string) => {
    flushPendingSave(editor);
    if (pads.length <= 1) {
      loadedPadIdRef.current = '';
      if (editor && !editor.isDestroyed) {
        isHydratingRef.current = true;
        setEditorContentCleanly(editor, EMPTY_SCRATCHPAD_DOC);
        isHydratingRef.current = false;
      }
      updateActivePad(
        { content: '', doc: EMPTY_SCRATCHPAD_DOC, checklist: [], title: 'مسودة عامة' },
        'تم تفريغ المسودة'
      );
      return;
    }
    loadedPadIdRef.current = '';
    const remaining = pads.filter((p) => p.id !== padId);
    const nextActive = padId === activePad?.id ? remaining[0]?.id : activePad?.id;
    onChangePads(remaining, nextActive, 'تم حذف المسودة');
  };

  const handleSwitchMode = (mode: 'text' | 'checklist') => {
    if (!activePad || activePad.mode === mode) return;
    flushPendingSave(editorRef.current);
    if (mode === 'checklist') {
      let currentPlain = activePad.content;
      let latestDoc = activePad.doc;
      if (editor && !editor.isDestroyed && loadedPadIdRef.current === activePad.id) {
        const docJson = sanitizeTipTapContent(editor.getJSON());
        latestDoc = docJson;
        currentPlain = extractPlainTextFromDraftDoc(docJson);
      }
      loadedPadIdRef.current = '';
      const converted = textLinesToChecklist(currentPlain);
      updateActivePad({
        mode: 'checklist',
        content: currentPlain,
        doc: latestDoc,
        checklist: converted,
      });
    } else {
      const txt = checklistToPlainText(activePad.checklist);
      const nextPlain = txt || activePad.content;
      const existingDoc =
        activePad.doc && typeof activePad.doc === 'object' && activePad.doc.type === 'doc'
          ? sanitizeTipTapContent(activePad.doc)
          : null;
      const existingPlain = existingDoc ? extractPlainTextFromDraftDoc(existingDoc).trim() : '';
      const nextDoc =
        existingDoc && existingPlain === nextPlain.trim()
          ? existingDoc
          : plainTextToTipTapDoc(nextPlain);
      loadedPadIdRef.current = '';
      updateActivePad({ mode: 'text', content: nextPlain, doc: nextDoc });
    }
  };

  const handleAddChecklistItem = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newItemText.trim();
    if (!clean || !activePad) return;
    const nextList = [
      ...activePad.checklist,
      { id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, text: clean, done: false },
    ];
    setNewItemText('');
    updateActivePad({ checklist: nextList });
  };

  // Rich-preserving Find & Replace across ProseMirror text nodes
  const handleReplaceAll = () => {
    if (!activePad || !findTerm) return;
    if (activePad.mode === 'text' && editor && !editor.isDestroyed) {
      const { doc, tr } = editor.state;
      const matches: Array<{ from: number; to: number }> = [];
      doc.descendants((node, pos) => {
        if (!node.isText || !node.text) return;
        let idx = 0;
        while (idx <= node.text.length) {
          const hit = node.text.indexOf(findTerm, idx);
          if (hit === -1) break;
          matches.push({ from: pos + hit, to: pos + hit + findTerm.length });
          idx = hit + findTerm.length;
        }
      });
      if (matches.length > 0) {
        for (let i = matches.length - 1; i >= 0; i--) {
          tr.insertText(replaceTerm, matches[i].from, matches[i].to);
        }
        editor.view.dispatch(tr);
        commitEditorToPad(editor, activePad.id);
      }
      return;
    }
    const updated = activePad.content.split(findTerm).join(replaceTerm);
    updateActivePad({ content: updated }, 'تم تنفيذ الاستبدال');
  };

  const handleCopyAll = async () => {
    if (!activePad) return;
    const payload =
      activePad.mode === 'checklist'
        ? checklistToPlainText(activePad.checklist)
        : editor && !editor.isDestroyed && loadedPadIdRef.current === activePad.id
          ? extractPlainTextFromDraftDoc(sanitizeTipTapContent(editor.getJSON()))
          : activePad.content;
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedId(activePad.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard error
    }
  };

  const handleDownloadTxt = () => {
    if (!activePad) return;
    const payload =
      activePad.mode === 'checklist'
        ? checklistToPlainText(activePad.checklist)
        : editor && !editor.isDestroyed && loadedPadIdRef.current === activePad.id
          ? extractPlainTextFromDraftDoc(sanitizeTipTapContent(editor.getJSON()))
          : activePad.content;
    const blob = new Blob([payload], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activePad.title || 'scratchpad').replace(/[\\/:*?"<>|]/g, '_')}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handlePickImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !editor || editor.isDestroyed) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void uploadAndInsertImage(editor, reader.result, file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleToggleAllToggles = () => {
    if (!editor || editor.isDestroyed) return;
    const summary = summarizeToggleOpenStates(editor.state.doc);
    if (summary.total === 0) return;
    const nextOpen = summary.nextOpen;
    const { tr, doc } = editor.state;
    let changed = false;
    doc.descendants((node, pos) => {
      if (node.type.name === 'toggle' && node.attrs.open !== nextOpen) {
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, open: nextOpen });
        changed = true;
      }
    });
    if (changed) editor.view.dispatch(tr);
  };

  const editorContextValue: EditorContextSettings = useMemo(
    () => ({
      defaultMediaSpeed: 1,
      mediaSkipSeconds: 5,
      inlineAudioPreviewLines: 1,
      inlineVideoPreviewLines: 1,
      useWordLikeCopy: true,
      enableCopy: true,
      isReadingMode: false,
      newToggleDefaultOpen: true,
      activeFontSize: Math.max(12, Math.min(32, settings.scratchpadFontSize + fontDelta)),
      activeLineHeight: settings.scratchpadLineHeight,
    }),
    [settings.scratchpadFontSize, settings.scratchpadLineHeight, fontDelta]
  );

  const activeTextForStats =
    activePad?.mode === 'checklist'
      ? checklistToPlainText(activePad.checklist)
      : activePad?.content || '';
  const stats = useMemo(() => countScratchpadStats(activeTextForStats), [activeTextForStats]);
  const detectedUrls = useMemo(
    () => (settings.scratchpadDetectLinksPanel ? extractUrlsFromText(activeTextForStats) : []),
    [settings.scratchpadDetectLinksPanel, activeTextForStats]
  );

  const isDarkPaper = settings.scratchpadPaperTheme === 'dark';
  const paperSurfaceStyle =
    settings.scratchpadPaperTheme === 'dark'
      ? 'bg-[#171614] text-stone-100 misc-scratchpad-dark'
      : settings.scratchpadPaperTheme === 'white'
        ? 'bg-white text-stone-900'
        : 'bg-[#FAF8F4] text-stone-900';

  const effectiveFontSize = Math.max(12, Math.min(32, settings.scratchpadFontSize + fontDelta));

  const paperFontStyle: React.CSSProperties = {
    fontFamily: `"${settings.scratchpadFontFamily}", "Amiri", "Cairo", sans-serif`,
    fontSize: `${effectiveFontSize}px`,
    lineHeight: settings.scratchpadLineHeight,
    backgroundColor: isDarkPaper
      ? '#1A1916'
      : settings.scratchpadPaperTheme === 'white'
        ? '#FFFFFF'
        : '#FFFDF8',
    ...(settings.scratchpadPaperTheme === 'ruled'
      ? {
          backgroundImage:
            'linear-gradient(to bottom, transparent calc(100% - 1px), rgba(209, 198, 174, 0.55) calc(100% - 1px))',
          backgroundSize: `100% ${Math.round(effectiveFontSize * settings.scratchpadLineHeight)}px`,
        }
      : {}),
    ['--paper-pad-x' as any]: '44px',
    ['--paper-pad-y' as any]: '26px',
  };

  void formatTick;
  const activeHeadingLevel =
    HEADING_LEVEL_OPTIONS.find((opt) =>
      opt.level === 0
        ? !editor?.isActive('heading')
        : editor?.isActive('heading', { level: opt.level })
    ) || HEADING_LEVEL_OPTIONS[0];
  const activeColor = (editor?.getAttributes('textStyle')?.color as string | undefined) || '';
  const activeHighlight = (editor?.getAttributes('highlight')?.color as string | undefined) || '';
  const toggleSummary =
    editor && !editor.isDestroyed
      ? summarizeToggleOpenStates(editor.state.doc)
      : { total: 0, openCount: 0, nextOpen: true };

  const fmtBtn = (active: boolean) =>
    `h-7 min-w-[28px] px-1.5 rounded-md border text-[11px] font-medium inline-flex items-center justify-center transition-colors cursor-pointer ${
      active
        ? isDarkPaper
          ? 'bg-amber-600/30 border-amber-500/60 text-amber-200'
          : 'bg-amber-100/90 border-amber-300 text-amber-950'
        : isDarkPaper
          ? 'bg-transparent border-transparent text-stone-300 hover:bg-stone-800 hover:border-stone-700'
          : 'bg-transparent border-transparent text-stone-700 hover:bg-stone-100 hover:border-stone-200'
    }`;

  return (
    <div className="misc-light-surface flex-1 h-full flex overflow-hidden bg-[#FAF8F4] text-stone-900" dir="rtl">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        onChange={handlePickImageFile}
        className="hidden"
      />

      {/* RIGHT RAIL: Multi-Pad Navigator */}
      <aside className="w-60 xl:w-64 shrink-0 h-full bg-[#F3EFE6] border-l border-[#DFD7C8] flex flex-col overflow-hidden">
        <div className="p-3 border-b border-[#DFD7C8] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-stone-900">المسودات السريعة ({pads.length})</span>
            <button
              type="button"
              onClick={handleAddPad}
              className="h-7 px-2.5 rounded-lg bg-stone-900 hover:bg-stone-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>جديدة</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={padSearch}
              onChange={(e) => setPadSearch(e.target.value)}
              placeholder="بحث في المسودات..."
              className="w-full h-8 pr-8 pl-2 rounded-lg bg-white border border-stone-300 text-xs text-stone-900"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
          {sortedPads.map((pad) => {
            const isActive = pad.id === activePad?.id;
            const pal = MISC_COLOR_STYLES[pad.color] || MISC_COLOR_STYLES.amber;
            const preview =
              pad.mode === 'checklist'
                ? `${pad.checklist.filter((c) => c.done).length}/${pad.checklist.length} مهام`
                : pad.content.trim().split(/\r?\n/)[0]?.slice(0, 42) || 'فارغة...';

            return (
              <div
                key={pad.id}
                onClick={() => handleSelectPadSafe(pad.id)}
                className={`p-2.5 rounded-lg border transition cursor-pointer space-y-1 ${
                  isActive
                    ? 'bg-white border-stone-900 shadow-xs'
                    : 'bg-transparent hover:bg-white/75 border-transparent hover:border-[#DFD7C8]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${pal.dot}`} />
                    <span className="text-xs font-bold text-stone-900 truncate">{pad.title}</span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {pad.isPinned && <Pin className="w-3 h-3 text-amber-600" />}
                    {pad.mode === 'checklist' ? (
                      <CheckSquare className="w-3 h-3 text-emerald-700" />
                    ) : (
                      <FileText className="w-3 h-3 text-stone-400" />
                    )}
                  </div>
                </div>
                <div className="text-[10.5px] text-stone-500 truncate">{preview}</div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* MAIN PAD WORKSPACE */}
      {activePad && (
        <div className={`flex-1 min-w-0 h-full flex flex-col overflow-hidden ${paperSurfaceStyle}`}>
          {/* Top Metadata & Pad Actions */}
          <div
            className={`px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 ${
              isDarkPaper
                ? 'bg-[#1D1B18] border-stone-800 text-stone-100'
                : 'bg-[#F5F1E8] border-[#E0D8C8] text-stone-900'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <input
                type="text"
                value={activePad.title}
                onChange={(e) => updateActivePad({ title: e.target.value })}
                className={`h-8 px-2.5 rounded-lg border text-sm font-extrabold min-w-[140px] max-w-xs focus:outline-none ${
                  isDarkPaper
                    ? 'bg-[#26231F] border-stone-700 text-white'
                    : 'bg-white border-stone-300 text-stone-900'
                }`}
              />

              <div className="hidden sm:flex items-center gap-1">
                {(['amber', 'emerald', 'sky', 'indigo', 'rose'] as MiscEventColor[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => updateActivePad({ color: c })}
                    className={`w-4 h-4 rounded-full ${MISC_COLOR_STYLES[c].dot} cursor-pointer ${
                      activePad.color === c ? 'ring-2 ring-amber-400 scale-110' : 'opacity-65 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Mode Switcher */}
              <div
                className={`grid grid-cols-2 p-0.5 rounded-lg border ${
                  isDarkPaper ? 'bg-stone-900 border-stone-700' : 'bg-[#E9E3D7] border-[#D8CFC0]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSwitchMode('text')}
                  className={`h-7 px-2.5 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                    activePad.mode === 'text'
                      ? isDarkPaper
                        ? 'bg-stone-700 text-white'
                        : 'bg-white text-stone-900 shadow-xs'
                      : 'opacity-70'
                  }`}
                >
                  <FileText className="w-3 h-3" />
                  <span>محرر منسّق</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchMode('checklist')}
                  className={`h-7 px-2.5 rounded text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                    activePad.mode === 'checklist'
                      ? isDarkPaper
                        ? 'bg-stone-700 text-white'
                        : 'bg-white text-stone-900 shadow-xs'
                      : 'opacity-70'
                  }`}
                >
                  <ListChecks className="w-3 h-3" />
                  <span>قائمة مهام</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => updateActivePad({ isPinned: !activePad.isPinned })}
                title="تثبيت المسودة بالأعلى"
                className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center cursor-pointer ${
                  activePad.isPinned
                    ? 'bg-amber-100 border-amber-400 text-amber-900'
                    : isDarkPaper
                      ? 'border-stone-700 text-stone-400 hover:text-white'
                      : 'bg-white border-stone-300 text-stone-600'
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
              </button>

              {activePad.mode === 'text' && (
                <button
                  type="button"
                  onClick={() => setFindOpen((v) => !v)}
                  title="بحث واستبدال مع حفظ التنسيق"
                  className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    findOpen
                      ? 'bg-stone-900 text-white border-stone-900'
                      : isDarkPaper
                        ? 'border-stone-700 text-stone-300'
                        : 'bg-white border-stone-300 text-stone-700'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>بحث</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleCopyAll()}
                title="نسخ النص الكامل"
                className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                  isDarkPaper
                    ? 'border-stone-700 text-stone-200 hover:bg-stone-800'
                    : 'bg-white border-stone-300 text-stone-700 hover:bg-stone-100'
                }`}
              >
                {copiedId === activePad.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedId === activePad.id ? 'نُسخ' : 'نسخ'}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadTxt}
                title="تصدير كملف نصي (.txt)"
                className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center cursor-pointer ${
                  isDarkPaper
                    ? 'border-stone-700 text-stone-300 hover:bg-stone-800'
                    : 'bg-white border-stone-300 text-stone-700 hover:bg-stone-100'
                }`}
              >
                <Download className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => handleDeletePad(activePad.id)}
                title={pads.length <= 1 ? 'تفريغ المسودة' : 'حذف المسودة'}
                className={`h-8 w-8 rounded-lg border inline-flex items-center justify-center cursor-pointer ${
                  isDarkPaper
                    ? 'border-stone-700 text-stone-400 hover:text-rose-400'
                    : 'bg-white border-stone-300 text-stone-500 hover:text-rose-700 hover:bg-rose-50'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Essential Scholarly Formatting Ribbon (from MasalaDraftPaper) */}
          {activePad.mode === 'text' && editor && (
            <div
              className={`px-3 py-1.5 border-b flex flex-wrap items-center gap-1 shrink-0 ${
                isDarkPaper
                  ? 'bg-[#221F1B] border-stone-800 text-stone-200'
                  : 'bg-[#FBF9F4] border-[#E4DEC9] text-stone-800'
              }`}
            >
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().undo().run()}
                disabled={!editor.can().undo()}
                title="تراجع (Ctrl+Z)"
                className={`${fmtBtn(false)} disabled:opacity-30`}
              >
                <Undo2 size={13} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().redo().run()}
                disabled={!editor.can().redo()}
                title="إعادة (Ctrl+Y)"
                className={`${fmtBtn(false)} disabled:opacity-30`}
              >
                <Redo2 size={13} />
              </button>

              <span className="h-4 w-px bg-stone-300/60 mx-0.5" />

              {/* Style / Heading Dropdown */}
              <div className="relative" data-pad-popover="true">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const next = !showStyleMenu;
                    closeAllMenus();
                    setShowStyleMenu(next);
                  }}
                  title="نوع الفقرة أو العنوان"
                  className={`h-7 px-2 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    isDarkPaper
                      ? 'bg-stone-800 border-stone-700 text-stone-100 hover:bg-stone-700'
                      : 'bg-white border-stone-200 text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  <span>{activeHeadingLevel.shortLabel}</span>
                  <ChevronDown size={11} />
                </button>
                {showStyleMenu && (
                  <div
                    data-pad-popover="true"
                    className="misc-light-surface absolute right-0 top-full mt-1 w-52 bg-white border border-stone-200 rounded-xl shadow-xl p-1.5 z-50 space-y-0.5 text-stone-900"
                  >
                    {HEADING_LEVEL_OPTIONS.map((opt) => {
                      const active =
                        opt.level === 0
                          ? !editor.isActive('heading')
                          : editor.isActive('heading', { level: opt.level });
                      return (
                        <button
                          key={opt.level}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            if (opt.level === 0) editor.chain().focus().setParagraph().run();
                            else editor.chain().focus().toggleHeading({ level: opt.level as 1 | 2 | 3 | 4 | 5 | 6 }).run();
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

              {/* Paper Font Size Stepper */}
              <div className="flex items-center gap-0.5 px-1">
                <button
                  type="button"
                  onClick={() => setFontDelta((d) => Math.max(-6, d - 1))}
                  title="تصغير عرض الخط"
                  className={fmtBtn(false)}
                >
                  A-
                </button>
                <span className="font-mono text-[10px] opacity-65 tabular-nums px-0.5">
                  {effectiveFontSize}
                </span>
                <button
                  type="button"
                  onClick={() => setFontDelta((d) => Math.min(10, d + 1))}
                  title="تكبير عرض الخط"
                  className={fmtBtn(false)}
                >
                  A+
                </button>
              </div>

              <span className="h-4 w-px bg-stone-300/60 mx-0.5" />

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleBold().run()}
                title="عريض (Ctrl+B)"
                className={fmtBtn(editor.isActive('bold'))}
              >
                <Bold size={13} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => (editor.chain().focus() as any).toggleSuperBold().run()}
                title="عريض فائق (Super Bold)"
                className={fmtBtn(editor.isActive('superBold'))}
              >
                <SuperBoldIcon size={13} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleItalic().run()}
                title="مائل (Ctrl+I)"
                className={fmtBtn(editor.isActive('italic'))}
              >
                <Italic size={13} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleUnderline().run()}
                title="تسطير (Ctrl+U)"
                className={fmtBtn(editor.isActive('underline'))}
              >
                <UnderlineIcon size={13} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleStrike().run()}
                title="يتوسطه خط"
                className={fmtBtn(editor.isActive('strike'))}
              >
                <Strikethrough size={13} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleCode().run()}
                title="نص مميز"
                className={fmtBtn(editor.isActive('code'))}
              >
                <Code size={13} />
              </button>

              <span className="h-4 w-px bg-stone-300/60 mx-0.5" />

              {/* Text Color Picker */}
              <div className="relative" data-pad-popover="true">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const next = !showColorMenu;
                    closeAllMenus();
                    setShowColorMenu(next);
                  }}
                  title="ألوان الحبر العلمي"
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
                    data-pad-popover="true"
                    className="misc-light-surface absolute right-0 top-full mt-1 w-64 bg-white border border-stone-200 rounded-xl shadow-xl p-2.5 z-50 space-y-2 text-stone-900"
                  >
                    <div className="flex items-center justify-between text-[11px] font-bold text-stone-600 border-b border-stone-100 pb-1">
                      <span>ألوان الحبر العلمي</span>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          editor.chain().focus().unsetColor().run();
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
                                editor.chain().focus().setColor(c.color).run();
                                setShowColorMenu(false);
                              }}
                              title={c.name}
                              className={`h-6 rounded-md border transition-transform hover:scale-105 cursor-pointer flex items-center justify-center ${
                                activeColor === c.color
                                  ? 'ring-2 ring-stone-900 border-white'
                                  : 'border-stone-200'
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

              {/* Highlight Picker */}
              <div className="relative" data-pad-popover="true">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const next = !showHighlightMenu;
                    closeAllMenus();
                    setShowHighlightMenu(next);
                  }}
                  title="تظليل خلف النص"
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
                    data-pad-popover="true"
                    className="misc-light-surface absolute right-0 top-full mt-1 w-60 bg-white border border-stone-200 rounded-xl shadow-xl p-2.5 z-50 space-y-2 text-stone-900"
                  >
                    <div className="flex items-center justify-between text-[11px] font-bold text-stone-600 border-b border-stone-100 pb-1">
                      <span>ألوان التظليل</span>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          editor.chain().focus().unsetHighlight().run();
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
                            editor.chain().focus().toggleHighlight({ color: h.color }).run();
                            setShowHighlightMenu(false);
                          }}
                          title={h.name}
                          className={`px-1.5 py-1 rounded-lg border text-[10.5px] font-semibold text-stone-800 flex items-center justify-center transition-transform hover:scale-[1.03] cursor-pointer ${
                            activeHighlight === h.color
                              ? 'ring-2 ring-stone-900 border-white'
                              : 'border-stone-200'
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

              <span className="h-4 w-px bg-stone-300/60 mx-0.5" />

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleBulletList().run()}
                title="قائمة نقطية"
                className={fmtBtn(editor.isActive('bulletList'))}
              >
                <List size={13} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleOrderedList().run()}
                title="قائمة مرقمة"
                className={fmtBtn(editor.isActive('orderedList'))}
              >
                <ListOrdered size={13} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleTaskList().run()}
                title="قائمة مهام فرعية"
                className={fmtBtn(editor.isActive('taskList'))}
              >
                <CheckSquare size={13} />
              </button>

              <span className="h-4 w-px bg-stone-300/60 mx-0.5" />

              {/* Toggle Insert + Collapse/Expand All */}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() =>
                  editor.chain().focus().insertToggleBlock({ title: '', open: true }).run()
                }
                title="إدراج قائمة مطوية (Toggle)"
                className={`h-7 px-2 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  isDarkPaper
                    ? 'border-stone-700 bg-stone-800 text-amber-300 hover:bg-stone-700'
                    : 'border-stone-200 bg-amber-50/70 hover:bg-amber-100 text-amber-900'
                }`}
              >
                <ChevronDownSquare size={13} />
                <span>مطوية</span>
              </button>

              {toggleSummary.total > 0 && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleToggleAllToggles}
                  title={toggleSummary.nextOpen ? 'فتح جميع المطويات' : 'طي جميع المطويات'}
                  className={fmtBtn(false)}
                >
                  {toggleSummary.nextOpen ? <ChevronsUpDown size={13} /> : <ChevronsDownUp size={13} />}
                </button>
              )}

              {/* Scholarly Blocks Dropdown */}
              <div className="relative" data-pad-popover="true">
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const next = !showBlocksMenu;
                    closeAllMenus();
                    setShowBlocksMenu(next);
                  }}
                  title="إدراج كتل علمية وجداول"
                  className={`h-7 px-2 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    isDarkPaper
                      ? 'border-stone-700 bg-stone-800 text-stone-200 hover:bg-stone-700'
                      : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  <Plus size={12} className="text-emerald-600" />
                  <span>كتلة</span>
                  <ChevronDown size={10.5} />
                </button>
                {showBlocksMenu && (
                  <div
                    data-pad-popover="true"
                    className="misc-light-surface absolute right-0 top-full mt-1 w-52 bg-white border border-stone-200 rounded-xl shadow-xl p-1.5 z-50 text-xs space-y-0.5 text-stone-800"
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor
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
                      className="w-full flex items-center gap-2 px-2 py-1.5 text-right hover:bg-stone-100 rounded-lg cursor-pointer"
                    >
                      <Quote size={13.5} className="text-amber-700 shrink-0" />
                      <span>نص مقتبس وموثّق</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor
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
                      className="w-full flex items-center gap-2 px-2 py-1.5 text-right hover:bg-emerald-50/70 rounded-lg cursor-pointer"
                    >
                      <Lightbulb size={13.5} className="text-emerald-600 shrink-0" />
                      <span>فائدة نفيسة</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor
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
                      className="w-full flex items-center gap-2 px-2 py-1.5 text-right hover:bg-rose-50/70 rounded-lg cursor-pointer"
                    >
                      <AlertCircle size={13.5} className="text-rose-600 shrink-0" />
                      <span>تنبيه محقق</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor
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
                      className="w-full flex items-center gap-2 px-2 py-1.5 text-right hover:bg-blue-50/70 rounded-lg cursor-pointer"
                    >
                      <BookOpen size={13.5} className="text-blue-600 shrink-0" />
                      <span>نقل وتحقيق</span>
                    </button>
                    <div className="my-1 border-t border-stone-100" />
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor
                          .chain()
                          .focus()
                          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                          .run();
                        setShowBlocksMenu(false);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 text-right hover:bg-stone-100 rounded-lg cursor-pointer"
                    >
                      <Table2 size={13.5} className="text-teal-700 shrink-0" />
                      <span>إدراج جدول (3×3)</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor
                          .chain()
                          .focus()
                          .insertContent({
                            type: 'dateChip',
                            attrs: { isoDate: getTodayIsoDate(), calendarMode: 'gregorian' },
                          })
                          .run();
                        setShowBlocksMenu(false);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 text-right hover:bg-stone-100 rounded-lg cursor-pointer"
                    >
                      <Calendar size={13.5} className="text-amber-700 shrink-0" />
                      <span>تاريخ اليوم</span>
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        editor
                          .chain()
                          .focus()
                          .insertContent([{ type: 'divider' }, { type: 'paragraph' }])
                          .run();
                        setShowBlocksMenu(false);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 text-right hover:bg-stone-100 rounded-lg cursor-pointer"
                    >
                      <Minus size={13.5} className="text-stone-500 shrink-0" />
                      <span>فاصل مباحث</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => imageInputRef.current?.click()}
                title="إدراج صورة (أو لصق Ctrl+V)"
                className={fmtBtn(false)}
              >
                <ImageIcon size={13} />
              </button>

              <QuickLinkToolbarControl
                editor={editor}
                isOpen={linkTools.showLinkPopover}
                onToggle={() => {
                  closeAllMenus();
                  linkTools.toggleLinkPopover();
                }}
                onClose={() => linkTools.setShowLinkPopover(false)}
                buttonClassName={fmtBtn(linkTools.showLinkPopover || editor.isActive('link'))}
                popoverAttr={{ 'data-pad-popover': 'true' }}
              />

              <span className="h-4 w-px bg-stone-300/60 mx-0.5" />

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().setTextAlign('right').run()}
                title="محاذاة لليمين"
                className={fmtBtn(editor.isActive({ textAlign: 'right' }))}
              >
                <AlignRight size={12.5} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().setTextAlign('center').run()}
                title="توسيط"
                className={fmtBtn(editor.isActive({ textAlign: 'center' }))}
              >
                <AlignCenter size={12.5} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().setTextAlign('left').run()}
                title="محاذاة لليسار"
                className={fmtBtn(editor.isActive({ textAlign: 'left' }))}
              >
                <AlignLeft size={12.5} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().setTextAlign('justify').run()}
                title="ضبط"
                className={fmtBtn(editor.isActive({ textAlign: 'justify' }))}
              >
                <AlignJustify size={12.5} />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
                title="إزالة التنسيق"
                className={fmtBtn(false)}
              >
                <RemoveFormatting size={12.5} />
              </button>
            </div>
          )}

          {/* Find & Replace Mini Bar */}
          {findOpen && activePad.mode === 'text' && (
            <div className="px-4 py-2 bg-[#EFE9DC] border-b border-[#DFD7C8] flex flex-wrap items-center gap-2 text-stone-900 shrink-0">
              <input
                type="text"
                value={findTerm}
                onChange={(e) => setFindTerm(e.target.value)}
                placeholder="ابحث عن..."
                className="h-7 px-2.5 rounded bg-white border border-stone-300 text-xs text-stone-900 w-44"
              />
              <input
                type="text"
                value={replaceTerm}
                onChange={(e) => setReplaceTerm(e.target.value)}
                placeholder="استبدل بـ..."
                className="h-7 px-2.5 rounded bg-white border border-stone-300 text-xs text-stone-900 w-44"
              />
              <button
                type="button"
                onClick={handleReplaceAll}
                className="h-7 px-3 rounded bg-stone-900 text-white text-[11px] font-bold cursor-pointer"
              >
                استبدال الكل
              </button>
              <button
                type="button"
                onClick={() => setFindOpen(false)}
                className="mr-auto text-stone-500 hover:text-stone-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Main Paper / Checklist Body */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {activePad.mode === 'text' ? (
              <div className="flex-1 overflow-y-auto p-3 sm:p-5">
                {editor && (
                  <>
                    <SelectionBubbleMenu
                      editor={editor}
                      isSuppressed={slashMenuState.isOpen || linkTools.hasActiveOverlay}
                      quickInkColor={DEFAULT_QUICK_INK_COLOR}
                      quickInkShortcut={DEFAULT_QUICK_INK_SHORTCUT}
                    />
                    <SlashCommandMenu
                      editor={editor}
                      isOpen={slashMenuState.isOpen}
                      filterQuery={slashMenuState.query}
                      triggerLength={slashMenuState.triggerLength}
                      triggerChar={slashMenuState.triggerChar}
                      onClose={() => setSlashMenuState((s) => ({ ...s, isOpen: false }))}
                      position={slashMenuState.position}
                      onTriggerImageUpload={() => imageInputRef.current?.click()}
                      onTriggerLinkInsert={() => linkTools.openLinkPopover()}
                      onTriggerEmbedInsert={() => linkTools.setEmbedDialogMode('embed')}
                      onTriggerBookmarkInsert={() => linkTools.setEmbedDialogMode('bookmark')}
                      onTriggerDateInsert={() => {
                        editor
                          .chain()
                          .focus()
                          .insertContent({
                            type: 'dateChip',
                            attrs: { isoDate: getTodayIsoDate(), calendarMode: 'gregorian' },
                          })
                          .run();
                      }}
                      keyHandlerRef={slashKeyHandlerRef}
                      paneId={`misc-pad-${activePad.id}`}
                    />
                    <EditorLinkOverlays
                      editor={editor}
                      readOnly={false}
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

                <EditorSettingsContext.Provider value={editorContextValue}>
                  <div
                    ref={paperSurfaceRef}
                    data-notion-blocks-active="true"
                    dir={settings.scratchpadDirection}
                    onClick={() => {
                      if (editor && !editor.isDestroyed && !editor.isFocused) {
                        editor.commands.focus();
                      }
                    }}
                    style={paperFontStyle}
                    className={`document-surface notion-blocks-enabled relative max-w-4xl mx-auto min-h-[540px] rounded-2xl border shadow-sm cursor-text select-text overflow-visible ${
                      isDarkPaper ? 'border-stone-800' : 'border-[#E2DACB]'
                    }`}
                  >
                    <EditorContent editor={editor} className="min-h-[480px]" />

                    {editor && (
                      <NotionBlockOverlay
                        editor={editor}
                        surfaceRef={paperSurfaceRef}
                        enabled={true}
                        readOnly={false}
                        paperPadX={44}
                      />
                    )}
                  </div>
                </EditorSettingsContext.Provider>
              </div>
            ) : (
              /* Checklist Mode */
              <div className="flex-1 overflow-y-auto p-5 max-w-3xl mx-auto w-full space-y-3">
                <form onSubmit={handleAddChecklistItem} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newItemText}
                    onChange={(e) => setNewItemText(e.target.value)}
                    placeholder="أضف مهمة أو عنصراً جديداً واضغط Enter..."
                    className={`flex-1 h-9 px-3 rounded-xl border text-xs ${
                      isDarkPaper
                        ? 'bg-stone-900 border-stone-700 text-white'
                        : 'bg-white border-stone-300 text-stone-900'
                    }`}
                  />
                  <button
                    type="submit"
                    className="h-9 px-4 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة</span>
                  </button>
                </form>

                {activePad.checklist.length > 0 && (
                  <div className="flex items-center justify-between text-xs text-stone-500">
                    <span>
                      تم إنجاز {activePad.checklist.filter((c) => c.done).length} من {activePad.checklist.length}
                    </span>
                    {activePad.checklist.some((c) => c.done) && (
                      <button
                        type="button"
                        onClick={() =>
                          updateActivePad({
                            checklist: activePad.checklist.filter((c) => !c.done),
                          })
                        }
                        className="text-rose-700 hover:underline font-semibold cursor-pointer"
                      >
                        مسح المكتملة
                      </button>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  {activePad.checklist.map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-center gap-2.5 p-2.5 rounded-xl border ${
                        isDarkPaper
                          ? 'bg-stone-900/70 border-stone-800'
                          : 'bg-white border-[#E0D8C8]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={item.done}
                        onChange={() =>
                          updateActivePad({
                            checklist: activePad.checklist.map((c) =>
                              c.id === item.id ? { ...c, done: !c.done } : c
                            ),
                          })
                        }
                        className="w-4 h-4 accent-emerald-600 cursor-pointer"
                      />
                      <input
                        type="text"
                        value={item.text}
                        onChange={(e) =>
                          updateActivePad({
                            checklist: activePad.checklist.map((c) =>
                              c.id === item.id ? { ...c, text: e.target.value } : c
                            ),
                          })
                        }
                        style={{
                          fontFamily: settings.scratchpadFontFamily,
                          fontSize: `${settings.scratchpadFontSize}px`,
                        }}
                        className={`flex-1 bg-transparent focus:outline-none ${
                          isDarkPaper ? 'text-stone-100' : 'text-stone-900'
                        } ${item.done ? 'line-through opacity-50' : ''}`}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          updateActivePad({
                            checklist: activePad.checklist.filter((c) => c.id !== item.id),
                          })
                        }
                        className="text-stone-400 hover:text-rose-600 cursor-pointer p-1"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Auto-Extracted Clickable URLs Sidebar */}
            {detectedUrls.length > 0 && (
              <aside
                className={`w-64 shrink-0 border-r p-3 overflow-y-auto space-y-2 ${
                  isDarkPaper
                    ? 'bg-[#1D1B18] border-stone-800'
                    : 'bg-[#F5F1E8] border-[#E0D8C8]'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-extrabold">
                  <LinkIcon className="w-3.5 h-3.5 text-amber-600" />
                  <span>الروابط المستخرجة ({detectedUrls.length})</span>
                </div>
                <div className="space-y-1.5">
                  {detectedUrls.map((url) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      dir="ltr"
                      className={`p-2 rounded-lg border text-[11px] font-mono flex items-center justify-between gap-2 transition ${
                        isDarkPaper
                          ? 'bg-stone-900 border-stone-700 text-sky-300 hover:bg-stone-800'
                          : 'bg-white border-stone-300 text-sky-800 hover:bg-sky-50'
                      }`}
                    >
                      <span className="truncate">{url}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  ))}
                </div>
              </aside>
            )}
          </div>

          {/* Bottom Stats Bar */}
          {settings.scratchpadShowStatsBar && (
            <div
              className={`px-4 py-1.5 border-t text-[11px] font-mono flex items-center justify-between gap-3 shrink-0 ${
                isDarkPaper
                  ? 'bg-[#1D1B18] border-stone-800 text-stone-400'
                  : 'bg-[#F3EFE6] border-[#DFD7C8] text-stone-600'
              }`}
            >
              <div className="flex items-center gap-3">
                <span>الكلمات: {stats.words}</span>
                <span>الأسطر: {stats.lines}</span>
                <span>الأحرف: {stats.chars}</span>
              </div>
              <span className="inline-flex items-center gap-1 text-[10.5px]">
                <Sparkles className="w-3 h-3 text-amber-600" />
                حفظ تلقائي مضغوط في aljami.db
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
