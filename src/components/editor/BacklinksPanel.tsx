import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Link2,
  ArrowUpLeft,
  Sparkles,
  Tag,
  Columns2,
  Folder as FolderIcon,
  Loader2,
  Check,
  RefreshCw,
} from 'lucide-react';
import { Masala } from '../../types';
import { BacklinksComputationResult } from '../../utils/crossLinkHelpers';
import { vaultService } from '../../services/vaultService';

interface BacklinksPanelProps {
  masalaId: string;
  masalaUpdatedAt?: string;
  onOpenMasala: (id: string) => void;
  onOpenInNewTab?: (id: string) => void;
  onOpenInSplitView?: (id: string) => void;
  onMentionLinked?: (updatedSourceMasala: Masala) => void;
}

export const BacklinksPanel: React.FC<BacklinksPanelProps> = ({
  masalaId,
  masalaUpdatedAt,
  onOpenMasala,
  onOpenInNewTab,
  onOpenInSplitView,
  onMentionLinked,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [data, setData] = useState<BacklinksComputationResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [linkingSourceId, setLinkingSourceId] = useState<string | null>(null);
  const [recentlyLinkedId, setRecentlyLinkedId] = useState<string | null>(null);
  const backlinksReqSeqRef = useRef(0);

  const loadBacklinks = useCallback(async () => {
    if (!masalaId) return;
    const reqId = ++backlinksReqSeqRef.current;
    setIsLoading(true);
    try {
      const res = await vaultService.getBacklinks(masalaId);
      if (reqId === backlinksReqSeqRef.current) {
        setData(res);
      }
    } catch {
      // Keep previous data silently
    } finally {
      if (reqId === backlinksReqSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, [masalaId]);

  useEffect(() => {
    setIsExpanded(false);
    setRecentlyLinkedId(null);
    loadBacklinks();
  }, [masalaId, loadBacklinks]);

  // Refresh quietly when document updates while panel is expanded
  useEffect(() => {
    if (!isExpanded || !masalaId) return;
    const timer = window.setTimeout(() => {
      loadBacklinks();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [masalaUpdatedAt, isExpanded, masalaId, loadBacklinks]);

  const directCount = data?.directBacklinks.length || 0;
  const unlinkedCount = data?.unlinkedMentions.length || 0;
  const outgoingCount = data?.outgoingLinks.length || 0;
  const relatedCount = data?.relatedByTags.length || 0;
  const totalBacklinkSignal = directCount + unlinkedCount;

  const handleLinkClick = (e: React.MouseEvent, targetId: string) => {
    e.preventDefault();
    if ((e.ctrlKey || e.metaKey) && onOpenInNewTab) {
      onOpenInNewTab(targetId);
    } else {
      onOpenMasala(targetId);
    }
  };

  const handleConvertUnlinked = async (sourceMasalaId: string) => {
    if (linkingSourceId) return;
    setLinkingSourceId(sourceMasalaId);
    try {
      const res = await vaultService.linkUnlinkedMention(masalaId, sourceMasalaId);
      if (res.success && res.changed) {
        setRecentlyLinkedId(sourceMasalaId);
        if (res.sourceMasala && onMentionLinked) {
          onMentionLinked(res.sourceMasala);
        }
        await loadBacklinks();
        window.setTimeout(() => setRecentlyLinkedId(null), 1800);
      }
    } finally {
      setLinkingSourceId(null);
    }
  };

  return (
    <section
      dir="rtl"
      data-testid="backlinks-panel"
      className="mt-10 border border-stone-200/85 rounded-xl bg-stone-50/60 overflow-hidden transition-colors"
    >
      {/* Slim Collapsed Header Bar */}
      <div className="flex items-center justify-between px-3.5 py-2 gap-2">
        <button
          type="button"
          data-testid="backlinks-toggle-btn"
          onClick={() => setIsExpanded((prev) => !prev)}
          className="flex-1 flex items-center gap-2 text-right group py-0.5"
        >
          <Link2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
          <span className="text-[12.5px] font-bold text-stone-700 group-hover:text-stone-900">
            الإحالات والروابط الخلفية ({totalBacklinkSignal})
          </span>

          <div className="flex items-center gap-1.5 mr-1 flex-wrap">
            {directCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200/70 text-[10px] font-semibold">
                {directCount} مباشر
              </span>
            )}
            {unlinkedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200/70 text-[10px] font-semibold">
                {unlinkedCount} غير مربوط
              </span>
            )}
            {outgoingCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-stone-200/60 text-stone-600 text-[10px] font-medium">
                {outgoingCount} صادر
              </span>
            )}
            {relatedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-stone-200/60 text-stone-600 text-[10px] font-medium">
                {relatedCount} مرتبط بالوسوم
              </span>
            )}
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {isExpanded && (
            <button
              type="button"
              onClick={loadBacklinks}
              disabled={isLoading}
              title="تحديث الروابط"
              className="p-1 rounded-md text-stone-400 hover:text-stone-700 hover:bg-stone-200/60 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="p-1 rounded-md text-stone-500 hover:text-stone-800 hover:bg-stone-200/60 transition-colors"
            aria-label={isExpanded ? 'طي لوحة الروابط الخلفية' : 'فتح لوحة الروابط الخلفية'}
          >
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Expanded Content */}
      {isExpanded && (
        <div className="border-t border-stone-200/80 bg-white/85 px-4 py-3.5 space-y-4">
          {isLoading && !data ? (
            <div className="flex items-center justify-center gap-2 py-5 text-[12px] text-stone-500">
              <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
              <span>جارٍ فحص الإحالات والروابط في قاعدة البيانات...</span>
            </div>
          ) : (
            <>
              {/* 1. Direct Backlinks */}
              <div>
                <div className="flex items-center gap-1.5 mb-2">
                  <Link2 className="w-3.5 h-3.5 text-teal-700" />
                  <h4 className="text-[12px] font-bold text-stone-800">
                    مواضع الإحالة المباشرة ({directCount})
                  </h4>
                </div>
                {directCount === 0 ? (
                  <p className="text-[11.5px] text-stone-400 pr-5">
                    لا توجد مسائل أخرى تحيل إلى هذه المسألة حالياً عبر <span dir="ltr" className="font-mono">[[...]]</span>.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data!.directBacklinks.map((item) => (
                      <div
                        key={item.masalaId}
                        className="group rounded-lg border border-stone-200/80 bg-stone-50/50 hover:bg-teal-50/35 hover:border-teal-200/90 p-2.5 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <button
                            type="button"
                            onClick={(e) => handleLinkClick(e, item.masalaId)}
                            className="text-[12.5px] font-bold text-teal-900 hover:underline text-right truncate"
                            title="انقر للفتح، أو Ctrl+Click للفتح في تبويب جديد"
                          >
                            {item.title}
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-stone-200/80 text-[10px] text-stone-600">
                              <FolderIcon
                                className="w-2.5 h-2.5"
                                style={item.folderColor ? { color: item.folderColor } : undefined}
                              />
                              <span>{item.folderName}</span>
                            </span>
                            {onOpenInSplitView && (
                              <button
                                type="button"
                                onClick={() => onOpenInSplitView(item.masalaId)}
                                title="فتح في العرض المنقسم"
                                className="p-1 rounded text-stone-400 hover:text-teal-700 hover:bg-teal-50 transition-colors"
                              >
                                <Columns2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        {item.snippet && (
                          <p className="text-[11.5px] text-stone-600 leading-relaxed line-clamp-2 pr-2 border-r-2 border-teal-300/80">
                            {item.snippet}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. Unlinked Mentions */}
              <div className="pt-2 border-t border-stone-100">
                <div className="flex items-center gap-1.5 mb-2">
                  <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                  <h4 className="text-[12px] font-bold text-stone-800">
                    إشارات غير مربوطة ({unlinkedCount})
                  </h4>
                </div>
                {unlinkedCount === 0 ? (
                  <p className="text-[11.5px] text-stone-400 pr-5">
                    لم يتم العثور على ذِكر غير مربوط لعنوان هذه المسألة في المسائل الأخرى.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {data!.unlinkedMentions.map((item) => {
                      const isBusy = linkingSourceId === item.masalaId;
                      const isDone = recentlyLinkedId === item.masalaId;
                      return (
                        <div
                          key={item.masalaId}
                          className="rounded-lg border border-amber-200/70 bg-amber-50/35 p-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <button
                              type="button"
                              onClick={(e) => handleLinkClick(e, item.masalaId)}
                              className="text-[12.5px] font-bold text-stone-800 hover:text-amber-900 hover:underline text-right truncate"
                            >
                              {item.title}
                            </button>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[10px] text-stone-500 px-1.5 py-0.5 rounded bg-white/80 border border-stone-200/70">
                                {item.folderName}
                              </span>
                              <button
                                type="button"
                                data-testid={`link-mention-btn-${item.masalaId}`}
                                disabled={isBusy}
                                onClick={() => handleConvertUnlinked(item.masalaId)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold transition-colors disabled:opacity-60"
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : isDone ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Link2 className="w-3 h-3" />
                                )}
                                <span>{isDone ? 'تم الربط' : 'ربط الآن'}</span>
                              </button>
                            </div>
                          </div>
                          {item.snippet && (
                            <p className="text-[11.5px] text-stone-600 leading-relaxed line-clamp-2 pr-2 border-r-2 border-amber-300/80">
                              {item.snippet}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 3. Outgoing Links & Related by Tags */}
              {(outgoingCount > 0 || relatedCount > 0) && (
                <div className="pt-2 border-t border-stone-100 grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {/* Outgoing Links */}
                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <ArrowUpLeft className="w-3.5 h-3.5 text-stone-600" />
                      <h4 className="text-[11.5px] font-bold text-stone-700">
                        الروابط الصادرة من هذه المسألة ({outgoingCount})
                      </h4>
                    </div>
                    {outgoingCount === 0 ? (
                      <p className="text-[11px] text-stone-400">لا توجد روابط صادرة.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {data!.outgoingLinks.map((link) => (
                          <div
                            key={link.masalaId}
                            className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-stone-50 hover:border-teal-300 hover:bg-teal-50/50 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={(e) => handleLinkClick(e, link.masalaId)}
                              className="px-2 py-1 text-[11.5px] font-semibold text-stone-700 hover:text-teal-900"
                            >
                              {link.title}
                            </button>
                            {onOpenInSplitView && (
                              <button
                                type="button"
                                onClick={() => onOpenInSplitView(link.masalaId)}
                                title="فتح في العرض المنقسم"
                                className="pl-1.5 pr-0.5 py-1 text-stone-400 hover:text-teal-700"
                              >
                                <Columns2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Related by Tags */}
                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <Tag className="w-3.5 h-3.5 text-stone-600" />
                      <h4 className="text-[11.5px] font-bold text-stone-700">
                        مسائل مشتركة في الوسوم ({relatedCount})
                      </h4>
                    </div>
                    {relatedCount === 0 ? (
                      <p className="text-[11px] text-stone-400">لا توجد مسائل مشتركة في الوسوم.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {data!.relatedByTags.map((rel) => (
                          <button
                            key={rel.masalaId}
                            type="button"
                            onClick={(e) => handleLinkClick(e, rel.masalaId)}
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-stone-200 bg-white hover:border-amber-300 hover:bg-amber-50/50 text-[11.5px] font-semibold text-stone-700 transition-colors"
                            title={`وسوم مشتركة: ${rel.sharedTags.join('، ')}`}
                          >
                            <span className="truncate max-w-[160px]">{rel.title}</span>
                            <span className="text-[9.5px] px-1 py-0.2 rounded bg-stone-100 text-stone-500 font-normal">
                              {rel.sharedTags.length}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
