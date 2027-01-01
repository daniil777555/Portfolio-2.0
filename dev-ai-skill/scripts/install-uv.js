'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { rejectSymlinks, run, findBinary, replaceFile } = require('./install-plugin-betterleaks');

const version = '0.14.0';
const assets = {
  darwin: {
    arm64: ['uv-aarch64-apple-darwin.tar.gz', '9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1'],
    x64: ['uv-x86_64-apple-darwin.tar.gz', '07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f45'],
  },
  linux: {
    arm64: ['uv-aarch64-unknown-linux-musl.tar.gz', 'b2e6fd5c9810c7a510850c23d53b673c46c38cbdf88c20c20a4e2f2fcc6c699c'],
    x64: ['uv-x86_64-unknown-linux-musl.tar.gz', 'faea6f7a44be208b108a0356a889cad02491e558920276c8622cf8c9d2caca08'],
  },
  win32: {
    arm64: ['uv-aarch64-pc-windows-msvc.zip', '8499027486706f43a068b484e8ff22cc2eafe84d9207da46de848832544ff404'],
    x64: ['uv-x86_64-pc-windows-msvc.zip', '4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f'],
  },
};

function isCompatible(executable) {
  const result = spawnSync(executable, ['--version'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) return false;
  const match = /^uv (\d+)\.(\d+)\.(\d+)(?:\s|$)/.exec(result.stdout);
  return Boolean(match && (Number(match[1]) > 0 || Number(match[2]) >= 8));
}

function findSystemUv() {
  const name = process.platform === 'win32' ? 'uv.exe' : 'uv';
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.resolve(directory || '.', name);
    if (isCompatible(candidate)) return candidate;
  }
  return null;
}

function ensureUv() {
  const system = findSystemUv();
  if (system) return system;
  const asset = assets[process.platform]?.[process.arch];
  if (!asset) throw new Error(`No uv release for ${process.platform}/${process.arch}`);
  const executableName = process.platform === 'win32' ? 'uv.exe' : 'uv';
  const destination = path.join(os.homedir(), '.supremai', 'uv', version, executableName);
  rejectSymlinks(destination);
  if (fs.existsSync(destination)) {
    if (!isCompatible(destination)) throw new Error(`Existing uv is invalid: ${destination}`);
    return destination;
  }

  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'supremai-uv-'));
  try {
    const archive = path.join(temporary, asset[0]);
    const extraction = path.join(temporary, 'extracted');
    fs.mkdirSync(extraction);
    run(process.platform === 'win32' ? 'curl.exe' : 'curl', [
      '--fail', '--location', '--silent', '--show-error', '--proto', '=https', '--proto-redir', '=https',
      '--max-time', '120', '--output', archive,
      `https://github.com/astral-sh/uv/releases/download/${version}/${asset[0]}`,
    ]);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    if (hash !== asset[1]) throw new Error('uv archive SHA-256 verification failed');
    run(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xf', archive, '-C', extraction]);
    const matches = findBinary(extraction, executableName);
    if (matches.length !== 1) throw new Error(`Expected one uv executable, found ${matches.length}`);
    if (!isCompatible(matches[0])) throw new Error('Downloaded uv executable is not compatible');
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    rejectSymlinks(destination);
    replaceFile(matches[0], destination);
    return destination;
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

module.exports = { assets, version, isCompatible, findSystemUv, ensureUv };
