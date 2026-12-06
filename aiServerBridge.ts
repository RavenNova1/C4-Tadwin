import {
  AiDebugDetails,
  AiDiagnosticsReport,
  AiProviderType,
  AiSettings,
  ShamelaSearchResult,
} from './src/types';
import {
  DEFAULT_AI_SETTINGS,
  classifyAiErrorArabic,
  extractModelIdsFromPayload,
  getDefaultEndpointForProvider,
  redactSecretsFromDebugObject,
  sanitizeAiSettings,
  validateAiEndpointUrl,
} from './src/utils/aiHelpers';

function buildAuthHeaders(provider: AiProviderType, apiKey?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const effectiveKey =
    (apiKey && apiKey.trim()) ||
    (provider === 'gemini' && process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.trim() : '');
  if (effectiveKey) {
    headers['Authorization'] = `Bearer ${effectiveKey}`;
  }
  return headers;
}

function extractNetworkErrorCode(err: any): string | null {
  return (
    err?.cause?.code ||
    err?.code ||
    (err?.name === 'AbortError' ? 'ETIMEDOUT' : null) ||
    null
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchDynamicModels(params: {
  provider: AiProviderType;
  endpoint?: string;
  apiKey?: string;
  timeoutMs?: number;
}): Promise<{
  success: boolean;
  models: string[];
  provider: AiProviderType;
  endpoint: string;
  latencyMs: number;
  httpStatus: number | null;
  error?: string;
  actionHint?: string;
  category?: string;
  debugDetails: AiDebugDetails;
}> {
  const provider = params.provider || 'lmstudio';
  const rawEndpoint = (params.endpoint || '').trim() || getDefaultEndpointForProvider(provider);
  const validation = validateAiEndpointUrl(rawEndpoint);
  if (!validation.valid || !validation.normalized) {
    return {
      success: false,
      models: [],
      provider,
      endpoint: rawEndpoint,
      latencyMs: 0,
      httpStatus: 400,
      error: validation.error || 'عنوان الخادم غير صالح',
      actionHint: 'أدخل عنوان خادم يبدأ بـ http:// أو https:// (مثل http://localhost:1234/v1).',
      category: 'unknown',
      debugDetails: redactSecretsFromDebugObject({
        provider,
        endpoint: rawEndpoint,
        httpStatus: 400,
        rawError: validation.error,
      }),
    };
  }

  const endpoint = validation.normalized;
  const modelsUrl = `${endpoint}/models`;
  const timeoutMs = params.timeoutMs ?? 6000;
  const startedAt = Date.now();
  const headers = buildAuthHeaders(provider, params.apiKey);

  try {
    const response = await fetchWithTimeout(modelsUrl, { method: 'GET', headers }, timeoutMs);
    const latencyMs = Date.now() - startedAt;
    const rawText = await response.text();
    let parsed: any = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      // Fallback for Ollama if /v1/models fails: check native /api/tags
      if (provider === 'ollama') {
        try {
          const origin = new URL(endpoint).origin;
          const tagsRes = await fetchWithTimeout(`${origin}/api/tags`, { method: 'GET' }, timeoutMs);
          if (tagsRes.ok) {
            const tagsJson = await tagsRes.json();
            const ollamaModels = extractModelIdsFromPayload(tagsJson);
            return {
              success: true,
              models: ollamaModels,
              provider,
              endpoint,
              latencyMs: Date.now() - startedAt,
              httpStatus: tagsRes.status,
              debugDetails: redactSecretsFromDebugObject({
                provider,
                endpoint: `${origin}/api/tags`,
                httpStatus: tagsRes.status,
                latencyMs: Date.now() - startedAt,
                rawResponse: { count: ollamaModels.length },
              }),
            };
          }
        } catch {
          // fall through to primary error
        }
      }

      const classified = classifyAiErrorArabic({
        status: response.status,
        body: rawText.slice(0, 600),
        provider,
        endpoint,
      });

      return {
        success: false,
        models: [],
        provider,
        endpoint,
        latencyMs,
        httpStatus: response.status,
        error: classified.summary,
        actionHint: classified.actionHint,
        category: classified.category,
        debugDetails: redactSecretsFromDebugObject({
          provider,
          endpoint: modelsUrl,
          httpStatus: response.status,
          latencyMs,
          rawResponse: parsed ?? rawText.slice(0, 800),
        }),
      };
    }

    let models = extractModelIdsFromPayload(parsed);

    // If Ollama returned empty on /v1/models, double-check /api/tags
    if (provider === 'ollama' && models.length === 0) {
      try {
        const origin = new URL(endpoint).origin;
        const tagsRes = await fetchWithTimeout(`${origin}/api/tags`, { method: 'GET' }, 3500);
        if (tagsRes.ok) {
          const tagsJson = await tagsRes.json();
          models = extractModelIdsFromPayload(tagsJson);
        }
      } catch {
        // keep empty list
      }
    }

    return {
      success: true,
      models,
      provider,
      endpoint,
      latencyMs,
      httpStatus: response.status,
      debugDetails: redactSecretsFromDebugObject({
        provider,
        endpoint: modelsUrl,
        httpStatus: response.status,
        latencyMs,
        rawResponse: { count: models.length, models: models.slice(0, 25) },
      }),
    };
  } catch (err: any) {
    const latencyMs = Date.now() - startedAt;
    const code = extractNetworkErrorCode(err);
    const classified = classifyAiErrorArabic({
      code,
      message: err?.message,
      provider,
      endpoint,
    });
    return {
      success: false,
      models: [],
      provider,
      endpoint,
      latencyMs,
      httpStatus: null,
      error: classified.summary,
      actionHint: classified.actionHint,
      category: classified.category,
      debugDetails: redactSecretsFromDebugObject({
        provider,
        endpoint: modelsUrl,
        httpStatus: null,
        errorCode: code,
        latencyMs,
        rawError: err?.cause?.message || err?.message || String(err),
      }),
    };
  }
}

function normalizeShamelaResults(rawPayload: unknown): ShamelaSearchResult[] {
  const results: ShamelaSearchResult[] = [];
  if (!rawPayload) return results;

  const pushEntry = (item: any, idx: number) => {
    if (!item || typeof item !== 'object') return;
    const bookTitle = String(
      item.bookTitle || item.book_title || item.bookName || item.book_name || item.title || item.book || ''
    ).trim();
    const author = String(item.author || item.author_name || item.authorName || '').trim() || undefined;
    const volume =
      item.volume !== undefined && item.volume !== null && String(item.volume).trim() !== ''
        ? String(item.volume).trim()
        : item.part !== undefined && item.part !== null && String(item.part).trim() !== ''
          ? String(item.part).trim()
          : undefined;
    const page = String(item.page ?? item.page_number ?? item.pageNumber ?? '').trim() || '—';
    const textSnippet = String(
      item.textSnippet || item.text_snippet || item.text || item.snippet || item.content || item.excerpt || ''
    ).trim();

    if (!bookTitle && !textSnippet) return;
    results.push({
      id: String(item.id || `shamela_${Date.now()}_${idx}`),
      bookTitle: bookTitle || 'المكتبة الشاملة',
      author,
      volume,
      page,
      textSnippet,
      bookId: item.bookId ?? item.book_id,
    });
  };

  // Case 1: Direct array or { results / items / hits }
  const directList = Array.isArray(rawPayload)
    ? rawPayload
    : (rawPayload as any)?.results ||
      (rawPayload as any)?.items ||
      (rawPayload as any)?.hits ||
      (rawPayload as any)?.data;
  if (Array.isArray(directList)) {
    directList.forEach((item, idx) => pushEntry(item, idx));
    return results;
  }

  // Case 2: Standard MCP JSON-RPC tools/call response: { result: { content: [{ type: 'text', text: '...' }] } }
  const mcpContent = (rawPayload as any)?.result?.content || (rawPayload as any)?.content;
  if (Array.isArray(mcpContent)) {
    mcpContent.forEach((block: any, idx: number) => {
      if (block?.type === 'text' && typeof block.text === 'string') {
        const trimmed = block.text.trim();
        if (!trimmed) return;
        try {
          const parsedInner = JSON.parse(trimmed);
          const nested = normalizeShamelaResults(parsedInner);
          if (nested.length > 0) {
            results.push(...nested);
            return;
          }
        } catch {
          // Plain text evidence block returned by shamela_find
        }
        results.push({
          id: `shamela_mcp_${Date.now()}_${idx}`,
          bookTitle: 'نتيجة من المكتبة الشاملة (MCP)',
          page: '—',
          textSnippet: trimmed,
        });
      } else if (block && typeof block === 'object') {
        pushEntry(block, idx);
      }
    });
  }

  return results;
}

export async function probeShamelaMcp(params: {
  enabled: boolean;
  endpoint?: string;
}): Promise<{
  ok: boolean;
  enabled: boolean;
  detail: string;
  latencyMs: number;
  tools: string[];
  rawDetails?: Record<string, unknown>;
}> {
  if (!params.enabled) {
    return {
      ok: false,
      enabled: false,
      detail: 'ربط المكتبة الشاملة (Shamela MCP) معطّل من الإعدادات',
      latencyMs: 0,
      tools: [],
    };
  }

  const rawEndpoint = (params.endpoint || '').trim() || 'http://localhost:3100';
  const validation = validateAiEndpointUrl(rawEndpoint);
  if (!validation.valid || !validation.normalized) {
    return {
      ok: false,
      enabled: true,
      detail: validation.error || 'عنوان خادم المكتبة الشاملة غير صالح',
      latencyMs: 0,
      tools: [],
    };
  }

  const base = validation.normalized;
  const startedAt = Date.now();
  const candidates = [
    { url: `${base}/mcp`, method: 'POST' as const },
    { url: base, method: 'POST' as const },
    { url: `${base}/health`, method: 'GET' as const },
  ];

  let lastError = '';
  for (const candidate of candidates) {
    try {
      const res = await fetchWithTimeout(
        candidate.url,
        candidate.method === 'POST'
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/list',
                params: {},
              }),
            }
          : { method: 'GET', headers: { Accept: 'application/json' } },
        2500
      );

      if (res.ok) {
        const latencyMs = Date.now() - startedAt;
        const json = await res.json().catch(() => null);
        const tools: string[] = Array.isArray(json?.result?.tools)
          ? json.result.tools.map((t: any) => String(t?.name || '')).filter(Boolean)
          : [];
        return {
          ok: true,
          enabled: true,
          detail:
            tools.length > 0
              ? `خادم Shamela MCP جاهز (${tools.slice(0, 3).join('، ')})`
              : 'خادم Shamela MCP متصل وجاهز للاستعلام',
          latencyMs,
          tools,
          rawDetails: { endpoint: candidate.url, status: res.status, tools },
        };
      }
      lastError = `HTTP ${res.status} from ${candidate.url}`;
    } catch (err: any) {
      lastError = `${extractNetworkErrorCode(err) || 'ERR'}: ${err?.message || String(err)}`;
    }
  }

  return {
    ok: false,
    enabled: true,
    detail: `خادم Shamela MCP غير متصل على ${base} (اختياري للبحث المباشر في الشاملة)`,
    latencyMs: Date.now() - startedAt,
    tools: [],
    rawDetails: { endpoint: base, lastError },
  };
}

export async function runShamelaMcpSearch(params: {
  keywords: string;
  bookQueries?: string[];
  authorQueries?: string[];
  endpoint?: string;
}): Promise<{
  success: boolean;
  results: ShamelaSearchResult[];
  latencyMs: number;
  error?: string;
  actionHint?: string;
  debugDetails: AiDebugDetails;
}> {
  const keywords = String(params.keywords || '').trim();
  if (!keywords) {
    return {
      success: false,
      results: [],
      latencyMs: 0,
      error: 'يرجى إدخال كلمات البحث في المكتبة الشاملة.',
      actionHint: 'اكتب عبارة أو طرف حديث أو مسألة فقهية للبحث عنها.',
      debugDetails: { rawError: 'Missing keywords' },
    };
  }

  const rawEndpoint = (params.endpoint || '').trim() || 'http://localhost:3100';
  const validation = validateAiEndpointUrl(rawEndpoint);
  if (!validation.valid || !validation.normalized) {
    return {
      success: false,
      results: [],
      latencyMs: 0,
      error: validation.error || 'عنوان خادم Shamela MCP غير صالح.',
      debugDetails: { endpoint: rawEndpoint, rawError: validation.error },
    };
  }

  const base = validation.normalized;
  const startedAt = Date.now();
  const mcpArgs: Record<string, unknown> = {
    query: keywords,
    keywords,
    ...(Array.isArray(params.bookQueries) && params.bookQueries.length > 0
      ? { book_queries: params.bookQueries, books: params.bookQueries }
      : {}),
    ...(Array.isArray(params.authorQueries) && params.authorQueries.length > 0
      ? { author_queries: params.authorQueries, authors: params.authorQueries }
      : {}),
  };

  const attempts = [
    {
      url: `${base}/mcp`,
      body: {
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: 'shamela_find', arguments: mcpArgs },
      },
    },
    {
      url: base,
      body: {
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: 'shamela_find', arguments: mcpArgs },
      },
    },
    {
      url: `${base}/search`,
      body: mcpArgs,
    },
  ];

  let lastStatus: number | null = null;
  let lastCode: string | null = null;
  let lastErrorText = '';

  for (const attempt of attempts) {
    try {
      const res = await fetchWithTimeout(
        attempt.url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(attempt.body),
        },
        12000
      );
      lastStatus = res.status;
      const rawText = await res.text();
      if (!res.ok) {
        lastErrorText = rawText.slice(0, 500);
        continue;
      }

      let parsed: any = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      if (parsed?.error) {
        lastErrorText = parsed.error?.message || JSON.stringify(parsed.error);
        continue;
      }

      const normalized = normalizeShamelaResults(parsed);
      const latencyMs = Date.now() - startedAt;
      return {
        success: true,
        results: normalized,
        latencyMs,
        debugDetails: redactSecretsFromDebugObject({
          endpoint: attempt.url,
          httpStatus: res.status,
          latencyMs,
          requestSummary: { keywords },
          rawResponse: { count: normalized.length },
        }),
      };
    } catch (err: any) {
      lastCode = extractNetworkErrorCode(err);
      lastErrorText = err?.cause?.message || err?.message || String(err);
    }
  }

  const latencyMs = Date.now() - startedAt;
  return {
    success: false,
    results: [],
    latencyMs,
    error: `تعذر الاتصال بخادم المكتبة الشاملة (Shamela MCP) على ${base}`,
    actionHint:
      'تأكد من تشغيل جسر Shamela MCP المحلي (أداتي shamela_find / shamela_open) ومطابقة العنوان في تبويب «11. المساعد العلمي والمكتبة الشاملة».',
    debugDetails: redactSecretsFromDebugObject({
      endpoint: base,
      httpStatus: lastStatus,
      errorCode: lastCode,
      latencyMs,
      requestSummary: { keywords },
      rawError: lastErrorText || 'Shamela MCP server unreachable',
    }),
  };
}

export async function runAiDiagnostics(rawSettings: Partial<AiSettings>): Promise<AiDiagnosticsReport> {
  const aiSettings = sanitizeAiSettings(rawSettings, DEFAULT_AI_SETTINGS);
  const [modelsProbe, shamelaProbe] = await Promise.all([
    fetchDynamicModels({
      provider: aiSettings.provider,
      endpoint: aiSettings.endpoint,
      apiKey: aiSettings.apiKey,
      timeoutMs: 6000,
    }),
    probeShamelaMcp({
      enabled: aiSettings.enableShamelaMcp,
      endpoint: aiSettings.shamelaMcpEndpoint,
    }),
  ]);

  const engineOk = modelsProbe.success;
  const detectedModels = modelsProbe.models;
  const selectedModelFound = Boolean(
    aiSettings.selectedModel && detectedModels.includes(aiSettings.selectedModel)
  );
  const modelOk = engineOk && detectedModels.length > 0;
  const actionHints: string[] = [];

  let message = 'الاتصال بالمحرك سليم والموديل جاهز للاستخدام.';
  if (!engineOk) {
    message = modelsProbe.error || 'تعذر الوصول إلى محرك الذكاء الاصطناعي.';
    if (modelsProbe.actionHint) actionHints.push(modelsProbe.actionHint);
  } else if (!modelOk) {
    const noModelClassified = classifyAiErrorArabic({
      message: 'no models loaded',
      provider: aiSettings.provider,
      endpoint: aiSettings.endpoint,
    });
    message = noModelClassified.summary;
    actionHints.push(noModelClassified.actionHint);
  } else if (aiSettings.selectedModel && !selectedModelFound) {
    message = `المحرك متصل وتم اكتشاف ${detectedModels.length} موديل، لكن الموديل المختار (${aiSettings.selectedModel}) غير محمّل حالياً.`;
    actionHints.push('اختر أحد الموديلات المكتشفة تلقائياً من القائمة المنسدلة.');
  } else if (!aiSettings.selectedModel) {
    message = `المحرك متصل وتم اكتشاف ${detectedModels.length} موديل جاهز — اختر الموديل المفضل من القائمة.`;
  }

  if (aiSettings.enableShamelaMcp && !shamelaProbe.ok) {
    actionHints.push(
      'خادم Shamela MCP غير مشغّل حالياً (اختياري): سيعمل المساعد العلمي بشكل طبيعي، وعند تشغيل Shamela MCP سيتفعّل البحث المباشر في الشاملة.'
    );
  }

  const latency = modelsProbe.latencyMs;

  return {
    engineOk,
    modelOk,
    shamelaOk: shamelaProbe.ok,
    latency,
    detectedModels,
    selectedModelFound,
    message,
    actionHints,
    checks: {
      engine: {
        ok: engineOk,
        label: '1. الوصول إلى المحرك (Engine Reachability)',
        detail: engineOk
          ? `متصل بنجاح مع ${aiSettings.endpoint}`
          : modelsProbe.error || `تعذر الاتصال بـ ${aiSettings.endpoint}`,
        latencyMs: latency,
      },
      model: {
        ok: modelOk,
        label: '2. اكتشاف الموديل المحمّل في الذاكرة (Loaded Model)',
        detail: !engineOk
          ? 'لم يُفحص لعدم استجابة المحرك'
          : modelOk
            ? `تم اكتشاف ${detectedModels.length} موديل (${detectedModels.slice(0, 3).join('، ')})`
            : aiSettings.provider === 'ollama'
              ? 'لا يوجد موديل محمّل حالياً في Ollama'
              : 'لا يوجد موديل محمّل حالياً: افتح LM Studio واضغط Load Model',
      },
      latency: {
        ok: engineOk && latency < 4000,
        label: '3. سرعة الاستجابة (Ping Latency)',
        detail: engineOk ? `${latency} ms` : 'غير متاح',
        ms: latency,
      },
      shamela: {
        ok: shamelaProbe.ok,
        enabled: aiSettings.enableShamelaMcp,
        label: '4. جاهزية خادم المكتبة الشاملة (Shamela MCP)',
        detail: shamelaProbe.detail,
      },
    },
    rawDetails: redactSecretsFromDebugObject({
      ...modelsProbe.debugDetails,
      model: aiSettings.selectedModel || '(auto)',
      rawResponse: {
        engineProbe: modelsProbe.debugDetails.rawResponse,
        shamelaProbe: shamelaProbe.rawDetails,
      },
    }),
  };
}

export async function executeAiChat(params: {
  aiSettings: AiSettings;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  currentMasalaContext?: {
    id?: string;
    title?: string;
    plainText?: string;
    tags?: string[];
    selectedText?: string;
  };
  includeShamelaSearch?: boolean;
  shamelaKeywords?: string;
}): Promise<{
  success: boolean;
  reply?: string;
  model?: string;
  provider: AiProviderType;
  latencyMs: number;
  sources?: ShamelaSearchResult[];
  error?: string;
  actionHint?: string;
  category?: string;
  debugDetails: AiDebugDetails;
}> {
  const aiSettings = sanitizeAiSettings(params.aiSettings, DEFAULT_AI_SETTINGS);
  const validation = validateAiEndpointUrl(aiSettings.endpoint);
  if (!validation.valid || !validation.normalized) {
    return {
      success: false,
      provider: aiSettings.provider,
      latencyMs: 0,
      error: validation.error || 'عنوان خادم الذكاء الاصطناعي غير صالح.',
      actionHint: 'افتح تبويب الإعدادات ← «11. المساعد العلمي والمكتبة الشاملة» واضبط عنوان الخادم.',
      category: 'unknown',
      debugDetails: { endpoint: aiSettings.endpoint, provider: aiSettings.provider },
    };
  }

  const endpoint = validation.normalized;
  let activeModel = aiSettings.selectedModel;

  // Dynamic model auto-resolution if user hasn't picked one yet (zero hardcoding!)
  if (!activeModel) {
    const discovered = await fetchDynamicModels({
      provider: aiSettings.provider,
      endpoint,
      apiKey: aiSettings.apiKey,
      timeoutMs: 5000,
    });
    if (!discovered.success) {
      return {
        success: false,
        provider: aiSettings.provider,
        latencyMs: discovered.latencyMs,
        error: discovered.error,
        actionHint: discovered.actionHint,
        category: discovered.category,
        debugDetails: discovered.debugDetails,
      };
    }
    if (discovered.models.length === 0) {
      const noModelErr = classifyAiErrorArabic({
        message: 'no models loaded',
        provider: aiSettings.provider,
        endpoint,
      });
      return {
        success: false,
        provider: aiSettings.provider,
        latencyMs: discovered.latencyMs,
        error: noModelErr.summary,
        actionHint: noModelErr.actionHint,
        category: noModelErr.category,
        debugDetails: discovered.debugDetails,
      };
    }
    activeModel = discovered.models[0];
  }

  // Optional Shamela MCP retrieval before generating scholarly response
  let shamelaSources: ShamelaSearchResult[] | undefined;
  if (params.includeShamelaSearch && aiSettings.enableShamelaMcp && params.shamelaKeywords?.trim()) {
    const sh = await runShamelaMcpSearch({
      keywords: params.shamelaKeywords.trim(),
      endpoint: aiSettings.shamelaMcpEndpoint,
    });
    if (sh.success && sh.results.length > 0) {
      shamelaSources = sh.results;
    }
  }

  // Assemble bounded Masala context for the system prompt
  const contextParts: string[] = [aiSettings.systemPrompt];
  const ctx = params.currentMasalaContext;
  if (ctx) {
    const clippedPlainText = String(ctx.plainText || '').slice(0, 10000);
    const clippedSelection = String(ctx.selectedText || '').slice(0, 2500);
    contextParts.push(
      `\n--- سياق المسألة المفتوحة حالياً في جامع المسائل ---\n` +
        `العنوان: ${ctx.title || 'بدون عنوان'}\n` +
        (Array.isArray(ctx.tags) && ctx.tags.length > 0 ? `الوسوم: ${ctx.tags.join('، ')}\n` : '') +
        (clippedSelection ? `النص المحدد حالياً بالمؤشر:\n"""\n${clippedSelection}\n"""\n` : '') +
        `متن المسألة الحالي:\n"""\n${clippedPlainText || '(المسألة فارغة حالياً)'}\n"""`
    );
  }

  if (shamelaSources && shamelaSources.length > 0) {
    const formattedSources = shamelaSources
      .slice(0, 6)
      .map(
        (s, i) =>
          `[${i + 1}] الكتاب: ${s.bookTitle}${s.volume ? ` | ج ${s.volume}` : ''} | ص ${s.page}\nالنص: ${s.textSnippet}`
      )
      .join('\n\n');
    contextParts.push(
      `\n--- نصوص موثقة مسترجعة من المكتبة الشاملة (Shamela MCP) ---\n` +
        `اعتمد على هذه النصوص الحرفية ووثّقها بالجزء والصفحة داخل <div data-type="scholarly-quote" data-source="...">:\n\n${formattedSources}`
    );
  }

  const sanitizedHistory = (Array.isArray(params.messages) ? params.messages : [])
    .filter(
      (m) =>
        m &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0
    )
    .slice(-14)
    .map((m) => ({ role: m.role, content: m.content.trim() }));

  const completionsUrl = `${endpoint}/chat/completions`;
  const headers = buildAuthHeaders(aiSettings.provider, aiSettings.apiKey);
  const requestBody = {
    model: activeModel,
    messages: [{ role: 'system', content: contextParts.join('\n') }, ...sanitizedHistory],
    temperature: aiSettings.temperature,
    max_tokens: aiSettings.maxTokens,
    stream: false,
  };

  const startedAt = Date.now();
  try {
    const response = await fetchWithTimeout(
      completionsUrl,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(requestBody),
      },
      60000
    );
    const latencyMs = Date.now() - startedAt;
    const rawText = await response.text();
    let parsed: any = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const classified = classifyAiErrorArabic({
        status: response.status,
        body: rawText.slice(0, 1200),
        message: parsed?.error?.message || parsed?.message,
        provider: aiSettings.provider,
        endpoint,
      });
      return {
        success: false,
        provider: aiSettings.provider,
        model: activeModel,
        latencyMs,
        error: classified.summary,
        actionHint: classified.actionHint,
        category: classified.category,
        debugDetails: redactSecretsFromDebugObject({
          provider: aiSettings.provider,
          endpoint: completionsUrl,
          model: activeModel,
          httpStatus: response.status,
          latencyMs,
          requestSummary: {
            messageCount: sanitizedHistory.length,
            temperature: aiSettings.temperature,
            maxTokens: aiSettings.maxTokens,
          },
          rawResponse: parsed ?? rawText.slice(0, 1000),
        }),
      };
    }

    const replyContent =
      parsed?.choices?.[0]?.message?.content ??
      parsed?.choices?.[0]?.text ??
      parsed?.message?.content ??
      '';

    if (!String(replyContent).trim()) {
      return {
        success: false,
        provider: aiSettings.provider,
        model: activeModel,
        latencyMs,
        error: 'أعاد النموذج استجابة فارغة دون نص.',
        actionHint: 'جرّب زيادة Max Tokens أو التأكد من تحميل النموذج بشكل سليم في المحرك.',
        category: 'unknown',
        debugDetails: redactSecretsFromDebugObject({
          provider: aiSettings.provider,
          endpoint: completionsUrl,
          model: activeModel,
          httpStatus: response.status,
          latencyMs,
          rawResponse: parsed,
        }),
      };
    }

    return {
      success: true,
      reply: String(replyContent),
      model: parsed?.model || activeModel,
      provider: aiSettings.provider,
      latencyMs,
      sources: shamelaSources,
      debugDetails: redactSecretsFromDebugObject({
        provider: aiSettings.provider,
        endpoint: completionsUrl,
        model: parsed?.model || activeModel,
        httpStatus: response.status,
        latencyMs,
        requestSummary: {
          messageCount: sanitizedHistory.length,
          temperature: aiSettings.temperature,
          maxTokens: aiSettings.maxTokens,
        },
      }),
    };
  } catch (err: any) {
    const latencyMs = Date.now() - startedAt;
    const code = extractNetworkErrorCode(err);
    const classified = classifyAiErrorArabic({
      code,
      message: err?.message,
      provider: aiSettings.provider,
      endpoint,
    });
    return {
      success: false,
      provider: aiSettings.provider,
      model: activeModel,
      latencyMs,
      error: classified.summary,
      actionHint: classified.actionHint,
      category: classified.category,
      debugDetails: redactSecretsFromDebugObject({
        provider: aiSettings.provider,
        endpoint: completionsUrl,
        model: activeModel,
        httpStatus: null,
        errorCode: code,
        latencyMs,
        rawError: err?.cause?.message || err?.message || String(err),
      }),
    };
  }
}
