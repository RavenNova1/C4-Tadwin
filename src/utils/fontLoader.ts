export interface FontFileStatus {
  filename: string;
  weight: string;
  urlPath: string;
  available: boolean;
}

export interface FontStatusItem {
  id: string;
  builtin: boolean;
  installedWindows: boolean;
  files: FontFileStatus[];
}

export function resolveFontFamilyCss(fontId: string): string {
  if (fontId === 'Segoe UI Arabic') {
    return '"Segoe UI", "Segoe UI Arabic", sans-serif';
  }
  return `"${fontId}", sans-serif`;
}

const STYLE_TAG_ID = 'aljami-local-fonts';

export function applyFontStatusStyles(fonts: FontStatusItem[]): void {
  if (typeof document === 'undefined') return;
  const rules: string[] = [];
  for (const font of fonts) {
    if (font.builtin) continue;
    for (const file of font.files) {
      if (!file.available) continue;
      rules.push(
        `@font-face {\n  font-family: "${font.id}";\n  src: url("${file.urlPath}") format("truetype");\n  font-weight: ${file.weight};\n  font-style: normal;\n  font-display: swap;\n}`
      );
    }
  }
  let styleEl = document.getElementById(STYLE_TAG_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = STYLE_TAG_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = rules.join('\n');
}

export async function syncLocalFontsFromServer(): Promise<FontStatusItem[]> {
  if (typeof fetch === 'undefined') return [];
  try {
    const res = await fetch('/api/fonts/status');
    if (!res.ok) return [];
    const data = (await res.json()) as { fonts?: FontStatusItem[] };
    const fonts = Array.isArray(data?.fonts) ? data.fonts : [];
    applyFontStatusStyles(fonts);
    return fonts;
  } catch {
    return [];
  }
}

export async function downloadAndInstallFont(
  fontId: string
): Promise<{ success: boolean; font?: FontStatusItem; error?: string }> {
  try {
    const res = await fetch('/api/fonts/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fontId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return { success: false, error: data?.error || 'فشل تنزيل الخط.' };
    }
    await syncLocalFontsFromServer();
    return { success: true, font: data.font as FontStatusItem };
  } catch {
    return { success: false, error: 'تعذر الاتصال بالخادم المحلي لتنزيل الخط.' };
  }
}
