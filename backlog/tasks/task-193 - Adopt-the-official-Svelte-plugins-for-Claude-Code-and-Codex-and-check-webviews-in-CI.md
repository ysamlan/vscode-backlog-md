---
id: TASK-193
title: >-
  Adopt the official Svelte plugins for Claude Code and Codex and check webviews
  in CI
status: To Do
assignee: []
created_date: '2026-12-22T18:39:03Z'
updated_date: '2026-12-22T18:39:48Z'
field_updated_at:
  content: '2026-12-22T18:39:48.261Z'
labels: []
dependencies: []
references:
  - https://svelte.dev/docs/ai/claude-plugin
  - https://svelte.dev/docs/ai/codex-plugin
  - https://svelte.dev/docs/ai/skills
  - https://svelte.dev/docs/ai/subagent
  - https://svelte.dev/docs/cli/sv-check
priority: medium
type: chore
workflow_history:
  - at: '2026-12-22T18:39:03Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Pick this up with the next Svelte webview change. The repo configures the hosted Svelte MCP server in .mcp.json and .codex/config.toml. The committed .claude/settings.json already enables svelte@svelte. Verify which plugin and server actually load before changing registrations. The official Svelte plugins bundle a local server, skills and a file editor agent. Prefer the official plugins for both clients and keep setup simple for contributors. The current typecheck runs tsc against tsconfig.json, which excludes src/webview. The existing tsconfig.webview.json provides a starting point for checking components independently of agent tooling.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Document and verify the sveltejs/ai-tools plugin workflow in both Claude Code and Codex CLI. Check how each client installs, updates and removes the plugin. Keep installations opt-in.
- [ ] #2 Confirm each client can discover the svelte-code-writer and svelte-core-bestpractices skills and use the svelte-file-editor agent for a .svelte component and a .svelte.ts module. Verify documentation lookup and autofixer feedback on a representative edit.
- [ ] #3 Update shared agent guidance and project configuration so each client loads one Svelte MCP server. Document a working fallback for contributors without plugins and preserve unrelated MCP settings.
- [ ] #4 Use a project-local svelte-check with tsconfig.webview.json. Address existing diagnostics and include the webview check in local typechecking and GitHub CI alongside the extension checks. CI must run without a plugin or agent.
- [ ] #5 Demonstrate that a deliberate component prop type error fails the check. Remove the error, rerun the complete suite and document the commands and results.
<!-- AC:END -->
