import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('desktop close waits for writes across documents and editor lifetimes', async (t) => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalFetch = globalThis.fetch;
  const acks: boolean[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: Object.assign(new EventTarget(), { alert() {} }),
  });
  t.after(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/window/flush-ack');
    acks.push(JSON.parse(String(init?.body)).ok);
    return new Response();
  };
  const { trackVaultWrite } = await import('./hostBridge');
  const close = () => window.__jamiHostDispatch!('flush-before-close');

  // A's editor has unmounted, B is still mounted and flushes on close.
  const a = deferred();
  const b = deferred();
  trackVaultWrite(a.promise);
  window.addEventListener('jami-flush-before-close', (event) => {
    (event as CustomEvent).detail.promises.push(b.promise);
  }, { once: true });
  close();
  b.resolve();
  await tick();
  assert.deepEqual(acks, []);
  const late = deferred();
  trackVaultWrite(late.promise);
  a.resolve();
  await tick();
  assert.deepEqual(acks, []);
  late.resolve();
  await tick();
  assert.deepEqual(acks, [true]);

  // A failure must survive even when the rejected write has already
  // left the pending set before the other save finishes.
  const slow = deferred();
  trackVaultWrite(slow.promise);
  close();
  const failed = deferred();
  trackVaultWrite(failed.promise);
  failed.reject(new Error('disk full'));
  await tick();
  slow.resolve();
  await tick();
  assert.deepEqual(acks, [true, false]);

  // An edit made during shutdown cannot be acknowledged as saved.
  window.addEventListener('jami-flush-before-close', (event) => {
    (event as CustomEvent).detail.checks.push(() => false);
  }, { once: true });
  close();
  await tick();
  assert.deepEqual(acks, [true, false, false]);

  // A timed-out attempt must never acknowledge a subsequent close.
  const stalled = deferred();
  trackVaultWrite(stalled.promise);
  close();
  window.__jamiHostDispatch!('flush-failed');
  close();
  stalled.resolve();
  await tick();
  assert.deepEqual(acks, [true, false, false, true]);

  // Retry only after current edits have had the opportunity to supersede
  // the earlier failure. The retry itself also gates the acknowledgement.
  const latest = deferred();
  const retry = deferred();
  let started = false;
  window.addEventListener('jami-flush-before-close', (event) => {
    (event as CustomEvent).detail.retries.push(() => {
      started = true;
      return retry.promise;
    });
  }, { once: true });
  trackVaultWrite(latest.promise);
  close();
  await tick();
  assert.equal(started, false);
  latest.resolve();
  await tick();
  assert.equal(started, true);
  assert.equal(acks.length, 4);
  retry.reject(new Error('retry failed'));
  await tick();
  assert.deepEqual(acks, [true, false, false, true, false]);

  // Generation token is forwarded, sync listener throws still unlock closingWrites & ack false,
  // and transient ack POST failure retries once cleanly.
  const rawBodies: Array<{ ok: boolean; token?: number }> = [];
  let failOnce = true;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/window/flush-ack');
    rawBodies.push(JSON.parse(String(init?.body)));
    if (failOnce) {
      failOnce = false;
      throw new Error('transient network blip');
    }
    return new Response();
  };
  const origDispatch = window.dispatchEvent.bind(window);
  window.dispatchEvent = () => {
    throw new Error('sync dispatch boom');
  };
  window.__jamiHostDispatch!('flush-before-close', { gen: 42 });
  await tick();
  window.dispatchEvent = origDispatch;
  assert.deepEqual(rawBodies, [
    { ok: false, token: 42 },
    { ok: false, token: 42 },
  ]);

  // Subsequent close works because closingWrites was cleared in finally.
  window.__jamiHostDispatch!('flush-before-close', { gen: 43 });
  await tick();
  assert.deepEqual(rawBodies.at(-1), { ok: true, token: 43 });

  // Round 2: detail.retries MUST execute BEFORE detail.checks blocks close
  // so a previously failed global draft can recover on shutdown.
  let recovered = false;
  window.addEventListener('jami-flush-before-close', (event) => {
    const d = (event as CustomEvent).detail;
    d.checks.push(() => recovered);
    d.retries.push(async () => {
      recovered = true;
    });
  }, { once: true });
  window.__jamiHostDispatch!('flush-before-close', { gen: 44 });
  await tick();
  assert.equal(recovered, true);
  assert.deepEqual(rawBodies.at(-1), { ok: true, token: 44 });
});
