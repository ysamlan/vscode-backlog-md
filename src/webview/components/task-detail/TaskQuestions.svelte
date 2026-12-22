<script lang="ts">
  import { formatStoredUtcDateForDisplay as formatDate } from '../../lib/date-display';
  import { markdown } from '../../lib/questionMarkdown';
  import { onMount, tick } from 'svelte';
  import { vscode, onMessage } from '../../stores/vscode.svelte';
  import type { TaskDetailData, Task } from '../../lib/types';
  import { questionOwner, type TaskQuestion } from '../../../core/types';

  let { task, data }: { task: Task; data?: TaskDetailData['questions'] } = $props();
  type Draft = {
    id: string;
    file: string;
    owner?: string;
    replyTo?: TaskQuestion;
    body: string;
    hidden: boolean;
    pending?: number;
    error?: string;
  };
  let drafts = $state<Draft[]>([]);
  let serial = 0;
  const rows = $derived(
    [...(data?.rows ?? [])].sort(
      (a, b) =>
        Number(!!a.question.answer) - Number(!!b.question.answer) ||
        b.question.index - a.question.index
    )
  );
  const here = $derived(drafts.filter((d) => d.id === task.id && d.file === task.filePath));

  export function compositions() {
    return drafts
      .filter((d) => d.body.trim())
      .map(
        (d) =>
          '## ' +
          d.id +
          (d.replyTo ? ' · Answer to Q' + d.replyTo.index : ' · Question') +
          '\n\n' +
          d.body
      );
  }

  async function compose(question?: TaskQuestion) {
    const draft = here.find((d) => d.replyTo?.index === question?.index);
    if (draft) draft.hidden = false;
    else
      drafts.push({
        id: task.id,
        file: task.filePath,
        owner: questionOwner(task),
        replyTo: question,
        body: '',
        hidden: false,
      });
    await tick();
    const input = document.getElementById('question-text-' + (question?.index ?? 0));
    input?.focus();
    input?.scrollIntoView({ block: 'center' });
  }

  function discard(draft: Draft) {
    drafts = drafts.filter((d) => d !== draft);
  }
  function submit(draft: Draft) {
    if (
      draft.owner !== questionOwner(task) ||
      !data?.writable ||
      !draft.body.trim() ||
      draft.pending ||
      !here.includes(draft)
    )
      return;
    draft.pending = ++serial;
    draft.error = undefined;
    vscode.postMessage({
      type: 'postQuestion',
      requestId: serial,
      taskId: draft.id,
      filePath: draft.file,
      questionOwner: draft.owner,
      post: { body: draft.body, ...(draft.replyTo && { replyTo: $state.snapshot(draft.replyTo) }) },
    });
  }
  onMount(() =>
    onMessage((message) => {
      if (message.type !== 'questionResult' || typeof message.requestId !== 'number') return;
      const draft = drafts.find((d) => d.pending === message.requestId);
      if (!draft) return;
      draft.pending = undefined;
      if (message.error) draft.error = String(message.error);
      else discard(draft);
    })
  );
</script>

{#snippet editor(draft:Draft)}
  {@const index=draft.replyTo?.index??0}
  {@const target=rows.find(row=>row.question.index===index)?.question}
  {@const changed=draft.owner!==questionOwner(task)||draft.replyTo && (!target || target.answer || target.body!==draft.replyTo.body || target.createdDate!==draft.replyTo.createdDate || target.author!==draft.replyTo.author)}
  {#if draft.hidden}
    <button class="edit-btn" onclick={()=>compose(draft.replyTo)}>Resume {index?'answer':'question'}</button>
  {:else}
    <div class="composer">
      <textarea id={'question-text-'+index} data-testid={'question-text-'+index} rows="3"
        aria-label={index?'Answer Q'+index:'Ask a question'}
        placeholder={index?'Write an answer in Markdown…':'Ask a question in Markdown…'}
        bind:value={draft.body} readonly={!!draft.pending}
        onkeydown={e=>{if(e.key==='Escape'&&!draft.pending){e.preventDefault();e.stopPropagation();draft.hidden=true;}}}
      ></textarea>
      {#if changed || !data?.writable}
        <div role="alert">This task or question changed. Copy your text before discarding it.</div>
      {:else if draft.error}
        <div role="alert">{draft.error}</div>
      {/if}
      <div class="actions">
        {#if data?.writable && !changed}
          <button class="send" data-testid={'question-submit-'+index} disabled={!draft.body.trim()||!!draft.pending} onclick={()=>submit(draft)}>
            {draft.pending?'Posting…':index?'Post answer':'Post question'}
          </button>
        {/if}
        <button class="edit-btn" disabled={!!draft.pending} onclick={()=>discard(draft)}>Discard</button>
      </div>
    </div>
  {/if}
{/snippet}

{#if data?.writable || rows.length || here.length || task.questionError}
  <section class="section questions" data-testid="questions-section">
    <div class="section-header">
      <div class="section-title">Questions &amp; answers</div>
      {#if data?.writable && !here.some(d=>!d.replyTo)}
        <button class="edit-btn" data-testid="ask-question" onclick={()=>compose()}>Ask a question</button>
      {/if}
    </div>
    {#if task.questionError}<div role="alert">{task.questionError}</div>{/if}
    {#each here.filter(d=>!d.replyTo || !rows.some(r=>r.question.index===d.replyTo?.index)) as draft (draft.replyTo?.index??0)}
      {@render editor(draft)}
    {/each}
    {#each rows as row (row.question.index)}
      {@const q=row.question}
      {@const draft=here.find(d=>d.replyTo?.index===q.index)}
      <article tabindex="-1" id={'question-'+q.index} data-testid={'question-'+q.index} class={{open:!q.answer}}>
        <header><strong>Q{q.index}</strong> Asked {q.author?'by '+q.author+' · ':''}<time datetime={q.createdDate} title={q.createdDate}>{formatDate(q.createdDate)}</time></header>
        <!-- HTML is rendered through the host's sanitized Markdown renderer. -->
        <div class="markdown-content" {@attach markdown(row.html)}></div>
        {#if q.answer}
          <div class="answer">
            <header>Answered {q.answer.author?'by '+q.answer.author+' · ':''}<time datetime={q.answer.createdDate} title={q.answer.createdDate}>{formatDate(q.answer.createdDate)}</time></header>
            <div class="markdown-content" {@attach markdown(row.answerHtml??'')}></div>
            {#if q.decisionId}
              <div class="decision">Decision {q.decisionId} · {row.decision ? row.decision.title+' · '+row.decision.status+(row.decision.archived?' · Archived':'') : 'Unavailable'}</div>
            {:else if q.pendingDecisionId}
              <div class="decision">Promotion pending · {q.pendingDecisionId}</div>
            {/if}
          </div>
        {/if}
        {#if draft}
          {@render editor(draft)}
        {:else if data?.writable && !q.answer}
          <button class="edit-btn" data-testid={'answer-question-'+q.index} onclick={()=>compose(q)}>Answer</button>
        {/if}
      </article>
    {/each}
  </section>
{/if}

<style>
  .questions {
    overflow-wrap: anywhere;
  }
  article {
    margin: 8px 0;
    padding: 10px 12px;
    border: 1px solid var(--vscode-panel-border, var(--vscode-widget-border, transparent));
    border-radius: 5px;
  }
  article.open {
    border-left: 3px solid var(--vscode-focusBorder);
  }
  header,
  .decision {
    color: var(--vscode-descriptionForeground);
    font-size: 0.93em;
  }
  strong {
    margin-right: 5px;
    color: var(--vscode-foreground);
  }
  .answer {
    padding: 8px 10px;
    border-left: 2px solid var(--vscode-textBlockQuote-border);
    background: var(--vscode-textBlockQuote-background);
  }
  .markdown-content {
    padding: 0;
    background: transparent;
    margin: 8px 0;
    overflow-x: auto;
  }
  .markdown-content :global(p) {
    margin: 0 0 6px;
  }
  .composer {
    margin-top: 8px;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    min-height: 64px;
    padding: 8px;
    font: inherit;
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent);
    border-radius: 3px;
  }
  .actions {
    display: flex;
    gap: 8px;
    margin-top: 5px;
  }
  .send {
    padding: 4px 10px;
    border: 0;
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    cursor: pointer;
    border-radius: 3px;
  }
  .send:hover:not(:disabled) {
    background: var(--vscode-button-hoverBackground);
  }
  button:disabled {
    opacity: 0.55;
    cursor: default;
  }
  [role='alert'] {
    color: var(--vscode-errorForeground);
    margin: 6px 0;
  }
</style>
