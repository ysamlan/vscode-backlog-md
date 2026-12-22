<script lang="ts">
  import type { Task } from '../../lib/types';
  import { openQuestions } from '../../../core/feedback';
  import { vscode } from '../../stores/vscode.svelte';

  let { task }: { task: Task } = $props();
  let open = $derived(openQuestions(task));
  let label = $derived(`${task.id} · ${open.length} open question${open.length === 1 ? '' : 's'} · Open Q${open[0]?.index}`);

  function showQuestion(event: MouseEvent) {
    event.stopPropagation();
    const { id, filePath, source, branch } = task;
    vscode.postMessage({ type: 'openTask', taskId: id, filePath, source, branch, questionIndex: open[0].index });
  }
</script>

{#if open.length}
  <button
    type="button"
    class="feedback-mark"
    aria-label={label}
    title={label}
    data-testid="feedback-{task.id}"
    onclick={showQuestion}
    ondblclick={(event) => event.stopPropagation()}
    onkeydown={(event) => event.stopPropagation()}
  >
    <svg width="13" height="13" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none" aria-hidden="true">
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01"/>
    </svg>
    {open.length}
  </button>
{/if}
