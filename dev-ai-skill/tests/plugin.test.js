'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const { assets, version } = require('../scripts/install-plugin-betterleaks');

test('native plugin manifests agree on identity and release version', () => {
  const portable = readJson('plugin.json');
  const claude = readJson('.claude-plugin/plugin.json');
  const claudeMarketplace = readJson('.claude-plugin/marketplace.json');
  const codexMarketplace = readJson('.agents/plugins/marketplace.json');
  const copilotMarketplace = readJson('.github/plugin/marketplace.json');

  assert.equal(portable.name, 'supremai');
  assert.equal(claude.name, portable.name);
  assert.equal(claude.version, portable.version);
  assert.equal(claudeMarketplace.plugins[0].name, portable.name);
  assert.equal(claudeMarketplace.plugins[0].version, portable.version);
  assert.equal(claudeMarketplace.plugins[0].source, './');
  assert.equal(codexMarketplace.plugins[0].name, portable.name);
  assert.equal(copilotMarketplace.name, 'supremai-marketplace');
  assert.equal(copilotMarketplace.plugins[0].name, portable.name);
  assert.equal(copilotMarketplace.plugins[0].version, portable.version);
  assert.equal(copilotMarketplace.plugins[0].source, './');
});

test('plugin descriptions agree across client manifests', () => {
  const description = readJson('plugin.json').description;
  assert.equal(readJson('.claude-plugin/plugin.json').description, description);
  assert.equal(readJson('.claude-plugin/marketplace.json').plugins[0].description, description);
  assert.equal(readJson('.agents/plugins/marketplace.json').plugins[0].interface.description, description);
  assert.equal(readJson('.github/plugin/marketplace.json').plugins[0].description, description);
});

test('plugin manifests only reference files that ship in the package', () => {
  const portable = readJson('plugin.json');
  const claude = readJson('.claude-plugin/plugin.json');
  const codexHooks = portable.extensions['com.openai'].hooks;

  for (const file of [
    claude.hooks,
    codexHooks,
    claude.mcpServers,
    'skills/supremai/SKILL.md',
    'skills/index/SKILL.md',
    'hooks/guard.js',
    'hooks/checks.js',
    'mcp.json',
    'com.github.copilot/hooks/hooks.json',
    'com.github.copilot/agents/development-backend.agent.md',
    'com.github.copilot/agents/development-frontend.agent.md',
    'com.github.copilot/agents/development-testing.agent.md',
  ]) {
    const relative = file.replace(/^\.\//, '');
    assert.ok(fs.existsSync(path.join(root, relative)), `${file} should exist`);
  }
});

test('native plugin does not register Figma without wizard selection', () => {
  for (const file of ['mcp.json', '.mcp.json']) {
    assert.equal(readJson(file).mcpServers.figma, undefined);
  }
});

test('index skill has the Claude plugin command name without the old duplicate', () => {
  const skill = fs.readFileSync(path.join(root, 'skills/index/SKILL.md'), 'utf8');
  assert.match(skill, /^name: index$/m);
  assert.equal(fs.existsSync(path.join(root, 'skills/supremai-index/SKILL.md')), false);
});

test('Betterleaks release checksums cover each supported platform and architecture', () => {
  assert.deepEqual(Object.keys(assets).sort(), ['darwin', 'linux', 'win32']);
  for (const platform of Object.values(assets)) {
    assert.deepEqual(Object.keys(platform).sort(), ['arm64', 'x64']);
    for (const [archive, checksum] of Object.values(platform)) {
      assert.ok(archive.startsWith(`betterleaks_${version}_`));
      assert.match(checksum, /^[a-f0-9]{64}$/);
    }
  }
});

test('Betterleaks bootstrap requires explicit approval before network access', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'supremai plugin install '));
  try {
    const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'install-plugin-betterleaks.js')], {
      env: { ...process.env, HOME: home, USERPROFILE: home },
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /approve-betterleaks/);
    assert.equal(fs.existsSync(path.join(home, '.supremai')), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
