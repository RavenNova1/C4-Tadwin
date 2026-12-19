import type { FinishedBookItem, FinishedBookSection } from '../shared/apiContract';

export const FINISHED_BOOK_SECTIONS: ReadonlyArray<{
  id: FinishedBookSection;
  label: string;
  description: string;
}> = [
  {
    id: 'books',
    label: 'كتب',
    description: 'الكتب والرسائل المتكاملة التي أتممت قراءتها',
  },
  {
    id: 'under_ten',
    label: 'ما دون العشر',
    description: 'الكتيبات والرسائل الصغيرة أقل من عشر صفحات',
  },
  {
    id: 'excerpts',
    label: 'مقتطفات',
    description: 'أبواب ومقدمات وفصول مختارة من كتب كبرى',
  },
  {
    id: 'listened',
    label: 'مسموع',
    description: 'الكتب الصوتية وسلاسل الاستماع التي أتممتها',
  },
] as const;

export const DEFAULT_FINISHED_BOOKS: readonly FinishedBookItem[] = [
  // 1. قسم: كتب (الافتراضي) — مستخرجة من مكتبة الشاملة المرفوعة
  { id: 'fb_01', section: 'books', title: 'الأصول الستة', author: 'محمد بن عبد الوهاب (ت ١٢٠٦)' },
  { id: 'fb_02', section: 'books', title: 'القواعد الأربع', author: 'محمد بن عبد الوهاب (ت ١٢٠٦)' },
  { id: 'fb_03', section: 'books', title: 'شروط الصلاة وأركانها وواجباتها', author: 'محمد بن عبد الوهاب (ت ١٢٠٦)' },
  { id: 'fb_04', section: 'books', title: 'كشف الشبهات - ت القاسم', author: 'محمد بن عبد الوهاب (ت ١٢٠٦)' },
  { id: 'fb_05', section: 'books', title: 'إجماع المسلمين أن الله على عرشه استوى لابن شمس', author: 'محمد بن عبد الوهاب (ت ١٢٠٦)' },
  { id: 'fb_06', section: 'books', title: 'مفيد المستفيد في كفر تارك التوحيد', author: 'محمد بن عبد الوهاب (ت ١٢٠٦)' },
  { id: 'fb_07', section: 'books', title: '48 سؤالاً في الصيام', author: 'ابن عثيمين (ت ١٤٢١)' },
  { id: 'fb_08', section: 'books', title: 'الدلائل في حكم موالاة أهل الإشراك', author: 'سليمان بن عبد الله آل الشيخ (ت ١٢٣٣)' },
  { id: 'fb_09', section: 'books', title: 'الانتصار لحزب الله الموحدين والرد على المجادل عن المشركين', author: 'عبد الله أبا بطين (ت ١٢٨٢)' },
  { id: 'fb_10', section: 'books', title: 'العقيدة الواسطية - ت أشرف عبد المقصود', author: 'ابن تيمية (ت ٧٢٨)' },
  { id: 'fb_11', section: 'books', title: 'مقدمة في أصول التفسير لابن تيمية', author: 'ابن تيمية (ت ٧٢٨)' },
  { id: 'fb_12', section: 'books', title: 'أصول السنة لأحمد بن حنبل', author: 'أحمد بن حنبل (ت ٢٤١)' },
  { id: 'fb_13', section: 'books', title: 'الأربعون النووية', author: 'النووي (ت ٦٧٦)' },
  { id: 'fb_14', section: 'books', title: 'الغرباء للآجري', author: 'الآجري (ت ٣٦٠)' },
  { id: 'fb_15', section: 'books', title: 'الرحيق المختوم', author: 'صفي الرحمن المباركفوري (ت ١٤٢٧)' },
  { id: 'fb_16', section: 'books', title: 'رسالة العلثي لابن الجوزي', author: 'ابن الجوزي' },
  { id: 'fb_17', section: 'books', title: 'عقيدة الرازيين', author: 'ابن أبي زيد القيرواني (ت ٣٨٦)' },
  { id: 'fb_18', section: 'books', title: 'مختصر العبودية لشيخ الإسلام', author: 'ابن تيمية (ت ٧٢٨)' },
  { id: 'fb_19', section: 'books', title: 'الدفاع عن أهل السنة والاتباع لحمد بن عتيق', author: 'مجموعة من المؤلفين (حمد بن عتيق)' },
  { id: 'fb_20', section: 'books', title: 'الأدلة والبراهين على عدم العذر بالجهل في أصول الدين', author: 'عبد الرحمن بن حسن آل الشيخ (ت ١٢٨٥)' },

  // 2. قسم: ما دون العشر
  { id: 'fb_21', section: 'under_ten', title: 'مسألة في الداء والدواء لابن تيمية في صفحتين', author: 'ابن تيمية (ت ٧٢٨)' },

  // 3. قسم: مقتطفات
  { id: 'fb_22', section: 'excerpts', title: 'تفسير سورة النصر', author: 'ابن رجب الحنبلي (ت ٧٩٥)' },
  { id: 'fb_23', section: 'excerpts', title: 'مقدمة تفسير ابن كثير', author: 'ابن كثير (ت ٧٧٤)' },
  { id: 'fb_24', section: 'excerpts', title: 'شرح حديث سبعة أحرف لشيخ الإسلام', author: 'ابن تيمية (ت ٧٢٨)' },
] as const;

export function cloneDefaultFinishedBooks(): FinishedBookItem[] {
  return DEFAULT_FINISHED_BOOKS.map((b) => ({ ...b }));
}

export function normalizeFinishedSearch(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();
}

export function sanitizeFinishedBooks(raw: unknown): FinishedBookItem[] {
  if (!Array.isArray(raw)) return cloneDefaultFinishedBooks();
  const validSections = new Set<FinishedBookSection>(['books', 'under_ten', 'excerpts', 'listened']);
  const seen = new Set<string>();
  const out: FinishedBookItem[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);

    const section =
      typeof obj.section === 'string' && validSections.has(obj.section as FinishedBookSection)
        ? (obj.section as FinishedBookSection)
        : 'books';

    out.push({
      id,
      title,
      author: typeof obj.author === 'string' ? obj.author.trim() : '',
      section,
      ...(obj.mediaFormat === 'playlist' || obj.mediaFormat === 'audiobook'
        ? { mediaFormat: obj.mediaFormat }
        : {}),
      ...(typeof obj.link === 'string' && obj.link.trim() ? { link: obj.link.trim() } : {}),
      ...(typeof obj.note === 'string' && obj.note.trim() ? { note: obj.note.trim() } : {}),
      ...(typeof obj.finishedAt === 'string' && obj.finishedAt.trim()
        ? { finishedAt: obj.finishedAt.trim() }
        : {}),
    });
  }
  return out;
}

export function countFinishedBooksBySection(
  items: readonly FinishedBookItem[]
): Record<FinishedBookSection, number> {
  const counts: Record<FinishedBookSection, number> = {
    books: 0,
    under_ten: 0,
    excerpts: 0,
    listened: 0,
  };
  for (const item of items) {
    counts[item.section] = (counts[item.section] || 0) + 1;
  }
  return counts;
}
