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
    __jamiHostDispatch?: (
      eventName: 'hibernate' | 'resume' | 'flush-before-close' | 'flush-failed',
      payload?: { gen?: number }
    ) => void;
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

async function sendFlushAck(ok: boolean, token?: number): Promise<void> {
  const payload = JSON.stringify(token !== undefined ? { ok, token } : { ok });
  const post = () =>
    fetch('/api/window/flush-ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      keepalive: true,
    });
  try {
    const res = await post();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch {
    await post().catch(() => undefined);
  }
}

function showNonBlockingFlushFailedBanner(): void {
  if (typeof document === 'undefined' || !document.body) return;
  const existingId = 'jami-flush-failed-toast';
  document.getElementById(existingId)?.remove();
  const banner = document.createElement('div');
  banner.id = existingId;
  banner.dir = 'rtl';
  banner.setAttribute('role', 'alert');
  banner.style.cssText =
    'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483647;' +
    'background:#7f1d1d;color:#fff;padding:12px 18px;border-radius:12px;' +
    'box-shadow:0 12px 32px rgba(0,0,0,0.35);border:1px solid rgba(254,202,202,0.45);' +
    'display:flex;align-items:center;gap:12px;max-width:92vw;font-size:13px;font-weight:600;' +
    'font-family:system-ui,-apple-system,sans-serif;';
  const msg = document.createElement('span');
  msg.textContent =
    'تعذر حفظ آخر التعديلات قبل الإغلاق — بقيت النافذة مفتوحة لحماية بحثك. يرجى التحقق من حالة الحفظ والمحاولة مجدداً.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'حسناً';
  btn.style.cssText =
    'background:rgba(255,255,255,0.18);color:#fff;border:0;border-radius:8px;padding:4px 10px;cursor:pointer;font-weight:700;flex-shrink:0;';
  btn.addEventListener('click', () => banner.remove());
  banner.appendChild(msg);
  banner.appendChild(btn);
  document.body.appendChild(banner);
}

async function flushBeforeClose(token?: number): Promise<void> {
  if (closingWrites) return;
  const batch = new Set(pendingWrites);
  closingWrites = batch;
  const detail: CloseFlushDetail = { promises: [], checks: [], retries: [] };
  let ok = true;
  const onListenerError = (ev: Event) => {
    // Ignore unrelated resource load errors or non-ErrorEvent notifications.
    if (typeof ErrorEvent !== 'undefined' && !(ev instanceof ErrorEvent)) return;
    if (typeof window !== 'undefined' && ev.target && ev.target !== window) return;
    ok = false;
  };
  try {
    window.addEventListener('error', onListenerError);
    try {
      window.dispatchEvent(new CustomEvent('jami-flush-before-close', { detail }));
    } catch {
      ok = false;
    } finally {
      window.removeEventListener('error', onListenerError);
    }
    for (const promise of detail.promises) batch.add(promise);
    // Writes started while draining are added to the next batch, even if
    // they settle before the current one. Run retries BEFORE evaluating final checks
    // so failed draft/body retries can actually recover before close is blocked.
    while (batch.size || (ok && detail.retries.length)) {
      if (!batch.size) {
        for (const retry of detail.retries.splice(0)) {
          try {
            batch.add(Promise.resolve(retry()));
          } catch {
            ok = false;
          }
        }
        if (!ok) break;
      }
      const current = Array.from(batch);
      batch.clear();
      const results = await Promise.allSettled(current);
      if (closingWrites !== batch) return; // native timeout or cancelled close
      if (results.some((result) => result.status === 'rejected')) ok = false;
    }
    ok = ok && detail.checks.every((check) => {
      try { return check(); } catch { return false; }
    });
  } finally {
    if (closingWrites === batch) {
      closingWrites = null;
    }
  }
  await sendFlushAck(ok, token);
}

if (typeof window !== 'undefined' && !window.__jamiHostDispatch) {
  window.__jamiHostDispatch = (
    eventName: 'hibernate' | 'resume' | 'flush-before-close' | 'flush-failed',
    payload?: { gen?: number }
  ) => {
    if (eventName === 'flush-before-close') {
      void flushBeforeClose(payload?.gen);
      return;
    }
    if (eventName === 'flush-failed') {
      closingWrites = null;
      window.dispatchEvent(new CustomEvent('jami-flush-failed'));
      showNonBlockingFlushFailedBanner();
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
