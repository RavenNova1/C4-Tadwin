import express from 'express';
import path from 'path';
import { createRequire } from 'module';

import {
  ALJAMI_DB_FILENAME,
  resolveInitialVaultPath,
  ensureVaultSubdirs,
  openVaultDatabase,
  closeAllVaultDatabases,
  trimAllVaultDatabasesMemory,
} from './server/db/connection';
import { seedUnifiedVaultIfFresh, ensureDailyAutoBackup } from './server/db/vaultSnapshots';
import type { ServerRouteContext } from './server/routes/context';
import { registerVaultRoutes } from './server/routes/vaultRoutes';
import { registerMediaRoutes } from './server/routes/mediaRoutes';
import { registerFileRoutes } from './server/routes/fileRoutes';
import { registerQuranRoutes } from './server/routes/quranRoutes';
import { registerVibeVaultRoutes } from './server/routes/vibevaultRoutes';
import { registerHubRoutes } from './server/routes/hubRoutes';
import { registerAiRoutes } from './server/routes/aiRoutes';

const req = typeof require !== 'undefined'
  ? require
  : createRequire(
      typeof process !== 'undefined' && process.cwd
        ? 'file:///' + process.cwd().replace(/\\/g, '/') + '/'
        : 'file:///'
    );
const rawFs = req('fs-extra');
const fs = rawFs?.default && typeof rawFs.ensureDir !== 'function' ? rawFs.default : rawFs;
const rawArchiver = req('archiver');
function createZipArchive(options: Record<string, any> = {}) {
  if (typeof rawArchiver?.ZipArchive === 'function') {
    return new rawArchiver.ZipArchive(options);
  }
  if (typeof rawArchiver === 'function') {
    return rawArchiver('zip', options);
  }
  if (typeof rawArchiver?.default === 'function') {
    return rawArchiver.default('zip', options);
  }
  if (typeof rawArchiver?.create === 'function') {
    return rawArchiver.create('zip', options);
  }
  throw new Error('Unsupported archiver module export');
}
const rawAdmZip = req('adm-zip');
const AdmZip = typeof rawAdmZip === 'function' ? rawAdmZip : rawAdmZip?.default || rawAdmZip;

const app = express();
const PORT = 3000;

// Increase payload limit for images and rich content
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Track backend idle activity so SQLite page cache & WAL shrink automatically when AFK
let lastApiActivityAt = Date.now();
let hasTrimmedSinceLastActivity = false;

// Standardize every /api/* 4xx/5xx JSON response to `{ success: false, error: string }`
app.use('/api', (req, res, next) => {
  if (req.path !== '/vault/trim-memory' && req.path !== '/health') {
    lastApiActivityAt = Date.now();
    hasTrimmedSinceLastActivity = false;
  }
  const originalJson = res.json.bind(res);
  res.json = ((body: any) => {
    if (res.statusCode >= 400 && body && typeof body === 'object' && !Array.isArray(body)) {
      const normalized = {
        success: false,
        ...body,
        error:
          typeof body.error === 'string' && body.error.trim()
            ? body.error
            : 'حدث خطأ غير متوقع في الخادم',
      };
      return originalJson(normalized);
    }
    return originalJson(body);
  }) as typeof res.json;
  next();
});

// Determine Unified Vault Path using executable-adjacent portable detection first:
// 1) Explicit VAULT_PATH env -> 2) Portable root (aljami.db / portable.flag) -> 3) Persisted custom pointer -> 4) Platform default
const initialVaultResolution = resolveInitialVaultPath();
let activeVaultPath = initialVaultResolution.vaultPath;

// Ensure Vault root + Attachments/ exist and open SQLite database
async function ensureVaultDirs(vaultPath: string) {
  activeVaultPath = await ensureVaultSubdirs(vaultPath);
  openVaultDatabase(activeVaultPath);
}

// Migrate legacy JSON files (non-destructively) or seed fresh dataset directly into aljami.db
async function seedInitialDataIfFresh() {
  await seedUnifiedVaultIfFresh(activeVaultPath);
}

// Shared context passed to domain route modules
const routeContext: ServerRouteContext = {
  getVaultPath: () => activeVaultPath,
  setVaultPath: (nextPath: string) => {
    activeVaultPath = nextPath;
  },
  ensureVaultDirs,
  fs,
  createZipArchive,
  AdmZip,
  markTrimmed: () => {
    hasTrimmedSinceLastActivity = true;
  },
};

// Mount domain route modules (all 57 REST endpoints preserved identically)
registerVaultRoutes(app, routeContext);
registerMediaRoutes(app, routeContext);
registerFileRoutes(app, routeContext);
registerQuranRoutes(app, routeContext);
registerVibeVaultRoutes(app, routeContext);
registerHubRoutes(app, routeContext);
registerAiRoutes(app, routeContext);

// Strict JSON 404 fallback for any unknown /api/* route (never raw Express HTML)
app.all('/api/*', (req, res) => {
  res.status(404).json({
    success: false,
    error: `API endpoint not found: ${req.method} ${req.path}`,
  });
});

// Global Express JSON error middleware (prevents HTML responses or leaked Node stack traces)
app.use(
  (
    err: any,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (res.headersSent) {
      return next(err);
    }
    const status =
      typeof err?.status === 'number'
        ? err.status
        : typeof err?.statusCode === 'number'
        ? err.statusCode
        : 500;
    const safeMessage =
      err?.type === 'entity.parse.failed'
        ? 'بيانات JSON المرسلة غير صالحة'
        : typeof err?.message === 'string' && err.message.trim()
        ? err.message
        : 'حدث خطأ غير متوقع في الخادم';
    if (req.path.startsWith('/api/') || req.path === '/api') {
      return res.status(status).json({ success: false, error: safeMessage });
    }
    return res.status(status).json({ success: false, error: safeMessage });
  }
);

// -------------------------------------------------------------
// Vite Server Integration & Bootstrapping
// -------------------------------------------------------------
async function startServer() {
  await ensureVaultDirs(activeVaultPath);
  await seedInitialDataIfFresh();

  // Automatic daily DB-only rolling backup (keeps latest 5, never copies Attachments/)
  try {
    const autoBackupResult = await ensureDailyAutoBackup(activeVaultPath);
    if (autoBackupResult.created) {
      console.log(`Created daily SQLite auto-backup: Backups/${autoBackupResult.filename}`);
    }
  } catch (err) {
    console.error('Failed initial daily auto-backup:', err);
  }

  const dailyAutoBackupInterval = setInterval(() => {
    ensureDailyAutoBackup(activeVaultPath).catch((err) => {
      console.error('Failed scheduled daily auto-backup:', err);
    });
  }, 24 * 60 * 60 * 1000);
  if (typeof dailyAutoBackupInterval.unref === 'function') {
    dailyAutoBackupInterval.unref();
  }

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const currentDir = typeof __dirname !== 'undefined' ? __dirname : process.cwd();
    const distPath = fs.existsSync(path.join(currentDir, 'index.html'))
      ? currentDir
      : path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Automatic idle memory trimmer: shrinks SQLite cache once after 2 minutes of zero API activity
  const idleMemoryTrimInterval = setInterval(() => {
    if (!hasTrimmedSinceLastActivity && Date.now() - lastApiActivityAt >= 120_000) {
      trimAllVaultDatabasesMemory();
      if (typeof (global as any).gc === 'function') {
        try {
          (global as any).gc();
        } catch {
          // Ignore GC invocation errors
        }
      }
      hasTrimmedSinceLastActivity = true;
    }
  }, 60_000);
  if (typeof idleMemoryTrimInterval.unref === 'function') {
    idleMemoryTrimInterval.unref();
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`جامع المسائل server running at http://localhost:${PORT}`);
    console.log(
      `Active Vault Path (${initialVaultResolution.source}): ${activeVaultPath} [${ALJAMI_DB_FILENAME}]`
    );
  });

  // Release idle local HTTP keep-alive sockets promptly instead of holding socket buffers while AFK
  server.keepAliveTimeout = 5000;
  server.headersTimeout = 10000;

  server.on('error', (err: any) => {
    if (err && err.code === 'EADDRINUSE') {
      console.warn(`Port ${PORT} is already in use by an active instance. Running in client mode.`);
    } else {
      console.error('Server error:', err);
    }
  });

  const gracefulShutdown = () => {
    clearInterval(dailyAutoBackupInterval);
    clearInterval(idleMemoryTrimInterval);
    closeAllVaultDatabases();
    server.close();
  };

  process.on('SIGINT', gracefulShutdown);
  process.on('SIGTERM', gracefulShutdown);
  process.on('exit', gracefulShutdown);
}

startServer().catch((err) => {
  console.error('Fatal Server Boot Error:', err);
});
