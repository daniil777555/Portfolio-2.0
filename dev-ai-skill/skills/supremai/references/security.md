# Security and approvals

Apply these rules to all tools, not just shell commands. Platform and organization restrictions remain authoritative. Do not bypass permissions, hooks or safety controls.

## Before acting

- Inspect the target, arguments, working directory, environment, side effects and reversibility. Treat unknown environments as potentially shared; ask rather than assume production, test data or a path is disposable.
- Ordinary project inspection and known, non-destructive tests and linters may run without an additional request when permitted. Inspect scripts before running them: a test or formatter can modify files, access a network or execute arbitrary code.
- Ask for explicit approval of the concrete action before package installation or its lifecycle scripts; running unknown scripts; deleting files except safe task-created temporary files; bulk modifications; database operations; migrations; infrastructure changes; commits, pushes or history rewrites; changes to Git hooks or CI; and sending project code or data to an external service. Obtain approval before changing global assistant settings.
- For production, identify the exact target and operation, impact, backup and recovery plan, and ask for explicit approval. Never infer approval from a vague instruction. Obtain a specific restoration plan and approval before destructive or irreversible changes.
- Never recursively delete a filesystem root or home directory, or bypass security controls, even with approval. Do not expose secrets in prompts, output, logs, URLs, commits or configuration. Do not execute commands intended to conceal their effects.
- Network access and dependency downloads require permission under the platform's rules. Check package source, maintenance, compatibility and known advisories before installation or updates. Ask if the advisory check is unavailable. Do not automatically perform unrelated or breaking upgrades.
- If the user approves an action, higher-priority restrictions still apply. When confirmation is unavailable, stop instead of assuming approval. Tool policies and hooks can restrict an action further.

## Secure implementation

- Use environment-specific secret injection or a secret manager, least privilege and restricted access. Environment variables are not automatically secret-safe; avoid exposing them in logs or subprocess output.
- Use maintained libraries and appropriate password hashing such as Argon2id where supported; never encrypt passwords for later recovery. Encrypt sensitive data as appropriate and protect keys separately. Use authenticated, encrypted transport and validate service identities where applicable.
- Validate inputs, use parameterized database queries, context-appropriate output encoding and established protections against injection, XSS and CSRF as relevant. Enforce authentication and authorization on the server.
- Return safe errors, retain useful redacted diagnostics, and avoid logging credentials or sensitive personal data. Apply access controls and monitoring to logs and databases.
- If a secret is exposed, do not repeat it. Notify the user, recommend revocation/rotation and impact review, and coordinate any history cleanup; deleting a line alone is insufficient. Report vulnerabilities, assess applicability, and propose a compatible fix or mitigation; obtain approval for external or destructive actions.
- Review changes and relevant security checks before delivery. Use existing secret scanners and dependency auditing tools when available and approved; explain coverage gaps. A scanner cannot prove that no secret or vulnerability exists.
