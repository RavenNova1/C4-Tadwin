import { AiChatMessage, AiDiagnosticsReport, AiProviderType, AiSettings } from '../types';
import {
  API_ENDPOINTS,
  type AiChatResponse,
  type AiModelsResponse,
  type MasalaChatContext,
  type ShamelaSearchResponse,
} from '../shared/apiContract';

export type { AiChatResponse, AiModelsResponse, MasalaChatContext, ShamelaSearchResponse };

export const aiService = {
  async fetchModels(
    provider: AiProviderType,
    endpoint: string,
    apiKey?: string
  ): Promise<AiModelsResponse> {
    const headers: Record<string, string> = {};
    if (apiKey && apiKey.trim()) {
      headers['x-ai-api-key'] = apiKey.trim();
    }
    const res = await fetch(API_ENDPOINTS.ai.models(provider, endpoint), {
      method: 'GET',
      headers,
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(res.ok && data?.success),
      models: Array.isArray(data?.models) ? data.models : [],
      provider: data?.provider || provider,
      endpoint: data?.endpoint || endpoint,
      latencyMs: typeof data?.latencyMs === 'number' ? data.latencyMs : undefined,
      error: data?.error,
      actionHint: data?.actionHint,
      debugDetails: data?.debugDetails || data?.rawDetails,
    };
  },

  async runDiagnostics(overrideConfig?: Partial<AiSettings>): Promise<AiDiagnosticsReport> {
    const res = await fetch(API_ENDPOINTS.ai.diagnostics, {
      method: overrideConfig ? 'POST' : 'GET',
      headers: overrideConfig ? { 'Content-Type': 'application/json' } : undefined,
      body: overrideConfig ? JSON.stringify({ aiConfig: overrideConfig }) : undefined,
    });
    const data = await res.json();
    return data as AiDiagnosticsReport;
  },

  async sendMessage(
    messages: Array<Pick<AiChatMessage, 'role' | 'content'>>,
    currentMasalaContext: MasalaChatContext,
    options?: {
      aiConfig?: Partial<AiSettings>;
      shamelaKeywords?: string;
      includeShamelaSearch?: boolean;
    }
  ): Promise<AiChatResponse> {
    const res = await fetch(API_ENDPOINTS.ai.chat, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        currentMasalaContext,
        aiConfig: options?.aiConfig,
        shamelaKeywords: options?.shamelaKeywords,
        includeShamelaSearch: options?.includeShamelaSearch,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      return {
        success: false,
        error: data?.error || 'تعذر إكمال المحادثة مع المساعد العلمي.',
        actionHint: data?.actionHint,
        category: data?.category,
        debugDetails: data?.debugDetails || data?.rawDetails,
      };
    }
    return {
      success: true,
      reply: data.reply || '',
      model: data.model,
      provider: data.provider,
      latencyMs: data.latencyMs,
      sources: Array.isArray(data.sources) ? data.sources : undefined,
      debugDetails: data.debugDetails,
    };
  },

  async searchShamela(
    keywords: string,
    options?: {
      bookQueries?: string[];
      authorQueries?: string[];
      shamelaMcpEndpoint?: string;
    }
  ): Promise<ShamelaSearchResponse> {
    const res = await fetch(API_ENDPOINTS.ai.shamelaSearch, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        keywords,
        bookQueries: options?.bookQueries,
        authorQueries: options?.authorQueries,
        shamelaMcpEndpoint: options?.shamelaMcpEndpoint,
      }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(res.ok && data?.success),
      results: Array.isArray(data?.results) ? data.results : [],
      latencyMs: typeof data?.latencyMs === 'number' ? data.latencyMs : undefined,
      error: data?.error,
      actionHint: data?.actionHint,
      debugDetails: data?.debugDetails || data?.rawDetails,
    };
  },
};
