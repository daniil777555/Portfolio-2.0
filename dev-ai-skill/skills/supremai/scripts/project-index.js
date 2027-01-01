#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const markerName = '.development-workflow';
const indexedName = '.development-workflow-indexed';
const ignoreRules = '/*\n!/.gitignore\n!/memories/\n/memories/*\n!/memories/shared/\n';

function runtimeDirectory() {
  const local = path.join(__dirname, '..', 'runtime');
  if (fs.existsSync(path.join(local, '.serena-2.1.0'))) return local;
  const shared = path.join(os.homedir(), '.supremai', 'serena', 'runtime');
  return fs.existsSync(path.join(shared, '.serena-2.1.0')) ? shared : local;
}

function serenaExecutable() {
  return path.join(runtimeDirectory(), 'bin', process.platform === 'win32' ? 'serena.exe' : 'serena');
}

function runtimeEnvironment(project) {
  const runtime = runtimeDirectory();
  const metadata = JSON.parse(fs.readFileSync(path.join(runtime, '.serena-2.1.0'), 'utf8'));
  if (metadata.version !== '2.1.0' || typeof metadata.uv !== 'string' || !path.isAbsolute(metadata.uv) || !fs.existsSync(metadata.uv)) {
    throw new Error('The configured uv executable is unavailable; reinstall the Serena runtime');
  }
  const directory = path.join(project, '.serena', 'runtime');
  return { ...process.env, PATH: `${path.dirname(metadata.uv)}${path.delimiter}${process.env.PATH || ''}`,
    SERENA_HOME: directory, UV_CACHE_DIR: path.join(directory, 'uv-cache'),
    UV_PYTHON_INSTALL_DIR: path.join(runtime, 'python') };
}

function indexProject(root) {
  const project = fs.realpathSync(root);
  if (!fs.statSync(project).isDirectory() || project === path.parse(project).root || project === fs.realpathSync(os.homedir())) throw new Error('Choose a project directory');
  const executable = serenaExecutable();
  const env = runtimeEnvironment(project);
  fs.accessSync(executable, fs.constants.X_OK);
  const directory = path.join(project, '.serena');
  const marker = path.join(directory, markerName);
  if (fs.existsSync(directory)) {
    if (fs.lstatSync(directory).isSymbolicLink() || !fs.existsSync(marker) || fs.lstatSync(marker).isSymbolicLink()) {
      throw new Error('Existing .serena directory is not managed by this workflow; review it manually');
    }
    const ignoreFile = path.join(directory, '.gitignore');
    if (fs.lstatSync(ignoreFile).isSymbolicLink() || fs.readFileSync(ignoreFile, 'utf8') !== ignoreRules) {
      throw new Error('Project memory ignore rules changed; review them before indexing');
    }
  } else {
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, '.gitignore'), ignoreRules, { flag: 'wx' });
    fs.writeFileSync(marker, 'development-workflow\n', { flag: 'wx' });
  }
  const indexed = path.join(directory, indexedName);
  try {
    if (fs.lstatSync(indexed).isSymbolicLink()) throw new Error('Index status must not be a symlink');
    fs.unlinkSync(indexed);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const result = spawnSync(executable, ['project', 'index'], {
    cwd: project,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Serena indexing failed (exit ${result.status})`);
  fs.writeFileSync(indexed, 'development-workflow\n', { flag: 'wx' });
  console.log('Index updated. Ask the agent to review and update shared and private project memories.');
}

if (require.main === module) {
  try {
    if (process.argv.length > 3 || (process.argv.length === 3 && (!process.argv[2] || process.argv[2].startsWith('-')))) {
      throw new Error('Usage: node project-index.js [project-root]');
    }
    indexProject(process.argv.length === 3 ? process.argv[2] : process.cwd());
  } catch (error) {
    console.error(`Indexing failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { indexProject, ignoreRules, markerName, indexedName, runtimeEnvironment, serenaExecutable };
