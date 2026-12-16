import { AiChatMessage, AiDiagnosticsReport, AiProviderType, AiSettings } from '../types';
import {
  API_ENDPOINTS,
  type AiChatResponse,
  type AiModelsResponse,
  type MasalaChatContext,
  type ShamelaSearchResponse,
} from '../shared/apiContract';

export type { AiChatResponse, AiModelsResponse, MasalaChatContext, ShamelaSearchResponse };

export interface StreamAiHandlers {
  aiConfig?: Partial<AiSettings>;
  model?: string;
  systemPrompt?: string;
  fastMode?: boolean;
  signal?: AbortSignal;
  onThinking?: (delta: string) => void;
  onContent?: (delta: string) => void;
  onError?: (message: string) => void;
  onDone?: () => void;
}

export const aiService = {
  async fetchModels(
    provider: AiProviderType,
    endpoint: string,
    apiKey?: string
  ): Promise<AiModelsResponse> {
    const headers: Record<string, string> = {};
    if (apiKey && apiKey.trim()) {
      headers['x-aljami-ai-key'] = apiKey.trim();
    }
    const res = await fetch(API_ENDPOINTS.ai.models(provider, endpoint), {
      method: 'GET',
      headers,
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(res.ok && (data?.success || data?.ok)),
      models: Array.isArray(data?.models) ? data.models : [],
      provider: data?.provider || provider,
      endpoint: data?.endpoint || data?.endpointUrl || endpoint,
      latencyMs: typeof data?.latencyMs === 'number' ? data.latencyMs : undefined,
      error: data?.error,
      actionHint: data?.actionHint,
      debugDetails: data?.debugDetails || data?.rawDetails,
    };
  },

  async runDiagnostics(overrideConfig?: Partial<AiSettings>): Promise<AiDiagnosticsReport> {
    const headers: Record<string, string> = {};
    if (overrideConfig) {
      headers['Content-Type'] = 'application/json';
      if (overrideConfig.apiKey && overrideConfig.apiKey.trim()) {
        headers['x-aljami-ai-key'] = overrideConfig.apiKey.trim();
      }
    }
    const res = await fetch(API_ENDPOINTS.ai.diagnostics, {
      method: overrideConfig ? 'POST' : 'GET',
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      body: overrideConfig ? JSON.stringify({ settings: overrideConfig }) : undefined,
    });
    const data = await res.json();
    return data as AiDiagnosticsReport;
  },

  async streamMessage(
    messages: Array<Pick<AiChatMessage, 'role' | 'content'>>,
    options: StreamAiHandlers
  ): Promise<{ ok: boolean; error?: string }> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    };
    const apiKey = options.aiConfig?.apiKey?.trim();
    if (apiKey) {
      headers['x-aljami-ai-key'] = apiKey;
    }

    let res: Response;
    try {
      res = await fetch(API_ENDPOINTS.ai.chatStream, {
        method: 'POST',
        headers,
        signal: options.signal,
        body: JSON.stringify({
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          model: options.model,
          systemPrompt: options.systemPrompt,
          fastMode: options.fastMode ?? true,
          settings: options.aiConfig,
        }),
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, error: 'تم إيقاف التوليد.' };
      }
      const msg = 'تعذر الاتصال بالخادم المحلي للذكاء الاصطناعي.';
      options.onError?.(msg);
      return { ok: false, error: msg };
    }

    if (!res.ok || !res.body) {
      const msg = `تعذر بدء البث (${res.status}).`;
      options.onError?.(msg);
      return { ok: false, error: msg };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let gotDone = false;
    let streamError: string | undefined;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nlIdx: number;
        while ((nlIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nlIdx).trim();
          buffer = buffer.slice(nlIdx + 1);
          if (!line || line.startsWith(':')) continue;
          const jsonStr = line.startsWith('data:') ? line.slice(5).trim() : line;
          if (!jsonStr || jsonStr === '[DONE]') continue;

          let ev: any;
          try {
            ev = JSON.parse(jsonStr);
          } catch {
            continue;
          }

          if (ev.type === 'thinking' && typeof ev.text === 'string') {
            options.onThinking?.(ev.text);
          } else if (ev.type === 'content' && typeof ev.text === 'string') {
            options.onContent?.(ev.text);
          } else if (ev.type === 'error') {
            streamError = String(ev.error || 'حدث خطأ أثناء التوليد.');
            options.onError?.(streamError);
            return { ok: false, error: streamError };
          } else if (ev.type === 'done') {
            gotDone = true;
            options.onDone?.();
          }
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, error: 'تم إيقاف التوليد.' };
      }
      const msg = 'انقطع البث أثناء القراءة.';
      options.onError?.(msg);
      return { ok: false, error: msg };
    }

    if (!gotDone && !streamError) {
      options.onDone?.();
    }
    return { ok: !streamError, error: streamError };
  },

  async sendMessage(
    messages: Array<Pick<AiChatMessage, 'role' | 'content'>>,
    _currentMasalaContext: MasalaChatContext,
    options?: {
      aiConfig?: Partial<AiSettings>;
    }
  ): Promise<AiChatResponse> {
    const res = await fetch(API_ENDPOINTS.ai.chat, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        settings: options?.aiConfig,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !(data?.success || data?.ok)) {
      return {
        success: false,
        error: data?.error || 'تعذر إكمال المحادثة مع المساعد العلمي.',
      };
    }
    return {
      success: true,
      reply: data.reply || data.content || '',
      model: data.model,
      provider: data.provider,
    };
  },

  async searchShamela(
    keywords: string,
    options?: {
      shamelaMcpEndpoint?: string;
    }
  ): Promise<ShamelaSearchResponse> {
    const res = await fetch(API_ENDPOINTS.ai.shamelaSearch, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: keywords,
        settings: options?.shamelaMcpEndpoint
          ? { shamelaMcpUrl: options.shamelaMcpEndpoint }
          : undefined,
      }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(res.ok && (data?.success || data?.ok)),
      results: Array.isArray(data?.results) ? data.results : [],
      error: data?.error,
    };
  },
};
