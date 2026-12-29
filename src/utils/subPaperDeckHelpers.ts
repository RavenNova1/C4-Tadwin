export interface SubPaperItem {
  id: string;
  title: string;
  /** Optional matte color hex for the button accent */
  color?: string;
  /** Full native TipTap JSON document ({ type: 'doc', content: [...] }) */
  content: any;
}

export type SubPaperAccentStyle = 'right' | 'top' | 'full' | 'none';
export type SubPaperSurfaceStyle = 'ivory' | 'parchment' | 'soft' | 'outline';
export type SubPaperShadowStyle = 'none' | 'subtle' | 'medium' | 'strong';
export type SubPaperPaddingPreset = 'compact' | 'comfortable' | 'spacious';
export type SubPaperGapPreset = 'tight' | 'normal' | 'wide';
export type SubPaperWidthPreset = 'full' | 'wide' | 'medium' | 'compact';

export interface SubPaperDeckConfig {
  /** Number of columns (1–4) */
  columns: 1 | 2 | 3 | 4;
  /** Overall deck width relative to editor surface */
  width: SubPaperWidthPreset;
  /** Grid gap preset */
  gap: SubPaperGapPreset;
  /** Card minimum height in px (100–380) */
  minHeight: number;
  /** Card internal padding preset */
  padding: SubPaperPaddingPreset;
  /** Border radius in px (4–24) */
  radius: number;
  /** Border thickness in px (0, 1, 1.5, 2, 3) */
  borderWidth: 0 | 1 | 1.5 | 2 | 3;
  /** Where the card's color accent appears */
  accentStyle: SubPaperAccentStyle;
  /** Accent stripe width in px when right/top (2–8) */
  accentThickness: number;
  /** Background surface look */
  surface: SubPaperSurfaceStyle;
  /** Elevation shadow preset */
  shadow: SubPaperShadowStyle;
  /** Title font size in px (14–28) */
  titleSize: number;
  /** Title alignment */
  titleAlign: 'right' | 'center';
  /** Preview body font size in px (12–24) */
  previewSize: number;
  /** Max clamped preview lines (0 = show all text without clamping) */
  previewLines: number;
  /** Preview line height (1.4–2.3) */
  lineHeight: number;
  /** Show hairline divider under card title */
  showHeaderDivider: boolean;
  /** Show footnote count badge on card */
  showFootnoteBadge: boolean;
  /** Always show word count (otherwise hover-only) */
  alwaysShowWordCount: boolean;
  /** Show bottom gradient fade when preview is truncated */
  showFade: boolean;
  /** Show "open" hint cue in footer */
  showOpenHint: boolean;
  /** Hide header divider & show deck title only when typed */
  showDeckHeader: boolean;
}

export const DEFAULT_SUB_PAPER_DECK_CONFIG: SubPaperDeckConfig = {
  columns: 2,
  width: 'full',
  gap: 'normal',
  minHeight: 185,
  padding: 'comfortable',
  radius: 12,
  borderWidth: 1.5,
  accentStyle: 'right',
  accentThickness: 4,
  surface: 'ivory',
  shadow: 'medium',
  titleSize: 19,
  titleAlign: 'right',
  previewSize: 16,
  previewLines: 5,
  lineHeight: 1.95,
  showHeaderDivider: true,
  showFootnoteBadge: true,
  alwaysShowWordCount: false,
  showFade: true,
  showOpenHint: true,
  showDeckHeader: true,
};

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeSubPaperDeckConfig(raw: unknown): SubPaperDeckConfig {
  const d = DEFAULT_SUB_PAPER_DECK_CONFIG;
  if (!raw || typeof raw !== 'object') return { ...d };
  const o = raw as Record<string, unknown>;

  const colsRaw = Number(o.columns);
  const columns: 1 | 2 | 3 | 4 =
    colsRaw === 1 || colsRaw === 2 || colsRaw === 3 || colsRaw === 4 ? colsRaw : d.columns;

  const width: SubPaperWidthPreset =
    o.width === 'full' || o.width === 'wide' || o.width === 'medium' || o.width === 'compact'
      ? o.width
      : d.width;

  const gap: SubPaperGapPreset =
    o.gap === 'tight' || o.gap === 'normal' || o.gap === 'wide' ? o.gap : d.gap;

  const padding: SubPaperPaddingPreset =
    o.padding === 'compact' || o.padding === 'comfortable' || o.padding === 'spacious'
      ? o.padding
      : d.padding;

  const bwRaw = Number(o.borderWidth);
  const borderWidth: 0 | 1 | 1.5 | 2 | 3 =
    bwRaw === 0 || bwRaw === 1 || bwRaw === 1.5 || bwRaw === 2 || bwRaw === 3
      ? bwRaw
      : d.borderWidth;

  const accentStyle: SubPaperAccentStyle =
    o.accentStyle === 'right' ||
    o.accentStyle === 'top' ||
    o.accentStyle === 'full' ||
    o.accentStyle === 'none'
      ? o.accentStyle
      : d.accentStyle;

  const surface: SubPaperSurfaceStyle =
    o.surface === 'ivory' ||
    o.surface === 'parchment' ||
    o.surface === 'soft' ||
    o.surface === 'outline'
      ? o.surface
      : d.surface;

  const shadow: SubPaperShadowStyle =
    o.shadow === 'none' || o.shadow === 'subtle' || o.shadow === 'medium' || o.shadow === 'strong'
      ? o.shadow
      : d.shadow;

  return {
    columns,
    width,
    gap,
    minHeight: Math.round(clampNum(o.minHeight, 100, 380, d.minHeight)),
    padding,
    radius: Math.round(clampNum(o.radius, 4, 24, d.radius)),
    borderWidth,
    accentStyle,
    accentThickness: Math.round(clampNum(o.accentThickness, 2, 8, d.accentThickness)),
    surface,
    shadow,
    titleSize: Math.round(clampNum(o.titleSize, 14, 28, d.titleSize)),
    titleAlign: o.titleAlign === 'center' ? 'center' : 'right',
    previewSize: Math.round(clampNum(o.previewSize, 12, 24, d.previewSize)),
    previewLines: Math.round(clampNum(o.previewLines, 0, 14, d.previewLines)),
    lineHeight: Number(clampNum(o.lineHeight, 1.4, 2.3, d.lineHeight).toFixed(2)),
    showHeaderDivider: typeof o.showHeaderDivider === 'boolean' ? o.showHeaderDivider : d.showHeaderDivider,
    showFootnoteBadge: typeof o.showFootnoteBadge === 'boolean' ? o.showFootnoteBadge : d.showFootnoteBadge,
    alwaysShowWordCount:
      typeof o.alwaysShowWordCount === 'boolean' ? o.alwaysShowWordCount : d.alwaysShowWordCount,
    showFade: typeof o.showFade === 'boolean' ? o.showFade : d.showFade,
    showOpenHint: typeof o.showOpenHint === 'boolean' ? o.showOpenHint : d.showOpenHint,
    showDeckHeader: typeof o.showDeckHeader === 'boolean' ? o.showDeckHeader : d.showDeckHeader,
  };
}

export const SUB_PAPER_ACCENT_SWATCHES: readonly { hex: string; label: string }[] = [
  { hex: '#8A4A1F', label: 'عنبر داكن' },
  { hex: '#A64444', label: 'عقيقي' },
  { hex: '#3E7458', label: 'زيتوني' },
  { hex: '#3D6A8A', label: 'نيلي' },
  { hex: '#73538C', label: 'أرجواني' },
  { hex: '#AF5E2C', label: 'طوبي' },
  { hex: '#6E6152', label: 'حجري' },
];

export const EMPTY_SUB_PAPER_DOC = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
};

export function createSubPaperItem(index = 1, title?: string, color?: string): SubPaperItem {
  const safeColor =
    color || SUB_PAPER_ACCENT_SWATCHES[(index - 1) % SUB_PAPER_ACCENT_SWATCHES.length].hex;
  return {
    id: `sp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: (title || '').trim() || `صفحة ${index}`,
    color: safeColor,
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
  };
}

export function createDefaultSubPaperItems(count = 4): SubPaperItem[] {
  return Array.from({ length: count }, (_, idx) =>
    createSubPaperItem(idx + 1, `${idx + 1}`)
  );
}

export function normalizeSubPaperItems(raw: unknown): SubPaperItem[] {
  if (!Array.isArray(raw)) return [];
  const out: SubPaperItem[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    const id = rawId && !seen.has(rawId) ? rawId : `sp_${i + 1}_${Math.random().toString(36).slice(2, 6)}`;
    seen.add(id);

    const title =
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim().slice(0, 80)
        : `${i + 1}`;
    const color =
      typeof obj.color === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(obj.color.trim())
        ? obj.color.trim()
        : undefined;
    const rawContent =
      obj.content && typeof obj.content === 'object'
        ? (obj.content as Record<string, unknown>)
        : null;
    const content =
      rawContent && rawContent.type === 'doc' && Array.isArray(rawContent.content)
        ? rawContent
        : { type: 'doc', content: [{ type: 'paragraph' }] };

    out.push({
      id,
      title,
      ...(color ? { color } : {}),
      content,
    });
  }
  return out;
}

export function countSubPaperWords(doc: any): number {
  if (!doc || typeof doc !== 'object') return 0;
  const parts: string[] = [];
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'text' && typeof n.text === 'string') {
      parts.push(n.text);
      return;
    }
    if (n.type === 'masalaLink' && n.attrs?.title) {
      parts.push(String(n.attrs.title));
      return;
    }
    if (n.type === 'quranVerse' && n.attrs?.text) {
      parts.push(String(n.attrs.text));
      return;
    }
    if (Array.isArray(n.content)) {
      for (const c of n.content) walk(c);
      parts.push(' ');
    }
  };
  walk(doc);
  const clean = parts.join('').replace(/\s+/g, ' ').trim();
  return clean ? clean.split(' ').length : 0;
}

export function countSubPaperFootnotes(doc: any): number {
  if (!doc || typeof doc !== 'object') return 0;
  let count = 0;
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'footnote') {
      count += 1;
      return;
    }
    if (Array.isArray(n.content)) {
      for (const c of n.content) walk(c);
    }
  };
  walk(doc);
  return count;
}

/**
 * Produces clean, readable preview text for inline Sub-Paper Deck square cards.
 * Preserves Quran verses, inline footnote numbers, toggle titles, and paragraph breaks.
 */
export function getSubPaperPreviewText(doc: any, maxChars = 280): {
  text: string;
  truncated: boolean;
} {
  if (!doc || typeof doc !== 'object') return { text: '', truncated: false };
  let footnoteNum = 0;
  const blocks: string[] = [];

  const collectInline = (n: any): string => {
    if (!n || typeof n !== 'object') return '';
    if (n.type === 'text' && typeof n.text === 'string') return n.text;
    if (n.type === 'hardBreak') return ' ';
    if (n.type === 'footnote') {
      footnoteNum += 1;
      return ` [${footnoteNum}]`;
    }
    if (n.type === 'masalaLink') return String(n.attrs?.title || '');
    if (n.type === 'linkMention') return String(n.attrs?.title || n.attrs?.url || '');
    if (n.type === 'dateChip') return String(n.attrs?.label || n.attrs?.isoDate || '');
    if (n.type === 'quranVerse') {
      const verse = String(n.attrs?.text || '').trim();
      return verse ? `﴿${verse}﴾` : '';
    }
    if (Array.isArray(n.content)) {
      return n.content.map(collectInline).join('');
    }
    return '';
  };

  const walkBlocks = (n: any) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'paragraph' || n.type === 'heading') {
      const line = collectInline(n).replace(/\s+/g, ' ').trim();
      if (line) blocks.push(line);
      return;
    }
    if (n.type === 'quranVerse') {
      const verse = String(n.attrs?.text || '').trim();
      if (verse) blocks.push(`﴿${verse}﴾`);
      return;
    }
    if (n.type === 'scholarlyQuote') {
      const inner = collectInline(n).replace(/\s+/g, ' ').trim();
      if (inner) blocks.push(`«${inner}»`);
      return;
    }
    if (n.type === 'toggle' || n.type === 'toggleBlock') {
      const titleChild = Array.isArray(n.content)
        ? n.content.find((c: any) => c?.type === 'toggleTitle')
        : null;
      const bodyChild = Array.isArray(n.content)
        ? n.content.find((c: any) => c?.type === 'toggleBody')
        : null;
      const t = titleChild ? collectInline(titleChild).replace(/\s+/g, ' ').trim() : '';
      if (t) blocks.push(`▸ ${t}`);
      if (bodyChild) walkBlocks(bodyChild);
      return;
    }
    if (Array.isArray(n.content)) {
      for (const c of n.content) walkBlocks(c);
    }
  };

  walkBlocks(doc);
  const full = blocks.join('\n').trim();
  if (!full) return { text: '', truncated: false };
  if (full.length > maxChars) {
    return {
      text: `${full.slice(0, maxChars).trimEnd()}...`,
      truncated: true,
    };
  }
  return { text: full, truncated: blocks.length > 4 };
}

export function reorderSubPaperItems(
  items: SubPaperItem[],
  fromId: string,
  targetId: string
): SubPaperItem[] {
  if (!fromId || !targetId || fromId === targetId) return items;
  const fromIdx = items.findIndex((i) => i.id === fromId);
  const targetIdx = items.findIndex((i) => i.id === targetId);
  if (fromIdx === -1 || targetIdx === -1) return items;
  const copy = [...items];
  const [moved] = copy.splice(fromIdx, 1);
  copy.splice(targetIdx, 0, moved);
  return copy;
}
