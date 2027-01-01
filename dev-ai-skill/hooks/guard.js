'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function commandWords(command) {
  const words = [];
  let word = '';
  let quote = null;
  let started = false;

  for (let i = 0; i < command.length; i += 1) {
    const char = command[i];
    if (quote) {
      if (char === quote) {
        quote = null;
      } else {
        word += char;
      }
      started = true;
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (/\s/.test(char) || ';&|()'.includes(char)) {
      if (started) words.push(word);
      word = '';
      started = false;
      if (!/\s/.test(char)) words.push(char);
    } else if (char === '\\' && i + 1 < command.length && /\s/.test(command[i + 1]) && !/^[a-z]:/i.test(word)) {
      word += command[++i];
      started = true;
    } else {
      word += char;
      started = true;
    }
  }

  if (quote) throw new Error('Unterminated quote in shell command');
  if (started) words.push(word);
  return words;
}

function executableName(word) {
  return path.win32.basename(word).toLowerCase().replace(/\.(exe|cmd|bat)$/i, '');
}

function targetsRootOrHome(words, home) {
  const names = new Set(words.map(executableName));
  if (![...names].some((name) => ['rm', 'remove-item', 'rmdir', 'rd'].includes(name))) return false;

  const recursive = words.some((word) => {
    const lower = word.toLowerCase();
    return lower === '--recursive' || lower === '-recurse' || lower === '/s' ||
      (word.startsWith('-') && !word.startsWith('--') && /[rR]/.test(word.slice(1)));
  });
  if (!recursive) return false;

  const windowsHome = path.win32.normalize(home).toLowerCase().replace(/[\\/]$/, '');
  const unixHome = path.posix.normalize(home);
  return words.some((word) => {
    const lower = word.toLowerCase();
    if (['~', '$home', '${home}', '$env:userprofile', '%userprofile%'].includes(lower)) return true;
    if (word.startsWith('/') && [ '/', unixHome ].includes(path.posix.normalize(word))) return true;
    if (/^[a-z]:[\\/]/i.test(word) || word.startsWith('\\\\')) {
      const normalized = path.win32.normalize(word).toLowerCase();
      const withoutTrailing = normalized.replace(/[\\/]$/, '');
      return normalized === path.win32.parse(normalized).root.toLowerCase() ||
        (windowsHome !== '' && withoutTrailing === windowsHome);
    }
    return false;
  });
}

function needsApproval(words) {
  const lower = words.map((word) => word.toLowerCase());
  const names = new Set(words.map(executableName));
  if (['rm', 'remove-item', 'rmdir', 'rd', 'del', 'erase'].some((name) => names.has(name))) return true;
  if (names.has('git') && ['commit', 'push', 'clean', 'reset'].some((word) => lower.includes(word))) return true;
  if (['npm', 'pnpm', 'yarn', 'pip', 'pip3', 'uv', 'go'].some((name) => names.has(name))) {
    return ['install', 'add', 'update', 'upgrade', 'get'].some((word) => lower.includes(word));
  }
  return ['psql', 'mysql', 'mongosh', 'terraform', 'kubectl'].some((name) => names.has(name));
}

function gitBypass(words) {
  const lower = words.map((word) => word.toLowerCase());
  if (!words.some((word) => executableName(word) === 'git')) return false;
  if (lower.some((word) => word.startsWith('core.hookspath=') || word === 'core.hookspath')) return true;
  if (lower.some((word) => word === '--no-verify' || word === '--no-verify=true' || word === 'husky=0' || word.startsWith('skip='))) return true;
  const commit = lower.indexOf('commit');
  if (commit < 0) return false;
  for (let i = commit + 1; i < words.length; i += 1) {
    if (['-m', '--message', '-F', '--file'].includes(words[i])) {
      i += 1;
    } else if (/^-[a-zA-Z]*n[a-zA-Z]*$/.test(words[i])) {
      return true;
    }
  }
  return false;
}

function isSimpleCommit(words) {
  if (words.length < 2 || executableName(words[0]) !== 'git' || words[1] !== 'commit') return false;
  return words.length === 2 ||
    (words.length === 4 && ['-m', '--message'].includes(words[2])) ||
    (words.length === 3 && words[2].startsWith('--message='));
}

function scanStaged(cwd) {
  const diff = spawnSync('git', [
    'diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '--text',
    '--no-renames', '--src-prefix=a/', '--dst-prefix=b/',
  ], {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (diff.error) {
    const reason = diff.error.code === 'ENOBUFS' ? 'diff exceeds 64 MiB' : diff.error.code || 'execution error';
    return `Could not read the staged Git diff (${reason}). Review the Git error before committing.`;
  }
  if (diff.status !== 0) return `Could not read the staged Git diff (exit ${diff.status}). Review the Git error before committing.`;
  const scannerName = process.platform === 'win32' ? 'betterleaks.exe' : 'betterleaks';
  const bundledScanners = [
    path.join(__dirname, '..', 'runtime', 'bin', scannerName),
    path.join(__dirname, '..', 'skills', 'supremai', 'runtime', 'bin', scannerName),
    path.join(os.homedir(), '.supremai', 'bin', scannerName),
  ];
  const scanner = bundledScanners.find((candidate) => fs.existsSync(candidate)) || 'betterleaks';
  const result = spawnSync(scanner, ['stdin', '--git-diff', '--redact', '--analyze=false', '--validate=false'], {
    cwd,
    input: diff.stdout,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  if (result.error) {
    return `Betterleaks could not be run (${result.error.code || 'execution error'}). Install and configure a trusted version before committing.`;
  }
  if (result.status !== 0) {
    return 'Betterleaks reported findings or failed. Review the staged changes and run a redacted scan before committing.';
  }
  return null;
}

function sensitivePath(file) {
  const normalized = file.replace(/\\/g, '/').toLowerCase();
  const segments = normalized.split('/');
  const name = segments[segments.length - 1];
  if (segments.includes('migrations') || segments.includes('migration')) return true;
  if (segments.some((segment) => ['auth', 'authentication', 'authorization', 'payments', 'billing'].includes(segment))) return true;
  if (segments.includes('.git') && segments.includes('hooks')) return true;
  if (normalized.includes('.github/workflows/') || normalized.includes('.circleci/')) return true;
  if (['.gitlab-ci.yml', 'jenkinsfile', 'azure-pipelines.yml', 'azure-pipelines.yaml'].includes(name)) return true;
  if (/^\.env($|\.(?!example$|sample$|template$))/.test(name) ||
      /\.(pem|p12|pfx|key)$/.test(name) || /^(credentials|secrets?)(\.|$)/.test(name)) return true;
  return /^(eslint|prettier|stylelint|commitlint|oxlint)\.config(\.[\w-]+)*\.(js|mjs|cjs|ts|mts|cts)$/.test(name) ||
    /^\.(eslintrc|prettierrc|stylelintrc|markdownlintrc)(\.|$)/.test(name) ||
    ['biome.json', 'biome.jsonc', 'ruff.toml', '.ruff.toml', 'pyproject.toml', 'tsconfig.json',
      '.eslintignore', '.prettierignore', '.stylelintignore', '.markdownlintignore'].includes(name);
}

function affectedFiles(args, toolName) {
  const name = toolName.toLowerCase();
  if (name === 'apply_patch') {
    if (typeof args.command !== 'string') return [];
    return [...args.command.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)].map((match) => match[1]);
  }
  if (!['edit', 'write', 'multiedit', 'notebookedit', 'create', 'create_file', 'write_file', 'str_replace_editor'].includes(name)) return [];
  const edits = Array.isArray(args.edits) ? args.edits : [];
  return [args, ...edits].flatMap((edit) =>
    ['file_path', 'filePath', 'path', 'file', 'notebook_path']
      .map((key) => edit?.[key]).filter((value) => typeof value === 'string')
  );
}

function decision(event, platform, home = os.homedir(), scanner = scanStaged) {
  const toolName = String(platform === 'copilot' ? (event.toolName ?? '') : (event.tool_name ?? ''));
  const isCopilotPatch = platform === 'copilot' && toolName.toLowerCase() === 'apply_patch';
  let args = platform === 'copilot' ? (event.toolArgs ?? {}) : (event.tool_input ?? {});

  if (typeof args === 'string') {
    if (isCopilotPatch) {
      try {
        const parsed = JSON.parse(args);
        args = typeof parsed === 'string' ? { command: parsed } : parsed;
      } catch {
        args = { command: args };
      }
    } else {
      args = JSON.parse(args);
    }
  }

  if (isCopilotPatch && (!args || typeof args !== 'object' || Array.isArray(args))) {
    args = {};
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new TypeError('tool arguments must be an object');
  }
  const files = affectedFiles(args, toolName);
  let action;
  let reason;
  if (isCopilotPatch && (typeof args.command !== 'string' || files.length === 0)) {
    action = 'ask';
    reason = 'Could not inspect the patch paths. Review the patch before approving it.';
  } else if (files.some(sensitivePath)) {
    action = platform === 'codex' ? 'deny' : 'ask';
    reason = platform === 'codex'
      ? 'Protected file change requires user review; Codex cannot request approval from this hook.'
      : 'Review this protected configuration, migration, CI, hook, or secret-related file change before approving.';
  } else if (toolName.toLowerCase() === 'apply_patch' || typeof args.command !== 'string') {
    return {};
  } else {
    const words = commandWords(args.command);
    const hasGit = words.some((word) => executableName(word) === 'git');
    const hasCommit = hasGit && words.includes('commit');
    if (targetsRootOrHome(words, home)) {
      action = 'deny';
      reason = 'Blocked obvious recursive deletion of the filesystem root or home directory.';
    } else if (gitBypass(words)) {
      action = 'deny';
      reason = 'Blocked a recognizable attempt to bypass Git hooks.';
    } else if (hasCommit) {
      if (!isSimpleCommit(words)) {
        action = 'deny';
        reason = 'Cannot verify the exact staged changes for this commit form. Use a separate simple commit after review.';
      } else {
        const scanError = scanner(typeof event.cwd === 'string' ? event.cwd : process.cwd());
        if (scanError) {
          action = 'deny';
          reason = scanError;
        } else if (platform !== 'codex') {
          action = 'ask';
          reason = 'Staged secret scan passed. Review the commit and its side effects before approving.';
        } else {
          return {};
        }
      }
    } else if (platform !== 'codex' && needsApproval(words)) {
      action = 'ask';
      reason = 'Review the command, target, environment, and side effects before approving.';
    } else {
      return {};
    }
  }
  if (platform === 'copilot') return { permissionDecision: action, permissionDecisionReason: reason };
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: action, permissionDecisionReason: reason } };
}

function main(platform = process.argv[2]) {
  try {
    if (!['copilot', 'claude', 'codex'].includes(platform)) {
      throw new TypeError('expected platform: copilot, claude, or codex');
    }
    const event = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw new TypeError('hook input must be an object');
    }
    process.stdout.write(`${JSON.stringify(decision(event, platform))}\n`);
  } catch (error) {
    process.stderr.write(`Guard input error: ${error.message}\n`);
    process.exitCode = 2;
  }
}

if (require.main === module) main();

module.exports = { decision, main };
