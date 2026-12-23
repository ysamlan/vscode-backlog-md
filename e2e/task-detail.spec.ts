/**
 * Task Detail Webview E2E Tests
 *
 * Tests the TaskDetail Svelte component in isolation using the VS Code mock.
 */
import { test, expect } from '@playwright/test';
import {
  installVsCodeMock,
  postMessageToWebview,
  getLastPostedMessage,
  clearPostedMessages,
  getPostedMessages,
} from './fixtures/vscode-mock';
import type { Task } from '../src/webview/lib/types';

/**
 * Select all content in the TinyMDE contenteditable editor via JS Selection API.
 * More reliable than Control+A under CPU pressure from parallel workers.
 */
async function selectAllInTinyMDE(page: import('@playwright/test').Page): Promise<void> {
  await page.evaluate(() => {
    const editor = document.querySelector('.TinyMDE');
    const sel = window.getSelection();
    if (editor && sel) {
      sel.selectAllChildren(editor);
    }
  });
}

// Sample task data for testing
const sampleTask: Task = {
  id: 'TASK-1',
  title: 'Sample Task Title',
  status: 'In Progress',
  priority: 'medium',
  description: 'This is a sample task description with **markdown** formatting.',
  labels: ['bug', 'urgent'],
  assignee: ['@alice'],
  milestone: 'v1.0',
  dependencies: ['TASK-2'],
  acceptanceCriteria: [
    { id: 1, text: 'First acceptance criterion', checked: true },
    { id: 2, text: 'Second acceptance criterion', checked: false },
  ],
  definitionOfDone: [{ id: 1, text: 'Tests pass', checked: false }],
  filePath: '/test/backlog/tasks/task-1.md',
};

const sampleTaskData = {
  task: sampleTask,
  statuses: ['To Do', 'In Progress', 'Done'],
  priorities: [
    { label: 'High', value: 'high' },
    { label: 'Medium', value: 'medium' },
    { label: 'Low', value: 'low' },
  ],
  uniqueLabels: ['bug', 'feature', 'urgent'],
  uniqueAssignees: ['@alice', '@bob'],
  milestones: [
    { id: 'v1.0', label: 'v1.0' },
    { id: 'v2.0', label: 'v2.0' },
  ],
  blocksTaskIds: ['TASK-3'],
  isBlocked: true,
  linkableTasks: [
    { id: 'TASK-2', title: 'Existing dependency', status: 'To Do' },
    { id: 'TASK-3', title: 'Task blocked by current', status: 'In Progress' },
    { id: 'TASK-4', title: 'Unrelated task', status: 'To Do' },
  ],
  descriptionHtml:
    '<p>This is a sample task description with <strong>markdown</strong> formatting.</p>',
  planHtml: '',
  notesHtml: '',
  finalSummaryHtml: '',
};

const sampleTaskDataWithSubtasks = {
  ...sampleTaskData,
  subtaskSummaries: [
    { id: 'TASK-1.1', title: 'Create auth schema', status: 'Done' },
    { id: 'TASK-1.2', title: 'Implement login endpoint', status: 'In Progress' },
  ],
};

const sampleTaskDataWithMissingDependency = {
  ...sampleTaskData,
  missingDependencyIds: ['TASK-2'],
};

const sampleTaskDataWithEmptyRelationships = {
  ...sampleTaskData,
  task: {
    ...sampleTask,
    dependencies: [],
  },
  blocksTaskIds: [],
};

const sampleTaskDataWithManyLinkableTasks = {
  ...sampleTaskDataWithEmptyRelationships,
  linkableTasks: Array.from({ length: 20 }, (_, i) => {
    const id = `TASK-${i + 10}`;
    return { id, title: `Candidate ${i + 10}`, status: 'To Do' };
  }),
};

// A second task for testing task-switch behavior
const secondTask: Task = {
  id: 'TASK-99',
  title: 'Second Task Title',
  status: 'To Do',
  priority: 'high',
  description: 'Completely different description for the second task.',
  labels: ['feature'],
  assignee: ['@bob'],
  milestone: 'v2.0',
  dependencies: [],
  acceptanceCriteria: [],
  definitionOfDone: [],
  filePath: '/test/backlog/tasks/task-99.md',
};

const secondTaskData = {
  ...sampleTaskData,
  task: secondTask,
  descriptionHtml: '<p>Completely different description for the second task.</p>',
};

const readOnlyTaskData = {
  ...sampleTaskData,
  task: {
    ...sampleTask,
    id: 'TASK-REMOTE-1',
    title: 'Cross Branch Task',
    source: 'local-branch',
    branch: 'feature/filter-fix',
    filePath: '/workspace/.backlog/branches/feature/backlog/tasks/task-remote-1.md',
  },
  isReadOnly: true,
  readOnlyReason: 'Task is from branch feature/filter-fix and is read-only.',
  subtaskSummaries: [{ id: 'TASK-REMOTE-1.1', title: 'Child', status: 'To Do' }],
};

test.describe('Task Detail', () => {
  const openQuestion = {
    index: 4,
    body: 'Which file?',
    author: '@alex',
    createdDate: '2026-12-22T12:00:00Z',
  };
  const questionData = {
    ...sampleTaskData,
    questions: {
      writable: true,
      rows: [
        {
          question: {
            ...openQuestion,
            index: 5,
            answer: { ...openQuestion, body: 'Here.' },
            decisionId: 'decision-7',
          },
          html: '<p>Earlier</p>',
          answerHtml: '<p>Here.</p>',
          decision: { title: 'Location', status: 'accepted' },
        },
        {
          question: openQuestion,
          html: '<p>Which <strong>file</strong>?</p><script>bad()</script><a href="javascript:bad()">bad</a>',
        },
      ],
    },
  };

  test('scopes record actions to the displayed task, preserves unresolved text and disables read-only edits', async ({
    page,
  }) => {
    const recordLinks = {
      version: 23,
      writable: true,
      groups: [
        {
          label: 'Governing decisions',
          field: 'decisions',
          items: [
            {
              value: 'decision-002',
              target: { title: 'Use Markdown', status: 'Adopted', supersededBy: 'decision-7' },
              successor: { id: 'decision-7', title: 'Use headings' },
            },
            { value: 'decision-99' },
          ],
        },
        {
          label: 'References',
          field: 'references',
          items: [
            { value: 'api::doc-003#why', target: { title: 'Design' } },
            { value: 'GromaNode' },
          ],
        },
      ],
      choices: [{ value: 'decision-7', title: 'Use headings', status: 'accepted' }],
    };
    const show = (isReadOnly = false) =>
      postMessageToWebview(page, {
        type: 'taskData',
        data: { ...sampleTaskData, isReadOnly, recordLinks },
      });
    await show();
    const references = page.getByTestId('links-references');
    await expect(references).toContainText('GromaNode');
    await expect(references.getByRole('button')).toHaveCount(1);
    await references.getByRole('button', { name: 'api::doc-003#why · Design' }).click();
    expect(await getLastPostedMessage(page)).toMatchObject({
      type: 'openTaskLink',
      field: 'references',
      index: 0,
      successor: false,
      version: 23,
      taskId: 'TASK-1',
    });
    const governing = page.getByTestId('links-decisions');
    await expect(governing).toContainText('Unavailable');
    await expect(governing).toContainText('Adopted');
    await expect(governing).toContainText('Superseded by decision-7');
    await governing.getByRole('button', { name: /Current decision/ }).click();
    expect(await getLastPostedMessage(page)).toMatchObject({
      type: 'openTaskLink',
      field: 'decisions',
      index: 0,
      successor: true,
    });
    await governing.getByRole('button', { name: 'Remove decision-99' }).click();
    expect(await getLastPostedMessage(page)).toEqual({
      type: 'changeDecision',
      taskId: 'TASK-1',
      version: 23,
      index: 1,
    });
    await page.getByTestId('link-decision').selectOption('decision-7');
    expect(await getLastPostedMessage(page)).toEqual({
      type: 'changeDecision',
      taskId: 'TASK-1',
      version: 23,
      value: 'decision-7',
    });
    await show(true);
    await expect(governing.getByRole('button', { name: /Remove/ })).toHaveCount(0);
    await expect(page.getByTestId('link-decision')).toHaveCount(0);
    await expect(governing.getByRole('button', { name: /Current decision/ })).toBeVisible();
  });

  test('expands grandchildren while reporting progress for direct children only', async ({
    page,
  }) => {
    const direct = { id: 'TASK-1.2', title: 'Review', status: 'Done' };
    const child = {
      id: 'TASK-1.2.3',
      title: 'Check comments',
      status: 'Released',
      parentTaskId: 'task-01.02',
    };
    await postMessageToWebview(page, {
      type: 'taskData',
      data: {
        ...sampleTaskData,
        statuses: ['Done', 'Released'],
        subtaskSummaries: [direct],
        nestedSubtasks: [direct, child],
      },
    });
    const section = page.getByTestId('subtasks-section');
    await expect(section.locator('.section-title')).toContainText('(0/1)');
    await expect(page.getByTestId('subtask-item-TASK-1.2')).toContainText('(1/1)');
    await section.getByRole('button', { name: /Expand subtasks/ }).press('Enter');
    await page.getByTestId('subtask-item-TASK-1.2.3').click();
    expect(await getLastPostedMessage(page)).toEqual({ type: 'openTask', taskId: 'TASK-1.2.3' });
  });
  test('shows open questions first, sanitizes messages and keeps read-only answers visible', async ({
    page,
  }) => {
    await expect(page.getByTestId('questions-section')).toHaveCount(0);
    await postMessageToWebview(page, {
      type: 'taskData',
      data: { ...questionData, questions: { ...questionData.questions, writable: false } },
    });
    const section = page.getByTestId('questions-section');
    await expect(section.locator('article').first()).toContainText('Q4 Asked by @alex');
    await expect(section.locator('p strong')).toHaveText('file');
    await expect(section.locator('article').first()).toHaveCSS('padding-top', '10px');
    await expect(section.locator('time').first()).toHaveAttribute(
      'title',
      openQuestion.createdDate
    );
    await expect(section.locator('script,a[href]')).toHaveCount(0);
    await expect(section).toContainText('decision-7 · Location · accepted');
    await expect(section).toContainText('Here.');
    await expect(section.locator('button')).toHaveCount(0);
  });

  test('keeps answers through Escape, task switches, refresh and refused saves', async ({
    page,
  }) => {
    const show = () => postMessageToWebview(page, { type: 'taskData', data: questionData });
    await show();
    await page.getByTestId('answer-question-4').click();
    const text = page.getByTestId('question-text-4');
    await text.fill('Use the first file.\n\nDetails.');
    await text.press('Escape');
    await show();
    await page.getByRole('button', { name: 'Resume answer' }).click();
    await expect(text).toHaveValue('Use the first file.\n\nDetails.');
    await postMessageToWebview(page, { type: 'taskData', data: secondTaskData });
    await expect(text).toHaveCount(0);
    await show();
    await page.getByTestId('question-submit-4').click();
    const save = await getLastPostedMessage(page);
    expect(save).toMatchObject({
      type: 'postQuestion',
      taskId: 'TASK-1',
      filePath: sampleTask.filePath,
      post: { body: 'Use the first file.\n\nDetails.', replyTo: openQuestion },
    });
    await postMessageToWebview(page, {
      type: 'questionResult',
      requestId: save?.requestId,
      error: 'Question changed',
    });
    await expect(page.getByRole('alert')).toContainText('Question changed');
    await expect(text).toHaveValue('Use the first file.\n\nDetails.');
    await postMessageToWebview(page, {
      type: 'taskData',
      data: {
        ...questionData,
        questions: {
          writable: true,
          rows: [
            {
              question: { ...openQuestion, answer: openQuestion },
              html: 'Question',
              answerHtml: 'Someone else answered',
            },
          ],
        },
      },
    });
    await expect(page.getByTestId('question-submit-4')).toHaveCount(0);
    await expect(text).toHaveValue('Use the first file.\n\nDetails.');
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(text).toHaveCount(0);
  });

  test('hides draft actions on a failed task switch', async ({ page }) => {
    await postMessageToWebview(page, {
      type: 'taskData',
      data: { ...questionData, isDraft: true },
    });
    await expect(page.getByTestId('promote-draft-btn')).toBeVisible();
    await postMessageToWebview(page, { type: 'error', message: 'Cannot load draft' });
    await expect(page.getByTestId('promote-draft-btn')).toHaveCount(0);
    await expect(page.getByTestId('discard-draft-btn')).toHaveCount(0);
    await expect(page.getByTestId('ask-question')).toHaveCount(0);
  });

  test('keeps text after a failed refresh and blocks posting it to a replacement record', async ({
    page,
  }) => {
    const original = { ...questionData, task: { ...sampleTask, createdAt: '2026-03-20' } };
    await postMessageToWebview(page, { type: 'taskData', data: original });
    await page.getByTestId('ask-question').click();
    const text = page.getByTestId('question-text-0');
    await text.fill('First project only');
    await postMessageToWebview(page, { type: 'error', message: 'Temporary failure' });
    await postMessageToWebview(page, { type: 'taskData', data: original });
    await expect(text).toHaveValue('First project only');
    await postMessageToWebview(page, {
      type: 'taskData',
      data: { ...original, task: { ...sampleTask, createdAt: '2026-03-21' } },
    });
    await expect(text).toHaveValue('First project only');
    await expect(page.getByTestId('question-submit-0')).toHaveCount(0);
  });

  test('asks once and retains unsent questions when changing project', async ({ page }) => {
    await postMessageToWebview(page, { type: 'taskData', data: questionData });
    await page.getByTestId('ask-question').click();
    const text = page.getByTestId('question-text-0');
    const submit = page.getByTestId('question-submit-0');
    await text.fill(' ');
    await expect(submit).toBeDisabled();
    await text.fill('When?');
    await postMessageToWebview(page, { type: 'flushEdits', requestId: 7 });
    expect(await getLastPostedMessage(page)).toMatchObject({
      type: 'editsFlushed',
      compositions: [expect.stringContaining('When?')],
    });
    await submit.click();
    await expect(submit).toBeDisabled();
    const save = await getLastPostedMessage(page);
    expect(save?.post).toEqual({ body: 'When?' });
    await postMessageToWebview(page, { type: 'questionResult', requestId: save?.requestId });
    await expect(text).toHaveCount(0);
  });

  test('attributes independently resolved fields and clears them on refresh', async ({ page }) => {
    const source = {
      path: 'tasks/task-1.md',
      commit: 'abcde1234',
      revision: 'abc',
      branch: 'side',
    };
    const task = {
      ...sampleTask,
      fieldSources: { status: source, assignee: { ...source, branch: 'release' } },
    };
    await postMessageToWebview(page, { type: 'taskData', data: { ...sampleTaskData, task } });
    const fields = page.getByTestId('field-sources');
    await expect(fields).toContainText('status from side');
    await expect(fields).toContainText('assignee from release');
    await expect(page.getByTestId('status-select')).toBeEnabled();
    await postMessageToWebview(page, { type: 'taskData', data: sampleTaskData });
    await expect(fields).toHaveCount(0);
  });

  test.beforeEach(async ({ page }) => {
    await installVsCodeMock(page);
    await page.goto('/task-detail.html');
    // Wait for component to mount and request data
    await page.waitForTimeout(100);
    // Send task data to the webview
    await postMessageToWebview(page, { type: 'taskData', data: sampleTaskData });
    // Wait for render
    await page.waitForTimeout(50);
  });

  test('keeps the reviewed status and assignee when confirmation is cancelled', async ({
    page,
  }) => {
    const data = {
      ...sampleTaskData,
      task: { ...sampleTask, fileRevision: 'reviewed', title: 'Review edits' },
    };
    await postMessageToWebview(page, { type: 'taskData', data });
    await expect(page.getByTestId('title-input')).toHaveValue('Review edits');
    await clearPostedMessages(page);
    await page.getByTestId('status-select').selectOption('Done');
    expect(await getLastPostedMessage(page)).toMatchObject({
      type: 'updateField',
      field: 'status',
      value: 'Done',
    });
    await postMessageToWebview(page, { type: 'taskData', data });
    await expect(page.getByTestId('status-select')).toHaveValue('In Progress');
    await page.getByTestId('remove-assignee-@alice').click();
    expect(await getLastPostedMessage(page)).toMatchObject({
      type: 'updateField',
      field: 'assignee',
      value: [],
    });
    await postMessageToWebview(page, { type: 'taskData', data });
    await expect(page.getByTestId('assignees-container')).toContainText('@alice');
    await postMessageToWebview(page, {
      type: 'taskData',
      data: { ...data, task: { ...data.task, status: 'Done', assignee: [] } },
    });
    await expect(page.getByTestId('status-select')).toHaveValue('Done');
    await expect(page.getByTestId('remove-assignee-@alice')).toHaveCount(0);
  });

  test.describe('Header', () => {
    test('displays the task ID', async ({ page }) => {
      await expect(page.locator('[data-testid="task-id"]')).toHaveText('TASK-1');
    });

    test('displays the task title in an editable input', async ({ page }) => {
      await expect(page.locator('[data-testid="title-input"]')).toHaveValue('Sample Task Title');
    });

    test('updates title on blur and sends message', async ({ page }) => {
      await clearPostedMessages(page);

      const titleInput = page.locator('[data-testid="title-input"]');
      await titleInput.clear();
      await titleInput.fill('Updated Title');
      await titleInput.blur();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'title',
        value: 'Updated Title',
      });
    });

    test('updates title on Enter key', async ({ page }) => {
      await clearPostedMessages(page);

      const titleInput = page.locator('[data-testid="title-input"]');
      await titleInput.clear();
      await titleInput.fill('New Title');
      await titleInput.press('Enter');

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'title',
        value: 'New Title',
      });
    });

    test('reverts title on Escape key', async ({ page }) => {
      const titleInput = page.locator('[data-testid="title-input"]');
      await titleInput.clear();
      await titleInput.fill('Temporary Title');
      await titleInput.press('Escape');

      await expect(titleInput).toHaveValue('Sample Task Title');
    });

    test('shows blocked badge when task is blocked', async ({ page }) => {
      await expect(page.locator('[data-testid="blocked-badge"]')).toBeVisible();
    });

    test('long title wraps to multiple lines in textarea', async ({ page }) => {
      const longTitle =
        'This is a very long task title that should wrap to multiple lines in the textarea element instead of being truncated';
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: { ...sampleTask, title: longTitle },
        },
      });
      await page.waitForTimeout(100);

      const titleEl = page.locator('[data-testid="title-input"]');
      await expect(titleEl).toHaveValue(longTitle);

      // Textarea should be taller than a single line (single line ~25px, wrapped should be more)
      const box = await titleEl.boundingBox();
      expect(box).toBeTruthy();
      expect(box!.height).toBeGreaterThan(30);
    });
  });

  test.describe('Status Dropdown', () => {
    test('displays the current status', async ({ page }) => {
      await expect(page.locator('[data-testid="status-select"]')).toHaveValue('In Progress');
    });

    test('sends message when status changes', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="status-select"]').selectOption('Done');

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'status',
        value: 'Done',
      });
    });
  });

  test.describe('Priority Dropdown', () => {
    test('offers the configured priorities and keeps an unconfigured current one', async ({
      page,
    }) => {
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: { ...sampleTask, priority: 'urgent' },
          priorities: [
            { label: 'P0', value: 'p0' },
            { label: 'P1', value: 'p1' },
          ],
        },
      });
      await page.waitForTimeout(50);

      const select = page.locator('[data-testid="priority-select"]');
      await expect(select.locator('option')).toHaveText(['No Priority', 'P0', 'P1', 'Urgent']);
      await expect(select).toHaveValue('urgent');
      await expect(page.locator('[data-testid="priority-icon-urgent"]')).toBeVisible();
    });

    test('displays the current priority', async ({ page }) => {
      await expect(page.locator('[data-testid="priority-select"]')).toHaveValue('medium');
    });

    test('shows priority icon next to select', async ({ page }) => {
      const icon = page.locator('[data-testid="priority-icon-medium"]');
      await expect(icon).toBeVisible();
      await expect(icon).toHaveAttribute('title', 'Medium');
    });

    test('priority icon updates when priority changes', async ({ page }) => {
      // Initially medium
      await expect(page.locator('[data-testid="priority-icon-medium"]')).toBeVisible();

      // Simulate priority change to high by re-sending task data
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: { ...sampleTask, priority: 'high' },
        },
      });
      await page.waitForTimeout(50);

      await expect(page.locator('[data-testid="priority-icon-high"]')).toBeVisible();
      await expect(page.locator('[data-testid="priority-icon-medium"]')).toHaveCount(0);
    });

    test('priority icon disappears when priority is cleared', async ({ page }) => {
      // Initially has a priority icon
      await expect(page.locator('[data-testid="priority-icon-medium"]')).toBeVisible();

      // Simulate priority cleared
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: { ...sampleTask, priority: undefined },
        },
      });
      await page.waitForTimeout(50);

      await expect(page.locator('.priority-icon')).toHaveCount(0);
    });

    test('sends message when priority changes', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="priority-select"]').selectOption('high');

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'priority',
        value: 'high',
      });
    });

    test('sends an empty value when priority is cleared', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="priority-select"]').selectOption('');

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'priority',
        value: '',
      });
    });
  });

  test.describe('Labels', () => {
    test('displays existing labels', async ({ page }) => {
      await expect(page.locator('.label').filter({ hasText: 'bug' })).toBeVisible();
      await expect(page.locator('.label').filter({ hasText: 'urgent' })).toBeVisible();
    });

    test('label text is clickable and sends filterByLabel message', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="label-link-bug"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'filterByLabel',
        label: 'bug',
      });
    });

    test('clicking different labels sends different filterByLabel messages', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="label-link-urgent"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'filterByLabel',
        label: 'urgent',
      });
    });

    test('label link has filter tooltip', async ({ page }) => {
      await expect(page.locator('[data-testid="label-link-bug"]')).toHaveAttribute(
        'title',
        'Filter by bug'
      );
    });

    test('adds a new label on Enter', async ({ page }) => {
      await clearPostedMessages(page);

      const labelInput = page.locator('[data-testid="add-label-input"]');
      await labelInput.fill('new-label');
      await labelInput.press('Enter');

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'labels',
        value: ['bug', 'urgent', 'new-label'],
      });
    });

    test('removes a label when clicking X', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="remove-label-bug"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'labels',
        value: ['urgent'],
      });
    });
  });

  test.describe('Description', () => {
    test('displays the description content with markdown', async ({ page }) => {
      const descriptionView = page.locator('[data-testid="description-view"]');
      await expect(descriptionView).toContainText('sample task description');
      await expect(descriptionView.locator('strong')).toHaveText('markdown');
    });

    test('toggles to edit mode when clicking Edit button', async ({ page }) => {
      await page.locator('[data-testid="edit-description-btn"]').click();

      await expect(page.locator('[data-testid="description-view"]')).not.toBeVisible();
      await expect(page.locator('[data-testid="markdown-editor"]')).toBeVisible();
      await expect(page.locator('[data-testid="edit-description-btn"]')).toHaveText('Done');
    });

    test('toggles to edit mode when clicking description', async ({ page }) => {
      await page.locator('[data-testid="description-view"]').click();

      await expect(page.locator('[data-testid="markdown-editor"]')).toBeVisible();
    });

    test('returns to view mode on Escape', async ({ page }) => {
      await page.locator('[data-testid="edit-description-btn"]').click();
      await expect(page.locator('.TinyMDE')).toBeVisible();
      await page.keyboard.press('Escape');

      await expect(page.locator('[data-testid="description-view"]')).toBeVisible();
      await expect(page.locator('[data-testid="markdown-editor"]')).not.toBeVisible();
    });

    test('flushes the pending description before acknowledging a project switch', async ({
      page,
    }) => {
      await page.getByTestId('edit-description-btn').click();
      await page.locator('.TinyMDE').click();
      await page.keyboard.press('ControlOrMeta+End');
      await clearPostedMessages(page);
      await page.keyboard.type(' Pending');
      await postMessageToWebview(page, { type: 'flushEdits', requestId: 3 });
      await expect
        .poll(() => getPostedMessages(page), { timeout: 850 })
        .toEqual([
          expect.objectContaining({
            type: 'updateField',
            field: 'description',
            value: expect.stringContaining('Pending'),
          }),
          { type: 'editsFlushed', requestId: 3 },
        ]);
    });

    test('sends each save with the text editing started from, and Escape sends that text', async ({
      page,
    }) => {
      await page.locator('[data-testid="edit-description-btn"]').click();
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();
      await tinyMDE.click();
      await page.keyboard.press('ControlOrMeta+End');
      await clearPostedMessages(page);
      await page.keyboard.type(' More.');

      // The autosave carries the text editing started from
      await expect
        .poll(() => getLastPostedMessage(page), { timeout: 3000 })
        .toMatchObject({ type: 'updateField', field: 'description' });
      const autosave = await getLastPostedMessage(page);
      const base = String(autosave?.base);
      expect(base).not.toContain('More.');
      expect(String(autosave?.value)).toBe(`${base} More.`);

      await clearPostedMessages(page);
      await page.keyboard.press('Escape');
      expect(await getLastPostedMessage(page)).toEqual({
        type: 'updateField',
        field: 'description',
        value: base,
        base,
      });
      // Restoring the editor's content queues no second save
      await page.waitForTimeout(1200);
      expect(await getPostedMessages(page)).toHaveLength(1);
    });

    test('exits edit mode when clicking outside the editor', async ({ page }) => {
      await page.locator('[data-testid="edit-description-btn"]').click();
      await expect(page.locator('[data-testid="markdown-editor"]')).toBeVisible();

      // Click outside the editor (on the task ID in the header)
      await page.locator('[data-testid="task-id"]').click();

      await expect(page.locator('[data-testid="description-view"]')).toBeVisible();
      await expect(page.locator('[data-testid="markdown-editor"]')).not.toBeVisible();
    });

    test('sends message when clicking Done', async ({ page }) => {
      await page.locator('[data-testid="edit-description-btn"]').click();
      // Wait for TinyMDE to initialize and type into it
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();
      await tinyMDE.click();
      await selectAllInTinyMDE(page);
      await page.keyboard.type('New description');
      await clearPostedMessages(page);
      await page.locator('[data-testid="edit-description-btn"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'description',
        value: 'New description',
        base: expect.any(String),
      });
    });

    test('exits edit mode and shows new description when switching tasks', async ({ page }) => {
      // Enter edit mode on TASK-1
      await page.locator('[data-testid="edit-description-btn"]').click();
      await expect(page.locator('[data-testid="markdown-editor"]')).toBeVisible();

      // Switch to a different task
      await postMessageToWebview(page, { type: 'taskData', data: secondTaskData });
      await page.waitForTimeout(50);

      // Should exit edit mode and show the new task's description
      await expect(page.locator('[data-testid="description-view"]')).toBeVisible();
      await expect(page.locator('[data-testid="markdown-editor"]')).not.toBeVisible();
      await expect(page.locator('[data-testid="description-view"]')).toContainText(
        'Completely different description'
      );
      // Button should say "Edit" not "Done"
      await expect(page.locator('[data-testid="edit-description-btn"]')).toHaveText('Edit');
    });

    test('stays in edit mode when description is echoed back after save', async ({ page }) => {
      // Enter edit mode
      await page.locator('[data-testid="edit-description-btn"]').click();
      const editorContainer = page.locator('[data-testid="markdown-editor"]');
      await expect(editorContainer).toBeVisible();

      // Type something new in TinyMDE
      const tinyMDE = page.locator('.TinyMDE');
      await tinyMDE.click();
      await selectAllInTinyMDE(page);
      await page.keyboard.type('Updated description text');

      // Simulate the extension echoing back the saved description (same task ID)
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: { ...sampleTask, description: 'Updated description text' },
          descriptionHtml: '<p>Updated description text</p>',
        },
      });
      await page.waitForTimeout(50);

      // Should still be in edit mode with the editor visible
      await expect(editorContainer).toBeVisible();
      await expect(page.locator('[data-testid="description-view"]')).not.toBeVisible();
      await expect(page.locator('[data-testid="edit-description-btn"]')).toHaveText('Done');
    });

    test('editor content is NOT reset when extension echoes back saved content', async ({
      page,
    }) => {
      // This reproduces a cursor-jump / content-reset bug:
      // 1. User types in editor
      // 2. Debounce fires (1000ms), sends updateField to extension
      // 3. Extension writes file, re-parses, sends taskData back
      // 4. content prop changes → $effect.pre fires → editor.setContent() resets cursor

      // Enter edit mode
      await page.locator('[data-testid="edit-description-btn"]').click();
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();

      // Type appended text at the end (don't replace all)
      await tinyMDE.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' APPENDED_TEXT');

      // Read the editor content BEFORE echo-back
      const contentBefore = await tinyMDE.textContent();
      expect(contentBefore).toContain('APPENDED_TEXT');

      // Wait for debounce to fire (1000ms + buffer)
      await page.waitForTimeout(1200);

      // Verify debounce fired by checking for updateField message
      const messages = await getPostedMessages(page);
      const updateMsg = messages.find((m) => m.type === 'updateField' && m.field === 'description');
      expect(updateMsg).toBeTruthy();

      // NOW simulate extension echoing back the saved content
      const echoedDescription = updateMsg!.value as string;
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: { ...sampleTask, description: echoedDescription },
          descriptionHtml: `<p>${echoedDescription}</p>`,
        },
      });
      await page.waitForTimeout(100);

      // CRITICAL: The editor content must still contain APPENDED_TEXT
      const contentAfter = await tinyMDE.textContent();
      expect(contentAfter).toContain('APPENDED_TEXT');

      // Now type MORE text — it should append where the cursor was, not at the top
      await page.keyboard.type(' AND_MORE');
      const contentFinal = await tinyMDE.textContent();

      // If cursor was reset to top, "AND_MORE" would appear before the original text
      // If cursor stayed at end, it appears after APPENDED_TEXT
      expect(contentFinal).toContain('APPENDED_TEXT AND_MORE');
    });

    test('toolbar button click does not reset cursor position', async ({ page }) => {
      // Toolbar buttons apply formatting then fire a change event.
      // Verifies that clicking a toolbar button doesn't cause cursor to jump
      // after the debounce fires and the extension echoes back content.

      // Enter edit mode
      await page.locator('[data-testid="edit-description-btn"]').click();
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();

      // Type text at the end
      await tinyMDE.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' MARKER');
      await page.waitForTimeout(50);

      // Click a toolbar button (bold). This applies formatting at cursor.
      const boldButton = page.locator('.TMCommandButton').first();
      await boldButton.click();
      await page.waitForTimeout(50);

      // IMPORTANT: Click back into the editor to restore focus (toolbar took it),
      // but do NOT press End — just click at the end of the text.
      // Actually, after clicking bold, type directly to see where cursor lands.
      // First, re-focus the editor content area:
      await tinyMDE.click();
      // Don't press End — we want to see where the cursor naturally is

      // Wait for debounce to fire
      await page.waitForTimeout(1200);

      // Simulate extension echo-back
      const messages = await getPostedMessages(page);
      const updateMsg = messages.find((m) => m.type === 'updateField' && m.field === 'description');
      if (updateMsg) {
        await postMessageToWebview(page, {
          type: 'taskData',
          data: {
            ...sampleTaskData,
            task: { ...sampleTask, description: updateMsg.value as string },
            descriptionHtml: `<p>${updateMsg.value}</p>`,
          },
        });
        await page.waitForTimeout(100);
      }

      // Type more without re-establishing cursor — just type directly
      await page.keyboard.type('PROBE');
      const contentFinal = await tinyMDE.textContent();

      // The PROBE text should NOT appear at the very start (cursor jumped to top)
      expect(contentFinal).not.toMatch(/^PROBE/);
      // Content should still have our original text
      expect(contentFinal).toContain('MARKER');
      expect(contentFinal).toContain('PROBE');
    });

    test('debounce firing does not reset cursor position', async ({ page }) => {
      // Verifies that when the debounce callback fires (updating lastSetContent
      // and calling onUpdate), it does NOT trigger $effect.pre or reset the cursor.

      // Enter edit mode
      await page.locator('[data-testid="edit-description-btn"]').click();
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();

      // Type text at the end
      await tinyMDE.click();
      await page.keyboard.press('End');
      await page.keyboard.type(' TYPED');

      // Wait for debounce to fire
      await page.waitForTimeout(1200);

      // Type more text — should appear right after " TYPED", not at the top
      await page.keyboard.type('_AFTER');
      const content = await tinyMDE.textContent();
      expect(content).toContain('TYPED_AFTER');
    });
  });

  test.describe('Markdown editor checklist continuation', () => {
    test('autosaves the visible continuation when the user pauses after Enter', async ({
      page,
    }) => {
      await page.getByTestId('edit-description-btn').click();
      const editor = page.locator('.TinyMDE');
      await editor.click();
      await selectAllInTinyMDE(page);
      await page.keyboard.type('- [ ] first item');
      await clearPostedMessages(page);
      await page.keyboard.press('Enter');
      await expect(editor.locator(':scope > div').last()).toHaveText('- [ ]');
      await expect
        .poll(() => getLastPostedMessage(page))
        .toMatchObject({
          type: 'updateField',
          field: 'description',
          value: '- [ ] first item\n- [ ] ',
        });
    });

    test('continues checklist items when pressing Enter', async ({ page }) => {
      await page.locator('[data-testid="edit-description-btn"]').click();
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();
      await tinyMDE.click();

      // Clear existing content and type a checklist item
      await selectAllInTinyMDE(page);
      await page.keyboard.type('- [ ] first item');
      await page.keyboard.press('Enter');
      // Wait for the setTimeout to fire
      await page.waitForTimeout(50);

      // The new line should auto-continue with "- [ ] "
      await page.keyboard.type('second item');

      const content = await tinyMDE.textContent();
      // TinyMDE renders each line as a div, so textContent concatenates without newlines.
      // Check that both checklist items appear.
      expect(content).toContain('first item');
      expect(content).toContain('second item');

      // Verify the actual editor content has checklist syntax on both lines
      const rawContent = await page.evaluate(() => {
        const editorEl = document.querySelector('.TinyMDE') as HTMLElement;
        const lines = editorEl?.querySelectorAll(':scope > div');
        return Array.from(lines || []).map((l) => l.textContent);
      });
      expect(rawContent).toContain('- [ ] first item');
      expect(rawContent).toContain('- [ ] second item');
    });

    test('clears empty checklist item on Enter (same as bullet behavior)', async ({ page }) => {
      await page.locator('[data-testid="edit-description-btn"]').click();
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();
      await tinyMDE.click();

      // Type a checklist item, press Enter to continue, then Enter again on empty
      await selectAllInTinyMDE(page);
      await page.keyboard.type('- [ ] only item');
      await page.keyboard.press('Enter');
      // Wait for checklist continuation patch
      await page.waitForTimeout(50);
      // Now we're on a new "- [ ] " line — press Enter again without typing
      await page.keyboard.press('Enter');
      await page.waitForTimeout(50);

      // The empty checklist continuation should be cleared
      const rawContent = await page.evaluate(() => {
        const editorEl = document.querySelector('.TinyMDE') as HTMLElement;
        const lines = editorEl?.querySelectorAll(':scope > div');
        return Array.from(lines || []).map((l) => l.textContent);
      });
      expect(rawContent).toContain('- [ ] only item');
      // The empty checklist line should have been cleared to just ""
      expect(rawContent).not.toContain('- [ ] ');
      await expect
        .poll(() => getLastPostedMessage(page))
        .toMatchObject({
          type: 'updateField',
          field: 'description',
          value: '- [ ] only item\n\n',
        });
    });

    test('clicking inside a checklist marker places the caret without toggling it', async ({
      page,
    }) => {
      // Regression guard: tiny-markdown-editor 0.2.35 added click-to-toggle on
      // `[ ]` markers, which (without matching styling) silently flipped
      // checkboxes and triggered a save when users just positioned the caret.
      await page.locator('[data-testid="edit-description-btn"]').click();
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();
      await tinyMDE.click();

      await selectAllInTinyMDE(page);
      await page.keyboard.type('- [ ] keep me unchecked');

      // Click on the space character between the brackets (offset 3 of "- [ ] ...").
      const point = await page.evaluate(() => {
        const line = document.querySelector('.TinyMDE > div') as HTMLElement;
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let remaining = 3;
        let node = walker.nextNode() as Text | null;
        while (node && remaining >= node.length) {
          remaining -= node.length;
          node = walker.nextNode() as Text | null;
        }
        if (!node) return null;
        const range = document.createRange();
        range.setStart(node, remaining);
        range.setEnd(node, remaining + 1);
        const rect = range.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      expect(point).not.toBeNull();
      await page.mouse.click(point!.x, point!.y);
      await page.waitForTimeout(50);

      const rawContent = await page.evaluate(() => {
        const editorEl = document.querySelector('.TinyMDE') as HTMLElement;
        const lines = editorEl?.querySelectorAll(':scope > div');
        return Array.from(lines || []).map((l) => l.textContent);
      });
      expect(rawContent).toContain('- [ ] keep me unchecked');
    });

    test('regular bullet list continuation still works', async ({ page }) => {
      await page.locator('[data-testid="edit-description-btn"]').click();
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();
      await tinyMDE.click();

      // Type a regular bullet list item
      await selectAllInTinyMDE(page);
      await page.keyboard.type('- regular item');
      await page.keyboard.press('Enter');
      await page.keyboard.type('another item');

      const rawContent = await page.evaluate(() => {
        const editorEl = document.querySelector('.TinyMDE') as HTMLElement;
        const lines = editorEl?.querySelectorAll(':scope > div');
        return Array.from(lines || []).map((l) => l.textContent);
      });
      expect(rawContent).toContain('- regular item');
      expect(rawContent).toContain('- another item');
      // Should NOT have checklist syntax
      expect(rawContent).not.toContain('- [ ]');
    });

    test('plain text Enter does not add bullets', async ({ page }) => {
      await page.locator('[data-testid="edit-description-btn"]').click();
      const tinyMDE = page.locator('.TinyMDE');
      await expect(tinyMDE).toBeVisible();
      await tinyMDE.click();

      await selectAllInTinyMDE(page);
      await page.keyboard.type('plain text');
      await page.keyboard.press('Enter');
      await page.keyboard.type('more text');

      const rawContent = await page.evaluate(() => {
        const editorEl = document.querySelector('.TinyMDE') as HTMLElement;
        const lines = editorEl?.querySelectorAll(':scope > div');
        return Array.from(lines || []).map((l) => l.textContent);
      });
      expect(rawContent).toContain('plain text');
      expect(rawContent).toContain('more text');
      expect(rawContent).not.toContain('- ');
    });
  });

  test.describe('Acceptance Criteria', () => {
    test('displays progress indicator', async ({ page }) => {
      await expect(page.locator('[data-testid="acceptanceCriteria-progress"]')).toContainText(
        '1 of 2 complete'
      );
    });

    test('displays checklist items with correct state', async ({ page }) => {
      await expect(page.locator('[data-testid="acceptanceCriteria-item-1"]')).toHaveClass(
        /checked/
      );
      await expect(page.locator('[data-testid="acceptanceCriteria-item-2"]')).not.toHaveClass(
        /checked/
      );
    });

    test('sends toggle message when clicking checkbox', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="acceptanceCriteria-toggle-2"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'toggleChecklistItem',
        listType: 'acceptanceCriteria',
        itemId: 2,
        itemText: 'Second acceptance criterion',
        itemChecked: false,
      });
    });

    test('clicking item text enters inline edit mode', async ({ page }) => {
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();

      const input = page.locator('[data-testid="acceptanceCriteria-item-input-2"]');
      await expect(input).toBeVisible();
      await expect(input).toHaveValue('Second acceptance criterion');
    });

    test('saves edited item text on blur and sends updateField', async ({ page }) => {
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();
      const input = page.locator('[data-testid="acceptanceCriteria-item-input-2"]');
      await input.clear();
      await input.fill('Updated criterion');
      await clearPostedMessages(page);
      await input.blur();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'acceptanceCriteria',
        value: '- [x] #1 First acceptance criterion\n- [ ] #2 Updated criterion',
      });
    });

    test('saves an edit to its item when a refresh reorders the list', async ({ page }) => {
      // Items are numbered by position: a refresh that swaps them must not move the edit to
      // the other item. The editor follows its item; moving it blurs the input, which saves
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();
      await page.locator('[data-testid="acceptanceCriteria-item-input-2"]').fill('Edited second');
      await clearPostedMessages(page);
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: {
            ...sampleTask,
            acceptanceCriteria: [
              { id: 1, text: 'Second acceptance criterion', checked: false },
              { id: 2, text: 'First acceptance criterion', checked: true },
            ],
          },
        },
      });
      const input = page.locator('[data-testid="acceptanceCriteria-item-input-1"]');
      if (await input.isVisible()) await input.press('Enter');

      await expect
        .poll(async () => (await getPostedMessages(page)).filter((m) => m.type === 'updateField'))
        .toEqual([
          {
            type: 'updateField',
            field: 'acceptanceCriteria',
            value: '- [ ] #1 Edited second\n- [x] #2 First acceptance criterion',
          },
        ]);
      await expect(page.locator('[data-testid="acceptanceCriteria-item-input-2"]')).toHaveCount(0);
    });

    test('drops an edit when a refresh leaves it no single item to go to', async ({ page }) => {
      const twins = (second: string) => ({
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: {
            ...sampleTask,
            acceptanceCriteria: [
              { id: 1, text: 'Verify', checked: false },
              { id: 2, text: second, checked: false },
            ],
          },
        },
      });
      await postMessageToWebview(page, twins('Verify'));
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();
      await page.locator('[data-testid="acceptanceCriteria-item-input-2"]').fill('Edited');
      await clearPostedMessages(page);
      // The edited item is renamed on disk; the other Verify must not take the edit
      await postMessageToWebview(page, twins('Renamed on disk'));

      await expect(page.locator('.checklist-item-input')).toHaveCount(0);
      const messages = await getPostedMessages(page);
      expect(messages.filter((m) => m.type === 'updateField')).toHaveLength(0);
    });

    test('clicking the checkbox of the item being edited saves the edit and the toggle together', async ({
      page,
    }) => {
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();
      const input = page.locator('[data-testid="acceptanceCriteria-item-input-2"]');
      await input.fill('Edited and checked');
      await clearPostedMessages(page);

      await page.locator('[data-testid="acceptanceCriteria-toggle-2"]').click();

      // One write, so neither undoes the other
      const messages = await getPostedMessages(page);
      expect(messages).toEqual([
        {
          type: 'updateField',
          field: 'acceptanceCriteria',
          value: '- [x] #1 First acceptance criterion\n- [x] #2 Edited and checked',
        },
      ]);
      await expect(input).toHaveCount(0);
    });

    test('clicking the edited item checkbox with the text unchanged is a plain toggle', async ({
      page,
    }) => {
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();
      await clearPostedMessages(page);

      await page.locator('[data-testid="acceptanceCriteria-toggle-2"]').click();

      // No rewrite of the list: only that checkbox changes
      const messages = await getPostedMessages(page);
      expect(messages).toEqual([
        {
          type: 'toggleChecklistItem',
          listType: 'acceptanceCriteria',
          itemId: 2,
          itemText: 'Second acceptance criterion',
          itemChecked: false,
        },
      ]);
      await expect(page.locator('.checklist-item-input')).toHaveCount(0);
    });

    test('a toggle right after saving a rename names the saved text', async ({ page }) => {
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();
      await page.locator('[data-testid="acceptanceCriteria-item-input-2"]').fill('Renamed');
      await page.locator('[data-testid="acceptanceCriteria-item-input-2"]').press('Enter');
      await clearPostedMessages(page);

      // The view has not refreshed yet; the file already holds the new text
      await page.locator('[data-testid="acceptanceCriteria-toggle-2"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'toggleChecklistItem',
        listType: 'acceptanceCriteria',
        itemId: 2,
        itemText: 'Renamed',
        itemChecked: false,
      });
    });

    test('a refresh ends the saved rename, so later toggles name the text shown', async ({
      page,
    }) => {
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();
      await page.locator('[data-testid="acceptanceCriteria-item-input-2"]').fill('Renamed');
      await page.locator('[data-testid="acceptanceCriteria-item-input-2"]').press('Enter');
      // The refresh shows the old text again (renamed back elsewhere)
      await postMessageToWebview(page, { type: 'taskData', data: sampleTaskData });
      await clearPostedMessages(page);

      await page.locator('[data-testid="acceptanceCriteria-toggle-2"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'toggleChecklistItem',
        listType: 'acceptanceCriteria',
        itemId: 2,
        itemText: 'Second acceptance criterion',
        itemChecked: false,
      });
    });

    test('drops an edit when same-text items swap on disk', async ({ page }) => {
      const verify = (firstChecked: boolean) => ({
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: {
            ...sampleTask,
            acceptanceCriteria: [
              { id: 1, text: 'Verify', checked: firstChecked },
              { id: 2, text: 'Verify', checked: !firstChecked },
            ],
          },
        },
      });
      await postMessageToWebview(page, verify(false));
      await page.locator('[data-testid="acceptanceCriteria-item-1"] .checklist-text').click();
      await page.locator('[data-testid="acceptanceCriteria-item-input-1"]').fill('Edited');
      await clearPostedMessages(page);
      // The checked Verify moves up: it is not the item being edited
      await postMessageToWebview(page, verify(true));
      await page.locator('body').click();

      const messages = await getPostedMessages(page);
      expect(messages.filter((m) => m.type === 'updateField')).toHaveLength(0);
    });

    test('never saves an edit into another task that loads with the same item text', async ({
      page,
    }) => {
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();
      await page
        .locator('[data-testid="acceptanceCriteria-item-input-2"]')
        .fill('Draft for TASK-1');
      await clearPostedMessages(page);
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: {
            ...sampleTask,
            id: 'TASK-9',
            filePath: '/test/backlog/tasks/task-9.md',
            acceptanceCriteria: [
              { id: 1, text: 'Second acceptance criterion', checked: false },
              { id: 2, text: 'Something else', checked: false },
            ],
          },
        },
      });
      await page.locator('body').click();

      const messages = await getPostedMessages(page);
      expect(messages.filter((m) => m.type === 'updateField')).toHaveLength(0);
    });

    test('cancels edit on Escape without saving', async ({ page }) => {
      await page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text').click();
      const input = page.locator('[data-testid="acceptanceCriteria-item-input-2"]');
      await input.clear();
      await input.fill('Should not save');
      await clearPostedMessages(page);
      await input.press('Escape');

      // Input should be gone, original text shown
      await expect(input).not.toBeVisible();
      await expect(
        page.locator('[data-testid="acceptanceCriteria-item-2"] .checklist-text')
      ).toHaveText('Second acceptance criterion');
      // No message sent
      const messages = await getPostedMessages(page);
      expect(messages).toHaveLength(0);
    });

    test('adds new item via add input', async ({ page }) => {
      const addInput = page.locator('[data-testid="acceptanceCriteria-add-input"]');
      await addInput.fill('Third criterion');
      await clearPostedMessages(page);
      await addInput.press('Enter');

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'acceptanceCriteria',
        value:
          '- [x] #1 First acceptance criterion\n- [ ] #2 Second acceptance criterion\n- [ ] #3 Third criterion',
      });
    });

    test('deletes item and renumbers remaining', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="acceptanceCriteria-delete-1"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'acceptanceCriteria',
        value: '- [ ] #1 Second acceptance criterion',
      });
    });
  });

  test.describe('Definition of Done', () => {
    test('displays progress indicator', async ({ page }) => {
      await expect(page.locator('[data-testid="definitionOfDone-progress"]')).toContainText(
        '0 of 1 complete'
      );
    });

    test('sends toggle message when clicking checkbox', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="definitionOfDone-toggle-1"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'toggleChecklistItem',
        listType: 'definitionOfDone',
        itemId: 1,
        itemText: 'Tests pass',
        itemChecked: false,
      });
    });

    test('adds new item via add input', async ({ page }) => {
      const addInput = page.locator('[data-testid="definitionOfDone-add-input"]');
      await addInput.fill('Code reviewed');
      await clearPostedMessages(page);
      await addInput.press('Enter');

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'definitionOfDone',
        value: '- [ ] #1 Tests pass\n- [ ] #2 Code reviewed',
      });
    });
  });

  test.describe('Implementation Plan', () => {
    test('shows empty placeholder when plan is absent', async ({ page }) => {
      await expect(page.locator('[data-testid="implementationPlan-view"]')).toContainText(
        'No plan'
      );
    });

    test('displays plan content when provided', async ({ page }) => {
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: { ...sampleTask, implementationPlan: '1. First step\n2. Second step' },
          planHtml: '<ol><li>First step</li><li>Second step</li></ol>',
        },
      });
      await page.waitForTimeout(50);

      const planView = page.locator('[data-testid="implementationPlan-view"]');
      await expect(planView).toContainText('First step');
      await expect(planView).toContainText('Second step');
    });

    test('toggles to edit mode and sends updateField for implementationPlan', async ({ page }) => {
      await page.locator('[data-testid="edit-implementationPlan-btn"]').click();
      await expect(
        page.locator('[data-testid="implementationPlan-section"] [data-testid="markdown-editor"]')
      ).toBeVisible();
      await expect(page.locator('[data-testid="edit-implementationPlan-btn"]')).toHaveText('Done');

      const tinyMDE = page.locator('[data-testid="implementationPlan-section"] .TinyMDE');
      await tinyMDE.click();
      await selectAllInTinyMDE(page);
      await page.keyboard.type('New plan content');
      await clearPostedMessages(page);
      await page.locator('[data-testid="edit-implementationPlan-btn"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'implementationPlan',
        value: 'New plan content',
        base: expect.any(String),
      });
    });
  });

  test.describe('Implementation Notes', () => {
    test('shows empty placeholder when notes are absent', async ({ page }) => {
      await expect(page.locator('[data-testid="implementationNotes-view"]')).toContainText(
        'No notes'
      );
    });

    test('displays notes content when provided', async ({ page }) => {
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: { ...sampleTask, implementationNotes: 'Used approach X.' },
          notesHtml: '<p>Used approach X.</p>',
        },
      });
      await page.waitForTimeout(50);

      await expect(page.locator('[data-testid="implementationNotes-view"]')).toContainText(
        'Used approach X.'
      );
    });

    test('toggles to edit mode and sends updateField for implementationNotes', async ({ page }) => {
      await page.locator('[data-testid="edit-implementationNotes-btn"]').click();
      await expect(
        page.locator('[data-testid="implementationNotes-section"] [data-testid="markdown-editor"]')
      ).toBeVisible();

      const tinyMDE = page.locator('[data-testid="implementationNotes-section"] .TinyMDE');
      await tinyMDE.click();
      await selectAllInTinyMDE(page);
      await page.keyboard.type('Updated notes');
      await clearPostedMessages(page);
      await page.locator('[data-testid="edit-implementationNotes-btn"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'implementationNotes',
        value: 'Updated notes',
        base: expect.any(String),
      });
    });
  });

  test.describe('Final Summary', () => {
    test('shows final summary section for editable tasks (even when empty)', async ({ page }) => {
      await expect(page.locator('[data-testid="finalSummary-section"]')).toBeVisible();
      await expect(page.locator('[data-testid="finalSummary-view"]')).toContainText('No summary');
    });

    test('hides final summary section in read-only mode when empty', async ({ page }) => {
      await postMessageToWebview(page, { type: 'taskData', data: readOnlyTaskData });
      await page.waitForTimeout(50);

      await expect(page.locator('[data-testid="finalSummary-section"]')).toHaveCount(0);
    });

    test('shows final summary section in read-only mode when populated', async ({ page }) => {
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...readOnlyTaskData,
          task: { ...readOnlyTaskData.task, finalSummary: 'Completed with Z.' },
          finalSummaryHtml: '<p>Completed with Z.</p>',
        },
      });
      await page.waitForTimeout(50);

      await expect(page.locator('[data-testid="finalSummary-section"]')).toBeVisible();
      await expect(page.locator('[data-testid="finalSummary-view"]')).toContainText(
        'Completed with Z.'
      );
    });

    test('toggles to edit mode and sends updateField for finalSummary', async ({ page }) => {
      await page.locator('[data-testid="edit-finalSummary-btn"]').click();
      await expect(
        page.locator('[data-testid="finalSummary-section"] [data-testid="markdown-editor"]')
      ).toBeVisible();

      const tinyMDE = page.locator('[data-testid="finalSummary-section"] .TinyMDE');
      await tinyMDE.click();
      await selectAllInTinyMDE(page);
      await page.keyboard.type('Summary text');
      await clearPostedMessages(page);
      await page.locator('[data-testid="edit-finalSummary-btn"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'finalSummary',
        value: 'Summary text',
        base: expect.any(String),
      });
    });
  });

  test.describe('Actions', () => {
    test('sends openFile message when clicking Open Markdown', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="open-file-btn"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({ type: 'openFile' });
    });

    test('sends archiveTask message when clicking Archive', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="archive-btn"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({ type: 'archiveTask', taskId: 'TASK-1' });
    });
  });

  test.describe('Dependencies', () => {
    test('does not show "None" placeholders for empty blocked-by/blocks in editable mode', async ({
      page,
    }) => {
      await postMessageToWebview(page, {
        type: 'taskData',
        data: sampleTaskDataWithEmptyRelationships,
      });
      await page.waitForTimeout(50);

      await expect(page.locator('[data-testid="blocked-by"] .empty-value')).toHaveCount(0);
      await expect(page.locator('[data-testid="blocks"] .empty-value')).toHaveCount(0);
    });

    test('limits visible dependency suggestions to 10 items', async ({ page }) => {
      await postMessageToWebview(page, {
        type: 'taskData',
        data: sampleTaskDataWithManyLinkableTasks,
      });
      await page.waitForTimeout(50);

      await page.locator('[data-testid="add-blocked-by-input"]').focus();
      await expect(page.locator('[data-testid="blocked-by-suggestions"]')).toBeVisible();
      await expect(page.locator('[data-testid^="blocked-by-suggestion-"]')).toHaveCount(10);
    });

    test('adds blocked-by link from picker and posts addBlockedByLink', async ({ page }) => {
      await clearPostedMessages(page);

      const addBlockedByInput = page.locator('[data-testid="add-blocked-by-input"]');
      await addBlockedByInput.fill('TASK-4');
      await addBlockedByInput.press('Enter');

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'addBlockedByLink',
        taskId: 'TASK-4',
      });
    });

    test('adds blocks link from picker and posts addBlocksLink', async ({ page }) => {
      await clearPostedMessages(page);

      const addBlocksInput = page.locator('[data-testid="add-blocks-input"]');
      await addBlocksInput.fill('TASK-4');
      await page.locator('[data-testid="add-blocks-btn"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'addBlocksLink',
        taskId: 'TASK-4',
      });
    });

    test('prevents duplicate blocked-by link submissions', async ({ page }) => {
      await clearPostedMessages(page);

      const addBlockedByInput = page.locator('[data-testid="add-blocked-by-input"]');
      await addBlockedByInput.fill('TASK-2');
      await addBlockedByInput.press('Enter');

      const messages = await getPostedMessages(page);
      expect(messages).toHaveLength(0);
    });

    test('sends openTask message when clicking a blocked-by link', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="dependency-link-TASK-2"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'openTask',
        taskId: 'TASK-2',
      });
    });

    test('sends openTask message when clicking a blocks link', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="blocks-link-TASK-3"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'openTask',
        taskId: 'TASK-3',
      });
    });

    test('sends openTask message when clicking anywhere on a subtask row', async ({ page }) => {
      await postMessageToWebview(page, { type: 'taskData', data: sampleTaskDataWithSubtasks });
      await page.waitForTimeout(50);
      await clearPostedMessages(page);

      await page.locator('[data-testid="subtask-item-TASK-1.2"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'openTask',
        taskId: 'TASK-1.2',
      });
    });

    test('shows warning indicator for missing dependency links', async ({ page }) => {
      await postMessageToWebview(page, {
        type: 'taskData',
        data: sampleTaskDataWithMissingDependency,
      });
      await page.waitForTimeout(50);

      await expect(page.locator('[data-testid="missing-dependency-warning-TASK-2"]')).toBeVisible();
    });

    test('click × on blocked-by chip sends removeBlockedByLink message', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="remove-blocked-by-TASK-2"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'removeBlockedByLink',
        taskId: 'TASK-2',
      });
    });

    test('click × on blocks chip sends removeBlocksLink message', async ({ page }) => {
      await clearPostedMessages(page);

      await page.locator('[data-testid="remove-blocks-TASK-3"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'removeBlocksLink',
        taskId: 'TASK-3',
      });
    });

    test('dependency remove buttons hidden in read-only mode', async ({ page }) => {
      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          isReadOnly: true,
          readOnlyReason: 'Task is from feature/other and is read-only.',
        },
      });
      await page.waitForTimeout(50);

      await expect(page.locator('[data-testid="remove-blocked-by-TASK-2"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="remove-blocks-TASK-3"]')).toHaveCount(0);
    });
  });

  test.describe('Label autocomplete dropdown', () => {
    test('shows filtered suggestions on focus', async ({ page }) => {
      const input = page.locator('[data-testid="add-label-input"]');
      await input.focus();

      // Should show suggestions excluding already-added labels
      await expect(page.locator('[data-testid="label-suggestions"]')).toBeVisible();
      // 'bug' and 'urgent' are already on the task, only 'feature' should show
      await expect(page.locator('[data-testid="label-suggestion-feature"]')).toBeVisible();
      await expect(page.locator('[data-testid="label-suggestion-bug"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="label-suggestion-urgent"]')).toHaveCount(0);
    });

    test('clicking suggestion adds label', async ({ page }) => {
      await clearPostedMessages(page);

      const input = page.locator('[data-testid="add-label-input"]');
      await input.focus();
      await page.locator('[data-testid="label-suggestion-feature"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'labels',
        value: ['bug', 'urgent', 'feature'],
      });
    });

    test('dropdown closes on blur', async ({ page }) => {
      const input = page.locator('[data-testid="add-label-input"]');
      await input.focus();
      await expect(page.locator('[data-testid="label-suggestions"]')).toBeVisible();

      await input.blur();
      await page.waitForTimeout(200);
      await expect(page.locator('[data-testid="label-suggestions"]')).toHaveCount(0);
    });
  });

  test.describe('Assignee autocomplete dropdown', () => {
    test('shows filtered suggestions on focus', async ({ page }) => {
      const input = page.locator('[data-testid="add-assignee-input"]');
      await input.focus();

      await expect(page.locator('[data-testid="assignee-suggestions"]')).toBeVisible();
      // '@alice' is already assigned, only '@bob' should show
      await expect(page.locator('[data-testid="assignee-suggestion-@bob"]')).toBeVisible();
      await expect(page.locator('[data-testid="assignee-suggestion-@alice"]')).toHaveCount(0);
    });

    test('clicking suggestion adds assignee', async ({ page }) => {
      await clearPostedMessages(page);

      const input = page.locator('[data-testid="add-assignee-input"]');
      await input.focus();
      await page.locator('[data-testid="assignee-suggestion-@bob"]').click();

      const message = await getLastPostedMessage(page);
      expect(message).toEqual({
        type: 'updateField',
        field: 'assignee',
        value: ['@alice', '@bob'],
      });
    });

    test('dropdown closes on blur', async ({ page }) => {
      const input = page.locator('[data-testid="add-assignee-input"]');
      await input.focus();
      await expect(page.locator('[data-testid="assignee-suggestions"]')).toBeVisible();

      await input.blur();
      await page.waitForTimeout(200);
      await expect(page.locator('[data-testid="assignee-suggestions"]')).toHaveCount(0);
    });
  });

  test('sends refresh message on mount', async ({ page }) => {
    // Need a fresh page to capture the initial refresh message
    await installVsCodeMock(page);
    await page.goto('/task-detail.html');
    await page.waitForTimeout(200);

    const message = await getLastPostedMessage(page);
    expect(message).toEqual({ type: 'refresh' });
  });

  test.describe('Read-only cross-branch mode', () => {
    test.beforeEach(async ({ page }) => {
      await installVsCodeMock(page);
      await page.goto('/task-detail.html');
      await page.waitForTimeout(100);
      await postMessageToWebview(page, { type: 'taskData', data: readOnlyTaskData });
      await page.waitForTimeout(50);
    });

    test('shows read-only banner with branch context', async ({ page }) => {
      await expect(page.locator('[data-testid="readonly-banner"]')).toContainText(
        'feature/filter-fix'
      );
    });

    test('disables mutating controls', async ({ page }) => {
      await expect(page.locator('[data-testid="title-input"]')).toBeDisabled();
      await expect(page.locator('[data-testid="status-select"]')).toBeDisabled();
      await expect(page.locator('[data-testid="priority-select"]')).toBeDisabled();
      await expect(page.locator('[data-testid="add-label-input"]')).toBeDisabled();
      await expect(page.locator('[data-testid="add-blocked-by-input"]')).toBeDisabled();
      await expect(page.locator('[data-testid="add-blocks-input"]')).toBeDisabled();
      await expect(page.locator('[data-testid="archive-btn"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="add-subtask-btn"]')).toBeDisabled();
    });
  });

  test.describe('Archived task (read-only, upstream v1.54+)', () => {
    test.beforeEach(async ({ page }) => {
      await installVsCodeMock(page);
      await page.goto('/task-detail.html');
      await page.waitForTimeout(100);
      await postMessageToWebview(page, {
        type: 'taskData',
        data: { ...sampleTaskData, isArchived: true },
      });
      await page.waitForTimeout(50);
    });

    test('disables editing but keeps restore and delete', async ({ page }) => {
      await expect(page.locator('[data-testid="title-input"]')).toBeDisabled();
      await expect(page.locator('[data-testid="status-select"]')).toBeDisabled();
      await expect(page.locator('[data-testid="priority-select"]')).toBeDisabled();
      await expect(page.locator('[data-testid="add-label-input"]')).toBeDisabled();
      await expect(page.locator('[data-testid="add-blocked-by-input"]')).toBeDisabled();
      await expect(page.locator('[data-testid="archive-btn"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="restore-btn"]')).toBeVisible();
      await expect(page.locator('[data-testid="delete-permanently-btn"]')).toBeVisible();
      await expect(page.locator('[data-testid="readonly-banner"]')).toHaveCount(0);
      await expect(page.getByText('Archived — read-only')).toBeVisible();
    });

    test('identifies completed records as read-only and allows restoring', async ({ page }) => {
      await postMessageToWebview(page, {
        type: 'taskData',
        data: { ...sampleTaskData, task: { ...sampleTask, folder: 'completed' }, isArchived: true },
      });
      await expect(page.locator('.archived-banner')).toContainText('Completed');
      await expect(page.getByTestId('status-select')).toBeDisabled();
      await page.getByTestId('restore-btn').click();
      await expect
        .poll(() => getLastPostedMessage(page))
        .toEqual({ type: 'restoreTask', taskId: sampleTask.id });
    });
    test('restore sends restoreTask', async ({ page }) => {
      await page.locator('[data-testid="restore-btn"]').click();
      const message = await getLastPostedMessage(page);
      expect(message).toEqual({ type: 'restoreTask', taskId: sampleTaskData.task.id });
    });
  });

  test.describe('Active task actions', () => {
    test('offers Archive but not Delete (upstream deletes only archived tasks)', async ({
      page,
    }) => {
      await installVsCodeMock(page);
      await page.goto('/task-detail.html');
      await page.waitForTimeout(100);
      await postMessageToWebview(page, { type: 'taskData', data: sampleTaskData });
      await page.waitForTimeout(50);

      await expect(page.locator('[data-testid="archive-btn"]')).toHaveText(/Archive Task/);
      await expect(page.locator('[data-testid="delete-btn"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="delete-permanently-btn"]')).toHaveCount(0);
    });
  });

  test.describe('Draft actions', () => {
    test('offers Archive Draft (not Delete) and sends archiveTask', async ({ page }) => {
      await installVsCodeMock(page);
      await page.goto('/task-detail.html');
      await page.waitForTimeout(100);
      await postMessageToWebview(page, {
        type: 'taskData',
        data: { ...sampleTaskData, isDraft: true },
      });
      await page.waitForTimeout(50);

      const archive = page.locator('[data-testid="archive-btn"]');
      await expect(archive).toHaveText(/Archive Draft/);
      await expect(page.locator('[data-testid="delete-btn"]')).toHaveCount(0);

      await archive.click();
      const message = await getLastPostedMessage(page);
      expect(message).toEqual({ type: 'archiveTask', taskId: sampleTaskData.task.id });
    });
  });

  test.describe('Mermaid diagram rendering', () => {
    test('renders mermaid code blocks as SVG diagrams', async ({ page }) => {
      await installVsCodeMock(page);
      await page.goto('/task-detail.html');
      await page.waitForTimeout(100);

      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          descriptionHtml: '<pre><code class="language-mermaid">graph TD\n  A-->B</code></pre>',
        },
      });

      // Wait for mermaid to render (async + requestAnimationFrame)
      await expect(page.locator('.mermaid svg')).toBeVisible({ timeout: 10000 });
    });

    test('shows error container for invalid mermaid syntax', async ({ page }) => {
      await installVsCodeMock(page);
      await page.goto('/task-detail.html');
      await page.waitForTimeout(100);

      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          descriptionHtml:
            '<pre><code class="language-mermaid">this is not valid mermaid at all %%% {{{}}}}</code></pre>',
        },
      });

      // Wait for mermaid error to appear
      await expect(page.locator('.mermaid-error')).toBeVisible({ timeout: 10000 });
      await expect(page.locator('.mermaid-error-title')).toHaveText('Diagram Error');
    });

    test('does not create mermaid div for non-mermaid code blocks', async ({ page }) => {
      await installVsCodeMock(page);
      await page.goto('/task-detail.html');
      await page.waitForTimeout(100);

      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          descriptionHtml:
            '<pre><code class="language-javascript">console.log("hello")</code></pre>',
        },
      });
      await page.waitForTimeout(500);

      await expect(page.locator('.mermaid')).toHaveCount(0);
      await expect(page.locator('pre code.language-javascript')).toBeVisible();
    });

    test('edit mode shows raw source, not rendered diagram', async ({ page }) => {
      await installVsCodeMock(page);
      await page.goto('/task-detail.html');
      await page.waitForTimeout(100);

      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: {
            ...sampleTask,
            description: '```mermaid\ngraph TD\n  A-->B\n```',
          },
          descriptionHtml: '<pre><code class="language-mermaid">graph TD\n  A-->B</code></pre>',
        },
      });

      // Wait for mermaid to render in view mode
      await expect(page.locator('.mermaid svg')).toBeVisible({ timeout: 10000 });

      // Switch to edit mode
      await page.locator('[data-testid="edit-description-btn"]').click();

      // TinyMDE editor should contain raw markdown, not SVG
      const editor = page.locator('.TinyMDE');
      await expect(editor).toBeVisible();
      await expect(editor).toContainText('mermaid');
      await expect(editor).toContainText('A-->B');

      // SVG should no longer be visible (view mode is hidden)
      await expect(page.locator('.mermaid svg')).not.toBeVisible();
    });
  });

  test.describe('Angle-bracket markdown safety', () => {
    test('renders angle-bracket type strings as visible text', async ({ page }) => {
      await installVsCodeMock(page);
      await page.goto('/task-detail.html');
      await page.waitForTimeout(100);

      await postMessageToWebview(page, {
        type: 'taskData',
        data: {
          ...sampleTaskData,
          task: {
            ...sampleTask,
            description: 'Returns Result<List<MenuItem>> from the API.',
          },
          descriptionHtml: '<p>Returns Result&lt;List&lt;MenuItem&gt;&gt; from the API.</p>',
        },
      });
      await page.waitForTimeout(50);

      const descriptionView = page.locator('[data-testid="description-view"]');
      await expect(descriptionView).toContainText('Result<List<MenuItem>>');
      await expect(descriptionView).toContainText('from the API');
    });
  });
});
