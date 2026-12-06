/**
 * Runs Cargo commands inside `src-tauri/` with automatic Windows MSVC detection.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tauriDir = path.join(rootDir, 'src-tauri');
const cargoArgs = process.argv.slice(2);

if (cargoArgs.length === 0) {
  console.error('Usage: node scripts/rust-cli.mjs <cargo-args...>');
  process.exit(1);
}

/** Finds `vcvars64.bat` via `vswhere.exe` or standard Visual Studio install locations. */
function findVcvars64() {
  const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const vswherePath = path.join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  if (fs.existsSync(vswherePath)) {
    const probe = spawnSync(
      vswherePath,
      [
        '-latest',
        '-prerelease',
        '-products',
        '*',
        '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
        '-property',
        'installationPath',
      ],
      { encoding: 'utf8' }
    );
    const installPath = (probe.stdout || '').trim().split(/\r?\n/)[0];
    if (installPath) {
      const candidate = path.join(installPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
      if (fs.existsSync(candidate)) return candidate;
    }
  }

  const baseRoots = [
    process.env.ProgramFiles || 'C:\\Program Files',
    programFilesX86,
  ];
  const years = ['18', '2022', '2019'];
  const editions = ['Insiders', 'Preview', 'Community', 'Professional', 'Enterprise', 'BuildTools'];
  for (const base of baseRoots) {
    for (const year of years) {
      for (const edition of editions) {
        const candidate = path.join(
          base,
          'Microsoft Visual Studio',
          year,
          edition,
          'VC',
          'Auxiliary',
          'Build',
          'vcvars64.bat'
        );
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

/** Quotes an argument safely for `cmd.exe`. */
function quoteCmdArg(arg) {
  return /[\s"&|<>^()]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg;
}

if (process.platform !== 'win32' || process.env.VCINSTALLDIR) {
  const result = spawnSync('cargo', cargoArgs, { cwd: tauriDir, stdio: 'inherit' });
  process.exit(result.status ?? 1);
}

const vcvarsPath = findVcvars64();
if (!vcvarsPath) {
  const direct = spawnSync('cargo', cargoArgs, { cwd: tauriDir, stdio: 'inherit' });
  process.exit(direct.status ?? 1);
}

const cargoCmd = ['cargo', ...cargoArgs.map(quoteCmdArg)].join(' ');
const wrapped = spawnSync(
  'cmd.exe',
  ['/d', '/s', '/c', `"call "${vcvarsPath}" && ${cargoCmd}"`],
  {
    cwd: tauriDir,
    stdio: 'inherit',
    windowsVerbatimArguments: true,
  }
);
process.exit(wrapped.status ?? 1);
