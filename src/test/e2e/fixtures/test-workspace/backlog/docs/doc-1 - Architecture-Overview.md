---
id: doc-1
title: Architecture Overview
type: guide
created_date: '2026-12-14T19:59:58Z'
updated_date: '2026-12-14T20:00:11Z'
tags:
  - architecture
  - backend
---
# Architecture Overview

Acme App is a web client talking to one API service, backed by PostgreSQL (see decision-1).

```mermaid
flowchart LR
  Web[Web client] -->|HTTPS| API[API service]
  API --> DB[(PostgreSQL)]
  API --> Mail[Email service]
```

## Components

- **Web client**: the single-page app, including dark mode (TASK-4)
- **API service**: authentication (TASK-2) and the task endpoints
- **Email service**: notifications (TASK-8)

## Deployment

The CI/CD pipeline (TASK-7) builds, tests and deploys every merge to `main`.
