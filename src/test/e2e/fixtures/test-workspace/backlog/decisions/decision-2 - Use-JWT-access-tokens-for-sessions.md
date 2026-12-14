---
id: decision-2
title: Use JWT access tokens for sessions
date: '2026-12-14T20:00:00Z'
status: proposed
---
## Context

User authentication (TASK-2) needs sessions that survive a page reload (TASK-2.3) and work across API instances.

## Decision

Issue short-lived JWT access tokens with a refresh token in an HTTP-only cookie.

## Consequences

- No server-side session store for access tokens
- Revoking a session waits for the access token to expire
