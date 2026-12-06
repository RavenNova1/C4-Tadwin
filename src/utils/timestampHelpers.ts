export function formatMediaTimestamp(secondsInput: number): string {
  const safe = Number.isFinite(secondsInput) && secondsInput > 0 ? Math.floor(secondsInput) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function parseMediaTimestamp(input: string): number | null {
  if (!input || typeof input !== 'string') return null;
  const cleaned = input.trim().replace(/^\[|\]$/g, '').trim();
  if (!cleaned) return null;

  if (/^\d+$/.test(cleaned)) {
    const val = Number(cleaned);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const parts = cleaned.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every((p) => /^\d{1,2}$/.test(p))) return null;

  const nums = parts.map(Number);
  if (parts.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return m * 60 + s;
  }

  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

export function ensureYouTubeJsApiUrl(
  embedUrl: string,
  options?: { startSeconds?: number; autoplay?: boolean }
): string {
  if (!embedUrl) return embedUrl;
  try {
    const url = new URL(embedUrl);
    const host = url.hostname.toLowerCase();
    if (!host.includes('youtube.com') && !host.includes('youtube-nocookie.com')) {
      return embedUrl;
    }
    url.searchParams.set('enablejsapi', '1');
    if (typeof options?.startSeconds === 'number' && options.startSeconds >= 0) {
      url.searchParams.set('start', String(Math.floor(options.startSeconds)));
    }
    if (options?.autoplay) {
      url.searchParams.set('autoplay', '1');
    }
    return url.toString();
  } catch {
    return embedUrl;
  }
}

export interface RegisteredMediaPlayer {
  id: string;
  paneId: string;
  src: string;
  kind: 'audio' | 'video' | 'youtube';
  getCurrentTime: () => number;
  seekAndPlay: (seconds: number) => void;
  getElement: () => HTMLElement | null;
  lastActiveAt: number;
}

export const INSERT_MEDIA_TIMESTAMP_EVENT = 'aljami:insert-media-timestamp';

class MediaPlayerRegistry {
  private players = new Map<string, RegisteredMediaPlayer>();

  register(player: Omit<RegisteredMediaPlayer, 'lastActiveAt'>): () => void {
    const entry: RegisteredMediaPlayer = {
      ...player,
      lastActiveAt: Date.now(),
    };
    this.players.set(player.id, entry);
    return () => {
      this.players.delete(player.id);
    };
  }

  markActive(id: string) {
    const existing = this.players.get(id);
    if (existing) {
      existing.lastActiveAt = Date.now();
    }
  }

  getActiveOrNearest(paneId: string): { seconds: number; mediaSrc: string; kind: string } | null {
    const list = Array.from(this.players.values()).filter((p) => p.paneId === paneId);
    if (list.length === 0) return null;
    list.sort((a, b) => b.lastActiveAt - a.lastActiveAt);
    const chosen = list[0];
    return {
      seconds: Math.max(0, Math.floor(chosen.getCurrentTime() || 0)),
      mediaSrc: chosen.src,
      kind: chosen.kind,
    };
  }

  seekAndPlay(
    paneId: string,
    seconds: number,
    mediaSrc?: string,
    anchorElement?: HTMLElement | null
  ): boolean {
    const safeSec = Math.max(0, Math.floor(seconds || 0));
    const panePlayers = Array.from(this.players.values()).filter((p) => p.paneId === paneId);
    if (panePlayers.length === 0) return false;

    // 1. Exact mediaSrc match
    if (mediaSrc) {
      const exact = panePlayers.find((p) => p.src === mediaSrc);
      if (exact) {
        exact.lastActiveAt = Date.now();
        exact.seekAndPlay(safeSec);
        exact.getElement()?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return true;
      }
    }

    // 2. Nearest preceding media player in DOM order relative to clicked timestamp
    if (anchorElement && typeof Node !== 'undefined') {
      const preceding: RegisteredMediaPlayer[] = [];
      for (const p of panePlayers) {
        const el = p.getElement();
        if (!el) continue;
        const pos = el.compareDocumentPosition(anchorElement);
        if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
          preceding.push(p);
        }
      }
      if (preceding.length > 0) {
        const nearest = preceding[preceding.length - 1];
        nearest.lastActiveAt = Date.now();
        nearest.seekAndPlay(safeSec);
        nearest.getElement()?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return true;
      }
    }

    // 3. Fallback: most recently active player in this pane
    panePlayers.sort((a, b) => b.lastActiveAt - a.lastActiveAt);
    const fallback = panePlayers[0];
    fallback.lastActiveAt = Date.now();
    fallback.seekAndPlay(safeSec);
    fallback.getElement()?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    return true;
  }
}

export const mediaPlayerRegistry = new MediaPlayerRegistry();

export function dispatchInsertTimestampEvent(detail: {
  paneId: string;
  seconds: number;
  mediaSrc?: string;
}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(INSERT_MEDIA_TIMESTAMP_EVENT, {
      detail,
    })
  );
}
