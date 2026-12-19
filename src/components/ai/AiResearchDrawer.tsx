import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  RefreshCw,
  Send,
  Copy,
  Check,
  X,
  ChevronDown,
  ChevronUp,
  Trash2,
  CornerDownLeft,
  Replace,
  Square,
  AlertCircle,
  Brain,
} from 'lucide-react';
import { AiProviderType, AiSettings, Masala } from '../../types';
import {
  DEFAULT_AI_SETTINGS,
  DEFAULT_AI_SYSTEM_PROMPT,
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

interface DrawerMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thinking?: string;
  model?: string;
  error?: string;
  isStreaming?: boolean;
}

const QUICK_PROMPTS = [
  { label: 'لخّص المسألة', prompt: 'لخّص أهم نقاط هذه المسألة العلمية في نقاط مركزة ومنظمة.' },
  { label: 'دقّق الصياغة', prompt: 'راجع صياغة النص التالي لغوياً وعلمياً واقترح تحسيناً واضحاً مع الحفاظ على المعنى.' },
  { label: 'استخرج الفوائد', prompt: 'استخرج أبرز الفوائد والضوابط العلمية من هذا النص.' },
  { label: 'رتّب في مطويات', prompt: 'أعد ترتيب هذه الأفكار في عناوين واضحة ونقاط مرتبة تصلح للإدراج في المسألة.' },
];

function plainTextToSimpleHtml(text: string): string {
  const trimmed = (text || '').trim();
  if (/<(?:p|details|div|h[1-6]|ul|ol|blockquote|span)\b/i.test(trimmed)) {
    return sanitizeAiHtmlForEditor(trimmed);
  }
  const escaped = trimmed
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const html = escaped
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
  return sanitizeAiHtmlForEditor(html);
}

export const AiResearchDrawer: React.FC<AiResearchDrawerProps> = ({
  isOpen,
  masala,
  getSelectedText,
  aiSettings,
  onUpdateAiSettings,
  onClose,
}) => {
  const cfg = useMemo(
    () => sanitizeAiSettings(aiSettings || DEFAULT_AI_SETTINGS, DEFAULT_AI_SETTINGS),
    [aiSettings]
  );

  const [messages, setMessages] = useState<DrawerMessage[]>([]);
  const [input, setInput] = useState('');
  const [includeMasalaContext, setIncludeMasalaContext] = useState(true);
  const [fastMode, setFastMode] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isRefreshingModels, setIsRefreshingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});

  const abortRef = useRef<AbortController | null>(null);
  const refreshModelsSeqRef = useRef(0);
  const feedEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
    }
  }, [messages.length, isOpen, scrollToBottom]);

  const handleRefreshModels = useCallback(async () => {
    const reqSeq = ++refreshModelsSeqRef.current;
    setIsRefreshingModels(true);
    setModelsError(null);
    try {
      const res = await aiService.fetchModels(cfg.provider, cfg.endpoint, cfg.apiKey);
      if (refreshModelsSeqRef.current !== reqSeq) return;
      if (res.success && res.models.length > 0) {
        const nextSelected =
          cfg.selectedModel && res.models.includes(cfg.selectedModel)
            ? cfg.selectedModel
            : res.models[0];
        onUpdateAiSettings({
          availableModels: res.models,
          selectedModel: nextSelected,
        });
      } else {
        setModelsError(res.error || 'لم يتم العثور على نماذج متاحة.');
      }
    } catch {
      if (refreshModelsSeqRef.current !== reqSeq) return;
      setModelsError('تعذر الاتصال بخادم الذكاء الاصطناعي.');
    } finally {
      if (refreshModelsSeqRef.current === reqSeq) {
        setIsRefreshingModels(false);
      }
    }
  }, [cfg.provider, cfg.endpoint, cfg.apiKey, cfg.selectedModel, onUpdateAiSettings]);

  // Auto-discover models when drawer opens if none loaded yet
  useEffect(() => {
    if (isOpen && cfg.availableModels.length === 0 && !isRefreshingModels) {
      void handleRefreshModels();
    }
  }, [isOpen, cfg.availableModels.length]);

  useEffect(() => {
    if (!isOpen && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setIsStreaming(false);
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!isOpen) return null;

  const handleStopStreaming = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
    setMessages((prev) =>
      prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
    );
  };

  const handleSwitchProvider = (nextProvider: AiProviderType) => {
    if (nextProvider === cfg.provider) return;
    handleStopStreaming();
    refreshModelsSeqRef.current += 1;
    setIsRefreshingModels(false);
    setModelsError(null);
    onUpdateAiSettings({
      provider: nextProvider,
      endpoint: getDefaultEndpointForProvider(nextProvider),
      availableModels: [],
      selectedModel: '',
    });
  };

  const handleSend = async (overridePrompt?: string) => {
    const text = (overridePrompt ?? input).trim();
    if (!text || isStreaming) return;

    const selected = getSelectedText().trim();
    let fullUserPrompt = text;
    if (selected) {
      fullUserPrompt = `${text}\n\n--- النص المحدد من المسألة ---\n${selected}`;
    } else if (includeMasalaContext && (masala.plainText || masala.title)) {
      const snippet = (masala.plainText || '').trim().slice(0, 6000);
      fullUserPrompt = `${text}\n\n--- المسألة الحالية: ${masala.title || 'بدون عنوان'} ---\n${snippet}`;
    }

    const userMsg: DrawerMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: text,
    };
    const assistantId = `a_${Date.now() + 1}`;
    const assistantMsg: DrawerMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      thinking: '',
      model: cfg.selectedModel || cfg.provider,
      isStreaming: true,
    };

    const historyPayload = [
      ...messages
        .filter((m) => !m.error && m.content.trim().length > 0)
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content })),
      { role: 'user' as const, content: fullUserPrompt },
    ];

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    if (!overridePrompt) setInput('');
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const effectivePrompt = cfg.systemPrompt?.trim() || DEFAULT_AI_SYSTEM_PROMPT;

    await aiService.streamMessage(historyPayload, {
      aiConfig: cfg,
      model: cfg.selectedModel,
      systemPrompt: effectivePrompt,
      fastMode,
      signal: controller.signal,
      onThinking: (delta) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, thinking: (m.thinking || '') + delta } : m
          )
        );
      },
      onContent: (delta) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + delta } : m))
        );
      },
      onError: (errMsg) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, error: errMsg, isStreaming: false } : m
          )
        );
      },
      onDone: () => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
        );
      },
    });

    if (abortRef.current === controller) {
      abortRef.current = null;
      setIsStreaming(false);
    }
    setMessages((prev) =>
      prev.map((m) => (m.id === assistantId ? { ...m, isStreaming: false } : m))
    );
  };

  const handleInsertIntoEditor = (text: string, mode: 'insert' | 'replace') => {
    const html = plainTextToSimpleHtml(text);
    window.dispatchEvent(
      new CustomEvent('jami-ai-insert-editor', {
        detail: { html, mode },
      })
    );
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <aside
      dir="rtl"
      data-testid="ai-research-drawer"
      className="w-[380px] max-w-full h-full border-r border-[#D5CEC2] bg-[#F2EFE8] text-stone-900 flex flex-col shrink-0 shadow-lg"
    >
      {/* Header */}
      <div className="px-4 py-3 bg-[#EFECE6] border-b border-[#D5CEC2] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-stone-700 shrink-0" />
          <h3 className="text-sm font-bold text-stone-900 truncate">المساعد العلمي</h3>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                handleStopStreaming();
                setMessages([]);
              }}
              title="مسح المحادثة"
              className="p-1.5 rounded-lg text-stone-500 hover:text-rose-700 hover:bg-[#E2DDD3] transition cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            title="إغلاق"
            className="p-1.5 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-[#E2DDD3] transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Live Provider & Model Bar */}
      <div className="px-3 py-2.5 bg-[#E9E5DC] border-b border-[#D5CEC2] space-y-2">
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ['lmstudio', 'LM Studio محلي'],
              ['ollama', 'Ollama محلي'],
              ['gemini', 'Google Gemini'],
              ['custom_openai', 'OpenAI / مخصص'],
            ] as Array<[AiProviderType, string]>
          ).map(([pid, label]) => (
            <button
              key={pid}
              type="button"
              onClick={() => handleSwitchProvider(pid)}
              className={`py-1 px-2 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
                cfg.provider === pid
                  ? 'bg-stone-800 text-[#F5F2EB] border-stone-800'
                  : 'bg-[#F5F2EB] text-stone-700 border-[#CFC8BB] hover:bg-[#E2DDD3]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {cfg.availableModels.length > 0 ? (
            <select
              dir="ltr"
              value={cfg.selectedModel}
              onChange={(e) => onUpdateAiSettings({ selectedModel: e.target.value })}
              className="flex-1 min-w-0 bg-[#F5F2EB] border border-[#CFC8BB] rounded-lg px-2.5 py-1.5 text-xs font-mono text-stone-900 focus:outline-none focus:border-stone-500"
            >
              {cfg.availableModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              dir="ltr"
              value={cfg.selectedModel}
              onChange={(e) => onUpdateAiSettings({ selectedModel: e.target.value })}
              placeholder={
                cfg.provider === 'gemini' ? 'gemini-2.5-flash' : 'اضغط تحديث لاكتشاف نماذج LM Studio'
              }
              className="flex-1 min-w-0 bg-[#F5F2EB] border border-[#CFC8BB] rounded-lg px-2.5 py-1.5 text-xs font-mono text-stone-900 focus:outline-none focus:border-stone-500"
            />
          )}
          <button
            type="button"
            onClick={() => void handleRefreshModels()}
            disabled={isRefreshingModels}
            title="تحديث قائمة النماذج"
            className="p-1.5 rounded-lg bg-[#F5F2EB] hover:bg-[#E2DDD3] border border-[#CFC8BB] text-stone-700 transition cursor-pointer disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingModels ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {modelsError && (
          <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{modelsError}</span>
          </div>
        )}
      </div>

      {/* Chat Feed */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3 custom-scrollbar">
        {messages.length === 0 ? (
          <div className="py-6 space-y-4">
            <div className="text-center space-y-1.5">
              <div className="text-sm font-bold text-stone-800">جاهز للمساعدة البحثية</div>
              <p className="text-xs text-stone-600 leading-relaxed">
                بث حي مباشر بدون انقطاع — يمكنك طرح أي سؤال أو طلب صياغة أو تلخيص للمسألة الحالية.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {QUICK_PROMPTS.map((qp) => (
                <button
                  key={qp.label}
                  type="button"
                  onClick={() => void handleSend(qp.prompt)}
                  className="p-2.5 rounded-xl bg-[#E9E5DC] hover:bg-[#E2DDD3] border border-[#D5CEC2] text-right text-xs font-semibold text-stone-800 transition cursor-pointer"
                >
                  {qp.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            const hasThinking = Boolean(msg.thinking && msg.thinking.trim().length > 0);
            const isThinkingOpen = Boolean(expandedThinking[msg.id]);

            return (
              <div
                key={msg.id}
                className={`rounded-xl p-3 space-y-2 ${
                  isUser
                    ? 'bg-[#E3DDD2] border border-[#CFC8BB] mr-6'
                    : 'bg-[#F5F2EB] border border-[#D5CEC2] ml-2'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] text-stone-500">
                  <span className="font-bold text-stone-700">
                    {isUser ? 'أنت' : msg.model || 'المساعد العلمي'}
                  </span>
                  {msg.isStreaming && (
                    <span className="text-emerald-700 font-semibold animate-pulse">
                      يكتب الآن...
                    </span>
                  )}
                </div>

                {hasThinking && (
                  <div className="rounded-lg bg-[#E9E5DC] border border-[#D5CEC2] overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedThinking((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                      }
                      className="w-full px-2.5 py-1.5 flex items-center justify-between text-xs font-semibold text-stone-700 hover:bg-[#E2DDD3] cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <Brain className="w-3.5 h-3.5 text-stone-600" />
                        <span>مسار التفكير</span>
                      </span>
                      {isThinkingOpen ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {isThinkingOpen && (
                      <div className="px-2.5 py-2 text-xs text-stone-600 whitespace-pre-wrap leading-relaxed border-t border-[#D5CEC2] max-h-48 overflow-y-auto">
                        {msg.thinking}
                      </div>
                    )}
                  </div>
                )}

                {msg.error ? (
                  <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg p-2.5 leading-relaxed">
                    {msg.error}
                  </div>
                ) : (
                  <div className="text-[13.5px] text-stone-900 whitespace-pre-wrap leading-relaxed">
                    {msg.content || (msg.isStreaming ? '...' : '')}
                  </div>
                )}

                {!isUser && !msg.isStreaming && msg.content.trim().length > 0 && (
                  <div className="flex items-center gap-1.5 pt-1.5 border-t border-[#D5CEC2]/80 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleInsertIntoEditor(msg.content, 'insert')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-stone-800 hover:bg-stone-900 text-[#F5F2EB] text-xs font-semibold transition cursor-pointer"
                    >
                      <CornerDownLeft className="w-3 h-3" />
                      <span>إدراج في المسألة</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleInsertIntoEditor(msg.content, 'replace')}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#E9E5DC] hover:bg-[#E2DDD3] border border-[#CFC8BB] text-stone-800 text-xs font-semibold transition cursor-pointer"
                    >
                      <Replace className="w-3 h-3" />
                      <span>استبدال المحدد</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(msg.id, msg.content)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#E9E5DC] hover:bg-[#E2DDD3] border border-[#CFC8BB] text-stone-700 text-xs font-semibold transition cursor-pointer mr-auto"
                    >
                      {copiedId === msg.id ? (
                        <Check className="w-3 h-3 text-emerald-700" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedId === msg.id ? 'نُسخ' : 'نسخ'}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
        <div ref={feedEndRef} />
      </div>

      {/* Composer */}
      <div className="p-3 bg-[#EFECE6] border-t border-[#D5CEC2] space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className="flex items-center gap-1.5 text-xs text-stone-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeMasalaContext}
              onChange={(e) => setIncludeMasalaContext(e.target.checked)}
              className="w-3.5 h-3.5 accent-stone-900 rounded cursor-pointer"
            />
            <span>قراءة المسألة الحالية</span>
          </label>
          <label
            title="يعطّل التفكير المطوّل لتسريع الإجابة بشكل كبير"
            className="flex items-center gap-1.5 text-xs text-stone-700 cursor-pointer select-none"
          >
            <input
              type="checkbox"
              checked={fastMode}
              onChange={(e) => setFastMode(e.target.checked)}
              className="w-3.5 h-3.5 accent-stone-900 rounded cursor-pointer"
            />
            <span>وضع سريع (بدون تفكير)</span>
          </label>
        </div>

        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="اكتب سؤالك أو طلبك العلمي..."
            className="flex-1 bg-[#F5F2EB] border border-[#CFC8BB] focus:border-stone-500 rounded-xl px-3 py-2 text-[13px] text-stone-900 placeholder:text-stone-500 resize-none focus:outline-none"
          />
          {isStreaming ? (
            <button
              type="button"
              onClick={handleStopStreaming}
              title="إيقاف التوليد"
              className="h-10 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>إيقاف</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={!input.trim()}
              title="إرسال (Enter)"
              className="h-10 px-3.5 rounded-xl bg-stone-800 hover:bg-stone-900 disabled:opacity-45 text-[#F5F2EB] font-semibold text-xs flex items-center gap-1.5 transition cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>إرسال</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
