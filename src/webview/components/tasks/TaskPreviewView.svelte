<script lang="ts">
  import { onMount } from 'svelte';
  import { onMessage, vscode } from '../../stores/vscode.svelte';
  import type { PriorityOption, Task } from '../../lib/types';
  import CompactTaskDetails from './CompactTaskDetails.svelte';

  type TaskWithBlocks = Task & { blocksTaskIds?: string[] };
  type SubtaskSummary = {
    id: string;
    title: string;
    status: string;
    filePath?: string;
    source?: Task['source'];
    branch?: Task['branch'];
  };

  let task = $state<TaskWithBlocks | null>(null);
  let statuses = $state<string[]>([]);
  let priorities = $state<PriorityOption[]>([]);
  let descriptionHtml = $state('');
  let planHtml = $state('');
  let notesHtml = $state('');
  let finalSummaryHtml = $state('');
  let subtaskSummaries = $state<SubtaskSummary[]>([]);

  onMessage((message) => {
    switch (message.type) {
      case 'taskPreviewData':
        task = message.task as TaskWithBlocks;
        statuses = (message.statuses as string[]) || [];
        priorities = (message.priorities as PriorityOption[]) || [];
        descriptionHtml = (message.descriptionHtml as string) || '';
        planHtml = (message.planHtml as string) || '';
        notesHtml = (message.notesHtml as string) || '';
        finalSummaryHtml = (message.finalSummaryHtml as string) || '';
        subtaskSummaries = (message.subtaskSummaries as SubtaskSummary[]) || [];
        break;
      case 'taskPreviewCleared':
        task = null;
        statuses = [];
        priorities = [];
        descriptionHtml = '';
        planHtml = '';
        notesHtml = '';
        finalSummaryHtml = '';
        subtaskSummaries = [];
        break;
    }
  });

  function handleOpenFull(selectedTask: TaskWithBlocks) {
    vscode.postMessage({
      type: 'openTask',
      taskId: selectedTask.id,
      filePath: selectedTask.filePath,
      source: selectedTask.source,
      branch: selectedTask.branch,
    });
  }

  function handleUpdateStatus(selectedTask: TaskWithBlocks, status: string) {
    vscode.postMessage({
      type: 'updateTask',
      taskId: selectedTask.id,
      updates: { status },
    });
  }

  function handleUpdatePriority(selectedTask: TaskWithBlocks, priority: string) {
    vscode.postMessage({
      type: 'updateTask',
      taskId: selectedTask.id,
      updates: { priority },
    });
  }

  function handleOpenSubtask(subtask: SubtaskSummary) {
    vscode.postMessage({
      type: 'selectTask',
      taskId: subtask.id,
      filePath: subtask.filePath,
      source: subtask.source,
      branch: subtask.branch,
    });
  }

  function handleOpenRelatedTask(taskId: string) {
    vscode.postMessage({ type: 'selectTask', taskId });
  }

  function handleOpenWorkspaceFile(relativePath: string, fragment: string | null) {
    vscode.postMessage({ type: 'openWorkspaceFile', relativePath, fragment });
  }

  function handleToggleChecklistItem(
    listType: 'acceptanceCriteria' | 'definitionOfDone',
    itemId: number,
    itemText: string,
    itemChecked: boolean
  ) {
    if (!task) return;
    // Send the displayed task's identity so the extension toggles the task whose
    // checkbox was clicked, not whatever happens to be selected when the message lands.
    vscode.postMessage({
      type: 'toggleChecklistItem',
      taskId: task.id,
      filePath: task.filePath,
      source: task.source,
      branch: task.branch,
      listType,
      itemId,
      itemText,
      itemChecked,
    });
  }

  onMount(() => {
    vscode.postMessage({ type: 'refresh' });
  });
</script>

<CompactTaskDetails
  {task}
  {statuses}
  {priorities}
  {descriptionHtml}
  {planHtml}
  {notesHtml}
  {finalSummaryHtml}
  {subtaskSummaries}
  onOpenFull={handleOpenFull}
  onOpenSubtask={handleOpenSubtask}
  onOpenRelatedTask={handleOpenRelatedTask}
  onUpdateStatus={handleUpdateStatus}
  onUpdatePriority={handleUpdatePriority}
  onOpenWorkspaceFile={handleOpenWorkspaceFile}
  onToggleChecklistItem={handleToggleChecklistItem}
/>
