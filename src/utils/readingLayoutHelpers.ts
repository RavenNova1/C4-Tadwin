import { Masala, Folder } from '../types';

export interface ReadingCardItem {
  id: string;
  title: string;
  excerpt: string;
  folderId?: string | null;
  folderName: string | null;
  wordCount: number;
  updatedAt: string;
  isFavorite: boolean;
  kind: 'masala' | 'section';
  pos?: number;
}

export type ReadingGridFilter = 'all' | 'folder' | 'favorites';

/**
 * Normalizes whitespace and produces a concise, readable excerpt without breaking words harshly.
 */
export function extractPlainSnippet(rawText: string, maxLength = 135): string {
  const cleaned = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'مسألة محررة بدون نص تمهيدي بعد.';
  if (cleaned.length <= maxLength) return cleaned;
  const sliced = cleaned.slice(0, maxLength);
  const lastSpace = sliced.lastIndexOf(' ');
  const cutoff = lastSpace > Math.floor(maxLength * 0.6) ? lastSpace : maxLength;
  return `${sliced.slice(0, cutoff).trim()}…`;
}

/**
 * Counts words in Arabic/mixed scholarly prose accurately.
 */
export function countWords(rawText: string): number {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

/**
 * Formats estimated reading time cleanly using tabular numerals.
 */
export function formatArabicReadingTime(wordCount: number): string {
  const mins = Math.max(1, Math.ceil((wordCount || 0) / 180));
  return `${mins} د قراءة`;
}

/**
 * Recursively collects plain text from a TipTap JSON node.
 */
function extractNodeText(node: any): string {
  if (!node) return '';
  if (typeof node.text === 'string') return node.text;
  if (!Array.isArray(node.content)) return '';
  return node.content.map(extractNodeText).join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Builds responsive grid cards from active Masail in the vault, prioritizing
 * same-folder relevance, favorites, and most recently updated entries.
 */
export function buildMasalaReadingCards(
  masail: Masala[],
  folders: Folder[],
  currentMasalaId: string,
  filter: ReadingGridFilter = 'all',
  options: { includeCurrent?: boolean; limit?: number } = {}
): ReadingCardItem[] {
  const { includeCurrent = true, limit } = options;
  const folderMap = new Map<string, string>();
  for (const folder of folders || []) {
    folderMap.set(folder.id, folder.name);
  }

  const currentMasala = (masail || []).find((m) => m.id === currentMasalaId);
  const currentFolderId = currentMasala?.folderId || null;

  let candidates = (masail || []).filter((m) => !m.isDeleted && !m.isArchived);
  if (!includeCurrent) {
    candidates = candidates.filter((m) => m.id !== currentMasalaId);
  }

  if (filter === 'folder' && currentFolderId) {
    candidates = candidates.filter((m) => m.folderId === currentFolderId);
  } else if (filter === 'favorites') {
    candidates = candidates.filter((m) => m.isFavorite);
  }

  const sorted = [...candidates].sort((a, b) => {
    if (currentFolderId) {
      const aSame = a.folderId === currentFolderId ? 1 : 0;
      const bSame = b.folderId === currentFolderId ? 1 : 0;
      if (aSame !== bSame) return bSame - aSame;
    }
    if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
    const tA = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const tB = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return tB - tA;
  });

  const sliced = typeof limit === 'number' && limit > 0 ? sorted.slice(0, limit) : sorted;

  return sliced.map((m) => {
    const plain = m.plainText || extractNodeText(m.content);
    const wordCount = typeof m.wordCount === 'number' ? m.wordCount : countWords(plain);
    const excerpt = m.snippet && m.snippet.length > 0 ? m.snippet : extractPlainSnippet(plain);
    return {
      id: m.id,
      title: (m.title || '').trim() || 'مسألة بدون عنوان',
      excerpt,
      folderId: m.folderId || null,
      folderName: m.folderId ? folderMap.get(m.folderId) || null : null,
      wordCount,
      updatedAt: m.updatedAt || m.createdAt || '',
      isFavorite: Boolean(m.isFavorite),
      kind: 'masala',
    };
  });
}

/**
 * Extracts structured reading section cards (headings and toggleBlocks) from TipTap JSON.
 */
export function extractDocumentSectionCards(doc: any, maxCards = 9): ReadingCardItem[] {
  if (!doc || !Array.isArray(doc.content)) return [];
  const cards: ReadingCardItem[] = [];
  const seenTitles = new Set<string>();

  for (let i = 0; i < doc.content.length; i++) {
    if (cards.length >= maxCards) break;
    const node = doc.content[i];
    if (!node) continue;

    if (node.type === 'heading') {
      const headingText = extractNodeText(node).trim();
      if (!headingText || seenTitles.has(headingText)) continue;
      seenTitles.add(headingText);

      // Grab next paragraph/list text as snippet
      let bodySnippet = '';
      for (let j = i + 1; j < Math.min(i + 4, doc.content.length); j++) {
        const nextNode = doc.content[j];
        if (!nextNode || nextNode.type === 'heading') break;
        const txt = extractNodeText(nextNode);
        if (txt) {
          bodySnippet = `${bodySnippet} ${txt}`.trim();
          if (bodySnippet.length >= 120) break;
        }
      }

      cards.push({
        id: `sec_${i}`,
        title: headingText,
        excerpt: extractPlainSnippet(bodySnippet || 'قسم وعنوان داخل المسألة الحالية.', 110),
        folderName: 'فصل في المستند',
        wordCount: countWords(bodySnippet),
        updatedAt: '',
        isFavorite: false,
        kind: 'section',
      });
    } else if (node.type === 'toggle' || node.type === 'toggleBlock') {
      const title = String(node.attrs?.title || '').trim() || 'قائمة مطوية';
      if (seenTitles.has(title)) continue;
      seenTitles.add(title);

      const innerText = extractNodeText(node);
      cards.push({
        id: `toggle_${i}`,
        title,
        excerpt: extractPlainSnippet(innerText || 'كتلة مطوية تحتوي على نقول أو فوائد.', 110),
        folderName: 'كتلة مطوية',
        wordCount: countWords(innerText),
        updatedAt: '',
        isFavorite: false,
        kind: 'section',
      });
    }
  }

  return cards;
}
