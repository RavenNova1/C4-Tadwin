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

export function buildYouTubeUrlWithTimestamp(rawUrl: string, seconds: number): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const isYt =
      host === 'youtu.be' ||
      host.includes('youtube.com') ||
      host.includes('youtube-nocookie.com');
    if (!isYt) return null;
    const safeSec = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
    if (host.includes('youtube-nocookie.com') && u.pathname.startsWith('/embed/')) {
      const vid = u.pathname.split('/embed/')[1]?.split('/')[0];
      if (vid) return `https://www.youtube.com/watch?v=${vid}&t=${safeSec}s`;
    }
    if (u.pathname.startsWith('/embed/')) {
      const vid = u.pathname.split('/embed/')[1]?.split('/')[0];
      if (vid) return `https://www.youtube.com/watch?v=${vid}&t=${safeSec}s`;
    }
    u.searchParams.set('t', `${safeSec}s`);
    return u.toString();
  } catch {
    return null;
  }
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
  title?: string;
  kind: 'audio' | 'video' | 'youtube';
  getCurrentTime: () => number;
  seekAndPlay: (seconds: number) => void;
  expand?: () => void;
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

  listPlayers(paneId: string): RegisteredMediaPlayer[] {
    return Array.from(this.players.values()).filter((p) => p.paneId === paneId);
  }

  getActiveOrNearest(paneId: string): { seconds: number; mediaSrc: string; mediaTitle?: string; kind: string } | null {
    const list = Array.from(this.players.values()).filter((p) => p.paneId === paneId);
    if (list.length === 0) return null;
    list.sort((a, b) => b.lastActiveAt - a.lastActiveAt);
    const chosen = list[0];
    return {
      seconds: Math.max(0, Math.floor(chosen.getCurrentTime() || 0)),
      mediaSrc: chosen.src,
      mediaTitle: chosen.title,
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

    const triggerTarget = (target: RegisteredMediaPlayer) => {
      target.lastActiveAt = Date.now();
      target.expand?.();
      window.setTimeout(() => {
        target.seekAndPlay(safeSec);
        target.getElement()?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 30);
    };

    // 1. Exact mediaSrc match
    if (mediaSrc) {
      const exact = panePlayers.find((p) => p.src === mediaSrc);
      if (exact) {
        triggerTarget(exact);
        return true;
      }
      // If chip explicitly targets a specific video/YouTube URL that isn't mounted (e.g. a Bookmark card),
      // do NOT hijack a different unrelated player! Let the caller open it externally in browser.
      return false;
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
        triggerTarget(preceding[preceding.length - 1]);
        return true;
      }
    }

    // 3. Fallback: most recently active player in this pane
    panePlayers.sort((a, b) => b.lastActiveAt - a.lastActiveAt);
    triggerTarget(panePlayers[0]);
    return true;
  }
}

export const mediaPlayerRegistry = new MediaPlayerRegistry();

export interface MediaCommentInsertItem {
  seconds: number;
  endTime?: number;
  comment?: string;
  commentTitle?: string;
  commentDoc?: any;
  colorKey?: string;
  asToggle?: boolean;
}

export function dispatchInsertTimestampEvent(detail: {
  paneId: string;
  seconds: number;
  endTime?: number;
  mediaSrc?: string;
  mediaTitle?: string;
  sourceNodePos?: number;
  comment?: string;
  commentTitle?: string;
  commentDoc?: any;
  colorKey?: string;
  asToggle?: boolean;
  batch?: MediaCommentInsertItem[];
}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(INSERT_MEDIA_TIMESTAMP_EVENT, {
      detail,
    })
  );
}
