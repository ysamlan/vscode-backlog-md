<script lang="ts">
  let { id, expanded, toggle }: { id: string; expanded: boolean; toggle: () => void } = $props();
</script>

<button
  type="button"
  class="subtask-toggle"
  aria-expanded={expanded}
  aria-label="{expanded ? 'Collapse' : 'Expand'} subtasks of {id}"
  title="{expanded ? 'Collapse' : 'Expand'} subtasks of {id}"
  data-testid="toggle-subtasks-{id}"
  onclick={(event) => {
    event.stopPropagation();
    toggle();
  }}
  ondblclick={(event) => event.stopPropagation()}
  onkeydown={(event) => event.stopPropagation()}
>
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={expanded ? 'm6 9 6 6 6-6' : 'm9 18 6-6-6-6'} />
  </svg>
</button>
