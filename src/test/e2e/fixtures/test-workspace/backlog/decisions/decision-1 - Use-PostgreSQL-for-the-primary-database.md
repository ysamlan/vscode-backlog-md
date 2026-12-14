---
id: decision-1
title: Use PostgreSQL for the primary database
date: '2026-12-14T19:59:58Z'
status: accepted
---
## Context

<!-- SECTION:CONTEXT:BEGIN -->
The app stores users, sessions and tasks, and needs transactions across them. The current database layer (TASK-6) mixes SQLite in development with ad-hoc JSON files.
<!-- SECTION:CONTEXT:END -->

## Decision

<!-- SECTION:DECISION:BEGIN -->
Use PostgreSQL 16 in every environment, accessed through the refactored database layer.
<!-- SECTION:DECISION:END -->

## Consequences

<!-- SECTION:CONSEQUENCES:BEGIN -->
- One engine in development, CI and production
- Migrations run in the CI/CD pipeline (TASK-7)
- Developers need Docker, or a local PostgreSQL, to run the app
<!-- SECTION:CONSEQUENCES:END -->

## Alternatives

<!-- SECTION:ALTERNATIVES:BEGIN -->
- **SQLite everywhere**: simplest, but no concurrent writers
- **MySQL**: no advantage for this team
<!-- SECTION:ALTERNATIVES:END -->

