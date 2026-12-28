import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

async function runStart(failCommand = '') {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cvai-start-local-'))
  const bin = path.join(root, 'bin')
  const venv = path.join(root, '.venv', 'bin')
  const trace = path.join(root, 'trace')
  try {
    await mkdir(bin)
    await mkdir(venv, { recursive: true })
    await writeFile(path.join(venv, 'activate'), 'printf "activate\\n" >> "$TEST_TRACE"\nPATH="$TEST_VENV_BIN:$PATH"\nexport PATH\n')
    await writeFile(path.join(venv, 'markitdown'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    for (const command of ['python3', 'pip', 'npm', 'docker']) {
      await writeFile(path.join(bin, command), `#!/bin/sh
printf '%s\\n' '${command} '\"$*\" >> "$TEST_TRACE"
if [ "$FAIL_COMMAND" = '${command}' ]; then exit 17; fi
if [ '${command}' = 'npm' ] && [ "$1" = 'run' ]; then
  if [ "$(command -v markitdown)" != "$TEST_VENV_BIN/markitdown" ]; then exit 18; fi
fi
`, { mode: 0o755 })
    }

    const packageJson = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    const result = spawnSync('/bin/sh', ['-c', packageJson.scripts['start:local']], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
        TEST_TRACE: trace,
        TEST_VENV_BIN: venv,
        FAIL_COMMAND: failCommand
      }
    })
    return { status: result.status, trace: (await readFile(trace, 'utf8')).trim().split('\n') }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('local startup prepares dependencies and runs the app with MarkItDown on PATH', { skip: process.platform === 'win32' }, async () => {
  const result = await runStart()
  assert.equal(result.status, 0)
  assert.deepEqual(result.trace, [
    'python3 -m venv .venv',
    'activate',
    'pip install -r requirements.txt',
    'npm install',
    'docker compose --env-file .env.local up -d --wait',
    'npm run dev'
  ])
})

test('local startup stops if dependency installation fails', { skip: process.platform === 'win32' }, async () => {
  const result = await runStart('pip')
  assert.equal(result.status, 17)
  assert.deepEqual(result.trace, [
    'python3 -m venv .venv',
    'activate',
    'pip install -r requirements.txt'
  ])
})

test('local startup does not launch the app if PostgreSQL fails to start', { skip: process.platform === 'win32' }, async () => {
  const result = await runStart('docker')
  assert.equal(result.status, 17)
  assert.equal(result.trace.at(-1), 'docker compose --env-file .env.local up -d --wait')
  assert.ok(!result.trace.includes('npm run dev'))
})
