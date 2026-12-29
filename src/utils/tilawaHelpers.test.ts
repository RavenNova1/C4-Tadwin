import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampAyahRange,
  computeDynamicTracksTimeline,
  computeSurahCoverageStats,
  computeSurahTimelineLanes,
  computeThreeTrackTimeline,
  computeTimelineRulerTicks,
  createNextCustomTrack,
  DEFAULT_TILAWA_TRACKS,
  detectMediaKindFromExt,
  ensureTilawaTracks,
  evaluateClipCloudSyncStatus,
  formatTimeMMSS,
  getEffectiveClipRangeSec,
  getNextQueueStep,
  inferAyahRangeFromFilename,
  inferReciterFromFilename,
  normalizeRecitationStyle,
  parseTimeMMSS,
  pickBestTrackForRange,
  sanitizeTilawaStore,
  SELF_VOICE_TRACK_INDEX,
  mergeAudioCutRanges,
  computeKeptDurationSec,
  findSkipTargetInCuts,
  formatTimeDetailed,
  buildTilawaPreviewUrl,
  TILAWA_SILENCE_PRESETS,
  TilawaClip,
} from './tilawaHelpers';

function makeClip(overrides: Partial<TilawaClip>): TilawaClip {
  return {
    id: 'clip-1',
    surahNumber: 4,
    ayahStart: 1,
    ayahEnd: 10,
    trackIndex: 0,
    reciter: 'محمود خليل الحصري',
    title: '',
    filePath: 'C:\\Quran\\clip1.mp3',
    fileName: 'clip1.mp3',
    extension: 'mp3',
    mediaKind: 'audio',
    color: 'emerald',
    hifzStatus: 'memorizing',
    playCount: 0,
    note: '',
    tags: [],
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z',
    ...overrides,
  };
}

test('clampAyahRange normalizes inverted or out-of-bounds verse ranges', () => {
  assert.deepEqual(clampAyahRange(110, 100, 176), { ayahStart: 100, ayahEnd: 110 });
  assert.deepEqual(clampAyahRange(0, 999, 176), { ayahStart: 1, ayahEnd: 176 });
});

test('formatTimeMMSS and parseTimeMMSS roundtrip cleanly', () => {
  assert.equal(formatTimeMMSS(0), '0:00');
  assert.equal(formatTimeMMSS(75), '1:15');
  assert.equal(formatTimeMMSS(3665), '1:01:05');

  assert.equal(parseTimeMMSS('1:15'), 75);
  assert.equal(parseTimeMMSS('1:01:05'), 3665);
  assert.equal(parseTimeMMSS('92.5'), 92.5);
  assert.equal(parseTimeMMSS('1:75'), null);
  assert.equal(parseTimeMMSS(''), null);
});

test('getEffectiveClipRangeSec respects trim bounds and full duration fallback', () => {
  assert.deepEqual(
    getEffectiveClipRangeSec({ trimStartSec: 15, trimEndSec: 95 }, 180),
    { startSec: 15, endSec: 95, trimmedDurationSec: 80 }
  );
  assert.deepEqual(
    getEffectiveClipRangeSec({ trimStartSec: 95, trimEndSec: 50 }, 120),
    { startSec: 95, endSec: null, trimmedDurationSec: 25 }
  );
});

test('computeSurahTimelineLanes packs overlapping clips into distinct lanes and separates gaps accurately', () => {
  const clips: TilawaClip[] = [
    makeClip({ id: 'c1', ayahStart: 10, ayahEnd: 20, reciter: 'الحصري' }),
    makeClip({ id: 'c2', ayahStart: 15, ayahEnd: 30, reciter: 'ياسر الدوسري' }),
    makeClip({ id: 'c3', ayahStart: 100, ayahEnd: 110, reciter: 'المنشاوي' }),
  ];

  const lanes = computeSurahTimelineLanes(clips, 176);
  assert.equal(lanes.laneCount, 2);
  assert.equal(lanes.items[0].lane, 0); // 10-20
  assert.equal(lanes.items[1].lane, 1); // overlaps 15-30
  assert.equal(lanes.items[2].lane, 0); // 100-110 fits back on lane 0

  const coverage = computeSurahCoverageStats(clips, 176);
  // Covered: 10..30 (21) + 100..110 (11) = 32 unique ayat
  assert.equal(coverage.coveredAyatCount, 32);
  assert.equal(coverage.reciters.length, 3);
  assert.deepEqual(coverage.gaps, [
    { start: 1, end: 9 },
    { start: 31, end: 99 },
    { start: 111, end: 176 },
  ]);
});

test('getNextQueueStep handles per-clip repeat and seamless Qari stitch transitions', () => {
  // Repeat clip 1 (index 0) twice before advancing to clip 2 (index 1)
  assert.deepEqual(getNextQueueStep(2, 0, 2, 1, false), {
    action: 'replay-same',
    nextIndex: 0,
    nextIteration: 2,
  });
  assert.deepEqual(getNextQueueStep(2, 0, 2, 2, false), {
    action: 'advance',
    nextIndex: 1,
    nextIteration: 1,
  });
  // Infinite loop on single clip (repeatEach === 0)
  assert.deepEqual(getNextQueueStep(2, 0, 0, 1, false), {
    action: 'replay-same',
    nextIndex: 0,
    nextIteration: 1,
  });
  // End of queue with loopQueue = true restarts cleanly at index 0
  assert.deepEqual(getNextQueueStep(2, 1, 1, 1, true), {
    action: 'advance',
    nextIndex: 0,
    nextIteration: 1,
  });
  // End of queue without loop stops cleanly
  assert.deepEqual(getNextQueueStep(2, 1, 1, 1, false), {
    action: 'stop',
    nextIndex: 1,
    nextIteration: 1,
  });
});

test('filename inference detects common reciters, media kinds, and ayah ranges', () => {
  assert.equal(inferReciterFromFilename('Al_Nisa_Yasser_Al_Dosari_100-110.mp4'), 'ياسر الدوسري');
  assert.equal(inferReciterFromFilename('سورة النساء - الشيخ الحصري.mp3'), 'محمود خليل الحصري');
  assert.equal(detectMediaKindFromExt('clip.MP4'), 'video');
  assert.equal(detectMediaKindFromExt('clip.m4a'), 'audio');
  assert.deepEqual(inferAyahRangeFromFilename('an-nisa_100-110_hossary.mp4', 176), {
    ayahStart: 100,
    ayahEnd: 110,
  });
});

test('sanitizeTilawaStore filters invalid records and keeps valid stitch presets referencing clips', () => {
  const sanitized = sanitizeTilawaStore({
    clips: [
      { id: 'c1', surahNumber: 4, ayahStart: 20, ayahEnd: 10, filePath: 'C:\\a.mp4', reciter: 'الحصري' },
      { id: '', surahNumber: 4, ayahStart: 1, ayahEnd: 5, filePath: 'C:\\bad.mp3' },
    ],
    presets: [
      { id: 'p1', name: 'تجميعة', clipIds: ['c1', 'missing-clip'] },
      { id: 'p2', name: 'فارغ', clipIds: ['missing-only'] },
    ],
    surahMeta: {
      4: { hifzStatus: 'in_progress' },
      999: { hifzStatus: 'memorized' },
    },
    activeSurahNumber: 4,
  });

  assert.equal(sanitized.clips.length, 1);
  assert.equal(sanitized.clips[0].ayahStart, 10);
  assert.equal(sanitized.clips[0].ayahEnd, 20);
  assert.equal(sanitized.clips[0].mediaKind, 'video');
  assert.equal(sanitized.presets.length, 1);
  assert.deepEqual(sanitized.presets[0].clipIds, ['c1']);
  assert.equal(sanitized.surahMeta[4]?.hifzStatus, 'in_progress');
  assert.equal(sanitized.surahMeta[999], undefined);
});

test('pickBestTrackForRange and computeThreeTrackTimeline place overlapping clips on Audacity tracks 0..2', () => {
  const c0 = makeClip({ id: 'a', ayahStart: 90, ayahEnd: 110, trackIndex: 0 });
  const best1 = pickBestTrackForRange([c0], 95, 105);
  assert.equal(best1, 1);

  const c1 = makeClip({ id: 'b', ayahStart: 95, ayahEnd: 105, trackIndex: 1 });
  const best2 = pickBestTrackForRange([c0, c1], 100, 115);
  assert.equal(best2, 2);

  const c2 = makeClip({ id: 'c', ayahStart: 100, ayahEnd: 115, trackIndex: 2 });
  const tracks = computeThreeTrackTimeline([c0, c1, c2], 176);
  assert.equal(tracks[0].length, 1);
  assert.equal(tracks[1].length, 1);
  assert.equal(tracks[2].length, 1);

  const ticks1x = computeTimelineRulerTicks(176, 1);
  const ticks6x = computeTimelineRulerTicks(176, 6);
  assert.equal(ticks1x[0], 1);
  assert.equal(ticks1x[ticks1x.length - 1], 176);
  assert.ok(ticks6x.length > ticks1x.length);
});

test('normalizeRecitationStyle and sanitizeTilawaStore preserve murattal/mujawwad/gold labels', () => {
  assert.equal(normalizeRecitationStyle('murattal'), 'murattal');
  assert.equal(normalizeRecitationStyle('mujawwad'), 'mujawwad');
  assert.equal(normalizeRecitationStyle('gold'), 'gold');
  assert.equal(normalizeRecitationStyle('invalid'), '');

  const sanitized = sanitizeTilawaStore({
    clips: [
      { id: 'g1', surahNumber: 4, ayahStart: 1, ayahEnd: 5, filePath: 'a.opus', recitationStyle: 'gold' },
      { id: 'm1', surahNumber: 4, ayahStart: 6, ayahEnd: 10, filePath: 'b.opus', recitationStyle: 'mujawwad' },
      { id: 'u1', surahNumber: 4, ayahStart: 11, ayahEnd: 15, filePath: 'c.opus', recitationStyle: 'bad_value' },
    ],
  });
  assert.equal(sanitized.clips[0].recitationStyle, 'gold');
  assert.equal(sanitized.clips[1].recitationStyle, 'mujawwad');
  assert.equal(sanitized.clips[2].recitationStyle, undefined);
});

test('getNextQueueStep repeats single clip cleanly when loopQueue is enabled', () => {
  const stepLoopOn = getNextQueueStep(1, 0, 1, 1, true);
  assert.equal(stepLoopOn.action, 'advance');
  assert.equal(stepLoopOn.nextIndex, 0);

  const stepLoopOff = getNextQueueStep(1, 0, 1, 1, false);
  assert.equal(stepLoopOff.action, 'stop');
});

test('evaluateClipCloudSyncStatus accurately detects up_to_date vs needs_update vs new clips', () => {
  const localClip = makeClip({
    id: 'clip-1',
    surahNumber: 4,
    ayahStart: 89,
    ayahEnd: 96,
    reciter: 'محمود خليل الحصري',
    title: 'المقطع الأول',
    note: '',
    recitationStyle: 'mujawwad',
    hifzStatus: 'memorizing',
    trackIndex: 0,
    filePath: 'C:\\Tilawa_Audio\\c1.opus',
    extension: 'opus',
    fileSize: 1100000,
  });

  assert.equal(evaluateClipCloudSyncStatus(localClip, undefined).status, 'new');

  const serverMatch = {
    id: 'clip-1',
    surahNumber: 4,
    ayahStart: 89,
    ayahEnd: 96,
    isFullSurah: false,
    reciter: 'محمود خليل الحصري',
    title: 'المقطع الأول',
    note: '',
    trackIndex: 0,
    hifzStatus: 'memorizing',
    recitationStyle: 'mujawwad',
    sizeBytes: 1100000,
    sha256: 'abc123',
  };
  const ledgerMatch = {
    serverSha256: 'abc123',
    filePath: 'C:\\Tilawa_Audio\\c1.opus',
    fileSize: 1100000,
    trimStartSec: null,
    trimEndSec: null,
  };

  assert.equal(
    evaluateClipCloudSyncStatus(localClip, serverMatch, ledgerMatch, 176).status,
    'up_to_date'
  );

  // Changing recitation style or trim marks it as needs_update immediately
  const styleChanged = evaluateClipCloudSyncStatus(
    { ...localClip, recitationStyle: 'gold' },
    serverMatch,
    ledgerMatch,
    176
  );
  assert.equal(styleChanged.status, 'needs_update');
  assert.ok(styleChanged.reasons.length > 0);

  const trimChanged = evaluateClipCloudSyncStatus(
    { ...localClip, trimStartSec: 4.5 },
    serverMatch,
    ledgerMatch,
    176
  );
  assert.equal(trimChanged.status, 'needs_update');
});

test('audio editor cut helpers merge ranges, compute duration, and preserve archive flag', () => {
  const merged = mergeAudioCutRanges(
    [
      { startSec: 12, endSec: 15 },
      { startSec: 14.5, endSec: 17 },
      { startSec: 2, endSec: 5 },
      { startSec: 57, endSec: 65 },
    ],
    60
  );
  assert.deepEqual(merged, [
    { startSec: 2, endSec: 5 },
    { startSec: 12, endSec: 17 },
    { startSec: 57, endSec: 60 },
  ]);
  assert.equal(computeKeptDurationSec(60, merged), 49);
  assert.equal(findSkipTargetInCuts(13.2, merged), 17);
  assert.equal(findSkipTargetInCuts(6.5, merged), null);
  assert.equal(formatTimeDetailed(83.46), '1:23.5');
  assert.ok(TILAWA_SILENCE_PRESETS.some((p) => p.id === 'minshawi_gentle' && p.keepPauseSec >= 0.7));

  const previewUrl = buildTilawaPreviewUrl({
    reciterId: 'minshawi_mujawwad',
    surahNumber: 4,
    ayahStart: 1,
    ayahEnd: 3,
  });
  assert.ok(previewUrl.includes('reciterId=minshawi_mujawwad'));
  assert.ok(previewUrl.includes('surah=4'));

  const normalized = sanitizeTilawaStore({
    clips: [
      {
        id: 'arch-1',
        surahNumber: 2,
        ayahStart: 1,
        ayahEnd: 5,
        filePath: 'C:\\a.opus',
        isArchived: true,
        archivedAt: '2026-12-19T10:00:00.000Z',
      },
    ],
  });
  assert.equal(normalized.clips[0].isArchived, true);
  assert.equal(normalized.clips[0].archivedAt, '2026-12-19T10:00:00.000Z');
});

test('infinite custom Tilawa tracks and built-in self_voice track are preserved without capping at 3', () => {
  const base = sanitizeTilawaStore({});
  assert.equal(base.tracks.length, 4);
  const selfVoice = base.tracks.find((t) => t.index === SELF_VOICE_TRACK_INDEX);
  assert.equal(selfVoice?.purpose, 'self_voice');
  assert.equal(selfVoice?.color, 'sage');

  const custom5 = createNextCustomTrack(base.tracks, { label: 'مراجعة الفجر', color: 'sky' });
  assert.equal(custom5.index, 4);
  const custom6 = createNextCustomTrack([...base.tracks, custom5], { label: 'تثبيت المساء' });
  assert.equal(custom6.index, 5);

  const sanitized = sanitizeTilawaStore({
    tracks: [...base.tracks, custom5, custom6],
    clips: [
      { id: 'c_voice', surahNumber: 2, ayahStart: 1, ayahEnd: 5, filePath: 'v.opus', trackIndex: 3 },
      { id: 'c_custom', surahNumber: 2, ayahStart: 1, ayahEnd: 5, filePath: 'x.opus', trackIndex: 5 },
    ],
  });
  assert.equal(sanitized.tracks.length, 6);
  assert.equal(sanitized.clips[0].trackIndex, 3);
  assert.equal(sanitized.clips[1].trackIndex, 5);

  // Auto-placement skips dedicated self_voice track so reciter clips don't land in personal voice track
  const c0 = makeClip({ id: 'r0', ayahStart: 1, ayahEnd: 10, trackIndex: 0 });
  const c1 = makeClip({ id: 'r1', ayahStart: 1, ayahEnd: 10, trackIndex: 1 });
  const c2 = makeClip({ id: 'r2', ayahStart: 1, ayahEnd: 10, trackIndex: 2 });
  assert.equal(pickBestTrackForRange([c0, c1, c2], 1, 10, undefined, undefined, DEFAULT_TILAWA_TRACKS as any), 0);
  assert.equal(pickBestTrackForRange([c0, c1, c2], 1, 10, undefined, undefined, sanitized.tracks), 4);

  const dyn = computeDynamicTracksTimeline(sanitized.clips, 286, sanitized.tracks);
  assert.equal(dyn[3].length, 1);
  assert.equal(dyn[5].length, 1);

  // Orphan clip referencing track 9 auto-creates track 9 during sanitization
  const orphanTrack = ensureTilawaTracks([], [{ trackIndex: 9 }]);
  assert.ok(orphanTrack.some((t) => t.index === 9));
});
