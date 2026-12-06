import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyMediaFile,
  getMediaMimeType,
  buildSafeMediaFilename,
  getDisplayMediaTitle,
  formatMediaFileSize,
  parseMediaTimeInput,
  formatMediaTime,
  resolveSegmentLoopBounds,
  shouldWrapSegmentLoop,
  normalizeMediaMarkers,
  parseByteRange,
} from './mediaHelpers';
import { masalaToMarkdown, masalaToPrintableHtml } from './exporter';
import { hasMeaningfulToggleBody } from './toggleHelpers';
import type { Masala } from '../types';

test('classifyMediaFile accurately distinguishes MP3/audio, MP4/video, and non-media files', () => {
  assert.equal(classifyMediaFile('درس_العقيدة.mp3'), 'audio');
  assert.equal(classifyMediaFile('lecture.MP3', 'audio/mpeg'), 'audio');
  assert.equal(classifyMediaFile('voice.m4a'), 'audio');
  assert.equal(classifyMediaFile('sharh.mp4'), 'video');
  assert.equal(classifyMediaFile('clip.MP4', 'video/mp4'), 'video');
  assert.equal(classifyMediaFile('recording.webm'), 'video');
  assert.equal(classifyMediaFile('no-extension', 'audio/mpeg'), 'audio');
  assert.equal(classifyMediaFile('no-extension', 'video/mp4'), 'video');
  assert.equal(classifyMediaFile('manuscript.png', 'image/png'), null);
  assert.equal(classifyMediaFile('notes.txt', 'text/plain'), null);
});

test('getMediaMimeType returns exact streaming MIME types for MP3 and MP4', () => {
  assert.equal(getMediaMimeType('test.mp3'), 'audio/mpeg');
  assert.equal(getMediaMimeType('test.mp4'), 'video/mp4');
  assert.equal(getMediaMimeType('clip.webm'), 'video/webm');
  assert.equal(getMediaMimeType('voice.wav'), 'audio/wav');
  assert.equal(getMediaMimeType('unknown.xyz', 'audio/ogg'), 'audio/ogg');
});

test('buildSafeMediaFilename neutralizes path traversal and preserves Arabic/ASCII names and extensions', () => {
  const audioName = buildSafeMediaFilename('audio', '../../etc/شرح التوحيد.mp3', 1700000000, 'abcd1234');
  assert.equal(audioName, 'aud_1700000000_abcd1234_شرح_التوحيد.mp3');
  assert.ok(!audioName.includes('..'));
  assert.ok(!audioName.includes('/'));

  const videoName = buildSafeMediaFilename('video', 'C:\\Users\\pc\\Videos\\Lesson 01?.mp4', 1700000001, 'ef567890');
  assert.equal(videoName, 'vid_1700000001_ef567890_Lesson_01.mp4');
});

test('getDisplayMediaTitle strips internal timestamp prefixes and underscores cleanly', () => {
  assert.equal(getDisplayMediaTitle('aud_1700000000_abcd1234_شرح_الواسطية.mp3'), 'شرح الواسطية');
  assert.equal(getDisplayMediaTitle('vid_1700000001_ef567890_Lesson_01.mp4'), 'Lesson 01');
  assert.equal(getDisplayMediaTitle('فائدة_مهمة.mp3'), 'فائدة مهمة');
});

test('formatMediaFileSize formats bytes, KB, MB, and GB cleanly', () => {
  assert.equal(formatMediaFileSize(0), '');
  assert.equal(formatMediaFileSize(512), '512 B');
  assert.equal(formatMediaFileSize(1536), '1.5 KB');
  assert.equal(formatMediaFileSize(4.2 * 1024 * 1024), '4.2 MB');
  assert.equal(formatMediaFileSize(25 * 1024 * 1024), '25 MB');
});

test('parseMediaTimeInput and formatMediaTime support seconds, MM:SS, HH:MM:SS, and Arabic digits', () => {
  assert.equal(parseMediaTimeInput('15'), 15);
  assert.equal(parseMediaTimeInput('1:30'), 90);
  assert.equal(parseMediaTimeInput('01:02:10'), 3730);
  assert.equal(parseMediaTimeInput('١:٠٥'), 65);
  assert.equal(parseMediaTimeInput('0:01.5'), 1.5);
  assert.equal(parseMediaTimeInput('-5'), null);
  assert.equal(parseMediaTimeInput('abc'), null);

  assert.equal(formatMediaTime(0), '0:00');
  assert.equal(formatMediaTime(15), '0:15');
  assert.equal(formatMediaTime(90), '1:30');
  assert.equal(formatMediaTime(3730), '1:02:10');
  assert.equal(formatMediaTime(1.5), '0:01.5');
});

test('resolveSegmentLoopBounds and shouldWrapSegmentLoop enforce valid A-to-B looping', () => {
  assert.deepEqual(resolveSegmentLoopBounds(10, 25, 120), { start: 10, end: 25, isValid: true });
  assert.deepEqual(resolveSegmentLoopBounds(25, 10, 120), { start: 25, end: 10, isValid: false });
  assert.deepEqual(resolveSegmentLoopBounds(5, 150, 120), { start: 5, end: 120, isValid: true });

  assert.equal(shouldWrapSegmentLoop(15, 10, 25, true, 120), false);
  assert.equal(shouldWrapSegmentLoop(25, 10, 25, true, 120), true);
  assert.equal(shouldWrapSegmentLoop(24.96, 10, 25, true, 120), true);
  assert.equal(shouldWrapSegmentLoop(4, 10, 25, true, 120), true);
  assert.equal(shouldWrapSegmentLoop(25, 10, 25, false, 120), false);
});

test('normalizeMediaMarkers sorts markers chronologically and filters invalid entries', () => {
  const markers = normalizeMediaMarkers([
    { id: 'b', time: 45, label: 'الدليل الثاني' },
    { id: 'bad', time: -3, label: 'خطأ' },
    { id: 'a', time: 12.4, label: 'الدليل الأول' },
  ]);
  assert.equal(markers.length, 2);
  assert.equal(markers[0].id, 'a');
  assert.equal(markers[0].time, 12.4);
  assert.equal(markers[1].id, 'b');
});

test('audioBlock, videoBlock, and image captions serialize cleanly in Markdown, printable HTML, and toggle body checks', () => {
  const sampleMasala: Masala = {
    id: 'm-media',
    title: 'مسألة بالصوت والفيديو',
    folderId: null,
    tags: ['صوتيات'],
    isFavorite: false,
    isArchived: false,
    isDeleted: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    plainText: 'مقدمة',
    content: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'مقدمة الدرس' }] },
        {
          type: 'image',
          attrs: {
            src: '/api/attachments/img_1.png',
            caption: 'المصدر: مجموع الفتاوى ج ٥ ص ١١٢',
          },
        },
        {
          type: 'audioBlock',
          attrs: {
            src: '/api/attachments/aud_1_abcd_dars.mp3',
            title: 'شرح الباب الأول',
            source: 'الشيخ ابن عثيمين رحمه الله',
            filename: 'aud_1_abcd_dars.mp3',
            size: 2048000,
          },
        },
        {
          type: 'videoBlock',
          attrs: {
            src: '/api/attachments/vid_2_efgh_clip.mp4',
            title: 'مقطع توضيحي',
            source: 'الدرس الرابع - دقيقة 12',
            filename: 'vid_2_efgh_clip.mp4',
            size: 12500000,
          },
        },
      ],
    },
  };

  const md = masalaToMarkdown(sampleMasala);
  assert.ok(md.includes('شرح الباب الأول'));
  assert.ok(md.includes('/api/attachments/aud_1_abcd_dars.mp3'));
  assert.ok(md.includes('مقطع توضيحي'));
  assert.ok(md.includes('/api/attachments/vid_2_efgh_clip.mp4'));
  assert.ok(md.includes('المصدر: مجموع الفتاوى ج ٥ ص ١١٢'));

  const html = masalaToPrintableHtml(sampleMasala);
  assert.ok(html.includes('شرح الباب الأول'));
  assert.ok(html.includes('مقطع توضيحي'));
  assert.ok(html.includes('المصدر: مجموع الفتاوى ج ٥ ص ١١٢'));

  assert.equal(
    hasMeaningfulToggleBody([
      { type: 'audioBlock', attrs: { src: '/api/attachments/test.mp3' } },
    ]),
    true
  );
  assert.equal(
    hasMeaningfulToggleBody([
      { type: 'videoBlock', attrs: { src: '/api/attachments/test.mp4' } },
    ]),
    true
  );
});

test('parseByteRange handles full, bounded, open-ended, suffix, and invalid HTTP ranges accurately', () => {
  assert.deepEqual(parseByteRange(undefined, 1000), { status: 'full' });
  assert.deepEqual(parseByteRange('bytes=0-99', 1000), {
    status: 'partial',
    start: 0,
    end: 99,
    chunkSize: 100,
  });
  assert.deepEqual(parseByteRange('bytes=500-', 1000), {
    status: 'partial',
    start: 500,
    end: 999,
    chunkSize: 500,
  });
  assert.deepEqual(parseByteRange('bytes=0-5000', 1000), {
    status: 'partial',
    start: 0,
    end: 999,
    chunkSize: 1000,
  });
  assert.deepEqual(parseByteRange('bytes=-200', 1000), {
    status: 'partial',
    start: 800,
    end: 999,
    chunkSize: 200,
  });
  assert.deepEqual(parseByteRange('bytes=1500-2000', 1000), { status: 'unsatisfiable' });
  assert.deepEqual(parseByteRange('bytes=600-400', 1000), { status: 'unsatisfiable' });
  assert.equal(classifyMediaFile('lecture.mkv'), 'video');
});

