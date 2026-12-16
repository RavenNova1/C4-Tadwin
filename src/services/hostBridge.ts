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
    __jamiHostDispatch?: (eventName: 'hibernate' | 'resume' | 'flush-before-close') => void;
  }
}

const hibernateListeners = new Set<() => void>();
const resumeListeners = new Set<() => void>();

if (typeof window !== 'undefined' && !window.__jamiHostDispatch) {
  window.__jamiHostDispatch = (eventName: 'hibernate' | 'resume' | 'flush-before-close') => {
    if (eventName === 'flush-before-close') {
      window.dispatchEvent(new CustomEvent('jami-flush-before-close'));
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
