'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { markerName, indexedName, runtimeEnvironment } = require('./project-index');

function findProject(scope) {
  if (scope === 'project') return path.resolve(__dirname, '../../../..');
  let current = fs.realpathSync(process.cwd());
  for (;;) {
    if (fs.existsSync(path.join(current, '.serena', markerName))) return current;
    const parent = path.dirname(current);
    if (parent === current) throw new Error('No initialized project found; run the project indexing command first');
    current = parent;
  }
}

function main(platform, scope) {
  try {
    const project = findProject(scope);
    const directory = path.join(project, '.serena');
    if (!fs.existsSync(path.join(directory, markerName)) || !fs.existsSync(path.join(directory, indexedName)) ||
        !fs.existsSync(path.join(directory, 'project.yml'))) {
      throw new Error('Project is not initialized; run the project indexing command first');
    }
    const executable = path.join(__dirname, '..', 'runtime', 'bin', process.platform === 'win32' ? 'serena.exe' : 'serena');
    const context = { copilot: 'vscode', claude: 'claude-code', codex: 'codex' }[platform];
    if (!context) throw new Error('Unsupported client');
    const result = spawnSync(executable, [
      'start-mcp-server', '--context', context, '--agent-interface', 'tools',
      '--add-mode', 'no-onboarding', '--project', project, '--open-web-dashboard', 'false',
    ], { cwd: project, env: runtimeEnvironment(project), stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`Serena MCP exited with status ${result.status}`);
  } catch (error) {
    process.stderr.write(`Serena MCP: ${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { main };
