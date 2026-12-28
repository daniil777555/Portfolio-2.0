# SupremAI development workflow skill

A portable development workflow for GitHub Copilot, Claude Code, and Codex, with backend, frontend and testing agents, safety hooks, Figma MCP, and project-scoped Serena memory and indexing.

After installation, invoke the skill as `/supremai` in supported Copilot or Claude sessions. In Codex, use `$supremai` or select it from `/skills`. To request Serena indexing, invoke the skill with a prompt such as `/supremai index project`; specify the project path if it is ambiguous. Client support and agent compliance can vary.

## Install from a repository link

After publishing this directory, share its GitHub URL with your assistant. Ask it to read [INSTALL.md](INSTALL.md), identify the assistant platform and whether installation is global or project-scoped, review the package, and show the proposed changes before requesting approval. A link by itself is not approval to download dependencies, execute code, or enable hooks.

Example request:

> Review `<repository URL>/tree/<branch>/dev-ai-skill` and install the development workflow for Copilot in my current project, including its agents, hooks, Figma MCP and Serena. Show the planned changes and ask for approval before downloading dependencies or executing the installer.

The installer supports Copilot, Claude Code and Codex, globally or per project. It requires Node.js 18+, npm and uv. It downloads Serena and registers both MCP servers after approval; Figma requires the user's OAuth sign-in, and Serena requires an explicit indexing command for each project.

The installer does not install Betterleaks, enable hook trust, configure models, or set project-specific check commands. An older `development-workflow` installation is not migrated automatically. See [INSTALL.md](INSTALL.md) for commands, privacy and security limitations, and verification.