export type VibeVaultTheme = 'dark' | 'light';
export type VibeVaultAccentColor = 'blue' | 'emerald' | 'indigo' | 'amber' | 'rose';
export type VibeVaultDensity = 'compact' | 'comfortable';
export type VibeVaultDiffMode = 'split' | 'unified' | 'code' | 'patch';
export type VibeVaultDiffContrast = 'soft' | 'high';
export type VibeVaultFileSort = 'recent' | 'name' | 'versions';
export type VibeVaultSnippetSort = 'updated' | 'title' | 'language';
export type VibeVaultDateFormat = 'eu' | 'iso' | 'relative';
export type VibeVaultTabIndent = '2' | '4' | 'tab';

export interface VibeVaultSettings {
  // Appearance
  theme: VibeVaultTheme;
  accentColor: VibeVaultAccentColor;
  fontSize: number;
  lineHeight: number;
  fontLigatures: boolean;
  density: VibeVaultDensity;
  showLineNumbers: boolean;
  showStatusBar: boolean;

  // Timeline & Diffs
  defaultDiffMode: VibeVaultDiffMode;
  defaultWrapLines: boolean;
  defaultIgnoreWhitespace: boolean;
  showDiffHatching: boolean;
  diffContrast: VibeVaultDiffContrast;
  defaultFileSort: VibeVaultFileSort;
  defaultModel: string;
  customModels: string[];
  dateFormat: VibeVaultDateFormat;

  // Snippet Vault
  defaultSnippetLanguage: string;
  defaultSnippetSort: VibeVaultSnippetSort;
  autoSaveSnippets: boolean;
  autoSaveDelayMs: number;
  tabIndent: VibeVaultTabIndent;
  showMarkdownNotes: boolean;
  confirmBeforeDelete: boolean;
}

export const DEFAULT_CUSTOM_MODELS: readonly string[] = [
  'Custom',
  'Gemini 2.5 Pro',
  'Claude 3.7 Sonnet',
  'GPT-4.1',
  'o3-mini',
  'DeepSeek R1',
  'Manual Edit',
];

export const DEFAULT_VIBEVAULT_SETTINGS: VibeVaultSettings = {
  theme: 'dark',
  accentColor: 'blue',
  fontSize: 12,
  lineHeight: 1.6,
  fontLigatures: true,
  density: 'comfortable',
  showLineNumbers: true,
  showStatusBar: true,

  defaultDiffMode: 'split',
  defaultWrapLines: true,
  defaultIgnoreWhitespace: false,
  showDiffHatching: true,
  diffContrast: 'soft',
  defaultFileSort: 'recent',
  defaultModel: 'Custom',
  customModels: [...DEFAULT_CUSTOM_MODELS],
  dateFormat: 'eu',

  defaultSnippetLanguage: 'bash',
  defaultSnippetSort: 'updated',
  autoSaveSnippets: false,
  autoSaveDelayMs: 1200,
  tabIndent: '2',
  showMarkdownNotes: true,
  confirmBeforeDelete: true,
};

export interface VibeVaultAccentStyle {
  id: VibeVaultAccentColor;
  label: string;
  swatchHex: string;
  navActiveDark: string;
  navActiveLight: string;
  ringClass: string;
  pillDark: string;
  badgeDark: string;
}

export const VIBEVAULT_ACCENTS: Record<VibeVaultAccentColor, VibeVaultAccentStyle> = {
  blue: {
    id: 'blue',
    label: 'GitHub Blue',
    swatchHex: '#58a6ff',
    navActiveDark: 'bg-[#172233] text-[#58a6ff]',
    navActiveLight: 'bg-[#ddf4ff] text-[#0969da]',
    ringClass: 'border-[#388bfd]/55',
    pillDark: 'bg-[#172233] text-[#58a6ff]',
    badgeDark: 'text-[#58a6ff]',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    swatchHex: '#3fb950',
    navActiveDark: 'bg-[#12261e] text-[#3fb950]',
    navActiveLight: 'bg-[#dafbe1] text-[#1a7f37]',
    ringClass: 'border-[#3fb950]/55',
    pillDark: 'bg-[#12261e] text-[#3fb950]',
    badgeDark: 'text-[#3fb950]',
  },
  indigo: {
    id: 'indigo',
    label: 'Indigo',
    swatchHex: '#a5b4fc',
    navActiveDark: 'bg-[#1e1b3a] text-[#a5b4fc]',
    navActiveLight: 'bg-[#e0e7ff] text-[#4338ca]',
    ringClass: 'border-[#818cf8]/55',
    pillDark: 'bg-[#1e1b3a] text-[#a5b4fc]',
    badgeDark: 'text-[#a5b4fc]',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    swatchHex: '#e3b341',
    navActiveDark: 'bg-[#2a2112] text-[#e3b341]',
    navActiveLight: 'bg-[#fff8c5] text-[#9a6700]',
    ringClass: 'border-[#e3b341]/55',
    pillDark: 'bg-[#2a2112] text-[#e3b341]',
    badgeDark: 'text-[#e3b341]',
  },
  rose: {
    id: 'rose',
    label: 'Rose',
    swatchHex: '#fb7185',
    navActiveDark: 'bg-[#2d161d] text-[#fb7185]',
    navActiveLight: 'bg-[#ffebe9] text-[#cf222e]',
    ringClass: 'border-[#fb7185]/55',
    pillDark: 'bg-[#2d161d] text-[#fb7185]',
    badgeDark: 'text-[#fb7185]',
  },
};

export function getVibeVaultAccent(accent: VibeVaultAccentColor): VibeVaultAccentStyle {
  return VIBEVAULT_ACCENTS[accent] || VIBEVAULT_ACCENTS.blue;
}

export function sanitizeVibeVaultSettings(raw: unknown): VibeVaultSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_VIBEVAULT_SETTINGS;

  const theme: VibeVaultTheme = src.theme === 'light' ? 'light' : 'dark';
  const accentColor: VibeVaultAccentColor =
    typeof src.accentColor === 'string' && src.accentColor in VIBEVAULT_ACCENTS
      ? (src.accentColor as VibeVaultAccentColor)
      : d.accentColor;

  const rawFont = Number(src.fontSize);
  const fontSize = Number.isFinite(rawFont) ? Math.max(11, Math.min(18, Math.round(rawFont))) : d.fontSize;

  const rawLh = Number(src.lineHeight);
  const lineHeight =
    rawLh === 1.4 || rawLh === 1.6 || rawLh === 1.8 ? rawLh : d.lineHeight;

  const density: VibeVaultDensity = src.density === 'compact' ? 'compact' : 'comfortable';
  const defaultDiffMode: VibeVaultDiffMode =
    src.defaultDiffMode === 'unified' ||
    src.defaultDiffMode === 'code' ||
    src.defaultDiffMode === 'patch'
      ? src.defaultDiffMode
      : 'split';
  const diffContrast: VibeVaultDiffContrast = src.diffContrast === 'high' ? 'high' : 'soft';
  const defaultFileSort: VibeVaultFileSort =
    src.defaultFileSort === 'name' || src.defaultFileSort === 'versions'
      ? src.defaultFileSort
      : 'recent';
  const defaultSnippetSort: VibeVaultSnippetSort =
    src.defaultSnippetSort === 'title' || src.defaultSnippetSort === 'language'
      ? src.defaultSnippetSort
      : 'updated';
  const dateFormat: VibeVaultDateFormat =
    src.dateFormat === 'iso' || src.dateFormat === 'relative' ? src.dateFormat : 'eu';
  const tabIndent: VibeVaultTabIndent =
    src.tabIndent === '4' || src.tabIndent === 'tab' ? src.tabIndent : '2';

  const rawDelay = Number(src.autoSaveDelayMs);
  const autoSaveDelayMs = Number.isFinite(rawDelay)
    ? Math.max(600, Math.min(5000, Math.round(rawDelay)))
    : d.autoSaveDelayMs;

  const rawModels = Array.isArray(src.customModels) ? src.customModels : d.customModels;
  const customModels = Array.from(
    new Set(
      rawModels
        .map((m) => String(m || '').trim())
        .filter((m) => m.length > 0 && m.length <= 48)
    )
  ).slice(0, 24);
  if (customModels.length === 0) {
    customModels.push(...DEFAULT_CUSTOM_MODELS);
  }

  const defaultModel =
    typeof src.defaultModel === 'string' && src.defaultModel.trim()
      ? src.defaultModel.trim().slice(0, 48)
      : customModels[0] || 'Custom';

  const defaultSnippetLanguage =
    typeof src.defaultSnippetLanguage === 'string' && src.defaultSnippetLanguage.trim()
      ? src.defaultSnippetLanguage.trim().toLowerCase()
      : d.defaultSnippetLanguage;

  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);

  return {
    theme,
    accentColor,
    fontSize,
    lineHeight,
    fontLigatures: bool(src.fontLigatures, d.fontLigatures),
    density,
    showLineNumbers: bool(src.showLineNumbers, d.showLineNumbers),
    showStatusBar: bool(src.showStatusBar, d.showStatusBar),

    defaultDiffMode,
    defaultWrapLines: bool(src.defaultWrapLines, d.defaultWrapLines),
    defaultIgnoreWhitespace: bool(src.defaultIgnoreWhitespace, d.defaultIgnoreWhitespace),
    showDiffHatching: bool(src.showDiffHatching, d.showDiffHatching),
    diffContrast,
    defaultFileSort,
    defaultModel,
    customModels,
    dateFormat,

    defaultSnippetLanguage,
    defaultSnippetSort,
    autoSaveSnippets: bool(src.autoSaveSnippets, d.autoSaveSnippets),
    autoSaveDelayMs,
    tabIndent,
    showMarkdownNotes: bool(src.showMarkdownNotes, d.showMarkdownNotes),
    confirmBeforeDelete: bool(src.confirmBeforeDelete, d.confirmBeforeDelete),
  };
}

export function getTabIndentString(tabIndent: VibeVaultTabIndent): string {
  if (tabIndent === '4') return '    ';
  if (tabIndent === 'tab') return '\t';
  return '  ';
}

export function formatVibeVaultDate(
  iso: string | undefined,
  format: VibeVaultDateFormat = 'eu',
  nowMs: number = Date.now()
): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');

  if (format === 'iso') {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
      d.getMinutes()
    )}`;
  }

  if (format === 'relative') {
    const diffSec = Math.max(0, Math.floor((nowMs - d.getTime()) / 1000));
    if (diffSec < 60) return 'just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay}d ago`;
  }

  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}
