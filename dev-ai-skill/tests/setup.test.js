'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const toml = require('@iarna/toml');
const betterleaks = require('../scripts/install-plugin-betterleaks');

const root = path.resolve(__dirname, '..');
const setup = path.join(root, 'scripts', 'setup.js');
const skip = process.platform === 'win32' || !betterleaks.assets[process.platform]?.[process.arch];

function fixture(t) {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'supremai-setup-test-')));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const home = path.join(temp, 'home');
  const project = path.join(temp, 'project');
  const bin = path.join(temp, 'bin');
  for (const dir of [home, project, bin]) fs.mkdirSync(dir);
  const env = {
    HOME: home, USERPROFILE: home, TMPDIR: temp, PATH: bin,
    COPILOT_HOME: path.join(home, '.copilot'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    TEST_LOG: path.join(temp, 'calls.jsonl'),
  };
  function fake(name, body) {
    fs.writeFileSync(path.join(bin, name), `#!${process.execPath}\n${body}\n`, { mode: 0o755 });
  }
  fake('uv', `
const fs = require('node:fs'), path = require('node:path');
if (process.argv[2] === '--version') { console.log('uv 0.14.0'); process.exit(0); }
fs.appendFileSync(process.env.TEST_LOG, JSON.stringify(['uv', ...process.argv.slice(2)]) + '\\n');
if (process.env.FAIL_UV) process.exit(7);
fs.mkdirSync(process.env.UV_TOOL_BIN_DIR, { recursive: true });
const fakeSerena = ${JSON.stringify(`#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
if (process.argv[2] === 'project' && process.argv[3] === 'index') {
  fs.writeFileSync(path.join(process.cwd(), '.serena', 'project.yml'), 'project_name: test\\n');
} else if (process.argv[2] === 'start-mcp-server') {
  console.log(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));
} else process.exitCode = 1;
`)};
fs.writeFileSync(path.join(process.env.UV_TOOL_BIN_DIR, 'serena'), fakeSerena, { mode: 0o755 });
`);
  fake('copilot', `
const fs = require('node:fs');
const marker = require('node:path').join(process.env.HOME, 'copilot-installed');
fs.appendFileSync(process.env.TEST_LOG, JSON.stringify(['copilot', ...process.argv.slice(2)]) + '\\n');
if (process.argv.includes('--json')) console.log(JSON.stringify(fs.existsSync(marker)
  ? [{ name: 'supremai', installedFrom: ${JSON.stringify(root)} }] : []));
if (process.env.FAIL_CLIENT && !process.argv.includes('--json')) process.exit(9);
if (process.argv[3] === 'install') fs.writeFileSync(marker, 'installed');
`);
  fake('claude', `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.TEST_LOG, JSON.stringify(['claude', ...args]) + '\\n');
if (args.includes('--json')) console.log(process.env.CLAUDE_LIST || '[]');
if (process.env.FAIL_CLIENT && !args.includes('--json')) process.exit(9);
`);
  for (const name of ['curl', 'tar']) fake(name, `throw new Error('Forbidden executable: ${name}');`);
  const betterBin = path.join(home, '.supremai', 'bin');
  fs.mkdirSync(betterBin, { recursive: true });
  fs.writeFileSync(path.join(betterBin, 'betterleaks'), 'fake binary');
  fs.writeFileSync(path.join(betterBin, '.betterleaks.json'), JSON.stringify({
    version: betterleaks.version, sha256: betterleaks.assets[process.platform][process.arch][1],
  }));
  function run(client, scope, figma, extra = [], overrides = {}) {
    return spawnSync(process.execPath, [setup, '--client', client, '--scope', scope,
      ...(scope === 'project' ? ['--project-root', project] : []), '--figma', figma, ...extra],
    { cwd: project, env: { ...env, ...overrides }, encoding: 'utf8' });
  }
  const calls = () => fs.existsSync(env.TEST_LOG)
    ? fs.readFileSync(env.TEST_LOG, 'utf8').trim().split('\n').map(JSON.parse) : [];
  return { temp, home, project, bin, env, fake, run, calls };
}

test('wizard runtime supports indexing from the plugin skill and starting the configured MCP', { skip }, (t) => {
  const f = fixture(t);
  const result = f.run('copilot', 'global', 'no');
  assert.equal(result.status, 0, result.stderr);
  const index = spawnSync(process.execPath, [
    path.join(root, 'skills', 'supremai', 'scripts', 'project-index.js'), f.project,
  ], { cwd: f.project, env: f.env, encoding: 'utf8' });
  assert.equal(index.status, 0, index.stderr);
  const config = JSON.parse(fs.readFileSync(path.join(f.home, '.copilot', 'mcp-config.json'), 'utf8'));
  const server = config.mcpServers.serena;
  const launched = spawnSync(process.execPath, server.args, { cwd: f.project, env: f.env, encoding: 'utf8' });
  assert.equal(launched.status, 0, launched.stderr);
  assert.equal(JSON.parse(launched.stdout).cwd, f.project);
});

test('installed index command uses current directory or an explicit project', { skip }, (t) => {
  const f = fixture(t);
  assert.equal(f.run('copilot', 'global', 'no').status, 0);
  const command = path.join(f.home, '.supremai', 'serena', 'scripts', 'project-index.js');
  const other = path.join(f.temp, 'other project');
  fs.mkdirSync(other);

  const current = spawnSync(process.execPath, [command], { cwd: f.project, env: f.env, encoding: 'utf8' });
  assert.equal(current.status, 0, current.stderr);
  assert.ok(fs.existsSync(path.join(f.project, '.serena', '.development-workflow-indexed')));
  assert.equal(fs.existsSync(path.join(other, '.serena')), false);

  const explicit = spawnSync(process.execPath, [command, other], { cwd: f.project, env: f.env, encoding: 'utf8' });
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.ok(fs.existsSync(path.join(other, '.serena', '.development-workflow-indexed')));

  const invalid = spawnSync(process.execPath, [command, other, f.project], { cwd: f.project, env: f.env, encoding: 'utf8' });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Usage: node project-index\.js \[project-root\]/);
  const empty = spawnSync(process.execPath, [command, ''], { cwd: f.project, env: f.env, encoding: 'utf8' });
  assert.notEqual(empty.status, 0);
  assert.match(empty.stderr, /Usage: node project-index\.js \[project-root\]/);
});

test('dry run is non-mutating and invokes no executables', { skip }, (t) => {
  const f = fixture(t);
  const before = fs.readdirSync(f.home);
  const result = f.run('copilot', 'global', 'yes', ['--dry-run']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Dry run/);
  assert.deepEqual(fs.readdirSync(f.home), before);
  assert.deepEqual(fs.readdirSync(f.project), []);
  assert.deepEqual(f.calls(), []);
});

for (const figma of ['yes', 'no']) {
  test(`Copilot setup configures Serena and Figma ${figma}, then repeats safely`, { skip }, (t) => {
    const f = fixture(t);
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = f.run('copilot', 'global', figma);
      assert.equal(result.status, 0, result.stderr);
    }
    const config = JSON.parse(fs.readFileSync(path.join(f.home, '.copilot', 'mcp-config.json'), 'utf8'));
    assert.ok(config.mcpServers.serena);
    assert.equal(Boolean(config.mcpServers.figma), figma === 'yes');
    assert.equal(f.calls().filter((call) => call[0] === 'uv').length, 1);
    assert.equal(f.calls().filter((call) => call[0] === 'copilot' && call[2] === 'install').length, 1);
    assert.equal(f.calls().filter((call) => call[0] === 'copilot' && call[2] === 'update').length, 1);
  });
}

test('Claude existing marketplace and plugin are updated rather than reinstalled', { skip }, (t) => {
  const f = fixture(t);
  f.fake('claude', `
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.TEST_LOG, JSON.stringify(['claude', ...args]) + '\\n');
if (args.includes('--json')) console.log(JSON.stringify(args.includes('marketplace')
  ? [{ name: 'supremai-marketplace', source: { path: ${JSON.stringify(root)} } }]
  : [{ id: 'supremai@supremai-marketplace', scope: 'user' }]));
`);
  const result = f.run('claude', 'global', 'no');
  assert.equal(result.status, 0, result.stderr);
  assert.ok(f.calls().some((call) => call[1] === 'plugin' && call[2] === 'marketplace' && call[3] === 'update'));
  assert.ok(f.calls().some((call) => call[1] === 'plugin' && call[2] === 'update'));
});

test('a managed older launcher is updated', { skip }, (t) => {
  const f = fixture(t);
  const directory = path.join(f.home, '.supremai', 'serena');
  fs.mkdirSync(path.join(directory, 'scripts'), { recursive: true });
  const old = 'older managed launcher';
  fs.writeFileSync(path.join(directory, 'scripts', 'serena-mcp.js'), old);
  fs.writeFileSync(path.join(directory, '.launcher.json'), JSON.stringify({
    'serena-mcp.js': crypto.createHash('sha256').update(old).digest('hex'),
  }));
  const result = f.run('copilot', 'global', 'no');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(path.join(directory, 'scripts', 'serena-mcp.js'), 'utf8'),
    fs.readFileSync(path.join(root, 'skills', 'supremai', 'scripts', 'serena-mcp.js'), 'utf8'));
});

test('selecting Figma no on a repeat leaves existing Figma configuration in place', { skip }, (t) => {
  const f = fixture(t);
  assert.equal(f.run('copilot', 'global', 'yes').status, 0);
  const result = f.run('copilot', 'global', 'no');
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(fs.readFileSync(path.join(f.home, '.copilot', 'mcp-config.json'), 'utf8'));
  assert.ok(config.mcpServers.figma);
});

test('project Codex setup writes isolated TOML and reports manual plugin action', { skip }, (t) => {
  const f = fixture(t);
  const result = f.run('codex', 'project', 'yes');
  assert.equal(result.status, 0, result.stderr);
  const config = toml.parse(fs.readFileSync(path.join(f.project, '.codex', 'config.toml'), 'utf8'));
  assert.ok(config.mcp_servers.serena);
  assert.ok(config.mcp_servers.figma);
  assert.match(result.stdout, /ACTION REQUIRED/);
});

test('conflicting MCP and launcher files stop before running installers', { skip }, (t) => {
  const f = fixture(t);
  const mcp = path.join(f.home, '.copilot', 'mcp-config.json');
  fs.mkdirSync(path.dirname(mcp), { recursive: true });
  const existing = JSON.stringify({ mcpServers: { serena: { command: 'custom' } } });
  fs.writeFileSync(mcp, existing);
  let result = f.run('copilot', 'global', 'no');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Existing MCP server "serena" differs/);
  assert.equal(fs.readFileSync(mcp, 'utf8'), existing);
  assert.deepEqual(f.calls(), []);

  fs.unlinkSync(mcp);
  const launcher = path.join(f.home, '.supremai', 'serena', 'scripts', 'serena-mcp.js');
  fs.mkdirSync(path.dirname(launcher), { recursive: true });
  fs.writeFileSync(launcher, 'custom launcher');
  result = f.run('copilot', 'global', 'no');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Existing launcher file differs/);
  assert.equal(fs.readFileSync(launcher, 'utf8'), 'custom launcher');
  assert.deepEqual(f.calls(), []);
});

test('symlinked MCP destination is rejected without changing its target', { skip }, (t) => {
  const f = fixture(t);
  const target = path.join(f.temp, 'other-settings.json');
  fs.writeFileSync(target, '{"keep":true}\n');
  fs.mkdirSync(path.join(f.home, '.copilot'));
  fs.symlinkSync(target, path.join(f.home, '.copilot', 'mcp-config.json'));
  const result = f.run('copilot', 'global', 'no');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Refusing symlink/);
  assert.equal(fs.readFileSync(target, 'utf8'), '{"keep":true}\n');
  assert.deepEqual(f.calls(), []);
});

test('Claude marketplace conflict is detected before local setup changes', { skip }, (t) => {
  const f = fixture(t);
  const result = f.run('claude', 'global', 'no', [], {
    CLAUDE_LIST: JSON.stringify([{ name: 'supremai-marketplace', source: { path: f.project } }]),
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Existing supremai-marketplace points elsewhere/);
  assert.doesNotMatch(result.stderr, /Completed without rollback/);
  assert.equal(fs.existsSync(path.join(f.home, '.claude', '.claude.json')), false);
  assert.equal(f.calls().some((call) => call[0] === 'uv'), false);
});

test('uv and client failures are reported without claiming full success', { skip }, (t) => {
  const f = fixture(t);
  const failedUv = f.run('copilot', 'global', 'no', [], { FAIL_UV: '1' });
  assert.notEqual(failedUv.status, 0);
  assert.match(failedUv.stderr, /Serena installation failed/);
  assert.match(failedUv.stderr, /Completed without rollback: Betterleaks/);
  assert.equal(f.calls().some((call) => call[0] === 'copilot' && call[2] === 'install'), false);

  const failedClient = f.run('copilot', 'global', 'no', [], { FAIL_CLIENT: '1' });
  assert.notEqual(failedClient.status, 0);
  assert.match(failedClient.stderr, /copilot failed with exit 9/);
  assert.match(failedClient.stderr, /Completed without rollback/);
});

test('private uv is reused when system uv is missing and invalid private uv is rejected', { skip }, (t) => {
  const f = fixture(t);
  const privateUv = path.join(f.home, '.supremai', 'uv', '0.14.0', 'uv');
  fs.mkdirSync(path.dirname(privateUv), { recursive: true });
  fs.copyFileSync(path.join(f.bin, 'uv'), privateUv);
  fs.unlinkSync(path.join(f.bin, 'uv'));
  const script = `try { console.log(require(${JSON.stringify(path.join(root, 'scripts', 'install-uv.js'))}).ensureUv()); } catch(e) { console.error(e.message); process.exitCode = 1; }`;
  let result = spawnSync(process.execPath, ['-e', script], { cwd: f.project, env: f.env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), privateUv);
  fs.writeFileSync(privateUv, `#!${process.execPath}\nconsole.log('not uv');\n`);
  result = spawnSync(process.execPath, ['-e', script], { cwd: f.project, env: f.env, encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Existing uv is invalid/);
});

test('missing uv invokes only fake curl and rejects a bad archive before extraction', { skip }, (t) => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.bin, 'uv'));
  f.fake('curl', `
const fs = require('node:fs');
fs.appendFileSync(process.env.TEST_LOG, JSON.stringify(['curl']) + '\\n');
const i = process.argv.indexOf('--output');
fs.writeFileSync(process.argv[i + 1], 'fake archive');
`);
  const result = f.run('copilot', 'global', 'no');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /uv archive SHA-256 verification failed/);
  assert.deepEqual(f.calls(), [['copilot', 'plugin', 'list', '--json'], ['curl']]);
  assert.equal(fs.existsSync(path.join(f.home, '.supremai', 'uv')), false);
});

test('a verified uv archive installs privately without changing PATH', { skip }, (t) => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.bin, 'uv'));
  f.fake('curl', `
const fs = require('node:fs');
fs.writeFileSync(process.argv[process.argv.indexOf('--output') + 1], 'synthetic archive');
`);
  f.fake('tar', `
const fs = require('node:fs'), path = require('node:path');
const directory = process.argv[process.argv.indexOf('-C') + 1];
fs.writeFileSync(path.join(directory, 'uv'), ${JSON.stringify(`#!${process.execPath}\nconsole.log('uv 0.14.0');\n`)}, { mode: 0o755 });
`);
  const hash = crypto.createHash('sha256').update('synthetic archive').digest('hex');
  const script = `const u = require(${JSON.stringify(path.join(root, 'scripts', 'install-uv.js'))});` +
    `u.assets[process.platform][process.arch][1] = ${JSON.stringify(hash)}; console.log(u.ensureUv());`;
  const result = spawnSync(process.execPath, ['-e', script], { cwd: f.project, env: f.env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const executable = path.join(f.home, '.supremai', 'uv', '0.14.0', 'uv');
  assert.equal(result.stdout.trim(), executable);
  assert.ok(fs.existsSync(executable));
  assert.equal(f.env.PATH, f.bin);
});
