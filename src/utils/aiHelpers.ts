import { AiProviderType, AiSettings, ShamelaSearchResult } from '../types';

export const AI_PROVIDER_PRESETS: Record<
  AiProviderType,
  {
    id: AiProviderType;
    label: string;
    shortLabel: string;
    defaultEndpoint: string;
    isLocal: boolean;
    requiresApiKey: boolean;
    description: string;
  }
> = {
  lmstudio: {
    id: 'lmstudio',
    label: 'LM Studio (محلي)',
    shortLabel: 'LM Studio',
    defaultEndpoint: 'http://localhost:1234/v1',
    isLocal: true,
    requiresApiKey: false,
    description: 'تشغيل النماذج محلياً 100% بدون إنترنت عبر خادم LM Studio',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (محلي)',
    shortLabel: 'Ollama',
    defaultEndpoint: 'http://localhost:11434/v1',
    isLocal: true,
    requiresApiKey: false,
    description: 'تشغيل النماذج المحلية عبر واجهة Ollama OpenAI-Compatible',
  },
  custom_openai: {
    id: 'custom_openai',
    label: 'خادم مخصص (Custom Local / Cloud)',
    shortLabel: 'خادم مخصص',
    defaultEndpoint: 'http://localhost:8000/v1',
    isLocal: true,
    requiresApiKey: false,
    description: 'أي خادم متوافق مع OpenAI API (vLLM، llama.cpp، OpenRouter، أو OpenAI)',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini / Cloud',
    shortLabel: 'Gemini Cloud',
    defaultEndpoint: 'https://generativelanguage.googleapis.com/v1beta/openai',
    isLocal: false,
    requiresApiKey: true,
    description: 'نماذج Google Gemini السحابية عبر واجهة OpenAI المتوافقة',
  },
};

export const DEFAULT_AI_SYSTEM_PROMPT = `أنت «المساعد العلمي والباحث الذكي» المدمج داخل تطبيق «جامع المسائل وحافظ الصحابة».
مهمتك مساعدة طالب العلم والباحث الشرعي بأمانة علمية دقيقة، ومنهجية تحقيق رصينة، ولغة عربية فصيحة واضحة.

القواعد العلمية الصارمة:
1. التزم بالأمانة العلمية: لا تخترع أسانيد أو أرقام صفحات أو نصوصاً غير متيقنة؛ وإذا لم يتوفر النص الموثق فنبّه الباحث بوضوح.
2. ميّز بين موضع الاتفاق وموضع النزاع، واذكر المذاهب والأدلة بإنصاف وترتيب منهجي.
3. عند الحاجة لتنسيق مخرجات جاهزة للإدراج المباشر في محرر المسألة، استخدم وسوم المحرر الأصلية التالية حرفياً:
   - قائمة مطوية (/toggle):
     <details data-type="toggle"><summary>عنوان القائمة المطوية</summary><div class="toggle-content"><p>المحتوى الداخلي...</p></div></details>
   - نقل موثّق بالمصدر (/quote):
     <div data-type="scholarly-quote" data-source="اسم الكتاب والمؤلف والجزء والصفحة"><div class="scholarly-quote-content"><p>نص النقل المحقق...</p></div></div>
   - فائدة نفيسة (/benefit):
     <div data-type="callout" data-callout-type="benefit"><div class="callout-content"><p>نص الفائدة...</p></div></div>
   - تنبيه محقق (/alert):
     <div data-type="callout" data-callout-type="alert"><div class="callout-content"><p>نص التنبيه أو الاعتراض...</p></div></div>
   - نقل وتحقيق الأئمة (/narration):
     <div data-type="callout" data-callout-type="quote"><div class="callout-content"><p>نص النقل والتحقيق...</p></div></div>
   - حاشية علمية (/footnote):
     <span data-type="scholarly-footnote" data-id="fn_1" data-note="نص الحاشية والتوثيق">[1]</span>
   - فاصل مباحث: <hr data-type="scholarly-divider">
   - العناوين: <h2> و<h3> والفقرات <p>.`;

export const AI_PERSONA_PRESETS: Array<{
  id: string;
  label: string;
  description: string;
  prompt: string;
}> = [
  {
    id: 'scholarly_default',
    label: 'المحقق العلمي الشامل (افتراضي)',
    description: 'تحرير مسائل الفقه والعقيدة والحديث مع دعم كامل لعناصر المحرر',
    prompt: DEFAULT_AI_SYSTEM_PROMPT,
  },
  {
    id: 'hadith_takhrij',
    label: 'مخرّج الحديث والآثار',
    description: 'التركيز على الرواة، الأسانيد، العلل، وأقوال أئمة الجرح والتعديل',
    prompt: `${DEFAULT_AI_SYSTEM_PROMPT}

تخصص إضافي لهذه الجلسة:
- ركّز على تخريج الأحاديث والآثار بذكر الكتاب والباب والصحابي ودرجة الحديث عند المتقدمين.
- ضع كل طريق أو رواية فرعية داخل قائمة مطوية (<details data-type="toggle">) لتيسير المراجعة.
- نبه على العلل أو الانقطاع أو الشذوذ داخل صندوق تنبيه (<div data-type="callout" data-callout-type="alert">).`,
  },
  {
    id: 'fiqh_organizer',
    label: 'منظّم الخلاف الفقهي والمطويات',
    description: 'صياغة المسائل في صورة: تحرير محل النزاع، الأقوال، الأدلة، والمناقشة والترجيح',
    prompt: `${DEFAULT_AI_SYSTEM_PROMPT}

تخصص إضافي لهذه الجلسة:
- قسّم الجواب منهجياً إلى: <h2>تحرير محل النزاع</h2> ثم قوائم مطوية (<details data-type="toggle">) لكل قول وأدلته ومناقشته.
- اختم بـ <div data-type="callout" data-callout-type="benefit"> للخلاصة والترجيح العلمي.`,
  },
];

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  provider: 'lmstudio',
  endpoint: AI_PROVIDER_PRESETS.lmstudio.defaultEndpoint,
  apiKey: '',
  selectedModel: '', // Zero hardcoding: dynamically discovered via /v1/models
  availableModels: [],
  temperature: 0.3,
  maxTokens: 2048,
  systemPrompt: DEFAULT_AI_SYSTEM_PROMPT,
  enableShamelaMcp: true,
  shamelaMcpEndpoint: 'http://localhost:3100',
};

const VALID_PROVIDERS: readonly AiProviderType[] = [
  'lmstudio',
  'ollama',
  'custom_openai',
  'gemini',
];

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
]);

/**
 * Validates AI/MCP endpoint URLs: allows http/https including localhost/127.0.0.1 for
 * local desktop engines (LM Studio, Ollama, Shamela MCP) while blocking unsafe protocols
 * and cloud instance metadata endpoints.
 */
export function validateAiEndpointUrl(rawUrl: unknown): {
  valid: boolean;
  normalized?: string;
  error?: string;
} {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { valid: false, error: 'يرجى إدخال عنوان الخادم (Endpoint URL).' };
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: 'صيغة عنوان الخادم غير صحيحة. يجب أن يبدأ بـ http:// أو https://',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'يُسمح فقط ببروتوكول http أو https لعناوين الخوادم.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(host) || host.startsWith('169.254.')) {
    return { valid: false, error: 'عنوان الخادم غير مسموح به لأسباب أمنية.' };
  }

  const normalized = parsed.toString().replace(/\/+$/, '');
  return { valid: true, normalized };
}

/**
 * Dynamically extracts available model IDs from OpenAI (/v1/models), Ollama (/api/tags),
 * or Google Gemini (/v1beta/models) payloads without hardcoding any model names.
 */
export function extractModelIdsFromPayload(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, any>;
  const seen = new Set<string>();
  const result: string[] = [];

  const pushId = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    let clean = raw.trim();
    if (!clean) return;
    if (clean.startsWith('models/')) {
      clean = clean.slice('models/'.length);
    }
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  };

  if (Array.isArray(obj.data)) {
    for (const entry of obj.data) {
      if (typeof entry === 'string') {
        pushId(entry);
      } else if (entry && typeof entry === 'object') {
        pushId(entry.id ?? entry.name ?? entry.model);
      }
    }
  }

  if (Array.isArray(obj.models)) {
    for (const entry of obj.models) {
      if (typeof entry === 'string') {
        pushId(entry);
      } else if (entry && typeof entry === 'object') {
        pushId(entry.id ?? entry.name ?? entry.model);
      }
    }
  }

  return result;
}

export function getDefaultEndpointForProvider(provider: AiProviderType): string {
  return AI_PROVIDER_PRESETS[provider]?.defaultEndpoint || AI_PROVIDER_PRESETS.lmstudio.defaultEndpoint;
}

export function sanitizeAiSettings(
  incoming: Partial<AiSettings> | null | undefined,
  defaults: AiSettings = DEFAULT_AI_SETTINGS
): AiSettings {
  const src = incoming && typeof incoming === 'object' ? incoming : {};
  const provider: AiProviderType = VALID_PROVIDERS.includes(src.provider as AiProviderType)
    ? (src.provider as AiProviderType)
    : defaults.provider;

  const endpointCandidate =
    typeof src.endpoint === 'string' && src.endpoint.trim()
      ? src.endpoint.trim()
      : getDefaultEndpointForProvider(provider);

  const temperature =
    typeof src.temperature === 'number' && Number.isFinite(src.temperature)
      ? Math.min(1.5, Math.max(0, Math.round(src.temperature * 100) / 100))
      : defaults.temperature;

  const maxTokens =
    typeof src.maxTokens === 'number' && Number.isFinite(src.maxTokens)
      ? Math.min(32768, Math.max(128, Math.round(src.maxTokens)))
      : defaults.maxTokens;

  const availableModels = Array.isArray(src.availableModels)
    ? Array.from(
        new Set(
          src.availableModels
            .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
            .map((m) => m.trim())
        )
      )
    : defaults.availableModels;

  return {
    enabled: typeof src.enabled === 'boolean' ? src.enabled : defaults.enabled,
    provider,
    endpoint: endpointCandidate.replace(/\/+$/, ''),
    apiKey: typeof src.apiKey === 'string' ? src.apiKey.trim() : defaults.apiKey || '',
    selectedModel:
      typeof src.selectedModel === 'string' ? src.selectedModel.trim() : defaults.selectedModel,
    availableModels,
    temperature,
    maxTokens,
    systemPrompt:
      typeof src.systemPrompt === 'string' && src.systemPrompt.trim().length > 0
        ? src.systemPrompt
        : defaults.systemPrompt,
    enableShamelaMcp:
      typeof src.enableShamelaMcp === 'boolean' ? src.enableShamelaMcp : defaults.enableShamelaMcp,
    shamelaMcpEndpoint:
      typeof src.shamelaMcpEndpoint === 'string' && src.shamelaMcpEndpoint.trim()
        ? src.shamelaMcpEndpoint.trim().replace(/\/+$/, '')
        : defaults.shamelaMcpEndpoint || 'http://localhost:3100',
  };
}

/**
 * Translates low-level network, CUDA VRAM, missing model, and HTTP errors into
 * clear, actionable Arabic guidance for the researcher.
 */
export function classifyAiErrorArabic(params: {
  code?: string | null;
  status?: number | null;
  message?: string | null;
  body?: string | null;
  provider?: AiProviderType;
  endpoint?: string;
}): {
  summary: string;
  actionHint: string;
  category:
    | 'connection_refused'
    | 'no_model_loaded'
    | 'cuda_oom'
    | 'timeout'
    | 'auth'
    | 'not_found'
    | 'rate_limit'
    | 'unknown';
} {
  const combined = `${params.code || ''} ${params.message || ''} ${params.body || ''}`.toLowerCase();
  const provider = params.provider || 'lmstudio';
  const engineName =
    provider === 'lmstudio'
      ? 'LM Studio'
      : provider === 'ollama'
        ? 'Ollama'
        : provider === 'gemini'
          ? 'Google Gemini'
          : 'الخادم المخصص';

  // 1. Out of Memory / CUDA VRAM exhaustion
  if (
    combined.includes('cuda out of memory') ||
    combined.includes('out of memory') ||
    combined.includes('cublas_status_alloc_failed') ||
    combined.includes('ggml_cuda') ||
    combined.includes('insufficient vram') ||
    combined.includes('not enough memory') ||
    combined.includes('failed to allocate')
  ) {
    return {
      category: 'cuda_oom',
      summary:
        'نفاد ذاكرة كارت الشاشة (CUDA Out of Memory): جرب نموذجاً بحجم أصغر أو قلل الـ Context Length',
      actionHint:
        'في إعدادات النموذج داخل LM Studio أو Ollama، اختر نسخة مضغوطة (Q4_K_M) أو خفّض طول السياق (Context Length) إلى 4096 ثم أعد التحميل.',
    };
  }

  // 2. No model loaded in engine
  if (
    combined.includes('no models loaded') ||
    combined.includes('model not loaded') ||
    combined.includes('no model') ||
    combined.includes('please load a model') ||
    combined.includes('model is required')
  ) {
    return {
      category: 'no_model_loaded',
      summary:
        provider === 'ollama'
          ? 'لا يوجد موديل محمّل حالياً في Ollama: شغّل أمراً مثل ollama pull ثم أعد التحديث'
          : 'لا يوجد موديل محمّل حالياً: افتح LM Studio واضغط Load Model',
      actionHint:
        'بعد تحميل النموذج في الذاكرة، اضغط على زر التحديث (🔄) في شريط المساعد العلمي لاكتشافه تلقائياً.',
    };
  }

  // 3. Connection refused / engine not running
  if (
    combined.includes('econnrefused') ||
    combined.includes('fetch failed') ||
    combined.includes('connect econnrefused') ||
    combined.includes('enotfound') ||
    combined.includes('ehostunreach') ||
    combined.includes('networkerror') ||
    combined.includes('socket hang up')
  ) {
    if (provider === 'lmstudio') {
      return {
        category: 'connection_refused',
        summary:
          'تعذر الاتصال بـ LM Studio: تأكد من تشغيل البرنامج والضغط على Start Server من شاشة Developer',
        actionHint: `تأكد أن المنفذ مطابق للعنوان المضبوط حالياً (${params.endpoint || 'http://localhost:1234/v1'}) وأن خيار Local Server مفعّل.`,
      };
    }
    if (provider === 'ollama') {
      return {
        category: 'connection_refused',
        summary: 'تعذر الاتصال بـ Ollama: تأكد من تشغيل خدمة Ollama على جهازك',
        actionHint: `تأكد أن خادم Ollama يعمل على العنوان (${params.endpoint || 'http://localhost:11434/v1'}) عبر الأمر ollama serve.`,
      };
    }
    return {
      category: 'connection_refused',
      summary: `تعذر الاتصال بخادم ${engineName}: تأكد من تشغيل الخادم وصحة العنوان`,
      actionHint: `تحقق من عنوان الخادم (${params.endpoint || ''}) ومن اتصال الشبكة أو الجدار الناري.`,
    };
  }

  // 4. Timeout
  if (
    combined.includes('aborterror') ||
    combined.includes('etimedout') ||
    combined.includes('timeout') ||
    combined.includes('timed out')
  ) {
    return {
      category: 'timeout',
      summary: `انتهت مهلة انتظار الاستجابة من ${engineName}`,
      actionHint:
        'قد يكون النموذج بطيئاً أو مشغولاً بتحميل الأوزان على المعالج (CPU). جرّب تقليل الحد الأقصى للكلمات (Max Tokens) أو استخدام نموذج أسرع.',
    };
  }

  // 5. Auth errors
  if (params.status === 401 || params.status === 403 || combined.includes('api_key_invalid')) {
    return {
      category: 'auth',
      summary: `رفض الخادم المصادقة (${params.status || 401}): مفتاح API غير صالح أو غير مضبوط`,
      actionHint:
        provider === 'gemini'
          ? 'تأكد من ضبط مفتاح API الصالح للخدمة السحابية في الإعدادات أو متغيرات الخادم.'
          : 'تحقق من مفتاح API المدخل في تبويب «11. المساعد العلمي والمكتبة الشاملة».',
    };
  }

  // 6. Rate limit
  if (params.status === 429 || combined.includes('resource_exhausted')) {
    return {
      category: 'rate_limit',
      summary: `تم تجاوز حد الطلبات المسموح به (429) في ${engineName}`,
      actionHint: 'انتظر بضع ثوانٍ ثم أعد المحاولة، أو انتقل مؤقتاً لمحرك محلي مثل LM Studio.',
    };
  }

  // 7. 404 Not Found
  if (params.status === 404 || combined.includes('not_found')) {
    return {
      category: 'not_found',
      summary: `المسار أو الموديل المطلوب غير موجود (404) في ${engineName}`,
      actionHint:
        'تأكد أن عنوان الخادم ينتهي بـ /v1 (عند الحاجة) واضغط زر تحديث الموديلات (🔄) لاختيار موديل متاح فعلياً.',
    };
  }

  return {
    category: 'unknown',
    summary: `حدث خطأ أثناء الاتصال بـ ${engineName}${params.status ? ` (HTTP ${params.status})` : ''}`,
    actionHint: 'افتح «عرض السجل الفني (Debug Log)» بالأسفل لمعاينة التفاصيل الدقيقة للخطأ.',
  };
}

export function escapeHtmlText(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Formats a verified Shamela search result directly into the editor's native
 * ScholarlyQuote HTML node with exact Book, Volume, and Page citation.
 */
export function buildShamelaQuoteHtml(result: ShamelaSearchResult): string {
  const sourceParts: string[] = [];
  if (result.bookTitle?.trim()) sourceParts.push(result.bookTitle.trim());
  if (result.author?.trim()) sourceParts.push(result.author.trim());
  if (result.volume?.trim()) sourceParts.push(`ج ${result.volume.trim()}`);
  if (result.page?.trim()) sourceParts.push(`ص ${result.page.trim()}`);
  const citation = escapeHtmlText(sourceParts.join('، ') || 'المكتبة الشاملة');

  const paragraphs = String(result.textSnippet || '')
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => `<p>${escapeHtmlText(line)}</p>`)
    .join('');

  return `<div data-type="scholarly-quote" data-source="${citation}"><div class="scholarly-quote-content">${
    paragraphs || '<p></p>'
  }</div></div>`;
}

/**
 * Strips markdown wrappers, unsafe scripts/handlers/protocols, and ensures AI output
 * is clean HTML ready for native TipTap parsing (preserving Toggle, ScholarlyQuote,
 * Callout, ScholarlyFootnote, Divider, headings, lists, and paragraphs).
 */
export function sanitizeAiHtmlForEditor(raw: string): string {
  if (typeof raw !== 'string') return '';
  let text = raw.trim();
  if (!text) return '';

  // Unwrap fenced ```html ... ``` blocks if the model wrapped its entire response
  const fullFenceMatch = text.match(/^```(?:html|xml)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  if (fullFenceMatch) {
    text = fullFenceMatch[1].trim();
  } else {
    text = text.replace(/```(?:html|xml)?\s*\r?\n([\s\S]*?)\r?\n```/gi, '$1');
  }

  // Strip dangerous tags completely along with their contents
  text = text
    .replace(/<(script|style|iframe|object|embed|svg|math|form|button|video|audio)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:iframe|object|embed|svg|math|input|meta|link|base)\b[^>]*\/?>/gi, '');

  // Strip inline event handlers (including slash/tab obfuscation like <img/onerror=...>) and unsafe protocols
  text = text
    .replace(/([\s/])on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
    .replace(/\b(href|src)\s*=\s*(?:(["'])\s*(?:javascript|vbscript|data):[^"']*\2|(?:javascript|vbscript|data):[^\s>]+)/gi, '$1="#"');

  // Ensure <details data-type="toggle"> has explicit data-toggle-title synced with <summary> for 100% TipTap fidelity
  text = text.replace(
    /<details([^>]*data-type=["']toggle["'][^>]*)>\s*<summary[^>]*>([\s\S]*?)<\/summary>/gi,
    (fullMatch, attrs: string, summaryHtml: string) => {
      if (/data-toggle-title\s*=/.test(attrs)) return fullMatch;
      const plainSummary = summaryHtml.replace(/<[^>]+>/g, '').trim();
      const safeTitle = escapeHtmlText(plainSummary || 'قائمة مطوية');
      return `<details${attrs} data-toggle-title="${safeTitle}"><summary>${summaryHtml}</summary>`;
    }
  );

  // If output has no HTML block tags at all, convert plain/markdown paragraphs cleanly
  const hasHtmlBlocks =
    /<(?:p|div|h[1-6]|ul|ol|li|details|blockquote|hr|table|span)\b/i.test(text);
  if (!hasHtmlBlocks) {
    const blocks = text
      .split(/\r?\n\s*\r?\n/)
      .map((b) => b.trim())
      .filter(Boolean);
    return blocks
      .map((block) => {
        if (/^###\s+/.test(block)) {
          return `<h3>${escapeHtmlText(block.replace(/^###\s+/, ''))}</h3>`;
        }
        if (/^##\s+/.test(block)) {
          return `<h2>${escapeHtmlText(block.replace(/^##\s+/, ''))}</h2>`;
        }
        if (/^#\s+/.test(block)) {
          return `<h1>${escapeHtmlText(block.replace(/^#\s+/, ''))}</h1>`;
        }
        if (/^---+$/.test(block)) {
          return `<hr data-type="scholarly-divider">`;
        }
        const safeLine = escapeHtmlText(block)
          .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
          .replace(/\r?\n/g, '<br>');
        return `<p>${safeLine}</p>`;
      })
      .join('');
  }

  return text;
}

/**
 * Recursively redacts API keys, Authorization headers, and Bearer tokens before
 * returning debug logs to the UI.
 */
export function redactSecretsFromDebugObject<T>(input: T): T {
  const SECRET_KEY_RE = /(api[-_]?key|authorization|token|secret|password|x-goog-api-key)/i;

  const walk = (value: any, depth: number): any => {
    if (depth > 8 || value === null || value === undefined) return value;
    if (typeof value === 'string') {
      return value
        .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
        .replace(/(AIza[0-9A-Za-z_-]{16,}|sk-[A-Za-z0-9_-]{16,})/g, '[REDACTED_KEY]');
    }
    if (Array.isArray(value)) {
      return value.map((item) => walk(item, depth + 1));
    }
    if (typeof value === 'object') {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(value)) {
        if (SECRET_KEY_RE.test(k)) {
          out[k] = v ? '[REDACTED]' : '';
        } else {
          out[k] = walk(v, depth + 1);
        }
      }
      return out;
    }
    return value;
  };

  return walk(input, 0);
}
