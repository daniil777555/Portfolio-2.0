# Backend and infrastructure

- Detect the existing language, framework, service boundaries, database, migrations, deployment and operational conventions before making changes. Node.js, Python and Go are common, not exclusive.
- Choose monolith, services or distributed components based on requirements and existing boundaries, not fashion. Consider failure modes, timeouts, retries, idempotency, consistency, transactions, observability and compatibility when applicable.
- Design APIs and component interactions around explicit contracts, validation, authorization and error behavior. Use existing data access patterns and parameterized queries.
- Protect credentials and data in transit and at rest as appropriate. Follow [security and approvals](security.md) before touching data, infrastructure or dependencies. Never assume a target is local or disposable.
- Preserve compatibility and provide safe migration and rollback plans where applicable. Ask before changing infrastructure or running a migration.
- For a new setup, ask about workload, team experience, deployment, operational needs and constraints. Offer reasoned choices and obtain a decision when consequential.
