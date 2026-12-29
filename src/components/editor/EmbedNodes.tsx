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
  ChevronDown,
  ChevronUp,
  MessageSquareText,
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
  buildYouTubeUrlWithTimestamp,
  dispatchInsertTimestampEvent,
  ensureYouTubeJsApiUrl,
  mediaPlayerRegistry,
} from '../../utils/timestampHelpers';
import { fileApi } from '../../services/fileApi';
import {
  MediaTimestampNotesTray,
  normalizeMediaTimestampNotes,
} from './MediaTimestampNotesTray';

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
      <span className="inline-flex items-center justify-center w-4 h-4 rounded-[4px] bg-[#9E3A33] text-[#FFFBF4] shrink-0 shadow-2xs">
        <PlayCircle size={11} className="fill-[#FFFBF4] text-[#9E3A33]" />
      </span>
    );
  }
  if (provider === 'soundcloud' || provider === 'spotify') {
    return <Music size={size} className="text-[#8A4A1F] shrink-0" />;
  }
  if (provider === 'vimeo' || provider === 'dailymotion') {
    return <PlayCircle size={size} className="text-[#3D6A8A] shrink-0" />;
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
  return <Globe size={size} className="text-[#7A6A57] shrink-0" />;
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
  const [showCommentsTray, setShowCommentsTray] = useState(false);
  const [revealCommentRequest, setRevealCommentRequest] = useState<{
    id: string;
    nonce: number;
  } | null>(null);
  const collapsed = Boolean(node.attrs.collapsed);
  const timestampNotes = normalizeMediaTimestampNotes(node.attrs.bookmarks);

  // Auto-open comments tray & reveal exact comment when jumped to from a [[ link
  useEffect(() => {
    const onReveal = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ commentId?: string; mediaUrl?: string; nonce?: number }>
      ).detail;
      if (!detail?.commentId) return;
      const hit = timestampNotes.find((n) => n.id === detail.commentId);
      if (!hit) return;
      setShowCommentsTray(true);
      setRevealCommentRequest({ id: hit.id, nonce: detail.nonce || Date.now() });
    };
    window.addEventListener('aljami:reveal-media-comment', onReveal);
    return () => window.removeEventListener('aljami:reveal-media-comment', onReveal);
  }, [timestampNotes]);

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
      title,
      kind: 'youtube',
      getCurrentTime: () => ytTimeRef.current,
      expand: () => updateAttributes({ collapsed: false }),
      seekAndPlay: (seconds: number) => {
        ytTimeRef.current = seconds;
        const win = iframeRef.current?.contentWindow;
        if (win && ytReadyRef.current && !collapsed) {
          win.postMessage(
            JSON.stringify({ event: 'command', func: 'seekTo', args: [seconds, true] }),
            '*'
          );
          win.postMessage(
            JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
            '*'
          );
        } else {
          if (collapsed) updateAttributes({ collapsed: false });
          setYtSeekFallback({ start: seconds, nonce: Date.now() });
        }
      },
      getElement: () => frameWrapRef.current,
    });
  }, [isYouTube, paneId, rawUrl, title, collapsed]);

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
          collapsed,
          bookmarks: timestampNotes,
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
      data-selected={selected ? 'true' : undefined}
      contentEditable={false}
      dir="rtl"
      className={`scholarly-media-block scholarly-embed-block my-5 ${EMBED_WIDTH_CLASS[widthPreset]} rounded-2xl overflow-hidden select-none`}
    >
      {/* Embed Frame Surface (hidden cleanly when folded / مطوية) */}
      {!collapsed && (
        <div
          ref={frameWrapRef}
          data-embed-interactive="true"
          className={`relative w-full overflow-hidden ${
            isVideo ? 'aspect-video bg-[#1E1813]' : isAudio ? 'h-[166px] bg-[#EFE7D9]/70' : 'h-[420px] bg-[#FDFBF6]'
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
      )}
      {collapsed && <div ref={frameWrapRef} className="hidden" />}

      {/* Header & Utility Actions Row */}
      <div className="scholarly-media-bar px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap border-t">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {isYouTube ? (
            <button
              type="button"
              data-embed-interactive="true"
              data-testid="embed-comments-icon-toggle"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setShowCommentsTray((v) => !v);
              }}
              title={showCommentsTray ? 'إخفاء التعليقات فقط' : 'إظهار التعليقات فقط (دون فتح الفيديو)'}
              aria-label={showCommentsTray ? 'إخفاء التعليقات' : 'إظهار التعليقات'}
              aria-expanded={showCommentsTray}
              className={`inline-flex items-center justify-center rounded-[5px] p-0.5 shrink-0 cursor-pointer transition-all hover:scale-110 ${
                showCommentsTray ? 'ring-2 ring-[#C9A46B]/70 bg-[#F3E5CA]/80' : 'hover:bg-[#EFE2C8]/70'
              }`}
            >
              <ProviderBadgeIcon provider={provider} favicon={target.faviconUrl} />
            </button>
          ) : (
            <ProviderBadgeIcon provider={provider} favicon={target.faviconUrl} />
          )}
          <div className="min-w-0 flex-1">
            {isEditable ? (
              <input
                type="text"
                value={title}
                onChange={(e) => updateAttributes({ title: e.target.value })}
                placeholder="عنوان المحتوى المضمّن..."
                aria-label="عنوان المحتوى المضمّن"
                className="w-full bg-transparent text-xs font-bold text-[#2E241B] placeholder:text-[#8E7D68] focus:outline-none focus:bg-[#FDFBF6]/90 focus:px-1.5 focus:py-0.5 focus:rounded-md font-sans truncate"
              />
            ) : (
              <div className="text-xs font-bold text-[#2E241B] truncate font-sans">{title}</div>
            )}
            <div className="text-[10.5px] text-[#7A6854] font-sans truncate flex items-center gap-1.5">
              <span>{target.providerLabel}</span>
              <span aria-hidden="true" className="text-[#C4B49A]">·</span>
              <span dir="ltr" className="truncate font-mono text-[10px]">
                {target.hostname}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0" data-embed-interactive="true">
          <button
            type="button"
            data-testid="embed-fold-toggle-btn"
            onClick={() => updateAttributes({ collapsed: !collapsed })}
            title={collapsed ? 'توسيع الفيديو' : 'طي الفيديو لتوفير المساحة'}
            aria-label={collapsed ? 'توسيع الفيديو' : 'طي الفيديو'}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
              collapsed
                ? 'bg-[#8A4A1F] border-[#763E18] text-[#FFFBF4] hover:bg-[#733C17]'
                : 'bg-[#FDF9F1]/80 border-[#D8CBB4]/85 hover:bg-[#F1E7D5] text-[#574534]'
            }`}
          >
            {collapsed ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
            <span>{collapsed ? 'توسيع' : 'طي'}</span>
          </button>
          {isYouTube && (
            <button
              type="button"
              onClick={() => setShowCommentsTray((v) => !v)}
              title="التعليقات والطوابع الزمنية لهذا الفيديو"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                showCommentsTray || timestampNotes.length > 0
                  ? 'bg-[#F3E5CA]/90 border-[#CFAF7A] text-[#7A4416] hover:bg-[#EBD9B7]'
                  : 'bg-[#FDF9F1]/80 border-[#D8CBB4]/85 text-[#5E4D3B] hover:bg-[#F1E7D5]'
              }`}
            >
              <MessageSquareText size={12} />
              <span className="font-mono text-[10.5px]">{timestampNotes.length}</span>
              {timestampNotes.some((n) => n.edgeBookmark) && (
                <span className="inline-flex items-center -space-x-1 mr-0.5">
                  {timestampNotes
                    .filter((n) => n.edgeBookmark)
                    .slice(0, 3)
                    .map((n) => (
                      <span
                        key={n.id}
                        title={n.edgeBookmark?.label || 'تعليق معلّم'}
                        className="w-2 h-2 rounded-full border border-[#FDF9F1]"
                        style={{ backgroundColor: n.edgeBookmark!.color }}
                      />
                    ))}
                </span>
              )}
            </button>
          )}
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
                  mediaTitle: title,
                });
              }}
              title="إدراج طابع زمني لهذا المقطع في المحرر (Ctrl+M)"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F5EBD6]/85 hover:bg-[#ECE0C4] border border-[#D4B98A]/85 text-[#7A4416] text-[11px] font-bold transition-colors cursor-pointer"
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
                className="px-2 py-1 rounded-lg border border-[#D8CBB4]/85 bg-[#FDF9F1]/80 hover:bg-[#F1E7D5] text-[#5E4D3B] text-[11px] font-semibold transition-colors cursor-pointer"
              >
                {WIDTH_LABELS[widthPreset]}
              </button>
              <button
                type="button"
                onClick={convertToBookmark}
                title="تحويل إلى بطاقة مرجعية (Bookmark)"
                aria-label="تحويل إلى بطاقة مرجعية"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#D8CBB4]/85 bg-[#FDF9F1]/80 hover:bg-[#F3E5CA]/80 hover:border-[#CFAF7A] text-[#5E4D3B] text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <Bookmark size={11} className="text-[#8A4A1F]" />
                <span className="hidden sm:inline">بطاقة</span>
              </button>
              <button
                type="button"
                onClick={convertToPlainUrl}
                title="تحويل إلى رابط نصي عادي (URL)"
                aria-label="تحويل إلى رابط نصي"
                className="p-1.5 rounded-lg border border-[#D8CBB4]/85 bg-[#FDF9F1]/80 hover:bg-[#F1E7D5] text-[#6B5A47] hover:text-[#2E241B] transition-colors cursor-pointer"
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
            className="p-1.5 rounded-lg border border-[#D8CBB4]/85 bg-[#FDF9F1]/80 hover:bg-[#F1E7D5] text-[#6B5A47] hover:text-[#2E241B] transition-colors"
          >
            <ExternalLink size={12} />
          </a>
          {isEditable && (
            <button
              type="button"
              onClick={() => deleteNode()}
              title="حذف التضمين"
              aria-label="حذف التضمين"
              className="p-1.5 rounded-lg text-[#96836E] hover:text-[#8E3535] hover:bg-[#F4E3E0]/80 transition-colors cursor-pointer"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Timestamp Comments Tray (YouTube Embed) */}
      {isYouTube && showCommentsTray && (
        <MediaTimestampNotesTray
          notes={timestampNotes}
          isEditable={isEditable}
          mediaTitle={title}
          externalUrl={rawUrl}
          revealCommentRequest={revealCommentRequest}
          getCurrentTime={() => ytTimeRef.current}
          onChangeNotes={(next) => updateAttributes({ bookmarks: next })}
          onOpenInBrowser={(sec) => {
            const ytUrl = buildYouTubeUrlWithTimestamp(rawUrl, sec) || rawUrl;
            void fileApi.openExternalUrl(ytUrl);
          }}
          onJumpToTime={(sec) => {
            ytTimeRef.current = sec;
            if (collapsed) updateAttributes({ collapsed: false });
            const win = iframeRef.current?.contentWindow;
            if (win && ytReadyRef.current && !collapsed) {
              win.postMessage(
                JSON.stringify({ event: 'command', func: 'seekTo', args: [sec, true] }),
                '*'
              );
              win.postMessage(
                JSON.stringify({ event: 'command', func: 'playVideo', args: [] }),
                '*'
              );
            } else {
              setYtSeekFallback({ start: sec, nonce: Date.now() });
            }
          }}
          onInsertInlineChip={(sec, label, extra) => {
            dispatchInsertTimestampEvent({
              paneId,
              seconds: sec,
              endTime: extra?.endTime,
              mediaSrc: rawUrl,
              mediaTitle: title,
              sourceNodePos: typeof getPos === 'function' ? getPos() : undefined,
              comment: label,
              commentTitle: extra?.commentTitle,
              commentDoc: extra?.commentDoc,
              colorKey: extra?.colorKey,
              asToggle: extra?.asToggle,
            });
          }}
          onInsertBatch={(items) => {
            if (!items.length) return;
            dispatchInsertTimestampEvent({
              paneId,
              seconds: items[0].seconds,
              mediaSrc: rawUrl,
              mediaTitle: title,
              sourceNodePos: typeof getPos === 'function' ? getPos() : undefined,
              batch: items.map((it) => ({
                seconds: it.seconds,
                endTime: it.endTime,
                comment: it.commentBody,
                commentTitle: it.commentTitle,
                commentDoc: it.commentDoc,
                colorKey: it.colorKey,
                asToggle: it.asToggle,
              })),
            });
          }}
        />
      )}

      {/* Optional Small Warm Source / Caption Strip Underneath */}
      {!collapsed && showSourceBar && (isEditable || caption) && (
        <div
          className="scholarly-media-strip px-3.5 py-1.5 border-t"
          data-embed-interactive="true"
        >
          {isEditable ? (
            <input
              type="text"
              value={caption}
              onChange={(e) => updateAttributes({ caption: e.target.value })}
              placeholder="المصدر أو ملاحظة صغيرة حول المقطع المضمّن..."
              aria-label="مصدر أو تعليق التضمين"
              className="w-full bg-transparent text-[11.5px] text-[#665441] placeholder:text-[#96826C]/90 focus:text-[#2E241B] focus:outline-none font-sans"
            />
          ) : (
            <div className="text-[11.5px] text-[#665441] font-sans">{caption}</div>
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
  const { paneId } = useEditorWorkspace();
  const showSourceBar = editorSettings.showMediaSourceBar !== false;
  const [thumbBroken, setThumbBroken] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [showCommentsTray, setShowCommentsTray] = useState(false);
  const [revealCommentRequest, setRevealCommentRequest] = useState<{
    id: string;
    nonce: number;
  } | null>(null);

  const rawUrl: string = node.attrs.url || '';
  const target = parseEmbedTarget(rawUrl);
  const title: string = node.attrs.title || target.defaultTitle;
  const description: string = node.attrs.description || '';
  const image: string = node.attrs.image || target.thumbnailUrl || '';
  const favicon: string = node.attrs.favicon || target.faviconUrl || '';
  const siteName: string = node.attrs.siteName || target.providerLabel;
  const provider: string = node.attrs.provider || target.provider;
  const caption: string = node.attrs.caption || '';
  const collapsed = Boolean(node.attrs.collapsed);
  const timestampNotes = normalizeMediaTimestampNotes(node.attrs.bookmarks);
  const isYouTube = provider === 'youtube';
  const isEditable = editor?.isEditable !== false;

  // Auto-open comments tray & reveal exact comment when jumped to from a [[ link
  useEffect(() => {
    const onReveal = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ commentId?: string; mediaUrl?: string; nonce?: number }>
      ).detail;
      if (!detail?.commentId) return;
      const hit = timestampNotes.find((n) => n.id === detail.commentId);
      if (!hit) return;
      setShowCommentsTray(true);
      setRevealCommentRequest({ id: hit.id, nonce: detail.nonce || Date.now() });
    };
    window.addEventListener('aljami:reveal-media-comment', onReveal);
    return () => window.removeEventListener('aljami:reveal-media-comment', onReveal);
  }, [timestampNotes]);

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

  const convertToEmbedWithSeek = (seekSeconds?: number) => {
    if (!editor || typeof getPos !== 'function') return;
    const pos = getPos();
    const targetEmbedUrl =
      seekSeconds !== undefined && isYouTube
        ? ensureYouTubeJsApiUrl(target.embedUrl, { startSeconds: seekSeconds, autoplay: true })
        : target.embedUrl;
    editor
      .chain()
      .focus()
      .deleteRange({ from: pos, to: pos + node.nodeSize })
      .insertContentAt(pos, {
        type: 'embedBlock',
        attrs: {
          url: rawUrl,
          embedUrl: targetEmbedUrl,
          title,
          provider: target.provider,
          kind: target.kind,
          caption,
          collapsed: false,
          bookmarks: timestampNotes,
          width: editorSettings.defaultVideoWidth || 'full',
          metaFetched: Boolean(node.attrs.metaFetched),
        },
      })
      .run();
  };

  const convertToEmbed = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    convertToEmbedWithSeek();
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
      data-selected={selected ? 'true' : undefined}
      contentEditable={false}
      dir="rtl"
      className="scholarly-media-block scholarly-bookmark-block group relative my-4 rounded-2xl overflow-hidden select-none"
    >
      {/* Folded 1-line Compact Header Mode (saves huge vertical space when many videos are in one note) */}
      {collapsed ? (
        <div
          data-embed-interactive="true"
          className="scholarly-media-bar px-3.5 py-2.5 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {isYouTube ? (
              <button
                type="button"
                data-embed-interactive="true"
                data-testid="bookmark-comments-icon-toggle"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowCommentsTray((v) => !v);
                }}
                title={showCommentsTray ? 'إخفاء التعليقات فقط' : 'إظهار التعليقات فقط (دون فتح الفيديو)'}
                aria-label={showCommentsTray ? 'إخفاء التعليقات' : 'إظهار التعليقات'}
                aria-expanded={showCommentsTray}
                className={`inline-flex items-center justify-center rounded-[5px] p-0.5 shrink-0 cursor-pointer transition-all hover:scale-110 ${
                  showCommentsTray ? 'ring-2 ring-[#C9A46B]/70 bg-[#F3E5CA]/80' : 'hover:bg-[#EFE2C8]/70'
                }`}
              >
                <ProviderBadgeIcon provider={provider} favicon={favicon} size={14} />
              </button>
            ) : (
              <ProviderBadgeIcon provider={provider} favicon={favicon} size={14} />
            )}
            <span className="text-[12.5px] font-bold text-[#2E241B] truncate font-sans">{title}</span>
            {timestampNotes.length > 0 && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#F3E5CA]/85 border border-[#D4B98A]/85 text-[#7A4416] font-mono text-[10px] font-bold shrink-0">
                <span>{timestampNotes.length} تعليق</span>
                {timestampNotes.some((n) => n.edgeBookmark) && (
                  <span className="inline-flex items-center -space-x-1">
                    {timestampNotes
                      .filter((n) => n.edgeBookmark)
                      .slice(0, 3)
                      .map((n) => (
                        <span
                          key={n.id}
                          title={n.edgeBookmark?.label || 'تعليق معلّم'}
                          className="w-2.5 h-2.5 rounded-full border border-[#F3E5CA]"
                          style={{ backgroundColor: n.edgeBookmark!.color }}
                        />
                      ))}
                  </span>
                )}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isYouTube && (
              <button
                type="button"
                onClick={() => setShowCommentsTray((v) => !v)}
                title="إظهار التعليقات والطوابع الزمنية"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F5EBD6]/90 hover:bg-[#ECE0C4] border border-[#D4B98A]/85 text-[#7A4416] text-[10.5px] font-bold cursor-pointer transition-colors"
              >
                <MessageSquareText size={11} />
                <span className="font-mono">{timestampNotes.length}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => updateAttributes({ collapsed: false })}
              title="توسيع البطاقة"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#8A4A1F] hover:bg-[#733C17] border border-[#763E18] text-[#FFFBF4] text-[10.5px] font-bold cursor-pointer transition-colors"
            >
              <ChevronDown size={12} />
              <span>توسيع</span>
            </button>
            {isEditable && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  deleteNode();
                }}
                title="حذف البطاقة المرجعية"
                className="p-1.5 rounded-lg text-[#96836E] hover:text-[#8E3535] hover:bg-[#F4E3E0]/80 cursor-pointer transition-colors"
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Warm Frosted Glass Hover / Selected Action Bar */}
          {isEditable && (
            <div
              data-embed-interactive="true"
              className={`scholarly-media-glass-bar absolute top-2.5 left-2.5 z-10 flex items-center gap-0.5 rounded-xl px-1.5 py-1 transition-opacity ${
                selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              }`}
            >
              <button
                type="button"
                onClick={() => updateAttributes({ collapsed: true })}
                title="طي البطاقة لتوفير المساحة"
                aria-label="طي البطاقة"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-[#EAE0CE] text-[10.5px] font-sans font-bold text-[#4A3929] cursor-pointer transition-colors"
              >
                <ChevronUp size={11} />
                <span>طي</span>
              </button>
              {isYouTube && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowCommentsTray((v) => !v);
                  }}
                  title="تعليقات وطوابع زمنية لهذا الفيديو"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-[#EFE2C6] text-[10.5px] font-sans font-bold text-[#7A4416] cursor-pointer transition-colors"
                >
                  <MessageSquareText size={11} />
                  <span className="font-mono">{timestampNotes.length}</span>
                </button>
              )}
              <button
                type="button"
                onClick={convertToEmbed}
                title="تحويل إلى تضمين مباشر (Embed)"
                aria-label="تحويل إلى تضمين مباشر"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-[#EAE0CE] text-[10.5px] font-sans font-bold text-[#4A3929] cursor-pointer transition-colors"
              >
                <FileCode2 size={11} />
                <span>تضمين</span>
              </button>
              <button
                type="button"
                onClick={convertToMention}
                title="تحويل إلى إشارة مصغّرة (Mention)"
                aria-label="تحويل إلى إشارة مصغّرة"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg hover:bg-[#EAE0CE] text-[10.5px] font-sans font-bold text-[#4A3929] cursor-pointer transition-colors"
              >
                <AtSign size={11} />
                <span>إشارة</span>
              </button>
              <button
                type="button"
                onClick={convertToUrl}
                title="تحويل إلى رابط نصي عادي (URL)"
                aria-label="تحويل إلى رابط نصي"
                className="p-1 rounded-lg hover:bg-[#EAE0CE] text-[#665441] cursor-pointer transition-colors"
              >
                <Link2 size={11} />
              </button>
              <button
                type="button"
                onClick={handleRefreshPreview}
                title="تحديث بيانات المعاينة"
                aria-label="تحديث بيانات المعاينة"
                className="p-1 rounded-lg hover:bg-[#EAE0CE] text-[#665441] cursor-pointer transition-colors"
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
                className="p-1 rounded-lg text-[#9A6860] hover:text-[#7C2D2D] hover:bg-[#F3DDD9] cursor-pointer transition-colors"
              >
                <Trash2 size={11} />
              </button>
            </div>
          )}

          {/* Warm Manuscript Two-Column Horizontal Bookmark Body */}
          <a
            href={rawUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-embed-interactive="true"
            className="flex flex-col sm:flex-row items-stretch justify-between text-right no-underline hover:bg-[#FBF5E9]/45 transition-colors"
          >
            <div className="flex-1 min-w-0 p-4 flex flex-col justify-between gap-2">
              <div className="space-y-1">
                <div className="text-[14.5px] font-bold text-[#2B2118] leading-snug line-clamp-2 font-sans">
                  {title}
                </div>
                {description && (
                  <p className="text-[12px] text-[#6B5946] leading-relaxed line-clamp-2 font-sans m-0">
                    {description}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 text-[11px] text-[#75624E] font-sans pt-1 min-w-0">
                {isYouTube ? (
                  <button
                    type="button"
                    data-embed-interactive="true"
                    data-testid="bookmark-expanded-comments-icon-toggle"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setShowCommentsTray((v) => !v);
                    }}
                    title={showCommentsTray ? 'إخفاء التعليقات فقط' : 'إظهار التعليقات فقط (دون فتح الفيديو)'}
                    aria-label={showCommentsTray ? 'إخفاء التعليقات' : 'إظهار التعليقات'}
                    aria-expanded={showCommentsTray}
                    className={`inline-flex items-center justify-center rounded-[5px] p-0.5 shrink-0 cursor-pointer transition-all hover:scale-110 ${
                      showCommentsTray ? 'ring-2 ring-[#C9A46B]/70 bg-[#F3E5CA]/80' : 'hover:bg-[#EFE2C8]/70'
                    }`}
                  >
                    <ProviderBadgeIcon provider={provider} favicon={favicon} size={14} />
                  </button>
                ) : (
                  <ProviderBadgeIcon provider={provider} favicon={favicon} size={14} />
                )}
                <span className="font-semibold text-[#5A4837] shrink-0">{siteName}</span>
                <span aria-hidden="true" className="text-[#C7B8A0]">
                  ·
                </span>
                <span dir="ltr" className="truncate font-mono text-[10.5px] text-[#8E7B64]">
                  {rawUrl}
                </span>
              </div>
            </div>

            {image && !thumbBroken && (
              <div className="sm:w-52 sm:min-h-[116px] max-h-44 sm:max-h-36 bg-[#EFE6D6]/75 border-t sm:border-t-0 sm:border-r border-[#DFD2BC]/75 shrink-0 overflow-hidden flex items-center justify-center relative">
                <img
                  src={image}
                  alt={title}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbBroken(true)}
                  className="w-full h-full object-cover"
                />
                <span className="pointer-events-none absolute inset-0 bg-[#3B2A16]/[0.04]" />
              </div>
            )}
          </a>

          {/* Optional Small Warm Source / Note Strip Underneath */}
          {showSourceBar && (isEditable || caption) && (
            <div
              className="scholarly-media-strip px-4 py-1.5 border-t"
              data-embed-interactive="true"
            >
              {isEditable ? (
                <input
                  type="text"
                  value={caption}
                  onChange={(e) => updateAttributes({ caption: e.target.value })}
                  placeholder="ملاحظة أو تعليق صغير حول المرجع..."
                  aria-label="ملاحظة حول البطاقة المرجعية"
                  className="w-full bg-transparent text-[11.5px] text-[#665441] placeholder:text-[#96826C]/90 focus:text-[#2E241B] focus:outline-none font-sans"
                />
              ) : (
                <div className="text-[11.5px] text-[#665441] font-sans">{caption}</div>
              )}
            </div>
          )}
        </>
      )}

      {/* Timestamp Comments Tray on YouTube Bookmark Card (red YouTube icon opens/closes comments ONLY!) */}
      {isYouTube && showCommentsTray && (
        <MediaTimestampNotesTray
          notes={timestampNotes}
          isEditable={isEditable}
          mediaTitle={title}
          externalUrl={rawUrl}
          revealCommentRequest={revealCommentRequest}
          onChangeNotes={(next) => updateAttributes({ bookmarks: next })}
          onJumpToTime={(sec) => {
            const ytUrl = buildYouTubeUrlWithTimestamp(rawUrl, sec) || rawUrl;
            void fileApi.openExternalUrl(ytUrl);
          }}
          onOpenInBrowser={(sec) => {
            const ytUrl = buildYouTubeUrlWithTimestamp(rawUrl, sec) || rawUrl;
            void fileApi.openExternalUrl(ytUrl);
          }}
          onInsertInlineChip={(sec, label, extra) => {
            dispatchInsertTimestampEvent({
              paneId,
              seconds: sec,
              endTime: extra?.endTime,
              mediaSrc: rawUrl,
              mediaTitle: title,
              sourceNodePos: typeof getPos === 'function' ? getPos() : undefined,
              comment: label,
              commentTitle: extra?.commentTitle,
              commentDoc: extra?.commentDoc,
              colorKey: extra?.colorKey,
              asToggle: extra?.asToggle,
            });
          }}
          onInsertBatch={(items) => {
            if (!items.length) return;
            dispatchInsertTimestampEvent({
              paneId,
              seconds: items[0].seconds,
              mediaSrc: rawUrl,
              mediaTitle: title,
              sourceNodePos: typeof getPos === 'function' ? getPos() : undefined,
              batch: items.map((it) => ({
                seconds: it.seconds,
                endTime: it.endTime,
                comment: it.commentBody,
                commentTitle: it.commentTitle,
                commentDoc: it.commentDoc,
                colorKey: it.colorKey,
                asToggle: it.asToggle,
              })),
            });
          }}
        />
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
              ? 'bg-[#F3E5CA] border-[#C9A46B] text-[#5C310F] ring-1 ring-[#D4B47E]'
              : 'bg-[#F5EDE0]/85 hover:bg-[#EFE2CB] border-[#D9CCB5]/90 hover:border-[#C9AA7A] text-[#3B2E22]'
          }`}
        >
          <ProviderBadgeIcon provider={provider} favicon={favicon} size={13} />
          <span className="truncate">{title}</span>
          <ExternalLink size={10} className="text-[#8E7B64] shrink-0" />
        </a>
      )}

      {/* Warm frosted inline switch controls on hover/select */}
      {isEditable && !isRenaming && (
        <span
          data-embed-interactive="true"
          className={`scholarly-media-glass-bar inline-flex items-center gap-0.5 mr-1 px-1 py-0.5 rounded-md text-[10px] transition-opacity ${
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
            className="p-0.5 hover:bg-[#EAE0CE] rounded cursor-pointer"
          >
            <Edit2 size={10} />
          </button>
          <button
            type="button"
            onClick={convertToEmbed}
            title="تحويل إلى تضمين"
            aria-label="تحويل الإشارة إلى تضمين"
            className="p-0.5 hover:bg-[#EAE0CE] rounded cursor-pointer"
          >
            <FileCode2 size={10} />
          </button>
          <button
            type="button"
            onClick={convertToBookmark}
            title="تحويل إلى بطاقة مرجعية"
            aria-label="تحويل الإشارة إلى بطاقة مرجعية"
            className="p-0.5 hover:bg-[#EAE0CE] rounded cursor-pointer"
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
            className="p-0.5 text-[#9A6860] hover:text-[#7C2D2D] hover:bg-[#F3DDD9] rounded cursor-pointer"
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
      collapsed: { default: false },
      bookmarks: { default: [] },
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
      collapsed: { default: false },
      bookmarks: { default: [] },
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
