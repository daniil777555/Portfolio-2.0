'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const toml = require('@iarna/toml');

const installer = path.join(__dirname, '..', 'scripts', 'install.js');

function fixture() {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workflow install ')));
  const home = path.join(temp, 'home');
  const project = path.join(temp, 'project');
  const bin = path.join(temp, 'bin');
  fs.mkdirSync(home);
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(project, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(project, 'package.json'), '{"type":"module"}\n');
  if (process.platform !== 'win32') {
    const fakeSerena = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
if (process.argv[2] === 'project' && process.argv[3] === 'index') {
  fs.writeFileSync(path.join(process.cwd(), '.serena', 'project.yml'), 'project_name: test\\n');
  if (process.env.FAIL_INDEX) process.exitCode = 1;
} else if (process.argv[2] === 'start-mcp-server') {
  console.log(JSON.stringify({ cwd: process.cwd(), home: process.env.SERENA_HOME, path: process.env.PATH, args: process.argv.slice(2) }));
} else {
  process.exitCode = 1;
}
`;
    fs.writeFileSync(path.join(bin, 'uv'), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
fs.mkdirSync(process.env.UV_TOOL_BIN_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.UV_TOOL_BIN_DIR, 'serena'), ${JSON.stringify(fakeSerena)}, { mode: 0o755 });
fs.writeFileSync(path.join(process.env.UV_TOOL_BIN_DIR, 'package.json'), '{"type":"commonjs"}');
`);
    fs.chmodSync(path.join(bin, 'uv'), 0o755);
    const fakeBetterleaks = `#!/usr/bin/env node
const fs = require('node:fs');
process.stdin.resume();
process.stdin.on('end', () => fs.writeFileSync(process.env.TEST_BUNDLED_LOG, 'ran'));
`;
    fs.writeFileSync(path.join(bin, 'go'), `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
fs.writeFileSync(process.env.TEST_GO_LOG, JSON.stringify({ args: process.argv.slice(2), gobin: process.env.GOBIN }));
fs.mkdirSync(process.env.GOBIN, { recursive: true });
fs.writeFileSync(path.join(process.env.GOBIN, 'betterleaks'), ${JSON.stringify(fakeBetterleaks)}, { mode: 0o755 });
`);
    fs.chmodSync(path.join(bin, 'go'), 0o755);
  }
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    COPILOT_HOME: path.join(home, '.copilot'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    DEV_WORKFLOW_CHECKS: '',
    TEST_BUNDLED_LOG: path.join(temp, 'bundled-betterleaks.log'),
    TEST_GO_LOG: path.join(temp, 'go-install.json'),
    PATH: `${bin}${path.delimiter}${process.env.PATH || ''}`,
  };
  return { temp, home, project, env };
}

function run(fix, args) {
  return spawnSync(process.execPath, [installer, ...args], { cwd: fix.project, env: fix.env, encoding: 'utf8' });
}

function targetPaths(fix, platform, scope) {
  const global = scope === 'global';
  const base = global ? path.join(fix.home, `.${platform}`) : path.join(fix.project, platform === 'copilot' ? '.github' : `.${platform}`);
  const skillBase = platform === 'codex' ? path.join(global ? fix.home : fix.project, '.agents') : base;
  return {
    base,
    skill: path.join(skillBase, 'skills', 'supremai'),
    hook: platform === 'copilot' ? path.join(base, 'hooks', 'development-workflow.json') :
      path.join(base, platform === 'claude' ? 'settings.json' : 'hooks.json'),
    instruction: platform === 'claude' ? path.join(base, 'rules', 'development-workflow.md') :
      platform === 'copilot' ? path.join(base, 'copilot-instructions.md') :
        path.join(global ? base : fix.project, 'AGENTS.md'),
  };
}

function launchHook(hook, input, cwd, env) {
  const opts = { input: JSON.stringify(input), cwd, env, encoding: 'utf8' };
  return hook.args ? spawnSync(hook.command, hook.args, opts) : spawnSync(hook.command, { ...opts, shell: true });
}

for (const platform of ['copilot', 'claude', 'codex']) {
  for (const scope of ['global', 'project']) {
    test(`installs ${platform} ${scope}, preserves settings, and is idempotent`, { skip: process.platform === 'win32' }, () => {
      const fix = fixture();
      try {
        const targets = targetPaths(fix, platform, scope);
        fs.mkdirSync(path.dirname(targets.instruction), { recursive: true });
        fs.writeFileSync(targets.instruction, 'Existing user instructions.\n');
        if (platform !== 'copilot') {
          fs.mkdirSync(path.dirname(targets.hook), { recursive: true });
          fs.writeFileSync(targets.hook, JSON.stringify({ customSetting: true, hooks: { PreToolUse: [{ matcher: 'Existing', hooks: [] }] } }));
        }
        const args = ['--platform', platform, '--scope', scope, '--approve-hooks', '--approve-mcp', '--approve-betterleaks'];
        if (scope === 'project') args.push('--project-root', fix.project);
        const first = run(fix, args);
        assert.equal(first.status, 0, first.stderr);
        assert.match(fs.readFileSync(targets.instruction, 'utf8'), /Existing user instructions/);
        assert.ok(fs.existsSync(path.join(targets.skill, 'SKILL.md')));
        assert.ok(fs.existsSync(path.join(path.dirname(targets.skill), 'index', 'SKILL.md')));
        assert.ok(fs.existsSync(path.join(targets.skill, 'runtime', 'bin', 'betterleaks')));
        assert.equal(JSON.parse(fs.readFileSync(path.join(targets.skill, 'runtime', '.betterleaks-2.0.3'), 'utf8')).version, '2.0.3');
        const goInstall = JSON.parse(fs.readFileSync(fix.env.TEST_GO_LOG, 'utf8'));
        assert.deepEqual(goInstall.args, ['install', 'github.com/betterleaks/betterleaks/v2@v2.0.3']);
        assert.equal(goInstall.gobin, path.join(targets.skill, 'runtime', 'bin'));
        assert.match(fs.readFileSync(path.join(targets.skill, 'SKILL.md'), 'utf8'), /^name: supremai$/m);
        assert.match(fs.readFileSync(targets.instruction, 'utf8'), /`supremai` skill/);
        assert.ok(fs.existsSync(path.join(targets.skill, 'hooks', 'guard.js')));
        const ext = platform === 'copilot' ? '.agent.md' : platform === 'codex' ? '.toml' : '.md';
        for (const role of ['backend', 'frontend', 'testing']) {
          assert.ok(fs.existsSync(path.join(targets.base, 'agents', `development-${role}${ext}`)));
        }
        const config = JSON.parse(fs.readFileSync(targets.hook, 'utf8'));
        if (platform !== 'copilot') assert.equal(config.customSetting, true);
        const guard = platform === 'copilot' ? config.hooks.preToolUse[0] : config.hooks.PreToolUse.at(-1).hooks[0];
        const stop = platform === 'copilot' ? config.hooks.agentStop[0] : config.hooks.Stop.at(-1).hooks[0];
        const input = platform === 'copilot' ? { toolName: 'bash', toolArgs: { command: 'rm -rf /' } } :
          { tool_name: 'Bash', tool_input: { command: 'rm -rf /' } };
        assert.equal(spawnSync('git', ['init', '--quiet'], { cwd: fix.project }).status, 0);
        fs.writeFileSync(path.join(fix.project, 'staged.txt'), 'synthetic staged content\n');
        assert.equal(spawnSync('git', ['add', 'staged.txt'], { cwd: fix.project }).status, 0);
        const commitInput = platform === 'copilot'
          ? { toolName: 'bash', toolArgs: { command: 'git commit -m smoke' }, cwd: fix.project }
          : { tool_name: 'Bash', tool_input: { command: 'git commit -m smoke' }, cwd: fix.project };
        const scanned = launchHook(guard, commitInput, fix.project, fix.env);
        assert.equal(scanned.status, 0, scanned.stderr);
        assert.ok(fs.existsSync(fix.env.TEST_BUNDLED_LOG), 'the installed guard should prefer its bundled Betterleaks');
        const result = launchHook(guard, input, path.join(fix.project, 'nested'), fix.env);
        assert.equal(result.status, 0, result.stderr);
        const decision = JSON.parse(result.stdout);
        assert.equal((platform === 'copilot' ? decision : decision.hookSpecificOutput).permissionDecision, 'deny');
        const checked = launchHook(stop, {}, path.join(fix.project, 'nested'), fix.env);
        assert.equal(checked.status, 0, checked.stderr);
        assert.deepEqual(JSON.parse(checked.stdout), {});
        const mcpFile = platform === 'codex' ? path.join(targets.base, 'config.toml') :
          scope === 'project' ? path.join(fix.project, '.mcp.json') :
            platform === 'copilot' ? path.join(targets.base, 'mcp-config.json') : path.join(targets.base, '.claude.json');
        const mcpConfig = platform === 'codex' ? toml.parse(fs.readFileSync(mcpFile, 'utf8')).mcp_servers :
          JSON.parse(fs.readFileSync(mcpFile, 'utf8')).mcpServers;
        assert.equal(mcpConfig.figma.url, 'https://mcp.figma.com/mcp');
        const server = mcpConfig.serena;
        const beforeIndex = spawnSync(server.command, server.args, { cwd: fix.project, env: fix.env, encoding: 'utf8' });
        assert.notEqual(beforeIndex.status, 0);
        assert.match(beforeIndex.stderr, /indexing command first/);
        const clientEnv = { ...fix.env, PATH: path.dirname(process.execPath) };
        const indexCommand = path.join(targets.skill, 'scripts', 'project-index.js');
        const runtimeMarker = path.join(targets.skill, 'runtime', '.serena-2.1.0');
        fs.renameSync(runtimeMarker, `${runtimeMarker}.test-backup`);
        const unavailable = spawnSync(process.execPath, [indexCommand, fix.project], { cwd: fix.project, env: clientEnv, encoding: 'utf8' });
        assert.notEqual(unavailable.status, 0);
        assert.match(unavailable.stderr, /Indexing failed/);
        assert.equal(fs.existsSync(path.join(fix.project, '.serena')), false);
        fs.renameSync(`${runtimeMarker}.test-backup`, runtimeMarker);
        const indexed = spawnSync(process.execPath, [indexCommand, fix.project],
          { cwd: fix.project, env: clientEnv, encoding: 'utf8' });
        assert.equal(indexed.status, 0, indexed.stderr);
        const started = spawnSync(process.execPath, server.args, { cwd: path.join(fix.project, 'nested'), env: clientEnv, encoding: 'utf8' });
        assert.equal(started.status, 0, started.stderr);
        const startInfo = JSON.parse(started.stdout);
        assert.equal(startInfo.cwd, fix.project);
        assert.equal(startInfo.home, path.join(fix.project, '.serena', 'runtime'));
        assert.equal(startInfo.path.split(path.delimiter)[0], path.join(fix.temp, 'bin'));
        assert.ok(startInfo.args.includes('no-onboarding'));
        const before = fs.readFileSync(targets.hook, 'utf8');
        const second = run(fix, args);
        assert.equal(second.status, 0, second.stderr);
        assert.doesNotMatch(second.stdout, /^Wrote /m);
        assert.equal(fs.readFileSync(targets.hook, 'utf8'), before);
      } finally {
        fs.rmSync(fix.temp, { recursive: true, force: true });
      }
    });
  }
}

test('requires hook approval and supports a non-mutating preview', () => {
  const fix = fixture();
  try {
    const args = ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project];
    assert.notEqual(run(fix, args).status, 0);
    const noMcpApproval = run(fix, [...args, '--approve-hooks']);
    assert.notEqual(noMcpApproval.status, 0);
    assert.match(noMcpApproval.stderr, /approve-mcp/);
    const noBetterleaksApproval = run(fix, [...args, '--approve-hooks', '--approve-mcp']);
    assert.notEqual(noBetterleaksApproval.status, 0);
    assert.match(noBetterleaksApproval.stderr, /approve-betterleaks/);
    const preview = run(fix, [...args, '--dry-run']);
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /Preview/);
    assert.equal(fs.existsSync(path.join(fix.project, '.github')), false);
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('requires uv before writing installation files', { skip: process.platform === 'win32' }, () => {
  const fix = fixture();
  try {
    fix.env.PATH = path.dirname(process.execPath);
    const result = run(fix, ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /uv is not available/);
    assert.equal(fs.existsSync(path.join(fix.project, '.github')), false);
    assert.equal(fs.existsSync(path.join(fix.project, '.mcp.json')), false);
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('requires Go before writing installation files', { skip: process.platform === 'win32' }, () => {
  const fix = fixture();
  try {
    const tools = path.join(fix.temp, 'tools-without-go');
    fs.mkdirSync(tools);
    fs.symlinkSync(path.join(fix.temp, 'bin', 'uv'), path.join(tools, 'uv'));
    fix.env.PATH = [tools, path.dirname(process.execPath)].join(path.delimiter);
    const result = run(fix, ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project,
      '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Go is not available/);
    assert.equal(fs.existsSync(path.join(fix.project, '.github')), false);
    assert.equal(fs.existsSync(path.join(fix.project, '.mcp.json')), false);
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('does not overwrite an existing unmanaged Serena directory', { skip: process.platform === 'win32' }, () => {
  const fix = fixture();
  try {
    const result = run(fix, ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.equal(result.status, 0, result.stderr);
    const directory = path.join(fix.project, '.serena');
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'project.yml'), 'existing\n');
    const script = path.join(targetPaths(fix, 'copilot', 'project').skill, 'scripts', 'project-index.js');
    const index = spawnSync(process.execPath, [script, fix.project], { cwd: fix.project, env: fix.env, encoding: 'utf8' });
    assert.notEqual(index.status, 0);
    assert.match(index.stderr, /not managed/);
    assert.equal(fs.readFileSync(path.join(directory, 'project.yml'), 'utf8'), 'existing\n');
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('does not start Serena after a failed index', { skip: process.platform === 'win32' }, () => {
  const fix = fixture();
  try {
    const result = run(fix, ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.equal(result.status, 0, result.stderr);
    const script = path.join(targetPaths(fix, 'copilot', 'project').skill, 'scripts', 'project-index.js');
    const options = { cwd: fix.project, env: fix.env, encoding: 'utf8' };
    assert.equal(spawnSync(process.execPath, [script, fix.project], options).status, 0);
    const executable = path.join(targetPaths(fix, 'copilot', 'project').skill, 'runtime', 'bin', 'serena');
    const indexedMarker = path.join(fix.project, '.serena', '.development-workflow-indexed');
    fs.renameSync(executable, `${executable}.test-backup`);
    const unavailable = spawnSync(process.execPath, [script, fix.project], options);
    assert.notEqual(unavailable.status, 0);
    assert.match(unavailable.stderr, /Indexing failed/);
    assert.ok(fs.existsSync(indexedMarker));
    fs.renameSync(`${executable}.test-backup`, executable);
    const failed = spawnSync(process.execPath, [script, fix.project], { ...options, env: { ...fix.env, FAIL_INDEX: '1' } });
    assert.notEqual(failed.status, 0);
    assert.match(failed.stderr, /indexing failed/);
    const server = JSON.parse(fs.readFileSync(path.join(fix.project, '.mcp.json'), 'utf8')).mcpServers.serena;
    const started = spawnSync(server.command, server.args, options);
    assert.notEqual(started.status, 0);
    assert.match(started.stderr, /indexing command first/);
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('protects private project memory while allowing shared memory', { skip: process.platform === 'win32' }, () => {
  const fix = fixture();
  try {
    assert.equal(spawnSync('git', ['init', '--quiet', fix.project]).status, 0);
    const args = ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks'];
    const result = run(fix, args);
    assert.equal(result.status, 0, result.stderr);
    const script = path.join(targetPaths(fix, 'copilot', 'project').skill, 'scripts', 'project-index.js');
    const index = spawnSync(process.execPath, [script, fix.project], { cwd: fix.project, env: fix.env, encoding: 'utf8' });
    assert.equal(index.status, 0, index.stderr);
    for (const [file, ignored] of [['.serena/memories/private/feature.md', true], ['.serena/memories/shared/style.md', false], ['.serena/cache/index', true]]) {
      const check = spawnSync('git', ['check-ignore', '--quiet', '--no-index', file], { cwd: fix.project });
      assert.equal(check.status, ignored ? 0 : 1, file);
    }
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('refuses to overwrite a conflicting MCP server', () => {
  const fix = fixture();
  try {
    const file = path.join(fix.project, '.mcp.json');
    const existing = '{"mcpServers":{"figma":{"type":"http","url":"https://example.invalid"}}}\n';
    fs.writeFileSync(file, existing);
    const result = run(fix, ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Existing MCP server "figma" differs/);
    assert.equal(fs.readFileSync(file, 'utf8'), existing);
    assert.equal(fs.existsSync(path.join(fix.project, '.github')), false);
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('preserves existing Codex TOML comments and unrelated servers', { skip: process.platform === 'win32' }, () => {
  const fix = fixture();
  try {
    const config = path.join(fix.project, '.codex', 'config.toml');
    fs.mkdirSync(path.dirname(config), { recursive: true });
    const old = '# Existing configuration\n[mcp_servers.other]\ncommand = "other"\n';
    fs.writeFileSync(config, old);
    const result = run(fix, ['--platform', 'codex', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.equal(result.status, 0, result.stderr);
    const text = fs.readFileSync(config, 'utf8');
    assert.ok(text.startsWith(old));
    assert.equal(toml.parse(text).mcp_servers.other.command, 'other');
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

for (const [platform, variable] of [['copilot', 'COPILOT_HOME'], ['claude', 'CLAUDE_CONFIG_DIR'], ['codex', 'CODEX_HOME']]) {
  test(`honors custom ${variable} for a global ${platform} installation`, { skip: process.platform === 'win32' }, () => {
    const fix = fixture();
    try {
      const base = path.join(fix.temp, 'custom config');
      fix.env[variable] = base;
      const result = run(fix, ['--platform', platform, '--scope', 'global', '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
      assert.equal(result.status, 0, result.stderr);
      const ext = platform === 'copilot' ? '.agent.md' : platform === 'codex' ? '.toml' : '.md';
      assert.ok(fs.existsSync(path.join(base, 'agents', `development-backend${ext}`)));
      const settings = platform === 'copilot' ? path.join(base, 'hooks', 'development-workflow.json') :
        path.join(base, platform === 'claude' ? 'settings.json' : 'hooks.json');
      const config = JSON.parse(fs.readFileSync(settings, 'utf8'));
      const guard = platform === 'copilot' ? config.hooks.preToolUse[0] : config.hooks.PreToolUse[0].hooks[0];
      const input = platform === 'copilot' ? { toolName: 'bash', toolArgs: { command: 'rm -rf /' } } :
        { tool_name: 'Bash', tool_input: { command: 'rm -rf /' } };
      const hookResult = launchHook(guard, input, fix.project, fix.env);
      assert.equal(hookResult.status, 0, hookResult.stderr);
      const decision = JSON.parse(hookResult.stdout);
      assert.equal((platform === 'copilot' ? decision : decision.hookSpecificOutput).permissionDecision, 'deny');
    } finally {
      fs.rmSync(fix.temp, { recursive: true, force: true });
    }
  });
}

test('rejects a conflicting agent before creating any skill files', () => {
  const fix = fixture();
  try {
    const targets = targetPaths(fix, 'copilot', 'project');
    const agent = path.join(targets.base, 'agents', 'development-backend.agent.md');
    fs.mkdirSync(path.dirname(agent), { recursive: true });
    fs.writeFileSync(agent, 'Existing custom agent');
    const result = run(fix, ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.notEqual(result.status, 0);
    assert.equal(fs.readFileSync(agent, 'utf8'), 'Existing custom agent');
    assert.equal(fs.existsSync(targets.skill), false);
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('rejects an existing unrelated index skill without overwriting it', () => {
  const fix = fixture();
  try {
    const targets = targetPaths(fix, 'copilot', 'project');
    const index = path.join(path.dirname(targets.skill), 'index', 'SKILL.md');
    fs.mkdirSync(path.dirname(index), { recursive: true });
    fs.writeFileSync(index, 'Existing index skill');
    const result = run(fix, ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Existing file differs/);
    assert.equal(fs.readFileSync(index, 'utf8'), 'Existing index skill');
    assert.equal(fs.existsSync(targets.skill), false);
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('adds Codex instructions to the active override without changing AGENTS.md', { skip: process.platform === 'win32' }, () => {
  const fix = fixture();
  try {
    const override = path.join(fix.project, 'AGENTS.override.md');
    const original = path.join(fix.project, 'AGENTS.md');
    fs.writeFileSync(override, 'Override instruction.\n');
    fs.writeFileSync(original, 'Original instruction.\n');
    const result = run(fix, ['--platform', 'codex', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(fs.readFileSync(override, 'utf8'), /development-workflow:start/);
    assert.equal(fs.readFileSync(original, 'utf8'), 'Original instruction.\n');
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

for (const platform of ['claude', 'codex']) {
  test(`rejects invalid ${platform} hook settings before writing`, () => {
    const fix = fixture();
    try {
      const targets = targetPaths(fix, platform, 'project');
      fs.mkdirSync(path.dirname(targets.hook), { recursive: true });
      fs.writeFileSync(targets.hook, '{ invalid json');
      const result = run(fix, ['--platform', platform, '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /not valid JSON/);
      assert.equal(fs.existsSync(targets.skill), false);
      assert.equal(fs.readFileSync(targets.hook, 'utf8'), '{ invalid json');
    } finally {
      fs.rmSync(fix.temp, { recursive: true, force: true });
    }
  });
}

test('does not silently install hooks disabled in Claude settings', () => {
  const fix = fixture();
  try {
    const targets = targetPaths(fix, 'claude', 'project');
    fs.mkdirSync(path.dirname(targets.hook), { recursive: true });
    fs.writeFileSync(targets.hook, '{"disableAllHooks":true}\n');
    const result = run(fix, ['--platform', 'claude', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /hooks are disabled/);
    assert.equal(fs.existsSync(targets.skill), false);
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('refuses symlinked destination components', { skip: process.platform === 'win32' }, () => {
  const fix = fixture();
  try {
    fs.symlinkSync(fix.home, path.join(fix.project, '.github'));
    const result = run(fix, ['--platform', 'copilot', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /symlink/);
    assert.equal(fs.existsSync(path.join(fix.home, 'skills')), false);
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});

test('rejects a symlinked Codex override before reading it', { skip: process.platform === 'win32' }, () => {
  const fix = fixture();
  try {
    const outside = path.join(fix.home, 'instructions');
    fs.writeFileSync(outside, 'Existing instructions');
    fs.symlinkSync(outside, path.join(fix.project, 'AGENTS.override.md'));
    const result = run(fix, ['--platform', 'codex', '--scope', 'project', '--project-root', fix.project, '--approve-hooks', '--approve-mcp', '--approve-betterleaks']);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /symlink/);
    assert.equal(fs.readFileSync(outside, 'utf8'), 'Existing instructions');
  } finally {
    fs.rmSync(fix.temp, { recursive: true, force: true });
  }
});
