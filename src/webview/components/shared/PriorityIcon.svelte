<script lang="ts">
  import type { TaskPriority } from '../../lib/types';
  import { formatPriorityLabel, priorityClassName } from '../../../core/priorityConfig';

  interface Props {
    priority: TaskPriority;
    size?: number;
  }

  let { priority, size = 14 }: Props = $props();

  const className = $derived(priorityClassName(priority));
</script>

<span
  class="priority-icon priority-{className}"
  title={formatPriorityLabel(priority)}
  data-testid="priority-icon-{className}"
>
  {#if priority === 'high'}
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m17 11-5-5-5 5"/><path d="m17 18-5-5-5 5"/>
    </svg>
  {:else if priority === 'medium'}
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m18 15-6-6-6 6"/>
    </svg>
  {:else if priority === 'low'}
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6"/>
    </svg>
  {:else}
    <!-- A configured priority other than high/medium/low: lucide flag -->
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>
    </svg>
  {/if}
</span>
