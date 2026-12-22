---
id: TASK-166
title: 'Follow-up fixes for Markdown image rendering in webviews (PR #36)'
status: Done
assignee: []
created_date: '2026-12-12T22:42:00Z'
updated_date: '2026-12-12T22:45:00Z'
labels:
  - bug
  - ui
dependencies: []
references:
  - https://github.com/ysamlan/vscode-backlog-md/pull/36
modified_files:
  - src/providers/webviewMarkdown.ts
  - src/providers/BaseViewProvider.ts
  - src/providers/ContentDetailProvider.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TaskPreviewViewProvider.ts
  - src/test/mocks/vscode.ts
  - src/test/unit/webviewMarkdown.test.ts
  - src/test/unit/TaskDetailProvider.test.ts
  - src/test/unit/TaskPreviewViewProvider.test.ts
  - README.md
priority: medium
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
PR #36 (external contribution from @zguillen) renders Markdown images in the task detail, task preview, document and decision webviews. Review found two problems to fix on the PR branch before merge:

1. createMarkdownRenderer rewrote webview.options (localResourceRoots) on every render. VS Code reloads the webview iframe whenever its options change, so the first render flashed the panel, and a workspace-folder change could reload the task editor mid-edit.
2. Image paths starting with `/` resolved from the filesystem root, and upstream Backlog.md's `assets/` convention (backlog/assets, written by upstream as `assets/name.png` and served at `/assets/...`) was not honored.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Webview resource roots (extension + workspace folders) are set once when the panel/view is created; rendering Markdown never changes webview.options
- [x] #2 `assets/...`, `./assets/...` and `/assets/...` image paths resolve to <backlog root>/assets, matching upstream Backlog.md
- [x] #3 Other image paths starting with `/` resolve from the workspace folder containing the Markdown file
- [x] #4 Unit tests cover resource roots at panel creation and the new path resolution rules
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
The review also flagged that large images overflow the panel. It was a false positive: styles.css imports Tailwind, whose preflight already sets `img, video { max-width: 100%; height: auto }` in @layer base, and nothing overrides it. No CSS change was made.

Resource roots are fixed at creation time. A workspace folder added while a panel is open only takes effect for panels opened afterwards, because updating options would reload the webview.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Follow-up fixes pushed to PR #36:

- Webview resource roots (extension + workspace folders) are now set once, when the task detail panel, content detail panel or preview view is created (`getWebviewResourceRoots`). `createMarkdownRenderer` no longer rewrites `webview.options` on each render, which had made VS Code reload the webview.
- Image paths follow upstream Backlog.md: `assets/…`, `./assets/…` and `/assets/…` resolve to `<backlog root>/assets/`. Other paths starting with `/` resolve from the workspace folder holding the file (as on GitHub and in VS Code's Markdown preview). If no folder holds the file, they fall back to the filesystem path. `file://` URLs still work for absolute paths.
- README describes the path rules.
- Tests: unit tests for the resolution rules and for roots set at panel/view creation, plus checks that rendering leaves options alone. Full suite (937), lint, typecheck and the PR's Playwright image test pass.
<!-- SECTION:FINAL_SUMMARY:END -->
