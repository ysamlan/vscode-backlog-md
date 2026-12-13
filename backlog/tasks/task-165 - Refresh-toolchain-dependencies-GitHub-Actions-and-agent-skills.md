---
id: TASK-165
title: 'Refresh toolchain: dependencies, GitHub Actions, and agent skills'
status: Done
assignee:
  - '@claude'
created_date: '2026-12-12T22:37:00Z'
updated_date: '2026-12-13T00:48:00Z'
labels: []
dependencies: []
references:
  - https://github.com/ysamlan/vscode-backlog-md/pull/29
  - https://github.com/ysamlan/vscode-backlog-md/pull/37
priority: medium
type: chore
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The project has had no dependency, Actions, or skill maintenance since April 2026 (last release v0.3.9, June 2026). Many npm packages are behind, including several major versions. The pinned GitHub Actions have new majors (checkout v7, cache v6, mise-action v5). The vendored agent-browser skill dates from Feb 2026 while the CLI has moved on. Dependabot PR #29 (esbuild 0.27 -> 0.28.1) fails CI because it updates package.json without bun.lock. This task brings everything current in one PR and supersedes #29.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 All in-range npm dependency updates applied via bun update, with bun.lock regenerated
- [x] #2 esbuild upgraded to 0.28.x so Dependabot PR #29 can be closed as superseded
- [x] #3 Each available major-version npm upgrade is either applied, or deliberately deferred with the reason recorded in the task notes
- [x] #4 GitHub Actions updated to latest SHA-pinned versions via the project's update:actions script (actions-up), and the script's pinned actions-up version bumped
- [x] #5 Vendored agent-browser skill refreshed to match the installed agent-browser CLI version
- [x] #6 bun run test, lint, typecheck, depcheck, licenses:check, build, and test:playwright all pass
- [x] #7 CI passes on the PR
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Branch `chore/toolchain-refresh` off main.
2. `bun update` for in-range updates (bunfig minimumReleaseAge=7d still applies). Add esbuild@^0.28 explicitly (0.x caret won't cross minors).
3. Run unit/lint/typecheck baseline after in-range bump.
4. Try each major one at a time, keep if tests pass, defer with recorded reason otherwise:
   - vite 8 + @sveltejs/vite-plugin-svelte 7 + vitest 5 (coupled)
   - runtime deps: marked 18, mermaid 12, js-yaml 5 (need webview bundle smoke-check + Playwright)
   - jsdom 31, lint-staged 17, release-it 21 + @release-it/keep-a-changelog 8, sharp 0.35
   - typescript 7 (native Go port): likely defer pending typescript-eslint/vite-plugin-svelte support
   - @types/vscode stays pinned to engines.vscode (1.110); @types/node left as-is
5. `bunx actions-up --min-age 7 -y`, bump the pinned actions-up version in `update:actions` script. Review major action changelogs (checkout v7, cache v6, mise-action v5) for breaking input changes.
6. Refresh `.agents/skills/agent-browser` via `skills add vercel-labs/agent-browser` (project scope) to match CLI 0.45; this also creates skills-lock.json so future `skills update` works.
7. Full verification: test, lint, typecheck, depcheck, licenses:check (regenerate ThirdPartyNotices if needed), build, test:playwright.
8. PR; close #29 as superseded.

Post-review additions: pinned tiny-markdown-editor 0.2.28 (+ Playwright regression test) and fixed .vscodeignore exclusions after local Codex review. PR: https://github.com/ysamlan/vscode-backlog-md/pull/37
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Applied: bun update (in-range), esbuild 0.28, Vite 8 + Vitest 5 + vite-plugin-svelte 7 (rollupOptions->rolldownOptions, configs renamed to .mts with import.meta.dirname), marked 18, jsdom 31, lint-staged 17, release-it 21 + keep-a-changelog 8, sharp 0.35, TypeScript 6.0 (explicit compilerOptions.types; e2e tsconfig module Node20 so chai 6 ESM require works). Actions: checkout v7.0.1, cache v6.1.0, mise-action v5.5.0; actions-up pinned v2.1.0. agent-browser skill reinstalled via skills CLI (now a stub that loads guide from installed CLI) + skills-lock.json + update:skills script.

Deferred majors: (1) js-yaml 5 - default schema is now YAML 1.2 CORE: unquoted dates stay strings (our parser normalizes Date objects), load('') throws, and YAML11_SCHEMA over-corrects (yes/n become booleans). Upstream still parses via gray-matter/js-yaml 3, so 4.x keeps parity. (2) mermaid 12 - default look 'neo' + ELK layout change existing diagrams and add a 1.5 MB ELK chunk to the VSIX; pending user decision (could pin look:'classic', layout:'dagre'). (3) TypeScript 7 - typescript-eslint peer range is <6.1. (4) @types/vscode stays pinned to engines.vscode 1.110.

Extra fixes found during verification: VS Code 1.150 renamed macOS binary Contents/MacOS/Electron -> Code, breaking CDP/screenshot launchers on Mac (fixed with findMacAppBinary). dompurify 3.5 split its license into Apache+MPL files; pinned Apache in .generate-license-file.config.json. Prettier 3.10 reformat; AGENTS.md format example wrapped in prettier-ignore.

Verified locally: unit 920/920, Playwright 280/280, e2e 4/4, CDP 12/12, lint, typecheck, depcheck, licenses (after commit), build, format:check.

Rebased onto origin/main after PR #36 (markdown images) merged; lockfile conflicts resolved by keeping this branch's lock (origin only re-synced bun.lock to unchanged package.json), verified with bun install --frozen-lockfile. Full suite re-run green.

Local Codex review round 1: (P2, fixed) tiny-markdown-editor 0.2.35 adds click-to-toggle on `[ ]` markers with no styling in our editor -> silent checkbox flips + saves; pinned exact 0.2.28 and added Playwright regression test (verified it fails on 0.2.35). Adopting the clickable checkbox as a styled control is a separate product decision. (P3, fixed) .vscodeignore still listed old .ts config names; also excluded skills-lock.json and dev-only configs leaking into the VSIX. (P3, declined) TASK-165 timestamps are upstream's new UTC format written by the Backlog MCP tool; task files are MCP-managed, and the parser gap is part of the upstream timestamp-format adoption work.

Security review (/security-review): no findings. Verified lockfile has only registry sources with integrity hashes, action SHAs match tags, marked 18 output identical for ~30 XSS payloads behind sanitizeMarkdownSource.

CI on PR #37: build (22) passed (run 49045770490, 3m16s). Local Codex review round 2 against origin/main: clean.

Decision (user, 2026-12-12): stay on mermaid 11 for now; do not adopt mermaid 12 yet.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Brought dependencies, GitHub Actions, and agent skills current after ~8 months without maintenance; supersedes Dependabot PR #29.

- Deps: broad in-range `bun update`; esbuild 0.28; Vite 8 / Vitest 5 / vite-plugin-svelte 7 (rolldownOptions, configs renamed to `.mts`); TypeScript 6.0 (explicit `types`, e2e tsconfig on `module: Node20`); marked 18, jsdom 31, lint-staged 17, release-it 21, keep-a-changelog 8, sharp 0.35. tiny-markdown-editor pinned at 0.2.28 because 0.2.35 silently toggles checklist markers on click (Playwright regression test added).
- Deferred with reasons recorded: js-yaml 5 (parity with upstream's YAML parsing), mermaid 12 (visual default changes + 1.5 MB; needs product decision), TypeScript 7 (typescript-eslint support).
- Actions: checkout v7.0.1, cache v6.1.0, mise-action v5.5.0 via actions-up v2.1.0.
- Skills: agent-browser reinstalled as upstream's CLI-backed stub, tracked in skills-lock.json, new `update:skills` script; update scripts documented in AGENTS.md.
- Also fixed: macOS VS Code 1.150 binary rename in CDP/screenshot launchers; VSIX exclusions for renamed and dev-only configs; dompurify license pin; Prettier 3.10 formatting.

Verification: unit 937, Playwright 283, e2e 4, CDP 12, lint, typecheck, depcheck, licenses, format, packaging; local Codex review (2 fixed, 1 declined, then clean); security review clean; CI green on PR #37.

Follow-ups (not started, need user decision): mermaid 12 adoption; upstream Backlog.md v1.44→v1.57.4 compatibility work (duplicate task IDs from ignoring archived IDs, list-valued default_assignee, archive semantics, new fields/timestamps, custom priorities/final status); optionally style TinyMDE clickable checkboxes and unpin.
<!-- SECTION:FINAL_SUMMARY:END -->
