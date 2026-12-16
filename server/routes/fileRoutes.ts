import type express from 'express';
import path from 'path';
import os from 'os';
import zlib from 'zlib';
import { spawn, spawnSync } from 'child_process';
import type { ServerRouteContext } from './context';
import { listMasailFromDb } from '../db/masail';
import { getKvJson, setKvJson } from '../db/kvModules';
import { getFileExtension, getMediaMimeType, parseByteRange } from '../../src/utils/mediaHelpers';

const SEARCH_ROOTS_KV_KEY = 'external_file_search_roots';
const MAX_REMEMBERED_ROOTS = 25;

function cleanInputPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^["']+|["']+$/g, '').trim();
  if (!trimmed || trimmed.includes('\0')) return null;
  return trimmed;
}

function getFileStreamMimeType(filename: string): string {
  const ext = getFileExtension(filename);
  switch (ext) {
    case 'pdf':
      return 'application/pdf';
    case 'txt':
    case 'log':
    case 'csv':
      return 'text/plain; charset=utf-8';
    case 'md':
      return 'text/markdown; charset=utf-8';
    case 'json':
      return 'application/json; charset=utf-8';
    case 'html':
    case 'htm':
      return 'text/html; charset=utf-8';
    case 'xml':
      return 'application/xml; charset=utf-8';
    default:
      return getMediaMimeType(filename, 'application/octet-stream');
  }
}

export function extractPdfPageCountFromBuffer(buf: Buffer): number | null {
  if (!buf || buf.length < 16) return null;
  const text = buf.toString('latin1');
  let bestCount: number | null = null;

  let idx = 0;
  while (idx < text.length) {
    const pos = text.indexOf('/Pages', idx);
    if (pos === -1) break;
    const nextChar = text[pos + 6] || ' ';
    if (!/[A-Za-z0-9]/.test(nextChar)) {
      const slice = text.slice(pos, Math.min(text.length, pos + 420));
      const m = slice.match(/\/Count\s+(\d+)/);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > 0 && n < 500_000) {
          bestCount = bestCount === null ? n : Math.max(bestCount, n);
        }
      }
    }
    idx = pos + 6;
  }

  if (bestCount !== null) return bestCount;

  // Fallback for compressed /ObjStm PDF 1.5+ streams
  let scanFrom = 0;
  let checked = 0;
  while (checked < 48 && scanFrom < buf.length) {
    const sIdx = buf.indexOf('stream', scanFrom);
    if (sIdx === -1) break;
    let dStart = sIdx + 6;
    if (buf[dStart] === 0x0d) dStart++;
    if (buf[dStart] === 0x0a) {
      dStart++;
    } else {
      scanFrom = sIdx + 6;
      continue;
    }
    const endIdx = buf.indexOf('endstream', dStart);
    if (endIdx === -1) break;
    scanFrom = endIdx + 9;
    checked++;
    if (buf[dStart] === 0x78 && endIdx - dStart < 512 * 1024) {
      try {
        const inf = zlib.inflateSync(buf.subarray(dStart, endIdx)).toString('latin1');
        let subIdx = 0;
        while (subIdx < inf.length) {
          const pIdx = inf.indexOf('/Pages', subIdx);
          if (pIdx === -1) break;
          if (!/[A-Za-z0-9]/.test(inf[pIdx + 6] || ' ')) {
            const m = inf.slice(pIdx, Math.min(inf.length, pIdx + 420)).match(/\/Count\s+(\d+)/);
            if (m) {
              const n = Number(m[1]);
              if (Number.isFinite(n) && n > 0 && n < 500_000) {
                bestCount = bestCount === null ? n : Math.max(bestCount, n);
              }
            }
          }
          subIdx = pIdx + 6;
        }
        if (bestCount !== null) return bestCount;
      } catch {
        // Not valid zlib object stream
      }
    }
  }

  const pageMatches = text.match(/\/Type\s*\/Page(?![A-Za-z])/g);
  return pageMatches && pageMatches.length > 0 ? pageMatches.length : null;
}

function extractPdfQuickPageCount(fsMod: any, filePath: string): number | null {
  try {
    const stat = fsMod.statSync(filePath);
    const total = Number(stat.size) || 0;
    if (total <= 0) return null;
    const CHUNK = 160 * 1024;
    const fd = fsMod.openSync(filePath, 'r');
    try {
      if (total <= CHUNK * 2) {
        const buf = Buffer.alloc(total);
        fsMod.readSync(fd, buf, 0, total, 0);
        return extractPdfPageCountFromBuffer(buf);
      }
      const head = Buffer.alloc(CHUNK);
      fsMod.readSync(fd, head, 0, CHUNK, 0);
      const fromHead = extractPdfPageCountFromBuffer(head);
      if (fromHead !== null) return fromHead;

      const tail = Buffer.alloc(CHUNK);
      fsMod.readSync(fd, tail, 0, CHUNK, Math.max(0, total - CHUNK));
      return extractPdfPageCountFromBuffer(tail);
    } finally {
      fsMod.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function buildFileInfo(fsMod: any, filePath: string) {
  const name = path.basename(filePath) || filePath;
  const extension = getFileExtension(name);
  const isPdf = extension === 'pdf';
  const parentDir = path.dirname(filePath);
  let exists = false;
  let size = 0;
  let modifiedAt = '';
  try {
    const st = fsMod.statSync(filePath);
    exists = st.isFile();
    if (exists) {
      size = Number(st.size) || 0;
      modifiedAt = st.mtime ? st.mtime.toISOString() : '';
    }
  } catch {
    exists = false;
  }
  const pdfPageCount = exists && isPdf ? extractPdfQuickPageCount(fsMod, filePath) : null;
  return {
    exists,
    isFile: exists,
    path: filePath,
    name,
    extension,
    parentDir,
    size,
    modifiedAt,
    isPdf,
    pdfPageCount,
  };
}

function rememberSearchRoot(vaultPath: string, dirPath: string): void {
  try {
    const cur = getKvJson<unknown[]>(vaultPath, SEARCH_ROOTS_KV_KEY);
    const list = Array.isArray(cur)
      ? cur.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
    const filtered = list.filter((r) => r.toLowerCase() !== dirPath.toLowerCase());
    filtered.unshift(dirPath);
    setKvJson(vaultPath, SEARCH_ROOTS_KV_KEY, filtered.slice(0, MAX_REMEMBERED_ROOTS));
  } catch {
    // Non-fatal
  }
}

function loadRememberedSearchRoots(vaultPath: string): string[] {
  try {
    const cur = getKvJson<unknown[]>(vaultPath, SEARCH_ROOTS_KV_KEY);
    return Array.isArray(cur)
      ? cur.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'target',
  'windows',
  'program files',
  'program files (x86)',
  'appdata',
  '$recycle.bin',
  'system volume information',
  'programdata',
  '.cargo',
  '.rustup',
]);

function findMatchingFileInRoots(
  fsMod: any,
  roots: Array<{ dir: string; maxDepth: number }>,
  fileName: string,
  fileSize: number,
  lastModifiedMs?: number,
  budgetMs: number = 750
): string | null {
  const targetLower = fileName.trim().toLowerCase();
  if (!targetLower) return null;
  const started = Date.now();
  const visited = new Set<string>();
  const matches: Array<{ filePath: string; diffMs: number }> = [];

  for (const { dir, maxDepth } of roots) {
    if (Date.now() - started >= budgetMs) break;
    const queue: Array<{ cur: string; depth: number }> = [{ cur: dir, depth: 0 }];
    while (queue.length > 0) {
      if (Date.now() - started >= budgetMs) break;
      const item = queue.shift()!;
      const normKey = item.cur.toLowerCase();
      if (visited.has(normKey)) continue;
      visited.add(normKey);

      let entries: any[];
      try {
        entries = fsMod.readdirSync(item.cur, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const ent of entries) {
        if (Date.now() - started >= budgetMs) break;
        const entryName = String(ent.name || '');
        if (ent.isDirectory()) {
          if (item.depth < maxDepth && !SKIP_DIRS.has(entryName.toLowerCase())) {
            queue.push({ cur: path.join(item.cur, entryName), depth: item.depth + 1 });
          }
          continue;
        }
        if (!ent.isFile()) continue;
        if (entryName.toLowerCase() !== targetLower) continue;

        const full = path.join(item.cur, entryName);
        try {
          const st = fsMod.statSync(full);
          if (Number(st.size) !== Number(fileSize)) continue;
          const diffMs =
            typeof lastModifiedMs === 'number' && Number.isFinite(lastModifiedMs)
              ? Math.abs((st.mtimeMs || 0) - lastModifiedMs)
              : Number.MAX_SAFE_INTEGER / 2;
          if (diffMs <= 2500) return full;
          matches.push({ filePath: full, diffMs });
        } catch {
          continue;
        }
      }
    }
  }

  matches.sort((a, b) => a.diffMs - b.diffMs);
  return matches[0]?.filePath || null;
}

export function registerFileRoutes(app: express.Express, ctx: ServerRouteContext): void {
  const { getVaultPath, fs } = ctx;

  app.post('/api/files/browse', (req, res) => {
    if (process.platform !== 'win32') {
      return res.status(400).json({ success: false, error: 'يرجى لصق مسار الملف يدوياً على هذا النظام' });
    }
    const title = String(req.body?.title || 'اختيار ملف أو كتاب للربط المباشر (دون نسخ)').replace(/'/g, "''");
    const multiple = req.body?.multiple !== false;
    const preset = String(req.body?.filterPreset || 'all');
    const hintName = String(req.body?.initialFileName || '').trim().replace(/'/g, "''");

    const filterStr =
      preset === 'pdf'
        ? 'PDF Documents (*.pdf)|*.pdf|All Files (*.*)|*.*'
        : preset === 'docs'
        ? 'Documents (*.pdf;*.doc;*.docx;*.txt;*.md;*.epub;*.pptx;*.xlsx)|*.pdf;*.doc;*.docx;*.txt;*.md;*.epub;*.pptx;*.xlsx|All Files (*.*)|*.*'
        : 'All Files (*.*)|*.*|PDF Documents (*.pdf)|*.pdf';

    const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '${title}'
$dlg.Filter = '${filterStr}'
$dlg.Multiselect = ${multiple ? '$true' : '$false'}
$dlg.CheckFileExists = $true
if ('${hintName}' -ne '') { $dlg.FileName = '${hintName}' }
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    foreach ($f in $dlg.FileNames) { Write-Output $f }
}
`;
    const result = spawnSync('powershell', ['-NoProfile', '-Sta', '-Command', ps], {
      encoding: 'utf-8',
      windowsHide: true,
    });
    const rawPaths = String(result.stdout || '')
      .split(/\r?\n/)
      .map((l) => cleanInputPath(l))
      .filter((p): p is string => Boolean(p && fs.existsSync(p)));

    if (rawPaths.length === 0) {
      return res.json({ cancelled: true, files: [] });
    }

    const vaultPath = getVaultPath();
    const files = rawPaths.map((p) => {
      rememberSearchRoot(vaultPath, path.dirname(p));
      return buildFileInfo(fs, p);
    });
    return res.json({ cancelled: false, files });
  });

  app.post('/api/files/inspect', (req, res) => {
    const candidate = cleanInputPath(req.body?.path);
    if (!candidate) {
      return res.status(400).json({ success: false, error: 'مسار الملف مطلوب' });
    }
    return res.json({ success: true, file: buildFileInfo(fs, candidate) });
  });

  app.post('/api/files/resolve-dropped', (req, res) => {
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : '';
    const fileSize = Number(req.body?.fileSize) || 0;
    const lastModifiedMs =
      typeof req.body?.lastModifiedMs === 'number' ? req.body.lastModifiedMs : undefined;
    if (!fileName) {
      return res.status(400).json({ success: false, error: 'اسم الملف مطلوب' });
    }

    const vaultPath = getVaultPath();
    const home = os.homedir();
    const roots: Array<{ dir: string; maxDepth: number }> = [];
    const seen = new Set<string>();
    const addRoot = (dir: string, maxDepth: number) => {
      if (!dir) return;
      const key = dir.toLowerCase();
      if (seen.has(key)) return;
      try {
        if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) {
          seen.add(key);
          roots.push({ dir, maxDepth });
        }
      } catch {
        // ignore
      }
    };

    for (const r of loadRememberedSearchRoots(vaultPath)) addRoot(r, 3);
    addRoot(vaultPath, 4);
    addRoot(path.join(home, 'Desktop'), 5);
    addRoot(path.join(home, 'Downloads'), 5);
    addRoot(path.join(home, 'Documents'), 5);
    addRoot(path.join(home, 'OneDrive', 'Desktop'), 5);
    addRoot(path.join(home, 'OneDrive', 'Documents'), 5);
    addRoot(path.join(home, 'OneDrive'), 4);
    addRoot(home, 2);

    const matched = findMatchingFileInRoots(fs, roots, fileName, fileSize, lastModifiedMs, 750);
    if (!matched) {
      return res.json({ resolved: false });
    }
    rememberSearchRoot(vaultPath, path.dirname(matched));
    return res.json({ resolved: true, file: buildFileInfo(fs, matched) });
  });

  app.post('/api/files/open', (req, res) => {
    const candidate = cleanInputPath(req.body?.path);
    if (!candidate) {
      return res.status(400).json({ success: false, error: 'مسار الملف مطلوب' });
    }
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
      return res.status(404).json({
        success: false,
        error: 'الملف غير موجود في المسار المحدد (ربما نُقل أو أُعيدت تسميته)',
      });
    }

    const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const child = spawn(cmd, [candidate], { detached: true, stdio: 'ignore' });
    child.unref();
    return res.json({ success: true, path: candidate });
  });

  app.post('/api/files/reveal', (req, res) => {
    const candidate = cleanInputPath(req.body?.path);
    if (!candidate) {
      return res.status(400).json({ success: false, error: 'مسار الملف مطلوب' });
    }
    if (!fs.existsSync(candidate)) {
      const parent = path.dirname(candidate);
      if (fs.existsSync(parent)) {
        const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
        const child = spawn(cmd, [parent], { detached: true, stdio: 'ignore' });
        child.unref();
        return res.json({ success: true, revealedParent: true });
      }
      return res.status(404).json({ success: false, error: 'المسار غير موجود على الجهاز' });
    }

    if (process.platform === 'win32') {
      const child = spawn('explorer.exe', [`/select,${candidate}`], { detached: true, stdio: 'ignore' });
      child.unref();
    } else if (process.platform === 'darwin') {
      const child = spawn('open', ['-R', candidate], { detached: true, stdio: 'ignore' });
      child.unref();
    } else {
      const child = spawn('xdg-open', [path.dirname(candidate)], { detached: true, stdio: 'ignore' });
      child.unref();
    }
    return res.json({ success: true });
  });

  const STANDALONE_LIBRARY_KV_KEY = 'workbench_standalone_files';
  const PIC_OR_VIDEO_EXTS = new Set([
    'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico',
    'mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv', 'avi',
  ]);

  const walkExternalFileAst = (node: any, out: any[]) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const ch of node) walkExternalFileAst(ch, out);
      return;
    }
    if (node.type === 'externalFile' && node.attrs) {
      out.push(node.attrs);
    }
    if (Array.isArray(node.content)) {
      for (const ch of node.content) walkExternalFileAst(ch, out);
    }
  };

  app.get('/api/files/library', (_req, res) => {
    try {
      const vaultPath = getVaultPath();
      const rows = listMasailFromDb(vaultPath, { summaryOnly: false }).filter(
        (m: any) => !m.isDeleted && !m.isArchived
      );

      const byKey = new Map<string, any>();
      const mergeEntry = (attrs: any, masalaRef: { id: string; title: string } | null, isStandalone: boolean) => {
        const filePath = String(attrs?.filePath || '').trim();
        const fileName = String(attrs?.fileName || 'ملف').trim();
        const ext = String(attrs?.extension || getFileExtension(filePath || fileName)).toLowerCase();
        if (PIC_OR_VIDEO_EXTS.has(ext)) return;
        if (!filePath && !fileName) return;

        const key = filePath ? filePath.toLowerCase() : `name::${fileName.toLowerCase()}`;
        let bookmarks: any[] = [];
        if (Array.isArray(attrs?.bookmarks)) bookmarks = attrs.bookmarks;
        else if (typeof attrs?.bookmarks === 'string' && attrs.bookmarks.trim()) {
          try {
            const p = JSON.parse(attrs.bookmarks);
            if (Array.isArray(p)) bookmarks = p;
          } catch {
            // ignore
          }
        }

        if (!byKey.has(key)) {
          const info = filePath ? buildFileInfo(fs, filePath) : null;
          byKey.set(key, {
            id: key,
            filePath,
            fileName,
            displayName: String(attrs?.displayName || '').trim() || fileName,
            extension: ext,
            fileSize: info?.exists ? info.size : Number(attrs?.fileSize) || 0,
            exists: Boolean(info?.exists),
            isPdf: ext === 'pdf',
            pdfPageCount: info?.pdfPageCount ?? attrs?.pdfPageCount ?? null,
            targetPage: attrs?.targetPage ?? null,
            note: String(attrs?.note || '').trim(),
            isStandalone,
            bookmarks,
            masail: masalaRef ? [{ id: masalaRef.id, title: masalaRef.title, targetPage: attrs?.targetPage ?? null }] : [],
          });
        } else {
          const ex = byKey.get(key)!;
          if (isStandalone) ex.isStandalone = true;
          if (masalaRef && !ex.masail.some((m: any) => m.id === masalaRef.id)) {
            ex.masail.push({ id: masalaRef.id, title: masalaRef.title, targetPage: attrs?.targetPage ?? null });
          }
          if (bookmarks.length > 0) ex.bookmarks.push(...bookmarks);
        }
      };

      for (const r of rows) {
        if (!r.content || typeof r.content !== 'object') continue;
        const found: any[] = [];
        walkExternalFileAst(r.content, found);
        for (const attrs of found) mergeEntry(attrs, { id: r.id, title: r.title }, false);
      }

      const standalone = getKvJson<any[]>(vaultPath, STANDALONE_LIBRARY_KV_KEY);
      if (Array.isArray(standalone)) {
        for (const item of standalone) mergeEntry(item, null, true);
      }

      return res.json({ success: true, files: Array.from(byKey.values()) });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'Library failed' });
    }
  });

  app.post('/api/files/library/standalone', (req, res) => {
    const incoming = Array.isArray(req.body?.files) ? req.body.files : [];
    const vaultPath = getVaultPath();
    const cur = getKvJson<any[]>(vaultPath, STANDALONE_LIBRARY_KV_KEY);
    const list: any[] = Array.isArray(cur) ? cur : [];
    for (const item of incoming) {
      const p = String(item?.path || item?.filePath || '').trim();
      if (!p) continue;
      const ext = String(item?.extension || getFileExtension(p)).toLowerCase();
      if (PIC_OR_VIDEO_EXTS.has(ext)) continue;
      const idx = list.findIndex((x) => String(x?.filePath || '').toLowerCase() === p.toLowerCase());
      if (idx !== -1) list.splice(idx, 1);
      list.unshift({
        filePath: p,
        fileName: item?.name || item?.fileName || path.basename(p),
        displayName: item?.displayName || item?.name || path.basename(p),
        extension: ext,
        fileSize: Number(item?.size || item?.fileSize) || 0,
        pdfPageCount: item?.pdfPageCount ?? null,
      });
    }
    setKvJson(vaultPath, STANDALONE_LIBRARY_KV_KEY, list);
    return res.json({ success: true });
  });

  app.post('/api/files/library/standalone/remove', (req, res) => {
    const target = String(req.body?.filePath || '').trim().toLowerCase();
    if (!target) return res.status(400).json({ success: false, error: 'المسار مطلوب' });
    const vaultPath = getVaultPath();
    const cur = getKvJson<any[]>(vaultPath, STANDALONE_LIBRARY_KV_KEY);
    const list = Array.isArray(cur)
      ? cur.filter((x) => String(x?.filePath || '').toLowerCase() !== target)
      : [];
    setKvJson(vaultPath, STANDALONE_LIBRARY_KV_KEY, list);
    return res.json({ success: true });
  });

  app.all('/api/files/stream', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.status(405).json({ success: false, error: 'Method not allowed' });
    }
    const candidate = cleanInputPath(req.query.path);
    if (!candidate) {
      return res.status(400).json({ success: false, error: 'مسار الملف مطلوب' });
    }
    try {
      const stat = await fs.stat(candidate);
      if (!stat.isFile()) {
        return res.status(404).json({ success: false, error: 'الملف غير موجود' });
      }
      const fileSize = stat.size;
      const filename = path.basename(candidate) || 'file';
      const mime = getFileStreamMimeType(filename);
      const rangeResult = parseByteRange(req.headers.range, fileSize);

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', mime);
      res.setHeader(
        'Content-Disposition',
        `inline; filename*=UTF-8''${encodeURIComponent(filename)}`
      );

      if (rangeResult.status === 'unsatisfiable') {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        return res.status(416).end();
      }
      if (rangeResult.status === 'partial') {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${rangeResult.start}-${rangeResult.end}/${fileSize}`);
        res.setHeader('Content-Length', String(rangeResult.chunkSize));
        if (req.method === 'HEAD') return res.end();
        const stream = fs.createReadStream(candidate, {
          start: rangeResult.start,
          end: rangeResult.end,
        });
        res.on('close', () => stream.destroy());
        stream.pipe(res);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(fileSize));
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(candidate);
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    } catch {
      return res.status(404).json({ success: false, error: 'الملف غير موجود في المسار المحدد' });
    }
  });
}
