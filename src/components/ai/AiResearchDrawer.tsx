import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  RefreshCw,
  Stethoscope,
  Send,
  Copy,
  Check,
  X,
  BookOpen,
  Search,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Loader2,
  Trash2,
  CornerDownLeft,
  Replace,
  ShieldCheck,
  Terminal,
  FolderTree,
  Scale,
  Quote,
} from 'lucide-react';
import {
  AiChatMessage,
  AiDebugDetails,
  AiDiagnosticsReport,
  AiProviderType,
  AiSettings,
  Masala,
  ShamelaSearchResult,
} from '../../types';
import {
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_SETTINGS,
  buildShamelaQuoteHtml,
  getDefaultEndpointForProvider,
  sanitizeAiHtmlForEditor,
  sanitizeAiSettings,
} from '../../utils/aiHelpers';
import { aiService } from '../../services/aiService';

interface AiResearchDrawerProps {
  isOpen: boolean;
  masala: Masala;
  getSelectedText: () => string;
  aiSettings?: AiSettings;
  onUpdateAiSettings: (patch: Partial<AiSettings>) => void;
  onClose: () => void;
}

/**
 * Safely parses sanitized scholarly HTML into pure React elements (no dangerouslySetInnerHTML)
 * so custom TipTap nodes (/toggle, /quote, /callout, /footnote, headings) preview richly inside chat.
 */
const SafeScholarlyPreview: React.FC<{ html: string }> = ({ html }) => {
  const rendered = useMemo(() => {
    const clean = sanitizeAiHtmlForEditor(html);
    if (typeof window === 'undefined' || typeof DOMParser === 'undefined') {
      return <p className="whitespace-pre-wrap text-sm leading-relaxed">{clean}</p>;
    }

    const doc = new DOMParser().parseFromString(`<div>${clean}</div>`, 'text/html');
    const root = doc.body.firstElementChild;
    if (!root) {
      return <p className="whitespace-pre-wrap text-sm leading-relaxed">{clean}</p>;
    }

    let keyCounter = 0;
    const renderNode = (node: ChildNode): React.ReactNode => {
      const k = `n_${keyCounter++}`;
      if (node.nodeType === Node.TEXT_NODE) {
        return node.textContent;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return null;

      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      const children = Array.from(el.childNodes).map(renderNode);
      const dataType = el.getAttribute('data-type');

      if (dataType === 'toggle' || tag === 'details') {
        const title =
          el.getAttribute('data-toggle-title') ||
          el.querySelector(':scope > summary')?.textContent?.trim() ||
          'قائمة مطوية';
        const contentEl = el.querySelector('.toggle-content');
        const bodyChildren = contentEl
          ? Array.from(contentEl.childNodes).map(renderNode)
          : Array.from(el.childNodes)
              .filter((c) => !(c.nodeType === Node.ELEMENT_NODE && (c as HTMLElement).tagName.toLowerCase() === 'summary'))
              .map(renderNode);
        return (
          <details
            key={k}
            open
            className="my-2 rounded-xl border border-slate-700/80 bg-slate-900/70 px-3 py-2"
          >
            <summary className="cursor-pointer font-bold text-amber-300 text-xs select-none">
              {title}
            </summary>
            <div className="mt-1.5 pr-3 border-r-2 border-amber-500/40 text-slate-200 text-xs space-y-1">
              {bodyChildren}
            </div>
          </details>
        );
      }

      if (dataType === 'scholarly-quote') {
        const source = el.getAttribute('data-source') || '';
        const contentEl = el.querySelector('.scholarly-quote-content');
        const bodyChildren = contentEl ? Array.from(contentEl.childNodes).map(renderNode) : children;
        return (
          <div
            key={k}
            className="my-2 p-3 rounded-xl bg-amber-950/35 border-r-4 border-amber-500 text-amber-50 space-y-1.5"
          >
            <div className="text-xs leading-relaxed font-serif">{bodyChildren}</div>
            {source && (
              <div className="text-[11px] text-amber-300/90 border-t border-amber-500/20 pt-1 font-semibold">
                المصدر: {source}
              </div>
            )}
          </div>
        );
      }

      if (dataType === 'callout') {
        const calloutType = el.getAttribute('data-callout-type') || 'benefit';
        const contentEl = el.querySelector('.callout-content');
        const bodyChildren = contentEl ? Array.from(contentEl.childNodes).map(renderNode) : children;
        const styleMap: Record<string, { box: string; title: string }> = {
          benefit: {
            box: 'bg-emerald-950/40 border-emerald-500 text-emerald-100',
            title: 'فائدة نفيسة',
          },
          alert: {
            box: 'bg-rose-950/40 border-rose-500 text-rose-100',
            title: 'تنبيه محقق',
          },
          quote: {
            box: 'bg-sky-950/40 border-sky-500 text-sky-100',
            title: 'نقل وتحقيق',
          },
        };
        const cfg = styleMap[calloutType] || styleMap.benefit;
        return (
          <div key={k} className={`my-2 p-3 rounded-xl border-r-4 ${cfg.box} space-y-1`}>
            <div className="text-[11px] font-extrabold opacity-90">{cfg.title}</div>
            <div className="text-xs leading-relaxed">{bodyChildren}</div>
          </div>
        );
      }

      if (dataType === 'scholarly-footnote') {
        const note = el.getAttribute('data-note') || '';
        return (
          <span
            key={k}
            title={note || 'حاشية علمية'}
            className="inline-block mx-0.5 px-1 py-0.2 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 font-mono text-[10px] align-super"
          >
            {el.textContent || '[*]'}
          </span>
        );
      }

      if (tag === 'hr' || dataType === 'scholarly-divider') {
        return <hr key={k} className="my-3 border-slate-700" />;
      }
      if (tag === 'h1') {
        return <h1 key={k} className="text-base font-extrabold text-amber-200 font-serif mt-2 mb-1">{children}</h1>;
      }
      if (tag === 'h2') {
        return <h2 key={k} className="text-sm font-extrabold text-amber-300 font-serif mt-2 mb-1">{children}</h2>;
      }
      if (tag === 'h3') {
        return <h3 key={k} className="text-xs font-bold text-amber-200 mt-1.5 mb-0.5">{children}</h3>;
      }
      if (tag === 'ul') {
        return <ul key={k} className="list-disc pr-5 my-1.5 space-y-1 text-xs">{children}</ul>;
      }
      if (tag === 'ol') {
        return <ol key={k} className="list-decimal pr-5 my-1.5 space-y-1 text-xs">{children}</ol>;
      }
      if (tag === 'li') {
        return <li key={k}>{children}</li>;
      }
      if (tag === 'strong' || tag === 'b') {
        return <strong key={k} className="font-bold text-white">{children}</strong>;
      }
      if (tag === 'em' || tag === 'i') {
        return <em key={k} className="italic">{children}</em>;
      }
      if (tag === 'br') {
        return <br key={k} />;
      }
      if (tag === 'blockquote') {
        return (
          <blockquote key={k} className="my-2 pr-3 border-r-2 border-amber-500/60 text-slate-300 text-xs italic">
            {children}
          </blockquote>
        );
      }
      if (tag === 'p') {
        return <p key={k} className="my-1 leading-relaxed text-[13px]">{children}</p>;
      }
      return <div key={k} className="space-y-1">{children}</div>;
    };

    return Array.from(root.childNodes).map(renderNode);
  }, [html]);

  return <div className="space-y-1 font-serif text-slate-100">{rendered}</div>;
};

const DebugLogExpander: React.FC<{ details?: AiDebugDetails }> = ({ details }) => {
  const [open, setOpen] = useState(false);
  if (!details) return null;
  return (
    <div className="mt-2 pt-2 border-t border-slate-700/70">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="flex items-center gap-1.5 text-[11px] font-bold text-slate-400 hover:text-amber-300 transition-colors cursor-pointer"
      >
        <Terminal size={12} />
        <span>عرض السجل الفني (Debug Log)</span>
        {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
      </button>
      {open && (
        <pre
          dir="ltr"
          className="mt-2 p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[10.5px] font-mono text-slate-300 overflow-x-auto max-h-48 custom-scrollbar whitespace-pre-wrap break-all"
        >
          {JSON.stringify(details, null, 2)}
        </pre>
      )}
    </div>
  );
};

export const AiResearchDrawer: React.FC<AiResearchDrawerProps> = ({
  isOpen,
  masala,
  getSelectedText,
  aiSettings,
  onUpdateAiSettings,
  onClose,
}) => {
  const effectiveAi = useMemo(
    () => sanitizeAiSettings(aiSettings, DEFAULT_AI_SETTINGS),
    [aiSettings]
  );

  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [insertedId, setInsertedId] = useState<string | null>(null);

  // Connection & Dynamic Models State
  const [connectionState, setConnectionState] = useState<'idle' | 'checking' | 'connected' | 'disconnected'>('idle');
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  // Deep Diagnostics Modal State
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [runningDiagnostics, setRunningDiagnostics] = useState(false);
  const [diagnosticsReport, setDiagnosticsReport] = useState<AiDiagnosticsReport | null>(null);

  // Shamela MCP Panel State
  const [showShamelaBar, setShowShamelaBar] = useState(false);
  const [shamelaQuery, setShamelaQuery] = useState('');
  const [searchingShamela, setSearchingShamela] = useState(false);
  const [shamelaResults, setShamelaResults] = useState<ShamelaSearchResult[]>([]);
  const [shamelaError, setShamelaError] = useState<{
    error: string;
    actionHint?: string;
    debugDetails?: AiDebugDetails;
  } | null>(null);

  const feedEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages.length, isSending, scrollToBottom]);

  const handleRefreshModels = useCallback(
    async (overrideProvider?: AiProviderType, overrideEndpoint?: string) => {
      const targetProvider = overrideProvider || effectiveAi.provider;
      const targetEndpoint = overrideEndpoint || effectiveAi.endpoint;
      setLoadingModels(true);
      setConnectionState('checking');
      setModelsError(null);
      try {
        const res = await aiService.fetchModels(targetProvider, targetEndpoint, effectiveAi.apiKey);
        if (res.success) {
          setConnectionState(res.models.length > 0 ? 'connected' : 'disconnected');
          const nextSelected =
            effectiveAi.selectedModel && res.models.includes(effectiveAi.selectedModel)
              ? effectiveAi.selectedModel
              : res.models[0] || '';
          onUpdateAiSettings({
            availableModels: res.models,
            selectedModel: nextSelected,
          });
          if (res.models.length === 0) {
            setModelsError(
              targetProvider === 'ollama'
                ? 'المحرّك متصل لكن لا يوجد موديل محمّل في Ollama.'
                : 'لا يوجد موديل محمّل حالياً: افتح LM Studio واضغط Load Model'
            );
          }
        } else {
          setConnectionState('disconnected');
          setModelsError(res.error || 'تعذر الاتصال بالمحرك.');
        }
      } catch (err: any) {
        setConnectionState('disconnected');
        setModelsError(err?.message || 'تعذر جلب الموديلات.');
      } finally {
        setLoadingModels(false);
      }
    },
    [effectiveAi.provider, effectiveAi.endpoint, effectiveAi.apiKey, effectiveAi.selectedModel, onUpdateAiSettings]
  );

  // Auto-discover models once when drawer opens if none detected yet
  useEffect(() => {
    if (isOpen && connectionState === 'idle') {
      void handleRefreshModels();
    }
  }, [isOpen, connectionState, handleRefreshModels]);

  const handleRunDiagnostics = useCallback(async () => {
    setShowDiagnostics(true);
    setRunningDiagnostics(true);
    try {
      const report = await aiService.runDiagnostics(effectiveAi);
      setDiagnosticsReport(report);
      setConnectionState(report.engineOk && report.modelOk ? 'connected' : 'disconnected');
      if (report.detectedModels.length > 0) {
        const nextSelected =
          effectiveAi.selectedModel && report.detectedModels.includes(effectiveAi.selectedModel)
            ? effectiveAi.selectedModel
            : report.detectedModels[0];
        onUpdateAiSettings({
          availableModels: report.detectedModels,
          selectedModel: nextSelected,
        });
      }
    } catch (err: any) {
      setDiagnosticsReport({
        engineOk: false,
        modelOk: false,
        shamelaOk: false,
        latency: 0,
        detectedModels: [],
        selectedModelFound: false,
        message: err?.message || 'تعذر إتمام الفحص التشخيصي.',
        actionHints: ['تأكد من عمل الخادم المحلي للتطبيق ثم أعد المحاولة.'],
        checks: {
          engine: { ok: false, label: '1. الوصول إلى المحرك', detail: 'فشل الطلب', latencyMs: 0 },
          model: { ok: false, label: '2. الموديل المحمّل', detail: 'غير متاح' },
          latency: { ok: false, label: '3. زمن الاستجابة', detail: 'غير متاح', ms: 0 },
          shamela: { ok: false, label: '4. المكتبة الشاملة (MCP)', detail: 'غير متاح', enabled: effectiveAi.enableShamelaMcp },
        },
        rawDetails: { rawError: err?.message || String(err) },
      });
    } finally {
      setRunningDiagnostics(false);
    }
  }, [effectiveAi, onUpdateAiSettings]);

  const handleProviderSwitch = (nextProvider: AiProviderType) => {
    const nextEndpoint = getDefaultEndpointForProvider(nextProvider);
    onUpdateAiSettings({
      provider: nextProvider,
      endpoint: nextEndpoint,
      selectedModel: '',
      availableModels: [],
    });
    void handleRefreshModels(nextProvider, nextEndpoint);
  };

  const dispatchEditorInsertion = useCallback(
    (htmlContent: string, mode: 'insert-at-cursor' | 'replace-selection', label: string, markerId?: string) => {
      const cleanHtml = sanitizeAiHtmlForEditor(htmlContent);
      window.dispatchEvent(
        new CustomEvent('jami-apply-ai-edit', {
          detail: {
            masalaId: masala.id,
            content: cleanHtml,
            mode,
            label,
            reason: 'pre_ai_edit',
          },
        })
      );
      if (markerId) {
        setInsertedId(markerId);
        setTimeout(() => setInsertedId((cur) => (cur === markerId ? null : cur)), 2000);
      }
    },
    [masala.id]
  );

  const handleSend = useCallback(
    async (customPrompt?: string, options?: { includeShamela?: boolean; shamelaKeywords?: string }) => {
      const text = (customPrompt ?? input).trim();
      if (!text || isSending) return;

      const userMsg: AiChatMessage = {
        id: `u_${Date.now()}`,
        role: 'user',
        content: text,
        createdAt: new Date().toISOString(),
      };

      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      if (!customPrompt) setInput('');
      setIsSending(true);

      try {
        const selectedText = getSelectedText();
        const res = await aiService.sendMessage(
          nextHistory.filter((m) => !m.isError).map((m) => ({ role: m.role, content: m.content })),
          {
            id: masala.id,
            title: masala.title,
            plainText: masala.plainText || '',
            tags: masala.tags || [],
            selectedText: selectedText || undefined,
          },
          {
            aiConfig: effectiveAi,
            includeShamelaSearch: options?.includeShamela,
            shamelaKeywords: options?.shamelaKeywords,
          }
        );

        if (res.success && res.reply) {
          setConnectionState('connected');
          const assistantMsg: AiChatMessage = {
            id: `a_${Date.now()}`,
            role: 'assistant',
            content: res.reply,
            sources: res.sources,
            debugDetails: res.debugDetails,
            createdAt: new Date().toISOString(),
          };
          setMessages((prev) => [...prev, assistantMsg]);
        } else {
          if (res.category === 'connection_refused' || res.category === 'no_model_loaded') {
            setConnectionState('disconnected');
          }
          const errMsg: AiChatMessage = {
            id: `e_${Date.now()}`,
            role: 'assistant',
            isError: true,
            content: res.error || 'تعذر الحصول على رد من المحرك.',
            actionHint: res.actionHint,
            debugDetails: res.debugDetails,
            createdAt: new Date().toISOString(),
          };
          setMessages((prev) => [...prev, errMsg]);
        }
      } catch (err: any) {
        const errMsg: AiChatMessage = {
          id: `e_${Date.now()}`,
          role: 'assistant',
          isError: true,
          content: err?.message || 'حدث خطأ أثناء الاتصال بالخادم.',
          actionHint: 'افتح «فحص الاتصال» لمعرفة السبب التفصيلي.',
          debugDetails: { rawError: err?.message || String(err) },
          createdAt: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, errMsg]);
      } finally {
        setIsSending(false);
      }
    },
    [input, isSending, messages, getSelectedText, masala.id, masala.title, masala.plainText, masala.tags, effectiveAi]
  );

  const handleShamelaSearch = useCallback(
    async (e?: React.FormEvent) => {
      e?.preventDefault();
      const kw = shamelaQuery.trim();
      if (!kw || searchingShamela) return;
      setSearchingShamela(true);
      setShamelaError(null);
      try {
        const res = await aiService.searchShamela(kw, {
          shamelaMcpEndpoint: effectiveAi.shamelaMcpEndpoint,
        });
        if (res.success) {
          setShamelaResults(res.results);
          if (res.results.length === 0) {
            setShamelaError({
              error: `لم يتم العثور على نتائج مطابقة لـ «${kw}» في المكتبة الشاملة.`,
              actionHint: 'جرّب كلمات مفتاحية أقصر أو بدون تشكيل.',
              debugDetails: res.debugDetails,
            });
          }
        } else {
          setShamelaResults([]);
          setShamelaError({
            error: res.error || 'تعذر الاتصال بخادم المكتبة الشاملة (Shamela MCP).',
            actionHint: res.actionHint,
            debugDetails: res.debugDetails,
          });
        }
      } catch (err: any) {
        setShamelaResults([]);
        setShamelaError({
          error: err?.message || 'حدث خطأ أثناء البحث في الشاملة.',
          debugDetails: { rawError: err?.message || String(err) },
        });
      } finally {
        setSearchingShamela(false);
      }
    },
    [shamelaQuery, searchingShamela, effectiveAi.shamelaMcpEndpoint]
  );

  const handleCopyMessage = (msg: AiChatMessage) => {
    navigator.clipboard?.writeText(msg.content).catch(() => {});
    setCopiedId(msg.id);
    setTimeout(() => setCopiedId((cur) => (cur === msg.id ? null : cur)), 1600);
  };

  if (!isOpen) return null;

  const quickActions = [
    {
      id: 'qa-dispute',
      label: 'تلخيص موضع النزاع',
      icon: <Scale size={12} className="text-amber-400" />,
      onClick: () =>
        void handleSend(
          'حرّر محل النزاع في هذه المسألة بدقة علمية، وبيّن موضع الاتفاق ثم مواضع الخلاف والأقوال الرئيسية، مستخدماً <h2> و<div data-type="callout" data-callout-type="benefit"> للخلاصة.'
        ),
    },
    {
      id: 'qa-takhrij',
      label: 'تخريج الآثار والأحاديث',
      icon: <BookOpen size={12} className="text-emerald-400" />,
      onClick: () =>
        void handleSend(
          'استخرج الأحاديث والآثار الواردة في نص المسألة الحالية، وبيّن تخريجها ومظانّها وملاحظات الإسناد مع توثيق كل نقل في <div data-type="scholarly-quote" data-source="..."> أو حاشية <span data-type="scholarly-footnote">.',
          { includeShamela: effectiveAi.enableShamelaMcp, shamelaKeywords: masala.title }
        ),
    },
    {
      id: 'qa-shamela',
      label: 'بحث في الشاملة',
      icon: <Search size={12} className="text-sky-400" />,
      onClick: () => {
        setShowShamelaBar((p) => !p);
        if (!shamelaQuery && masala.title) {
          setShamelaQuery(masala.title);
        }
      },
    },
    {
      id: 'qa-toggles',
      label: 'صياغة في قوائم طي (/toggle)',
      icon: <FolderTree size={12} className="text-amber-300" />,
      onClick: () =>
        void handleSend(
          'أعد تنظيم محتوى هذه المسألة في صورة قوائم مطوية مرتّبة باستخدام وسم المحرر الأصلي <details data-type="toggle"><summary>العنوان</summary><div class="toggle-content"><p>المتن...</p></div></details> لكل مبحث وقول ودليل.'
        ),
    },
  ];

  return (
    <aside
      id="ai-research-drawer"
      dir="rtl"
      aria-label="المساعد العلمي والباحث الذكي"
      className="w-[390px] max-w-[92vw] shrink-0 h-full bg-[#0F172A] text-slate-100 border-r border-slate-800 flex flex-col shadow-2xl z-30 select-text"
    >
      {/* 1. Drawer Header */}
      <div className="px-3.5 py-3 bg-[#1E293B] border-b border-slate-700/80 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-400 flex items-center justify-center shrink-0">
              <Sparkles size={15} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-extrabold text-white truncate">المساعد العلمي</h2>
                <span
                  id="ai-connection-status"
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${
                    connectionState === 'connected'
                      ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700/70'
                      : connectionState === 'checking'
                        ? 'bg-amber-950/70 text-amber-300 border-amber-700/70'
                        : 'bg-rose-950/70 text-rose-300 border-rose-800/70'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      connectionState === 'connected'
                        ? 'bg-emerald-400'
                        : connectionState === 'checking'
                          ? 'bg-amber-400 animate-pulse'
                          : 'bg-rose-400'
                    }`}
                  />
                  <span>
                    {connectionState === 'connected'
                      ? 'متصل'
                      : connectionState === 'checking'
                        ? 'فحص...'
                        : 'غير متصل'}
                  </span>
                </span>
              </div>
              <p className="text-[10.5px] text-slate-400 truncate">
                محلي 100% · محمي بنسخ تلقائي في Backups
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              id="ai-diagnostics-open-btn"
              type="button"
              onClick={() => void handleRunDiagnostics()}
              title="فحص الاتصال والتشخيص الشامل"
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-300 text-[11px] font-bold transition-colors cursor-pointer"
            >
              <Stethoscope size={13} />
              <span>فحص الاتصال</span>
            </button>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => setMessages([])}
                title="مسح المحادثة الحالية"
                aria-label="مسح المحادثة"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            )}
            <button
              id="ai-drawer-close-btn"
              type="button"
              onClick={onClose}
              title="إغلاق لوحة المساعد العلمي"
              aria-label="إغلاق المساعد العلمي"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Provider & Dynamic Model Discovery Controls (Zero Hardcoding) */}
        <div className="grid grid-cols-12 gap-1.5 items-center">
          <select
            id="ai-provider-select"
            aria-label="مزود الذكاء الاصطناعي"
            value={effectiveAi.provider}
            onChange={(e) => handleProviderSwitch(e.target.value as AiProviderType)}
            className="col-span-5 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] font-bold text-slate-200 focus:outline-none focus:border-amber-500 cursor-pointer"
          >
            {(Object.keys(AI_PROVIDER_PRESETS) as AiProviderType[]).map((pid) => (
              <option key={pid} value={pid}>
                {AI_PROVIDER_PRESETS[pid].shortLabel}
              </option>
            ))}
          </select>

          <select
            id="ai-model-select"
            aria-label="الموديل المكتشف ديناميكياً"
            value={effectiveAi.selectedModel}
            onChange={(e) => onUpdateAiSettings({ selectedModel: e.target.value })}
            className="col-span-5 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] font-mono text-amber-300 focus:outline-none focus:border-amber-500 cursor-pointer truncate"
            dir="ltr"
          >
            {effectiveAi.availableModels.length === 0 ? (
              <option value="">لا يوجد موديل محمّل</option>
            ) : (
              <>
                {!effectiveAi.selectedModel && <option value="">تلقائي (أول موديل)</option>}
                {effectiveAi.availableModels.map((modelId) => (
                  <option key={modelId} value={modelId}>
                    {modelId}
                  </option>
                ))}
              </>
            )}
          </select>

          <button
            id="ai-refresh-models-btn"
            type="button"
            onClick={() => void handleRefreshModels()}
            disabled={loadingModels}
            title="تحديث واكتشاف الموديلات المحمّلة تلقائياً عبر /v1/models"
            aria-label="تحديث قائمة الموديلات"
            className="col-span-2 flex items-center justify-center py-1.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw size={13} className={loadingModels ? 'animate-spin' : ''} />
          </button>
        </div>

        {modelsError && (
          <div className="px-2.5 py-1.5 rounded-lg bg-rose-950/60 border border-rose-800/70 text-[11px] text-rose-200 flex items-center justify-between gap-2">
            <span className="truncate">{modelsError}</span>
            <button
              type="button"
              onClick={() => void handleRunDiagnostics()}
              className="text-amber-300 hover:underline font-bold shrink-0 cursor-pointer"
            >
              تشخيص
            </button>
          </div>
        )}
      </div>

      {/* 2. Quick Action Context Bar */}
      <div className="px-3 py-2 bg-slate-900/90 border-b border-slate-800 flex items-center gap-1.5 flex-wrap shrink-0">
        {quickActions.map((qa) => (
          <button
            key={qa.id}
            id={qa.id}
            type="button"
            disabled={isSending}
            onClick={qa.onClick}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700/80 hover:border-amber-500/50 text-[11px] font-bold text-slate-200 transition-colors disabled:opacity-50 cursor-pointer"
          >
            {qa.icon}
            <span>{qa.label}</span>
          </button>
        ))}
      </div>

      {/* 3. Inline Shamela MCP Search Drawer (when toggled) */}
      {showShamelaBar && (
        <div
          id="shamela-mcp-panel"
          className="px-3 py-2.5 bg-slate-900 border-b border-amber-500/30 space-y-2 shrink-0 max-h-[42%] overflow-y-auto custom-scrollbar"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold text-amber-300 flex items-center gap-1.5">
              <BookOpen size={13} />
              <span>البحث الموثّق في المكتبة الشاملة (Shamela MCP)</span>
            </span>
            <button
              type="button"
              onClick={() => setShowShamelaBar(false)}
              className="text-slate-400 hover:text-white p-0.5 cursor-pointer"
            >
              <X size={13} />
            </button>
          </div>

          <form onSubmit={(e) => void handleShamelaSearch(e)} className="flex items-center gap-1.5">
            <input
              id="shamela-search-input"
              type="text"
              value={shamelaQuery}
              onChange={(e) => setShamelaQuery(e.target.value)}
              placeholder="ابحث عن أثر أو حديث أو فتوى في الشاملة..."
              className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500"
            />
            <button
              id="shamela-search-submit-btn"
              type="submit"
              disabled={searchingShamela || !shamelaQuery.trim()}
              className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-slate-950 text-xs font-extrabold transition-colors cursor-pointer flex items-center gap-1"
            >
              {searchingShamela ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
              <span>بحث</span>
            </button>
          </form>

          {shamelaError && (
            <div className="p-2.5 rounded-xl bg-rose-950/50 border border-rose-800/70 text-xs text-rose-200 space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle size={13} className="text-rose-400 shrink-0" />
                <span>{shamelaError.error}</span>
              </div>
              {shamelaError.actionHint && (
                <p className="text-[11px] text-rose-300/90 leading-relaxed">{shamelaError.actionHint}</p>
              )}
              <DebugLogExpander details={shamelaError.debugDetails} />
            </div>
          )}

          {shamelaResults.length > 0 && (
            <div className="space-y-2">
              {shamelaResults.map((item) => (
                <div
                  key={item.id}
                  data-shamela-result-id={item.id}
                  className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-amber-300 truncate">{item.bookTitle}</span>
                    <span className="font-mono text-slate-400 shrink-0 tabular-nums">
                      {item.volume ? `ج ${item.volume} · ` : ''}ص {item.page}
                    </span>
                  </div>
                  <p className="text-xs font-serif text-slate-200 leading-relaxed line-clamp-4">
                    {item.textSnippet}
                  </p>
                  <div className="flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        dispatchEditorInsertion(
                          buildShamelaQuoteHtml(item),
                          'insert-at-cursor',
                          `إدراج نقل من ${item.bookTitle}`,
                          item.id
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-slate-950 text-[11px] font-extrabold transition-colors cursor-pointer"
                    >
                      {insertedId === item.id ? <Check size={12} /> : <Quote size={12} />}
                      <span>{insertedId === item.id ? 'تم الإدراج' : 'إدراج كنقل محقق'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. Deep Diagnostics Overlay Panel (takes full middle body cleanly without clipping composer) */}
      {showDiagnostics ? (
        <div
          id="ai-diagnostics-panel"
          className="flex-1 min-h-0 px-3.5 py-3 bg-[#1E293B] border-b border-amber-500/40 space-y-2.5 overflow-y-auto custom-scrollbar"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold text-amber-300 flex items-center gap-1.5">
              <Stethoscope size={14} />
              <span>التشخيص الشامل للاتصال والجاهزية</span>
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                id="ai-diagnostics-rerun-btn"
                type="button"
                disabled={runningDiagnostics}
                onClick={() => void handleRunDiagnostics()}
                className="px-2 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-[10.5px] font-bold cursor-pointer flex items-center gap-1"
              >
                <RefreshCw size={11} className={runningDiagnostics ? 'animate-spin' : ''} />
                <span>إعادة الفحص</span>
              </button>
              <button
                id="ai-diagnostics-close-btn"
                type="button"
                aria-label="إغلاق لوحة التشخيص والعودة للمحادثة"
                onClick={() => setShowDiagnostics(false)}
                className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[10.5px] font-bold cursor-pointer flex items-center gap-1"
              >
                <X size={12} />
                <span>إغلاق</span>
              </button>
            </div>
          </div>

          {runningDiagnostics ? (
            <div className="py-5 flex items-center justify-center gap-2 text-xs text-slate-300">
              <Loader2 size={16} className="animate-spin text-amber-400" />
              <span>جاري فحص المحرك والموديل وزمن الاستجابة وخادم الشاملة...</span>
            </div>
          ) : diagnosticsReport ? (
            <div className="space-y-2">
              <div
                className={`p-2.5 rounded-xl border text-xs font-bold ${
                  diagnosticsReport.engineOk && diagnosticsReport.modelOk
                    ? 'bg-emerald-950/60 border-emerald-700/70 text-emerald-200'
                    : 'bg-rose-950/60 border-rose-800/70 text-rose-200'
                }`}
              >
                {diagnosticsReport.message}
              </div>

              <div className="space-y-1.5">
                {[
                  diagnosticsReport.checks.engine,
                  diagnosticsReport.checks.model,
                  diagnosticsReport.checks.latency,
                  diagnosticsReport.checks.shamela,
                ].map((chk, idx) => (
                  <div
                    key={idx}
                    className="p-2 rounded-lg bg-slate-950/80 border border-slate-800 flex items-start gap-2 text-[11px]"
                  >
                    {chk.ok ? (
                      <CheckCircle2 size={14} className="text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle size={14} className="text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-200">{chk.label}</div>
                      <div className="text-slate-400 mt-0.5 break-words">{chk.detail}</div>
                    </div>
                  </div>
                ))}
              </div>

              {diagnosticsReport.actionHints.length > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-950/40 border border-amber-700/50 space-y-1">
                  <div className="text-[11px] font-extrabold text-amber-300">إرشادات الحل المقترحة:</div>
                  <ul className="list-disc pr-4 space-y-1 text-[11px] text-amber-100/90">
                    {diagnosticsReport.actionHints.map((hint, i) => (
                      <li key={i}>{hint}</li>
                    ))}
                  </ul>
                </div>
              )}

              <DebugLogExpander details={diagnosticsReport.rawDetails} />
            </div>
          ) : null}
        </div>
      ) : (
      /* 5. Messages Feed */
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3 custom-scrollbar">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center">
              <Sparkles size={20} />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-extrabold text-white font-serif">
                المساعد العلمي والباحث الذكي
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                متصل مباشرة بالمسألة الحالية <strong className="text-slate-200">«{masala.title || 'بدون عنوان'}»</strong>.
                يُولّد قوائم طي (/toggle)، نقولات موثّقة (/quote)، فوائد وتنبيهات، ويحفظ نسخة احتياطية في{' '}
                <span dir="ltr" className="font-mono text-emerald-300">Backups/</span> قبل أي إدراج.
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            if (isUser) {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="max-w-[92%] rounded-2xl rounded-tr-sm bg-amber-600/20 border border-amber-500/35 px-3.5 py-2.5 text-xs text-amber-50 leading-relaxed whitespace-pre-wrap">
                    {msg.content}
                  </div>
                </div>
              );
            }

            if (msg.isError) {
              return (
                <div
                  key={msg.id}
                  data-ai-error-card="true"
                  className="rounded-2xl bg-rose-950/55 border border-rose-800/80 p-3 space-y-2"
                >
                  <div className="flex items-start gap-2 text-xs font-bold text-rose-200">
                    <AlertTriangle size={15} className="text-rose-400 shrink-0 mt-0.5" />
                    <span>{msg.content}</span>
                  </div>
                  {msg.actionHint && (
                    <p className="text-[11px] text-rose-200/85 leading-relaxed pr-5">
                      {msg.actionHint}
                    </p>
                  )}
                  <div className="flex items-center gap-2 pr-5">
                    <button
                      type="button"
                      onClick={() => void handleRunDiagnostics()}
                      className="text-[11px] font-bold text-amber-300 hover:underline cursor-pointer"
                    >
                      تشغيل فحص الاتصال الشامل
                    </button>
                  </div>
                  <DebugLogExpander details={msg.debugDetails} />
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                data-ai-message-card="true"
                className="rounded-2xl bg-[#1E293B] border border-slate-700/80 p-3.5 space-y-2.5 shadow-sm"
              >
                <SafeScholarlyPreview html={msg.content} />

                {/* Verified Shamela Sources attached to this reply */}
                {msg.sources && msg.sources.length > 0 && (
                  <div className="pt-2 border-t border-slate-700/70 space-y-1.5">
                    <div className="text-[10.5px] font-bold text-amber-300">
                      مواضع موثّقة من المكتبة الشاملة:
                    </div>
                    {msg.sources.map((src, sIdx) => (
                      <div
                        key={sIdx}
                        className="p-2 rounded-lg bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-200 truncate">{src.bookTitle}</div>
                          <div className="text-slate-400 font-mono text-[10px]">
                            {src.volume ? `ج ${src.volume} · ` : ''}ص {src.page}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            dispatchEditorInsertion(
                              buildShamelaQuoteHtml({
                                id: `${msg.id}_src_${sIdx}`,
                                ...src,
                              }),
                              'insert-at-cursor',
                              `إدراج نقل من ${src.bookTitle}`
                            )
                          }
                          className="px-2 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-slate-950 font-extrabold text-[10.5px] shrink-0 cursor-pointer"
                        >
                          إدراج كنقل محقق
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Action Buttons below each AI response (routed through jami-apply-ai-edit) */}
                <div className="pt-2 border-t border-slate-700/70 flex items-center justify-between gap-1.5 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() =>
                        dispatchEditorInsertion(
                          msg.content,
                          'insert-at-cursor',
                          'إدراج من المساعد العلمي',
                          `${msg.id}_ins`
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-extrabold transition-colors cursor-pointer"
                    >
                      {insertedId === `${msg.id}_ins` ? <Check size={12} /> : <CornerDownLeft size={12} />}
                      <span>{insertedId === `${msg.id}_ins` ? 'تم الإدراج' : 'إدراج في المسألة'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        dispatchEditorInsertion(
                          msg.content,
                          'replace-selection',
                          'استبدال النص المحدد بالمساعد العلمي',
                          `${msg.id}_rep`
                        )
                      }
                      title="استبدال النص المظلّل حالياً في المحرر (مع نسخة احتياطية تلقائية في Backups)"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      <Replace size={11} />
                      <span>استبدال المحدد</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCopyMessage(msg)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    {copiedId === msg.id ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                    <span>{copiedId === msg.id ? 'نُسخ' : 'نسخ'}</span>
                  </button>
                </div>
              </div>
            );
          })
        )}

        {isSending && (
          <div className="rounded-2xl bg-[#1E293B] border border-slate-700/70 p-3 flex items-center gap-2 text-xs text-amber-300">
            <Loader2 size={14} className="animate-spin shrink-0" />
            <span>جاري التحرير العلمي عبر {AI_PROVIDER_PRESETS[effectiveAi.provider].shortLabel}...</span>
          </div>
        )}
        <div ref={feedEndRef} />
      </div>
      )}

      {/* 6. Composer Footer */}
      <div className="p-3 bg-[#1E293B] border-t border-slate-700/80 space-y-2 shrink-0">
        <div className="flex items-center justify-between text-[10.5px] text-slate-400 px-0.5">
          <span className="inline-flex items-center gap-1 text-emerald-300/90">
            <ShieldCheck size={12} />
            <span>أي إدراج يحفظ نسخة تلقائية في Backups</span>
          </span>
          <span className="font-mono truncate max-w-[140px]" dir="ltr">
            {effectiveAi.selectedModel || 'Auto Model'}
          </span>
        </div>

        <div className="flex items-end gap-2">
          <textarea
            id="ai-chat-input"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="اطلب تحرير مسألة، تخريج أثر، أو صياغة قوائم مطوية..."
            className="flex-1 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500 resize-none leading-relaxed"
          />
          <button
            id="ai-chat-send-btn"
            type="button"
            disabled={isSending || !input.trim()}
            onClick={() => void handleSend()}
            aria-label="إرسال للمساعد العلمي"
            className="h-10 w-10 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 flex items-center justify-center transition-colors cursor-pointer shrink-0 shadow-sm"
          >
            {isSending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          </button>
        </div>
      </div>
    </aside>
  );
};
