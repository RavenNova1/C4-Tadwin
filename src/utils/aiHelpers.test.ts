import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_AI_SETTINGS,
  buildShamelaQuoteHtml,
  classifyAiErrorArabic,
  extractModelIdsFromPayload,
  redactSecretsFromDebugObject,
  sanitizeAiHtmlForEditor,
  sanitizeAiSettings,
  validateAiEndpointUrl,
} from './aiHelpers';

test('DEFAULT_AI_SETTINGS is disabled by default and has zero hardcoded model names', () => {
  assert.equal(DEFAULT_AI_SETTINGS.enabled, false);
  assert.equal(DEFAULT_AI_SETTINGS.selectedModel, '');
  assert.deepEqual(DEFAULT_AI_SETTINGS.availableModels, []);
  assert.equal(DEFAULT_AI_SETTINGS.provider, 'lmstudio');
  assert.equal(DEFAULT_AI_SETTINGS.endpoint, 'http://localhost:1234/v1');
});

test('validateAiEndpointUrl allows localhost and HTTPS cloud URLs while blocking unsafe schemes and metadata IPs', () => {
  assert.equal(validateAiEndpointUrl('http://localhost:1234/v1/').normalized, 'http://localhost:1234/v1');
  assert.equal(validateAiEndpointUrl('http://127.0.0.1:11434/v1').valid, true);
  assert.equal(
    validateAiEndpointUrl('https://generativelanguage.googleapis.com/v1beta/openai').valid,
    true
  );

  assert.equal(validateAiEndpointUrl('file:///etc/passwd').valid, false);
  assert.equal(validateAiEndpointUrl('javascript:alert(1)').valid, false);
  assert.equal(validateAiEndpointUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateAiEndpointUrl('http://metadata.google.internal/computeMetadata/v1').valid, false);
  assert.equal(validateAiEndpointUrl('').valid, false);
});

test('extractModelIdsFromPayload dynamically parses LM Studio/OpenAI, Ollama, and Gemini responses', () => {
  const lmStudioPayload = {
    object: 'list',
    data: [{ id: 'local-arabic-model-a' }, { id: 'local-arabic-model-b' }, { id: 'local-arabic-model-a' }],
  };
  assert.deepEqual(extractModelIdsFromPayload(lmStudioPayload), [
    'local-arabic-model-a',
    'local-arabic-model-b',
  ]);

  const ollamaPayload = {
    models: [{ name: 'mistral:latest' }, { name: 'aya-expanse:8b' }],
  };
  assert.deepEqual(extractModelIdsFromPayload(ollamaPayload), ['mistral:latest', 'aya-expanse:8b']);

  const geminiPayload = {
    models: [{ name: 'models/gemini-4-hydrogen' }, { name: 'models/gemini-3.1-flash-lite' }],
  };
  assert.deepEqual(extractModelIdsFromPayload(geminiPayload), [
    'gemini-4-hydrogen',
    'gemini-3.1-flash-lite',
  ]);
});

test('classifyAiErrorArabic returns actionable Arabic diagnostics for ECONNREFUSED, empty model, and CUDA OOM', () => {
  const connErr = classifyAiErrorArabic({
    code: 'ECONNREFUSED',
    provider: 'lmstudio',
    endpoint: 'http://localhost:1234/v1',
  });
  assert.equal(connErr.category, 'connection_refused');
  assert.ok(connErr.summary.includes('LM Studio'));
  assert.ok(connErr.summary.includes('Start Server'));

  const noModelErr = classifyAiErrorArabic({
    message: 'No models loaded in server',
    provider: 'lmstudio',
  });
  assert.equal(noModelErr.category, 'no_model_loaded');
  assert.ok(noModelErr.summary.includes('Load Model'));

  const oomErr = classifyAiErrorArabic({
    body: 'RuntimeError: CUDA out of memory. Tried to allocate 2.00 GiB',
    provider: 'lmstudio',
  });
  assert.equal(oomErr.category, 'cuda_oom');
  assert.ok(oomErr.summary.includes('CUDA Out of Memory'));
  assert.ok(oomErr.summary.includes('Context Length'));
});

test('sanitizeAiHtmlForEditor preserves native TipTap custom nodes while stripping XSS vectors and fences', () => {
  const aiOutput = [
    '```html',
    '<details data-type="toggle"><summary>تحرير محل النزاع</summary><div class="toggle-content"><p>المتن المحقق</p></div></details>',
    '<div data-type="scholarly-quote" data-source="مجموع الفتاوى ج٢٨ ص٤١"><div class="scholarly-quote-content"><p>نص منقول</p></div></div>',
    '<div data-type="callout" data-callout-type="benefit"><div class="callout-content"><p>فائدة نفيسة</p></div></div>',
    '<span data-type="scholarly-footnote" data-id="fn_1" data-note="صحيح البخاري">[1]</span>',
    '<hr data-type="scholarly-divider">',
    '<script>alert("xss")</script><p onclick="evil()">نص آمن</p><a href="javascript:evil()">رابط</a>',
    '```',
  ].join('\n');

  const clean = sanitizeAiHtmlForEditor(aiOutput);
  assert.ok(clean.includes('data-type="toggle"'));
  assert.ok(clean.includes('data-toggle-title="تحرير محل النزاع"'));
  assert.ok(clean.includes('data-type="scholarly-quote"'));
  assert.ok(clean.includes('data-callout-type="benefit"'));
  assert.ok(clean.includes('data-type="scholarly-footnote"'));
  assert.ok(clean.includes('data-type="scholarly-divider"'));
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('onclick='), false);
  assert.equal(clean.includes('javascript:'), false);
});

test('buildShamelaQuoteHtml formats citation with book, volume, page and escapes HTML', () => {
  const html = buildShamelaQuoteHtml({
    id: 'sh_1',
    bookTitle: 'صحيح البخاري',
    volume: '1',
    page: '54',
    textSnippet: 'إنما الأعمال بالنيات <test>',
  });
  assert.ok(html.includes('data-type="scholarly-quote"'));
  assert.ok(html.includes('data-source="صحيح البخاري، ج 1، ص 54"'));
  assert.ok(html.includes('إنما الأعمال بالنيات &lt;test&gt;'));
});

test('redactSecretsFromDebugObject strips API keys and Bearer tokens recursively', () => {
  const redacted = redactSecretsFromDebugObject({
    headers: { Authorization: 'Bearer sk-1234567890abcdef1234567890' },
    apiKey: 'AIzaSyFakeKey1234567890abcdef',
    nested: { message: 'Failed with Bearer secret_token_value' },
  });
  assert.equal((redacted as any).headers.Authorization, '[REDACTED]');
  assert.equal((redacted as any).apiKey, '[REDACTED]');
  assert.equal((redacted as any).nested.message.includes('secret_token_value'), false);
});

test('sanitizeAiSettings clamps temperature and maxTokens and deduplicates models', () => {
  const sanitized = sanitizeAiSettings({
    provider: 'ollama',
    temperature: 9.9,
    maxTokens: 999999,
    availableModels: ['m1', 'm1', '  m2  ', ''],
  });
  assert.equal(sanitized.provider, 'ollama');
  assert.equal(sanitized.temperature, 1.5);
  assert.equal(sanitized.maxTokens, 32768);
  assert.deepEqual(sanitized.availableModels, ['m1', 'm2']);
});
