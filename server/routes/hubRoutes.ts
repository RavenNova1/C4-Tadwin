import type express from 'express';
import path from 'path';
import { execFile } from 'child_process';
import type { ServerRouteContext } from './context';
import { getSeedVaultDir } from '../db/connection';
import { getKvJson, setKvJson } from '../db/kvModules';
import {
  extractHtmlLinkMetadata,
  isPublicPreviewUrl,
  parseEmbedTarget,
} from '../../src/utils/embedHelpers';

export function registerHubRoutes(app: express.Express, ctx: ServerRouteContext): void {
  const { getVaultPath, fs } = ctx;

  // --- 1. Sahabah Memorizer API (Stored in aljami.db kv_store with seed fallback) ---
  app.get('/api/sahabah/data', async (req, res) => {
    try {
      const section = req.query.section === 'tabiin' ? 'tabiin' : 'sahabah';
      const filename = section === 'tabiin' ? 'tabiin_data.json' : 'sahabah_data.json';
      const stored = getKvJson<any>(getVaultPath(), section);

      if (stored.exists && stored.value && Array.isArray(stored.value.groups)) {
        return res.json(stored.value);
      }

      const seedDir = getSeedVaultDir();
      const seedPath = seedDir ? path.join(seedDir, 'Sahabah', filename) : '';
      if (seedPath && (await fs.pathExists(seedPath))) {
        const seedData = await fs.readJson(seedPath).catch(() => null);
        if (seedData) return res.json(seedData);
      }

      res.json({ groups: [], stats: {} });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/sahabah/data', async (req, res) => {
    try {
      const section = req.query.section === 'tabiin' ? 'tabiin' : 'sahabah';
      setKvJson(getVaultPath(), section, req.body);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/sahabah/trees', async (_req, res) => {
    try {
      const stored = getKvJson<any>(getVaultPath(), 'sahabah_trees');
      if (stored.exists && stored.value && Array.isArray(stored.value.trees)) {
        return res.json(stored.value);
      }
      res.json({ trees: [], activeTreeId: null });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/sahabah/trees', async (req, res) => {
    try {
      setKvJson(getVaultPath(), 'sahabah_trees', req.body);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // --- 2. BookMark Library API (Stored in aljami.db kv_store) ---
  app.get('/api/bookmarks/data', async (_req, res) => {
    try {
      const stored = getKvJson<any>(getVaultPath(), 'bookmarks');
      if (stored.exists && stored.value) {
        return res.json(stored.value);
      }
      res.json({ bookmarks: {}, logs: [] });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/bookmarks/data', async (req, res) => {
    try {
      setKvJson(getVaultPath(), 'bookmarks', req.body);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/bookmarks/config', async (_req, res) => {
    try {
      const stored = getKvJson<any>(getVaultPath(), 'bookmarks_config');
      if (stored.exists && stored.value) {
        return res.json(stored.value);
      }
      res.json({});
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/bookmarks/config', async (req, res) => {
    try {
      setKvJson(getVaultPath(), 'bookmarks_config', req.body || {});
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/bookmarks/browse-pdf', async (_req, res) => {
    if (process.platform !== 'win32') {
      return res.status(400).json({ error: 'يرجى لصق مسار ملف PDF يدوياً على هذا النظام' });
    }
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'اختيار كتاب PDF للربط المرجعي (دون نسخ)'
$dlg.Filter = 'PDF Files (*.pdf)|*.pdf|All Files (*.*)|*.*'
$dlg.CheckFileExists = $true
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $dlg.FileName
}
`;
    execFile(
      'powershell',
      ['-NoProfile', '-Sta', '-Command', psScript],
      { windowsHide: true, timeout: 60000 },
      (err, stdout) => {
        if (err) {
          return res.status(500).json({ error: 'تعذر فتح نافذة اختيار ملف PDF' });
        }
        const selected = String(stdout || '').trim();
        if (!selected) {
          return res.json({ cancelled: true, path: null });
        }
        res.json({ cancelled: false, path: selected });
      }
    );
  });

  app.post('/api/bookmarks/open-pdf', async (req, res) => {
    const raw =
      typeof req.body?.path === 'string'
        ? req.body.path.trim().replace(/^["']+|["']+$/g, '').trim()
        : '';
    if (!raw || raw.includes('\0')) {
      return res.status(400).json({ success: false, error: 'مسار ملف PDF مطلوب' });
    }
    if (!/\.pdf$/i.test(raw)) {
      return res.status(400).json({ success: false, error: 'المسار المحدد يجب أن يكون ملف PDF (.pdf)' });
    }
    try {
      const stat = await fs.stat(raw);
      if (!stat.isFile()) {
        return res.status(404).json({ success: false, error: 'ملف PDF غير موجود في المسار المحدد' });
      }
      const cmd =
        process.platform === 'win32'
          ? 'explorer.exe'
          : process.platform === 'darwin'
          ? 'open'
          : 'xdg-open';
      execFile(cmd, [raw], { windowsHide: false }, () => {});
      res.json({ success: true, path: raw });
    } catch {
      res.status(404).json({
        success: false,
        error: 'ملف PDF غير موجود في المسار المحدد (ربما نُقل أو حُذف)',
      });
    }
  });

  // Safe Link Preview Metadata endpoint for Notion-style Embeds, Bookmarks & Mentions
  app.get('/api/link-preview', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || !isPublicPreviewUrl(rawUrl)) {
      return res.status(400).json({ error: 'رابط غير صالح للمعاينة' });
    }

    const target = parseEmbedTarget(rawUrl);
    const fallback = {
      url: target.url,
      title: target.defaultTitle,
      description: '',
      image: target.thumbnailUrl || '',
      favicon: target.faviconUrl,
      siteName: target.providerLabel,
      provider: target.provider,
    };

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);

      try {
        // Fast official YouTube oEmbed for exact video title & channel author
        if (target.provider === 'youtube') {
          const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(target.url)}&format=json`;
          const ytRes = await fetch(oembedUrl, {
            signal: controller.signal,
            headers: { 'User-Agent': 'AlJamiResearchApp/1.0' },
          });
          if (ytRes.ok) {
            const data: any = await ytRes.json();
            clearTimeout(timer);
            return res.json({
              ...fallback,
              title: typeof data?.title === 'string' && data.title.trim() ? data.title.trim() : fallback.title,
              description:
                typeof data?.author_name === 'string' && data.author_name.trim()
                  ? `القناة: ${data.author_name.trim()}`
                  : '',
              image:
                typeof data?.thumbnail_url === 'string' && data.thumbnail_url.trim()
                  ? data.thumbnail_url.trim()
                  : fallback.image,
              siteName: 'YouTube',
            });
          }
        }

        const pageRes = await fetch(target.url, {
          signal: controller.signal,
          redirect: 'follow',
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; AlJamiResearchBot/1.0)',
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          },
        });
        if (!pageRes.ok) {
          clearTimeout(timer);
          return res.json(fallback);
        }

        const contentType = pageRes.headers.get('content-type') || '';
        if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
          clearTimeout(timer);
          return res.json(fallback);
        }

        // Read only up to ~160 KB of head/page HTML to stay fast & memory-safe
        const reader = pageRes.body?.getReader();
        let html = '';
        if (reader) {
          const decoder = new TextDecoder('utf-8', { fatal: false });
          let bytes = 0;
          while (bytes < 160_000) {
            const { done, value } = await reader.read();
            if (done || !value) break;
            bytes += value.byteLength;
            html += decoder.decode(value, { stream: true });
            if (html.includes('</head>')) break;
          }
          reader.cancel().catch(() => {});
        } else {
          html = (await pageRes.text()).slice(0, 160_000);
        }

        clearTimeout(timer);
        const parsed = extractHtmlLinkMetadata(html, target.url);
        return res.json({
          ...fallback,
          title: parsed.title || fallback.title,
          description: parsed.description || '',
          image: parsed.image || fallback.image,
          siteName: parsed.siteName || fallback.siteName,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return res.json(fallback);
    }
  });
}
