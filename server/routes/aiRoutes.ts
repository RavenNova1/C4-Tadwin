import type express from 'express';
import type { ServerRouteContext } from './context';
import { getStoredSettings } from '../db/kvModules';
import { DEFAULT_AI_SETTINGS, sanitizeAiSettings } from '../../src/utils/aiHelpers';
import {
  executeAiChat,
  fetchDynamicModels,
  runAiDiagnostics,
  runShamelaMcpSearch,
} from '../../aiServerBridge';

export function registerAiRoutes(app: express.Express, ctx: ServerRouteContext): void {
  const { getVaultPath } = ctx;

  async function loadStoredAiSettings(override?: Record<string, any>) {
    let storedAi: Record<string, any> = {};
    try {
      const { settings } = getStoredSettings(getVaultPath());
      if (settings && typeof settings.ai === 'object') {
        storedAi = settings.ai;
      }
    } catch {
      storedAi = {};
    }
    return sanitizeAiSettings({ ...storedAi, ...(override || {}) }, DEFAULT_AI_SETTINGS);
  }

  // 1. Dynamic Model Auto-Discovery (/v1/models or Ollama /api/tags)
  app.get('/api/ai/models', async (req, res) => {
    try {
      const stored = await loadStoredAiSettings();
      const provider = (
        typeof req.query.provider === 'string' && req.query.provider
          ? req.query.provider
          : stored.provider
      ) as any;
      const endpoint =
        typeof req.query.endpoint === 'string' && req.query.endpoint.trim()
          ? req.query.endpoint.trim()
          : stored.endpoint;
      const headerKey =
        typeof req.headers['x-ai-api-key'] === 'string' ? req.headers['x-ai-api-key'].trim() : '';
      const apiKey = headerKey || stored.apiKey;

      const result = await fetchDynamicModels({ provider, endpoint, apiKey });
      res.status(result.success ? 200 : 200).json(result);
    } catch (error: any) {
      res.status(500).json({
        success: false,
        models: [],
        error: error?.message || 'فشل جلب قائمة الموديلات المتاحة',
      });
    }
  });

  // 2. Deep Connection & Readiness Diagnostics (Engine + Loaded Model + Latency + Shamela MCP)
  app.get('/api/ai/diagnostics', async (_req, res) => {
    try {
      const aiSettings = await loadStoredAiSettings();
      const report = await runAiDiagnostics(aiSettings);
      res.json(report);
    } catch (error: any) {
      res.status(500).json({
        engineOk: false,
        modelOk: false,
        shamelaOk: false,
        latency: 0,
        detectedModels: [],
        selectedModelFound: false,
        message: error?.message || 'فشل تنفيذ التشخيص الشامل',
        actionHints: [],
        rawDetails: { rawError: error?.message || String(error) },
      });
    }
  });

  app.post('/api/ai/diagnostics', async (req, res) => {
    try {
      const override = req.body?.aiConfig && typeof req.body.aiConfig === 'object' ? req.body.aiConfig : undefined;
      const aiSettings = await loadStoredAiSettings(override);
      const report = await runAiDiagnostics(aiSettings);
      res.json(report);
    } catch (error: any) {
      res.status(500).json({
        engineOk: false,
        modelOk: false,
        shamelaOk: false,
        latency: 0,
        detectedModels: [],
        selectedModelFound: false,
        message: error?.message || 'فشل تنفيذ التشخيص الشامل',
        actionHints: [],
        rawDetails: { rawError: error?.message || String(error) },
      });
    }
  });

  // 3. AI Chat Completions with Current Masala Context & Native TipTap Skills
  app.post('/api/ai/chat', async (req, res) => {
    try {
      const { messages, currentMasalaContext, aiConfig, includeShamelaSearch, shamelaKeywords } =
        req.body || {};
      if (!Array.isArray(messages) || messages.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'يرجى إرسال رسالة واحدة على الأقل للمساعد العلمي.',
        });
      }
      const aiSettings = await loadStoredAiSettings(
        aiConfig && typeof aiConfig === 'object' ? aiConfig : undefined
      );
      const result = await executeAiChat({
        aiSettings,
        messages,
        currentMasalaContext,
        includeShamelaSearch: Boolean(includeShamelaSearch),
        shamelaKeywords: typeof shamelaKeywords === 'string' ? shamelaKeywords : undefined,
      });
      res.status(result.success ? 200 : 502).json(result);
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error?.message || 'حدث خطأ غير متوقع في خادم المساعد العلمي',
      });
    }
  });

  // 4. Shamela MCP Search Bridge (shamela_find / shamela_open)
  app.post('/api/ai/shamela/search', async (req, res) => {
    try {
      const { keywords, bookQueries, authorQueries, shamelaMcpEndpoint } = req.body || {};
      const aiSettings = await loadStoredAiSettings(
        typeof shamelaMcpEndpoint === 'string' && shamelaMcpEndpoint.trim()
          ? { shamelaMcpEndpoint: shamelaMcpEndpoint.trim() }
          : undefined
      );
      const result = await runShamelaMcpSearch({
        keywords: typeof keywords === 'string' ? keywords : '',
        bookQueries: Array.isArray(bookQueries) ? bookQueries : undefined,
        authorQueries: Array.isArray(authorQueries) ? authorQueries : undefined,
        endpoint: aiSettings.shamelaMcpEndpoint,
      });
      res.status(result.success ? 200 : 200).json(result);
    } catch (error: any) {
      res.status(500).json({
        success: false,
        results: [],
        error: error?.message || 'فشل البحث في خادم المكتبة الشاملة',
      });
    }
  });
}
