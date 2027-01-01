#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const toml = require('@iarna/toml');

const packageRoot = path.resolve(__dirname, '..');
const startMarker = '<!-- development-workflow:start -->';
const endMarker = '<!-- development-workflow:end -->';
const betterleaksVersion = '2.0.3';

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--approve-hooks' || arg === '--approve-mcp' || arg === '--approve-betterleaks' || arg === '--dry-run') {
      if (options[arg]) throw new Error(`Duplicate option: ${arg}`);
      options[arg] = true;
    } else if (['--platform', '--scope', '--project-root'].includes(arg)) {
      if (options[arg] || !argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`Expected one value for ${arg}`);
      options[arg] = argv[++i];
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (!['copilot', 'claude', 'codex'].includes(options['--platform'])) throw new Error('Specify --platform copilot, claude, or codex');
  if (!['global', 'project'].includes(options['--scope'])) throw new Error('Specify --scope global or project');
  if (options['--scope'] === 'project' && !options['--project-root']) throw new Error('Project scope requires --project-root');
  if (options['--scope'] === 'global' && options['--project-root']) throw new Error('--project-root is only valid for project scope');
  if (!options['--dry-run'] && !options['--approve-hooks']) throw new Error('Review the package and explicitly pass --approve-hooks before installing executable hooks');
  if (!options['--dry-run'] && !options['--approve-mcp']) throw new Error('Review the Figma and Serena integrations and explicitly pass --approve-mcp');
  if (!options['--dry-run'] && !options['--approve-betterleaks']) throw new Error('Review the Betterleaks download and explicitly pass --approve-betterleaks');
  return options;
}

function ensureDirectory(directory) {
  const resolved = path.resolve(directory);
  if (!fs.statSync(resolved).isDirectory()) throw new Error(`Not a directory: ${resolved}`);
  return fs.realpathSync(resolved);
}

function layout(options) {
  const platform = options['--platform'];
  const global = options['--scope'] === 'global';
  const home = ensureDirectory(os.homedir());
  const root = global ? home : ensureDirectory(options['--project-root']);
  if (!global && (root === home || path.parse(root).root === root)) throw new Error('Project root must not be the home or filesystem root');
  const copilotHome = path.resolve(process.env.COPILOT_HOME || path.join(home, '.copilot'));
  const claudeHome = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'));
  const codexHome = path.resolve(process.env.CODEX_HOME || path.join(home, '.codex'));
  const base = global
    ? { copilot: copilotHome, claude: claudeHome, codex: codexHome }[platform]
    : path.join(root, { copilot: '.github', claude: '.claude', codex: '.codex' }[platform]);
  const skillBase = global && platform === 'codex' ? path.join(home, '.agents') :
    !global && platform === 'codex' ? path.join(root, '.agents') : base;
  const skill = path.join(skillBase, 'skills', 'supremai');
  const settings = platform === 'copilot' ? path.join(base, 'hooks', 'development-workflow.json') :
    path.join(base, platform === 'claude' ? 'settings.json' : 'hooks.json');
  let instructions;
  if (platform === 'claude') {
    instructions = path.join(base, 'rules', 'development-workflow.md');
  } else if (platform === 'copilot') {
    instructions = path.join(base, 'copilot-instructions.md');
  } else {
    const instructionRoot = global ? base : root;
    const override = path.join(instructionRoot, 'AGENTS.override.md');
    const overrideContent = readExisting(override);
    instructions = overrideContent && overrideContent.trim() ? override : path.join(instructionRoot, 'AGENTS.md');
  }
  return { platform, global, root, base, skillBase, skill, settings, instructions, agents: path.join(base, 'agents') };
}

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

function readExisting(file) {
  rejectSymlinks(file);
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function mergeInstructions(existing, body) {
  const text = body.trim();
  if (existing && existing.includes(text)) return existing;
  if (existing && (existing.includes(startMarker) || existing.includes(endMarker))) {
    throw new Error('Existing development-workflow instruction markers conflict; review them manually');
  }
  return `${existing ? `${existing.replace(/\s+$/, '')}\n\n` : ''}${startMarker}\n${text}\n${endMarker}\n`;
}

function codeForHook(config, file, argument) {
  const call = argument ? `.main('${argument}')` : '.main()';
  if (config.global) {
    const encoded = Buffer.from(path.join(config.skill, 'hooks', file)).toString('base64');
    return `require(Buffer.from('${encoded}','base64').toString('utf8'))${call}`;
  }
  const directory = config.platform === 'codex' ? '.agents' : config.platform === 'claude' ? '.claude' : '.github';
  return `const p=require('node:path'),f=require('node:fs');let d=process.cwd(),x;for(;;){x=p.join(d,'${directory}','skills','supremai','hooks','${file}');if(f.existsSync(x))break;const u=p.dirname(d);if(u===d)throw Error('supremai hook not found');d=u}require(x)${call}`;
}

function hookConfig(config) {
  const guard = codeForHook(config, 'guard.js', config.platform);
  const checks = codeForHook(config, 'checks.js');
  if (config.platform === 'copilot') {
    return { version: 1, hooks: {
      preToolUse: [{ type: 'command', command: `node -e "${guard}"` }],
      agentStop: [{ type: 'command', command: `node -e "${checks}"` }],
    } };
  }
  const command = (code) => config.platform === 'claude'
    ? { type: 'command', command: 'node', args: ['-e', code] }
    : { type: 'command', command: `node -e "${code}"` };
  return { hooks: {
    PreToolUse: [{ matcher: config.platform === 'claude' ? 'Bash|PowerShell|Edit|Write|MultiEdit|NotebookEdit' : 'Bash|apply_patch', hooks: [command(guard)] }],
    Stop: [{ hooks: [command(checks)] }],
  } };
}

function mcpServers(config) {
  const file = path.join(config.skill, 'scripts', 'serena-mcp.js');
  let code;
  if (config.global) {
    const encoded = Buffer.from(file).toString('base64');
    code = `require(Buffer.from('${encoded}','base64').toString('utf8')).main('${config.platform}','global')`;
  } else {
    const directory = config.platform === 'codex' ? '.agents' : config.platform === 'claude' ? '.claude' : '.github';
    code = `const p=require('node:path'),f=require('node:fs');let d=process.cwd(),x;for(;;){x=p.join(d,'${directory}','skills','supremai','scripts','serena-mcp.js');if(f.existsSync(x))break;const u=p.dirname(d);if(u===d)throw Error('supremai MCP launcher not found');d=u}require(x).main('${config.platform}','project')`;
  }
  const serena = { command: 'node', args: ['-e', code] };
  const figma = { url: 'https://mcp.figma.com/mcp' };
  if (config.platform !== 'codex') {
    serena.type = 'stdio';
    figma.type = 'http';
    if (config.platform === 'copilot') {
      serena.tools = ['*'];
      figma.tools = ['*'];
    }
  }
  return { figma, serena };
}

function mergeMcpJson(existing, generated) {
  let config;
  try { config = existing ? JSON.parse(existing) : {}; } catch { throw new Error('Existing MCP settings are not valid JSON'); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('MCP settings must be an object');
  if (config.mcpServers === undefined) config.mcpServers = {};
  if (!config.mcpServers || typeof config.mcpServers !== 'object' || Array.isArray(config.mcpServers)) throw new Error('mcpServers must be an object');
  let changed = false;
  for (const [name, server] of Object.entries(generated)) {
    if (config.mcpServers[name] === undefined) {
      config.mcpServers[name] = server;
      changed = true;
    } else if (JSON.stringify(config.mcpServers[name]) !== JSON.stringify(server)) {
      throw new Error(`Existing MCP server "${name}" differs; review it manually`);
    }
  }
  return changed || !existing ? `${JSON.stringify(config, null, 2)}\n` : existing;
}

function mergeMcpToml(existing, generated) {
  let config;
  try { config = toml.parse(existing || ''); } catch { throw new Error('Existing Codex config is not valid TOML'); }
  const servers = config.mcp_servers || {};
  if (typeof servers !== 'object' || Array.isArray(servers)) throw new Error('Codex mcp_servers must be a table');
  let output = existing || '';
  for (const [name, server] of Object.entries(generated)) {
    if (servers[name] !== undefined) {
      if (JSON.stringify(servers[name]) !== JSON.stringify(server)) throw new Error(`Existing MCP server "${name}" differs; review it manually`);
      continue;
    }
    output += `${output && !output.endsWith('\n') ? '\n' : ''}\n[mcp_servers.${name}]\n`;
    for (const [key, value] of Object.entries(server)) output += `${key} = ${JSON.stringify(value)}\n`;
  }
  try { toml.parse(output); } catch { throw new Error('Cannot safely merge Codex MCP configuration'); }
  return output;
}

function prepareSerena(config, preferredUv) {
  const runtime = path.join(config.skill, 'runtime');
  const executable = path.join(runtime, 'bin', process.platform === 'win32' ? 'serena.exe' : 'serena');
  const marker = path.join(runtime, '.serena-2.1.0');
  rejectSymlinks(marker);
  if (fs.existsSync(marker) && fs.existsSync(executable)) {
    const metadata = JSON.parse(fs.readFileSync(marker, 'utf8'));
    if (metadata.version !== '2.1.0' || typeof metadata.uv !== 'string' || !path.isAbsolute(metadata.uv) || !fs.existsSync(metadata.uv)) {
      throw new Error('Serena runtime metadata is invalid or uv is missing');
    }
    return null;
  }
  if (fs.existsSync(marker) || fs.existsSync(path.join(runtime, 'tools')) || fs.existsSync(executable)) {
    throw new Error('Existing Serena runtime is incomplete or unmanaged; review it manually');
  }
  const uvName = process.platform === 'win32' ? 'uv.exe' : 'uv';
  const uv = preferredUv || (process.env.PATH || '').split(path.delimiter).map((dir) => path.resolve(dir || '.', uvName)).find((candidate) => {
    try { fs.accessSync(candidate, fs.constants.X_OK); return true; } catch { return false; }
  });
  if (!uv) throw new Error('uv is not available on PATH; install it from a trusted source before retrying');
  return uv;
}

function installSerena(config, uv) {
  if (!uv) return;
  const runtime = path.join(config.skill, 'runtime');
  const executable = path.join(runtime, 'bin', process.platform === 'win32' ? 'serena.exe' : 'serena');
  const marker = path.join(runtime, '.serena-2.1.0');
  const result = spawnSync(uv, ['tool', 'install', '--python', '3.13', 'serena-agent==2.1.0'], {
    env: { ...process.env, UV_TOOL_DIR: path.join(runtime, 'tools'), UV_TOOL_BIN_DIR: path.join(runtime, 'bin'),
      UV_CACHE_DIR: path.join(runtime, 'cache'), UV_PYTHON_INSTALL_DIR: path.join(runtime, 'python') },
    stdio: 'inherit',
  });
  if (result.error) throw new Error(`Could not run uv: ${result.error.message}`);
  if (result.status !== 0 || !fs.existsSync(executable)) throw new Error(`Serena installation failed (exit ${result.status})`);
  fs.writeFileSync(marker, `${JSON.stringify({ version: '2.1.0', uv })}\n`, { flag: 'wx' });
}

function findExecutable(name) {
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    const candidate = path.resolve(directory || '.', name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'EACCES') throw error;
    }
  }
  return null;
}

function prepareBetterleaks(config) {
  const runtime = path.join(config.skill, 'runtime');
  const binary = path.join(runtime, 'bin', process.platform === 'win32' ? 'betterleaks.exe' : 'betterleaks');
  const marker = path.join(runtime, `.betterleaks-${betterleaksVersion}`);
  rejectSymlinks(marker);
  rejectSymlinks(binary);
  const markerExists = fs.existsSync(marker);
  const binaryExists = fs.existsSync(binary);
  if (markerExists && binaryExists) {
    let metadata;
    try { metadata = JSON.parse(fs.readFileSync(marker, 'utf8')); } catch { throw new Error('Betterleaks runtime metadata is invalid'); }
    if (metadata.version !== betterleaksVersion) throw new Error('Betterleaks runtime metadata has an unexpected version');
    return null;
  }
  if (markerExists || binaryExists) throw new Error('Existing Betterleaks runtime is incomplete or unmanaged; review it manually');
  const go = findExecutable(process.platform === 'win32' ? 'go.exe' : 'go');
  if (!go) throw new Error('Go is not available on PATH; install Go 1.26 or newer from a trusted source before retrying');
  return go;
}

function installBetterleaks(config, go) {
  if (!go) return;
  const runtime = path.join(config.skill, 'runtime');
  const binary = path.join(runtime, 'bin', process.platform === 'win32' ? 'betterleaks.exe' : 'betterleaks');
  const marker = path.join(runtime, `.betterleaks-${betterleaksVersion}`);
  const result = spawnSync(go, ['install', `github.com/betterleaks/betterleaks/v2@v${betterleaksVersion}`], {
    env: { ...process.env, GOBIN: path.join(runtime, 'bin') },
    stdio: 'inherit',
  });
  if (result.error) throw new Error(`Could not run Go: ${result.error.message}`);
  if (result.status !== 0 || !fs.existsSync(binary)) throw new Error(`Betterleaks installation failed (exit ${result.status})`);
  fs.writeFileSync(marker, `${JSON.stringify({ version: betterleaksVersion })}\n`, { flag: 'wx' });
}

function mergeHooks(existing, generated, platform) {
  if (platform === 'copilot') {
    if (existing && JSON.stringify(JSON.parse(existing)) !== JSON.stringify(generated)) throw new Error('Existing Copilot hook file differs; review it manually');
    return existing || `${JSON.stringify(generated, null, 2)}\n`;
  }
  let settings = {};
  if (existing) {
    try {
      settings = JSON.parse(existing);
    } catch {
      throw new Error('Existing hook settings are not valid JSON; review them manually');
    }
  }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('Existing hook settings must be an object');
  if (platform === 'claude' && settings.disableAllHooks === true) throw new Error('Claude hooks are disabled in existing settings; review this setting before installation');
  if (settings.hooks === undefined) settings.hooks = {};
  if (!settings.hooks || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)) throw new Error('Existing hooks must be an object');
  for (const [event, additions] of Object.entries(generated.hooks)) {
    if (settings.hooks[event] === undefined) settings.hooks[event] = [];
    if (!Array.isArray(settings.hooks[event])) throw new Error(`Existing ${event} hooks must be an array`);
    for (const addition of additions) {
      if (!settings.hooks[event].some((item) => JSON.stringify(item) === JSON.stringify(addition))) settings.hooks[event].push(addition);
    }
  }
  const result = `${JSON.stringify(settings, null, 2)}\n`;
  return existing && JSON.stringify(JSON.parse(existing)) === JSON.stringify(settings) ? existing : result;
}

function agentContent(platform, role) {
  const name = `development-${role}`;
  const description = `Handle one bounded ${role} subtask assigned by the controller.`;
  const instructions = 'Work only within the assigned scope. Follow applicable security rules. Report changes, checks, results, risks, and anything not verified.';
  if (platform === 'codex') return `name = "${name}"\ndescription = "${description}"\ndeveloper_instructions = """\n${instructions}\n"""\n`;
  return `---\nname: ${name}\ndescription: ${description}\n${platform === 'claude' ? 'model: inherit\n' : ''}---\n\n${instructions}\n`;
}

function addFile(plan, destination, content, merge) {
  const old = readExisting(destination);
  const next = merge ? merge(old, content) : content;
  if (!merge && old !== null && old !== content) throw new Error(`Existing file differs; will not overwrite: ${destination}`);
  if (old !== next) plan.push({ destination, old, content: next });
}

function buildPlan(options) {
  const config = layout(options);
  const plan = [];
  const addTree = (source, destination) => {
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      const input = path.join(source, entry.name);
      const output = path.join(destination, entry.name);
      if (entry.isDirectory()) addTree(input, output);
      else if (entry.isFile()) addFile(plan, output, fs.readFileSync(input, 'utf8'));
      else throw new Error(`Unsupported package entry: ${input}`);
    }
  };
  addTree(path.join(packageRoot, 'skills', 'supremai'), config.skill);
  addTree(path.join(packageRoot, 'skills', 'index'), path.join(config.skillBase, 'skills', 'index'));
  for (const file of ['guard.js', 'checks.js', 'package.json']) addFile(plan, path.join(config.skill, 'hooks', file), fs.readFileSync(path.join(packageRoot, 'hooks', file), 'utf8'));
  const adapter = { copilot: 'copilot/copilot-instructions.md', claude: 'claude/CLAUDE.md', codex: 'codex/AGENTS.md' }[config.platform];
  addFile(plan, config.instructions, fs.readFileSync(path.join(packageRoot, 'adapters', adapter), 'utf8'), mergeInstructions);
  for (const role of ['backend', 'frontend', 'testing']) {
    const extension = config.platform === 'codex' ? '.toml' : config.platform === 'copilot' ? '.agent.md' : '.md';
    addFile(plan, path.join(config.agents, `development-${role}${extension}`), agentContent(config.platform, role));
  }
  addFile(plan, config.settings, hookConfig(config), (existing, generated) => mergeHooks(existing, generated, config.platform));
  const mcpFile = config.platform === 'codex' ? path.join(config.base, 'config.toml') :
    config.global ? config.platform === 'copilot' ? path.join(config.base, 'mcp-config.json') :
      process.env.CLAUDE_CONFIG_DIR ? path.join(config.base, '.claude.json') : path.join(config.root, '.claude.json') :
      path.join(config.root, '.mcp.json');
  addFile(plan, mcpFile, mcpServers(config), config.platform === 'codex' ? mergeMcpToml : mergeMcpJson);
  return { config, plan };
}

function writePlan(plan) {
  for (const item of plan) {
    rejectSymlinks(item.destination);
    fs.mkdirSync(path.dirname(item.destination), { recursive: true });
    const current = readExisting(item.destination);
    if (current !== item.old) throw new Error(`Destination changed since review: ${item.destination}`);
    if (current === null) {
      fs.writeFileSync(item.destination, item.content, { encoding: 'utf8', flag: 'wx' });
    } else {
      const temporary = `${item.destination}.development-workflow-${process.pid}.tmp`;
      let created = false;
      try {
        fs.writeFileSync(temporary, item.content, { encoding: 'utf8', flag: 'wx', mode: fs.statSync(item.destination).mode });
        created = true;
        if (readExisting(item.destination) !== current) throw new Error(`Destination changed since review: ${item.destination}`);
        fs.renameSync(temporary, item.destination);
      } finally {
        if (created) {
          try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
      }
    }
    console.log(`Wrote ${item.destination}`);
  }
}

function main() {
  try {
    const options = parseArgs(process.argv.slice(2));
    const { config, plan } = buildPlan(options);
    console.log(`${options['--dry-run'] ? 'Preview' : 'Installing'}: ${config.platform}, ${config.global ? 'global' : 'project'}`);
    for (const item of plan) console.log(`${item.old === null ? 'Create' : 'Update'} ${item.destination}`);
    if (options['--dry-run']) return;
    const uv = prepareSerena(config);
    const go = prepareBetterleaks(config);
    writePlan(plan);
    installSerena(config, uv);
    installBetterleaks(config, go);
    console.log('Installation complete. Review platform trust/approval settings and start a new session.');
    console.log(`Betterleaks v${betterleaksVersion} is installed in the skill runtime and used by the commit guard.`);
    console.log('Stop checks are disabled until DEV_WORKFLOW_CHECKS is explicitly configured.');
    console.log('Sign in to Figma when prompted. Initialize each project explicitly with its project-index.js script.');
  } catch (error) {
    console.error(`Installation failed: ${error.message}. Previously written files, if any, were not removed.`);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = {
  layout, mcpServers, mergeMcpJson, mergeMcpToml, addFile, writePlan, readExisting,
  prepareSerena, installSerena,
};
