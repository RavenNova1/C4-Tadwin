export interface DhikrItem {
  id: string;
  num: string;
  title?: string;
  text: string;
  target: number;
  tier: 'primary' | 'secondary';
}

export const AYAT_AL_KURSI_TEXT =
  'الله لا إله إلا هو الحي القيوم ۚ لا تأخذه سنة ولا نوم ۚ له ما في السماوات وما في الأرض ۗ من ذا الذي يشفع عنده إلا بإذنه ۚ يعلم ما بين أيديهم وما خلفهم ۖ ولا يحيطون بشيء من علمه إلا بما شاء ۚ وسع كرسيه السماوات والأرض ۖ ولا يئوده حفظهما ۚ وهو العلي العظيم';

export const DEFAULT_AZKAR_ITEMS: readonly DhikrItem[] = [
  {
    id: 'azkar-default-1',
    num: '1',
    title: 'آية الكرسي',
    text: AYAT_AL_KURSI_TEXT,
    target: 1,
    tier: 'primary',
  },
  {
    id: 'azkar-default-3',
    num: '3',
    title: 'سيد الاستغفار',
    text: 'اللَّهُمَّ أَنْتَ رَبِّي لَا إِلَهَ إِلَّا أَنْتَ، خَلَقْتَنِي وَأَنَا عَبْدُكَ، وَأَنَا عَلَى عَهْدِكَ وَوَعْدِكَ مَا اسْتَطَعْتُ، أَعُوذُ بِكَ مِنْ شَرِّ مَا صَنَعْتُ، أَبُوءُ لَكَ بِنِعْمَتِكَ عَلَيَّ، وَأَبُوءُ بِذَنْبِي فَاغْفِرْ لِي، فَإِنَّهُ لَا يَغْفِرُ الذُّنُوبَ إِلَّا أَنْتَ.',
    target: 1,
    tier: 'primary',
  },
  {
    id: 'azkar-default-4',
    num: '4',
    text: 'بِسْمِ اللَّهِ الَّذِي لَا يَضُرُّ مَعَ اسْمِهِ شَيْءٌ فِي الْأَرْضِ وَلَا فِي السَّمَاءِ وَهُوَ السَّمِيعُ الْعَلِيمُ.',
    target: 3,
    tier: 'primary',
  },
  {
    id: 'azkar-default-5',
    num: '5',
    text: 'سُبْحَانَ اللَّهِ وَبِحَمْدِهِ، عَدَدَ خَلْقِهِ، وَرِضَا نَفْسِهِ، وَزِنَةَ عَرْشِهِ، وَمِدَادَ كَلِمَاتِهِ.',
    target: 3,
    tier: 'primary',
  },
  {
    id: 'azkar-default-6',
    num: '6',
    text: 'أَعُوذُ بِكَلِمَاتِ اللَّهِ التَّامَّاتِ مِنْ شَرِّ مَا خَلَقَ.',
    target: 3,
    tier: 'secondary',
  },
  {
    id: 'azkar-default-7',
    num: '7',
    text: 'رَضِيتُ بِاللَّهِ رَبًّا، وَبِالْإِسْلَامِ دِينًا، وَبِمُحَمَّدٍ صَلَّى اللَّهُ عَلَيْهِ وَسَلَّمَ نَبِيًّا.',
    target: 3,
    tier: 'secondary',
  },
] as const;

export const AZKAR_ITEMS_STORAGE_KEY = 'aljami_azkar_custom_items_v1';

export function cloneDefaultAzkarItems(): DhikrItem[] {
  return DEFAULT_AZKAR_ITEMS.map((item) => ({ ...item }));
}

export function normalizeAzkarItems(raw: unknown): DhikrItem[] {
  if (!Array.isArray(raw)) return cloneDefaultAzkarItems();
  const seenIds = new Set<string>();
  const out: DhikrItem[] = [];

  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const text = typeof obj.text === 'string' ? obj.text.trim() : '';
    if (!text) continue;

    const rawNum = typeof obj.num === 'string' ? obj.num.trim() : '';
    const num = rawNum || String(out.length + 1);

    let id =
      typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : `azkar-item-${num}-${i}`;
    while (seenIds.has(id)) {
      id = `${id}_${out.length + 1}`;
    }
    seenIds.add(id);

    const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : undefined;
    const targetRaw = Number(obj.target);
    const target = Number.isFinite(targetRaw)
      ? Math.min(1000, Math.max(1, Math.round(targetRaw)))
      : 1;
    const tier: 'primary' | 'secondary' =
      obj.tier === 'secondary' ? 'secondary' : 'primary';

    out.push({
      id,
      num,
      ...(title ? { title } : {}),
      text,
      target,
      tier,
    });
  }

  return out;
}

export function loadStoredAzkarItems(dbItems?: unknown): DhikrItem[] {
  if (Array.isArray(dbItems) && dbItems.length > 0) {
    return normalizeAzkarItems(dbItems);
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(AZKAR_ITEMS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return normalizeAzkarItems(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  return cloneDefaultAzkarItems();
}

export function saveStoredAzkarItems(items: DhikrItem[] | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (items === null) {
      window.localStorage.removeItem(AZKAR_ITEMS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(AZKAR_ITEMS_STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // ignore storage errors
  }
}
