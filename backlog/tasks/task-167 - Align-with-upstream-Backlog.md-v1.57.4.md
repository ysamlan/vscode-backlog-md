---
id: TASK-167
title: Align with upstream Backlog.md v1.57.4
status: To Do
assignee: []
created_date: '2026-12-13T00:48:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.4
documentation:
  - AGENTS.md
priority: high
type: task
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension reimplements Backlog.md's file format and business rules in `src/core/`, and its last full alignment with upstream (https://github.com/MrLesk/Backlog.md) was at about v1.44.0 (March 2026). Upstream has shipped 13 minor releases since then, through v1.57.4 (2026-11-22): 720 commits. A Dec 2026 review of `v1.44.0..v1.57.4` found three kinds of gaps. Some cause real data corruption or loss when the extension writes files that upstream tools then read. Some are format and rule changes our parser and writer don't understand yet. The rest are new web UI/TUI features we could adopt. The subtasks split this into separate PRs.

Note: the upstream git checkout's `main` is ahead of v1.57.4, and its release tags sit on branches that are not on main. Compare against the `v1.57.4` tag (`git show v1.57.4:<path>`), not main, unless deliberately targeting unreleased behavior.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 All subtasks are Done or explicitly closed as won't-do with a recorded reason
- [ ] #2 The 'Upstream Backlog.md Reference' section of AGENTS.md describes the v1.57.4 format and rules the extension now follows, including the upstream version it was aligned to
<!-- AC:END -->
