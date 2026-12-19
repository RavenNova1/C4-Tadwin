import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Folder, Moon, Sun } from 'lucide-react';
import { vibeVaultService } from '../../services/vibeVaultService';
const VibeVaultFilesView = lazy(() =>
  import('./VibeVaultFilesView').then((m) => ({ default: m.VibeVaultFilesView }))
);
const VibeVaultSnippetsView = lazy(() =>
  import('./VibeVaultSnippetsView').then((m) => ({ default: m.VibeVaultSnippetsView }))
);
const VibeVaultSettingsView = lazy(() =>
  import('./VibeVaultSettingsView').then((m) => ({ default: m.VibeVaultSettingsView }))
);
import {
  DEFAULT_VIBEVAULT_SETTINGS,
  VibeVaultSettings,
  getVibeVaultAccent,
  sanitizeVibeVaultSettings,
} from './vibeVaultConfig';

export interface VibeVaultStatusInfo {
  label: string;
  meta: string;
  encoding?: string;
}

const LOCAL_STORAGE_KEY = 'vibevault_settings_v2';

function readCachedSettings(): VibeVaultSettings {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) return sanitizeVibeVaultSettings(JSON.parse(raw));
    const legacyTheme = localStorage.getItem('vibevault_theme_v1');
    if (legacyTheme === 'light' || legacyTheme === 'dark') {
      return sanitizeVibeVaultSettings({ theme: legacyTheme });
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_VIBEVAULT_SETTINGS;
}

export const VibeVaultWorkspace: React.FC = () => {
  const [subView, setSubView] = useState<'files' | 'snippets' | 'settings'>('files');
  const [settings, setSettings] = useState<VibeVaultSettings>(() => readCachedSettings());
  const [filesCount, setFilesCount] = useState<number>(0);
  const [snippetsCount, setSnippetsCount] = useState<number>(0);
  const [statusInfo, setStatusInfo] = useState<VibeVaultStatusInfo>({
    label: 'Ready',
    meta: '0 lines',
    encoding: 'UTF-8',
  });
  const [toast, setToast] = useState<string | null>(null);
  const [shortcutTick, setShortcutTick] = useState<{
    action: 'new' | 'save' | 'search';
    seq: number;
    targetView: 'files' | 'snippets';
  } | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isDark = settings.theme === 'dark';
  const accent = getVibeVaultAccent(settings.accentColor);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const persistSettings = useCallback((next: VibeVaultSettings) => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore localStorage restrictions
    }
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      vibeVaultService.saveConfig(next as unknown as Record<string, unknown>).catch(() => {});
    }, 200);
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<VibeVaultSettings>) => {
      setSettings((prev) => {
        const next = sanitizeVibeVaultSettings({ ...prev, ...patch });
        persistSettings(next);
        return next;
      });
    },
    [persistSettings]
  );

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_VIBEVAULT_SETTINGS);
    persistSettings(DEFAULT_VIBEVAULT_SETTINGS);
    showToast('VibeVault settings restored to defaults');
  }, [persistSettings, showToast]);

  const toggleTheme = useCallback(() => {
    updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' });
  }, [settings.theme, updateSettings]);

  const loadWorkspaceCounts = useCallback(async () => {
    try {
      const [fl, sl] = await Promise.all([
        vibeVaultService.listFiles({ includeArchived: false }),
        vibeVaultService.listSnippets({ includeArchived: false }),
      ]);
      setFilesCount(fl.length);
      setSnippetsCount(sl.length);
    } catch {
      // ignore transient errors
    }
  }, []);

  // Hydrate persisted config & live workspace counts from aljami.db on mount
  useEffect(() => {
    let active = true;
    vibeVaultService
      .getConfig()
      .then((remote) => {
        if (!active || !remote || typeof remote !== 'object') return;
        // Only overwrite local cache if remote has VibeVault v2 keys
        if ('fontSize' in remote || 'defaultDiffMode' in remote || 'accentColor' in remote) {
          const hydrated = sanitizeVibeVaultSettings(remote);
          setSettings(hydrated);
          try {
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(hydrated));
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {});

    void loadWorkspaceCounts();
    return () => {
      active = false;
    };
  }, [loadWorkspaceCounts]);

  useEffect(() => {
    setShortcutTick(null);
  }, [subView]);

  // Keyboard shortcuts matching bottom status bar (Ctrl+D, Ctrl+N, Ctrl+S, Ctrl+F)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'd') {
        const ae = document.activeElement as HTMLElement | null;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
        e.preventDefault();
        toggleTheme();
      } else if (subView !== 'files' && subView !== 'snippets') {
        return;
      } else if (key === 'n') {
        e.preventDefault();
        setShortcutTick((prev) => ({ action: 'new', seq: (prev?.seq || 0) + 1, targetView: subView }));
      } else if (key === 's') {
        e.preventDefault();
        setShortcutTick((prev) => ({ action: 'save', seq: (prev?.seq || 0) + 1, targetView: subView }));
      } else if (key === 'f') {
        e.preventDefault();
        setShortcutTick((prev) => ({ action: 'search', seq: (prev?.seq || 0) + 1, targetView: subView }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleTheme, subView]);

  const navActiveClass = isDark ? accent.navActiveDark : accent.navActiveLight;

  return (
    <div
      dir="ltr"
      data-testid="vibevault-workspace"
      data-vv-theme={settings.theme}
      data-vv-accent={settings.accentColor}
      className={`h-full w-full flex flex-col font-sans overflow-hidden select-none ${
        isDark ? 'bg-[#0d1117] text-[#e6edf3]' : 'bg-[#f6f8fa] text-[#1f2328]'
      }`}
    >
      {/* Main Horizontal Workspace Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Navigation Rail (exact VibeVault v1.2 rail) */}
        <aside
          className={`w-[196px] shrink-0 flex flex-col justify-between border-r ${
            isDark ? 'bg-[#0d1117] border-[#21262d]' : 'bg-[#f6f8fa] border-[#d0d7de]'
          }`}
        >
          <div className="p-3 space-y-5">
            {/* Brand Block */}
            <div className="flex items-center gap-2.5 px-1 pt-0.5">
              <div className="w-8 h-8 rounded-lg bg-[#4338ca]/25 border border-[#6366f1]/45 text-[#a5b4fc] flex items-center justify-center shrink-0 vibevault-mono text-xs font-extrabold tracking-tight">
                VV
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`text-[13.5px] font-bold tracking-tight leading-none ${
                      isDark ? 'text-[#f0f6fc]' : 'text-[#1f2328]'
                    }`}
                  >
                    VibeVault
                  </span>
                  <span
                    className={`vibevault-mono text-[9.5px] px-1.5 py-0.5 rounded leading-none ${
                      isDark ? 'bg-[#21262d] text-[#8b949e]' : 'bg-[#eaeef2] text-[#57606a]'
                    }`}
                  >
                    v1.2
                  </span>
                </div>
                <div
                  className={`text-[10px] mt-1 leading-none whitespace-nowrap ${
                    isDark ? 'text-[#6e7681]' : 'text-[#656d76]'
                  }`}
                >
                  Code History &amp; Snippets
                </div>
              </div>
            </div>

            {/* WORKSPACES */}
            <div className="space-y-1">
              <div
                className={`px-2 text-[10px] font-bold uppercase tracking-wider mb-1.5 ${
                  isDark ? 'text-[#6e7681]' : 'text-[#656d76]'
                }`}
              >
                WORKSPACES
              </div>
              <button
                type="button"
                data-testid="vibevault-tab-files"
                onClick={() => setSubView('files')}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[12.5px] font-medium transition-colors cursor-pointer ${
                  subView === 'files'
                    ? navActiveClass
                    : isDark
                    ? 'text-[#c9d1d9] hover:bg-[#161b22]'
                    : 'text-[#1f2328] hover:bg-[#eaeef2]'
                }`}
              >
                <span className="truncate">Timeline &amp; Diffs</span>
                <span
                  className={`vibevault-mono text-[10.5px] px-1.5 py-0.5 rounded-full min-w-[22px] text-center leading-none ${
                    subView === 'files'
                      ? isDark
                        ? 'bg-[#0d1117]/80 text-[#c9d1d9]'
                        : 'bg-white/90 text-[#1f2328]'
                      : isDark
                      ? 'bg-[#161b22] text-[#8b949e]'
                      : 'bg-[#eaeef2] text-[#57606a]'
                  }`}
                >
                  {filesCount}
                </span>
              </button>

              <button
                type="button"
                data-testid="vibevault-tab-snippets"
                onClick={() => setSubView('snippets')}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[12.5px] font-medium transition-colors cursor-pointer ${
                  subView === 'snippets'
                    ? navActiveClass
                    : isDark
                    ? 'text-[#c9d1d9] hover:bg-[#161b22]'
                    : 'text-[#1f2328] hover:bg-[#eaeef2]'
                }`}
              >
                <span className="truncate">Snippet Vault</span>
                <span
                  className={`vibevault-mono text-[10.5px] px-1.5 py-0.5 rounded-full min-w-[22px] text-center leading-none ${
                    subView === 'snippets'
                      ? isDark
                        ? 'bg-[#0d1117]/80 text-[#c9d1d9]'
                        : 'bg-white/90 text-[#1f2328]'
                      : isDark
                      ? 'bg-[#161b22] text-[#8b949e]'
                      : 'bg-[#eaeef2] text-[#57606a]'
                  }`}
                >
                  {snippetsCount}
                </span>
              </button>
            </div>

            {/* CONFIG */}
            <div className="space-y-1">
              <div
                className={`px-2 text-[10px] font-bold uppercase tracking-wider mb-1.5 ${
                  isDark ? 'text-[#6e7681]' : 'text-[#656d76]'
                }`}
              >
                CONFIG
              </div>
              <button
                type="button"
                data-testid="vibevault-tab-settings"
                onClick={() => setSubView('settings')}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-[12.5px] font-medium transition-colors cursor-pointer ${
                  subView === 'settings'
                    ? navActiveClass
                    : isDark
                    ? 'text-[#c9d1d9] hover:bg-[#161b22]'
                    : 'text-[#1f2328] hover:bg-[#eaeef2]'
                }`}
              >
                <span className="truncate">Storage &amp; Settings</span>
              </button>
            </div>
          </div>

          {/* Rail Footer: Storage Pill + Dark/Light Ctrl+D Toggle */}
          <div className="p-2.5 space-y-2">
            <div
              className={`px-2.5 py-2 rounded-md border ${
                isDark ? 'bg-[#161b22] border-[#21262d]' : 'bg-white border-[#d0d7de]'
              }`}
            >
              <div
                className={`text-[9.5px] font-bold uppercase tracking-wider ${
                  isDark ? 'text-[#6e7681]' : 'text-[#656d76]'
                }`}
              >
                STORAGE
              </div>
              <div
                className={`vibevault-mono text-[11px] truncate mt-0.5 ${
                  isDark ? 'text-[#c9d1d9]' : 'text-[#1f2328]'
                }`}
                title="Stored atomically inside aljami.db (SQLite WAL)"
              >
                aljami.db (SQLite)
              </div>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              className={`w-full px-2.5 py-1.5 rounded-md border flex items-center justify-between text-[12px] transition-colors cursor-pointer ${
                isDark
                  ? 'bg-[#161b22] border-[#21262d] text-[#c9d1d9] hover:border-[#30363d]'
                  : 'bg-white border-[#d0d7de] text-[#1f2328] hover:border-[#afb8c1]'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 font-medium">
                {isDark ? (
                  <Moon size={12} className="text-[#8b949e]" />
                ) : (
                  <Sun size={12} className="text-amber-500" />
                )}
                <span>{isDark ? 'Dark' : 'Light'}</span>
              </span>
              <span
                className={`vibevault-mono text-[10.5px] ${
                  isDark ? 'text-[#6e7681]' : 'text-[#656d76]'
                }`}
              >
                Ctrl+D
              </span>
            </button>
          </div>
        </aside>

        {/* Active Workspace Content */}
        <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
          <Suspense fallback={null}>
            {subView === 'files' && (
              <VibeVaultFilesView
                key={`files-${refreshNonce}`}
                settings={settings}
                onToast={showToast}
                onCountChange={setFilesCount}
                onStatusChange={setStatusInfo}
                shortcutSignal={shortcutTick}
              />
            )}
            {subView === 'snippets' && (
              <VibeVaultSnippetsView
                key={`snippets-${refreshNonce}`}
                settings={settings}
                onToast={showToast}
                onCountChange={setSnippetsCount}
                onStatusChange={setStatusInfo}
                shortcutSignal={shortcutTick}
              />
            )}
            {subView === 'settings' && (
              <VibeVaultSettingsView
                settings={settings}
                onUpdateSettings={updateSettings}
                onResetSettings={resetSettings}
                onToast={showToast}
                onDataImported={() => {
                  setRefreshNonce((n) => n + 1);
                  void loadWorkspaceCounts();
                }}
              />
            )}
          </Suspense>
        </div>
      </div>

      {/* Bottom IDE Status Bar (toggleable in Settings) */}
      {settings.showStatusBar && (
        <footer
          data-testid="vibevault-status-bar"
          className={`h-7 shrink-0 px-3 border-t flex items-center justify-between gap-4 text-[11px] vibevault-mono ${
            isDark
              ? 'bg-[#161b22] border-[#21262d] text-[#8b949e]'
              : 'bg-[#f6f8fa] border-[#d0d7de] text-[#57606a]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className={`font-semibold truncate ${isDark ? 'text-[#e6edf3]' : 'text-[#1f2328]'}`}>
              {statusInfo.label}
            </span>
            <span>{statusInfo.meta}</span>
            <span>{statusInfo.encoding || 'UTF-8'}</span>
            <span className="inline-flex items-center gap-1 text-[#3fb950]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#3fb950]" />
              <span>Sync: OK</span>
            </span>
          </div>

          <div className="flex items-center gap-3.5 shrink-0">
            <span className="hidden md:inline">Ctrl+N: New</span>
            <span className="hidden md:inline">
              {subView === 'snippets' ? 'Ctrl+S: Save Snippet' : 'Ctrl+S: Save Version'}
            </span>
            <span className="hidden md:inline">Ctrl+F: Search</span>
            <span className="inline-flex items-center gap-1.5">
              <Folder size={11} className="text-[#e3b341] fill-[#e3b341]/25" />
              <span className={isDark ? 'text-[#c9d1d9]' : 'text-[#1f2328]'}>aljami.db</span>
            </span>
          </div>
        </footer>
      )}

      {/* Subtle Floating Toast */}
      {toast && (
        <div
          className={`fixed bottom-10 right-5 z-[100] px-3.5 py-2 rounded-md border text-xs font-medium shadow-2xl ${
            isDark
              ? 'bg-[#161b22] border-[#30363d] text-[#e6edf3]'
              : 'bg-white border-[#d0d7de] text-[#1f2328]'
          }`}
        >
          {toast}
        </div>
      )}
    </div>
  );
};
