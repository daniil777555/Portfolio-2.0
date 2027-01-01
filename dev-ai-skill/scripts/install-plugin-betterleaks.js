#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const version = '2.0.3';
const assets = {
  darwin: {
    arm64: ['betterleaks_2.0.3_darwin_arm64.tar.gz', '66b4ee570aeb0a8183503c89f39c5f619a526756ddc07ceaf67e7903754b7fce'],
    x64: ['betterleaks_2.0.3_darwin_x64.tar.gz', '3a6dd8b2ccef0d6afedb5cffa32b5fcdafd19dda249f4df6a7366ab3f3c364a4'],
  },
  linux: {
    arm64: ['betterleaks_2.0.3_linux_arm64.tar.gz', '8790663ed57553f56aa8b750773c745fc900a5bf88055a224317fea37f096927'],
    x64: ['betterleaks_2.0.3_linux_x64.tar.gz', '08300905d9c526a19712779ba05084a734ed9fdcc633da72a8ec4a708a6ba2ac'],
  },
  win32: {
    arm64: ['betterleaks_2.0.3_windows_arm64.zip', 'c53585ba82ebcf6e04a02e9e0fa79b9742038c8d64d0449659c2ab3559aa95be'],
    x64: ['betterleaks_2.0.3_windows_x64.zip', '16a54819cfa171e42f71ff2814ae88c4bd6d29761b53d2c62b0d0b50f059b2f6'],
  },
};

function rejectSymlinks(file) {
  let current = path.parse(file).root;
  for (const component of path.relative(current, file).split(path.sep).filter(Boolean)) {
    current = path.join(current, component);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Refusing symlink in destination: ${current}`);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
  }
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} failed (exit ${result.status})`);
}

function findBinary(directory, name, matches = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Betterleaks archive contains an unexpected symbolic link');
    if (entry.isDirectory()) findBinary(file, name, matches);
    else if (entry.isFile() && entry.name === name) matches.push(file);
  }
  return matches;
}

function replaceFile(source, destination) {
  const temporary = `${destination}.tmp-${process.pid}`;
  const backup = `${destination}.backup-${process.pid}`;
  fs.copyFileSync(source, temporary, fs.constants.COPYFILE_EXCL);
  if (process.platform !== 'win32') fs.chmodSync(temporary, 0o755);
  let backedUp = false;
  try {
    if (fs.existsSync(destination)) {
      fs.renameSync(destination, backup);
      backedUp = true;
    }
    fs.renameSync(temporary, destination);
    if (backedUp) fs.unlinkSync(backup);
  } catch (error) {
    if (backedUp && !fs.existsSync(destination)) fs.renameSync(backup, destination);
    throw error;
  } finally {
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}

function install() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--approve-betterleaks') || args.filter((arg) => arg === '--approve-betterleaks').length > 1) {
    throw new Error('Use only --approve-betterleaks after reviewing the pinned Betterleaks release download');
  }
  if (!args.includes('--approve-betterleaks')) {
    throw new Error('Review the pinned Betterleaks v2.0.3 release and explicitly pass --approve-betterleaks');
  }

  const asset = assets[process.platform]?.[process.arch];
  if (!asset) throw new Error(`Betterleaks v${version} has no release binary for ${process.platform}/${process.arch}`);
  const [archiveName, expectedHash] = asset;
  const executableName = process.platform === 'win32' ? 'betterleaks.exe' : 'betterleaks';
  const directory = path.join(os.homedir(), '.supremai', 'bin');
  const executable = path.join(directory, executableName);
  const marker = path.join(directory, '.betterleaks.json');
  rejectSymlinks(executable);
  rejectSymlinks(marker);

  const hasExecutable = fs.existsSync(executable);
  const hasMarker = fs.existsSync(marker);
  if (hasExecutable && hasMarker) {
    let metadata;
    try { metadata = JSON.parse(fs.readFileSync(marker, 'utf8')); } catch { throw new Error('Existing Betterleaks metadata is invalid'); }
    if (metadata.version === version && metadata.sha256 === expectedHash) {
      console.log(`Betterleaks v${version} is already installed at ${executable}`);
      return;
    }
  } else if (hasExecutable || hasMarker) {
    throw new Error('Existing Betterleaks installation is incomplete or unmanaged; review it manually');
  }

  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'supremai-betterleaks-'));
  try {
    const archive = path.join(temporary, archiveName);
    const extraction = path.join(temporary, 'extracted');
    fs.mkdirSync(extraction);
    const url = `https://github.com/betterleaks/betterleaks/releases/download/v${version}/${archiveName}`;
    run(process.platform === 'win32' ? 'curl.exe' : 'curl', [
      '--fail', '--location', '--silent', '--show-error', '--proto', '=https', '--proto-redir', '=https',
      '--max-time', '120', '--output', archive, url,
    ]);

    const actualHash = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
    if (actualHash !== expectedHash) throw new Error('Betterleaks archive SHA-256 verification failed');
    run(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xf', archive, '-C', extraction]);

    const matches = findBinary(extraction, executableName);
    if (matches.length !== 1) throw new Error(`Expected one ${executableName} in Betterleaks archive, found ${matches.length}`);
    fs.mkdirSync(directory, { recursive: true });
    rejectSymlinks(executable);
    replaceFile(matches[0], executable);
    fs.writeFileSync(marker, `${JSON.stringify({ version, sha256: expectedHash })}\n`);
    console.log(`Installed Betterleaks v${version} at ${executable}`);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    install();
  } catch (error) {
    console.error(`Betterleaks setup failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { assets, version, rejectSymlinks, run, findBinary, replaceFile };
