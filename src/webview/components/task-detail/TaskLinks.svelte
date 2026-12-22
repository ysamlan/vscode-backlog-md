<script lang="ts">
  import type { TaskDetailData } from '../../lib/types';
  import { vscode } from '../../stores/vscode.svelte';

  let { taskId, links }: { taskId: string; links: NonNullable<TaskDetailData['recordLinks']> } =
    $props();

  function open(field: string, index: number, successor = false) {
    vscode.postMessage({
      type: 'openTaskLink',
      taskId,
      version: links.version,
      field,
      index,
      successor,
    });
  }
  function change(value: string | number) {
    if (!links.writable || value === '') return;
    vscode.postMessage({
      type: 'changeDecision',
      taskId,
      version: links.version,
      ...(typeof value === 'string' ? { value } : { index: value }),
    });
  }
</script>

{#each links.groups as group (group.field)}
  <section class="records" aria-label={group.label} data-testid={'links-'+group.field}>
    <h3>{group.label}</h3>
    {#each group.items as item, index (index)}
      <div class="entry">
        {#if item.target}
          <button class="link" onclick={()=>open(group.field,index)} title={item.value}>
            {item.value}{item.target.title?' · '+item.target.title:''}
          </button>
          {#if item.target.status}<span>{item.target.status}</span>{/if}
          {#if item.target.archived}<span>Archived</span>{/if}
          {#if item.target.supersededBy}
            <span>Superseded by {item.target.supersededBy}</span>
          {/if}
          {#if item.successor}
            <button class="link" onclick={()=>open(group.field,index,true)}>Current decision · {item.successor.id} · {item.successor.title}</button>
          {/if}
        {:else}
          <span>{item.value}</span>
          {#if group.field==='decisions'}<span>Unavailable</span>{/if}
        {/if}
        {#if group.field==='decisions' && links.writable}
          <button class="remove" title="Remove {item.value}" aria-label="Remove {item.value}" onclick={()=>change(index)}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        {/if}
      </div>
    {/each}
    {#if group.field==='decisions' && links.writable && links.choices.length}
      <select aria-label="Link a governing decision" data-testid="link-decision" onchange={(event)=>{
        change(event.currentTarget.value);
        event.currentTarget.value='';
      }}>
        <option value="">Link a decision…</option>
        {#each links.choices as option (option.value)}
          <option value={option.value}>{option.value} · {option.title}{option.status?' · '+option.status:''}</option>
        {/each}
      </select>
    {/if}
  </section>
{/each}

<style>
  .records {
    margin: 12px 0;
    overflow-wrap: anywhere;
  }
  h3 {
    font-size: 1em;
    margin: 0 0 4px;
    font-weight: 600;
  }
  .entry {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    padding: 2px 0;
  }
  button {
    cursor: pointer;
    background: none;
    border: 0;
    padding: 2px 0;
    font: inherit;
    text-align: left;
    color: inherit;
    overflow-wrap: anywhere;
  }
  .link {
    color: var(--vscode-textLink-foreground);
  }
  .link:hover {
    text-decoration: underline;
  }
  .remove {
    display: inline-flex;
    padding: 3px;
    border-radius: 3px;
  }
  .remove:hover {
    background: var(--vscode-toolbar-hoverBackground);
  }
  select {
    font: inherit;
    max-width: 100%;
    color: var(--vscode-dropdown-foreground);
    background: var(--vscode-dropdown-background);
    padding: 3px;
    border: 1px solid var(--vscode-dropdown-border, transparent);
  }
</style>
