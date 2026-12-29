import { Masala } from '../types';

export interface ParsedImportData {
  type: 'compendium_json' | 'single_masala_json' | 'masail_array_json' | 'zip_archive' | 'markdown' | 'unknown';
  filename: string;
  filesize: number;
  masailCount: number;
  foldersCount: number;
  hasSettings: boolean;
  version?: string;
  exportedAt?: string;
  summaryText: string;
  rawPayload: any;
  rawFile?: File;
  base64Data?: string;
}

/**
 * Converts a raw Markdown or Plain Text string into a TipTap JSON document structure
 */
export function markdownToTipTapDoc(text: string): { title: string; doc: any; tags: string[] } {
  const lines = text.split(/\r?\n/);
  let title = 'مسألة مستوردة';
  const tags: string[] = [];
  const contentNodes: any[] = [];

  let isFirstHeading = true;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // Detect Frontmatter or Tags
    if (line.startsWith('tags:') || line.startsWith('الوسوم:')) {
      const rawTags = line.replace(/^(tags:|الوسوم:)/, '').split(/[,،]/);
      rawTags.forEach(t => {
        const clean = t.trim().replace(/^#/, '');
        if (clean && !tags.includes(clean)) tags.push(clean);
      });
      continue;
    }

    // Detect Headings (# Heading)
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      if (isFirstHeading && level <= 2) {
        title = headingText;
        isFirstHeading = false;
      } else {
        contentNodes.push({
          type: 'heading',
          attrs: { level },
          content: [{ type: 'text', text: headingText }],
        });
      }
      continue;
    }

    // Detect Blockquote (> quote)
    if (line.startsWith('>')) {
      const quoteText = line.replace(/^>\s*/, '');
      contentNodes.push({
        type: 'blockquote',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: quoteText }],
          },
        ],
      });
      continue;
    }

    // Detect Bullet list (- item or * item)
    if (/^[-*•]\s+/.test(line)) {
      const itemText = line.replace(/^[-*•]\s+/, '');
      contentNodes.push({
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: itemText }],
              },
            ],
          },
        ],
      });
      continue;
    }

    // Detect standard paragraph with potential inline footnotes [^1] or [1]
    // Check if line is title if still default
    if (isFirstHeading && line.length < 80 && !line.includes('.')) {
      title = line;
      isFirstHeading = false;
      continue;
    }

    contentNodes.push({
      type: 'paragraph',
      content: [{ type: 'text', text: line }],
    });
  }

  if (contentNodes.length === 0) {
    contentNodes.push({
      type: 'paragraph',
      content: [{ type: 'text', text: '...' }],
    });
  }

  return {
    title,
    tags,
    doc: {
      type: 'doc',
      content: contentNodes,
    },
  };
}

/**
 * Parses and validates an uploaded File object (JSON, ZIP, MD, TXT)
 */
export async function parseImportFile(file: File): Promise<ParsedImportData> {
  const filename = file.name;
  const filesize = file.size;
  const lowerName = filename.toLowerCase();
  const extension = filename.split('.').pop()?.toLowerCase() || '';

  // 1. ZIP Archive, Direct SQLite Database (.db/.sqlite/.sqlite3), or Zstd-compressed backup (.zst/.db.zst/.json.zst)
  if (
    extension === 'zip' ||
    extension === 'db' ||
    extension === 'sqlite' ||
    extension === 'sqlite3' ||
    extension === 'zst' ||
    lowerName.endsWith('.db.zst') ||
    lowerName.endsWith('.sqlite.zst') ||
    lowerName.endsWith('.json.zst')
  ) {
    const isZst = extension === 'zst';
    const isSqliteDb = extension !== 'zip' && !isZst;
    return {
      type: 'zip_archive',
      filename,
      filesize,
      masailCount: -1, // Determined on server extraction
      foldersCount: -1,
      hasSettings: true,
      summaryText: isZst
        ? 'نسخة احتياطية مضغوطة بـ Zstandard (.zst) — سيتم فك ضغطها والتحقق من سلامتها تلقائياً قبل الاستيراد'
        : isSqliteDb
          ? 'قاعدة بيانات الخزانة المحمولة (aljami.db) — تضم كافة المسائل، الأبواب والمجلدات، اللقطات الاحتياطية، الإعدادات، والصحابة والفواصل'
          : 'أرشيف خزانة شامل (.ZIP) — يضم قاعدة البيانات، المرفقات، المسائل، الأبواب والمجلدات، الإعدادات، وحافظ الصحابة والفواصل',
      rawPayload: null,
      rawFile: file,
    };
  }

  // 2. JSON Files
  if (extension === 'json') {
    const text = await file.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('الملف ليس بصيغة JSON صالحة');
    }

    // Full Compendium / Snapshot JSON
    if (json && Array.isArray(json.masail)) {
      const extras: string[] = [];
      if (json.sahabah?.groups?.length) extras.push('حافظ الصحابة');
      if (json.bookmarks?.bookmarks && Object.keys(json.bookmarks.bookmarks).length > 0) {
        extras.push('الفواصل');
      }
      if (json.attachments && Object.keys(json.attachments).length > 0) {
        extras.push(`${Object.keys(json.attachments).length} مرفقات`);
      }
      const extraSuffix = extras.length > 0 ? ` + ${extras.join(' + ')}` : '';
      return {
        type: 'compendium_json',
        filename,
        filesize,
        masailCount: json.masail.length,
        foldersCount: Array.isArray(json.folders) ? json.folders.length : 0,
        hasSettings: !!json.settings,
        version: json.version || '1.0',
        exportedAt: json.exportedAt,
        summaryText: `نسخة احتياطية شاملة (${json.masail.length} مسألة، ${
          Array.isArray(json.folders) ? json.folders.length : 0
        } مجلد${extraSuffix})`,
        rawPayload: json,
      };
    }

    // Array of Masail
    if (Array.isArray(json)) {
      return {
        type: 'masail_array_json',
        filename,
        filesize,
        masailCount: json.length,
        foldersCount: 0,
        hasSettings: false,
        summaryText: `قائمة مسائل متعددة بصيغة JSON (${json.length} مسألة)`,
        rawPayload: { masail: json },
      };
    }

    // Single Masala JSON
    if (json && (json.content || json.title)) {
      const masalaTitle = json.title || 'مسألة مستوردة';
      return {
        type: 'single_masala_json',
        filename,
        filesize,
        masailCount: 1,
        foldersCount: 0,
        hasSettings: false,
        summaryText: `مسألة مفردة: "${masalaTitle}"`,
        rawPayload: { masail: [json] },
      };
    }

    throw new Error('هيكل ملف JSON غير متوافق مع نظام الخزانة');
  }

  // 3. Markdown / Plain Text OR Saved Data Bundle (.txt)
  if (extension === 'md' || extension === 'markdown' || extension === 'txt') {
    const text = await file.text();

    // Check if this .txt file is an AL_JAMI_ALL_SAVED_DATA_BUNDLE.txt multi-file backup
    if (text.includes('FILE:') && text.includes('TARGET_PATH:')) {
      const headerRegex =
        /={40,}\r?\nFILE:\s*([^\r\n]+)\r?\nTARGET_PATH:\s*([^\r\n]+)\r?\n={40,}\r?\n+/g;
      const matches = [...text.matchAll(headerRegex)];
      if (matches.length > 0) {
        let masailCount = 0;
        let foldersCount = 0;
        for (let i = 0; i < matches.length; i++) {
          const rel = matches[i][1].trim().replace(/\\/g, '/');
          if (rel.startsWith('Masail/') && rel.endsWith('.json')) {
            masailCount++;
          } else if (rel.endsWith('folder_tree.json')) {
            const startIdx = matches[i].index! + matches[i][0].length;
            const endIdx = i + 1 < matches.length ? matches[i + 1].index! : text.length;
            try {
              const arr = JSON.parse(text.slice(startIdx, endIdx).trim());
              if (Array.isArray(arr)) foldersCount = arr.length;
            } catch {
              // ignore
            }
          }
        }
        return {
          type: 'compendium_json',
          filename,
          filesize,
          masailCount,
          foldersCount,
          hasSettings: true,
          summaryText: `حزمة بيانات الخزانة الكاملة (${masailCount} مسألة، ${foldersCount} مجلد، الإعدادات، الصحابة، والفواصل)`,
          rawPayload: { rawBundleText: text },
        };
      }
    }

    const { title, doc, tags } = markdownToTipTapDoc(text);

    const newMasala: Partial<Masala> = {
      id: `mas_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      title,
      tags,
      content: doc,
      plainText: text,
      isFavorite: false,
      isArchived: false,
      isDeleted: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    return {
      type: 'markdown',
      filename,
      filesize,
      masailCount: 1,
      foldersCount: 0,
      hasSettings: false,
      summaryText: `ملف نصي / ماركداون سيتم تحويله لمسألة جديدة: "${title}"`,
      rawPayload: { masail: [newMasala] },
    };
  }

  return {
    type: 'unknown',
    filename,
    filesize,
    masailCount: 0,
    foldersCount: 0,
    hasSettings: false,
    summaryText: 'نوع ملف غير مدعوم',
    rawPayload: null,
  };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = error => reject(error);
  });
}
