import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatMediaTimestamp,
  parseMediaTimestamp,
  ensureYouTubeJsApiUrl,
} from './timestampHelpers';

test('formatMediaTimestamp formats MM:SS and HH:MM:SS cleanly', () => {
  assert.equal(formatMediaTimestamp(0), '00:00');
  assert.equal(formatMediaTimestamp(5), '00:05');
  assert.equal(formatMediaTimestamp(255), '04:15');
  assert.equal(formatMediaTimestamp(3665), '01:01:05');
  assert.equal(formatMediaTimestamp(-12), '00:00');
  assert.equal(formatMediaTimestamp(255.9), '04:15');
});

test('parseMediaTimestamp parses MM:SS, HH:MM:SS, bracketed timestamps, and rejects invalid inputs', () => {
  assert.equal(parseMediaTimestamp('04:15'), 255);
  assert.equal(parseMediaTimestamp('[04:15]'), 255);
  assert.equal(parseMediaTimestamp('1:02:03'), 3723);
  assert.equal(parseMediaTimestamp('90'), 90);
  assert.equal(parseMediaTimestamp('04:75'), null);
  assert.equal(parseMediaTimestamp('abc'), null);
  assert.equal(parseMediaTimestamp(''), null);
});

test('ensureYouTubeJsApiUrl adds enablejsapi=1 and optional start/autoplay for YouTube URLs only', () => {
  const yt = ensureYouTubeJsApiUrl('https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0', {
    startSeconds: 125,
    autoplay: true,
  });
  assert.ok(yt.includes('enablejsapi=1'));
  assert.ok(yt.includes('start=125'));
  assert.ok(yt.includes('autoplay=1'));

  const other = 'https://example.com/embed/123';
  assert.equal(ensureYouTubeJsApiUrl(other, { startSeconds: 10 }), other);
});
