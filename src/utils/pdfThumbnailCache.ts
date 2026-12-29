import { buildPdfStreamUrl } from './externalFileHelpers';

const IDB_NAME = 'aljami_pdf_thumbs_v1';
const IDB_STORE = 'covers';
const MEM_CACHE = new Map<string, string>();
const FAILED_CACHE = new Set<string>();
let pdfJsReadyPromise: Promise<typeof import('pdfjs-dist')> | null = null;
let renderQueue: Promise<unknown> = Promise.resolve();

function openThumbDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openThumbDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key: string, dataUrl: string): Promise<void> {
  const db = await openThumbDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(dataUrl, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function loadPdfJs() {
  if (!pdfJsReadyPromise) {
    pdfJsReadyPromise = (async () => {
      const [pdfjsLib, workerUrlMod] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrlMod.default;
      return pdfjsLib;
    })();
  }
  return pdfJsReadyPromise;
}

function makeCacheKey(filePath: string): string {
  return `p1::${filePath.trim().toLowerCase()}`;
}

export function getCachedPdfCoverSync(filePath?: string): string | null {
  if (!filePath) return null;
  return MEM_CACHE.get(makeCacheKey(filePath)) || null;
}

/**
 * Renders Page 1 of a local PDF file to a crisp lightweight WebP/JPEG data URL,
 * permanently cached in IndexedDB + memory so repeat visits load instantaneously.
 * Serialized queue (concurrency=1) keeps RAM flat and UI buttery smooth.
 */
export function getOrRenderPdfCover(filePath: string, targetWidth = 300): Promise<string | null> {
  if (!filePath || !filePath.trim()) return Promise.resolve(null);
  const key = makeCacheKey(filePath);

  const mem = MEM_CACHE.get(key);
  if (mem) return Promise.resolve(mem);
  if (FAILED_CACHE.has(key)) return Promise.resolve(null);

  const job = async (): Promise<string | null> => {
    const again = MEM_CACHE.get(key);
    if (again) return again;

    const stored = await idbGet(key);
    if (stored) {
      MEM_CACHE.set(key, stored);
      return stored;
    }

    let pdfDoc: any = null;
    try {
      const pdfjsLib = await loadPdfJs();
      const url = buildPdfStreamUrl(filePath);
      if (!url) {
        FAILED_CACHE.add(key);
        return null;
      }

      const loadingTask = pdfjsLib.getDocument({
        url,
        // Disable unneeded heavy features for tiny cover thumbnail extraction
        disableAutoFetch: true,
        disableStream: false,
      });
      pdfDoc = await loadingTask.promise;
      const page = await pdfDoc.getPage(1);

      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2.0, Math.max(0.25, targetWidth / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        page.cleanup();
        return null;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      page.cleanup();

      let dataUrl = '';
      try {
        dataUrl = canvas.toDataURL('image/webp', 0.82);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        }
      } catch {
        dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      }

      if (dataUrl && dataUrl.length > 64) {
        MEM_CACHE.set(key, dataUrl);
        void idbSet(key, dataUrl);
        return dataUrl;
      }
      return null;
    } catch {
      FAILED_CACHE.add(key);
      return null;
    } finally {
      try {
        if (pdfDoc && typeof pdfDoc.destroy === 'function') {
          await pdfDoc.destroy();
        }
      } catch {
        // ignore cleanup error
      }
    }
  };

  const queued = renderQueue.then(job, job);
  renderQueue = queued.catch(() => null);
  return queued;
}
