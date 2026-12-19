export type EmbedProvider =
  | 'youtube'
  | 'vimeo'
  | 'dailymotion'
  | 'soundcloud'
  | 'spotify'
  | 'archive'
  | 'google-drive'
  | 'web';

export type EmbedKind = 'video' | 'audio' | 'embed' | 'web';

export interface EmbedTargetInfo {
  url: string;
  embedUrl: string;
  provider: EmbedProvider;
  providerLabel: string;
  kind: EmbedKind;
  hostname: string;
  videoId?: string;
  startSeconds?: number;
  thumbnailUrl?: string;
  faviconUrl: string;
  defaultTitle: string;
  embedActionLabelAr: string;
  embedActionLabelEn: string;
}

export interface LinkPreviewMetadata {
  url: string;
  title: string;
  description: string;
  image: string;
  favicon: string;
  siteName: string;
  provider: EmbedProvider;
}

/**
 * Parses YouTube timestamp query params like "90", "90s", "1m30s", "1h2m10s" into seconds.
 */
export function parseYouTubeTimestamp(raw: string | null | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return 0;
  if (/^\d+$/.test(trimmed)) {
    return parseInt(trimmed, 10);
  }
  const match = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (!match) return 0;
  const hours = match[1] ? parseInt(match[1], 10) : 0;
  const mins = match[2] ? parseInt(match[2], 10) : 0;
  const secs = match[3] ? parseInt(match[3], 10) : 0;
  return hours * 3600 + mins * 60 + secs;
}

/**
 * Detects whether a pasted plain-text string is a single standalone HTTP(S) URL.
 * Returns normalized URL string or null if the text is not a standalone URL.
 */
export function extractStandaloneUrl(rawText: string | null | undefined): string | null {
  if (!rawText || typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;

  let candidate = trimmed;
  if (/^www\.[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  if (!/^https?:\/\//i.test(candidate)) return null;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Extracts YouTube video ID from standard watch, youtu.be, shorts, live, and embed URLs.
 */
export function extractYouTubeVideoId(urlObj: URL): string | null {
  const host = urlObj.hostname.replace(/^www\./i, '').replace(/^m\./i, '').toLowerCase();
  const isValidId = (id: string | null | undefined) =>
    Boolean(id && /^[a-zA-Z0-9_-]{11}$/.test(id));

  if (host === 'youtu.be') {
    const id = urlObj.pathname.split('/').filter(Boolean)[0];
    return isValidId(id) ? id : null;
  }

  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'music.youtube.com') {
    const vParam = urlObj.searchParams.get('v');
    if (isValidId(vParam)) return vParam;

    const parts = urlObj.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 2 &&
      (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'v')
    ) {
      if (isValidId(parts[1])) return parts[1];
    }
  }

  return null;
}

/**
 * Resolves provider, iframe embed URL, thumbnail, favicon, and Notion-style action labels for any URL.
 */
export function parseEmbedTarget(rawUrl: string): EmbedTargetInfo {
  const normalized = extractStandaloneUrl(rawUrl) || rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return {
      url: normalized,
      embedUrl: normalized,
      provider: 'web',
      providerLabel: 'رابط خارجي',
      kind: 'web',
      hostname: normalized,
      faviconUrl: '',
      defaultTitle: normalized,
      embedActionLabelAr: 'تضمين الصفحة',
      embedActionLabelEn: 'Embed',
    };
  }

  const hostname = parsed.hostname.replace(/^www\./i, '');
  const faviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`;

  // 1. YouTube
  const ytId = extractYouTubeVideoId(parsed);
  if (ytId) {
    const startSeconds = parseYouTubeTimestamp(
      parsed.searchParams.get('t') || parsed.searchParams.get('start')
    );
    const startQuery = startSeconds > 0 ? `&start=${startSeconds}` : '';
    return {
      url: parsed.toString(),
      embedUrl: `https://www.youtube-nocookie.com/embed/${ytId}?rel=0&modestbranding=1${startQuery}`,
      provider: 'youtube',
      providerLabel: 'YouTube',
      kind: 'video',
      hostname,
      videoId: ytId,
      startSeconds,
      thumbnailUrl: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
      faviconUrl,
      defaultTitle: `فيديو يوتيوب (${ytId})`,
      embedActionLabelAr: 'تضمين الفيديو',
      embedActionLabelEn: 'Embed video',
    };
  }

  // 2. Vimeo
  const vimeoMatch =
    hostname.toLowerCase() === 'vimeo.com' || hostname.toLowerCase() === 'player.vimeo.com'
      ? parsed.pathname.match(/\/(?:video\/)?(\d+)/)
      : null;
  if (vimeoMatch) {
    const id = vimeoMatch[1];
    return {
      url: parsed.toString(),
      embedUrl: `https://player.vimeo.com/video/${id}`,
      provider: 'vimeo',
      providerLabel: 'Vimeo',
      kind: 'video',
      hostname,
      videoId: id,
      faviconUrl,
      defaultTitle: `فيديو Vimeo (${id})`,
      embedActionLabelAr: 'تضمين الفيديو',
      embedActionLabelEn: 'Embed video',
    };
  }

  // 3. Dailymotion
  if (hostname.toLowerCase() === 'dailymotion.com' || hostname.toLowerCase() === 'dai.ly') {
    const dmMatch =
      hostname.toLowerCase() === 'dai.ly'
        ? parsed.pathname.match(/^\/([a-zA-Z0-9]+)/)
        : parsed.pathname.match(/\/video\/([a-zA-Z0-9]+)/);
    if (dmMatch) {
      const id = dmMatch[1];
      return {
        url: parsed.toString(),
        embedUrl: `https://www.dailymotion.com/embed/video/${id}`,
        provider: 'dailymotion',
        providerLabel: 'Dailymotion',
        kind: 'video',
        hostname,
        videoId: id,
        faviconUrl,
        defaultTitle: `فيديو Dailymotion (${id})`,
        embedActionLabelAr: 'تضمين الفيديو',
        embedActionLabelEn: 'Embed video',
      };
    }
  }

  // 4. SoundCloud
  if (hostname.toLowerCase() === 'soundcloud.com' || hostname.toLowerCase() === 'm.soundcloud.com') {
    return {
      url: parsed.toString(),
      embedUrl: `https://w.soundcloud.com/player/?url=${encodeURIComponent(parsed.toString())}&color=%23b45309&auto_play=false&show_teaser=false`,
      provider: 'soundcloud',
      providerLabel: 'SoundCloud',
      kind: 'audio',
      hostname,
      faviconUrl,
      defaultTitle: decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || 'SoundCloud').replace(/[-_]+/g, ' '),
      embedActionLabelAr: 'تضمين الصوت',
      embedActionLabelEn: 'Embed audio',
    };
  }

  // 5. Spotify
  if (hostname.toLowerCase() === 'open.spotify.com') {
    const spMatch = parsed.pathname.match(/\/(track|episode|show|playlist|album)\/([a-zA-Z0-9]+)/);
    if (spMatch) {
      return {
        url: parsed.toString(),
        embedUrl: `https://open.spotify.com/embed/${spMatch[1]}/${spMatch[2]}`,
        provider: 'spotify',
        providerLabel: 'Spotify',
        kind: 'audio',
        hostname,
        faviconUrl,
        defaultTitle: `Spotify (${spMatch[1]})`,
        embedActionLabelAr: 'تضمين الصوت',
        embedActionLabelEn: 'Embed audio',
      };
    }
  }

  // 6. Archive.org (popular for Islamic books, PDFs, lectures!)
  if (hostname.toLowerCase() === 'archive.org') {
    const arMatch = parsed.pathname.match(/\/(?:details|embed)\/([^/?#]+)/);
    if (arMatch) {
      const id = arMatch[1];
      return {
        url: parsed.toString(),
        embedUrl: `https://archive.org/embed/${encodeURIComponent(id)}`,
        provider: 'archive',
        providerLabel: 'Archive.org',
        kind: 'embed',
        hostname,
        faviconUrl,
        defaultTitle: decodeURIComponent(id).replace(/[-_]+/g, ' '),
        embedActionLabelAr: 'تضمين من Archive.org',
        embedActionLabelEn: 'Embed',
      };
    }
  }

  // 7. Google Drive file preview
  if (hostname.toLowerCase() === 'drive.google.com') {
    const gdMatch = parsed.pathname.match(/\/file\/d\/([^/]+)/);
    if (gdMatch) {
      const id = gdMatch[1];
      return {
        url: parsed.toString(),
        embedUrl: `https://drive.google.com/file/d/${id}/preview`,
        provider: 'google-drive',
        providerLabel: 'Google Drive',
        kind: 'embed',
        hostname,
        faviconUrl,
        defaultTitle: 'ملف Google Drive',
        embedActionLabelAr: 'تضمين الملف',
        embedActionLabelEn: 'Embed file',
      };
    }
  }

  // 8. Generic Web Page
  const pathTail = parsed.pathname.split('/').filter(Boolean).pop();
  const readablePath = pathTail
    ? decodeURIComponent(pathTail).replace(/[-_]+/g, ' ').replace(/\.(html?|php|aspx)$/i, '').slice(0, 80)
    : '';
  const defaultTitle = readablePath ? `${hostname} — ${readablePath}` : hostname;

  return {
    url: parsed.toString(),
    embedUrl: parsed.toString(),
    provider: 'web',
    providerLabel: hostname,
    kind: 'web',
    hostname,
    faviconUrl,
    defaultTitle,
    embedActionLabelAr: 'تضمين الصفحة',
    embedActionLabelEn: 'Embed',
  };
}

/**
 * SSRF guard for backend `/api/link-preview`: only permits public http(s) URLs.
 */
export function isPublicPreviewUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || !host.includes('.')) return false;
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.localhost')
    ) {
      return false;
    }
    // Block IPv4 private/loopback/link-local ranges and IPv6 literals
    if (host.startsWith('[') || host.includes(':')) return false;
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 100 && b >= 64 && b <= 127)
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveMaybeRelativeUrl(candidate: string, baseUrl: string): string {
  if (!candidate) return '';
  try {
    return new URL(candidate, baseUrl).toString();
  } catch {
    return '';
  }
}

/**
 * Extracts OpenGraph / HTML title, description, image, and site name from raw HTML safely.
 */
export function extractHtmlLinkMetadata(html: string, pageUrl: string): Partial<LinkPreviewMetadata> {
  if (!html) return {};
  const metaContent = (attrName: string, attrValue: string): string => {
    const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re1 = new RegExp(
      `<meta[^>]+${attrName}=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      'i'
    );
    const m1 = html.match(re1);
    if (m1?.[1]) return decodeHtmlEntities(m1[1]);
    const re2 = new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+${attrName}=["']${escaped}["']`,
      'i'
    );
    const m2 = html.match(re2);
    return m2?.[1] ? decodeHtmlEntities(m2[1]) : '';
  };

  const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleTag = titleTagMatch?.[1] ? decodeHtmlEntities(titleTagMatch[1]) : '';

  const ogTitle = metaContent('property', 'og:title') || metaContent('name', 'twitter:title');
  const description =
    metaContent('property', 'og:description') ||
    metaContent('name', 'description') ||
    metaContent('name', 'twitter:description');
  const rawImage =
    metaContent('property', 'og:image') ||
    metaContent('name', 'twitter:image') ||
    metaContent('name', 'twitter:image:src');
  const siteName = metaContent('property', 'og:site_name');

  return {
    title: (ogTitle || titleTag).slice(0, 180),
    description: description.slice(0, 260),
    image: resolveMaybeRelativeUrl(rawImage, pageUrl),
    siteName: siteName.slice(0, 80),
  };
}

export const MARKDOWN_LINK_BUTTON_REGEX =
  /\[([^\[\]\n]{1,120})\]\(((?:https?:\/\/|www\.)[^\s)]+)\)$/;

export function normalizeSafeWebUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^www\./i.test(trimmed) ? `https://${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildLinkMentionAttrs(
  rawUrl: string,
  customLabel?: string | null
): {
  url: string;
  title: string;
  favicon: string;
  provider: EmbedProvider;
  metaFetched: boolean;
  customTitle: boolean;
} | null {
  const safeUrl = normalizeSafeWebUrl(rawUrl);
  if (!safeUrl) return null;
  const target = parseEmbedTarget(safeUrl);
  const trimmedLabel = typeof customLabel === 'string' ? customLabel.trim() : '';
  const isDistinctCustomLabel =
    Boolean(trimmedLabel) &&
    trimmedLabel !== rawUrl.trim() &&
    trimmedLabel !== safeUrl &&
    !/^(?:https?:\/\/|www\.)/i.test(trimmedLabel);

  return {
    url: safeUrl,
    title: isDistinctCustomLabel ? trimmedLabel.slice(0, 120) : target.defaultTitle,
    favicon: target.faviconUrl,
    provider: target.provider,
    metaFetched: false,
    customTitle: isDistinctCustomLabel,
  };
}
