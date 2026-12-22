---
id: TASK-183
title: >-
  Migrate the extension repository to Backlog.md 2.0.5 and assess extension
  compatibility
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:02:36Z'
updated_date: '2026-12-22T14:15:04Z'
field_updated_at:
  status: '2026-12-22T14:15:04.132Z'
  content: '2026-12-22T14:15:04.132Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/MIGRATING-TO-2.0.md
  - TASK-184
documentation:
  - docs/backlog-2-compatibility.md
modified_files:
  - package.json
  - bun.lock
  - AGENTS.md
  - .mcp.json
  - .codex/config.toml
  - .devcontainer/Dockerfile
  - .vscodeignore
  - CONTRIBUTING.md
  - backlog/config.yml
  - docs/backlog-2-compatibility.md
type: chore
workflow_history:
  - at: '2026-12-22T14:02:36Z'
    status: In Progress
  - at: '2026-12-22T14:13:09Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3]}
  - at: '2026-12-22T14:14:16Z'
    from: Done
    status: In Progress
  - at: '2026-12-22T14:15:04Z'
    from: In Progress
    status: Done
    checked: {ac: [4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The repository still directs agents to the retired MCP server. Use a reproducible local CLI for our own backlog and identify the work required to handle both upstream formats in the extension.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The pinned CLI upgrades the repository without losing existing records and passes doctor.
- [x] #2 Contributors and agents use the local CLI, unrelated MCP settings survive, and the dependency cooldown stays enabled.
- [x] #3 Compare v1.57.4 and v2.0.5 against the extension and record prioritized compatibility and feature work without duplicating the backlog.
- [x] #4 Run the one-week cleanup and verify that only older Done tasks move into completed/ with identical contents and recent work stays on the board.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Rehearse on a copy, compare records and run the pinned CLI upgrade.
2. Switch project setup to the local CLI and verify a frozen install.
3. Compare tagged sources and existing tasks, discuss choices and record the follow-ups.
4. Run the repository checks and recheck project health.

5. Preview last-change dates for Done tasks and verify the resulting file moves against the pre-cleanup commit.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Rehearsed with a disposable copy, then ran the 2.0.5 CLI upgrade and init. Existing instructions were refreshed. CLAUDE.md already imports AGENTS.md. The data version is v2.0.2. Before planning, the migration preserved 111 board tasks, 97 completed and 3 archived, with no record rewrites. A fresh frozen install used the pinned CLI with the seven-day cooldown enabled.

Compared v1.57.4 and v2.0.5 and reproduced archive, completion, field history and Q&A gaps with the current core. Scope agreed with the user is recorded in docs/backlog-2-compatibility.md and TASK-184. Keep data upgrades explicit, switch one project at a time and preserve Groma references without embedding the map. TASK-185 through TASK-190 are deferred. Updated ten existing tasks.

Ran the 2.0.5 interactive cleanup with the one-week option on 2026-12-22. The 80 eligible Done records were last changed before December 15. Verified every move byte-for-byte against f7a68a7 and re-ran the full unit suite, lint and typecheck.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Migrated project tooling and data to the pinned Backlog.md 2.0.5 CLI. All original IDs retained. After planning, 136 board tasks, 97 completed, 3 archived. Doctor clean. 1,306 unit tests passed along with lint, typecheck, depcheck, license and formatting checks. Extension runtime support remains planned under TASK-184.

One-week cleanup moved all 80 eligible tasks to completed/. The board now has 56 tasks including this recent one, with 177 completed and 3 archived. No history or links were lost.
<!-- SECTION:FINAL_SUMMARY:END -->
