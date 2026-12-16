import crypto from 'crypto';

function canonicalizeJson(val: any): any {
  if (Array.isArray(val)) return val.map(canonicalizeJson);
  if (val && typeof val === 'object') {
    const out: Record<string, any> = {};
    for (const key of Object.keys(val).sort()) {
      out[key] = canonicalizeJson(val[key]);
    }
    return out;
  }
  return val;
}

export function computeSnapshotContentHash(doc: any): string {
  const clean =
    doc && typeof doc === 'object'
      ? (() => {
          const { _backupMeta: _ignored, ...rest } = doc;
          return rest;
        })()
      : doc;
  const serialized = JSON.stringify(canonicalizeJson(clean));
  return crypto.createHash('sha1').update(serialized, 'utf-8').digest('hex');
}

function hashValue(v: any): string {
  return crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex');
}

function deepEqualJson(a: any, b: any): boolean {
  return JSON.stringify(canonicalizeJson(a)) === JSON.stringify(canonicalizeJson(b));
}

function encodeArrayOps(baseItems: any[], targetItems: any[]): any[] {
  const n = baseItems.length;
  const m = targetItems.length;
  if (n === 0) return targetItems.map((it) => [1, it]);
  if (m === 0) return [];

  const baseHashes = baseItems.map(hashValue);
  const targetHashes = targetItems.map(hashValue);
  const ops: Array<[0, number] | [1, any]> = [];

  if (n * m <= 90_000) {
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (baseHashes[i] === targetHashes[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (baseHashes[i] === targetHashes[j]) {
        ops.push([0, i]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        i++;
      } else {
        ops.push([1, targetItems[j]]);
        j++;
      }
    }
    while (j < m) {
      ops.push([1, targetItems[j]]);
      j++;
    }
  } else {
    const basePos = new Map<string, number[]>();
    baseHashes.forEach((h, idx) => {
      const list = basePos.get(h) || [];
      list.push(idx);
      basePos.set(h, list);
    });
    let cursor = 0;
    for (let j = 0; j < m; j++) {
      const positions = basePos.get(targetHashes[j]);
      const match = positions?.find((p) => p >= cursor);
      if (match !== undefined) {
        ops.push([0, match]);
        cursor = match + 1;
      } else {
        ops.push([1, targetItems[j]]);
      }
    }
  }

  const coalesced: any[] = [];
  let k = 0;
  while (k < ops.length) {
    if (ops[k][0] === 0) {
      const start = ops[k][1] as number;
      let count = 1;
      while (k + count < ops.length && ops[k + count][0] === 0 && ops[k + count][1] === start + count) {
        count++;
      }
      coalesced.push([0, start, count]);
      k += count;
    } else {
      coalesced.push([1, ops[k][1]]);
      k++;
    }
  }
  return coalesced;
}

function decodeArrayOps(baseItems: any[], ops: any[]): any[] | null {
  const out: any[] = [];
  for (const op of ops) {
    if (!Array.isArray(op)) return null;
    if (op[0] === 0) {
      const start = Number(op[1]);
      const count = Number(op[2]);
      if (start < 0 || count < 0 || start + count > baseItems.length) return null;
      out.push(...baseItems.slice(start, start + count));
    } else if (op[0] === 1) {
      out.push(op[1]);
    } else {
      return null;
    }
  }
  return out;
}

function encodeTipTapDocOps(baseDoc: any, targetDoc: any): any[] | null {
  if (
    baseDoc?.type !== 'doc' ||
    targetDoc?.type !== 'doc' ||
    !Array.isArray(baseDoc.content) ||
    !Array.isArray(targetDoc.content)
  ) {
    return null;
  }
  const baseChildren = baseDoc.content;
  const rawOps = encodeArrayOps(baseChildren, targetDoc.content);
  const refined: any[] = [];
  let lastBaseEnd = 0;

  for (let i = 0; i < rawOps.length; i++) {
    const op = rawOps[i];
    if (op[0] === 0) {
      lastBaseEnd = op[1] + op[2];
      refined.push(op);
      continue;
    }
    if (op[0] === 1 && op[1]?.type === 'toggle') {
      const nextCopy = rawOps[i + 1];
      const nextBaseStart = nextCopy?.[0] === 0 ? nextCopy[1] : baseChildren.length;
      if (nextBaseStart === lastBaseEnd + 1) {
        const baseNode = baseChildren[lastBaseEnd];
        if (
          baseNode?.type === 'toggle' &&
          deepEqualJson(baseNode.attrs, op[1].attrs) &&
          Array.isArray(baseNode.content) &&
          Array.isArray(op[1].content) &&
          baseNode.content.length === 2 &&
          op[1].content.length === 2 &&
          deepEqualJson(baseNode.content[0], op[1].content[0]) &&
          Array.isArray(baseNode.content[1]?.content) &&
          Array.isArray(op[1].content[1]?.content)
        ) {
          const bodyOps = encodeArrayOps(baseNode.content[1].content, op[1].content[1].content);
          refined.push([2, lastBaseEnd, bodyOps]);
          lastBaseEnd += 1;
          continue;
        }
      }
    }
    refined.push(op);
  }

  return refined;
}

function decodeTipTapDocOps(baseDoc: any, ops: any[]): any | null {
  if (!Array.isArray(baseDoc?.content)) return null;
  const baseChildren = baseDoc.content;
  const outChildren: any[] = [];

  for (const op of ops) {
    if (!Array.isArray(op)) return null;
    if (op[0] === 0) {
      const start = Number(op[1]);
      const count = Number(op[2]);
      if (start < 0 || count < 0 || start + count > baseChildren.length) return null;
      outChildren.push(...baseChildren.slice(start, start + count));
    } else if (op[0] === 1) {
      outChildren.push(op[1]);
    } else if (op[0] === 2) {
      const baseIdx = Number(op[1]);
      const baseToggle = baseChildren[baseIdx];
      if (!baseToggle || !Array.isArray(baseToggle.content) || !Array.isArray(baseToggle.content[1]?.content)) {
        return null;
      }
      const rebuiltBody = decodeArrayOps(baseToggle.content[1].content, op[2]);
      if (!rebuiltBody) return null;
      const cloned = JSON.parse(JSON.stringify(baseToggle));
      cloned.content[1].content = rebuiltBody;
      outChildren.push(cloned);
    } else {
      return null;
    }
  }

  return { type: 'doc', content: outChildren };
}

export function encodeSnapshotDelta(baseDoc: any, targetDoc: any, baseFilename: string): any | null {
  if (!baseDoc || typeof baseDoc !== 'object' || !targetDoc || typeof targetDoc !== 'object') {
    return null;
  }
  const baseHash = computeSnapshotContentHash(baseDoc);
  const targetHash = computeSnapshotContentHash(targetDoc);

  const delta: Record<string, any> = {
    __aljamiDelta: 1,
    base: baseFilename,
    ...(targetDoc._backupMeta ? { _backupMeta: targetDoc._backupMeta } : {}),
  };

  if (baseHash === targetHash) {
    delta.same = true;
    return delta;
  }

  const handled = new Set(['_backupMeta', 'content', 'draftContent', 'plainText', 'draftPlainText']);
  const setMap: Record<string, any> = {};
  const delKeys: string[] = [];

  for (const [k, v] of Object.entries(targetDoc)) {
    if (handled.has(k)) continue;
    if (!deepEqualJson(baseDoc[k], v)) {
      setMap[k] = v;
    }
  }

  for (const k of Object.keys(baseDoc)) {
    if (k === '_backupMeta') continue;
    if (!(k in targetDoc)) delKeys.push(k);
  }

  if (baseDoc.content && targetDoc.content) {
    if (!deepEqualJson(baseDoc.content, targetDoc.content)) {
      const ops = encodeTipTapDocOps(baseDoc.content, targetDoc.content);
      if (ops) delta.cOps = ops;
      else setMap.content = targetDoc.content;
    }
  } else if (!baseDoc.content && targetDoc.content) {
    setMap.content = targetDoc.content;
  }

  if (baseDoc.draftContent && targetDoc.draftContent) {
    if (!deepEqualJson(baseDoc.draftContent, targetDoc.draftContent)) {
      const ops = encodeTipTapDocOps(baseDoc.draftContent, targetDoc.draftContent);
      if (ops) delta.dOps = ops;
      else setMap.draftContent = targetDoc.draftContent;
    }
  } else if (!baseDoc.draftContent && targetDoc.draftContent) {
    setMap.draftContent = targetDoc.draftContent;
  }

  for (const [field, opKey] of [
    ['plainText', 'pOps'],
    ['draftPlainText', 'dpOps'],
  ] as const) {
    if (typeof baseDoc[field] === 'string' && typeof targetDoc[field] === 'string') {
      if (baseDoc[field] !== targetDoc[field]) {
        delta[opKey] = encodeArrayOps(baseDoc[field].split('\n'), targetDoc[field].split('\n'));
      }
    } else if (baseDoc[field] === undefined && typeof targetDoc[field] === 'string') {
      setMap[field] = targetDoc[field];
    }
  }

  if (Object.keys(setMap).length > 0) delta.set = setMap;
  if (delKeys.length > 0) delta.del = delKeys;

  return delta;
}

export function isDeltaPayload(val: any): boolean {
  return Boolean(val && typeof val === 'object' && val.__aljamiDelta === 1);
}

export function applySnapshotDelta(baseDoc: any, deltaVal: any): any | null {
  if (!isDeltaPayload(deltaVal)) return deltaVal;
  if (!baseDoc || typeof baseDoc !== 'object') return null;

  const out: Record<string, any> = JSON.parse(JSON.stringify(baseDoc));
  delete out._backupMeta;
  if (deltaVal._backupMeta) out._backupMeta = deltaVal._backupMeta;
  if (deltaVal.same) return out;

  if (Array.isArray(deltaVal.del)) {
    for (const k of deltaVal.del) delete out[k];
  }
  if (deltaVal.set && typeof deltaVal.set === 'object') {
    for (const [k, v] of Object.entries(deltaVal.set)) out[k] = v;
  }
  if (Array.isArray(deltaVal.cOps)) {
    const rebuilt = decodeTipTapDocOps(baseDoc.content, deltaVal.cOps);
    if (!rebuilt) return null;
    out.content = rebuilt;
  }
  if (Array.isArray(deltaVal.dOps)) {
    const rebuilt = decodeTipTapDocOps(baseDoc.draftContent, deltaVal.dOps);
    if (!rebuilt) return null;
    out.draftContent = rebuilt;
  }
  if (Array.isArray(deltaVal.pOps)) {
    const decoded = decodeArrayOps(String(baseDoc.plainText || '').split('\n'), deltaVal.pOps);
    if (!decoded) return null;
    out.plainText = decoded.join('\n');
  }
  if (Array.isArray(deltaVal.dpOps)) {
    const decoded = decodeArrayOps(String(baseDoc.draftPlainText || '').split('\n'), deltaVal.dpOps);
    if (!decoded) return null;
    out.draftPlainText = decoded.join('\n');
  }

  return out;
}
