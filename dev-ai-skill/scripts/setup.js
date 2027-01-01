#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline/promises');
const { spawnSync } = require('node:child_process');
const { ensureUv } = require('./install-uv');

const root = path.resolve(__dirname, '..');
const clients = ['claude', 'codex', 'copilot', 'copilot-vscode'];
let installer;

function loadInstaller(dryRun) {
  try {
    require.resolve('@iarna/toml');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    if (dryRun) throw new Error('Installer dependency is missing; a real setup would install it using npm ci --ignore-scripts');
    try {
      fs.lstatSync(path.join(root, 'node_modules'));
      throw new Error('Installer dependency is missing from existing node_modules; review it before retrying');
    } catch (existingError) {
      if (existingError.code !== 'ENOENT') throw existingError;
    }
    console.log('Installing the lockfile-pinned installer dependency with npm ci --ignore-scripts.');
    const command = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : 'npm';
    const args = process.platform === 'win32'
      ? ['/d', '/s', '/c', 'npm.cmd', 'ci', '--ignore-scripts', '--no-audit', '--no-fund']
      : ['ci', '--ignore-scripts', '--no-audit', '--no-fund'];
    run(command, args, root);
  }
  installer = require('./install');
}

async function options(args) {
  const result = {};
  const fields = { '--client': 'client', '--scope': 'scope', '--project-root': 'projectRoot', '--figma': 'figma' };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--dry-run' && !result.dryRun) {
      result.dryRun = true;
      continue;
    }
    const field = fields[args[i]];
    if (!field || result[field] || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`Invalid option: ${args[i]}`);
    result[field] = args[++i];
  }
  const prompt = process.stdin.isTTY ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
  const ask = async (label, allowed) => {
    if (!prompt) throw new Error(`Missing ${label}; provide command-line options in non-interactive mode`);
    for (;;) {
      const value = (await prompt.question(`${label} [${allowed.join('/')}]: `)).trim().toLowerCase();
      if (allowed.includes(value)) return value;
      console.error(`Choose ${allowed.join(' or ')}.`);
    }
  };
  try {
    result.client ||= await ask('Client', clients);
    if (!clients.includes(result.client)) throw new Error('Unsupported client');
    result.scope ||= await ask('Scope', ['global', 'project']);
    if (!['global', 'project'].includes(result.scope)) throw new Error('Unsupported scope');
    if (result.scope === 'project' && !result.projectRoot) {
      if (!prompt) throw new Error('Project scope requires --project-root');
      result.projectRoot = (await prompt.question('Project root: ')).trim();
      if (!result.projectRoot) throw new Error('Project root is required');
    }
    if (result.scope === 'global' && result.projectRoot) throw new Error('--project-root requires project scope');
    result.figma ||= await ask('Connect Figma MCP', ['yes', 'no']);
    if (!['yes', 'no'].includes(result.figma)) throw new Error('--figma must be yes or no');
    return result;
  } finally {
    prompt?.close();
  }
}

function launcherPlan(directory) {
  const marker = path.join(directory, '.launcher.json');
  const previous = installer.readExisting(marker);
  let hashes = {};
  if (previous !== null) {
    hashes = JSON.parse(previous);
    if (!hashes || typeof hashes !== 'object' || Array.isArray(hashes)) throw new Error('Invalid launcher metadata');
  }
  const plan = [];
  const next = {};
  const digest = (data) => crypto.createHash('sha256').update(data).digest('hex');
  for (const name of ['package.json', 'project-index.js', 'serena-mcp.js']) {
    const destination = path.join(directory, 'scripts', name);
    const content = fs.readFileSync(path.join(root, 'skills', 'supremai', 'scripts', name), 'utf8');
    const old = installer.readExisting(destination);
    next[name] = digest(content);
    if (old !== null && old !== content && hashes[name] !== digest(old)) {
      throw new Error(`Existing launcher file differs; review it manually: ${destination}`);
    }
    if (old !== content) plan.push({ destination, old, content });
  }
  const content = `${JSON.stringify(next)}\n`;
  if (previous !== content) plan.push({ destination: marker, old: previous, content });
  return plan;
}

function mcpFile(config) {
  if (config.platform === 'codex') return path.join(config.base, 'config.toml');
  if (!config.global) return path.join(config.root, '.mcp.json');
  if (config.platform === 'copilot') return path.join(config.base, 'mcp-config.json');
  return process.env.CLAUDE_CONFIG_DIR ? path.join(config.base, '.claude.json') : path.join(config.root, '.claude.json');
}

function prepareMcp(config, runtime, figma) {
  const file = mcpFile(config);
  const generated = installer.mcpServers({ ...config, skill: runtime, global: true });
  if (!figma) delete generated.figma;
  const plan = [];
  installer.addFile(plan, file, generated, config.platform === 'codex' ? installer.mergeMcpToml : installer.mergeMcpJson);
  return plan;
}

function run(command, args, cwd, capture = false) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' });
  if (result.error) throw new Error(`Cannot run ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} failed with exit ${result.status}`);
  return result.stdout || '';
}

function preparePlugin(client, scope, cwd) {
  if (client === 'copilot-vscode') {
    return () => {
      console.log(`ACTION REQUIRED: run "Chat: Install Plugin from Source" in VS Code and select ${root}.`);
      return false;
    };
  }
  if (client === 'codex') {
    return () => {
      console.log(`ACTION REQUIRED: run "codex plugin marketplace add ${root}" and install supremai in the Codex Plugins UI.`);
      return false;
    };
  }
  if (client === 'copilot' && scope === 'project') {
    return () => {
      console.log(`ACTION REQUIRED: install ${root} as a workspace plugin in VS Code; Copilot CLI installs user plugins.`);
      return false;
    };
  }
  if (client === 'copilot') {
    const plugins = JSON.parse(run('copilot', ['plugin', 'list', '--json'], cwd, true));
    if (!Array.isArray(plugins)) throw new Error('Unexpected Copilot plugin list format');
    const matches = plugins.filter((entry) => entry.name === 'supremai');
    if (matches.length > 1) throw new Error('Multiple SupremAI plugins exist; review them before setup');
    if (matches.length) {
      const source = matches[0].installedFrom;
      if (typeof source !== 'string' || path.resolve(source) !== root) {
        throw new Error('An existing SupremAI plugin has a different or unknown source; review it before setup');
      }
    }
    return () => {
      run('copilot', ['plugin', matches.length ? 'update' : 'install', matches.length ? 'supremai' : root], cwd);
      return true;
    };
  }
  const marketplace = JSON.parse(run('claude', ['plugin', 'marketplace', 'list', '--json'], cwd, true));
  if (!Array.isArray(marketplace)) throw new Error('Unexpected Claude marketplace list format');
  const existing = marketplace.find((entry) => entry.name === 'supremai-marketplace');
  if (existing) {
    const source = existing.source?.path || existing.source?.directory || existing.installLocation;
    if (!source || path.resolve(source) !== root) throw new Error('Existing supremai-marketplace points elsewhere; review it manually');
  }
  const plugins = JSON.parse(run('claude', ['plugin', 'list', '--json'], cwd, true));
  if (!Array.isArray(plugins)) throw new Error('Unexpected Claude plugin list format');
  const id = 'supremai@supremai-marketplace';
  const pluginScope = scope === 'global' ? 'user' : 'project';
  const existingPlugin = plugins.find((entry) => entry.id === id && entry.scope === pluginScope &&
    (scope === 'global' || (entry.projectPath && path.resolve(entry.projectPath) === cwd)));
  return () => {
    if (existing) run('claude', ['plugin', 'marketplace', 'update', 'supremai-marketplace'], cwd);
    else run('claude', ['plugin', 'marketplace', 'add', root, '--scope', pluginScope], cwd);
    run('claude', ['plugin', existingPlugin ? 'update' : 'install', id, '--scope', pluginScope], cwd);
    return true;
  };
}

async function main() {
  const completed = [];
  try {
    const chosen = await options(process.argv.slice(2));
    console.log(`Setup ${chosen.client} (${chosen.scope}); Serena and Betterleaks will be installed; Figma: ${chosen.figma}.`);
    loadInstaller(chosen.dryRun);
    const platform = chosen.client === 'copilot-vscode' ? 'copilot' : chosen.client;
    const config = installer.layout({
      '--platform': platform,
      '--scope': chosen.scope,
      ...(chosen.projectRoot ? { '--project-root': chosen.projectRoot } : {}),
    });
    const runtime = path.join(os.homedir(), '.supremai', 'serena');
    if (fs.existsSync(path.join(config.skill, 'hooks', 'guard.js'))) {
      throw new Error(`A standalone SupremAI installation exists at ${config.skill}; review it before adding a plugin`);
    }
    const launcher = launcherPlan(runtime);
    const mcp = prepareMcp(config, runtime, chosen.figma === 'yes');
    if (chosen.dryRun) return console.log('Dry run: no changes or downloads.');
    const setupPlugin = preparePlugin(chosen.client, chosen.scope, config.root);
    const uv = ensureUv();
    const preparedUv = installer.prepareSerena({ skill: runtime }, uv);
    const betterleaks = spawnSync(process.execPath, [path.join(root, 'scripts', 'install-plugin-betterleaks.js'), '--approve-betterleaks'], { stdio: 'inherit' });
    if (betterleaks.error || betterleaks.status !== 0) throw new Error('Betterleaks setup failed');
    completed.push('Betterleaks');
    installer.installSerena({ skill: runtime }, preparedUv);
    installer.writePlan(launcher);
    completed.push('Serena');
    installer.writePlan(mcp);
    completed.push(chosen.figma === 'yes' ? 'Serena and Figma MCP configuration' : 'Serena MCP configuration');
    if (setupPlugin()) completed.push('plugin');
    console.log(`Completed: ${completed.join(', ')}.`);
    console.log(`Index the current directory with: node "${path.join(runtime, 'scripts', 'project-index.js')}"`);
    if (chosen.figma === 'yes') console.log('Sign in to Figma when prompted.');
    else console.log('Existing Figma server configuration, if any, was left unchanged.');
    console.log('Restart the client and review hook/MCP trust prompts.');
  } catch (error) {
    console.error(`Setup failed: ${error.message}.${completed.length ? ` Completed without rollback: ${completed.join(', ')}.` : ''}`);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = { options, launcherPlan, mcpFile, prepareMcp, preparePlugin };
