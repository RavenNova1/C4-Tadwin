import path from 'path';
import crypto from 'crypto';
import { fs } from '../db/connection';

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
};

/**
 * Recursively finds any embedded base64 data:image/... strings inside a TipTap JSON tree,
 * saves each decoded binary file into `attachmentsDir`, and rewrites `attrs.src` to `/api/attachments/<file>`.
 */
export async function extractBase64ImagesFromDoc(
  content: any,
  attachmentsDir: string
): Promise<{ content: any; extractedCount: number }> {
  if (!content || typeof content !== 'object') {
    return { content, extractedCount: 0 };
  }

  let extractedCount = 0;

  async function walk(node: any): Promise<any> {
    if (Array.isArray(node)) {
      const mapped = [];
      for (const item of node) {
        mapped.push(await walk(item));
      }
      return mapped;
    }
    if (!node || typeof node !== 'object') return node;

    let nextAttrs = node.attrs;
    if (
      node.type === 'image' &&
      node.attrs &&
      typeof node.attrs.src === 'string' &&
      node.attrs.src.startsWith('data:image/')
    ) {
      const match = node.attrs.src.match(
        /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/
      );
      if (match && match[2]) {
        try {
          const mime = match[1].toLowerCase();
          const ext = MIME_TO_EXT[mime] || 'png';
          const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
          if (buffer.length > 0) {
            await fs.ensureDir(attachmentsDir);
            const hash = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 12);
            const filename = `img_hash_${hash}.${ext}`;
            const targetPath = path.join(attachmentsDir, filename);
            if (!(await fs.pathExists(targetPath))) {
              await fs.writeFile(targetPath, buffer);
            }
            nextAttrs = { ...node.attrs, src: `/api/attachments/${filename}` };
            extractedCount++;
          }
        } catch {
          // Keep original src if decode fails
        }
      }
    }

    let nextContent = node.content;
    if (Array.isArray(node.content)) {
      nextContent = [];
      for (const child of node.content) {
        nextContent.push(await walk(child));
      }
    }

    if (nextAttrs !== node.attrs || nextContent !== node.content) {
      return {
        ...node,
        ...(nextAttrs !== undefined ? { attrs: nextAttrs } : {}),
        ...(nextContent !== undefined ? { content: nextContent } : {}),
      };
    }
    return node;
  }

  const updated = await walk(content);
  return { content: updated, extractedCount };
}
