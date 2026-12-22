---
id: TASK-184.8
title: Respect configured decision statuses and preserve decision provenance
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:21Z'
updated_date: '2026-12-22T16:59:07Z'
field_updated_at:
  status: '2026-12-22T16:59:07.440Z'
  assignee: '2026-12-22T16:50:54.901Z'
  content: '2026-12-22T16:59:07.440Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-lifecycle.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/decision-status.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/decision-source-question.ts
modified_files:
  - e2e/content-detail.spec.ts
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/contentRecords.ts
  - src/core/modernDocuments.ts
  - src/core/types.ts
  - src/providers/ContentDetailProvider.ts
  - src/providers/TasksController.ts
  - src/test/unit/projectFormat.test.ts
  - src/test/unit/webviewMarkdown.test.ts
  - src/webview/components/content-detail/ContentDetail.svelte
  - src/webview/components/decisions/DecisionsList.svelte
  - src/core/modernDecisions.ts
  - src/test/unit/fixtures/decision-2.0.5.md.txt
  - src/test/unit/modernDecisions.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:21Z'
    status: To Do
  - at: '2026-12-22T16:50:54Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T16:59:07Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogParser lowercases decision status into a fixed set. Backlog 2 adds decision_statuses and promotion metadata spanning answers, project decisions and workspace records. Existing decisions can also retain a status that has since been removed.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Read configured spelling and order. Default new decisions to configured proposed or the first entry. Retain unknown stored statuses on unrelated edits and refuse invalid explicit transitions.
- [x] #2 Preserve source_question, answer_promotion, source_project, source_decision, promotion_pending, superseded_by and unknown YAML. Resolve source and successor links only when unambiguous.
- [x] #3 Match upstream section and timestamp rules for existing writes. Keep the 1.x writer and status behavior available.
- [x] #4 Test custom statuses, stale links, pending promotions, marked and unmarked sections and unchanged metadata against both tagged formats.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Read the configured decision statuses in their original order. Match the pinned CLI for explicit changes and retain unknown stored values. Test aliases, provenance, stale sources, successor cycles and record locks. Preserve unedited YAML and 1.x behavior. Verify project-local links in the panel, run full checks, and get independent review.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent re-review verified fixes for status normalization, mixed line endings, local ownership, ordinary notes, numeric successor aliases and case-sensitive question selectors. Local CI passed with 1,495 unit, 321 Playwright, 16 CDP and 4 extension tests. Lint, typecheck, doctor and Showboat passed. The source opens the task. Qualified project links remain readable pending project support.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Follow configured statuses on 2.x decision writes. Preserve unknown states and promotion metadata. Resolve verified local answers and replacement decisions in detail. Keep 1.x parsing and writes. Both 2.x content kinds now use collision-safe title filenames.
<!-- SECTION:FINAL_SUMMARY:END -->
