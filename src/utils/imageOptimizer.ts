export interface OptimizedImagePayload {
  base64Data: string;
  filename?: string;
  converted: boolean;
}

const MIN_CONVERT_DATA_URL_LEN = 24_000; // ~18 KB raw binary

export function replaceFilenameWithWebp(filename?: string): string {
  const clean = (filename || 'image.png').trim() || 'image.png';
  if (/\.webp$/i.test(clean)) return clean;
  if (/\.(png|jpe?g|bmp|tiff?)$/i.test(clean)) {
    return clean.replace(/\.(png|jpe?g|bmp|tiff?)$/i, '.webp');
  }
  return `${clean}.webp`;
}

export function shouldAttemptWebpConversion(base64Data: string): boolean {
  if (!base64Data || typeof base64Data !== 'string') return false;
  if (base64Data.length < MIN_CONVERT_DATA_URL_LEN) return false;
  const lowerPrefix = base64Data.slice(0, 40).toLowerCase();
  if (!lowerPrefix.startsWith('data:image/')) return false;
  if (
    lowerPrefix.startsWith('data:image/webp') ||
    lowerPrefix.startsWith('data:image/gif') ||
    lowerPrefix.startsWith('data:image/svg')
  ) {
    return false;
  }
  return true;
}

/**
 * Losslessly/high-quality re-encodes large pasted screenshots (PNG/JPG/BMP) as WebP
 * using an offscreen HTMLCanvas, returning the original untouched unless WebP is
 * at least 12% smaller. Zero overhead in non-browser/SSR environments.
 */
export async function optimizeImagePayloadToWebp(
  base64Data: string,
  filename?: string,
  quality: number = 0.88,
  maxDimension?: number
): Promise<OptimizedImagePayload> {
  if (
    (!shouldAttemptWebpConversion(base64Data) && !maxDimension) ||
    typeof document === 'undefined' ||
    typeof Image === 'undefined'
  ) {
    return { base64Data, filename, converted: false };
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = base64Data;
    });

    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    if (!nw || !nh) {
      return { base64Data, filename, converted: false };
    }

    let w = nw;
    let h = nh;
    let downscaled = false;
    if (maxDimension && maxDimension > 0 && Math.max(nw, nh) > maxDimension) {
      const scale = maxDimension / Math.max(nw, nh);
      w = Math.max(1, Math.round(nw * scale));
      h = Math.max(1, Math.round(nh * scale));
      downscaled = true;
    }

    if (!downscaled && !shouldAttemptWebpConversion(base64Data)) {
      return { base64Data, filename, converted: false };
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { base64Data, filename, converted: false };
    }

    ctx.drawImage(img, 0, 0, w, h);
    const webpDataUrl = canvas.toDataURL('image/webp', quality);
    if (
      typeof webpDataUrl === 'string' &&
      webpDataUrl.startsWith('data:image/webp') &&
      (downscaled || webpDataUrl.length < base64Data.length * 0.88)
    ) {
      return {
        base64Data: webpDataUrl,
        filename: replaceFilenameWithWebp(filename),
        converted: true,
      };
    }
  } catch {
    // Gracefully keep original payload
  }

  return { base64Data, filename, converted: false };
}
