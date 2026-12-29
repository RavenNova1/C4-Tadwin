export interface UnifiedDiffLine {
  type: 'equal' | 'add' | 'del';
  oldLine: number | null;
  newLine: number | null;
  text: string;
}

export interface SplitDiffRow {
  type: 'equal' | 'add' | 'del' | 'change';
  leftLine: number | null;
  rightLine: number | null;
  leftText: string;
  rightText: string;
}

export interface DiffStats {
  additions: number;
  deletions: number;
  unchanged: number;
  changedLines: number;
}

export interface ComputedDiffResult {
  unified: UnifiedDiffLine[];
  split: SplitDiffRow[];
  stats: DiffStats;
}

export interface VibeVaultLanguageMeta {
  id: string;
  label: string;
  ext: string;
  badgeClass: string;
}

export const VIBEVAULT_LANGUAGES: readonly VibeVaultLanguageMeta[] = [
  { id: 'typescript', label: 'TypeScript', ext: 'ts', badgeClass: 'text-sky-400 bg-sky-400/10 border-sky-400/20' },
  { id: 'tsx', label: 'TSX / React', ext: 'tsx', badgeClass: 'text-cyan-300 bg-cyan-300/10 border-cyan-300/20' },
  { id: 'javascript', label: 'JavaScript', ext: 'js', badgeClass: 'text-yellow-300 bg-yellow-300/10 border-yellow-300/20' },
  { id: 'python', label: 'Python', ext: 'py', badgeClass: 'text-emerald-400 bg-emerald-400/10 border-emerald-400/20' },
  { id: 'php', label: 'PHP', ext: 'php', badgeClass: 'text-indigo-300 bg-indigo-400/10 border-indigo-400/20' },
  { id: 'java', label: 'Java', ext: 'java', badgeClass: 'text-orange-300 bg-orange-400/10 border-orange-400/20' },
  { id: 'kotlin', label: 'Kotlin', ext: 'kt', badgeClass: 'text-purple-300 bg-purple-400/10 border-purple-400/20' },
  { id: 'swift', label: 'Swift', ext: 'swift', badgeClass: 'text-orange-400 bg-orange-400/10 border-orange-400/20' },
  { id: 'rust', label: 'Rust', ext: 'rs', badgeClass: 'text-orange-400 bg-orange-400/10 border-orange-400/20' },
  { id: 'go', label: 'Go', ext: 'go', badgeClass: 'text-cyan-300 bg-cyan-300/10 border-cyan-300/20' },
  { id: 'cpp', label: 'C / C++', ext: 'cpp', badgeClass: 'text-blue-300 bg-blue-400/10 border-blue-400/20' },
  { id: 'sql', label: 'SQL', ext: 'sql', badgeClass: 'text-amber-400 bg-amber-400/10 border-amber-400/20' },
  { id: 'css', label: 'CSS', ext: 'css', badgeClass: 'text-fuchsia-400 bg-fuchsia-400/10 border-fuchsia-400/20' },
  { id: 'html', label: 'HTML', ext: 'html', badgeClass: 'text-rose-400 bg-rose-400/10 border-rose-400/20' },
  { id: 'json', label: 'JSON', ext: 'json', badgeClass: 'text-lime-400 bg-lime-400/10 border-lime-400/20' },
  { id: 'yaml', label: 'YAML', ext: 'yml', badgeClass: 'text-amber-300 bg-amber-400/10 border-amber-400/20' },
  { id: 'bash', label: 'Bash / Shell', ext: 'sh', badgeClass: 'text-emerald-400 bg-emerald-400/10 border-emerald-400/20' },
  { id: 'markdown', label: 'Markdown', ext: 'md', badgeClass: 'text-sky-400 bg-sky-400/10 border-sky-400/20' },
  { id: 'plaintext', label: 'Plain Text', ext: 'txt', badgeClass: 'text-slate-300 bg-slate-400/10 border-slate-400/20' },
];

export function getLanguageMeta(lang?: string): VibeVaultLanguageMeta {
  const norm = String(lang || '').trim().toLowerCase();
  return (
    VIBEVAULT_LANGUAGES.find(
      (l) => l.id === norm || l.ext === norm || l.label.toLowerCase() === norm
    ) || VIBEVAULT_LANGUAGES[VIBEVAULT_LANGUAGES.length - 1]
  );
}

export function inferLanguageFromFilename(fileName: string): string {
  const ext = String(fileName || '').split('.').pop()?.toLowerCase() || '';
  const match = VIBEVAULT_LANGUAGES.find((l) => l.ext === ext);
  return match ? match.id : 'plaintext';
}

export function getExtensionForLanguage(lang?: string): string {
  return getLanguageMeta(lang).ext;
}

/**
 * Returns the compact uppercase file-type badge shown on Timeline & Diffs rows (e.g. PHP, JAVA, TS, TXT).
 */
export function getFileExtBadge(fileName: string, language?: string): string {
  const parts = String(fileName || '').trim().split('.');
  if (parts.length > 1) {
    const ext = parts[parts.length - 1].replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (ext.length >= 1 && ext.length <= 5) return ext;
  }
  return getLanguageMeta(language).ext.toUpperCase();
}

function splitLinesNormalized(text: string): string[] {
  if (!text) return [];
  return String(text).replace(/\r\n/g, '\n').split('\n');
}

function linesEqual(a: string, b: string, ignoreWhitespace: boolean): boolean {
  if (!ignoreWhitespace) return a === b;
  return a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
}

/**
 * Lightweight rolling-row LCS stats counter (avoids allocating full m*n matrix and diff line arrays).
 */
export function computeDiffStatsOnly(
  oldContent: string,
  newContent: string,
  options?: { ignoreWhitespace?: boolean }
): { additions: number; deletions: number } {
  const ignoreWs = Boolean(options?.ignoreWhitespace);
  const a = splitLinesNormalized(oldContent);
  const b = splitLinesNormalized(newContent);

  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && linesEqual(a[prefix], b[prefix], ignoreWs)) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    linesEqual(a[a.length - 1 - suffix], b[b.length - 1 - suffix], ignoreWs)
  ) {
    suffix++;
  }

  const m = a.length - prefix - suffix;
  const n = b.length - prefix - suffix;
  if (m === 0) return { additions: n, deletions: 0 };
  if (n === 0) return { additions: 0, deletions: m };
  if (m * n > 1_500_000) return { additions: n, deletions: m };

  // Keep shorter dimension as rolling row width for minimal RAM
  const useAAsInner = m < n;
  const outerLen = useAAsInner ? n : m;
  const innerLen = useAAsInner ? m : n;
  let prev = new Int32Array(innerLen + 1);
  let curr = new Int32Array(innerLen + 1);

  for (let i = 1; i <= outerLen; i++) {
    const outerLine = useAAsInner ? b[prefix + i - 1] : a[prefix + i - 1];
    for (let j = 1; j <= innerLen; j++) {
      const innerLine = useAAsInner ? a[prefix + j - 1] : b[prefix + j - 1];
      if (linesEqual(outerLine, innerLine, ignoreWs)) {
        curr[j] = prev[j - 1] + 1;
      } else {
        curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }

  const lcs = prev[innerLen];
  return {
    additions: n - lcs,
    deletions: m - lcs,
  };
}

/**
 * Computes line-level diff operations using bounded LCS (trimming common prefix/suffix first
 * so large files diff in milliseconds).
 */
export function computeSplitAndUnifiedDiff(
  oldContent: string,
  newContent: string,
  options?: { ignoreWhitespace?: boolean }
): ComputedDiffResult {
  const ignoreWs = Boolean(options?.ignoreWhitespace);
  const a = splitLinesNormalized(oldContent);
  const b = splitLinesNormalized(newContent);

  // Trim identical prefix & suffix for speed
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && linesEqual(a[prefix], b[prefix], ignoreWs)) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    linesEqual(a[a.length - 1 - suffix], b[b.length - 1 - suffix], ignoreWs)
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);

  const ops: Array<{ type: 'equal' | 'add' | 'del'; text: string; newText?: string }> = [];

  for (let i = 0; i < prefix; i++) {
    ops.push({ type: 'equal', text: a[i], newText: b[i] });
  }

  const m = midA.length;
  const n = midB.length;

  if (m === 0 && n > 0) {
    for (const line of midB) ops.push({ type: 'add', text: line });
  } else if (n === 0 && m > 0) {
    for (const line of midA) ops.push({ type: 'del', text: line });
  } else if (m > 0 && n > 0) {
    // Safety cap for gigantic diffs (> 1.5M DP cells) falls back to linear replace
    if (m * n <= 1_500_000) {
      const cols = n + 1;
      const dp = new Int32Array((m + 1) * cols);
      for (let i = m - 1; i >= 0; i--) {
        const rowOff = i * cols;
        const nextRowOff = (i + 1) * cols;
        for (let j = n - 1; j >= 0; j--) {
          if (linesEqual(midA[i], midB[j], ignoreWs)) {
            dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
          } else {
            const down = dp[nextRowOff + j];
            const right = dp[rowOff + j + 1];
            dp[rowOff + j] = down >= right ? down : right;
          }
        }
      }

      let i = 0;
      let j = 0;
      while (i < m && j < n) {
        if (linesEqual(midA[i], midB[j], ignoreWs)) {
          ops.push({ type: 'equal', text: midA[i], newText: midB[j] });
          i++;
          j++;
        } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
          ops.push({ type: 'del', text: midA[i] });
          i++;
        } else {
          ops.push({ type: 'add', text: midB[j] });
          j++;
        }
      }
      while (i < m) {
        ops.push({ type: 'del', text: midA[i++] });
      }
      while (j < n) {
        ops.push({ type: 'add', text: midB[j++] });
      }
    } else {
      for (const line of midA) ops.push({ type: 'del', text: line });
      for (const line of midB) ops.push({ type: 'add', text: line });
    }
  }

  for (let i = 0; i < suffix; i++) {
    const aIdx = a.length - suffix + i;
    const bIdx = b.length - suffix + i;
    ops.push({ type: 'equal', text: a[aIdx], newText: b[bIdx] });
  }

  // Build numbered unified lines
  const unified: UnifiedDiffLine[] = [];
  let oldNum = 1;
  let newNum = 1;
  let additions = 0;
  let deletions = 0;
  let unchanged = 0;

  for (const op of ops) {
    if (op.type === 'equal') {
      unified.push({ type: 'equal', oldLine: oldNum++, newLine: newNum++, text: op.text });
      unchanged++;
    } else if (op.type === 'del') {
      unified.push({ type: 'del', oldLine: oldNum++, newLine: null, text: op.text });
      deletions++;
    } else {
      unified.push({ type: 'add', oldLine: null, newLine: newNum++, text: op.text });
      additions++;
    }
  }

  // Pair adjacent del+add runs side-by-side into clean SplitDiffRows
  const split: SplitDiffRow[] = [];
  let idx = 0;
  while (idx < unified.length) {
    const cur = unified[idx];
    if (cur.type === 'equal') {
      split.push({
        type: 'equal',
        leftLine: cur.oldLine,
        rightLine: cur.newLine,
        leftText: cur.text,
        rightText: cur.text,
      });
      idx++;
      continue;
    }

    const delBlock: UnifiedDiffLine[] = [];
    const addBlock: UnifiedDiffLine[] = [];
    while (idx < unified.length && unified[idx].type !== 'equal') {
      if (unified[idx].type === 'del') delBlock.push(unified[idx]);
      else addBlock.push(unified[idx]);
      idx++;
    }

    const maxBlock = Math.max(delBlock.length, addBlock.length);
    for (let k = 0; k < maxBlock; k++) {
      const d = delBlock[k];
      const ad = addBlock[k];
      if (d && ad) {
        split.push({
          type: 'change',
          leftLine: d.oldLine,
          rightLine: ad.newLine,
          leftText: d.text,
          rightText: ad.text,
        });
      } else if (d) {
        split.push({
          type: 'del',
          leftLine: d.oldLine,
          rightLine: null,
          leftText: d.text,
          rightText: '',
        });
      } else if (ad) {
        split.push({
          type: 'add',
          leftLine: null,
          rightLine: ad.newLine,
          leftText: '',
          rightText: ad.text,
        });
      }
    }
  }

  return {
    unified,
    split,
    stats: {
      additions,
      deletions,
      unchanged,
      changedLines: additions + deletions,
    },
  };
}

/**
 * Generates a standard Git-compatible Unified Diff Patch (`--- a/...`, `+++ b/...`, `@@ ... @@`).
 */
export function buildUnifiedPatch(
  fileName: string,
  oldLabel: string,
  newLabel: string,
  oldContent: string,
  newContent: string,
  contextLines = 3
): string {
  const { unified } = computeSplitAndUnifiedDiff(oldContent, newContent);
  const safeName = fileName || 'file.txt';
  const header = [`--- a/${safeName} (${oldLabel})`, `+++ b/${safeName} (${newLabel})`];

  const changeIndices: number[] = [];
  for (let i = 0; i < unified.length; i++) {
    if (unified[i].type !== 'equal') changeIndices.push(i);
  }
  if (changeIndices.length === 0) {
    return `${header.join('\n')}\n`;
  }

  // Group change indices into hunks with surrounding context
  const hunks: Array<{ start: number; end: number }> = [];
  for (const ci of changeIndices) {
    const hStart = Math.max(0, ci - contextLines);
    const hEnd = Math.min(unified.length - 1, ci + contextLines);
    const prev = hunks[hunks.length - 1];
    if (prev && hStart <= prev.end + 1) {
      prev.end = Math.max(prev.end, hEnd);
    } else {
      hunks.push({ start: hStart, end: hEnd });
    }
  }

  const lines = [...header];
  for (const hunk of hunks) {
    const slice = unified.slice(hunk.start, hunk.end + 1);
    const oldStart =
      slice.find((l) => l.oldLine !== null)?.oldLine ?? 1;
    const newStart =
      slice.find((l) => l.newLine !== null)?.newLine ?? 1;
    const oldCount = slice.filter((l) => l.type !== 'add').length;
    const newCount = slice.filter((l) => l.type !== 'del').length;

    lines.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const l of slice) {
      const prefix = l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' ';
      lines.push(`${prefix}${l.text}`);
    }
  }

  return `${lines.join('\n')}\n`;
}
