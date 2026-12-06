export interface OpenTabItem {
  masalaId: string;
  pinned: boolean;
}

export function openOrFocusTab(tabs: OpenTabItem[], masalaId: string): OpenTabItem[] {
  if (!masalaId) return tabs;
  if (tabs.some((t) => t.masalaId === masalaId)) {
    return tabs;
  }
  return [...tabs, { masalaId, pinned: false }];
}

export function closeTab(
  tabs: OpenTabItem[],
  targetMasalaId: string,
  activeMasalaId: string | null
): { tabs: OpenTabItem[]; nextActiveId: string | null } {
  const idx = tabs.findIndex((t) => t.masalaId === targetMasalaId);
  if (idx === -1) {
    return { tabs, nextActiveId: activeMasalaId };
  }
  // Closing a pinned tab is allowed only if explicitly unpinned first or via close button (we allow explicit close, keep pinned protected during closeOthers)
  const nextTabs = tabs.filter((t) => t.masalaId !== targetMasalaId);
  if (activeMasalaId !== targetMasalaId) {
    return { tabs: nextTabs, nextActiveId: activeMasalaId };
  }
  if (nextTabs.length === 0) {
    return { tabs: nextTabs, nextActiveId: null };
  }
  const fallbackIdx = Math.min(idx, nextTabs.length - 1);
  return { tabs: nextTabs, nextActiveId: nextTabs[fallbackIdx].masalaId };
}

export function closeOtherTabs(tabs: OpenTabItem[], keepMasalaId: string): OpenTabItem[] {
  return tabs.filter((t) => t.masalaId === keepMasalaId || t.pinned);
}

export function togglePinTab(tabs: OpenTabItem[], masalaId: string): OpenTabItem[] {
  const updated = tabs.map((t) =>
    t.masalaId === masalaId ? { ...t, pinned: !t.pinned } : t
  );
  // Keep pinned tabs neatly grouped at the start of the strip
  const pinned = updated.filter((t) => t.pinned);
  const unpinned = updated.filter((t) => !t.pinned);
  return [...pinned, ...unpinned];
}

export function pruneInvalidTabs(
  tabs: OpenTabItem[],
  validActiveIds: Set<string>
): OpenTabItem[] {
  return tabs.filter((t) => validActiveIds.has(t.masalaId));
}

export function serializeOpenTabs(tabs: OpenTabItem[]): string {
  return JSON.stringify(
    tabs.map((t) => ({
      masalaId: String(t.masalaId),
      pinned: Boolean(t.pinned),
    }))
  );
}

export function deserializeOpenTabs(raw: string | null | undefined): OpenTabItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: OpenTabItem[] = [];
    for (const entry of parsed) {
      if (entry && typeof entry.masalaId === 'string' && entry.masalaId && !seen.has(entry.masalaId)) {
        seen.add(entry.masalaId);
        out.push({ masalaId: entry.masalaId, pinned: Boolean(entry.pinned) });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function clampSplitRatio(ratio: number, min = 25, max = 75): number {
  if (!Number.isFinite(ratio)) return 50;
  return Math.max(min, Math.min(max, Math.round(ratio * 10) / 10));
}

export function resolveSecondaryMasalaId(
  activeMasailIds: string[],
  primaryMasalaId: string | null,
  preferredSecondaryId?: string | null
): string | null {
  if (
    preferredSecondaryId &&
    preferredSecondaryId !== primaryMasalaId &&
    activeMasailIds.includes(preferredSecondaryId)
  ) {
    return preferredSecondaryId;
  }
  const distinct = activeMasailIds.find((id) => id !== primaryMasalaId);
  return distinct || primaryMasalaId || null;
}

export function swapSplitPanes(
  primaryId: string | null,
  secondaryId: string | null
): { primaryId: string | null; secondaryId: string | null } {
  if (!primaryId || !secondaryId || primaryId === secondaryId) {
    return { primaryId, secondaryId };
  }
  return { primaryId: secondaryId, secondaryId: primaryId };
}

/**
 * Moves a tab one slot left (-1) or right (+1) while respecting the pinned/unpinned partition.
 */
export function moveTabByDelta(
  tabs: OpenTabItem[],
  masalaId: string,
  delta: -1 | 1
): OpenTabItem[] {
  const idx = tabs.findIndex((t) => t.masalaId === masalaId);
  if (idx === -1) return tabs;
  const targetIdx = idx + delta;
  if (targetIdx < 0 || targetIdx >= tabs.length) return tabs;
  if (tabs[idx].pinned !== tabs[targetIdx].pinned) return tabs;
  const next = [...tabs];
  const [moved] = next.splice(idx, 1);
  next.splice(targetIdx, 0, moved);
  return next;
}

/**
 * Reorders `sourceMasalaId` relative to `targetMasalaId` ('before' | 'after')
 * while keeping pinned tabs grouped at the start of the tab strip.
 */
export function reorderOpenTab(
  tabs: OpenTabItem[],
  sourceMasalaId: string,
  targetMasalaId: string,
  placement: 'before' | 'after'
): OpenTabItem[] {
  if (!sourceMasalaId || !targetMasalaId || sourceMasalaId === targetMasalaId) return tabs;
  const srcIdx = tabs.findIndex((t) => t.masalaId === sourceMasalaId);
  const tgtIdx = tabs.findIndex((t) => t.masalaId === targetMasalaId);
  if (srcIdx === -1 || tgtIdx === -1) return tabs;

  const sourceTab = tabs[srcIdx];
  const without = tabs.filter((t) => t.masalaId !== sourceMasalaId);
  const adjustedTgtIdx = without.findIndex((t) => t.masalaId === targetMasalaId);
  if (adjustedTgtIdx === -1) return tabs;

  let insertIdx = placement === 'after' ? adjustedTgtIdx + 1 : adjustedTgtIdx;

  // Enforce pinned group boundary cleanly
  const firstUnpinnedIdx = without.findIndex((t) => !t.pinned);
  const pinnedEnd = firstUnpinnedIdx === -1 ? without.length : firstUnpinnedIdx;
  if (sourceTab.pinned) {
    insertIdx = Math.max(0, Math.min(pinnedEnd, insertIdx));
  } else {
    insertIdx = Math.max(pinnedEnd, Math.min(without.length, insertIdx));
  }

  const next = [...without];
  next.splice(insertIdx, 0, sourceTab);
  return next;
}

export interface ClosedTabRecord {
  masalaId: string;
  index: number;
  pinned: boolean;
  closedAt: number;
}

export function pushClosedTab(
  stack: ClosedTabRecord[],
  record: ClosedTabRecord,
  max = 20
): ClosedTabRecord[] {
  if (!record.masalaId) return stack;
  const deduped = stack.filter((item) => item.masalaId !== record.masalaId);
  return [record, ...deduped].slice(0, max);
}

export function popValidClosedTab(
  stack: ClosedTabRecord[],
  openTabs: OpenTabItem[],
  validActiveIds: Set<string>
): { reopened: ClosedTabRecord | null; restStack: ClosedTabRecord[]; tabs: OpenTabItem[] } {
  const openIds = new Set(openTabs.map((t) => t.masalaId));
  let idx = -1;
  for (let i = 0; i < stack.length; i += 1) {
    const cand = stack[i];
    if (validActiveIds.has(cand.masalaId) && !openIds.has(cand.masalaId)) {
      idx = i;
      break;
    }
  }
  if (idx === -1) {
    return { reopened: null, restStack: stack, tabs: openTabs };
  }
  const reopened = stack[idx];
  const restStack = stack.slice(idx + 1);
  const nextTabs = [...openTabs];
  const firstUnpinned = nextTabs.findIndex((t) => !t.pinned);
  const pinnedEnd = firstUnpinned === -1 ? nextTabs.length : firstUnpinned;
  const insertAt = reopened.pinned
    ? Math.max(0, Math.min(pinnedEnd, reopened.index))
    : Math.max(pinnedEnd, Math.min(nextTabs.length, reopened.index));
  nextTabs.splice(insertAt, 0, { masalaId: reopened.masalaId, pinned: reopened.pinned });
  return { reopened, restStack, tabs: nextTabs };
}

export interface MasalaNavHistoryState {
  backStack: string[];
  forwardStack: string[];
}

export function recordMasalaNavigation(
  history: MasalaNavHistoryState,
  fromId: string | null,
  toId: string,
  max = 50
): MasalaNavHistoryState {
  if (!toId || !fromId || fromId === toId) return history;
  const backTop = history.backStack[history.backStack.length - 1];
  const nextBack = backTop === fromId ? history.backStack : [...history.backStack, fromId].slice(-max);
  return {
    backStack: nextBack,
    forwardStack: [],
  };
}

export function stepMasalaNavigation(
  history: MasalaNavHistoryState,
  currentId: string | null,
  direction: 'back' | 'forward',
  validActiveIds: Set<string>,
  max = 50
): { targetId: string | null; history: MasalaNavHistoryState } {
  if (direction === 'back') {
    const nextBack = [...history.backStack];
    let targetId: string | null = null;
    while (nextBack.length > 0) {
      const cand = nextBack.pop()!;
      if (cand !== currentId && validActiveIds.has(cand)) {
        targetId = cand;
        break;
      }
    }
    if (!targetId) return { targetId: null, history };
    const nextForward =
      currentId && validActiveIds.has(currentId)
        ? [...history.forwardStack, currentId].slice(-max)
        : history.forwardStack;
    return {
      targetId,
      history: { backStack: nextBack, forwardStack: nextForward },
    };
  }

  const nextForward = [...history.forwardStack];
  let targetId: string | null = null;
  while (nextForward.length > 0) {
    const cand = nextForward.pop()!;
    if (cand !== currentId && validActiveIds.has(cand)) {
      targetId = cand;
      break;
    }
  }
  if (!targetId) return { targetId: null, history };
  const nextBack =
    currentId && validActiveIds.has(currentId)
      ? [...history.backStack, currentId].slice(-max)
      : history.backStack;
  return {
    targetId,
    history: { backStack: nextBack, forwardStack: nextForward },
  };
}
