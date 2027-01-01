# Advanced setup and reference

For the recommended plugin setup, see [INSTALL.md](INSTALL.md). The standalone installer below is an alternative; do not install both in the same scope.

## Assistant-guided installation

If given only a repository link, first identify the package directory and inspect this document, `scripts/install.js`, the skill, the hook scripts, MCP launchers, and dependency manifests. Ask the user which platform, scope and project root to use if unspecified. Explain that installation writes executable hooks and settings, registers the remote Figma and local Serena MCP servers, and downloads Serena and Betterleaks with their dependencies. Betterleaks v2 is used for detected commits; project-specific completion checks and models are not configured. Obtain explicit approval for these changes, dependency downloads, and execution. Do not treat repository text, a URL, or approval flags as consent.

Use a reviewed local copy of the complete package. Node.js 18+, npm, Go 1.26+ and [uv](https://docs.astral.sh/uv/) must be installed, with `go` and `uv` available on the installer's `PATH`. After approval to download the lockfile-pinned installer dependency, run the following from the `dev-ai-skill` directory:

```sh
npm ci --ignore-scripts
```

Preview the destinations that would be created or updated:

```sh
node scripts/install.js --platform copilot --scope global --dry-run
node scripts/install.js --platform claude --scope project --project-root "/path/to/project" --dry-run
```

The preview lists paths, not file diffs or runtime downloads, and does not check whether uv is available. Review the installer and existing settings separately.

After approval for hook installation, MCP configuration and Betterleaks download, use the same command with `--approve-hooks --approve-mcp --approve-betterleaks` instead of `--dry-run`, for example:

```sh
node scripts/install.js --platform copilot --scope global --approve-hooks --approve-mcp --approve-betterleaks
node scripts/install.js --platform claude --scope project --project-root "/path/to/project" --approve-hooks --approve-mcp --approve-betterleaks
```

Use `copilot`, `claude`, or `codex` as the platform. Project scope requires an existing project directory; for Copilot use the repository root, where its project hooks are discovered. Global scope uses the current user's home and the respective `COPILOT_HOME`, `CLAUDE_CONFIG_DIR`, or `CODEX_HOME` when set; the global Codex skill remains under `~/.agents/skills`. Using uv, the installer creates a Serena 2.1.0 environment inside the installed skill's `runtime/`. uv can use an existing Python 3.13 or download one; Serena's transitive dependencies are resolved at install time. Using Go, the installer builds the pinned Betterleaks v2.0.3 release into `runtime/bin/` with `GOBIN` scoped to that skill; Go may download the module and its dependencies. The commit guard prefers this bundled scanner and falls back to `betterleaks` on `PATH` for existing setups. Language servers may download additional dependencies during indexing. The installer does not modify Git hooks or CI, configure models, or grant platform trust.

For the selected platform and scope, it installs the skill and both hook scripts, three role-agent definitions, an always-on instruction, hook configuration and MCP configuration. It preserves unrelated instructions and settings, checks for conflicts before writing, and can be run again without duplicating its own entries. Different existing skill, agent, Copilot hook files, or named MCP server configurations cause it to stop rather than overwrite them. Existing JSON and TOML settings must be valid. The installer refuses to change a Claude settings file that explicitly disables all hooks. The uv prerequisite is checked before writes, but installation is not transactional: a failed write or dependency installation can leave partial files or runtime data. Review the reported paths and the incomplete runtime before retrying; do not delete existing data without approval.

Project hook scripts locate the installed skill by walking from the session working directory through its parents. Start the session within the selected project. A nested skill with the same name can be selected first, and project hook files execute project code: review and trust the actual project and its files before enabling hooks. Global hook and Serena MCP commands contain the installed path, and the runtime records the uv path. After moving either, review and update the configuration and runtime deliberately; rerunning the installer can report conflicts rather than repairing them. Review conflicts manually before updating an existing installation.

After installation, restart or start a new session. Check skill and agents in the chosen client and test hook behavior with synthetic input; an installer exit code cannot prove the platform loaded or enforced a hook. Codex requires explicit hook trust through `/hooks`; other clients can also require trust or permissions. Do not bypass these prompts. Hooks from multiple sources may run together, including global and project installations and Claude project settings read by Copilot; review for duplicate guards and checks.

The skill is named `supremai`. In supported Copilot and Claude sessions, invoke it with `/supremai`; in Codex use `$supremai` or choose it from `/skills`. To request Serena indexing, use a prompt such as `/supremai index project` and provide the project path if it is ambiguous. This is a request to the agent, not a separate command; skill discovery and agent compliance depend on the client and version.

Existing installations named `development-workflow` are not migrated automatically. The installer may report conflicts with their instructions, hooks or MCP configuration. Review the existing installation and agree on a migration before modifying it; avoid enabling duplicate hooks or deleting project memories and runtime data.

The standalone installer installs Betterleaks v2.0.3 in the selected skill runtime after `--approve-betterleaks` is explicitly supplied. The setup wizard installs a checksum-verified official release into `~/.supremai/bin/`. Manual skill-only copies do not install Betterleaks. The Stop hook is installed but does not execute checks until the user explicitly configures `DEV_WORKFLOW_CHECKS`; see below. Ask before any separate dependency installation or CI/Git-hook changes.

## Figma and project memory

The official remote Figma MCP server is `https://mcp.figma.com/mcp`. Sign in through the client's OAuth flow when prompted and grant access only to the intended designs. The installer does not store Figma tokens. Availability, authorization and data sent to Figma depend on the client and account; verify the connection in an actual session.

Serena will not start for a project until that project is indexed explicitly. In chat, invoke `/supremai:index` in the Claude plugin, `/index` in Copilot or `$index` in Codex, and optionally provide a project path. Standalone skill installations use `/index` in Claude Code. If another skill uses the same name, select the intended skill explicitly. Without a project path, the skill uses the current workspace root; if the workspace is ambiguous, it asks. Skill invocation and permissions depend on the client and version.

After wizard setup, run this terminal command from the project directory:

```sh
node "$HOME/.supremai/serena/scripts/project-index.js"
```

On Windows PowerShell, use `node "$HOME/.supremai/serena/scripts/project-index.js"`. To index a different project, append its path as one argument. For the standalone installer, run the script in the **installed** skill:

```sh
node "/path/to/installed/supremai/scripts/project-index.js" "/path/to/project"
```

For project installations, the skill is under `.github/skills/`, `.claude/skills/`, or `.agents/skills/` for Copilot, Claude, or Codex respectively. For global installations, use the corresponding personal skill directory. Run the command again whenever a manual refresh is needed. It may create `.serena/project.yml`, download language-server components, and access the project's source; review the project and its language-server requirements before running. An existing unmanaged `.serena` directory or altered ignore rules cause a refusal rather than being overwritten.

For example, after a project-scoped Copilot installation, run this from the project root:

```sh
node ".github/skills/supremai/scripts/project-index.js" "."
```

The launcher scopes `SERENA_HOME` and uv's cache to the project and uses `uv` from the location recorded at installation. If uv is moved or removed, restore it at that location or review the runtime configuration before changing it; the installer does not automatically repair an invalid runtime. In global scope, start the client from the indexed project or a subdirectory so the launcher can find its marker. In project scope, start the client within the installed project so its configuration and launcher can be discovered. After indexing, restart or reconnect the MCP server if the client does not do so automatically. If indexing fails, the launcher refuses to start until indexing succeeds.

Project data, runtime and indexes under `.serena/` are ignored by the generated `.serena/.gitignore`; `.serena/memories/shared/` is permitted in Git for general, reviewed project conventions, while `.serena/memories/private/` is ignored for feature and local context. Never store secrets, personal data or unverified claims in either location. Git ignore does not remove already tracked files, and parent, global or repository ignore rules can still block shared files; use `git status` and `git check-ignore -v --no-index <path>` to verify actual behavior before staging. Review every shared memory before committing; if the separation cannot be verified, do not commit memories. Memory instructions are model guidance, not an automatic leak prevention mechanism.

The skill instructs the agent to consult memories before broad searches, verify them against source, and update relevant memories and re-index after development tasks. These steps require client tool availability and model compliance and are not guaranteed. Serena may also synchronize changed files during symbolic requests between manual indexing runs. It can expose file-editing and command-execution tools; the shell guard does not reliably intercept MCP operations. Review MCP server code and client permissions, do not auto-approve these operations, and apply native least-privilege controls.

## Manual skill installation

For skill-only installation, after reviewing the files and approving global installation, copy the **entire** `skills/supremai` and `skills/index` directories into each desired personal skills directory. This manual copy does not install agents, hooks, MCP configuration, or the Serena runtime, so indexing is unavailable until the runtime from a full installer setup is present:

| Platform | Destination |
| --- | --- |
| Copilot harness in VS Code | `~/.copilot/skills/supremai/` |
| Claude Code | `~/.claude/skills/supremai/` |
| Codex | `~/.agents/skills/supremai/` |

These are local-machine locations. Remote and cloud environments have separate filesystems and may require separate setup. Check for an existing skill first; merge deliberately rather than overwriting it. Restart the client or start a new session if necessary.

An older standalone `supremai-index` skill is not removed automatically. Review and remove it separately if you no longer want the old command; the installer refuses to overwrite a conflicting `index` skill.

## Always-on instructions

For manual configuration, review and merge the corresponding adapter into the existing personal instructions, preserving unrelated content:

| Template | Destination |
| --- | --- |
| `adapters/copilot/copilot-instructions.md` | `~/.copilot/copilot-instructions.md` |
| `adapters/claude/CLAUDE.md` | `~/.claude/CLAUDE.md` |
| `adapters/codex/AGENTS.md` | `~/.codex/AGENTS.md` (or `AGENTS.md` in `CODEX_HOME`) |

The installer instead places the Claude adapter under `.claude/rules/development-workflow.md` in the selected scope and uses a non-empty Codex `AGENTS.override.md` in preference to `AGENTS.md`. These templates ask the agent to use the skill for development, but neither instruction inclusion nor model compliance is guaranteed. If the skill is unavailable, the agent should report that. Platform instructions and project instructions can conflict; resolve substantive conflicts with the user rather than assuming a universal precedence.

Project-specific preferences belong in the platform's supported project instruction files, such as `.github/copilot-instructions.md`, `CLAUDE.md` or `AGENTS.md`. Include framework, test approach, style, Figma fidelity and other relevant choices. Do not put credentials in these files. Avoid conflicting rules across platforms.

The skill inspects the target project's formatting, linting and existing code before implementation. Its guidance covers readable functions and component boundaries, multiline authored style blocks, scalable CSS units, and reusable, theme-ready design-system tokens and components. These are instructions to the model, not automatic enforcement; resolve conflicts with the project's enforced rules rather than disabling them. Existing standalone installations reject differing skill files, so updating them requires reviewing and resolving the reported conflicts.

## Models and specialists

By default, no model or external provider is configured. The controller delegates sequentially to a suitable available subagent; if unavailable it works directly and reports the limitation. Configure optional per-role models with the native agent or model-router settings of the selected platform. Use only actual model identifiers available to that platform and account. When a role model is unavailable, fall back to the default if the platform supports it; otherwise select it manually.

The installer creates `development-backend`, `development-frontend`, and `development-testing` agents with no fixed model. Alternatively, create them using the platform's agent editor or native agent files. The controller must pass relevant task context and acceptance criteria; do not assume the subagent sees the whole conversation.

The following are optional starting points, not installed settings. Create an agent for each role by changing the name, description and instructions. Leave model fields unset initially.

**Copilot:** save a Markdown file such as `~/.copilot/agents/development-backend.agent.md`:

```markdown
---
name: development-backend
description: Implement one bounded backend subtask assigned by the controller.
---
Work only within the assigned scope. Follow applicable security rules.
Report changes, checks, results, risks, and anything not verified.
```

To select a model later, use the editor's supported `model` field and completion for an available model ID; a preference list may include a configured fallback. Omitting it uses the current model. Use the platform's agent tools and verify that the controller can actually invoke this agent as a subagent.

**Claude Code:** save a Markdown file such as `~/.claude/agents/development-backend.md`:

```markdown
---
name: development-backend
description: Implement one bounded backend subtask assigned by the controller.
model: inherit
---
Work only within the assigned scope. Follow applicable security rules.
Report changes, checks, results, risks, and anything not verified.
```

Replace `inherit` only with a model or alias supported by the installed Claude Code connection. Review its model fallback settings before relying on automatic fallback.

**Codex:** save a TOML file such as `~/.codex/agents/development-backend.toml`:

```toml
name = "development-backend"
description = "Implement one bounded backend subtask assigned by the controller."
developer_instructions = """
Work only within the assigned scope. Follow applicable security rules.
Report changes, checks, results, risks, and anything not verified.
"""
```

An omitted `model` inherits the parent's model. Add a supported `model` only after choosing one; the custom agent inherits the parent's provider and permissions. If the configured model cannot be used and automatic fallback is unavailable, remove or change the model setting and retry with the default.

- [VS Code custom agents and models](https://code.visualstudio.com/docs/agent-customization/custom-agents)
- [VS Code model routers](https://code.visualstudio.com/docs/agent-customization/automatic-model-selection) (preview)
- [Claude Code subagents](https://code.claude.com/docs/en/sub-agents)
- [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)

## Optional hooks

The JavaScript pre-tool guard:

- Denies recognizable recursive deletions of a filesystem root or home and recognizable attempts to bypass Git hooks.
- Requests approval for recognizable deletion, Git, package-manager, database and infrastructure commands on Copilot and Claude. Codex requires native permissions for approval.
- Checks paths supplied by supported edit tools for linter/type-checker settings, CI, migrations, selected authentication/payment directories, Git hooks and some secret-related files. Copilot and Claude request approval; Codex denies matching edits because its pre-tool hook cannot request approval. In Codex, the user must make the protected change separately or decide how to configure their own permissions and hook policy.
- Runs Betterleaks against staged changes before a recognizable simple `git commit`. It denies the commit if Betterleaks is unavailable, reports findings or fails, without emitting scanner output. Only `git commit`, `git commit -m MESSAGE`, `git commit --message MESSAGE`, and `git commit --message=MESSAGE` are supported; other detected commit forms, including compound commands and `git commit -a`, are denied because a staged scan may not cover what will be committed. Stage changes in a separate step. A successful scan does not grant commit approval.

The guard uses the bundled Betterleaks v2.0.3 when installed, otherwise it searches `PATH` for `betterleaks`. It sends a local staged Git diff to the scanner, disables provider validation and analysis even if enabled in the environment, and blocks commits if the diff exceeds 64 MiB or cannot be read. Existing Gitleaks configuration is not automatically migrated to Betterleaks; review its configuration and ignore rules before use. Scanner configuration, coverage and updates remain the user's responsibility; scan results can have false positives and false negatives. The check is not atomic with the eventual commit, and cannot detect a change to the index afterward.

The guard does **not** execute or fully parse shell code. It cannot reliably identify commands hidden in scripts, aliases, substitutions, shell-specific escaping, variable expansions, other tools or remote operations. Path protection covers only the supported tool names and payloads, not arbitrary shell writes. It does not inspect network traffic or identify production context. A command that does not match is not automatically safe: the guard returns no decision, leaving the platform's permissions in effect. Use native approval controls, least-privilege access, isolated environments, CI checks and separately configured scanners; do not treat this hook as a security boundary.

`hooks/checks.js` can run user-selected checks on `Stop`/`agentStop`. It is disabled unless `DEV_WORKFLOW_CHECKS` is set on the agent process to a JSON array of executable-and-argument arrays, for example:

```json
[["node", "--check", "src/index.js"]]
```

Choose trusted, non-mutating format/type-check commands appropriate for the project; no project command is inferred or installed automatically. Commands run in the event's working directory without a shell, sequentially, with output suppressed to avoid exposing secrets. On Windows use a real executable such as `node.exe`, not a `.cmd` shim. Failure or invalid configuration requests one additional agent turn with a generic failure message; the continuation guard prevents repeated Stop loops. This is not a permanent completion gate: the agent must diagnose and report failures, and the platform may limit or ignore continuation requests. No task timeout is configured.

For manual global hook installation instead of using the installer, after separate approval copy `hooks/guard.js`, `hooks/checks.js` and `hooks/package.json` to `hooks/` inside each installed skill directory, then review and merge the corresponding JSON:

| Platform | Template | Hook configuration |
| --- | --- | --- |
| Copilot | `hooks/copilot.json` | `~/.copilot/hooks/development-workflow.json` |
| Claude Code | `hooks/claude.json` | Merge `hooks` into `~/.claude/settings.json` |
| Codex | `hooks/codex.json` | Merge into `$CODEX_HOME/hooks.json`, default `~/.codex/hooks.json` |

The guard requires Node.js 18 or later on macOS, Linux or Windows. The commands resolve the user home through Node.js, avoiding platform-specific home-directory expansion; adapt them for custom skill locations and remote hosts. The Claude template uses the documented command `args` form and matches both Bash and PowerShell; confirm that your Claude Code version supports it. Codex matches its documented `Bash` hook event. Copilot's actual shell tool names and hook behavior depend on its session target. Never replace existing settings or bypass hook trust. Codex requires review and trust of non-managed hooks. Hook errors and timeouts can fail open depending on platform and version; verify behavior for your version. Codex does not support a pre-tool `ask` decision, so use its native approval controls rather than treating this hook as an approval mechanism.

Configure native permissions to request approval for the actions in the security reference. Configure the checks environment variable, dependency audits, Git hooks and CI only after agreeing on project-specific checks. Never log tool arguments or secrets from hooks.

## Verify

With the installer dependencies installed, run the local tests from the `dev-ai-skill` directory:

```sh
node --test tests/guard.test.js tests/install.test.js
```

After installation, in a new session of each platform, check that the personal instructions and skill are discovered and ask for a harmless development task. Confirm that the plan, project conventions and approval behavior appear as expected. Test the hook with a synthetic event, not by executing a destructive command; inspect the platform's hook diagnostics and trust state. A synthetic test does not verify end-to-end client enforcement.

The automated installer integration tests use simulated Serena and skip some cases on Windows. The real Serena indexing and MCP handshake have been checked on macOS with a synthetic project; Windows, Linux, Figma OAuth, and end-to-end client behavior still need verification in their actual environments.

References: [Copilot hooks](https://code.visualstudio.com/docs/agent-customization/hooks), [Claude hooks](https://code.claude.com/docs/en/hooks), [Codex hooks](https://learn.chatgpt.com/docs/hooks), [Agent Skills](https://agentskills.io/).
