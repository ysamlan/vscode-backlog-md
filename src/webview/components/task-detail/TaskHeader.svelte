<script lang="ts">
  import { statusMenuOptions, type TaskStatus, type TaskPriority, type PriorityOption } from '../../lib/types';
  import { priorityClassName, priorityMenuOptions } from '../../../core/priorityConfig';
  import { statusToClass, customStatusStyle } from '../../lib/statusColors';
  import PriorityIcon from '../shared/PriorityIcon.svelte';

  interface Props {
    taskId: string;
    title: string;
    status: TaskStatus;
    priority: TaskPriority | undefined;
    statuses: string[];
    priorities: PriorityOption[];
    isBlocked: boolean;
    isReadOnly?: boolean;
    waitForStatus?: boolean;
    onUpdateTitle: (title: string) => void;
    onUpdateStatus: (status: string) => void;
    /** '' clears the priority */
    onUpdatePriority: (priority: string) => void;
  }

  let {
    taskId,
    title,
    status,
    priority,
    statuses,
    priorities,
    isBlocked,
    isReadOnly = false,
    waitForStatus = false,
    onUpdateTitle,
    onUpdateStatus,
    onUpdatePriority,
  }: Props = $props();

  let titleValue = $state('');
  let originalTitle = $state('');
  let titleEl: HTMLTextAreaElement | undefined = $state();

  // Sync when title prop changes (on initial load and after save)
  $effect(() => {
    titleValue = title;
    originalTitle = title;
  });

  // Auto-resize textarea when value changes
  $effect(() => {
    // Track titleValue to trigger on changes
    void titleValue;
    requestAnimationFrame(() => autoResize());
  });

  const statusClass = $derived(statusToClass(status));
  const statusInlineStyle = $derived(customStatusStyle(status));
  const priorityClass = $derived(priority ? `priority-${priorityClassName(priority)}` : '');
  const priorityOptions = $derived(priorityMenuOptions(priorities, priority));
  const statusOptions = $derived(statusMenuOptions(statuses, status));

  function autoResize() {
    if (!titleEl) return;
    titleEl.style.height = 'auto';
    titleEl.style.height = titleEl.scrollHeight + 'px';
  }

  function handleTitleBlur() {
    const newTitle = titleValue.trim();
    if (newTitle && newTitle !== originalTitle) {
      originalTitle = newTitle;
      onUpdateTitle(newTitle);
    }
  }

  function handleTitleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLTextAreaElement).blur();
    } else if (e.key === 'Escape') {
      titleValue = originalTitle;
      (e.target as HTMLTextAreaElement).blur();
    }
  }

  function handleStatusChange(e: Event) {
    const select = e.currentTarget as HTMLSelectElement;
    const value = select.value;
    // The host may be waiting for confirmation. A cancelled edit can
    // redisplay the identical prop, which would leave a native selection stale.
    if (waitForStatus) select.value = status;
    onUpdateStatus(value);
  }

  function handlePriorityChange(e: Event) {
    onUpdatePriority((e.target as HTMLSelectElement).value);
  }
</script>

<div class="task-header">
  <div class="task-id" data-testid="task-id">{taskId}</div>
  <textarea
    class="editable-title"
    data-testid="title-input"
    bind:value={titleValue}
    bind:this={titleEl}
    disabled={isReadOnly}
    onblur={handleTitleBlur}
    onkeydown={handleTitleKeydown}
    oninput={autoResize}
    rows="1"
  ></textarea>
  <div class="task-badges">
    <select
      class="dropdown-select status-select status-{statusClass}"
      style={statusInlineStyle}
      data-testid="status-select"
      value={status}
      disabled={isReadOnly}
      onchange={handleStatusChange}
    >
      {#each statusOptions as s (s)}
        <option value={s}>{s}</option>
      {/each}
    </select>
    <span class="priority-select-wrapper">
      {#if priority}
        <PriorityIcon priority={priority} size={16} />
      {/if}
      <select
        class="dropdown-select priority-select {priorityClass}"
        data-testid="priority-select"
        value={priority || ''}
        disabled={isReadOnly}
        onchange={handlePriorityChange}
      >
        <option value="">No Priority</option>
        {#each priorityOptions as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </select>
    </span>
    {#if isBlocked}
      <span class="blocked-badge" data-testid="blocked-badge">Blocked</span>
    {/if}
  </div>
</div>
