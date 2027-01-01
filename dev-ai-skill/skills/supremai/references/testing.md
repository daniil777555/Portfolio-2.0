# Testing

- Infer the existing runner, fixtures, CI setup and test conventions. Default to implementation followed by tests; use TDD or BDD only when explicitly selected by the user or project instructions.
- Select unit and end-to-end tests according to risk and acceptance criteria; neither category is automatically mandatory for every change. Cover meaningful behavior and edge cases, not implementation details.
- In TDD, write a focused failing test first, confirm the failure is relevant, implement, and rerun. In BDD, clarify examples and use the project's existing scenario conventions.
- Run focused checks first, then broader checks when warranted. Distinguish failures introduced by the task from existing failures. Report commands, outcomes and unavailable environments; never claim an unrun test passed.
- Ask before installing packages, modifying CI, accessing shared databases or changing external services. Use isolated test data and clean up only resources created for the task when safe.
