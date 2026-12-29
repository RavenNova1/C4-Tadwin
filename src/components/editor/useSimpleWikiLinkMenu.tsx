import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Editor } from '@tiptap/react';
import {
  MasalaLinkCandidate,
  detectWikiEmbedTrigger,
  rankMasalaLinkCandidates,
} from '../../utils/crossLinkHelpers';
import { useEditorWorkspace } from './EditorWorkspaceContext';
import { MasalaLinkPopover } from './MasalaLinkPopover';

/**
 * Converts a typed `.toggle` (or `.طية`) at the start of an empty paragraph into a native TipTap `toggle` block.
 * Returns true if it handled the conversion.
 */
export function tryExpandDotToggleShortcut(editor: Editor | null): boolean {
  if (!editor || editor.isDestroyed) return false;
  try {
    const { selection } = editor.state;
    if (!selection.empty) return false;
    const { $from } = selection;
    if ($from.parent.type.name !== 'paragraph') return false;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\uFFFC');
    const match = textBefore.match(/^(?:\.toggle|\.toggles|\.طية|\.طيه)\s+([^\n]*)$/i);
    if (!match) return false;

    const initialTitle = (match[1] || '').trim();
    const parentPos = $from.before($from.depth);
    const parentEnd = $from.after($from.depth);
    const docSize = editor.state.doc.content.size;
    if (parentPos < 0 || parentEnd > docSize || parentPos >= parentEnd) return false;

    const toggleNode = {
      type: 'toggle',
      attrs: { open: true },
      content: [
        {
          type: 'toggleTitle',
          content: initialTitle ? [{ type: 'text', text: initialTitle }] : [],
        },
        {
          type: 'toggleBody',
          content: [{ type: 'paragraph' }],
        },
      ],
    };

    const pmNode = editor.state.schema.nodeFromJSON(toggleNode);
    const tr = editor.state.tr.replaceWith(parentPos, parentEnd, pmNode);
    editor.view.dispatch(tr);
    const titleCursorPos = Math.min(
      editor.state.doc.content.size,
      parentPos + 2 + initialTitle.length
    );
    editor.chain().focus().setTextSelection(titleCursorPos).run();
    return true;
  } catch {
    return false;
  }
}

export interface SimpleWikiLinkMenuResult {
  wikiMenuOpenRef: React.MutableRefObject<boolean>;
  wikiKeyHandlerRef: React.MutableRefObject<((key: string) => boolean) | null>;
  syncWikiMenu: (ed: Editor | null) => void;
  closeWikiMenu: () => void;
  openWikiMenuManually: (ed: Editor | null) => void;
  popoverElement: React.ReactNode;
}

/**
 * Reusable `[[` Masala Cross-Link trigger + popover hook.
 * Works cleanly inside MasalaDraftPaper, CommentRichEditor, or any TipTap editor under EditorWorkspaceContext.
 * Safely no-ops if no Masail exist.
 */
export function useSimpleWikiLinkMenu(
  editorRef: React.MutableRefObject<Editor | null>,
  opts?: { enabled?: boolean }
): SimpleWikiLinkMenuResult {
  const enabled = opts?.enabled !== false;
  const { masail, folders, currentMasalaId } = useEditorWorkspace();

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [triggerLength, setTriggerLength] = useState(2);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [position, setPosition] = useState<{ top: number; left: number }>({ top: 120, left: 120 });

  const wikiMenuOpenRef = useRef(false);
  const wikiKeyHandlerRef = useRef<((key: string) => boolean) | null>(null);
  wikiMenuOpenRef.current = isOpen;

  const candidates = useMemo<MasalaLinkCandidate[]>(() => {
    if (!isOpen || !enabled || !Array.isArray(masail) || masail.length === 0) return [];
    try {
      return rankMasalaLinkCandidates(masail, folders || [], query, currentMasalaId || '', 12);
    } catch {
      return [];
    }
  }, [isOpen, enabled, masail, folders, query, currentMasalaId]);

  const closeWikiMenu = useCallback(() => {
    wikiMenuOpenRef.current = false;
    setIsOpen(false);
    setSelectedIndex(0);
  }, []);

  const insertCandidate = useCallback(
    (candidate: MasalaLinkCandidate) => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed || !candidate) {
        closeWikiMenu();
        return;
      }
      try {
        const { selection } = ed.state;
        const from = Math.max(0, selection.from - triggerLength);
        const to = selection.from;
        ed.chain()
          .focus()
          .deleteRange({ from, to })
          .insertContent([
            {
              type: 'masalaLink',
              attrs: {
                masalaId: candidate.id,
                title: candidate.title || 'مسألة',
              },
            },
            { type: 'text', text: ' ' },
          ])
          .run();
      } catch {
        // never crash on stale range
      }
      closeWikiMenu();
    },
    [editorRef, triggerLength, closeWikiMenu]
  );

  wikiKeyHandlerRef.current = (key: string): boolean => {
    if (!wikiMenuOpenRef.current) return false;
    if (key === 'Escape') {
      closeWikiMenu();
      return true;
    }
    if (key === 'ArrowDown') {
      if (candidates.length === 0) return false;
      setSelectedIndex((prev) => (prev + 1) % candidates.length);
      return true;
    }
    if (key === 'ArrowUp') {
      if (candidates.length === 0) return false;
      setSelectedIndex((prev) => (prev - 1 + candidates.length) % candidates.length);
      return true;
    }
    if (key === 'Enter' || key === 'Tab') {
      const chosen = candidates[selectedIndex] || candidates[0];
      if (!chosen) {
        closeWikiMenu();
        return false;
      }
      insertCandidate(chosen);
      return true;
    }
    return false;
  };

  const syncWikiMenu = useCallback(
    (ed: Editor | null) => {
      if (!enabled || !ed || ed.isDestroyed || !Array.isArray(masail) || masail.length === 0) {
        if (wikiMenuOpenRef.current) closeWikiMenu();
        return;
      }
      try {
        const { selection } = ed.state;
        if (!selection.empty) {
          if (wikiMenuOpenRef.current) closeWikiMenu();
          return;
        }
        const textBefore = selection.$from.parent.textBetween(0, selection.$from.parentOffset, '\uFFFC');
        const detected = detectWikiEmbedTrigger(textBefore);
        if (detected.active) {
          let top = 160;
          let left = 160;
          try {
            const coords = ed.view.coordsAtPos(selection.from);
            top = Math.min(window.innerHeight - 280, Math.max(12, coords.bottom + 8));
            left = Math.min(window.innerWidth - 360, Math.max(12, coords.left - 180));
          } catch {
            // ignore transient coord error
          }
          setPosition({ top, left });
          setQuery(detected.masalaQuery ?? detected.query);
          setTriggerLength(detected.triggerLength);
          setSelectedIndex(0);
          wikiMenuOpenRef.current = true;
          setIsOpen(true);
        } else if (wikiMenuOpenRef.current) {
          closeWikiMenu();
        }
      } catch {
        if (wikiMenuOpenRef.current) closeWikiMenu();
      }
    },
    [enabled, masail, closeWikiMenu]
  );

  const openWikiMenuManually = useCallback(
    (ed: Editor | null) => {
      if (!enabled || !ed || ed.isDestroyed) return;
      ed.chain().focus().insertContent('[[').run();
      syncWikiMenu(ed);
    },
    [enabled, syncWikiMenu]
  );

  const popoverElement = isOpen ? (
    <MasalaLinkPopover
      isOpen={isOpen}
      position={position}
      query={query}
      candidates={candidates}
      selectedIndex={selectedIndex}
      onSelect={insertCandidate}
      onHoverIndex={setSelectedIndex}
      onClose={closeWikiMenu}
    />
  ) : null;

  return {
    wikiMenuOpenRef,
    wikiKeyHandlerRef,
    syncWikiMenu,
    closeWikiMenu,
    openWikiMenuManually,
    popoverElement,
  };
}
