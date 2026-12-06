/**
 * Cross-platform TypeScript test runner for unit and SQLite storage tests.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Recursively collects all `.test.ts` files inside a directory. */
function collectTests(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTests(fullPath, results);
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      results.push(fullPath);
    }
  }
  return results;
}

const testFiles = [
  path.join(rootDir, 'vaultStorage.test.ts'),
  ...collectTests(path.join(rootDir, 'src')).sort(),
].filter((filePath) => fs.existsSync(filePath));

if (testFiles.length === 0) {
  console.error('No .test.ts files found.');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...testFiles], {
  cwd: rootDir,
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
