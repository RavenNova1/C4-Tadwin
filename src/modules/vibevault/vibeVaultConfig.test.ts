import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_VIBEVAULT_SETTINGS,
  formatVibeVaultDate,
  getTabIndentString,
  getVibeVaultAccent,
  sanitizeVibeVaultSettings,
} from './vibeVaultConfig';

test('sanitizeVibeVaultSettings clamps bounds, preserves valid fields, and falls back safely', () => {
  const sanitized = sanitizeVibeVaultSettings({
    theme: 'light',
    accentColor: 'emerald',
    fontSize: 99,
    lineHeight: 1.8,
    fontLigatures: false,
    density: 'compact',
    defaultDiffMode: 'patch',
    diffContrast: 'high',
    autoSaveSnippets: true,
    autoSaveDelayMs: 100,
    tabIndent: '4',
    customModels: ['Claude 3.7 Sonnet', 'Claude 3.7 Sonnet', '  ', 'Llama 4'],
  });

  assert.equal(sanitized.theme, 'light');
  assert.equal(sanitized.accentColor, 'emerald');
  assert.equal(sanitized.fontSize, 18);
  assert.equal(sanitized.lineHeight, 1.8);
  assert.equal(sanitized.fontLigatures, false);
  assert.equal(sanitized.density, 'compact');
  assert.equal(sanitized.defaultDiffMode, 'patch');
  assert.equal(sanitized.diffContrast, 'high');
  assert.equal(sanitized.autoSaveSnippets, true);
  assert.equal(sanitized.autoSaveDelayMs, 600);
  assert.equal(sanitized.tabIndent, '4');
  assert.deepEqual(sanitized.customModels, ['Claude 3.7 Sonnet', 'Llama 4']);

  const fallback = sanitizeVibeVaultSettings(null);
  assert.deepEqual(fallback, DEFAULT_VIBEVAULT_SETTINGS);
});

test('getTabIndentString and getVibeVaultAccent return expected values', () => {
  assert.equal(getTabIndentString('2'), '  ');
  assert.equal(getTabIndentString('4'), '    ');
  assert.equal(getTabIndentString('tab'), '\t');
  assert.equal(getVibeVaultAccent('amber').swatchHex, '#e3b341');
  assert.equal(getVibeVaultAccent('unknown' as any).id, 'blue');
});

test('formatVibeVaultDate formats eu, iso, and relative timestamps cleanly', () => {
  const iso = '2026-11-26T14:05:00.000Z';
  const eu = formatVibeVaultDate(iso, 'eu');
  const isoFmt = formatVibeVaultDate(iso, 'iso');
  assert.match(eu, /^\d{2}\/\d{2}\/2026 \d{2}:\d{2}$/);
  assert.match(isoFmt, /^2026-\d{2}-\d{2} \d{2}:\d{2}$/);

  const baseMs = new Date(iso).getTime();
  assert.equal(formatVibeVaultDate(iso, 'relative', baseMs + 25_000), 'just now');
  assert.equal(formatVibeVaultDate(iso, 'relative', baseMs + 10 * 60_000), '10m ago');
  assert.equal(formatVibeVaultDate(iso, 'relative', baseMs + 3 * 3600_000), '3h ago');
  assert.equal(formatVibeVaultDate(iso, 'relative', baseMs + 4 * 86400_000), '4d ago');
});
