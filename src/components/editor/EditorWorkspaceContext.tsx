import { createContext, useContext } from 'react';
import { Folder, Masala } from '../../types';
import { DateChipAttributes } from '../../utils/dateChipHelpers';
import { QuickPeekLruCache } from '../../utils/memoryHelpers';

export interface MasalaLinkTargetAnchor {
  targetKind?: 'masala' | 'section' | 'block' | '';
  targetLabel?: string;
  targetBlockIndex?: number | null;
  targetBlockText?: string;
  targetToggleId?: string;
  targetCommentId?: string;
}

export function scheduleMasalaTargetJump(
  masalaId: string,
  anchor?: MasalaLinkTargetAnchor | null
): void {
  if (typeof window === 'undefined' || !masalaId || !anchor) return;
  const hasTarget =
    Boolean(anchor.targetCommentId && anchor.targetCommentId.trim()) ||
    Boolean(anchor.targetToggleId && anchor.targetToggleId.trim()) ||
    Boolean(anchor.targetBlockText && anchor.targetBlockText.trim()) ||
    Boolean(anchor.targetLabel && anchor.targetLabel.trim()) ||
    (typeof anchor.targetBlockIndex === 'number' && anchor.targetBlockIndex >= 0);
  if (!hasTarget) return;

  const payload = {
    masalaId,
    targetKind: anchor.targetKind || 'block',
    targetLabel: anchor.targetLabel || '',
    targetBlockIndex:
      typeof anchor.targetBlockIndex === 'number' ? anchor.targetBlockIndex : undefined,
    targetBlockText: anchor.targetBlockText || '',
    targetToggleId: anchor.targetToggleId || '',
    targetCommentId: anchor.targetCommentId || '',
    ts: Date.now(),
  };
  (window as any).__aljamiPendingBlockJump = payload;
  window.dispatchEvent(new CustomEvent('jami-jump-to-block', { detail: payload }));
}

export interface PdfReaderLaunchRequest {
  filePath: string;
  displayName: string;
  page?: number | null;
  pdfPageCount?: number | null;
  mode?: 'split' | 'modal';
  nodePos?: number;
  bookmarks?: Array<{ id: string; page?: number; label: string; note?: string }>;
}

export interface EditorWorkspaceContextValue {
  paneId: string;
  currentMasalaId: string;
  masail: Masala[];
  folders: Folder[];
  onOpenMasala?: (id: string) => void;
  onOpenInNewTab?: (id: string) => void;
  onOpenInSplitView?: (id: string) => void;
  onEditDateChip?: (attrs: DateChipAttributes, pos: number, anchorRect: DOMRect) => void;
  onOpenPdfReader?: (req: PdfReaderLaunchRequest) => void;
}

const defaultValue: EditorWorkspaceContextValue = {
  paneId: 'primary',
  currentMasalaId: '',
  masail: [],
  folders: [],
};

export const EditorWorkspaceContext = createContext<EditorWorkspaceContextValue>(defaultValue);

export function useEditorWorkspace() {
  return useContext(EditorWorkspaceContext);
}

// Bounded, AST-free client-side LRU cache for Hover Quick-Peek text previews
export const masalaQuickPeekCache = new QuickPeekLruCache(12);

// Active pane tracker so Split View shortcuts (Ctrl+F, Ctrl+Alt+F, Ctrl+S) target strictly one pane
let activeEditorPaneId = 'primary';

export function getActiveEditorPaneId(): string {
  return activeEditorPaneId;
}

export function setActiveEditorPaneId(paneId: string): void {
  if (paneId) {
    activeEditorPaneId = paneId;
  }
}

/**
 * Pure helper to determine whether a global window keyboard shortcut belongs to `paneId`.
 * Priority:
 * 1. If `activeElement` is inside this pane's DOM root -> true.
 * 2. If `activeElement` is inside a DIFFERENT `[data-editor-pane-id]` container -> false.
 * 3. Otherwise -> true only if this pane is the last-focused active pane.
 */
export function isShortcutTargetedToPane(
  paneId: string,
  paneRootEl: HTMLElement | null,
  activeElement: Element | null,
  lastActivePaneId: string
): boolean {
  if (paneRootEl && activeElement && paneRootEl.contains(activeElement)) {
    return true;
  }
  if (activeElement && typeof (activeElement as HTMLElement).closest === 'function') {
    const ownerPaneEl = (activeElement as HTMLElement).closest('[data-editor-pane-id]');
    const ownerPaneId = ownerPaneEl?.getAttribute('data-editor-pane-id');
    if (ownerPaneId) {
      return ownerPaneId === paneId;
    }
  }
  return lastActivePaneId === paneId;
}
