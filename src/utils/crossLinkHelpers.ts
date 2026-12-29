export interface MinimalMasalaForLinks {
  id: string;
  title: string;
  folderId?: string | null;
  tags?: string[];
  plainText?: string;
  content?: any;
  isDeleted?: boolean;
  isArchived?: boolean;
  updatedAt?: string;
  lastEditedAt?: string;
}

export interface MinimalFolderForLinks {
  id: string;
  name: string;
  color?: string;
}

export interface WikiLinkTriggerState {
  active: boolean;
  query: string;
  triggerLength: number;
}

export interface WikiEmbedTriggerState extends WikiLinkTriggerState {
  isEmbed: boolean;
  hasHash: boolean;
  anchorKind?: 'section' | 'block' | null;
  masalaQuery: string;
  sectionQuery: string;
}

export interface MasalaLinkCandidate {
  id: string;
  title: string;
  folderId: string | null;
  folderName: string;
  folderColor?: string;
  snippet: string;
  tags: string[];
  updatedAt: string;
}

export interface ExtractedMasalaLink {
  masalaId?: string;
  title: string;
}

export interface DirectBacklinkItem {
  masalaId: string;
  title: string;
  folderName: string;
  folderColor?: string;
  updatedAt: string;
  snippet: string;
  matchCount: number;
}

export interface UnlinkedMentionItem {
  masalaId: string;
  title: string;
  folderName: string;
  folderColor?: string;
  updatedAt: string;
  snippet: string;
  matchedText: string;
}

export interface OutgoingLinkItem {
  masalaId: string;
  title: string;
  folderName: string;
  folderColor?: string;
  updatedAt: string;
}

export interface RelatedByTagItem {
  masalaId: string;
  title: string;
  folderName: string;
  folderColor?: string;
  sharedTags: string[];
  updatedAt: string;
}

export interface BacklinksComputationResult {
  masalaId: string;
  directBacklinks: DirectBacklinkItem[];
  unlinkedMentions: UnlinkedMentionItem[];
  outgoingLinks: OutgoingLinkItem[];
  relatedByTags: RelatedByTagItem[];
}

const ARABIC_DIACRITICS_REGEX = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/;
const ARABIC_DIACRITICS_GLOBAL = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const WORD_CHAR_REGEX = /[\p{L}\p{N}]/u;

const GENERIC_SKIP_TITLES = new Set([
  'مساله جديده',
  'مساله بدون عنوان',
  'بدون عنوان',
  'untitled',
  'new note',
]);

function normalizeSingleChar(ch: string): string {
  if (ARABIC_DIACRITICS_REGEX.test(ch)) return '';
  switch (ch) {
    case 'أ':
    case 'إ':
    case 'آ':
    case 'ٱ':
      return 'ا';
    case 'ة':
      return 'ه';
    case 'ى':
      return 'ي';
    case 'ؤ':
      return 'و';
    case 'ئ':
      return 'ي';
    default:
      return ch.toLowerCase();
  }
}

export function normalizeArabicForLink(text: string): string {
  if (!text) return '';
  return text
    .replace(ARABIC_DIACRITICS_GLOBAL, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectWikiLinkTrigger(textBeforeCaret: string): WikiLinkTriggerState {
  if (!textBeforeCaret) {
    return { active: false, query: '', triggerLength: 0 };
  }
  let idx = textBeforeCaret.lastIndexOf('[[');
  // In Arabic RTL layouts, users sometimes press `]]` to open a wikilink when no `[[` exists yet
  if (idx === -1) {
    const rtlIdx = textBeforeCaret.lastIndexOf(']]');
    if (rtlIdx !== -1 && (rtlIdx === 0 || /\s/.test(textBeforeCaret[rtlIdx - 1]))) {
      const rtlAfter = textBeforeCaret.slice(rtlIdx + 2);
      if (
        !rtlAfter.includes(']') &&
        !rtlAfter.includes('[') &&
        !rtlAfter.includes('\n') &&
        !rtlAfter.includes('\r') &&
        rtlAfter.length <= 80
      ) {
        return {
          active: true,
          query: rtlAfter,
          triggerLength: 2 + rtlAfter.length,
        };
      }
    }
    return { active: false, query: '', triggerLength: 0 };
  }
  const after = textBeforeCaret.slice(idx + 2);
  if (after.includes(']') || after.includes('\n') || after.includes('\r') || after.length > 80) {
    return { active: false, query: '', triggerLength: 0 };
  }
  return {
    active: true,
    query: after,
    triggerLength: 2 + after.length,
  };
}

export function detectWikiEmbedTrigger(textBeforeCaret: string): WikiEmbedTriggerState {
  const base = detectWikiLinkTrigger(textBeforeCaret);
  if (!base.active) {
    return {
      ...base,
      isEmbed: false,
      hasHash: false,
      anchorKind: null,
      masalaQuery: '',
      sectionQuery: '',
    };
  }
  const openIdx = textBeforeCaret.lastIndexOf('[[');
  const idx = openIdx !== -1 ? openIdx : textBeforeCaret.lastIndexOf(']]');
  const isEmbed = idx > 0 && textBeforeCaret[idx - 1] === '!';
  const hashIdx = base.query.indexOf('#');
  const caretIdx = isEmbed ? -1 : base.query.indexOf('^');
  let splitIdx = -1;
  let anchorKind: 'section' | 'block' | null = null;
  if (hashIdx !== -1 && (caretIdx === -1 || hashIdx < caretIdx)) {
    splitIdx = hashIdx;
    anchorKind = 'section';
  } else if (caretIdx !== -1) {
    splitIdx = caretIdx;
    anchorKind = 'block';
  }
  const hasHash = splitIdx !== -1;
  return {
    active: true,
    query: base.query,
    triggerLength: base.triggerLength + (isEmbed ? 1 : 0),
    isEmbed,
    hasHash,
    anchorKind,
    masalaQuery: hasHash ? base.query.slice(0, splitIdx) : base.query,
    sectionQuery: hasHash ? base.query.slice(splitIdx + 1) : '',
  };
}

export function rankMasalaLinkCandidates(
  masail: MinimalMasalaForLinks[],
  folders: MinimalFolderForLinks[],
  query: string,
  excludeId?: string,
  limit = 15
): MasalaLinkCandidate[] {
  const folderMap = new Map<string, MinimalFolderForLinks>();
  for (const f of folders) {
    folderMap.set(f.id, f);
  }

  const activeMasail = masail.filter(
    (m) => !m.isDeleted && !m.isArchived && (!excludeId || m.id !== excludeId)
  );

  const normQuery = normalizeArabicForLink(query);
  const queryTokens = normQuery ? normQuery.split(' ').filter(Boolean) : [];

  const scored: Array<{ score: number; updatedAt: string; item: MasalaLinkCandidate }> = [];

  for (const m of activeMasail) {
    const title = m.title || 'مسألة بدون عنوان';
    const normTitle = normalizeArabicForLink(title);
    const plain = (m.plainText || '').replace(/\s+/g, ' ').trim();
    const snippet = plain.slice(0, 120);
    const folder = m.folderId ? folderMap.get(m.folderId) : undefined;

    let score = 0;
    if (!normQuery) {
      score = 10;
    } else if (normTitle === normQuery) {
      score = 100;
    } else if (normTitle.startsWith(normQuery)) {
      score = 85;
    } else if (normTitle.includes(normQuery)) {
      score = 70;
    } else if (queryTokens.length > 1 && queryTokens.every((t) => normTitle.includes(t))) {
      score = 60;
    } else {
      const normTags = (m.tags || []).map((t) => normalizeArabicForLink(t)).join(' ');
      if (normTags && normTags.includes(normQuery)) {
        score = 45;
      } else {
        const normPlain = normalizeArabicForLink(plain.slice(0, 500));
        if (normPlain.includes(normQuery)) {
          score = 25;
        }
      }
    }

    if (score > 0) {
      const updatedAt = m.lastEditedAt || m.updatedAt || '';
      scored.push({
        score,
        updatedAt,
        item: {
          id: m.id,
          title,
          folderId: m.folderId ?? null,
          folderName: folder?.name || 'غير مصنف',
          folderColor: folder?.color,
          snippet,
          tags: Array.isArray(m.tags) ? m.tags : [],
          updatedAt,
        },
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.updatedAt || '').localeCompare(a.updatedAt || '');
  });

  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Finds the first occurrence of `normalizedNeedle` inside `originalText` while tolerating
 * Arabic diacritics, hamza/taa-marbuta/yaa normalization, and whitespace collapsing.
 * Enforces word boundaries on both sides to prevent partial-word false positives.
 */
export function findNormalizedSubstringRange(
  originalText: string,
  normalizedNeedle: string
): { start: number; end: number } | null {
  if (!originalText || !normalizedNeedle) return null;

  const normChars: string[] = [];
  const origIndices: number[] = [];
  let prevWasSpace = false;

  for (let i = 0; i < originalText.length; i++) {
    const raw = originalText[i];
    if (/\s/.test(raw)) {
      if (normChars.length > 0 && !prevWasSpace) {
        normChars.push(' ');
        origIndices.push(i);
        prevWasSpace = true;
      }
      continue;
    }
    const mapped = normalizeSingleChar(raw);
    if (!mapped) continue;
    for (const c of mapped) {
      normChars.push(c);
      origIndices.push(i);
    }
    prevWasSpace = false;
  }

  const normStr = normChars.join('');
  let searchFrom = 0;

  while (searchFrom <= normStr.length - normalizedNeedle.length) {
    const matchPos = normStr.indexOf(normalizedNeedle, searchFrom);
    if (matchPos === -1) return null;

    const matchEndPos = matchPos + normalizedNeedle.length - 1;
    const origStart = origIndices[matchPos];
    let origEnd = origIndices[matchEndPos] + 1;

    // Include trailing diacritics attached to the final matched letter
    while (origEnd < originalText.length && ARABIC_DIACRITICS_REGEX.test(originalText[origEnd])) {
      origEnd++;
    }

    // Check word boundaries against adjacent letters/digits in originalText
    const beforeChar = origStart > 0 ? originalText[origStart - 1] : '';
    const afterChar = origEnd < originalText.length ? originalText[origEnd] : '';
    const validLeft = !beforeChar || !WORD_CHAR_REGEX.test(beforeChar);
    const validRight = !afterChar || !WORD_CHAR_REGEX.test(afterChar);

    // Ensure not already inside [[ ... ]]
    const precedingSlice = originalText.slice(0, origStart);
    const lastOpen = precedingSlice.lastIndexOf('[[');
    const lastClose = precedingSlice.lastIndexOf(']]');
    const insideWikiBrackets = lastOpen !== -1 && lastOpen > lastClose;

    if (validLeft && validRight && !insideWikiBrackets) {
      return { start: origStart, end: origEnd };
    }

    searchFrom = matchPos + 1;
  }

  return null;
}

export function extractPlainTextFromDocJson(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'masalaLink') {
    const label = node.attrs?.title || '';
    return label ? `[[${label}]]` : '';
  }
  if (node.type === 'mediaTimestamp') {
    const label = node.attrs?.label || '00:00';
    return `[${label}]`;
  }
  if (node.type === 'dateChip') {
    return String(node.attrs?.label || node.attrs?.isoDate || '');
  }
  const edgeBmLabel =
    typeof node.attrs?.edgeBookmark?.label === 'string' && node.attrs.edgeBookmark.label.trim()
      ? ` [${node.attrs.edgeBookmark.label.trim()}]`
      : '';
  if (node.type === 'bookmarkBlock' || node.type === 'embedBlock') {
    const parts: string[] = [];
    if (node.attrs?.title) parts.push(String(node.attrs.title));
    if (Array.isArray(node.attrs?.bookmarks)) {
      for (const bm of node.attrs.bookmarks) {
        if (!bm || typeof bm !== 'object') continue;
        if (bm.title) parts.push(String(bm.title));
        if (bm.doc) parts.push(extractPlainTextFromDocJson(bm.doc));
        else if (bm.label) parts.push(String(bm.label));
        if (bm.edgeBookmark?.label) parts.push(String(bm.edgeBookmark.label));
      }
    }
    return `${parts.filter(Boolean).join('\n')}${edgeBmLabel}`;
  }
  if (node.type === 'subPaperDeck') {
    const parts: string[] = [];
    if (node.attrs?.title) parts.push(String(node.attrs.title));
    if (Array.isArray(node.attrs?.items)) {
      for (const it of node.attrs.items) {
        if (!it || typeof it !== 'object') continue;
        if (it.title) parts.push(String(it.title));
        if (it.content) parts.push(extractPlainTextFromDocJson(it.content));
      }
    }
    return `${parts.filter(Boolean).join('\n')}${edgeBmLabel}`;
  }
  if (!Array.isArray(node.content)) return edgeBmLabel.trim();

  const isBlock = [
    'doc',
    'paragraph',
    'heading',
    'blockquote',
    'bulletList',
    'orderedList',
    'listItem',
    'callout',
    'tableRow',
    'tableCell',
    'tableHeader',
    'codeBlock',
  ].includes(node.type);

  const inner = node.content.map((child: any) => extractPlainTextFromDocJson(child)).join(
    node.type === 'doc' ||
      node.type === 'bulletList' ||
      node.type === 'orderedList' ||
      node.type === 'blockquote' ||
      node.type === 'callout'
      ? '\n'
      : ''
  );

  return isBlock ? `${inner}${edgeBmLabel}` : `${inner}${edgeBmLabel}`;
}

function extractReadableBlockText(node: any): string {
  if (!node) return '';
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return ' ';
  if (node.type === 'masalaLink') return `«${node.attrs?.title || ''}»`;
  if (node.type === 'mediaTimestamp') return `[${node.attrs?.label || '00:00'}]`;
  if (node.type === 'dateChip') return String(node.attrs?.label || node.attrs?.isoDate || '');
  if (!Array.isArray(node.content)) return '';
  return node.content.map((c: any) => extractReadableBlockText(c)).join('');
}

function buildContextSnippet(fullText: string, needle?: string, maxLen = 200): string {
  const clean = fullText.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  if (!needle) return clean.slice(0, maxLen) + '…';

  const range = findNormalizedSubstringRange(clean, normalizeArabicForLink(needle));
  if (!range) return clean.slice(0, maxLen) + '…';

  const half = Math.floor((maxLen - (range.end - range.start)) / 2);
  const start = Math.max(0, range.start - Math.max(40, half));
  const end = Math.min(clean.length, range.end + Math.max(60, half));
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

export function extractMasalaLinksFromDoc(content: any, plainText?: string): ExtractedMasalaLink[] {
  const results: ExtractedMasalaLink[] = [];
  const seen = new Set<string>();

  const pushLink = (masalaId: string | undefined, title: string) => {
    const cleanTitle = (title || '').trim();
    if (!masalaId && !cleanTitle) return;
    const key = masalaId ? `id:${masalaId}` : `t:${normalizeArabicForLink(cleanTitle)}`;
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ masalaId, title: cleanTitle });
  };

  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'masalaLink') {
      pushLink(node.attrs?.masalaId, node.attrs?.title || '');
      return;
    }
    if (node.type === 'sectionTransclusion') {
      pushLink(node.attrs?.masalaId, node.attrs?.masalaTitle || '');
      return;
    }
    if (
      (node.type === 'bookmarkBlock' || node.type === 'embedBlock') &&
      Array.isArray(node.attrs?.bookmarks)
    ) {
      for (const bm of node.attrs.bookmarks) {
        if (bm && typeof bm === 'object' && bm.doc) {
          walk(bm.doc);
        }
      }
      return;
    }
    if (node.type === 'subPaperDeck' && Array.isArray(node.attrs?.items)) {
      for (const it of node.attrs.items) {
        if (it && typeof it === 'object' && it.content) {
          walk(it.content);
        }
      }
      return;
    }
    if (node.type === 'text' && typeof node.text === 'string' && node.text.includes('[[')) {
      const regex = /\[\[([^\]\n]{1,120})\]\]/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(node.text)) !== null) {
        pushLink(undefined, match[1]);
      }
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        walk(child);
      }
    }
  };

  if (content && typeof content === 'object') {
    walk(content);
  } else if (plainText) {
    const regex = /\[\[([^\]\n]{1,120})\]\]/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(plainText)) !== null) {
      pushLink(undefined, match[1]);
    }
  }

  return results;
}

function collectLeafBlocks(node: any, out: any[] = []): any[] {
  if (!node || typeof node !== 'object') return out;
  const leafBlockTypes = new Set(['paragraph', 'heading', 'codeBlock']);
  if (leafBlockTypes.has(node.type)) {
    out.push(node);
    return out;
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      collectLeafBlocks(child, out);
    }
  }
  return out;
}

function blockLinksToTarget(block: any, targetId: string, targetNormTitle: string): number {
  let count = 0;
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'masalaLink') {
      const idMatch = node.attrs?.masalaId && node.attrs.masalaId === targetId;
      const titleMatch =
        targetNormTitle &&
        normalizeArabicForLink(node.attrs?.title || '') === targetNormTitle;
      if (idMatch || titleMatch) count++;
      return;
    }
    if (node.type === 'text' && typeof node.text === 'string' && node.text.includes('[[')) {
      const regex = /\[\[([^\]\n]{1,120})\]\]/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(node.text)) !== null) {
        if (targetNormTitle && normalizeArabicForLink(match[1]) === targetNormTitle) {
          count++;
        }
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child);
    }
  };
  walk(block);
  return count;
}

function findUnlinkedMentionInBlock(
  block: any,
  targetNormTitle: string
): { matchedText: string; snippet: string } | null {
  if (!block || block.type === 'codeBlock') return null;

  let matchedText: string | null = null;
  const walk = (node: any) => {
    if (matchedText || !node || typeof node !== 'object') return;
    if (node.type === 'masalaLink' || node.type === 'mediaTimestamp') return;
    if (node.type === 'text' && typeof node.text === 'string') {
      const hasLinkMark = Array.isArray(node.marks) && node.marks.some((mk: any) => mk?.type === 'link');
      if (hasLinkMark) return;
      const range = findNormalizedSubstringRange(node.text, targetNormTitle);
      if (range) {
        matchedText = node.text.slice(range.start, range.end);
      }
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child);
    }
  };

  walk(block);
  if (!matchedText) return null;
  const blockText = extractReadableBlockText(block);
  return {
    matchedText,
    snippet: buildContextSnippet(blockText, matchedText, 210),
  };
}

export function computeBacklinksAndMentions(
  targetMasala: MinimalMasalaForLinks,
  allMasail: MinimalMasalaForLinks[],
  folders: MinimalFolderForLinks[]
): BacklinksComputationResult {
  const folderMap = new Map<string, MinimalFolderForLinks>();
  for (const f of folders) {
    folderMap.set(f.id, f);
  }

  const activeMasail = allMasail.filter((m) => !m.isDeleted && !m.isArchived);
  const activeById = new Map<string, MinimalMasalaForLinks>();
  const activeByNormTitle = new Map<string, MinimalMasalaForLinks>();

  for (const m of activeMasail) {
    activeById.set(m.id, m);
    const norm = normalizeArabicForLink(m.title || '');
    if (norm && !activeByNormTitle.has(norm)) {
      activeByNormTitle.set(norm, m);
    }
  }

  const targetNormTitle = normalizeArabicForLink(targetMasala.title || '');
  const canDetectUnlinked =
    targetNormTitle.length >= 3 && !GENERIC_SKIP_TITLES.has(targetNormTitle);

  const directBacklinks: DirectBacklinkItem[] = [];
  const unlinkedMentions: UnlinkedMentionItem[] = [];

  for (const other of activeMasail) {
    if (other.id === targetMasala.id) continue;

    const folder = other.folderId ? folderMap.get(other.folderId) : undefined;
    const folderName = folder?.name || 'غير مصنف';
    const folderColor = folder?.color;
    const updatedAt = other.lastEditedAt || other.updatedAt || '';

    const blocks = other.content ? collectLeafBlocks(other.content) : [];
    let totalDirectMatches = 0;
    let firstDirectSnippet = '';

    if (blocks.length > 0) {
      for (const block of blocks) {
        const count = blockLinksToTarget(block, targetMasala.id, targetNormTitle);
        if (count > 0) {
          totalDirectMatches += count;
          if (!firstDirectSnippet) {
            const text = extractReadableBlockText(block);
            firstDirectSnippet = buildContextSnippet(text, targetMasala.title, 220);
          }
        }
      }
    } else if (other.plainText && targetNormTitle) {
      const regex = /\[\[([^\]\n]{1,120})\]\]/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(other.plainText)) !== null) {
        if (normalizeArabicForLink(match[1]) === targetNormTitle) {
          totalDirectMatches++;
          if (!firstDirectSnippet) {
            firstDirectSnippet = buildContextSnippet(other.plainText, match[0], 220);
          }
        }
      }
    }

    if (totalDirectMatches > 0) {
      directBacklinks.push({
        masalaId: other.id,
        title: other.title || 'مسألة بدون عنوان',
        folderName,
        folderColor,
        updatedAt,
        snippet: firstDirectSnippet || (other.plainText || '').slice(0, 160),
        matchCount: totalDirectMatches,
      });
      continue;
    }

    // Check unlinked mentions in notes that do not yet have a direct link
    if (canDetectUnlinked) {
      let found: { matchedText: string; snippet: string } | null = null;
      if (blocks.length > 0) {
        for (const block of blocks) {
          const hit = findUnlinkedMentionInBlock(block, targetNormTitle);
          if (hit) {
            found = hit;
            break;
          }
        }
      } else if (other.plainText) {
        const range = findNormalizedSubstringRange(other.plainText, targetNormTitle);
        if (range) {
          const matchedText = other.plainText.slice(range.start, range.end);
          found = {
            matchedText,
            snippet: buildContextSnippet(other.plainText, matchedText, 210),
          };
        }
      }

      if (found) {
        unlinkedMentions.push({
          masalaId: other.id,
          title: other.title || 'مسألة بدون عنوان',
          folderName,
          folderColor,
          updatedAt,
          snippet: found.snippet,
          matchedText: found.matchedText,
        });
      }
    }
  }

  // Outgoing links from targetMasala to active Masail
  const outgoingRaw = extractMasalaLinksFromDoc(targetMasala.content, targetMasala.plainText);
  const outgoingLinks: OutgoingLinkItem[] = [];
  const seenOutgoing = new Set<string>();

  for (const link of outgoingRaw) {
    const resolved =
      (link.masalaId ? activeById.get(link.masalaId) : undefined) ||
      activeByNormTitle.get(normalizeArabicForLink(link.title));
    if (!resolved || resolved.id === targetMasala.id || seenOutgoing.has(resolved.id)) continue;
    seenOutgoing.add(resolved.id);
    const folder = resolved.folderId ? folderMap.get(resolved.folderId) : undefined;
    outgoingLinks.push({
      masalaId: resolved.id,
      title: resolved.title || 'مسألة بدون عنوان',
      folderName: folder?.name || 'غير مصنف',
      folderColor: folder?.color,
      updatedAt: resolved.lastEditedAt || resolved.updatedAt || '',
    });
  }

  // Related by Tags (active Masail sharing tags)
  const targetTagsMap = new Map<string, string>();
  for (const tag of targetMasala.tags || []) {
    const norm = normalizeArabicForLink(tag);
    if (norm) targetTagsMap.set(norm, tag);
  }

  const relatedByTags: RelatedByTagItem[] = [];
  if (targetTagsMap.size > 0) {
    for (const other of activeMasail) {
      if (other.id === targetMasala.id) continue;
      const shared: string[] = [];
      const seenNorm = new Set<string>();
      for (const tag of other.tags || []) {
        const norm = normalizeArabicForLink(tag);
        if (norm && targetTagsMap.has(norm) && !seenNorm.has(norm)) {
          seenNorm.add(norm);
          shared.push(targetTagsMap.get(norm)!);
        }
      }
      if (shared.length > 0) {
        const folder = other.folderId ? folderMap.get(other.folderId) : undefined;
        relatedByTags.push({
          masalaId: other.id,
          title: other.title || 'مسألة بدون عنوان',
          folderName: folder?.name || 'غير مصنف',
          folderColor: folder?.color,
          sharedTags: shared,
          updatedAt: other.lastEditedAt || other.updatedAt || '',
        });
      }
    }

    relatedByTags.sort((a, b) => {
      if (b.sharedTags.length !== a.sharedTags.length) {
        return b.sharedTags.length - a.sharedTags.length;
      }
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    });
  }

  directBacklinks.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  unlinkedMentions.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

  return {
    masalaId: targetMasala.id,
    directBacklinks,
    unlinkedMentions,
    outgoingLinks,
    relatedByTags: relatedByTags.slice(0, 8),
  };
}

/**
 * Pure TipTap JSON AST transform: converts the first unlinked occurrence of `targetTitle`
 * (Arabic tashkeel-tolerant) inside a text node into a live `masalaLink` node.
 */
export function convertFirstUnlinkedMentionToMasalaLink(
  docJson: any,
  targetMasalaId: string,
  targetTitle: string
): { changed: boolean; doc: any } {
  const normTarget = normalizeArabicForLink(targetTitle);
  if (!docJson || typeof docJson !== 'object' || !normTarget) {
    return { changed: false, doc: docJson };
  }

  let changed = false;

  const transformNode = (node: any): any => {
    if (!node || typeof node !== 'object') return node;
    if (node.type === 'codeBlock' || node.type === 'masalaLink' || node.type === 'mediaTimestamp') {
      return node;
    }
    if (!Array.isArray(node.content)) return node;

    const newContent: any[] = [];
    let nodeModified = false;

    for (const child of node.content) {
      if (changed) {
        newContent.push(child);
        continue;
      }

      if (child && child.type === 'text' && typeof child.text === 'string') {
        const hasLinkMark =
          Array.isArray(child.marks) && child.marks.some((mk: any) => mk?.type === 'link');
        if (!hasLinkMark) {
          const range = findNormalizedSubstringRange(child.text, normTarget);
          if (range) {
            const before = child.text.slice(0, range.start);
            const after = child.text.slice(range.end);

            if (before) {
              newContent.push({ ...child, text: before });
            }
            newContent.push({
              type: 'masalaLink',
              attrs: {
                masalaId: targetMasalaId,
                title: targetTitle,
              },
            });
            if (after) {
              newContent.push({ ...child, text: after });
            }
            changed = true;
            nodeModified = true;
            continue;
          }
        }
        newContent.push(child);
        continue;
      }

      const updatedChild = transformNode(child);
      if (updatedChild !== child) {
        nodeModified = true;
      }
      newContent.push(updatedChild);
    }

    return nodeModified ? { ...node, content: newContent } : node;
  };

  const doc = transformNode(docJson);
  return { changed, doc };
}

/**
 * Pure TipTap JSON AST transform: updates `attrs.title` on all `masalaLink` nodes
 * whose `attrs.masalaId === targetMasalaId`.
 */
export function syncMasalaLinkTitlesInDoc(
  docJson: any,
  targetMasalaId: string,
  newTitle: string
): { changed: boolean; doc: any } {
  if (!docJson || typeof docJson !== 'object' || !targetMasalaId) {
    return { changed: false, doc: docJson };
  }

  let changed = false;

  const walk = (node: any): any => {
    if (!node || typeof node !== 'object') return node;
    if (node.type === 'masalaLink') {
      if (node.attrs?.masalaId === targetMasalaId && node.attrs?.title !== newTitle) {
        changed = true;
        return {
          ...node,
          attrs: {
            ...node.attrs,
            title: newTitle,
          },
        };
      }
      return node;
    }
    if (node.type === 'sectionTransclusion') {
      if (node.attrs?.masalaId === targetMasalaId && node.attrs?.masalaTitle !== newTitle) {
        changed = true;
        return {
          ...node,
          attrs: {
            ...node.attrs,
            masalaTitle: newTitle,
          },
        };
      }
      return node;
    }

    if (!Array.isArray(node.content)) return node;

    let childChanged = false;
    const nextContent = node.content.map((child: any) => {
      const res = walk(child);
      if (res !== child) childChanged = true;
      return res;
    });

    return childChanged ? { ...node, content: nextContent } : node;
  };

  const doc = walk(docJson);
  return { changed, doc };
}
