/**
 * Unified Desktop Host Bridge
 * ---------------------------------------------------------------------------
 * Single adapter isolating desktop shell integration (Electron IPC, Tauri v2
 * native runtime / commands, or Web browser fallback) from React UI & services.
 *
 * No other file in `src/` should access host shell globals directly.
 */

interface ElectronHostApi {
  isElectron?: boolean;
  onHibernate?: (callback: () => void) => () => void;
  onResume?: (callback: () => void) => () => void;
  requestMemoryTrim?: () => Promise<boolean>;
}

interface TauriCoreApi {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

declare global {
  interface Window {
    electronAPI?: ElectronHostApi;
    __TAURI_INTERNALS__?: unknown;
    __TAURI__?: {
      core?: TauriCoreApi;
    };
    __ALJAMI_RUST_DESKTOP__?: boolean;
    __jamiHostDispatch?: (eventName: 'hibernate' | 'resume' | 'flush-before-close' | 'flush-failed') => void;
  }
}

const hibernateListeners = new Set<() => void>();
const resumeListeners = new Set<() => void>();

// A save can outlive its editor (tab switch, split pane or unmount). Keep
// tracking it until it settles, including the time spent taking snapshots.
const pendingWrites = new Set<Promise<unknown>>();
let closingWrites: Set<Promise<unknown>> | null = null;

export interface CloseFlushDetail {
  promises: Promise<unknown>[];
  checks: Array<() => boolean>;
  retries: Array<() => Promise<unknown>>;
}

export function trackVaultWrite(write: Promise<unknown>): void {
  pendingWrites.add(write);
  closingWrites?.add(write);
  const remove = () => pendingWrites.delete(write);
  void write.then(remove, remove);
}

async function flushBeforeClose(): Promise<void> {
  if (closingWrites) return;
  const batch = new Set(pendingWrites);
  closingWrites = batch;
  const detail: CloseFlushDetail = { promises: [], checks: [], retries: [] };
  window.dispatchEvent(new CustomEvent('jami-flush-before-close', { detail }));
  for (const promise of detail.promises) batch.add(promise);
  let ok = true;
  // Writes started while draining are added to the next batch, even if
  // they settle before the current one. A failed write must block exit.
  while (batch.size || (ok && detail.retries.length)) {
    // A newer successful write supersedes a failed edit. Only retry after
    // every current save has finished, and never retry a failure in this pass.
    if (!batch.size) {
      if (!detail.checks.every(check => check())) { ok = false; break; }
      for (const retry of detail.retries.splice(0)) batch.add(retry());
    }
    const current = Array.from(batch);
    batch.clear();
    const results = await Promise.allSettled(current);
    if (closingWrites !== batch) return; // native timeout or cancelled close
    if (results.some((result) => result.status === 'rejected')) ok = false;
  }
  closingWrites = null;
  ok = ok && detail.checks.every(check => check());
  await fetch('/api/window/flush-ack', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ok }),
    keepalive: true,
  }).catch(() => undefined);
}

if (typeof window !== 'undefined' && !window.__jamiHostDispatch) {
  window.__jamiHostDispatch = (
    eventName: 'hibernate' | 'resume' | 'flush-before-close' | 'flush-failed'
  ) => {
    if (eventName === 'flush-before-close') {
      void flushBeforeClose();
      return;
    }
    if (eventName === 'flush-failed') {
      closingWrites = null;
      window.dispatchEvent(new CustomEvent('jami-flush-failed'));
      try {
        window.alert(
          'تعذر حفظ آخر التعديلات قبل الإغلاق — بقيت النافذة مفتوحة لحماية بحثك. يرجى التحقق من حالة الحفظ والمحاولة مجدداً.'
        );
      } catch {
        // ignore alert error in non-UI environments
      }
      return;
    }
    const targets = eventName === 'hibernate' ? hibernateListeners : resumeListeners;
    for (const cb of targets) {
      try {
        cb();
      } catch {
        // Ignore individual listener errors
      }
    }
  };
}

function getElectronHost(): ElectronHostApi | null {
  if (typeof window === 'undefined') return null;
  return window.electronAPI ?? null;
}

export const isDesktopHost = (): boolean => {
  if (typeof window === 'undefined') return false;
  return Boolean(
    window.electronAPI?.isElectron ||
      window.__ALJAMI_RUST_DESKTOP__ ||
      window.__TAURI_INTERNALS__
  );
};

export const isElectron: boolean = isDesktopHost();

export const hostBridge = {
  isDesktopHost,

  onHibernate(callback: () => void): () => void {
    hibernateListeners.add(callback);
    const host = getElectronHost();
    const offElectron = host?.onHibernate ? host.onHibernate(callback) : null;
    return () => {
      hibernateListeners.delete(callback);
      offElectron?.();
    };
  },

  onResume(callback: () => void): () => void {
    resumeListeners.add(callback);
    const host = getElectronHost();
    const offElectron = host?.onResume ? host.onResume(callback) : null;
    return () => {
      resumeListeners.delete(callback);
      offElectron?.();
    };
  },

  async requestMemoryTrim(): Promise<boolean> {
    const host = getElectronHost();
    if (host?.requestMemoryTrim) {
      try {
        return Boolean(await host.requestMemoryTrim());
      } catch {
        return false;
      }
    }
    if (typeof window !== 'undefined' && window.__TAURI__?.core?.invoke) {
      try {
        return Boolean(await window.__TAURI__.core.invoke('app_trim_memory'));
      } catch {
        // Fall through to HTTP endpoint
      }
    }
    if (typeof fetch !== 'undefined' && isDesktopHost()) {
      try {
        const res = await fetch('/api/vault/trim-memory', { method: 'POST' });
        return res.ok;
      } catch {
        return false;
      }
    }
    return false;
  },
};
