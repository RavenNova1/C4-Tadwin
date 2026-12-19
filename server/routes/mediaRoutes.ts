import type express from 'express';
import path from 'path';
import crypto from 'crypto';
import type { ServerRouteContext } from './context';
import {
  classifyMediaFile,
  buildSafeMediaFilename,
  getMediaMimeType,
  getDisplayMediaTitle,
  parseByteRange,
} from '../../src/utils/mediaHelpers';

export function registerMediaRoutes(app: express.Express, ctx: ServerRouteContext): void {
  const { getVaultPath, fs } = ctx;

  // 11. Upload / Paste Image silently into AlJami_Vault/Attachments
  app.post('/api/vault/upload-image', async (req, res) => {
    try {
      const { base64Data, filename } = req.body;
      if (!base64Data) {
        return res.status(400).json({ error: 'No image data provided' });
      }

      const activeVaultPath = getVaultPath();
      const matches = base64Data.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      const buffer = Buffer.from(matches ? matches[2] : base64Data, 'base64');

      const timestamp = Date.now();
      const hash = crypto.randomBytes(4).toString('hex');
      const safeFilename = filename
        ? `img_${timestamp}_${hash}_${filename.replace(/[^a-zA-Z0-9._-]/g, '')}`
        : `img_${timestamp}_${hash}.png`;

      const targetDir = path.join(activeVaultPath, 'Attachments');
      await fs.ensureDir(targetDir);
      const targetPath = path.join(targetDir, safeFilename);

      await fs.writeFile(targetPath, buffer);

      const relativeUrl = `/api/attachments/${safeFilename}`;
      res.json({
        success: true,
        url: relativeUrl,
        filename: safeFilename,
        fullPath: `${activeVaultPath}\\Attachments\\${safeFilename}`,
      });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 11b. Stream-upload local MP3 Audio / MP4 Video straight into AlJami_Vault/Attachments (zero base64 RAM bloat)
  app.post('/api/vault/upload-media', async (req, res) => {
    try {
      const rawFilename =
        typeof req.query.filename === 'string' && req.query.filename.trim()
          ? req.query.filename.trim()
          : 'media';
      const contentType = String(req.headers['content-type'] || '');
      const kind = classifyMediaFile(rawFilename, contentType);
      if (!kind) {
        return res.status(400).json({
          error: 'صيغة الملف غير مدعومة. يدعم المحرر ملفات الصوت (MP3, M4A, WAV, OGG) والفيديو (MP4, WebM, MOV).',
        });
      }

      const hash = crypto.randomBytes(4).toString('hex');
      const safeFilename = buildSafeMediaFilename(kind, rawFilename, Date.now(), hash);
      const targetDir = path.join(getVaultPath(), 'Attachments');
      await fs.ensureDir(targetDir);
      const targetPath = path.join(targetDir, safeFilename);

      const writeStream = fs.createWriteStream(targetPath);
      let aborted = false;

      req.on('aborted', () => {
        aborted = true;
        writeStream.destroy();
        fs.remove(targetPath).catch(() => {});
      });

      writeStream.on('error', (err: any) => {
        fs.remove(targetPath).catch(() => {});
        if (!res.headersSent) {
          res.status(500).json({ error: err?.message || 'فشل حفظ ملف الوسائط محلياً' });
        }
      });

      writeStream.on('finish', async () => {
        if (aborted || res.headersSent) return;
        try {
          const stat = await fs.stat(targetPath);
          if (stat.size === 0) {
            await fs.remove(targetPath).catch(() => {});
            return res.status(400).json({ error: 'الملف المحدد فارغ.' });
          }
          const mimeType = getMediaMimeType(safeFilename, contentType);
          res.json({
            success: true,
            kind,
            filename: safeFilename,
            title: getDisplayMediaTitle(safeFilename, kind === 'audio' ? 'تسجيل صوتي' : 'مقطع فيديو'),
            url: `/api/attachments/${encodeURIComponent(safeFilename)}`,
            mimeType,
            size: stat.size,
            fullPath: path.join(targetDir, safeFilename),
          });
        } catch (err: any) {
          if (!res.headersSent) {
            res.status(500).json({ error: err?.message || 'تعذر قراءة معلومات الملف المحفوظ' });
          }
        }
      });

      req.pipe(writeStream);
    } catch (error: any) {
      if (!res.headersSent) {
        res.status(500).json({ error: error.message });
      }
    }
  });

  // 11b-2. Chunked streaming upload for large MP4/MP3 files
  app.post('/api/vault/upload-media-chunk', async (req, res) => {
    try {
      const uploadIdRaw = typeof req.query.uploadId === 'string' ? req.query.uploadId : '';
      const uploadId = uploadIdRaw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
      const chunkIndex = Number(req.query.chunkIndex);
      const totalChunks = Number(req.query.totalChunks);
      const rawFilename =
        typeof req.query.filename === 'string' && req.query.filename.trim()
          ? req.query.filename.trim()
          : 'media';
      const contentType = String(req.headers['content-type'] || '');
      const kind = classifyMediaFile(rawFilename, contentType);

      if (
        !uploadId ||
        !Number.isInteger(chunkIndex) ||
        !Number.isInteger(totalChunks) ||
        chunkIndex < 0 ||
        totalChunks <= 0 ||
        chunkIndex >= totalChunks
      ) {
        return res.status(400).json({ error: 'بيانات تقسيم الملف غير صالحة.' });
      }
      if (!kind) {
        return res.status(400).json({
          error: 'صيغة الملف غير مدعومة. يدعم المحرر ملفات الصوت (MP3, M4A, WAV, OGG) والفيديو (MP4, WebM, MOV, MKV).',
        });
      }

      const targetDir = path.join(getVaultPath(), 'Attachments');
      await fs.ensureDir(targetDir);
      const chunkPath = path.join(targetDir, `.upload_${uploadId}_${chunkIndex}.part`);
      const assembledPath = path.join(targetDir, `.upload_${uploadId}.part`);

      const writeStream = fs.createWriteStream(chunkPath, { flags: 'w' });
      let aborted = false;

      req.on('aborted', () => {
        aborted = true;
        writeStream.destroy();
        fs.remove(chunkPath).catch(() => {});
      });

      writeStream.on('error', (err: any) => {
        fs.remove(chunkPath).catch(() => {});
        if (!res.headersSent) {
          res.status(500).json({ error: err?.message || 'فشل كتابة جزء ملف الوسائط' });
        }
      });

      writeStream.on('finish', async () => {
        if (aborted || res.headersSent) return;
        try {
          if (chunkIndex < totalChunks - 1) {
            return res.json({ success: true, done: false, chunkIndex, totalChunks });
          }
          const outStream = fs.createWriteStream(assembledPath, { flags: 'w' });
          await new Promise<void>((resolve, reject) => {
            outStream.on('error', reject);
            outStream.on('finish', resolve);
            (async () => {
              for (let i = 0; i < totalChunks; i++) {
                const p = path.join(targetDir, `.upload_${uploadId}_${i}.part`);
                if (!(await fs.pathExists(p))) {
                  throw new Error(`الجزء رقم ${i + 1} من الملف مفقود.`);
                }
                const chunkBuf = await fs.readFile(p);
                outStream.write(chunkBuf);
              }
              outStream.end();
            })().catch((err) => {
              outStream.destroy();
              reject(err);
            });
          });
          for (let i = 0; i < totalChunks; i++) {
            await fs.remove(path.join(targetDir, `.upload_${uploadId}_${i}.part`)).catch(() => {});
          }
          const stat = await fs.stat(assembledPath);
          if (stat.size === 0) {
            await fs.remove(assembledPath).catch(() => {});
            return res.status(400).json({ error: 'الملف المحدد فارغ.' });
          }
          const hash = crypto.randomBytes(4).toString('hex');
          const safeFilename = buildSafeMediaFilename(kind, rawFilename, Date.now(), hash);
          const finalPath = path.join(targetDir, safeFilename);
          await fs.move(assembledPath, finalPath, { overwrite: true });
          const mimeType = getMediaMimeType(safeFilename, contentType);
          res.json({
            success: true,
            done: true,
            kind,
            filename: safeFilename,
            title: getDisplayMediaTitle(safeFilename, kind === 'audio' ? 'تسجيل صوتي' : 'مقطع فيديو'),
            url: `/api/attachments/${encodeURIComponent(safeFilename)}`,
            mimeType,
            size: stat.size,
            fullPath: finalPath,
          });
        } catch (err: any) {
          fs.remove(assembledPath).catch(() => {});
          if (!res.headersSent) {
            res.status(500).json({ error: err?.message || 'تعذر إكمال حفظ ملف الوسائط' });
          }
        }
      });

      req.pipe(writeStream);
    } catch (error: any) {
      if (!res.headersSent) {
        res.status(500).json({ error: error.message });
      }
    }
  });

  // 11c. List audio/video files already stored in AlJami_Vault/Attachments
  app.get('/api/vault/media-files', async (_req, res) => {
    try {
      const targetDir = path.join(getVaultPath(), 'Attachments');
      if (!(await fs.pathExists(targetDir))) {
        return res.json({ files: [] });
      }
      const entries = await fs.readdir(targetDir);
      const mediaFiles: any[] = [];
      for (const name of entries) {
        if (name.startsWith('.')) continue;
        const kind = classifyMediaFile(name);
        if (!kind) continue;
        const fullPath = path.join(targetDir, name);
        try {
          const stat = await fs.stat(fullPath);
          if (!stat.isFile()) continue;
          mediaFiles.push({
            filename: name,
            title: getDisplayMediaTitle(name, kind === 'audio' ? 'تسجيل صوتي' : 'مقطع فيديو'),
            url: `/api/attachments/${encodeURIComponent(name)}`,
            kind,
            mimeType: getMediaMimeType(name),
            size: stat.size,
            modifiedAt: stat.mtime.toISOString(),
          });
        } catch {
          // ignore unreadable entry
        }
      }
      mediaFiles.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
      res.json({ files: mediaFiles });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  // 12. Serve attachments with explicit RFC-7233 HTTP 206 Partial Content byte-range streaming for MP4/MP3
  app.get('/api/attachments/:filename', async (req, res) => {
    try {
      const rawParam = req.params.filename || '';
      let decodedParam = rawParam;
      try {
        decodedParam = decodeURIComponent(rawParam);
      } catch {
        decodedParam = rawParam;
      }
      const safeName = path.basename(decodedParam);
      if (!safeName || safeName === '.' || safeName === '..') {
        return res.status(400).json({ success: false, error: 'Invalid attachment name' });
      }

      const attachmentsBase = path.resolve(getVaultPath(), 'Attachments');
      const filePath = path.resolve(attachmentsBase, safeName);
      if (!filePath.startsWith(attachmentsBase + path.sep)) {
        return res.status(400).json({ success: false, error: 'Invalid attachment path' });
      }
      if (!(await fs.pathExists(filePath))) {
        return res.status(404).json({ success: false, error: 'Attachment not found' });
      }

      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        return res.status(404).json({ success: false, error: 'Attachment not found' });
      }

      const fileSize = stat.size;
      const mimeType = getMediaMimeType(safeName);
      const rangeResult = parseByteRange(req.headers.range, fileSize);

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=3600, no-transform');
      res.setHeader('Content-Type', mimeType);

      if (rangeResult.status === 'unsatisfiable') {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        return res.status(416).end();
      }

      if (rangeResult.status === 'partial') {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${rangeResult.start}-${rangeResult.end}/${fileSize}`);
        res.setHeader('Content-Length', String(rangeResult.chunkSize));

        if (req.method === 'HEAD') {
          return res.end();
        }

        const stream = fs.createReadStream(filePath, {
          start: rangeResult.start,
          end: rangeResult.end,
        });
        res.on('close', () => stream.destroy());
        stream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.end();
        });
        stream.pipe(res);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(fileSize));

      if (req.method === 'HEAD') {
        return res.end();
      }

      const stream = fs.createReadStream(filePath);
      res.on('close', () => stream.destroy());
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      stream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: 'Failed to serve attachment' });
      }
    }
  });
}
