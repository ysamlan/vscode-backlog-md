<script lang="ts">
  import type { DashboardStats, PriorityOption } from '../../lib/types';
  import { priorityClassName, priorityMenuOptions } from '../../../core/priorityConfig';

  interface Props {
    stats: DashboardStats;
    /** Configured priorities, highest first */
    priorities: PriorityOption[];
  }

  let { stats, priorities }: Props = $props();

  // Configured priorities first, then any other priority a task holds; tasks with none last
  let rows = $derived(priorityMenuOptions(priorities, ...Object.keys(stats.byPriority)));
</script>

<div class="section">
  <div class="section-title">Priority Distribution</div>
  <div class="priority-breakdown">
    {#each rows as row (row.value)}
      <div class="priority-item priority-{priorityClassName(row.value)}" data-testid="priority-item-{priorityClassName(row.value)}">
        <span class="priority-label">{row.label}</span>
        <span class="priority-count">{stats.byPriority[row.value] || 0}</span>
      </div>
    {/each}
    <div class="priority-item priority-none" data-testid="priority-item-no-priority">
      <span class="priority-label">No priority</span>
      <span class="priority-count">{stats.noPriority}</span>
    </div>
  </div>
</div>
