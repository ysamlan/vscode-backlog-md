<script lang="ts">
  import type { TaskConflict } from '../../lib/types';
  import { vscode } from '../../stores/vscode.svelte';

  let { conflicts }: { conflicts: TaskConflict[] } = $props();
  let count = $derived(conflicts.reduce((sum, group) => sum + group.files.length, 0));
</script>

<details data-testid="task-conflicts">
  <summary>
    <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4m0 4h.01"/></svg>
    Duplicate task IDs in {count} files
  </summary>
  <p>Some tasks may be hidden. Run <code>backlog doctor</code> to review conflicts.</p>
  {#each conflicts as group (group.id)}
    <strong>{group.id}</strong>
    {#each group.files as file (file.path)}
      <button
        title={file.path}
        onclick={() => vscode.postMessage({ type: 'openConflictFile', id: group.id, path: file.path })}
      >{file.label}</button>
    {/each}
  {/each}
</details>

<style>
  details {
    flex: none;
    max-height: 35vh;
    overflow-y: auto;
    padding: 6px 12px;
    border-bottom: 1px solid var(--vscode-panel-border);
    background: var(--vscode-inputValidation-warningBackground);
    font-size: var(--vscode-font-size);
  }
  summary { cursor: pointer; font-weight: 600; }
  svg { display: inline-block; vertical-align: text-bottom; color: var(--vscode-editorWarning-foreground); }
  p { margin: 6px 0; }
  strong { display: block; margin-top: 8px; }
  button {
    display: block;
    max-width: 100%;
    padding: 3px 0;
    text-align: left;
    background: none;
    border: none;
    color: var(--vscode-textLink-foreground);
    cursor: pointer;
    overflow-wrap: anywhere;
    font: inherit;
  }
  button:hover { text-decoration: underline; }
  :is(button, summary):focus-visible { outline: 1px solid var(--vscode-focusBorder); }
</style>
