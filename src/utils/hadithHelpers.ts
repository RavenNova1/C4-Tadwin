import type { HadithDetailResponse } from '../shared/apiContract';

export type TierStrengthGroup = 'strong' | 'fair' | 'caution' | 'weak' | 'unknown';

export interface TierVisualMeta {
  group: TierStrengthGroup;
  label: string;
  badgeClass: string;
  dotClass: string;
  borderClass: string;
}

/** Maps narrator tier `1..15` to consistent Arabic labels and Tailwind visual classes. */
export function getTierVisualMeta(tier: number): TierVisualMeta {
  if (tier === 1) {
    return {
      group: 'strong',
      label: 'صحابي',
      badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
      dotClass: 'bg-emerald-400',
      borderClass: 'border-emerald-500/30',
    };
  }
  if (tier === 2 || tier === 3) {
    return {
      group: 'strong',
      label: tier === 2 ? 'ثقة ثبت / حافظ' : 'ثقة',
      badgeClass: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
      dotClass: 'bg-teal-400',
      borderClass: 'border-teal-500/30',
    };
  }
  if (tier >= 4 && tier <= 6) {
    const label =
      tier === 4 ? 'صدوق' : tier === 5 ? 'صدوق له أوهام' : 'مقبول / لا بأس به';
    return {
      group: 'fair',
      label,
      badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
      dotClass: 'bg-sky-400',
      borderClass: 'border-sky-500/30',
    };
  }
  if (tier >= 7 && tier <= 9) {
    const label = tier === 7 ? 'تغير أو اختلط' : tier === 8 ? 'مدلس' : 'لين الحديث';
    return {
      group: 'caution',
      label,
      badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
      dotClass: 'bg-amber-400',
      borderClass: 'border-amber-500/30',
    };
  }
  if (tier >= 10 && tier <= 13) {
    const label =
      tier === 10
        ? 'ضعيف'
        : tier === 11
          ? 'مجهول / مستور'
          : tier === 12
            ? 'متروك / منكر'
            : 'كذاب / متهم';
    return {
      group: 'weak',
      label,
      badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
      dotClass: 'bg-rose-400',
      borderClass: 'border-rose-500/30',
    };
  }
  return {
    group: 'unknown',
    label: tier === 14 ? 'درجة أخرى' : 'غير محدد',
    badgeClass: 'bg-slate-700/40 text-slate-300 border-slate-600/50',
    dotClass: 'bg-slate-400',
    borderClass: 'border-slate-700',
  };
}

export interface MatnDiffSegment {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

function normalizeTokenForDiff(word: string): string {
  return word
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[،؛:.!؟"'()[\]{}]/g, '');
}

/**
 * Computes a fast word-level LCS diff between a reference Matn and a parallel Takhreej Matn
 * (ignoring tashkeel differences so only real wording variants are highlighted).
 */
export function computeMatnWordDiff(baseText: string, otherText: string): MatnDiffSegment[] {
  const a = baseText.trim().split(/\s+/).filter(Boolean);
  const b = otherText.trim().split(/\s+/).filter(Boolean);
  if (a.length === 0) return b.map((t) => ({ kind: 'added', text: t }));
  if (b.length === 0) return a.map((t) => ({ kind: 'removed', text: t }));

  // Cap very long texts cleanly so LCS remains instant in the browser
  if (a.length * b.length > 90000) {
    return [{ kind: 'same', text: otherText.trim() }];
  }

  const normA = a.map(normalizeTokenForDiff);
  const normB = b.map(normalizeTokenForDiff);
  const n = normA.length;
  const m = normB.length;

  const dp = new Uint16Array((n + 1) * (m + 1));
  const stride = m + 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (normA[i] === normB[j]) {
        dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * stride + j];
        const right = dp[i * stride + (j + 1)];
        dp[i * stride + j] = down >= right ? down : right;
      }
    }
  }

  const segments: MatnDiffSegment[] = [];
  let i = 0;
  let j = 0;
  const pushSegment = (kind: MatnDiffSegment['kind'], word: string) => {
    const last = segments[segments.length - 1];
    if (last && last.kind === kind) {
      last.text = `${last.text} ${word}`;
    } else {
      segments.push({ kind, text: word });
    }
  };

  while (i < n && j < m) {
    if (normA[i] === normB[j]) {
      pushSegment('same', b[j]);
      i++;
      j++;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
      pushSegment('removed', a[i]);
      i++;
    } else {
      pushSegment('added', b[j]);
      j++;
    }
  }
  while (i < n) {
    pushSegment('removed', a[i]);
    i++;
  }
  while (j < m) {
    pushSegment('added', b[j]);
    j++;
  }
  return segments;
}

/** Formats a Hadith and its scholarly citation/takhreej neatly for clipboard or Masala insertion. */
export function formatHadithForMasala(
  detail: Pick<HadithDetailResponse, 'id' | 'bookName' | 'chapterTitle' | 'hadithTxt' | 'matn' | 'takhreej'>,
  options?: { matnOnly?: boolean; includeTakhreej?: boolean }
): string {
  const matnOnly = Boolean(options?.matnOnly);
  const body =
    matnOnly && detail.matn.trim() ? detail.matn.trim() : detail.hadithTxt.trim();
  const lines = [
    body,
    `المصدر: ${detail.chapterTitle || detail.bookName} (رقم ${detail.id})`,
  ];

  if (options?.includeTakhreej && detail.takhreej.length > 1) {
    const otherBooks = Array.from(
      new Set(detail.takhreej.filter((t) => !t.isCurrent).map((t) => t.bookShortName))
    );
    if (otherBooks.length > 0) {
      lines.push(`التخريج في الكتب التسعة: أخرجه أيضاً ${otherBooks.join('، ')}`);
    }
  }

  return lines.join('\n');
}
