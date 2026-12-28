'use strict';

const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

function checkStop(event, rawChecks = process.env.DEV_WORKFLOW_CHECKS) {
  if (!rawChecks || event.stop_hook_active === true || event.stopHookActive === true) return {};
  let checks;
  try {
    checks = JSON.parse(rawChecks);
  } catch {
    return { decision: 'block', reason: 'DEV_WORKFLOW_CHECKS is not valid JSON. Report the configuration error to the user.' };
  }
  if (!Array.isArray(checks) || checks.length === 0 ||
      checks.some((args) => !Array.isArray(args) || args.length === 0 || args.some((arg) => typeof arg !== 'string' || arg.length === 0))) {
    return { decision: 'block', reason: 'DEV_WORKFLOW_CHECKS must be a non-empty array of non-empty command argument arrays. Report the configuration error.' };
  }
  for (let index = 0; index < checks.length; index += 1) {
    const [command, ...args] = checks[index];
    const result = spawnSync(command, args, {
      cwd: typeof event.cwd === 'string' ? event.cwd : process.cwd(),
      stdio: 'ignore',
      shell: false,
    });
    if (result.error || result.status !== 0) {
      return {
        decision: 'block',
        reason: `Configured check ${index + 1} failed or could not start. Diagnose and report the result; do not claim verification succeeded.`,
      };
    }
  }
  return {};
}

function main() {
  try {
    const event = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (!event || typeof event !== 'object' || Array.isArray(event)) throw new TypeError('hook input must be an object');
    process.stdout.write(`${JSON.stringify(checkStop(event))}\n`);
  } catch (error) {
    process.stderr.write(`Check hook error: ${error.message}\n`);
    process.exitCode = 2;
  }
}

if (require.main === module) main();

module.exports = { checkStop, main };
