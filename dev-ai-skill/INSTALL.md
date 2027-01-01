# Install SupremAI

## Requirements

- Node.js 18 or newer, npm, `curl` and `tar` on `PATH`; Git is needed to clone the repository.
- The selected client: Claude Code, Codex, GitHub Copilot CLI or VS Code with Copilot.
- Internet access for the installation downloads. Supported systems are macOS, Linux and Windows on x64 or arm64.

## 1. Get the package

Clone the repository or use an existing checkout, then enter the plugin directory:

```sh
git clone https://github.com/daniil777555/Portfolio-2.0.git
cd Portfolio-2.0/dev-ai-skill
```

Review the package before running the wizard. Native plugin installation alone does not run it or install the external dependencies. The marketplace manifests are inside `dev-ai-skill/`; installing directly from the repository root as a remote marketplace requires publishing this directory separately or adding a marketplace at the root.

## 2. Run setup

```sh
node scripts/setup.js
```

Choose the client, `global` or `project` scope, and whether to connect Figma MCP. For project scope, provide the project root. Starting setup authorizes downloads and configuration changes:

- Serena 2.1.0 and Betterleaks 2.0.3 are installed automatically in `~/.supremai/`; Figma is configured only if selected.
- A compatible `uv` is reused or installed privately; Python and other dependencies may also be downloaded. The wizard can run `npm ci --ignore-scripts` for its installer dependency.
- Claude Code and global Copilot CLI plugins are installed or updated by the wizard. For Codex, VS Code and project-scoped Copilot, complete the manual action it prints.

If Figma is selected, sign in through the client when prompted. Choosing `no` does not remove existing Figma configuration.

## 3. Finish client setup

- **Claude Code / global Copilot CLI:** the wizard performs the plugin step.
- **Codex:** run the `codex plugin marketplace add` command printed by the wizard, then install and enable SupremAI in the Plugins UI.
- **Copilot in VS Code:** run **Chat: Install Plugin from Source** and select the `dev-ai-skill` directory. Project-scoped Copilot CLI setup also requires this workspace plugin step.

Start a new session and review any plugin hook and MCP trust prompts. In Codex, review hook trust through `/hooks`. Hook availability depends on the client and version; plugin installation does not grant trust automatically.

## 4. Index your project

Run the command printed by setup from the project root, or pass a project path:

```sh
node "$HOME/.supremai/serena/scripts/project-index.js" "/path/to/project"
```

Indexing reads project files, writes under `.serena/`, and may download language-server components. It refuses to overwrite an unmanaged `.serena` directory. Restart or reconnect the client afterward. Once the plugin is available, the chat commands are `/supremai:index` in Claude Code, `/index` in Copilot and `$index` in Codex.

## Update and troubleshooting

Update the checkout and rerun the wizard to refresh managed launchers. For VS Code, also run **Chat: Update Plugins**; for Codex, run `codex plugin marketplace upgrade supremai` and start a new session. The wizard reports conflicts instead of overwriting unmanaged files. If setup fails, completed steps are not rolled back; review its output before retrying.

Do not combine a standalone installation and plugin in the same scope: duplicate hooks may run. Hooks provide limited checks, not a security boundary; the optional completion checks are disabled until configured. Client trust and actual behavior must be verified in the target environment.

For the standalone installer, detailed hook behavior, configuration and limitations, see [advanced setup](ADVANCED.md).
