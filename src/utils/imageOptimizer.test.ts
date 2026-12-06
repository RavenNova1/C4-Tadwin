import test from 'node:test';
import assert from 'node:assert/strict';
import {
  replaceFilenameWithWebp,
  shouldAttemptWebpConversion,
  optimizeImagePayloadToWebp,
} from './imageOptimizer.ts';

test('replaceFilenameWithWebp converts raster extensions cleanly', () => {
  assert.equal(replaceFilenameWithWebp('screenshot.png'), 'screenshot.webp');
  assert.equal(replaceFilenameWithWebp('photo.JPEG'), 'photo.webp');
  assert.equal(replaceFilenameWithWebp('shot.webp'), 'shot.webp');
  assert.equal(replaceFilenameWithWebp(undefined), 'image.webp');
});

test('shouldAttemptWebpConversion skips small payloads, webp, gif, and svg', () => {
  const bigPad = 'A'.repeat(30_000);
  assert.equal(shouldAttemptWebpConversion(`data:image/png;base64,${bigPad}`), true);
  assert.equal(shouldAttemptWebpConversion('data:image/png;base64,iVBORw0='), false);
  assert.equal(shouldAttemptWebpConversion(`data:image/webp;base64,${bigPad}`), false);
  assert.equal(shouldAttemptWebpConversion(`data:image/gif;base64,${bigPad}`), false);
  assert.equal(shouldAttemptWebpConversion(`data:image/svg+xml;base64,${bigPad}`), false);
});

test('optimizeImagePayloadToWebp falls back safely outside DOM environments', async () => {
  const raw = `data:image/png;base64,${'A'.repeat(30_000)}`;
  const res = await optimizeImagePayloadToWebp(raw, 'clip.png');
  assert.equal(res.converted, false);
  assert.equal(res.base64Data, raw);
  assert.equal(res.filename, 'clip.png');
});
