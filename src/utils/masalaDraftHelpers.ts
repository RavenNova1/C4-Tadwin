import { MasalaDraftNote, MasalaDraftNoteColor } from '../types';

export type MasalaDraftFilter = 'all' | 'active' | 'pinned' | 'done';
export type MasalaDraftSort = 'pinned-order' | 'newest';
export type MasalaDraftInsertMode = 'paragraph' | 'quote' | 'toggle' | 'benefit' | 'alert';

const VALID_COLORS = new Set<MasalaDraftNoteColor>(['default', 'amber', 'emerald', 'rose', 'sky']);

export const DRAFT_NOTE_COLORS: Array<{
  id: MasalaDraftNoteColor;
  label: string;
  dotClass: string;
  cardBg: string;
  cardBorder: string;
  badgeClass: string;
}> = [
  {
    id: 'default',
    label: 'عامة',
    dotClass: 'bg-stone-400',
    cardBg: 'bg-white',
    cardBorder: 'border-stone-200/80',
    badgeClass: 'bg-stone-100 text-stone-600',
  },
  {
    id: 'amber',
    label: 'تذكير',
    dotClass: 'bg-amber-500',
    cardBg: 'bg-amber-50/40',
    cardBorder: 'border-amber-200/75',
    badgeClass: 'bg-amber-100/70 text-amber-800',
  },
  {
    id: 'emerald',
    label: 'فائدة',
    dotClass: 'bg-emerald-500',
    cardBg: 'bg-emerald-50/35',
    cardBorder: 'border-emerald-200/75',
    badgeClass: 'bg-emerald-100/70 text-emerald-800',
  },
  {
    id: 'sky',
    label: 'مرجع',
    dotClass: 'bg-sky-500',
    cardBg: 'bg-sky-50/35',
    cardBorder: 'border-sky-200/75',
    badgeClass: 'bg-sky-100/70 text-sky-800',
  },
  {
    id: 'rose',
    label: 'تنبيه',
    dotClass: 'bg-rose-500',
    cardBg: 'bg-rose-50/35',
    cardBorder: 'border-rose-200/75',
    badgeClass: 'bg-rose-100/70 text-rose-800',
  },
];

export function sanitizeDraftColor(raw: unknown): MasalaDraftNoteColor {
  if (typeof raw === 'string' && VALID_COLORS.has(raw as MasalaDraftNoteColor)) {
    return raw as MasalaDraftNoteColor;
  }
  return 'default';
}

export function normalizeMasalaDraftNotes(raw: unknown): MasalaDraftNote[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const normalized: MasalaDraftNote[] = [];
  const fallbackIso = '2026-01-01T00:00:00.000Z';

  for (let idx = 0; idx < raw.length; idx++) {
    const item = raw[idx];
    if (!item || typeof item !== 'object') continue;
    const text = typeof (item as any).text === 'string' ? (item as any).text : '';
    const title = typeof (item as any).title === 'string' ? (item as any).title.trim() : '';
    if (!text.trim() && !title) continue;

    let id = typeof (item as any).id === 'string' ? (item as any).id.trim() : '';
    if (!id) id = `draft_${idx + 1}`;
    if (seen.has(id)) {
      id = `${id}_${idx + 1}`;
    }
    seen.add(id);

    const createdAt =
      typeof (item as any).createdAt === 'string' && (item as any).createdAt.trim()
        ? (item as any).createdAt
        : fallbackIso;
    const updatedAt =
      typeof (item as any).updatedAt === 'string' && (item as any).updatedAt.trim()
        ? (item as any).updatedAt
        : createdAt;

    normalized.push({
      id,
      ...(title ? { title } : {}),
      text,
      color: sanitizeDraftColor((item as any).color),
      pinned: Boolean((item as any).pinned),
      done: Boolean((item as any).done),
      createdAt,
      updatedAt,
    });
  }

  return normalized;
}

export function createMasalaDraftNote(
  text: string,
  opts?: {
    title?: string;
    color?: MasalaDraftNoteColor;
    pinned?: boolean;
    nowIso?: string;
  }
): MasalaDraftNote {
  const now = opts?.nowIso || new Date().toISOString();
  const cleanTitle = opts?.title?.trim() || '';
  return {
    id: `draft_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    ...(cleanTitle ? { title: cleanTitle } : {}),
    text: text.replace(/\r\n/g, '\n').trimEnd(),
    color: sanitizeDraftColor(opts?.color),
    pinned: Boolean(opts?.pinned),
    done: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function sortMasalaDraftNotes(
  notes: MasalaDraftNote[],
  sort: MasalaDraftSort = 'pinned-order'
): MasalaDraftNote[] {
  const list = [...notes];
  if (sort === 'newest') {
    return list.sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      return (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt);
    });
  }
  return list.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1;
    }
    if (Boolean(a.done) !== Boolean(b.done)) {
      return a.done ? 1 : -1;
    }
    return 0;
  });
}

export function filterMasalaDraftNotes(
  notes: MasalaDraftNote[],
  opts?: {
    query?: string;
    filter?: MasalaDraftFilter;
    color?: MasalaDraftNoteColor | 'all';
  }
): MasalaDraftNote[] {
  const filter = opts?.filter || 'all';
  const color = opts?.color || 'all';
  const q = (opts?.query || '').trim().toLowerCase();

  return notes.filter((note) => {
    if (filter === 'active' && note.done) return false;
    if (filter === 'done' && !note.done) return false;
    if (filter === 'pinned' && !note.pinned) return false;
    if (color !== 'all' && sanitizeDraftColor(note.color) !== color) return false;
    if (q) {
      const hay = `${note.title || ''}\n${note.text || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function moveMasalaDraftNote(
  notes: MasalaDraftNote[],
  id: string,
  direction: 'up' | 'down'
): MasalaDraftNote[] {
  const idx = notes.findIndex((n) => n.id === id);
  if (idx === -1) return notes;
  const swapWith = direction === 'up' ? idx - 1 : idx + 1;
  if (swapWith < 0 || swapWith >= notes.length) return notes;
  const copy = [...notes];
  const [moved] = copy.splice(idx, 1);
  copy.splice(swapWith, 0, moved);
  return copy;
}

export function countActiveDraftNotes(notes?: MasalaDraftNote[] | null): number {
  if (!Array.isArray(notes) || notes.length === 0) return 0;
  let count = 0;
  for (const n of notes) {
    if (!n?.done && (n?.text?.trim() || n?.title?.trim())) count++;
  }
  return count;
}

export function parseGlobalDraftNotesJson(raw: string | null | undefined): MasalaDraftNote[] {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return normalizeMasalaDraftNotes(parsed);
  } catch {
    return [];
  }
}

function textToTipTapParagraphs(text: string): any[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const paragraphs = lines.map((line) => {
    const clean = line;
    return clean
      ? { type: 'paragraph', content: [{ type: 'text', text: clean }] }
      : { type: 'paragraph' };
  });
  return paragraphs.length > 0 ? paragraphs : [{ type: 'paragraph' }];
}

export function deriveShortDraftTitle(note: Pick<MasalaDraftNote, 'title' | 'text'>): string {
  if (note.title?.trim()) return note.title.trim();
  const firstLine =
    (note.text || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean) || 'مسودة';
  return firstLine.length > 56 ? `${firstLine.slice(0, 56).trim()}…` : firstLine;
}

export function buildTipTapNodesFromDraftText(
  text: string,
  mode: MasalaDraftInsertMode,
  options?: {
    toggleTitle?: string;
    source?: string;
    open?: boolean;
  }
): any[] {
  const cleanText = text.replace(/\r\n/g, '\n').trim();
  if (!cleanText) return [{ type: 'paragraph' }];

  const paragraphs = textToTipTapParagraphs(cleanText);

  if (mode === 'paragraph') {
    return paragraphs;
  }

  if (mode === 'quote') {
    return [
      {
        type: 'scholarlyQuote',
        attrs: { source: options?.source || '' },
        content: paragraphs,
      },
    ];
  }

  if (mode === 'benefit' || mode === 'alert') {
    return [
      {
        type: 'callout',
        attrs: { type: mode },
        content: paragraphs,
      },
    ];
  }

  // mode === 'toggle'
  const explicitTitle = options?.toggleTitle?.trim();
  const lines = cleanText.split('\n');
  let titleText = explicitTitle || '';
  let bodyParagraphs = paragraphs;

  if (!titleText) {
    if (lines.length > 1 && lines[0].trim()) {
      titleText = lines[0].trim();
      const rest = lines.slice(1).join('\n').trim();
      bodyParagraphs = rest ? textToTipTapParagraphs(rest) : [{ type: 'paragraph' }];
    } else {
      titleText = deriveShortDraftTitle({ text: cleanText });
    }
  }

  return [
    {
      type: 'toggle',
      attrs: {
        title: titleText,
        open: options?.open ?? true,
      },
      content: [
        {
          type: 'toggleTitle',
          attrs: { level: 0 },
          content: titleText ? [{ type: 'text', text: titleText }] : [],
        },
        {
          type: 'toggleBody',
          content: bodyParagraphs,
        },
      ],
    },
  ];
}

export function buildBulkToggleNodeFromDrafts(
  notes: MasalaDraftNote[],
  title = 'نقاط وملاحظات مجمّعة من المسودة',
  open = true
): any | null {
  const usable = notes.filter((n) => !n.done && (n.text.trim() || n.title?.trim()));
  if (usable.length === 0) return null;

  const bodyNodes: any[] = [];
  for (const item of usable) {
    const header = item.title?.trim();
    const lines = item.text.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0);
    if (header) {
      bodyNodes.push({
        type: 'paragraph',
        content: [{ type: 'text', marks: [{ type: 'bold' }], text: `• ${header}` }],
      });
    }
    if (lines.length === 0 && !header) continue;
    lines.forEach((line, idx) => {
      bodyNodes.push({
        type: 'paragraph',
        content: [{ type: 'text', text: !header && idx === 0 ? `• ${line}` : line }],
      });
    });
  }

  if (bodyNodes.length === 0) return null;

  const cleanTitle = title.trim() || 'نقاط وملاحظات مجمّعة من المسودة';
  return {
    type: 'toggle',
    attrs: {
      title: cleanTitle,
      open,
    },
    content: [
      {
        type: 'toggleTitle',
        attrs: { level: 0 },
        content: [{ type: 'text', text: cleanTitle }],
      },
      {
        type: 'toggleBody',
        content: bodyNodes,
      },
    ],
  };
}

export function formatDraftsAsPlainText(notes: MasalaDraftNote[]): string {
  return notes
    .filter((n) => n.text.trim() || n.title?.trim())
    .map((n) => {
      const prefix = n.done ? '[✓] ' : '• ';
      if (n.title?.trim() && n.text.trim()) {
        return `${prefix}${n.title.trim()}\n${n.text.trim()}`;
      }
      return `${prefix}${(n.title || n.text).trim()}`;
    })
    .join('\n\n');
}

export function extractPlainTextFromDraftDoc(doc: any): string {
  if (!doc || typeof doc !== 'object') return '';
  const blocks: string[] = [];

  const collectInline = (node: any): string => {
    if (!node || typeof node !== 'object') return '';
    if (node.type === 'text') return typeof node.text === 'string' ? node.text : '';
    if (node.type === 'hardBreak') return '\n';
    if (node.type === 'linkMention') {
      const label = typeof node.attrs?.title === 'string' ? node.attrs.title.trim() : '';
      const url = typeof node.attrs?.url === 'string' ? node.attrs.url.trim() : '';
      return label || url;
    }
    if (Array.isArray(node.content)) {
      return node.content.map(collectInline).join('');
    }
    return '';
  };

  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (
      node.type === 'paragraph' ||
      node.type === 'heading' ||
      node.type === 'toggleTitle'
    ) {
      const txt = collectInline(node).trim();
      if (txt) blocks.push(txt);
      return;
    }
    if (node.type === 'quranVerse') {
      const text = typeof node.attrs?.text === 'string' ? node.attrs.text.trim() : '';
      if (text) blocks.push(text);
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  };

  walk(doc);
  return blocks.join('\n').trim();
}

export function computeDraftWordCount(plainText: string): number {
  const trimmed = (plainText || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function hasNonEmptyDraftDoc(doc: any, plainText?: string): boolean {
  if (typeof plainText === 'string' && plainText.trim().length > 0) return true;
  if (!doc || typeof doc !== 'object') return false;
  if (extractPlainTextFromDraftDoc(doc).trim().length > 0) return true;
  const content = Array.isArray(doc.content) ? doc.content : [];
  return content.some((n: any) => n && typeof n === 'object' && n.type !== 'paragraph');
}

export function buildDraftDocFromLegacyNotes(notes: MasalaDraftNote[]): any {
  const normalized = normalizeMasalaDraftNotes(notes);
  if (normalized.length === 0) {
    return { type: 'doc', content: [{ type: 'paragraph' }] };
  }
  const content: any[] = [];
  for (const note of normalized) {
    if (note.title?.trim()) {
      content.push({
        type: 'heading',
        attrs: { level: 3 },
        content: [{ type: 'text', text: note.title.trim() }],
      });
    }
    const lines = (note.text || '').replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      content.push(
        line.trim()
          ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
          : { type: 'paragraph' }
      );
    }
  }
  return {
    type: 'doc',
    content: content.length > 0 ? content : [{ type: 'paragraph' }],
  };
}

export function parseDraftPaperStorageJson(raw: string | null | undefined): {
  doc: any | null;
  plainText: string;
} {
  if (!raw || typeof raw !== 'string') return { doc: null, plainText: '' };
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.type === 'doc') {
      const plainText = extractPlainTextFromDraftDoc(parsed);
      return { doc: parsed, plainText };
    }
    if (parsed && typeof parsed === 'object' && parsed.doc?.type === 'doc') {
      const plainText =
        typeof parsed.plainText === 'string'
          ? parsed.plainText
          : extractPlainTextFromDraftDoc(parsed.doc);
      return { doc: parsed.doc, plainText };
    }
  } catch {
    // ignore
  }
  return { doc: null, plainText: '' };
}

