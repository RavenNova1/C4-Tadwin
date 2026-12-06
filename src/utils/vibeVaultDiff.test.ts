import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUnifiedPatch,
  computeSplitAndUnifiedDiff,
  getFileExtBadge,
  getLanguageMeta,
  inferLanguageFromFilename,
} from './vibeVaultDiff';

test('computeSplitAndUnifiedDiff accurately tracks additions, deletions, modifications, and line numbers', () => {
  const oldCode = ['const a = 1;', 'const b = 2;', 'const c = 3;', 'console.log(a + b + c);'].join('\n');
  const newCode = ['const a = 1;', 'const b = 20;', 'const c = 3;', 'const d = 4;', 'console.log(a + b + c + d);'].join('\n');

  const diff = computeSplitAndUnifiedDiff(oldCode, newCode);
  assert.equal(diff.stats.additions, 3);
  assert.equal(diff.stats.deletions, 2);
  assert.equal(diff.stats.unchanged, 2);
  assert.equal(diff.stats.changedLines, 5);

  // Split rows pair modified line 2 side-by-side as 'change'
  const line2Row = diff.split.find((r) => r.leftLine === 2 && r.rightLine === 2);
  assert.ok(line2Row);
  assert.equal(line2Row.type, 'change');
  assert.equal(line2Row.leftText, 'const b = 2;');
  assert.equal(line2Row.rightText, 'const b = 20;');

  // Identical files yield 0 changed lines
  const emptyDiff = computeSplitAndUnifiedDiff(oldCode, oldCode);
  assert.equal(emptyDiff.stats.changedLines, 0);
  assert.equal(emptyDiff.stats.unchanged, 4);

  // Ignore whitespace mode treats spacing-only differences as unchanged
  const wsDiff = computeSplitAndUnifiedDiff('  const   x = 1;\n', 'const x = 1;\n', {
    ignoreWhitespace: true,
  });
  assert.equal(wsDiff.stats.changedLines, 0);
});

test('buildUnifiedPatch produces valid Git-style unified diff output', () => {
  const patch = buildUnifiedPatch(
    'app.ts',
    'v1',
    'v2',
    'line1\noldLine\nline3',
    'line1\nnewLine\nline3'
  );
  assert.ok(patch.includes('--- a/app.ts (v1)'));
  assert.ok(patch.includes('+++ b/app.ts (v2)'));
  assert.ok(patch.includes('@@ -1,3 +1,3 @@'));
  assert.ok(patch.includes('-oldLine'));
  assert.ok(patch.includes('+newLine'));
});

test('language registry resolves badges and infers languages from filenames', () => {
  assert.equal(inferLanguageFromFilename('server.ts'), 'typescript');
  assert.equal(inferLanguageFromFilename('CronScan.php'), 'php');
  assert.equal(inferLanguageFromFilename('SharingHandler.java'), 'java');
  assert.equal(inferLanguageFromFilename('VibeVault.tsx'), 'tsx');
  assert.equal(inferLanguageFromFilename('schema.sql'), 'sql');
  assert.equal(inferLanguageFromFilename('unknown.xyz'), 'plaintext');
  assert.equal(getFileExtBadge('CronScan.php', 'php'), 'PHP');
  assert.equal(getFileExtBadge('DrawerListAdapter.java', 'java'), 'JAVA');
  assert.equal(getFileExtBadge('Scan Runner', 'plaintext'), 'TXT');
  assert.ok(getLanguageMeta('rust').badgeClass.includes('orange-400'));
});
