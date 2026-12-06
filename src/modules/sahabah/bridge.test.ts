import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function loadBridgeInSandbox(fetchImpl: any) {
  const store = new Map<string, string>();
  const localStorageMock = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, val: string) => {
      store.set(key, String(val));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  const windowObj: any = {
    localStorage: localStorageMock,
    confirm: () => true,
  };
  const context = vm.createContext({
    window: windowObj,
    fetch: fetchImpl,
    console: { warn: () => {}, error: () => {}, log: () => {} },
    Blob: class {},
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    document: { createElement: () => ({}), body: { appendChild: () => {} } },
    requestAnimationFrame: (fn: any) => fn(),
    setTimeout,
  });

  const bridgeCode = fs.readFileSync(path.join(process.cwd(), 'public', 'sahabah', 'bridge.js'), 'utf-8');
  vm.runInContext(bridgeCode, context);
  return { api: windowObj.api, windowObj, store };
}

test('public/sahabah/*.json match seed_vault/Sahabah/*.json identically', () => {
  const pubSahabah = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'public', 'sahabah', 'sahabah_data.json'), 'utf-8')
  );
  const seedSahabah = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'seed_vault', 'Sahabah', 'sahabah_data.json'), 'utf-8')
  );
  assert.equal(pubSahabah.groups.length, 10);
  assert.deepEqual(pubSahabah, seedSahabah);

  const pubTabiin = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'public', 'sahabah', 'tabiin_data.json'), 'utf-8')
  );
  const seedTabiin = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'seed_vault', 'Sahabah', 'tabiin_data.json'), 'utf-8')
  );
  assert.equal(pubTabiin.groups.length, 5);
  assert.deepEqual(pubTabiin, seedTabiin);
});

test('bridge.js prioritizes /api/sahabah/data, falls back cleanly when offline, and ignores stale cache on API hit', async () => {
  const fetchedUrls: string[] = [];
  const { api, store } = loadBridgeInSandbox(async (url: string) => {
    fetchedUrls.push(url);
    if (url === 'sahabah_data.json' || url === 'tabiin_data.json') {
      const data = JSON.parse(
        fs.readFileSync(path.join(process.cwd(), 'public', 'sahabah', url), 'utf-8')
      );
      return { ok: true, status: 200, json: async () => data };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });

  // Pre-seed empty localStorage entry — bridge.js must ignore it and fall back to *_data.json when API fails
  store.set('aljami_sahabah_sahabah', JSON.stringify({ groups: [], stats: {} }));

  const sahabah = await api.loadData('sahabah');
  assert.equal(sahabah.groups.length, 10);
  assert.equal(fetchedUrls[0], '/api/sahabah/data?section=sahabah');
  assert.equal(fetchedUrls[1], 'sahabah_data.json');

  const tabiin = await api.loadData('tabiin');
  assert.equal(tabiin.groups.length, 5);
  assert.equal(fetchedUrls[2], '/api/sahabah/data?section=tabiin');
  assert.equal(fetchedUrls[3], 'tabiin_data.json');

  // Calling loadData again should hit memCache (no extra fetch)
  const cachedCountBefore = fetchedUrls.length;
  const cachedSahabah = await api.loadData('sahabah');
  assert.equal(cachedSahabah.groups.length, 10);
  assert.equal(fetchedUrls.length, cachedCountBefore);

  // Verify authoritative /api/sahabah/data overrides stale localStorage in a fresh instance
  const fresh = loadBridgeInSandbox(async (url: string) => {
    if (url === '/api/sahabah/data?section=sahabah') {
      return { ok: true, status: 200, json: async () => ({ groups: [{ id: 'db', name: 'SQLite', members: [] }], stats: {} }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  });
  fresh.store.set('aljami_sahabah_sahabah', JSON.stringify({ groups: [{ id: 'stale', name: 'Old', members: [] }], stats: {} }));
  const authoritative = await fresh.api.loadData('sahabah');
  assert.equal(authoritative.groups[0].id, 'db');
});

test('bridge.js saveData persists to memCache and localStorage cleanly', async () => {
  const { api, store } = loadBridgeInSandbox(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true }),
  }));

  const payload = { groups: [{ id: 'g1', name: 'اختبار', members: [] }], stats: {} };
  const res = await api.saveData('sahabah', payload);
  assert.equal(res.success, true);

  const stored = JSON.parse(store.get('aljami_sahabah_sahabah')!);
  assert.equal(stored.groups.length, 1);
  assert.equal(stored.groups[0].name, 'اختبار');
});
