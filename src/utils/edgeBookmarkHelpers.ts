export type EdgeBookmarkSide = 'left' | 'right';

export interface EdgeBookmarkData {
  color: string;
  label?: string;
  side?: EdgeBookmarkSide;
}

export interface EdgeBookmarkPreset {
  id: string;
  label: string;
  color: string;
}

export const DEFAULT_EDGE_BOOKMARK_COLOR = '#C94A4A';

/**
 * Tactile matte paper-flag palette (inspired by classic physical book index tabs).
 * Users can also pick ANY arbitrary hex color via the free color picker.
 */
export const EDGE_BOOKMARK_PRESETS: readonly EdgeBookmarkPreset[] = [
  { id: 'crimson', label: 'أحمر', color: '#C94A4A' },
  { id: 'saffron', label: 'ذهبي', color: '#D69A32' },
  { id: 'olive', label: 'زيتوني', color: '#4B8361' },
  { id: 'cobalt', label: 'نيلي', color: '#46769B' },
  { id: 'plum', label: 'بنفسجي', color: '#7E5C99' },
  { id: 'terracotta', label: 'طوبي', color: '#C76B3E' },
  { id: 'rose', label: 'وردي', color: '#C86D88' },
  { id: 'ink', label: 'حبر داكن', color: '#4A423A' },
];

export const QUICK_EDGE_BOOKMARK_LABELS: readonly string[] = [
  'مهم',
  'مراجعة',
  'دليل',
  'سؤال',
  'للحفظ',
  'important',
];

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function normalizeEdgeBookmarkColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return null;
  if (trimmed.length === 4) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return trimmed.toUpperCase();
}

export function normalizeEdgeBookmark(raw: unknown): EdgeBookmarkData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const color = normalizeEdgeBookmarkColor(obj.color);
  if (!color) return null;
  const rawLabel = typeof obj.label === 'string' ? obj.label.replace(/\s+/g, ' ').trim() : '';
  const label = rawLabel ? rawLabel.slice(0, 42) : undefined;
  const side: EdgeBookmarkSide = obj.side === 'right' ? 'right' : 'left';
  return {
    color,
    ...(label ? { label } : {}),
    side,
  };
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeEdgeBookmarkColor(hex) || DEFAULT_EDGE_BOOKMARK_COLOR;
  const num = parseInt(norm.slice(1), 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

/**
 * Computes crisp readable foreground text ink (warm off-white or dark espresso)
 * for any arbitrary user-picked bookmark color.
 */
export function getEdgeBookmarkContrast(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.44 ? '#2A2118' : '#FFFBF4';
}

/**
 * Computes a slightly deeper edge shade for crisp paper-cut borders.
 */
export function getEdgeBookmarkDarkerBorder(hex: string, factor = 0.78): string {
  const { r, g, b } = hexToRgb(hex);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor)));
  const toHex = (v: number) => v.toString(16).padStart(2, '0');
  return `#${toHex(clamp(r))}${toHex(clamp(g))}${toHex(clamp(b))}`.toUpperCase();
}

export interface RawEdgeTabSlot {
  pos: number;
  side: EdgeBookmarkSide;
  desiredTopPx: number;
  tabHeightPx?: number;
}

/**
 * Nudges closely stacked paper tabs on the same side downward slightly
 * so adjacent bookmarked lines NEVER physically overlap one another.
 */
export function resolveEdgeBookmarkPositions(
  slots: RawEdgeTabSlot[],
  minGapPx = 4,
  defaultHeightPx = 28
): Map<number, number> {
  const result = new Map<number, number>();
  const bySide: Record<EdgeBookmarkSide, RawEdgeTabSlot[]> = {
    left: [],
    right: [],
  };

  for (const s of slots) {
    bySide[s.side].push(s);
  }

  for (const side of ['left', 'right'] as const) {
    const list = [...bySide[side]].sort((a, b) => a.desiredTopPx - b.desiredTopPx || a.pos - b.pos);
    let lastBottom = -Infinity;
    for (const item of list) {
      const h = item.tabHeightPx ?? defaultHeightPx;
      const clampedTop = Math.max(item.desiredTopPx, lastBottom + minGapPx);
      result.set(item.pos, Math.round(clampedTop));
      lastBottom = clampedTop + h;
    }
  }

  return result;
}
