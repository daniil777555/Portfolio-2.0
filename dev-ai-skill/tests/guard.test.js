'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { decision } = require('../hooks/guard.js');
const { checkStop } = require('../hooks/checks.js');

const guardPath = path.join(__dirname, '..', 'hooks', 'guard.js');
const platforms = ['copilot', 'claude', 'codex'];

function eventFor(platform, command) {
  return platform === 'copilot'
    ? { toolArgs: JSON.stringify({ command }) }
    : { tool_input: { command } };
}

function actionFor(platform, command, home) {
  const result = decision(eventFor(platform, command), platform, home, () => null);
  return (platform === 'copilot' ? result : result.hookSpecificOutput)?.permissionDecision;
}

test('denies obvious recursive deletion of Unix root and home', () => {
  for (const platform of platforms) {
    for (const command of ['rm -rf /', 'rm -rf /; echo done', 'rm -r "$HOME"', 'rm -R "/Users/test user"']) {
      assert.equal(actionFor(platform, command, '/Users/test user'), 'deny', `${platform}: ${command}`);
    }
  }
});

test('denies obvious recursive deletion of Windows drive root and home', () => {
  for (const platform of platforms) {
    for (const command of [
      'Remove-Item -Recurse "C:\\\\"',
      'Remove-Item -Recurse "$env:USERPROFILE"',
      'rmdir /s "C:\\Users\\Test User"',
      'rm -rf "C:\\Users\\Test User"',
    ]) {
      assert.equal(actionFor(platform, command, 'C:\\Users\\Test User'), 'deny', `${platform}: ${command}`);
    }
  }
});

test('leaves unrelated commands to normal permission handling', () => {
  for (const command of ['git status', 'npm test', 'echo hello']) {
    assert.deepEqual(decision(eventFor('claude', command), 'claude'), {});
  }
  assert.deepEqual(decision({ toolArgs: { path: '/' } }, 'copilot'), {});
});

test('requests approval for recognizable commands on Copilot and Claude', () => {
  for (const platform of ['copilot', 'claude']) {
    for (const command of [
      'git push origin main', 'npm install example', 'rm -rf /tmp/task-output',
      'psql example', 'Remove-Item -Recurse C:\\temp', 'git.exe commit -m message',
    ]) {
      assert.equal(actionFor(platform, command, 'C:\\Users\\test'), 'ask', `${platform}: ${command}`);
    }
  }
});

test('defers Codex approval to native permissions', () => {
  assert.deepEqual(decision(eventFor('codex', 'git push'), 'codex'), {});
});

test('denies recognizable Git hook bypasses on every platform', () => {
  for (const platform of platforms) {
    for (const command of ['git commit --no-verify', 'git commit -an', 'git -c core.hooksPath=/tmp push', 'HUSKY=0 git commit']) {
      assert.equal(actionFor(platform, command), 'deny', `${platform}: ${command}`);
    }
  }
});

test('scans a simple staged commit before requesting approval', () => {
  for (const platform of platforms) {
    let scannedCwd;
    const event = { ...eventFor(platform, 'git commit -m "message"'), cwd: '/project' };
    const result = decision(event, platform, '/home/test', (cwd) => {
      scannedCwd = cwd;
      return null;
    });
    assert.equal(scannedCwd, '/project');
    assert.equal((platform === 'copilot' ? result : result.hookSpecificOutput)?.permissionDecision, platform === 'codex' ? undefined : 'ask');
    const failed = decision(event, platform, '/home/test', () => 'Scanner failed');
    assert.equal((platform === 'copilot' ? failed : failed.hookSpecificOutput).permissionDecision, 'deny');
  }
});

function findExecutable(name) {
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.join(directory, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {}
  }
  throw new Error(`Could not find ${name} on PATH`);
}

function createScannerSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'betterleaks guard '));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(repo);
  const git = (args) => {
    const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
  git(['init', '-q']);
  fs.writeFileSync(path.join(repo, 'tracked.txt'), 'STAGED_DIFF_PAYLOAD\n');
  fs.writeFileSync(path.join(repo, '.gitattributes'), '*.bin binary\n');
  fs.writeFileSync(path.join(repo, 'marked.bin'), Buffer.concat([
    Buffer.from('binary staged marker\n'),
    Buffer.from([0, 255, 10]),
  ]));
  git(['add', 'tracked.txt', '.gitattributes', 'marked.bin']);
  fs.writeFileSync(path.join(repo, 'tracked.txt'), 'UNSTAGED_ONLY_PAYLOAD\n');

  const scannerDir = path.join(dir, 'scanner');
  fs.mkdirSync(scannerDir);
  const scanner = path.join(scannerDir, 'betterleaks');
  const log = path.join(dir, 'scanner.json');
  fs.writeFileSync(scanner, [
    '#!/usr/bin/env node',
    "const fs = require('node:fs');",
    'const chunks = [];',
    "process.stdin.on('data', (chunk) => chunks.push(chunk));",
    "process.stdin.on('end', () => {",
    "  fs.writeFileSync(process.env.TEST_SCANNER_LOG, JSON.stringify({",
    '    args: process.argv.slice(2),',
    "    stdin: Buffer.concat(chunks).toString('base64'),",
    '  }));',
    "  process.exit(Number(process.env.TEST_SCANNER_STATUS || '0'));",
    '});',
    '',
  ].join('\n'));
  fs.chmodSync(scanner, 0o755);

  const nodeDir = path.dirname(process.execPath);
  const env = {
    ...process.env,
    PATH: [scannerDir, nodeDir, process.env.PATH || ''].filter(Boolean).join(path.delimiter),
    TEST_SCANNER_LOG: log,
    TEST_SCANNER_STATUS: '0',
  };
  const run = (cwd = repo, childEnv = env) => spawnSync(process.execPath, [guardPath, 'claude'], {
    input: JSON.stringify({ ...eventFor('claude', 'git commit -m message'), cwd }),
    encoding: 'utf8',
    env: childEnv,
  });
  const cleanup = () => fs.rmSync(dir, { recursive: true, force: true });

  return { dir, repo, log, env, run, cleanup };
}

test('commit hook scans only the staged Git diff through Betterleaks stdin', { skip: process.platform === 'win32' }, () => {
  const sandbox = createScannerSandbox();
  try {
    const passed = sandbox.run();
    assert.equal(passed.status, 0, passed.stderr);
    assert.equal(JSON.parse(passed.stdout).hookSpecificOutput.permissionDecision, 'ask');
    const scan = JSON.parse(fs.readFileSync(sandbox.log, 'utf8'));
    assert.deepEqual(scan.args, ['stdin', '--git-diff', '--redact', '--analyze=false', '--validate=false']);
    const diff = Buffer.from(scan.stdin, 'base64').toString('utf8');
    assert.match(diff, /STAGED_DIFF_PAYLOAD/);
    assert.doesNotMatch(diff, /UNSTAGED_ONLY_PAYLOAD/);
    assert.match(diff, /marked\.bin/);
    assert.match(diff, /\+binary staged marker/);
  } finally {
    sandbox.cleanup();
  }
});

test('commit hook denies Betterleaks findings and scanner errors', { skip: process.platform === 'win32' }, () => {
  const sandbox = createScannerSandbox();
  try {
    for (const status of [1, 2]) {
      fs.rmSync(sandbox.log, { force: true });
      const result = sandbox.run(sandbox.repo, { ...sandbox.env, TEST_SCANNER_STATUS: String(status) });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision, 'deny', `scanner status ${status}`);
      assert.ok(fs.existsSync(sandbox.log), `scanner should run for status ${status}`);
    }
  } finally {
    sandbox.cleanup();
  }
});

test('commit hook denies when Betterleaks is missing', { skip: process.platform === 'win32' }, () => {
  const sandbox = createScannerSandbox();
  try {
    const gitOnlyPath = path.join(sandbox.dir, 'git-only');
    fs.mkdirSync(gitOnlyPath);
    fs.symlinkSync(findExecutable('git'), path.join(gitOnlyPath, 'git'));
    const result = sandbox.run(sandbox.repo, {
      ...sandbox.env,
      PATH: [gitOnlyPath, path.dirname(process.execPath)].join(path.delimiter),
    });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(output.hookSpecificOutput.permissionDecisionReason, /Betterleaks could not be run/);
    assert.equal(fs.existsSync(sandbox.log), false);
  } finally {
    sandbox.cleanup();
  }
});

test('commit hook denies when Git cannot read the staged diff', { skip: process.platform === 'win32' }, () => {
  const sandbox = createScannerSandbox();
  try {
    const outsideRepo = path.join(sandbox.dir, 'not-a-repository');
    fs.mkdirSync(outsideRepo);
    const result = sandbox.run(outsideRepo);
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(output.hookSpecificOutput.permissionDecisionReason, /Could not read the staged Git diff/);
    assert.equal(fs.existsSync(sandbox.log), false);
  } finally {
    sandbox.cleanup();
  }
});

test('rejects commit forms where the staged scan could target the wrong content', () => {
  for (const command of ['git add . && git commit -m message', 'git -C other commit -m message', 'git commit -a -m message']) {
    assert.equal(actionFor('claude', command), 'deny', command);
  }
});

test('protects sensitive file edits without treating reads as writes', () => {
  const paths = ['eslint.config.mjs', 'pyproject.toml', '.github/workflows/test.yml', 'db/migrations/001.sql', 'src/auth/session.js', '.env.local', '.git/hooks/pre-commit'];
  for (const platform of ['copilot', 'claude']) {
    for (const file of paths) {
      const event = platform === 'copilot'
        ? { toolName: 'edit', toolArgs: { path: file } }
        : { tool_name: 'Edit', tool_input: { file_path: file } };
      const result = decision(event, platform);
      assert.equal((platform === 'copilot' ? result : result.hookSpecificOutput).permissionDecision, 'ask', `${platform}: ${file}`);
    }
  }
  assert.deepEqual(decision({ tool_name: 'Read', tool_input: { file_path: '.env.local' } }, 'claude'), {});
  assert.deepEqual(decision({ tool_name: 'Edit', tool_input: { file_path: 'src/app.js' } }, 'claude'), {});
  const patch = '*** Begin Patch\n*** Update File: src/app.js\n*** Move to: .github/workflows/test.yml\n*** End Patch';
  const result = decision({ tool_name: 'apply_patch', tool_input: { command: patch } }, 'codex');
  assert.equal(result.hookSpecificOutput.permissionDecision, 'deny');
});

test('handles Copilot apply_patch freeform arguments and asks on uninspectable patches', () => {
  const sensitivePatch = '*** Begin Patch\n*** Update File: src/app.js\n*** Move to: .github/workflows/test.yml\n*** End Patch';
  const safePatch = '*** Begin Patch\n*** Update File: src/app.js\n*** End Patch';
  for (const toolArgs of [
    sensitivePatch,
    JSON.stringify(sensitivePatch),
    { command: sensitivePatch },
  ]) {
    const result = decision({ toolName: 'apply_patch', toolArgs }, 'copilot');
    assert.equal(result.permissionDecision, 'ask');
  }

  const safe = decision({ toolName: 'apply_patch', toolArgs: safePatch }, 'copilot');
  assert.deepEqual(safe, {});

  const uninspectable = decision({ toolName: 'apply_patch', toolArgs: {} }, 'copilot');
  assert.equal(uninspectable.permissionDecision, 'ask');
});

test('runs only explicitly configured checks and prevents continuation loops', () => {
  assert.deepEqual(checkStop({}, ''), {});
  const successful = JSON.stringify([[process.execPath, '-e', 'process.exit(0)']]);
  const failing = JSON.stringify([[process.execPath, '-e', 'process.exit(1)']]);
  assert.deepEqual(checkStop({}, successful), {});
  assert.equal(checkStop({}, failing).decision, 'block');
  assert.deepEqual(checkStop({ stop_hook_active: true }, failing), {});
  assert.equal(checkStop({}, '{').decision, 'block');
});

test('command hook emits each platform decision', () => {
  for (const platform of platforms) {
    const result = spawnSync(process.execPath, [guardPath, platform], {
      input: JSON.stringify(eventFor(platform, 'rm -rf /')),
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal((platform === 'copilot' ? output : output.hookSpecificOutput).permissionDecision, 'deny');
  }
});

test('hook configurations launch the installed guard from a home path with spaces', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'development workflow '));
  try {
    for (const [platform, directory] of [
      ['copilot', '.copilot'], ['claude', '.claude'], ['codex', '.agents'],
    ]) {
      const target = path.join(home, directory, 'skills', 'supremai', 'hooks');
      fs.mkdirSync(target, { recursive: true });
      fs.copyFileSync(guardPath, path.join(target, 'guard.js'));
      fs.copyFileSync(path.join(__dirname, '..', 'hooks', 'checks.js'), path.join(target, 'checks.js'));
      const config = require(`../hooks/${platform}.json`);
      const hook = platform === 'copilot'
        ? config.hooks.preToolUse[0]
        : config.hooks.PreToolUse[0].hooks[0];
      const options = {
        input: JSON.stringify(eventFor(platform, 'rm -rf /')),
        encoding: 'utf8',
        env: { ...process.env, HOME: home, USERPROFILE: home, DEV_WORKFLOW_CHECKS: '' },
      };
      const result = hook.args
        ? spawnSync(hook.command, hook.args, options)
        : spawnSync(hook.command, { ...options, shell: true });
      assert.equal(result.status, 0, `${platform}: ${result.stderr}`);
      const output = JSON.parse(result.stdout);
      assert.equal((platform === 'copilot' ? output : output.hookSpecificOutput).permissionDecision, 'deny');
      const stopHook = platform === 'copilot'
        ? config.hooks.agentStop[0]
        : config.hooks.Stop[0].hooks[0];
      const stopResult = stopHook.args
        ? spawnSync(stopHook.command, stopHook.args, { ...options, input: '{}' })
        : spawnSync(stopHook.command, { ...options, input: '{}', shell: true });
      assert.equal(stopResult.status, 0, `${platform}: ${stopResult.stderr}`);
      assert.deepEqual(JSON.parse(stopResult.stdout), {});
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('malformed input reports an error', () => {
  const result = spawnSync(process.execPath, [guardPath, 'claude'], { input: '{', encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Guard input error/);
});
