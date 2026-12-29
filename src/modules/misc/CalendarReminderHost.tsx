import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hubApi } from '../../services/hubApi';
import {
  acknowledgeReminderKeys,
  collectDueCalendarReminders,
  compactMiscStoreForStorage,
  getTodayLocalIso,
  MISC_CACHE_KEY,
  MISC_STORE_UPDATED_EVENT,
  MiscStoreData,
  sanitizeMiscStore,
  seedTrialReminderEventsIfNeeded,
} from '../../utils/miscHelpers';
import { CalendarReminderModal } from './CalendarReminderModal';

interface CalendarReminderHostProps {
  onOpenCalendar: () => void;
  onDueCountChange?: (count: number) => void;
}

function readCachedMiscSafe(): MiscStoreData {
  try {
    const raw = window.localStorage.getItem(MISC_CACHE_KEY);
    if (raw) return sanitizeMiscStore(JSON.parse(raw));
  } catch {
    // ignore storage errors
  }
  return sanitizeMiscStore({});
}

function persistMiscStore(next: MiscStoreData): void {
  const compact = compactMiscStoreForStorage(next);
  try {
    window.localStorage.setItem(MISC_CACHE_KEY, JSON.stringify(compact));
  } catch {
    // ignore
  }
  void hubApi.saveMiscData(compact as unknown as MiscStoreData).catch(() => undefined);
  window.dispatchEvent(
    new CustomEvent(MISC_STORE_UPDATED_EVENT, {
      detail: { source: 'reminder-host', store: next },
    })
  );
}

/**
 * Always-mounted lightweight launch reminder host.
 * Checks yesterday / today / tomorrow calendar events the instant the app opens,
 * pops up if any are unacknowledged, and persists "Thank you" / "شكراً" permanently.
 * Closing with X only dismisses for the current session so reminders reappear next launch.
 */
export const CalendarReminderHost: React.FC<CalendarReminderHostProps> = ({
  onOpenCalendar,
  onDueCountChange,
}) => {
  const [store, setStore] = useState<MiscStoreData | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [todayIso, setTodayIso] = useState<string>(() => getTodayLocalIso());
  const sessionDismissedRef = useRef(false);
  const didInitialOpenRef = useRef(false);
  const interactedCalendarRef = useRef(false);

  // Initial load from aljami.db (+ one-time trial seed for yesterday/today/tomorrow)
  useEffect(() => {
    let cancelled = false;
    const applyLoadedStore = (loadedRaw: unknown, fromDb: boolean) => {
      if (cancelled) return;
      const clean = sanitizeMiscStore(loadedRaw);
      const latestToday = getTodayLocalIso();
      setTodayIso(latestToday);

      let finalStore = clean;
      if (fromDb) {
        const seeded = seedTrialReminderEventsIfNeeded(clean, latestToday);
        finalStore = seeded.store;
        if (seeded.didSeed) {
          persistMiscStore(finalStore);
        } else {
          try {
            window.localStorage.setItem(
              MISC_CACHE_KEY,
              JSON.stringify(compactMiscStoreForStorage(finalStore))
            );
          } catch {
            // ignore
          }
        }
      }

      setStore(finalStore);
      const due = collectDueCalendarReminders(
        finalStore.events,
        latestToday,
        finalStore.acknowledgedReminders || [],
        finalStore.settings.hijriOffsetDays || 0
      );
      if (due.length > 0 && !sessionDismissedRef.current && !didInitialOpenRef.current) {
        didInitialOpenRef.current = true;
        setIsOpen(true);
      }
    };

    hubApi
      .getMiscData()
      .then((raw) => applyLoadedStore(raw, true))
      .catch(() => {
        // Fallback cleanly to localStorage cache if backend isn't ready yet
        applyLoadedStore(readCachedMiscSafe(), false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Stay synced when MiscWorkspace saves changes (e.g. marking an event done or deleting it)
  useEffect(() => {
    const onExternalUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ source?: string; store?: MiscStoreData }>)?.detail;
      if (!detail || detail.source === 'reminder-host' || !detail.store) return;
      setStore(sanitizeMiscStore(detail.store));
    };
    window.addEventListener(MISC_STORE_UPDATED_EVENT, onExternalUpdate);
    return () => window.removeEventListener(MISC_STORE_UPDATED_EVENT, onExternalUpdate);
  }, []);

  // Re-check local date when returning to window or crossing midnight
  useEffect(() => {
    const syncToday = () => {
      const latest = getTodayLocalIso();
      setTodayIso((prev) => {
        if (prev !== latest) {
          // A new calendar day started — allow reminder popup again for the new day
          sessionDismissedRef.current = false;
          didInitialOpenRef.current = false;
        }
        return latest;
      });
    };
    const onVis = () => {
      if (!document.hidden) syncToday();
    };
    window.addEventListener('focus', syncToday);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('focus', syncToday);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const dueItems = useMemo(() => {
    if (!store) return [];
    return collectDueCalendarReminders(
      store.events,
      todayIso,
      store.acknowledgedReminders || [],
      store.settings.hijriOffsetDays || 0
    );
  }, [store, todayIso]);

  // Keep parent top-bar badge synchronized
  useEffect(() => {
    onDueCountChange?.(dueItems.length);
  }, [dueItems.length, onDueCountChange]);

  // Auto-close once every reminder has been silenced with "شكراً"
  // (unless the user is actively exploring future days inside the mini calendar)
  useEffect(() => {
    if (isOpen && dueItems.length === 0 && !interactedCalendarRef.current) {
      setIsOpen(false);
    }
  }, [isOpen, dueItems.length]);

  const handleAcknowledge = useCallback((key: string) => {
    setStore((prev) => {
      if (!prev) return prev;
      const next = acknowledgeReminderKeys(prev, [key]);
      persistMiscStore(next);
      return next;
    });
  }, []);

  const handleAcknowledgeAll = useCallback((keys: string[]) => {
    setStore((prev) => {
      if (!prev) return prev;
      const next = acknowledgeReminderKeys(prev, keys);
      persistMiscStore(next);
      return next;
    });
    if (!interactedCalendarRef.current) {
      setIsOpen(false);
    }
  }, []);

  const handleDismissSession = useCallback(() => {
    // Closing with X only hides for this session — does NOT acknowledge anything!
    sessionDismissedRef.current = true;
    interactedCalendarRef.current = false;
    setIsOpen(false);
  }, []);

  const handleOpenCalendar = useCallback(() => {
    sessionDismissedRef.current = true;
    interactedCalendarRef.current = false;
    setIsOpen(false);
    onOpenCalendar();
  }, [onOpenCalendar]);

  const handleInteractCalendar = useCallback(() => {
    interactedCalendarRef.current = true;
  }, []);

  if (!store) return null;

  return (
    <CalendarReminderModal
      isOpen={isOpen}
      items={dueItems}
      allEvents={store.events}
      acknowledgedKeys={store.acknowledgedReminders || []}
      categories={store.categories}
      todayIso={todayIso}
      hijriOffsetDays={store.settings.hijriOffsetDays}
      weekStartsOn={store.settings.weekStartsOn}
      numeralStyle={store.settings.calendarNumeralStyle}
      onAcknowledge={handleAcknowledge}
      onAcknowledgeAll={handleAcknowledgeAll}
      onDismissSession={handleDismissSession}
      onOpenCalendar={handleOpenCalendar}
      onInteractCalendar={handleInteractCalendar}
    />
  );
};
