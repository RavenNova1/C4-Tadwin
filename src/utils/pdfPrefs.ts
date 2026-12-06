export type PdfTheme = 'classic' | 'parchment' | 'academic';
export type PdfQuality = 'standard' | 'high' | 'ultra';
export type PdfMarginPreset = 'compact' | 'balanced' | 'wide';
export type PdfNumeralStyle = 'arabic' | 'latin';
export type PdfPageSize = 'a4' | 'b5' | 'letter';

export interface PdfProgressInfo {
  phase: 'layout' | 'render' | 'finalize';
  current: number;
  total: number;
  message: string;
}

export interface PdfExportOptions {
  theme?: PdfTheme;
  quality?: PdfQuality;
  fontSizePt?: number;
  margins?: PdfMarginPreset;
  numerals?: PdfNumeralStyle;
  pageSize?: PdfPageSize;
  includeCoverPage?: boolean;
  includeHeaderFooter?: boolean;
  startMasailOnNewPage?: boolean;
  onProgress?: (info: PdfProgressInfo) => void;
}

export const DEFAULT_PDF_EXPORT_OPTIONS: Required<Omit<PdfExportOptions, 'onProgress'>> = {
  theme: 'classic',
  quality: 'high',
  fontSizePt: 13.5,
  margins: 'balanced',
  numerals: 'arabic',
  pageSize: 'a4',
  includeCoverPage: true,
  includeHeaderFooter: true,
  startMasailOnNewPage: true,
};

const PDF_PREFS_STORAGE_KEY = 'aljami_pdf_export_prefs_v1';

export function loadPdfExportPrefs(): Required<Omit<PdfExportOptions, 'onProgress'>> {
  try {
    const raw = localStorage.getItem(PDF_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PDF_EXPORT_OPTIONS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PDF_EXPORT_OPTIONS,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch {
    return { ...DEFAULT_PDF_EXPORT_OPTIONS };
  }
}

export function savePdfExportPrefs(opts: Partial<PdfExportOptions>): void {
  try {
    const current = loadPdfExportPrefs();
    const { onProgress: _ignored, ...rest } = opts;
    localStorage.setItem(PDF_PREFS_STORAGE_KEY, JSON.stringify({ ...current, ...rest }));
  } catch {
    // Ignore storage errors
  }
}
