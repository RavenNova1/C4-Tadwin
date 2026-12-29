import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, FileText, PenTool, Settings, X } from 'lucide-react';
import { hubApi } from '../../services/hubApi';
import {
  compactMiscStoreForStorage,
  DEFAULT_MISC_SETTINGS,
  getTodayLocalIso,
  MISC_CACHE_KEY,
  MISC_STORE_UPDATED_EVENT,
  MiscCalendarEvent,
  MiscCategoryDef,
  MiscDrawingBoard,
  MiscScratchpadNote,
  MiscSettings,
  MiscStoreData,
  MiscSubTab,
  sanitizeMiscStore,
} from '../../utils/miscHelpers';
const MiscCalendarView = lazy(() =>
  import('./MiscCalendarView').then((m) => ({ default: m.MiscCalendarView }))
);
const MiscDrawingView = lazy(() =>
  import('./MiscDrawingView').then((m) => ({ default: m.MiscDrawingView }))
);
const MiscScratchpadView = lazy(() =>
  import('./MiscScratchpadView').then((m) => ({ default: m.MiscScratchpadView }))
);
const MiscSettingsView = lazy(() =>
  import('./MiscSettingsView').then((m) => ({ default: m.MiscSettingsView }))
);

function loadCachedMisc(): MiscStoreData {
  try {
    window.localStorage.removeItem('aljami_misc_cache_v1');
    const raw = window.localStorage.getItem(MISC_CACHE_KEY);
    if (raw) return sanitizeMiscStore(JSON.parse(raw));
  } catch {
    // ignore storage read errors
  }
  return sanitizeMiscStore({});
}

export const MiscWorkspace: React.FC = () => {
  const [store, setStore] = useState<MiscStoreData>(() => loadCachedMisc());
  const [subTab, setSubTab] = useState<MiscSubTab>(() => loadCachedMisc().settings.defaultSubTab);
  const [hydrated, setHydrated] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSavePayloadRef = useRef<Record<string, unknown> | null>(null);
  const userPickedSubTabRef = useRef(false);

  const selectSubTab = useCallback((next: MiscSubTab) => {
    userPickedSubTabRef.current = true;
    setSubTab(next);
  }, []);

  const [todayIso, setTodayIso] = useState<string>(() => getTodayLocalIso());
  useEffect(() => {
    let midnightTimer: number | null = null;
    const scheduleNextMidnight = () => {
      if (midnightTimer !== null) window.clearTimeout(midnightTimer);
      const now = new Date();
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2);
      const delay = Math.max(10_000, nextMidnight.getTime() - now.getTime());
      midnightTimer = window.setTimeout(() => {
        syncToday();
        scheduleNextMidnight();
      }, delay);
    };
    const syncToday = () => {
      const latest = getTodayLocalIso();
      setTodayIso((prev) => (prev === latest ? prev : latest));
    };
    const onVisibility = () => {
      if (!document.hidden) {
        syncToday();
        scheduleNextMidnight();
      }
    };
    scheduleNextMidnight();
    window.addEventListener('focus', syncToday);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (midnightTimer !== null) window.clearTimeout(midnightTimer);
      window.removeEventListener('focus', syncToday);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const showToast = useCallback((text?: string) => {
    if (!text) return;
    setToastMsg(text);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === text ? null : prev));
    }, 3200);
  }, []);

  // Load compressed Misc data from aljami.db kv_store
  useEffect(() => {
    let cancelled = false;
    hubApi
      .getMiscData()
      .then((raw) => {
        if (cancelled) return;
        const clean = sanitizeMiscStore(raw);
        setStore(clean);
        if (!userPickedSubTabRef.current) {
          setSubTab(clean.settings.defaultSubTab);
        }
        try {
          window.localStorage.setItem(
            MISC_CACHE_KEY,
            JSON.stringify(compactMiscStoreForStorage(clean))
          );
        } catch {
          // ignore
        }
        setHydrated(true);
      })
      .catch(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Stay synced if CalendarReminderHost seeds trial events or acknowledges reminders
  useEffect(() => {
    const onExternalUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ source?: string; store?: MiscStoreData }>)?.detail;
      if (!detail || detail.source === 'workspace' || !detail.store) return;
      setStore(sanitizeMiscStore(detail.store));
    };
    window.addEventListener(MISC_STORE_UPDATED_EVENT, onExternalUpdate);
    return () => window.removeEventListener(MISC_STORE_UPDATED_EVENT, onExternalUpdate);
  }, []);

  const updateStore = useCallback(
    (updater: (prev: MiscStoreData) => MiscStoreData, toast?: string) => {
      setStore((prev) => {
        const next = updater(prev);
        const compact = compactMiscStoreForStorage(next);
        pendingSavePayloadRef.current = compact;
        window.dispatchEvent(
          new CustomEvent(MISC_STORE_UPDATED_EVENT, {
            detail: { source: 'workspace', store: next },
          })
        );
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
        }
        saveTimerRef.current = window.setTimeout(() => {
          const payload = pendingSavePayloadRef.current;
          pendingSavePayloadRef.current = null;
          saveTimerRef.current = null;
          if (!payload) return;
          try {
            window.localStorage.setItem(MISC_CACHE_KEY, JSON.stringify(payload));
          } catch {
            // ignore
          }
          void hubApi.saveMiscData(payload as unknown as MiscStoreData).catch(() => undefined);
        }, 250);
        return next;
      });
      if (toast) showToast(toast);
    },
    [showToast]
  );

  useEffect(() => {
    const flushPending = () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const payload = pendingSavePayloadRef.current;
      if (payload) {
        pendingSavePayloadRef.current = null;
        try {
          window.localStorage.setItem(MISC_CACHE_KEY, JSON.stringify(payload));
        } catch {
          // ignore
        }
        void hubApi.saveMiscData(payload as unknown as MiscStoreData).catch(() => undefined);
      }
    };
    window.addEventListener('pagehide', flushPending);
    window.addEventListener('beforeunload', flushPending);
    return () => {
      window.removeEventListener('pagehide', flushPending);
      window.removeEventListener('beforeunload', flushPending);
      flushPending();
    };
  }, []);

  const handleChangeEvents = useCallback(
    (nextEvents: MiscCalendarEvent[], toast?: string) => {
      updateStore((prev) => ({ ...prev, events: nextEvents }), toast);
    },
    [updateStore]
  );

  const handleChangePads = useCallback(
    (nextPads: MiscScratchpadNote[], nextActiveId?: string, toast?: string) => {
      updateStore(
        (prev) => ({
          ...prev,
          pads: nextPads,
          ...(nextActiveId ? { activePadId: nextActiveId } : {}),
        }),
        toast
      );
    },
    [updateStore]
  );

  const handleSelectPad = useCallback(
    (padId: string) => {
      updateStore((prev) => ({ ...prev, activePadId: padId }));
    },
    [updateStore]
  );

  const handleChangeDrawings = useCallback(
    (nextDrawings: MiscDrawingBoard[], nextActiveId?: string, toast?: string) => {
      updateStore(
        (prev) => ({
          ...prev,
          drawings: nextDrawings,
          ...(nextActiveId ? { activeDrawingId: nextActiveId } : {}),
        }),
        toast
      );
    },
    [updateStore]
  );

  const handleSelectDrawing = useCallback(
    (drawingId: string) => {
      updateStore((prev) => ({ ...prev, activeDrawingId: drawingId }));
    },
    [updateStore]
  );

  const handleUpdateSettings = useCallback(
    (patch: Partial<MiscSettings>) => {
      updateStore((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
      }));
    },
    [updateStore]
  );

  const handleChangeCategories = useCallback(
    (next: MiscCategoryDef[], toast?: string) => {
      updateStore((prev) => ({ ...prev, categories: next }), toast);
    },
    [updateStore]
  );

  const handleImportStore = useCallback(
    (imported: MiscStoreData) => {
      updateStore(() => imported, 'تم استيراد بيانات Misc بنجاح');
    },
    [updateStore]
  );

  const handleResetSettings = useCallback(() => {
    updateStore(
      (prev) => ({ ...prev, settings: { ...DEFAULT_MISC_SETTINGS } }),
      'تمت استعادة الإعدادات الافتراضية'
    );
  }, [updateStore]);

  return (
    <div
      className="misc-light-surface flex-1 w-full h-full flex flex-col overflow-hidden bg-[#FAF8F4] text-stone-900"
      dir="rtl"
      style={{ colorScheme: 'light' }}
    >
      {/* Compact Misc App Switcher Header */}
      <div className="px-4 py-2 bg-[#EFE9DC] border-b border-[#DCD2C0] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => selectSubTab('calendar')}
            className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
              subTab === 'calendar'
                ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                : 'bg-white/80 hover:bg-white text-stone-700 border-[#D4CBB9]'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            <span>التقويم والعدّادات ({store.events.length})</span>
          </button>

          <button
            type="button"
            onClick={() => selectSubTab('scratchpad')}
            className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
              subTab === 'scratchpad'
                ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                : 'bg-white/80 hover:bg-white text-stone-700 border-[#D4CBB9]'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>المسودة السريعة ({store.pads.length})</span>
          </button>

          <button
            type="button"
            onClick={() => selectSubTab('drawing')}
            className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
              subTab === 'drawing'
                ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                : 'bg-white/80 hover:bg-white text-stone-700 border-[#D4CBB9]'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            <span>لوحة الرسم ({store.drawings.length})</span>
          </button>

          <button
            type="button"
            onClick={() => selectSubTab('settings')}
            className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 border transition cursor-pointer ${
              subTab === 'settings'
                ? 'bg-stone-900 text-white border-stone-900 shadow-xs'
                : 'bg-white/80 hover:bg-white text-stone-700 border-[#D4CBB9]'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>إعدادات Misc</span>
          </button>
        </div>

        <div className="text-[11px] text-stone-600 font-medium">
          {!hydrated ? 'جاري المزامنة...' : `اليوم: ${todayIso}`}
        </div>
      </div>

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-stone-900 text-white text-xs font-bold shadow-lg flex items-center gap-2">
          <span>{toastMsg}</span>
          <button
            type="button"
            onClick={() => setToastMsg(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Active Mini-App Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <Suspense fallback={null}>
          {subTab === 'calendar' && (
            <MiscCalendarView
              events={store.events}
              categories={store.categories}
              settings={store.settings}
              todayIso={todayIso}
              onChangeEvents={handleChangeEvents}
              onUpdateSettings={handleUpdateSettings}
            />
          )}

          {subTab === 'scratchpad' && (
            <MiscScratchpadView
              pads={store.pads}
              activePadId={store.activePadId}
              settings={store.settings}
              onChangePads={handleChangePads}
              onSelectPad={handleSelectPad}
            />
          )}

          {subTab === 'drawing' && (
            <MiscDrawingView
              drawings={store.drawings}
              activeDrawingId={store.activeDrawingId}
              settings={store.settings}
              onChangeDrawings={handleChangeDrawings}
              onSelectDrawing={handleSelectDrawing}
            />
          )}

          {subTab === 'settings' && (
            <MiscSettingsView
              store={store}
              onUpdateSettings={handleUpdateSettings}
              onChangeCategories={handleChangeCategories}
              onImportStore={handleImportStore}
              onResetSettings={handleResetSettings}
            />
          )}
        </Suspense>
      </div>
    </div>
  );
};
