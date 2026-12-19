import React, { useEffect, useRef, useState } from 'react';
import { InputRule, Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import {
  ExternalLink,
  Trash2,
  Bookmark,
  Globe,
  PlayCircle,
  Music,
  Link2,
  FileCode2,
  AtSign,
  RefreshCw,
  Timer,
  Edit2,
  Check,
  X,
} from 'lucide-react';
import {
  LinkPreviewMetadata,
  MARKDOWN_LINK_BUTTON_REGEX,
  buildLinkMentionAttrs,
  parseEmbedTarget,
} from '../../utils/embedHelpers';
import { hubApi } from '../../services/hubApi';
import { useEditorSettings } from './EditorSettingsContext';
import { useEditorWorkspace } from './EditorWorkspaceContext';
import {
  dispatchInsertTimestampEvent,
  ensureYouTubeJsApiUrl,
  mediaPlayerRegistry,
} from '../../utils/timestampHelpers';

const previewCache = new Map<string, Promise<LinkPreviewMetadata | null>>();
const MAX_PREVIEW_CACHE = 80;

export function fetchLinkPreviewMetadata(url: string): Promise<LinkPreviewMetadata | null> {
  if (!url) return Promise.resolve(null);
  const cached = previewCache.get(url);
  if (cached) return cached;

  if (previewCache.size >= MAX_PREVIEW_CACHE) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey !== undefined) previewCache.delete(oldestKey);
  }

  const req = hubApi
    .getLinkPreview(url)
    .then((meta) => {
      if (!meta) previewCache.delete(url);
      return meta;
    })
    .catch(() => {
      previewCache.delete(url);
      return null;
    });

  previewCache.set(url, req);
  return req;
}

function embedStopEvent({ event }: { event: Event }): boolean {
  const target = event.target as HTMLElement | null;
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(
    target.closest('iframe, button, input, textarea, select, a, [data-embed-interactive="true"]')
  );
}

type WidthPreset = 'sm' | 'md' | 'full';

const EMBED_WIDTH_CLASS: Record<WidthPreset, string> = {
  sm: 'max-w-[460px] mx-auto',
  md: 'max-w-[680px] mx-auto',
  full: 'w-full',
};

const WIDTH_LABELS: Record<WidthPreset, string> = {
  sm: 'صغير',
  md: 'متوسط',
  full: 'كامل',
};

function nextWidthPreset(current: WidthPreset): WidthPreset {
  if (current === 'full') return 'md';
  if (current === 'md') return 'sm';
  return 'full';
}

const ProviderBadgeIcon: React.FC<{ provider?: string; favicon?: string; size?: number }> = ({
  provider,
  favicon,
  size = 15,
}) => {
  const [faviconBroken, setFaviconBroken] = useState(false);

  if (provider === 'youtube') {
    return (
      <span className="inline-flex items-center justify-center w-4 h-4 rounded-[4px] bg-red-600 text-white shrink-0">
        <PlayCircle size={11} className="fill-white text-red-600" />
      </span>
    );
  }
  if (provider === 'soundcloud' || provider === 'spotify') {
    return <Music size={size} className="text-amber-700 shrink-0" />;
  }
  if (provider === 'vimeo' || provider === 'dailymotion') {
    return <PlayCircle size={size} className="text-sky-600 shrink-0" />;
  }
  if (favicon && !faviconBroken) {
    return (
      <img
        src={favicon}
        alt=""
        width={size}
        height={size}
        onError={() => setFaviconBroken(true)}
        className="w-4 h-4 rounded-[3px] object-contain shrink-0"
      />
    );
  }
  return <Globe size={size} className="text-stone-500 shrink-0" />;
};

// ==========================================
// 1. EMBED BLOCK (YouTube / Vimeo / Audio / Web Iframe)
function updateNodeAttrsSilently(
  editor: any,
  getPos: (() => number | undefined) | undefined,
  attrs: Record<string, any>,
  fallbackUpdate: (patch: Record<string, any>) => void
) {
  if (!editor || editor.isDestroyed || !editor.isEditable) return;
  if (editor?.view && typeof getPos === 'function') {
    const pos = getPos();
    if (typeof pos === 'number') {
      const targetNode = editor.state.doc.nodeAt(pos);
      if (targetNode) {
        const tr = editor.state.tr
          .setNodeMarkup(pos, undefined, { ...targetNode.attrs, ...attrs })
          .setMeta('preserveUpdatedAt', true)
          .setMeta('addToHistory', false);
        editor.view.dispatch(tr);
        return;
      }
    }
  }
  fallbackUpdate(attrs);
}

// ==========================================
const EmbedBlockView: React.FC<any> = ({
  node,
  updateAttributes,
  deleteNode,
  selected,
  editor,
  getPos,
}) => {
  const editorSettings = useEditorSettings();
  const showSourceBar = editorSettings.showMediaSourceBar !== false;
  const rawUrl: string = node.attrs.url || '';
  const target = parseEmbedTarget(rawUrl);
  const embedUrl: string = node.attrs.embedUrl || target.embedUrl;
  const title: string = node.attrs.title || target.defaultTitle;
  const caption: string = node.attrs.caption || '';
  const provider: string = node.attrs.provider || target.provider;
  const kind: string = node.attrs.kind || target.kind;
  const widthPreset: WidthPreset =
    node.attrs.width === 'sm' || node.attrs.width === 'md' || node.attrs.width === 'full'
      ? node.attrs.width
      : editorSettings.defaultVideoWidth || 'full';
  const isEditable = editor?.isEditable !== false;
  const { paneId } = useEditorWorkspace();
  const isYouTube = provider === 'youtube';
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const frameWrapRef = useRef<HTMLDivElement>(null);
  const ytTimeRef = useRef<number>(0);
  const ytReadyRef = useRef<boolean>(false);
  const ytPlayerIdRef = useRef(`yt_${Math.random().toString(36).slice(2, 10)}`);
  const [ytSeekFallback, setYtSeekFallback] = useState<{ start: number; nonce: number } | null>(null);

  const effectiveEmbedUrl = isYouTube
    ? ensureYouTubeJsApiUrl(
        embedUrl,
        ytSeekFallback ? { startSeconds: ytSeekFallback.start, autoplay: true } : undefined
      )
    : embedUrl;

  useEffect(() => {
    if (!isYouTube) return;
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!data || typeof data !== 'object') return;
        if (data.event === 'onReady') {
          ytReadyRef.current = true;
        }
        if (data.event === 'infoDelivery' && data.info) {
          ytReadyRef.current = true;
          if (typeof data.info.currentTime === 'number' && Number.isFinite(data.info.currentTime)) {
            ytTimeRef.current = data.info.currentTime;
            mediaPlayerRegistry.markActive(ytPlayerIdRef.current);
          }
        }
      } catch {
        // Ignore non-JSON messages
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isYouTube]);

  useEffect(() => {
    if (!isYouTube || !rawUrl) return;
    return mediaPlayerRegistry.register({
      id: ytPlayerIdRef.current,
      paneId,
      src: rawUrl,
      kind: 'youtube',
      getCurrentTime: () => ytTimeRef.current,
      seekAndPlay: (seconds: number) => {
        ytTimeRef.current = seconds;
        const win = iframeRef.current?.contentWindow;
        if (win && ytReadyRef.current) {
          win.postMessage(
            JSON.stringify({ event: 'command', func: 'seekTo', args: [seconds, true] }),
            '*'
          );
          win.postMessage(
            JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
            '*'
          );
        } else {
          setYtSeekFallback({ start: seconds, nonce: Date.now() });
        }
      },
      getElement: () => frameWrapRef.current,
    });
  }, [isYouTube, paneId, rawUrl]);

  // Auto-fetch real title (e.g. YouTube video title) once if still using fallback title
  useEffect(() => {
    if (!rawUrl || node.attrs.metaFetched) return;
    let active = true;
    fetchLinkPreviewMetadata(rawUrl).then((meta) => {
      if (!active || !meta) return;
      updateNodeAttrsSilently(
        editor,
        getPos,
        {
          title: meta.title || target.defaultTitle,
          metaFetched: true,
        },
        updateAttributes
      );
    });
    return () => {
      active = false;
    };
  }, [rawUrl, node.attrs.metaFetched]);

  const convertToBookmark = () => {
    if (!editor || typeof getPos !== 'function') return;
    const pos = getPos();
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContentAt(pos, {
        type: 'bookmarkBlock',
        attrs: {
          url: rawUrl,
          title,
          description: '',
          image: target.thumbnailUrl || '',
          favicon: target.faviconUrl,
          siteName: target.providerLabel,
          provider: target.provider,
          caption,
          metaFetched: false,
        },
      })
      .run();
  };

  const convertToPlainUrl = () => {
    if (!editor || typeof getPos !== 'function') return;
    const pos = getPos();
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContentAt(pos, {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: rawUrl,
            marks: [{ type: 'link', attrs: { href: rawUrl } }],
          },
        ],
      })
      .run();
  };

  const isVideo = kind === 'video';
  const isAudio = kind === 'audio';

  return (
    <NodeViewWrapper
      as="div"
      data-testid="scholarly-embed-block"
      contentEditable={false}
      dir="rtl"
      className={`scholarly-media-block scholarly-embed-block my-5 ${EMBED_WIDTH_CLASS[widthPreset]} rounded-xl overflow-hidden border bg-[#FAF9F5] transition-colors select-none ${
        selected ? 'border-amber-500 ring-2 ring-amber-200/70' : 'border-stone-200/90 hover:border-stone-300'
      }`}
    >
      {/* Embed Frame Surface */}
      <div
        ref={frameWrapRef}
        data-embed-interactive="true"
        className={`relative w-full overflow-hidden ${
          isVideo ? 'aspect-video bg-stone-950' : isAudio ? 'h-[166px] bg-stone-100' : 'h-[420px] bg-white'
        }`}
      >
        {effectiveEmbedUrl ? (
          <iframe
            key={ytSeekFallback ? `yt-${ytSeekFallback.nonce}` : 'yt-base'}
            ref={iframeRef}
            src={effectiveEmbedUrl}
            title={title || 'محتوى مضمّن'}
            className="w-full h-full border-0 block"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
            allowFullScreen
            loading="lazy"
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => {
              if (!isYouTube || !iframeRef.current?.contentWindow) return;
              try {
                iframeRef.current.contentWindow.postMessage(
                  JSON.stringify({ event: 'listening', id: ytPlayerIdRef.current }),
                  '*'
                );
              } catch {
                // Ignore cross-origin load message errors
              }
            }}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-stone-400 text-xs font-sans">
            لا يوجد رابط صالح للتضمين
          </div>
        )}
      </div>

      {/* Header & Utility Actions Row */}
      <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap border-t border-stone-200/80">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <ProviderBadgeIcon provider={provider} favicon={target.faviconUrl} />
          <div className="min-w-0 flex-1">
            {isEditable ? (
              <input
                type="text"
                value={title}
                onChange={(e) => updateAttributes({ title: e.target.value })}
                placeholder="عنوان المحتوى المضمّن..."
                aria-label="عنوان المحتوى المضمّن"
                className="w-full bg-transparent text-xs font-bold text-stone-800 placeholder:text-stone-400 focus:outline-none focus:bg-white focus:px-1.5 focus:py-0.5 focus:rounded font-sans truncate"
              />
            ) : (
              <div className="text-xs font-bold text-stone-800 truncate font-sans">{title}</div>
            )}
            <div className="text-[10.5px] text-stone-500 font-sans truncate flex items-center gap-1.5">
              <span>{target.providerLabel}</span>
              <span aria-hidden="true">·</span>
              <span dir="ltr" className="truncate font-mono text-[10px]">
                {target.hostname}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0" data-embed-interactive="true">
          {isEditable && isYouTube && (
            <button
              type="button"
              data-testid="youtube-insert-timestamp-btn"
              onClick={() => {
                mediaPlayerRegistry.markActive(ytPlayerIdRef.current);
                dispatchInsertTimestampEvent({
                  paneId,
                  seconds: ytTimeRef.current,
                  mediaSrc: rawUrl,
                });
              }}
              title="إدراج طابع زمني لهذا المقطع في المحرر (Ctrl+M)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200/80 text-amber-800 text-[11px] font-bold transition-colors cursor-pointer"
            >
              <Timer size={12} />
              <span className="hidden sm:inline">إدراج طابع زمني</span>
            </button>
          )}
          {isEditable && (
            <>
              <button
                type="button"
                onClick={() => updateAttributes({ width: nextWidthPreset(widthPreset) })}
                title="تغيير عرض الإطار المضمّن"
                aria-label={`عرض التضمين: ${WIDTH_LABELS[widthPreset]}`}
                className="px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-100 text-stone-600 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                {WIDTH_LABELS[widthPreset]}
              </button>
              <button
                type="button"
                onClick={convertToBookmark}
                title="تحويل إلى بطاقة مرجعية (Bookmark)"
                aria-label="تحويل إلى بطاقة مرجعية"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-stone-600 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <Bookmark size={11} className="text-amber-700" />
                <span className="hidden sm:inline">بطاقة</span>
              </button>
              <button
                type="button"
                onClick={convertToPlainUrl}
                title="تحويل إلى رابط نصي عادي (URL)"
                aria-label="تحويل إلى رابط نصي"
                className="p-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-100 text-stone-500 hover:text-stone-800 transition-colors cursor-pointer"
              >
                <Link2 size={12} />
              </button>
            </>
          )}
          <a
            href={rawUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="فتح الرابط الأصلي في نافذة جديدة"
            aria-label="فتح الرابط الأصلي"
            className="p-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-100 text-stone-500 hover:text-stone-900 transition-colors"
          >
            <ExternalLink size={12} />
          </a>
          {isEditable && (
            <button
              type="button"
              onClick={() => deleteNode()}
              title="حذف التضمين"
              aria-label="حذف التضمين"
              className="p-1.5 rounded-lg text-stone-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Optional Small Grey Source / Caption Strip Underneath */}
      {showSourceBar && (isEditable || caption) && (
        <div
          className="px-3.5 py-1.5 bg-stone-100/80 border-t border-stone-200/70"
          data-embed-interactive="true"
        >
          {isEditable ? (
            <input
              type="text"
              value={caption}
              onChange={(e) => updateAttributes({ caption: e.target.value })}
              placeholder="المصدر أو ملاحظة صغيرة حول المقطع المضمّن..."
              aria-label="مصدر أو تعليق التضمين"
              className="w-full bg-transparent text-[11.5px] text-stone-500 placeholder:text-stone-400/90 focus:text-stone-700 focus:outline-none font-sans"
            />
          ) : (
            <div className="text-[11.5px] text-stone-500 font-sans">{caption}</div>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
};

// ==========================================
// 2. BOOKMARK BLOCK (Notion-Style Rich Web Bookmark Card)
// ==========================================
const BookmarkBlockView: React.FC<any> = ({
  node,
  updateAttributes,
  deleteNode,
  selected,
  editor,
  getPos,
}) => {
  const editorSettings = useEditorSettings();
  const showSourceBar = editorSettings.showMediaSourceBar !== false;
  const [thumbBroken, setThumbBroken] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const rawUrl: string = node.attrs.url || '';
  const target = parseEmbedTarget(rawUrl);
  const title: string = node.attrs.title || target.defaultTitle;
  const description: string = node.attrs.description || '';
  const image: string = node.attrs.image || target.thumbnailUrl || '';
  const favicon: string = node.attrs.favicon || target.faviconUrl || '';
  const siteName: string = node.attrs.siteName || target.providerLabel;
  const provider: string = node.attrs.provider || target.provider;
  const caption: string = node.attrs.caption || '';
  const isEditable = editor?.isEditable !== false;

  useEffect(() => {
    setThumbBroken(false);
  }, [image]);

  useEffect(() => {
    if (!rawUrl || node.attrs.metaFetched) return;
    let active = true;
    fetchLinkPreviewMetadata(rawUrl).then((meta) => {
      if (!active || !meta) return;
      updateNodeAttrsSilently(
        editor,
        getPos,
        {
          title: meta.title || target.defaultTitle,
          description: meta.description || '',
          image: meta.image || target.thumbnailUrl || '',
          favicon: meta.favicon || target.faviconUrl,
          siteName: meta.siteName || target.providerLabel,
          provider: meta.provider || target.provider,
          metaFetched: true,
        },
        updateAttributes
      );
    });
    return () => {
      active = false;
    };
  }, [rawUrl, node.attrs.metaFetched]);

  const handleRefreshPreview = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!rawUrl || refreshing) return;
    setRefreshing(true);
    previewCache.delete(rawUrl);
    const meta = await fetchLinkPreviewMetadata(rawUrl);
    if (meta) {
      updateAttributes({
        title: meta.title || title,
        description: meta.description || description,
        image: meta.image || image,
        favicon: meta.favicon || favicon,
        siteName: meta.siteName || siteName,
        metaFetched: true,
      });
    }
    setRefreshing(false);
  };

  const convertToEmbed = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editor || typeof getPos !== 'function') return;
    const pos = getPos();
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContentAt(pos, {
        type: 'embedBlock',
        attrs: {
          url: rawUrl,
          embedUrl: target.embedUrl,
          title,
          provider: target.provider,
          kind: target.kind,
          caption,
          width: editorSettings.defaultVideoWidth || 'full',
          metaFetched: Boolean(node.attrs.metaFetched),
        },
      })
      .run();
  };

  const convertToMention = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editor || typeof getPos !== 'function') return;
    const pos = getPos();
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContentAt(pos, {
        type: 'paragraph',
        content: [
          {
            type: 'linkMention',
            attrs: {
              url: rawUrl,
              title,
              favicon,
              provider: target.provider,
              metaFetched: Boolean(node.attrs.metaFetched),
            },
          },
          { type: 'text', text: ' ' },
        ],
      })
      .run();
  };

  const convertToUrl = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editor || typeof getPos !== 'function') return;
    const pos = getPos();
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContentAt(pos, {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: rawUrl,
            marks: [{ type: 'link', attrs: { href: rawUrl } }],
          },
        ],
      })
      .run();
  };

  return (
    <NodeViewWrapper
      as="div"
      data-testid="scholarly-bookmark-block"
      contentEditable={false}
      dir="rtl"
      className={`scholarly-media-block scholarly-bookmark-block group relative my-4 rounded-xl overflow-hidden border bg-white transition-all select-none ${
        selected
          ? 'border-amber-500 ring-2 ring-amber-200/70 shadow-sm'
          : 'border-stone-200/95 hover:border-stone-300 hover:shadow-xs'
      }`}
    >
      {/* Quiet hover / selected action bar */}
      {isEditable && (
        <div
          data-embed-interactive="true"
          className={`absolute top-2 left-2 z-10 flex items-center gap-1 rounded-lg bg-stone-900/80 backdrop-blur-xs px-1.5 py-1 text-white transition-opacity ${
            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={convertToEmbed}
            title="تحويل إلى تضمين مباشر (Embed)"
            aria-label="تحويل إلى تضمين مباشر"
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-white/15 text-[10.5px] font-sans font-semibold cursor-pointer"
          >
            <FileCode2 size={11} />
            <span>تضمين</span>
          </button>
          <button
            type="button"
            onClick={convertToMention}
            title="تحويل إلى إشارة مصغّرة (Mention)"
            aria-label="تحويل إلى إشارة مصغّرة"
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-white/15 text-[10.5px] font-sans font-semibold cursor-pointer"
          >
            <AtSign size={11} />
            <span>إشارة</span>
          </button>
          <button
            type="button"
            onClick={convertToUrl}
            title="تحويل إلى رابط نصي عادي (URL)"
            aria-label="تحويل إلى رابط نصي"
            className="p-1 rounded hover:bg-white/15 cursor-pointer"
          >
            <Link2 size={11} />
          </button>
          <button
            type="button"
            onClick={handleRefreshPreview}
            title="تحديث بيانات المعاينة"
            aria-label="تحديث بيانات المعاينة"
            className="p-1 rounded hover:bg-white/15 cursor-pointer"
          >
            <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              deleteNode();
            }}
            title="حذف البطاقة المرجعية"
            aria-label="حذف البطاقة المرجعية"
            className="p-1 rounded text-rose-300 hover:text-white hover:bg-rose-600/80 cursor-pointer"
          >
            <Trash2 size={11} />
          </button>
        </div>
      )}

      {/* Notion-style Two-Column Horizontal Bookmark Body */}
      <a
        href={rawUrl}
        target="_blank"
        rel="noopener noreferrer"
        data-embed-interactive="true"
        className="flex flex-col sm:flex-row items-stretch justify-between text-right no-underline hover:bg-stone-50/70 transition-colors"
      >
        <div className="flex-1 min-w-0 p-3.5 sm:p-4 flex flex-col justify-between gap-2">
          <div className="space-y-1">
            <div className="text-[14px] font-bold text-stone-900 leading-snug line-clamp-2 font-sans">
              {title}
            </div>
            {description && (
              <p className="text-[12px] text-stone-500 leading-relaxed line-clamp-2 font-sans m-0">
                {description}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-stone-500 font-sans pt-1 min-w-0">
            <ProviderBadgeIcon provider={provider} favicon={favicon} size={14} />
            <span className="font-semibold text-stone-600 shrink-0">{siteName}</span>
            <span aria-hidden="true" className="text-stone-300">
              ·
            </span>
            <span dir="ltr" className="truncate font-mono text-[10.5px] text-stone-400">
              {rawUrl}
            </span>
          </div>
        </div>

        {image && !thumbBroken && (
          <div className="sm:w-52 sm:min-h-[112px] max-h-44 sm:max-h-36 bg-stone-100 border-t sm:border-t-0 sm:border-r border-stone-200/80 shrink-0 overflow-hidden flex items-center justify-center">
            <img
              src={image}
              alt={title}
              referrerPolicy="no-referrer"
              onError={() => setThumbBroken(true)}
              className="w-full h-full object-cover"
            />
          </div>
        )}
      </a>

      {/* Optional Small Grey Source / Note Strip Underneath */}
      {showSourceBar && (isEditable || caption) && (
        <div
          className="px-3.5 py-1.5 bg-stone-100/80 border-t border-stone-200/70"
          data-embed-interactive="true"
        >
          {isEditable ? (
            <input
              type="text"
              value={caption}
              onChange={(e) => updateAttributes({ caption: e.target.value })}
              placeholder="ملاحظة أو تعليق صغير حول المرجع..."
              aria-label="ملاحظة حول البطاقة المرجعية"
              className="w-full bg-transparent text-[11.5px] text-stone-500 placeholder:text-stone-400/90 focus:text-stone-700 focus:outline-none font-sans"
            />
          ) : (
            <div className="text-[11.5px] text-stone-500 font-sans">{caption}</div>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
};

// ==========================================
// 3. LINK MENTION (Notion-Style Inline Link Mention Chip)
// ==========================================
const LinkMentionView: React.FC<any> = ({
  node,
  updateAttributes,
  deleteNode,
  selected,
  editor,
  getPos,
}) => {
  const rawUrl: string = node.attrs.url || '';
  const target = parseEmbedTarget(rawUrl);
  const title: string = node.attrs.title || target.defaultTitle;
  const favicon: string = node.attrs.favicon || target.faviconUrl || '';
  const provider: string = node.attrs.provider || target.provider;
  const hasCustomTitle = Boolean(node.attrs.customTitle);
  const isEditable = editor?.isEditable !== false;
  const editorSettings = useEditorSettings();
  const [isRenaming, setIsRenaming] = useState(false);
  const [draftLabel, setDraftLabel] = useState(title);

  useEffect(() => {
    setDraftLabel(title);
  }, [title]);

  useEffect(() => {
    if (!rawUrl || node.attrs.metaFetched) return;
    let active = true;
    fetchLinkPreviewMetadata(rawUrl).then((meta) => {
      if (!active || !meta) return;
      updateNodeAttrsSilently(
        editor,
        getPos,
        {
          ...(hasCustomTitle ? {} : { title: meta.title || target.defaultTitle }),
          favicon: meta.favicon || target.faviconUrl,
          provider: meta.provider || target.provider,
          metaFetched: true,
        },
        updateAttributes
      );
    });
    return () => {
      active = false;
    };
  }, [rawUrl, node.attrs.metaFetched, hasCustomTitle]);

  const handleSaveRename = () => {
    const clean = draftLabel.trim();
    if (clean) {
      updateAttributes({ title: clean.slice(0, 120), customTitle: true });
    }
    setIsRenaming(false);
  };

  const convertToBookmark = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editor || typeof getPos !== 'function') return;
    const pos = getPos();
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContent([
        {
          type: 'bookmarkBlock',
          attrs: {
            url: rawUrl,
            title,
            image: target.thumbnailUrl || '',
            favicon,
            siteName: target.providerLabel,
            provider: target.provider,
            metaFetched: false,
          },
        },
        { type: 'paragraph' },
      ])
      .run();
  };

  const convertToEmbed = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editor || typeof getPos !== 'function') return;
    const pos = getPos();
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContent([
        {
          type: 'embedBlock',
          attrs: {
            url: rawUrl,
            embedUrl: target.embedUrl,
            title,
            provider: target.provider,
            kind: target.kind,
            width: editorSettings.defaultVideoWidth || 'full',
            metaFetched: Boolean(node.attrs.metaFetched),
          },
        },
        { type: 'paragraph' },
      ])
      .run();
  };

  return (
    <NodeViewWrapper
      as="span"
      data-testid="scholarly-link-mention"
      contentEditable={false}
      className="inline-flex items-center align-baseline mx-0.5 select-none group/mention relative"
    >
      {isRenaming ? (
        <span
          data-embed-interactive="true"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-amber-400 bg-white text-xs shadow-xs"
        >
          <input
            type="text"
            value={draftLabel}
            onChange={(e) => setDraftLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                handleSaveRename();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setDraftLabel(title);
                setIsRenaming(false);
              }
            }}
            placeholder="عنوان الزر..."
            autoFocus
            className="w-32 px-1 py-0.5 text-[11px] font-sans text-stone-900 bg-stone-50 border border-stone-200 rounded focus:outline-none focus:border-amber-600"
          />
          <button
            type="button"
            onClick={handleSaveRename}
            title="حفظ"
            className="p-0.5 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
          >
            <Check size={11} />
          </button>
          <button
            type="button"
            onClick={() => {
              setDraftLabel(title);
              setIsRenaming(false);
            }}
            title="إلغاء"
            className="p-0.5 text-stone-400 hover:text-stone-700 rounded cursor-pointer"
          >
            <X size={11} />
          </button>
        </span>
      ) : (
        <a
          href={rawUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-embed-interactive="true"
          title={`${title} — ${rawUrl}`}
          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[0.84em] leading-snug font-sans font-medium no-underline transition-colors max-w-[340px] ${
            selected
              ? 'bg-amber-100/90 border-amber-400 text-amber-950 ring-1 ring-amber-300'
              : 'bg-stone-100/90 hover:bg-amber-50/90 border-stone-200/90 hover:border-amber-300 text-stone-800'
          }`}
        >
          <ProviderBadgeIcon provider={provider} favicon={favicon} size={13} />
          <span className="truncate">{title}</span>
          <ExternalLink size={10} className="text-stone-400 shrink-0" />
        </a>
      )}

      {/* Quiet inline switch controls on hover/select */}
      {isEditable && !isRenaming && (
        <span
          data-embed-interactive="true"
          className={`inline-flex items-center gap-0.5 mr-1 px-1 py-0.5 rounded-md bg-stone-800 text-white text-[10px] transition-opacity ${
            selected ? 'opacity-100' : 'opacity-0 group-hover/mention:opacity-100'
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDraftLabel(title);
              setIsRenaming(true);
            }}
            title="تعديل عنوان الزر"
            aria-label="تعديل عنوان الزر"
            className="p-0.5 hover:bg-white/20 rounded cursor-pointer"
          >
            <Edit2 size={10} />
          </button>
          <button
            type="button"
            onClick={convertToEmbed}
            title="تحويل إلى تضمين"
            aria-label="تحويل الإشارة إلى تضمين"
            className="p-0.5 hover:bg-white/20 rounded cursor-pointer"
          >
            <FileCode2 size={10} />
          </button>
          <button
            type="button"
            onClick={convertToBookmark}
            title="تحويل إلى بطاقة مرجعية"
            aria-label="تحويل الإشارة إلى بطاقة مرجعية"
            className="p-0.5 hover:bg-white/20 rounded cursor-pointer"
          >
            <Bookmark size={10} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              deleteNode();
            }}
            title="إزالة الإشارة"
            aria-label="إزالة الإشارة"
            className="p-0.5 text-rose-300 hover:bg-rose-600/80 rounded cursor-pointer"
          >
            <Trash2 size={10} />
          </button>
        </span>
      )}
    </NodeViewWrapper>
  );
};

// ==========================================
// TipTap Node Definitions
// ==========================================

export const EmbedBlock = Node.create({
  name: 'embedBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      url: { default: '' },
      embedUrl: {
        default: '',
        parseHTML: (el) => (el as HTMLElement).getAttribute('data-embed-url') || (el as HTMLElement).getAttribute('embedurl') || '',
        renderHTML: (attrs) => ({ 'data-embed-url': attrs.embedUrl || '' }),
      },
      title: { default: '' },
      provider: { default: 'web' },
      kind: { default: 'web' },
      caption: { default: '' },
      width: { default: 'full' },
      metaFetched: {
        default: false,
        parseHTML: (el) => ((el as HTMLElement).getAttribute('data-meta-fetched') || (el as HTMLElement).getAttribute('metafetched')) === 'true',
        renderHTML: (attrs) => ({ 'data-meta-fetched': String(Boolean(attrs.metaFetched)) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-scholarly-embed="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-scholarly-embed': 'true' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(EmbedBlockView, {
      stopEvent: embedStopEvent,
      ignoreMutation: () => true,
    });
  },
});

export const BookmarkBlock = Node.create({
  name: 'bookmarkBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      url: { default: '' },
      title: { default: '' },
      description: { default: '' },
      image: { default: '' },
      favicon: { default: '' },
      siteName: {
        default: '',
        parseHTML: (el) => (el as HTMLElement).getAttribute('data-site-name') || (el as HTMLElement).getAttribute('sitename') || '',
        renderHTML: (attrs) => ({ 'data-site-name': attrs.siteName || '' }),
      },
      provider: { default: 'web' },
      caption: { default: '' },
      metaFetched: {
        default: false,
        parseHTML: (el) => ((el as HTMLElement).getAttribute('data-meta-fetched') || (el as HTMLElement).getAttribute('metafetched')) === 'true',
        renderHTML: (attrs) => ({ 'data-meta-fetched': String(Boolean(attrs.metaFetched)) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-scholarly-bookmark="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-scholarly-bookmark': 'true' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(BookmarkBlockView, {
      stopEvent: embedStopEvent,
      ignoreMutation: () => true,
    });
  },
});

export const LinkMention = Node.create({
  name: 'linkMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      url: { default: '' },
      title: { default: '' },
      favicon: { default: '' },
      provider: { default: 'web' },
      customTitle: {
        default: false,
        parseHTML: (el) => ((el as HTMLElement).getAttribute('data-custom-title') || (el as HTMLElement).getAttribute('customtitle')) === 'true',
        renderHTML: (attrs) => ({ 'data-custom-title': String(Boolean(attrs.customTitle)) }),
      },
      metaFetched: {
        default: false,
        parseHTML: (el) => ((el as HTMLElement).getAttribute('data-meta-fetched') || (el as HTMLElement).getAttribute('metafetched')) === 'true',
        renderHTML: (attrs) => ({ 'data-meta-fetched': String(Boolean(attrs.metaFetched)) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-scholarly-mention="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-scholarly-mention': 'true' })];
  },

  addInputRules() {
    return [
      new InputRule({
        find: MARKDOWN_LINK_BUTTON_REGEX,
        handler: ({ state, range, match }) => {
          const label = match[1];
          const rawUrl = match[2];
          const attrs = buildLinkMentionAttrs(rawUrl, label);
          if (!attrs) return;
          const mentionNode = this.type.create(attrs);
          const spaceNode = state.schema.text(' ');
          state.tr.replaceWith(range.from, range.to, [mentionNode, spaceNode]);
        },
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LinkMentionView, {
      stopEvent: embedStopEvent,
      ignoreMutation: () => true,
    });
  },
});
