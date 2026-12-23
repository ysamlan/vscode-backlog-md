---
id: TASK-193
title: >-
  Adopt the official Svelte plugins for Claude Code and Codex and check webviews
  in CI
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T18:39:03Z'
updated_date: '2026-12-22T19:29:17Z'
field_updated_at:
  status: '2026-12-22T19:29:17.153Z'
  assignee: '2026-12-22T19:14:17.383Z'
  content: '2026-12-22T19:29:17.153Z'
labels: []
dependencies: []
references:
  - https://svelte.dev/docs/ai/claude-plugin
  - https://svelte.dev/docs/ai/codex-plugin
  - https://svelte.dev/docs/ai/skills
  - https://svelte.dev/docs/ai/subagent
  - https://svelte.dev/docs/cli/sv-check
modified_files:
  - .claude/settings.json
  - .codex/agents/svelte-file-editor.toml
  - .codex/config.toml
  - .mcp.json
  - AGENTS.md
  - bun.lock
  - CONTRIBUTING.md
  - e2e/task-detail.spec.ts
  - package.json
  - src/core/recordBacklinks.ts
  - src/core/recordLinks.ts
  - src/core/recordLinkTypes.ts
  - src/providers/ContentDetailProvider.ts
  - src/webview/components/content-detail/ContentDetail.svelte
  - src/webview/components/kanban/KanbanBoard.svelte
  - src/webview/components/list/ListView.svelte
  - src/webview/components/shared/MarkdownEditor.svelte
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/components/tasks/Tasks.svelte
  - src/webview/lib/questionMarkdown.ts
  - src/webview/lib/types.ts
priority: medium
type: chore
workflow_history:
  - at: '2026-12-22T18:39:03Z'
    status: To Do
  - at: '2026-12-22T19:14:17Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T19:29:17Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4, 5, 6]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Pick this up with the next Svelte webview change. The repo configures the hosted Svelte MCP server in .mcp.json and .codex/config.toml. The committed .claude/settings.json already enables svelte@svelte. Verify which plugin and server actually load before changing registrations. The official Svelte plugins bundle a local server, skills and a file editor agent. Prefer the official plugins for both clients and keep setup simple for contributors. The current typecheck runs tsc against tsconfig.json, which excludes src/webview. The existing tsconfig.webview.json provides a starting point for checking components independently of agent tooling.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Document and verify the sveltejs/ai-tools plugin workflow in both Claude Code and Codex CLI. Check how each client installs, updates and removes the plugin. Keep installations opt-in.
- [x] #2 Confirm each client can discover the svelte-code-writer and svelte-core-bestpractices skills and use the svelte-file-editor agent for a .svelte component and a .svelte.ts module. Verify documentation lookup and autofixer feedback on a representative edit.
- [x] #3 Update shared agent guidance and project configuration so each client loads one Svelte MCP server. Document a working fallback for contributors without plugins and preserve unrelated MCP settings.
- [x] #4 Use a project-local svelte-check with tsconfig.webview.json. Address existing diagnostics and include the webview check in local typechecking and GitHub CI alongside the extension checks. CI must run without a plugin or agent.
- [x] #5 Demonstrate that a deliberate component prop type error fails the check. Remove the error, rerun the complete suite and document the commands and results.
- [x] #6 Use the public TinyMDE edit API for Markdown checklist continuation. Verify the paused autosave includes the displayed marker and the empty-item exit preserves the intended text.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Verify the official Svelte plugins with temporary Claude and Codex profiles. Remove duplicate project registration, document explicit installation and fallback, and wire svelte-check into the existing typecheck. Validate with a deliberately broken prop, resolve real diagnostics, run all checks and independent review, and open the PR.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Tested svelte@svelte 1.0.11 in disposable Claude Code 2.1.355 and Codex CLI 0.179.0 profiles. Verified install, refresh, removal, both skills and one local server per client. A loopback inventory test confirmed Claude activated svelte:svelte-file-editor and Codex offered svelte-file-editor with the project TOML. No live model or personal profile was used. Both plugins' stdio servers and the CLI fallback returned $state documentation, flagged non_reactive_update in Counter.svelte and state_invalid_export in counter.svelte.ts, then returned clean results after correction.

The initial webview check reported 103 errors. With a temporary <FeedbackMark task="wrong type" /> component, bun run typecheck failed with a string-to-Task diagnostic and exit code 1. Removed the fixture. The new Playwright assertion caught the old partial save and passed after the public edit fix. bun run ci passed locally with 1,577 unit tests (one platform skip), 336 Playwright, 20 CDP and four VS Code smoke tests. Reran bun run test && bun run lint && bun run typecheck and bun run backlog doctor successfully. Webviews have zero errors and warnings. Independent review caught the Codex exec flag syntax and confirmed the corrected instructions.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The shared typecheck now runs the local Svelte checker using the browser config. Isolated record link types from Node readers, fixed component typing and used TinyMDE's public edit API so a paused checklist save includes the marker. Removed the two project Svelte server registrations and the Claude plugin default. Documented plugin setup and fallback and added a Codex editor role.
<!-- SECTION:FINAL_SUMMARY:END -->
