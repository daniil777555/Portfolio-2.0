---
name: index
description: Initialize or refresh Serena indexing for a specified project or the current workspace.
disable-model-invocation: true
---

# Index a project

Run this workflow only when the user explicitly requests project indexing.

1. Use the project path supplied by the user, or the current workspace root if none was supplied. If the intended workspace is ambiguous, ask which project to index. Do not select another project or the home or filesystem root.
2. Locate `scripts/project-index.js` in the sibling `supremai` skill directory belonging to this installation. Run it with Node.js and the absolute project root as its single argument. If the skill or Serena runtime is unavailable, explain how to run SupremAI setup; do not install dependencies without approval.
3. Indexing reads the project, writes under its `.serena` directory and may download language-server components. Explain these effects and obtain any required permissions before running; do not overwrite an unmanaged `.serena` directory or bypass the indexer's safety checks.
4. Report the command result and any failure. On a successful initial index, create concise, evidence-backed project memories using the `supremai` skill's project memory and privacy rules, if Serena tools are available. Never claim that indexing or memory creation succeeded if it did not.
