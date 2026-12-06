import type express from 'express';
import path from 'path';
import type { ServerRouteContext } from './context';
import { extractBase64ImagesFromDoc } from '../media/attachments';
import {
  listQuranTadabburSummariesFromDb,
  getQuranTadabburFromDb,
  saveQuranTadabburToDb,
} from '../db/quranTadabbur';

export function registerQuranRoutes(app: express.Express, ctx: ServerRouteContext): void {
  const { getVaultPath, ensureVaultDirs } = ctx;

  // Quran Tadabbur SQLite API (`quran_tadabbur` inside `aljami.db`)
  app.get('/api/quran/tadabbur', async (_req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const items = listQuranTadabburSummariesFromDb(getVaultPath());
      res.json({ items });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err.message });
    }
  });

  app.get('/api/quran/tadabbur/:surah', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const surahNumber = Number(req.params.surah);
      if (!Number.isInteger(surahNumber) || surahNumber < 1 || surahNumber > 114) {
        return res.status(400).json({ error: 'رقم السورة غير صالح (يجب أن يكون بين 1 و 114)' });
      }
      const existing = getQuranTadabburFromDb(getVaultPath(), surahNumber);
      if (existing) {
        return res.json(existing);
      }
      const now = new Date().toISOString();
      return res.json({
        surahNumber,
        surahName: '',
        plainText: '',
        content: { type: 'doc', content: [{ type: 'paragraph' }] },
        wordCount: 0,
        updatedAt: now,
        lastEditedAt: now,
        hasNotes: false,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err.message });
    }
  });

  app.post('/api/quran/tadabbur/:surah', async (req, res) => {
    try {
      await ensureVaultDirs(getVaultPath());
      const activeVaultPath = getVaultPath();
      const surahNumber = Number(req.params.surah);
      if (!Number.isInteger(surahNumber) || surahNumber < 1 || surahNumber > 114) {
        return res.status(400).json({ error: 'رقم السورة غير صالح (يجب أن يكون بين 1 و 114)' });
      }
      const { surahName, content, plainText } = req.body || {};
      let cleanContent = content;
      if (cleanContent && typeof cleanContent === 'object') {
        const attachmentsDir = path.join(activeVaultPath, 'Attachments');
        const extracted = await extractBase64ImagesFromDoc(cleanContent, attachmentsDir);
        cleanContent = extracted.content;
      }
      const saved = saveQuranTadabburToDb(activeVaultPath, surahNumber, {
        surahName: typeof surahName === 'string' ? surahName : undefined,
        content: cleanContent,
        plainText: typeof plainText === 'string' ? plainText : undefined,
      });
      res.json({ success: true, item: saved });
    } catch (err: any) {
      res.status(err?.statusCode || 500).json({ error: err.message });
    }
  });
}
