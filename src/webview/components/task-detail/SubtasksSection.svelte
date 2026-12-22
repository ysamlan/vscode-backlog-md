<script lang="ts">
  import { statusToClass, customStatusStyle } from '../../lib/statusColors';
  import { subtaskProgress, treeRows, createTaskHierarchy } from '../../../core/taskHierarchy';
  import SubtaskToggle from '../shared/SubtaskToggle.svelte';

  interface SubtaskSummary {
    id: string;
    title: string;
    parentTaskId?: string;
    status: string;
  }

  interface Props {
    subtasks: SubtaskSummary[];
    nestedSubtasks?: SubtaskSummary[];
    statuses?: string[];
    onOpenTask: (taskId: string) => void;
    onCreateSubtask: () => void;
    isReadOnly?: boolean;
  }

  let { subtasks, nestedSubtasks, statuses = [], onOpenTask, onCreateSubtask, isReadOnly = false }: Props = $props();

  let open = $state<Record<string,boolean>>({});
  let doneCount = $derived(subtaskProgress(subtasks, statuses)?.done ?? 0);
  let tree = $derived(createTaskHierarchy(nestedSubtasks ?? subtasks));
  let rows = $derived(treeRows(nestedSubtasks ?? subtasks, t => open[t.id] === true));
</script>

<div class="section" data-testid="subtasks-section">
  <div class="section-title">
    Subtasks
    <span class="subtasks-progress-label">({doneCount}/{subtasks.length})</span>
  </div>
  <div class="subtasks-list">
    {#each rows as {task:subtask, depth, expanded, hasChildren} (subtask.id)}
      {@const progress = subtaskProgress(tree.childrenOf(subtask), statuses)}
      <div class="subtask-level" style:padding-inline-start={Math.min(depth, 8)*14+'px'}>
      {#if hasChildren}
        <SubtaskToggle id={subtask.id} {expanded} toggle={() => open[subtask.id] = !expanded} />
      {/if}
      <button
        type="button"
        class="subtask-item"
        data-testid="subtask-item-{subtask.id}"
        onclick={() => onOpenTask(subtask.id)}
        title={`Open ${subtask.id}`}
      >
        <span class="subtask-status-dot status-dot-{statusToClass(subtask.status)}" style={customStatusStyle(subtask.status)} title={subtask.status}></span>
        <span class="subtask-link" data-testid="subtask-link-{subtask.id}">
          {subtask.id}
        </span>
        <span class="subtask-title">{subtask.title}</span>
        {#if progress}<span class="subtasks-progress-label">({progress.done}/{progress.total})</span>{/if}
        <span class="subtask-status-badge status-badge status-{statusToClass(subtask.status)}" style={customStatusStyle(subtask.status)}>{subtask.status}</span>
      </button>
      </div>
    {/each}
  </div>
  <button
    type="button"
    class="add-subtask-btn"
    data-testid="add-subtask-btn"
    onclick={() => !isReadOnly && onCreateSubtask()}
    disabled={isReadOnly}
  >
    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M5 12h14"/><path d="M12 5v14"/>
    </svg>
    Add Subtask
  </button>
</div>
