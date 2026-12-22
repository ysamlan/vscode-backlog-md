<script lang="ts">
  import type { Task } from '../../lib/types';

  let { task }: { task: Task } = $props();
  const fields = $derived(Object.entries(task.fieldSources ?? {}));
</script>

{#if fields.length}
  <ul class="field-sources" aria-label="Fields from other branches" data-testid="field-sources">
    {#each fields as [field, source] (field)}
      <li title={source.path + ' · ' + source.commit.slice(0, 8)}>
        <span>{field}</span> from <strong>{source.branch}</strong>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .field-sources {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    list-style: none;
    padding: 0;
    margin: 8px 0;
    color: var(--vscode-descriptionForeground);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  span {
    text-transform: capitalize;
  }
  strong {
    color: var(--vscode-foreground);
    font-weight: 500;
  }
</style>
