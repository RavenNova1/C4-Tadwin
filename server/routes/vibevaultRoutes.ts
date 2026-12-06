import type express from 'express';
import type { ServerRouteContext } from './context';
import { ALJAMI_DB_FILENAME } from '../db/connection';
import { getKvJson, setKvJson } from '../db/kvModules';
import {
  listVibeVaultFoldersFromDb,
  createVibeVaultFolderInDb,
  renameVibeVaultFolderInDb,
  deleteVibeVaultFolderInDb,
  listVibeVaultFilesFromDb,
  createVibeVaultFileInDb,
  updateVibeVaultFileInDb,
  duplicateVibeVaultFileInDb,
  deleteVibeVaultFileInDb,
  listVibeVaultFileVersionsFromDb,
  addVibeVaultFileVersionInDb,
  updateVibeVaultVersionInDb,
  deleteVibeVaultVersionInDb,
  getVibeVaultVersionWithFileFromDb,
  listVibeVaultSnippetsFromDb,
  saveVibeVaultSnippetInDb,
  patchVibeVaultSnippetInDb,
  duplicateVibeVaultSnippetInDb,
  deleteVibeVaultSnippetInDb,
  getVibeVaultSnippetFromDb,
  exportVibeVaultSnapshotFromDb,
  importVibeVaultSnapshotToDb,
} from '../db/vibevault';
import { buildUnifiedPatch, getExtensionForLanguage } from '../../src/utils/vibeVaultDiff';

function sanitizeDownloadFilename(rawName: string, fallback = 'export.txt'): string {
  const cleaned = String(rawName || '')
    .replace(/[\r\n"\\/:*?<>|]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 120)
    .trim();
  return cleaned || fallback;
}

function handleVibeVaultError(res: express.Response, error: any, fallbackMessage: string) {
  const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
  res.status(status).json({ success: false, error: error?.message || fallbackMessage });
}

export function registerVibeVaultRoutes(app: express.Express, ctx: ServerRouteContext): void {
  const { getVaultPath, ensureVaultDirs } = ctx;

  // VibeVault Config API
  app.get('/api/vibevault/config', async (_req, res) => {
    try {
      const stored = getKvJson<any>(getVaultPath(), 'vibevault_config');
      if (stored.exists && stored.value) {
        return res.json(stored.value);
      }
      res.json({ theme: 'dark', accentColor: 'blue' });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/vibevault/config', async (req, res) => {
    try {
      setKvJson(getVaultPath(), 'vibevault_config', req.body || {});
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/vibevault/folders', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const kindParam = typeof req.query.kind === 'string' ? req.query.kind : undefined;
      const kind = kindParam === 'files' || kindParam === 'snippets' ? kindParam : undefined;
      const folders = listVibeVaultFoldersFromDb(getVaultPath(), kind);
      res.json({ folders });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to list VibeVault folders');
    }
  });

  app.post('/api/vibevault/folders', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const folder = createVibeVaultFolderInDb(getVaultPath(), {
        name: req.body?.name,
        kind: req.body?.kind,
        parentId: req.body?.parentId ?? null,
      });
      res.status(201).json({ folder });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to create VibeVault folder');
    }
  });

  app.patch('/api/vibevault/folders/:id', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const folder = renameVibeVaultFolderInDb(getVaultPath(), req.params.id, {
        name: req.body?.name,
        parentId: req.body?.parentId,
      });
      res.json({ folder });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to update VibeVault folder');
    }
  });

  app.delete('/api/vibevault/folders/:id', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const result = deleteVibeVaultFolderInDb(getVaultPath(), req.params.id);
      res.json({ success: true, ...result });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to delete VibeVault folder');
    }
  });

  app.get('/api/vibevault/files', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : undefined;
      const includeArchived = req.query.includeArchived === '1' || req.query.includeArchived === 'true';
      const query = typeof req.query.q === 'string' ? req.query.q : undefined;
      const files = listVibeVaultFilesFromDb(getVaultPath(), { folderId, includeArchived, query });
      res.json({ files });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to list VibeVault files');
    }
  });

  app.post('/api/vibevault/files', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const created = createVibeVaultFileInDb(getVaultPath(), {
        name: req.body?.name,
        language: req.body?.language,
        folderId: req.body?.folderId ?? null,
        content: req.body?.content,
        note: req.body?.note,
        model: req.body?.model,
      });
      res.status(201).json(created);
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to create VibeVault file');
    }
  });

  app.patch('/api/vibevault/files/:id', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const file = updateVibeVaultFileInDb(getVaultPath(), req.params.id, {
        name: req.body?.name,
        language: req.body?.language,
        folderId: req.body?.folderId,
        isPinned: typeof req.body?.isPinned === 'boolean' ? req.body.isPinned : undefined,
        isArchived: typeof req.body?.isArchived === 'boolean' ? req.body.isArchived : undefined,
      });
      res.json({ file });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to update VibeVault file');
    }
  });

  app.post('/api/vibevault/files/:id/duplicate', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const duplicated = duplicateVibeVaultFileInDb(getVaultPath(), req.params.id);
      res.status(201).json(duplicated);
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to duplicate VibeVault file');
    }
  });

  app.delete('/api/vibevault/files/:id', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const deleted = deleteVibeVaultFileInDb(getVaultPath(), req.params.id);
      if (!deleted) return res.status(404).json({ error: 'File not found' });
      res.json({ success: true });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to delete VibeVault file');
    }
  });

  app.get('/api/vibevault/files/:id/versions', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const history = listVibeVaultFileVersionsFromDb(getVaultPath(), req.params.id);
      res.json(history);
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to list file versions');
    }
  });

  app.post('/api/vibevault/files/:id/versions', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const version = addVibeVaultFileVersionInDb(getVaultPath(), req.params.id, {
        content: typeof req.body?.content === 'string' ? req.body.content : '',
        note: req.body?.note,
        model: req.body?.model,
      });
      res.status(201).json({ version });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to save new file version');
    }
  });

  app.patch('/api/vibevault/versions/:versionId', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const version = updateVibeVaultVersionInDb(getVaultPath(), req.params.versionId, {
        note: req.body?.note,
        model: req.body?.model,
      });
      res.json({ version });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to update version metadata');
    }
  });

  app.delete('/api/vibevault/versions/:versionId', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const result = deleteVibeVaultVersionInDb(getVaultPath(), req.params.versionId);
      res.json(result);
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to delete version');
    }
  });

  app.get('/api/vibevault/versions/:versionId/export', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const found = getVibeVaultVersionWithFileFromDb(getVaultPath(), req.params.versionId);
      if (!found) return res.status(404).json({ error: 'Version not found' });
      const baseName = found.file.name;
      const dotIdx = baseName.lastIndexOf('.');
      const rawDownloadName =
        dotIdx > 0
          ? `${baseName.slice(0, dotIdx)}.v${found.version.versionNumber}${baseName.slice(dotIdx)}`
          : `${baseName}.v${found.version.versionNumber}.${getExtensionForLanguage(found.file.language)}`;
      const safeName = sanitizeDownloadFilename(rawDownloadName, 'version.txt');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.send(found.version.content);
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to export file version');
    }
  });

  app.post('/api/vibevault/diff/unified-patch', (req, res) => {
    try {
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : 'file.txt';
      const oldText = typeof req.body?.oldText === 'string' ? req.body.oldText : '';
      const newText = typeof req.body?.newText === 'string' ? req.body.newText : '';
      const oldLabel = typeof req.body?.oldLabel === 'string' ? req.body.oldLabel : 'v1';
      const newLabel = typeof req.body?.newLabel === 'string' ? req.body.newLabel : 'v2';
      const patch = buildUnifiedPatch(fileName, oldLabel, newLabel, oldText, newText);
      res.json({ patch });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to generate unified patch');
    }
  });

  app.get('/api/vibevault/snippets', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const folderId = typeof req.query.folderId === 'string' ? req.query.folderId : undefined;
      const language = typeof req.query.language === 'string' ? req.query.language : undefined;
      const tag = typeof req.query.tag === 'string' ? req.query.tag : undefined;
      const includeArchived = req.query.includeArchived === '1' || req.query.includeArchived === 'true';
      const query = typeof req.query.q === 'string' ? req.query.q : undefined;
      const snippets = listVibeVaultSnippetsFromDb(getVaultPath(), {
        folderId,
        language,
        tag,
        includeArchived,
        query,
      });
      res.json({ snippets });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to list VibeVault snippets');
    }
  });

  app.post('/api/vibevault/snippets', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const snippet = saveVibeVaultSnippetInDb(getVaultPath(), {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        title: req.body?.title,
        language: req.body?.language,
        code: req.body?.code,
        tags: req.body?.tags,
        note: req.body?.note,
        folderId: req.body?.folderId ?? null,
        isPinned: typeof req.body?.isPinned === 'boolean' ? req.body.isPinned : undefined,
        isArchived: typeof req.body?.isArchived === 'boolean' ? req.body.isArchived : undefined,
      });
      res.status(201).json({ snippet });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to save VibeVault snippet');
    }
  });

  app.patch('/api/vibevault/snippets/:id', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const snippet = patchVibeVaultSnippetInDb(getVaultPath(), req.params.id, {
        title: req.body?.title,
        language: req.body?.language,
        code: req.body?.code,
        tags: req.body?.tags,
        note: req.body?.note,
        folderId: req.body?.folderId,
        isPinned: typeof req.body?.isPinned === 'boolean' ? req.body.isPinned : undefined,
        isArchived: typeof req.body?.isArchived === 'boolean' ? req.body.isArchived : undefined,
      });
      res.json({ snippet });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to update VibeVault snippet');
    }
  });

  app.post('/api/vibevault/snippets/:id/duplicate', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const snippet = duplicateVibeVaultSnippetInDb(getVaultPath(), req.params.id);
      res.status(201).json({ snippet });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to duplicate VibeVault snippet');
    }
  });

  app.delete('/api/vibevault/snippets/:id', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const deleted = deleteVibeVaultSnippetInDb(getVaultPath(), req.params.id);
      if (!deleted) return res.status(404).json({ error: 'Snippet not found' });
      res.json({ success: true });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to delete VibeVault snippet');
    }
  });

  app.get('/api/vibevault/snippets/:id/export', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const snippet = getVibeVaultSnippetFromDb(getVaultPath(), req.params.id);
      if (!snippet) return res.status(404).json({ error: 'Snippet not found' });
      const ext = getExtensionForLanguage(snippet.language);
      const safeName = sanitizeDownloadFilename(`${snippet.title}.${ext}`, `snippet.${ext}`);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.send(snippet.code);
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to export VibeVault snippet');
    }
  });

  app.get('/api/vibevault/stats', async (_req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const activeVaultPath = getVaultPath();
      const snapshot = exportVibeVaultSnapshotFromDb(activeVaultPath);
      res.json({
        foldersCount: snapshot.folders.length,
        filesCount: snapshot.files.length,
        activeFilesCount: snapshot.files.filter((f) => !f.isArchived).length,
        versionsCount: snapshot.versions.length,
        snippetsCount: snapshot.snippets.length,
        activeSnippetsCount: snapshot.snippets.filter((s) => !s.isArchived).length,
        activeVaultPath,
        dbFile: ALJAMI_DB_FILENAME,
      });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to read VibeVault stats');
    }
  });

  app.get('/api/vibevault/export-json', async (_req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const activeVaultPath = getVaultPath();
      const snapshot = exportVibeVaultSnapshotFromDb(activeVaultPath);
      const cfg = getKvJson<Record<string, unknown>>(activeVaultPath, 'vibevault_config');
      const datePart = new Date().toISOString().slice(0, 10);
      const safeName = sanitizeDownloadFilename(`vibevault-backup-${datePart}.json`, 'vibevault-backup.json');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.send(
        JSON.stringify(
          {
            format: 'vibevault-backup',
            version: '1.2',
            exportedAt: new Date().toISOString(),
            ...snapshot,
            config: cfg.exists ? cfg.value : undefined,
          },
          null,
          2
        )
      );
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to export VibeVault JSON');
    }
  });

  app.post('/api/vibevault/import-json', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const activeVaultPath = getVaultPath();
      const body = req.body && typeof req.body === 'object' ? req.body : null;
      if (!body) return res.status(400).json({ error: 'Invalid VibeVault JSON payload' });
      const mode = body.mode === 'replace' ? 'replace' : 'merge';
      const payload = body.vibeVault && typeof body.vibeVault === 'object' ? body.vibeVault : body;
      const summary = importVibeVaultSnapshotToDb(activeVaultPath, payload, mode);
      if (body.config && typeof body.config === 'object') {
        setKvJson(activeVaultPath, 'vibevault_config', body.config);
      }
      res.json({ success: true, mode, summary });
    } catch (error) {
      handleVibeVaultError(res, error, 'Failed to import VibeVault JSON');
    }
  });
}
