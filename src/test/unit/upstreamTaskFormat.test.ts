/**
 * TASK-167.2: the task frontmatter format of upstream Backlog.md v1.57.4.
 *
 * The fixtures below are real upstream output: they were produced by running
 * `serializeTask` / `serializeDocument` from the v1.57.4 tag. Tests run against a real
 * temporary backlog folder (no fs mocks) so the parser and writer are exercised together.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BacklogWriter } from '../../core/BacklogWriter';
import { BacklogParser } from '../../core/BacklogParser';
import {
  compareUpdatedDesc,
  sortCompletedTasks,
  formatUtcTimestamp,
  normalizeDueDate,
  normalizeStoredTimestamp,
  parseStoredUtcDate,
  storedDateTime,
} from '../../core/utcTimestamp';
import { formatStoredUtcDateForDisplay } from '../../webview/lib/date-display';

/** serializeTask output from upstream v1.57.4 for a task with every frontmatter field. */
const UPSTREAM_FULL_TASK = `---
id: TASK-42
title: Full upstream task
status: In Progress
assignee:
  - '@alice'
  - bob
reporter: '@carol'
created_date: '2026-11-20T23:18:43Z'
updated_date: '2026-11-21T08:05:09Z'
due_date: '2026-12-31'
labels:
  - ui
  - format
milestone: v2.0
dependencies:
  - TASK-7
references:
  - https://example.com/spec
documentation:
  - docs/format.md
modified_files:
  - src/core/BacklogWriter.ts
  - src/core/types.ts
parent_task_id: TASK-40
subtasks:
  - TASK-42.1
priority: high
type: feature
project: extension
ordinal: 2000
onStatusChange: ./scripts/notify.sh
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Every field upstream writes.
<!-- SECTION:DESCRIPTION:END -->
`;

/** serializeDocument output from upstream v1.57.4. */
const UPSTREAM_DOCUMENT = `---
id: doc-3
title: Spec
type: specification
created_date: '2026-11-20T23:18:43Z'
updated_date: '2026-11-21T08:05:09Z'
tags:
  - a
---
Body
`;

/** A task the extension wrote before this change: old field order, legacy timestamps. */
const LEGACY_TASK = `---
id: TASK-9
title: Legacy task
type: bug
status: To Do
assignee: []
created_date: '2026-01-15 09:00'
updated_date: '2026-01-16 10:30'
labels: []
dependencies: []
priority: low
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Old format.
<!-- SECTION:DESCRIPTION:END -->
`;

const ISO_UTC = /^'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z'$/;

let root: string;
let backlog: string;
let parser: BacklogParser;
let writer: BacklogWriter;

function writeFile(relativePath: string, content: string): string {
  const filePath = path.join(backlog, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf-8');
  return filePath;
}

function frontmatterLine(content: string, key: string): string | undefined {
  return content.match(new RegExp(`^${key}: (.*)$`, 'm'))?.[1];
}

function frontmatterKeys(content: string): string[] {
  const header = content.match(/^---\n([\s\S]*?)\n---/)![1];
  return header
    .split('\n')
    .filter((line) => /^[a-zA-Z_]+:/.test(line))
    .map((line) => line.slice(0, line.indexOf(':')));
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'backlog-format-'));
  backlog = path.join(root, 'backlog');
  fs.mkdirSync(path.join(backlog, 'tasks'), { recursive: true });
  fs.writeFileSync(
    path.join(backlog, 'config.yml'),
    'project_name: "Test"\nstatuses: ["To Do", "In Progress", "Done"]\n',
    'utf-8'
  );
  parser = new BacklogParser(backlog);
  writer = new BacklogWriter();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('UTC timestamps (upstream utc-timestamp.ts)', () => {
  it('formats the current time as explicit UTC to the second', () => {
    expect(formatUtcTimestamp(new Date(Date.UTC(2026, 10, 20, 23, 18, 43, 512)))).toBe(
      '2026-11-20T23:18:43Z'
    );
  });

  it('reads legacy timezone-less values as UTC, and explicit offsets as written', () => {
    expect(parseStoredUtcDate('2026-01-15 09:00')?.toISOString()).toBe('2026-01-15T09:00:00.000Z');
    expect(parseStoredUtcDate('2026-01-15T09:00')?.toISOString()).toBe('2026-01-15T09:00:00.000Z');
    expect(parseStoredUtcDate('2026-11-20T23:18:43Z')?.toISOString()).toBe(
      '2026-11-20T23:18:43.000Z'
    );
    expect(parseStoredUtcDate('2026-11-20T23:18:43+02:00')?.toISOString()).toBe(
      '2026-11-20T21:18:43.000Z'
    );
    expect(parseStoredUtcDate('2026-01-15')?.toISOString()).toBe('2026-01-15T00:00:00.000Z');
    expect(parseStoredUtcDate('2026-02-30')).toBeNull();
    expect(parseStoredUtcDate('2026-01-15 25:00')).toBeNull();
    expect(parseStoredUtcDate('soon')).toBeNull();
  });

  it('normalizes stored times on write, keeping calendar dates and unreadable values', () => {
    expect(normalizeStoredTimestamp('2026-01-15 09:00')).toBe('2026-01-15T09:00:00Z');
    expect(normalizeStoredTimestamp('2026-11-20T23:18:43Z')).toBe('2026-11-20T23:18:43Z');
    expect(normalizeStoredTimestamp('2026-01-15')).toBe('2026-01-15');
    expect(normalizeStoredTimestamp('whenever: later')).toBe('whenever: later');
  });

  it('accepts due dates as a day, keeping the day of a value that carries a time', () => {
    expect(normalizeDueDate('2026-12-31')).toBe('2026-12-31');
    expect(normalizeDueDate('2026-12-31T23:00:00Z')).toBe('2026-12-31');
    expect(normalizeDueDate('')).toBeUndefined();
    expect(() => normalizeDueDate('2026-02-30')).toThrow(/YYYY-MM-DD/);
    expect(() => normalizeDueDate('next week')).toThrow(/YYYY-MM-DD/);
  });

  it('sorts mixed legacy and UTC timestamps by instant, newest first', () => {
    const tasks = [
      { id: 'TASK-1', updatedAt: '2026-01-15 09:00' },
      { id: 'TASK-2', updatedAt: '2026-01-15T08:59:59Z' },
      { id: 'TASK-3', updatedAt: '2026-01-15T09:00:01Z' },
      { id: 'TASK-4', updatedAt: undefined },
      { id: 'TASK-5', updatedAt: '2026-01-15T10:30:00+02:00' }, // 08:30 UTC
    ];
    expect([...tasks].sort(compareUpdatedDesc).map((t) => t.id)).toEqual([
      'TASK-3',
      'TASK-1',
      'TASK-2',
      'TASK-5',
      'TASK-4',
    ]);
    expect(sortCompletedTasks(tasks).map((t) => t.id)).toEqual(
      [...tasks].sort(compareUpdatedDesc).map((t) => t.id)
    );
    expect(storedDateTime('nonsense')).toBe(0);
  });
});

describe('date display', () => {
  it('shows a UTC timestamp as a localized date and time, not the raw string', () => {
    const shown = formatStoredUtcDateForDisplay('2026-11-20T23:18:43Z');
    expect(shown).not.toBe('2026-11-20T23:18:43Z');
    expect(shown).toBe(
      new Date(Date.UTC(2026, 10, 20, 23, 18, 43)).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    );
  });

  it('shows a calendar date as that day in every timezone', () => {
    expect(formatStoredUtcDateForDisplay('2026-01-01')).toBe(
      new Date(Date.UTC(2026, 0, 1)).toLocaleDateString(undefined, { timeZone: 'UTC' })
    );
  });
});

describe('task frontmatter fields', () => {
  it('reads due_date, modified_files, type, project and UTC timestamps', async () => {
    writeFile('tasks/task-42 - Full-upstream-task.md', UPSTREAM_FULL_TASK);
    const task = await parser.getTask('TASK-42');
    expect(task).toMatchObject({
      dueDate: '2026-12-31',
      modifiedFiles: ['src/core/BacklogWriter.ts', 'src/core/types.ts'],
      type: 'feature',
      project: 'extension',
      createdAt: '2026-11-20T23:18:43Z',
      updatedAt: '2026-11-21T08:05:09Z',
    });
  });

  it('reads unquoted timestamps without losing their time', async () => {
    writeFile(
      'tasks/task-1 - Unquoted.md',
      '---\nid: TASK-1\ntitle: Unquoted\nstatus: To Do\ncreated_date: 2026-11-20T23:18:43Z\n---\n'
    );
    const task = await parser.getTask('TASK-1');
    expect(task?.createdAt).toBe('2026-11-20T23:18:43Z');
  });

  it('ignores an invalid due_date instead of hiding the task', async () => {
    writeFile(
      'tasks/task-1 - Bad-due.md',
      "---\nid: TASK-1\ntitle: Bad due\nstatus: To Do\ndue_date: 'someday'\n---\n"
    );
    const task = await parser.getTask('TASK-1');
    expect(task?.title).toBe('Bad due');
    expect(task?.dueDate).toBeUndefined();
  });
});

describe('writing upstream-format tasks', () => {
  it('leaves an upstream-written file byte-for-byte unchanged when an edit changes nothing', async () => {
    const filePath = writeFile('tasks/task-42 - Full-upstream-task.md', UPSTREAM_FULL_TASK);
    await writer.updateTask('TASK-42', { title: 'Full upstream task' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(UPSTREAM_FULL_TASK);
  });

  it('leaves an upstream-written file byte-for-byte unchanged when saved with every section it reads', async () => {
    const filePath = writeFile('tasks/task-42 - Full-upstream-task.md', UPSTREAM_FULL_TASK);
    const task = await parser.getTask('TASK-42');
    const checklist = (items: { id: number; checked: boolean; text: string }[] = []) =>
      items.map((item) => `- [${item.checked ? 'x' : ' '}] #${item.id} ${item.text}`).join('\n');
    await writer.updateTask(
      'TASK-42',
      {
        description: task?.description,
        implementationPlan: task?.implementationPlan,
        implementationNotes: task?.implementationNotes,
        finalSummary: task?.finalSummary,
        acceptanceCriteria: checklist(task?.acceptanceCriteria),
        definitionOfDone: checklist(task?.definitionOfDone),
      } as never,
      parser
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(UPSTREAM_FULL_TASK);
  });

  it('keeps upstream field order when a field changes', async () => {
    const filePath = writeFile('tasks/task-42 - Full-upstream-task.md', UPSTREAM_FULL_TASK);
    await writer.updateTask('TASK-42', { title: 'Renamed' }, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(frontmatterKeys(written)).toEqual(frontmatterKeys(UPSTREAM_FULL_TASK));
    expect(frontmatterLine(written, 'updated_date')).toMatch(ISO_UTC);
    expect(frontmatterLine(written, 'updated_date')).not.toBe("'2026-11-21T08:05:09Z'");
    const expected = UPSTREAM_FULL_TASK.replace(
      'title: Full upstream task',
      'title: Renamed'
    ).replace("'2026-11-21T08:05:09Z'", frontmatterLine(written, 'updated_date')!);
    expect(written).toBe(expected);
  });

  it('writes due_date, modified_files and project, and removes them when cleared', async () => {
    const filePath = writeFile('tasks/task-9 - Legacy-task.md', LEGACY_TASK);
    await writer.updateTask(
      'TASK-9',
      { dueDate: '2026-12-31', modifiedFiles: ['a.ts'], project: 'web' },
      parser
    );
    let written = fs.readFileSync(filePath, 'utf-8');
    expect(frontmatterLine(written, 'due_date')).toBe("'2026-12-31'");
    expect(frontmatterLine(written, 'project')).toBe('web');
    expect(written).toContain('modified_files:\n  - a.ts\n');
    expect(frontmatterKeys(written)).toEqual([
      'id',
      'title',
      'status',
      'assignee',
      'created_date',
      'updated_date',
      'due_date',
      'labels',
      'dependencies',
      'modified_files',
      'priority',
      'type',
      'project',
      'ordinal',
    ]);

    await writer.updateTask('TASK-9', { dueDate: '', modifiedFiles: [], project: '' }, parser);
    written = fs.readFileSync(filePath, 'utf-8');
    expect(frontmatterKeys(written)).not.toContain('due_date');
    expect(frontmatterKeys(written)).not.toContain('modified_files');
    expect(frontmatterKeys(written)).not.toContain('project');
  });

  it('refuses an invalid due date without writing', async () => {
    const filePath = writeFile('tasks/task-9 - Legacy-task.md', LEGACY_TASK);
    await expect(writer.updateTask('TASK-9', { dueDate: '2026-02-30' }, parser)).rejects.toThrow(
      /YYYY-MM-DD/
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(LEGACY_TASK);
  });
});

describe('legacy timestamps', () => {
  it('rewrites legacy created_date and updated_date as UTC on the next edit, in upstream order', async () => {
    const filePath = writeFile('tasks/task-9 - Legacy-task.md', LEGACY_TASK);
    await writer.updateTask('TASK-9', { title: 'Edited' }, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(frontmatterLine(written, 'created_date')).toBe("'2026-01-15T09:00:00Z'");
    expect(frontmatterLine(written, 'updated_date')).toMatch(ISO_UTC);
    expect(frontmatterKeys(written)).toEqual([
      'id',
      'title',
      'status',
      'assignee',
      'created_date',
      'updated_date',
      'labels',
      'dependencies',
      'priority',
      'type',
      'ordinal',
    ]);
  });

  it('keeps a date-only created_date as a date', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Legacy-task.md',
      LEGACY_TASK.replace("'2026-01-15 09:00'", "'2026-01-15'")
    );
    await writer.updateTask('TASK-9', { title: 'Edited' }, parser);
    expect(frontmatterLine(fs.readFileSync(filePath, 'utf-8'), 'created_date')).toBe(
      "'2026-01-15'"
    );
  });
});

describe('ordinal-only reorders (upstream a0193e50)', () => {
  it('does not change updated_date when only the ordinal changes', async () => {
    const filePath = writeFile('tasks/task-42 - Full-upstream-task.md', UPSTREAM_FULL_TASK);
    await writer.updateTask('TASK-42', { ordinal: 3000 }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      UPSTREAM_FULL_TASK.replace('ordinal: 2000', 'ordinal: 3000')
    );
  });

  it('keeps a missing updated_date missing', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Legacy-task.md',
      LEGACY_TASK.replace("updated_date: '2026-01-16 10:30'\n", '')
    );
    await writer.updateTask('TASK-9', { ordinal: 500 }, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(frontmatterKeys(written)).not.toContain('updated_date');
    expect(frontmatterLine(written, 'ordinal')).toBe('500');
  });

  it('keeps the legacy updated_date instant, written as UTC', async () => {
    const filePath = writeFile('tasks/task-9 - Legacy-task.md', LEGACY_TASK);
    await writer.updateTask('TASK-9', { ordinal: 500 }, parser);
    expect(frontmatterLine(fs.readFileSync(filePath, 'utf-8'), 'updated_date')).toBe(
      "'2026-01-16T10:30:00Z'"
    );
  });

  it('still bumps updated_date when the ordinal changes with another field', async () => {
    const filePath = writeFile('tasks/task-42 - Full-upstream-task.md', UPSTREAM_FULL_TASK);
    await writer.updateTask('TASK-42', { ordinal: 3000, status: 'Done' }, parser);
    expect(frontmatterLine(fs.readFileSync(filePath, 'utf-8'), 'updated_date')).not.toBe(
      "'2026-11-21T08:05:09Z'"
    );
  });
});

describe('creating records', () => {
  it('gives new tasks, drafts and subtasks a UTC created_date and no updated_date, as upstream', async () => {
    const created = [
      await writer.createTask(backlog, { title: 'New task' }, parser),
      await writer.createDraft(backlog, parser),
      await writer.createSubtask('TASK-1', backlog, parser),
    ];
    for (const { filePath } of created) {
      const content = fs.readFileSync(filePath, 'utf-8');
      expect(frontmatterLine(content, 'created_date')).toMatch(ISO_UTC);
      expect(frontmatterKeys(content)).not.toContain('updated_date');
    }
  });

  it('gives new documents a UTC created_date only, and keeps upstream document order on update', async () => {
    const { filePath } = await writer.createDocument(backlog, 'Spec', { type: 'specification' });
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(frontmatterLine(content, 'created_date')).toMatch(ISO_UTC);
    expect(frontmatterKeys(content)).not.toContain('updated_date');

    const docPath = writeFile('docs/doc-3 - Spec.md', UPSTREAM_DOCUMENT);
    await writer.updateDocument('DOC-3', { tags: ['a'] }, parser);
    const updated = fs.readFileSync(docPath, 'utf-8');
    expect(frontmatterKeys(updated)).toEqual(frontmatterKeys(UPSTREAM_DOCUMENT));
    expect(frontmatterLine(updated, 'created_date')).toBe("'2026-11-20T23:18:43Z'");
    expect(frontmatterLine(updated, 'updated_date')).toMatch(ISO_UTC);
  });
});

describe('decision dates', () => {
  it('rewrites a legacy decision date as UTC on save, quoted like upstream', async () => {
    const filePath = writeFile(
      'decisions/decision-1 - Use-TypeScript.md',
      "---\nid: decision-1\ntitle: Use TypeScript\ndate: '2026-02-10 12:00'\nstatus: proposed\n---\n## Context\n\nTypes.\n"
    );
    await writer.updateDecision('DECISION-1', { status: 'accepted' }, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(frontmatterLine(written, 'date')).toBe("'2026-02-10T12:00:00Z'");
    // The status changed, so updated_date is stamped (upstream v1.56+)
    expect(frontmatterKeys(written)).toEqual(['id', 'title', 'date', 'status', 'updated_date']);
  });
});

describe('local Codex review follow-ups', () => {
  it('reads an explicitly tagged !!timestamp as the string written, and can rewrite it', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Tagged.md',
      '---\nid: TASK-1\ntitle: Tagged\nstatus: To Do\nassignee: []\ncreated_date: !!timestamp 2026-10-19T00:00:00Z\ndependencies: []\n---\n'
    );
    const task = await parser.getTask('TASK-1');
    expect(task?.title).toBe('Tagged');
    expect(task?.createdAt).toBe('2026-10-19T00:00:00Z');

    await writer.updateTask('TASK-1', { title: 'Renamed' }, parser);
    expect(frontmatterLine(fs.readFileSync(filePath, 'utf-8'), 'created_date')).toBe(
      "'2026-10-19T00:00:00Z'"
    );
  });

  it('sorts a never-edited task by its created_date in the Done column', () => {
    const tasks = [
      { id: 'TASK-1', updatedAt: '2026-01-10T00:00:00Z', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'TASK-2', createdAt: '2026-02-01T00:00:00Z' },
    ];
    expect(sortCompletedTasks(tasks).map((t) => t.id)).toEqual(['TASK-2', 'TASK-1']);
    expect([...tasks].sort(compareUpdatedDesc).map((t) => t.id)).toEqual(['TASK-2', 'TASK-1']);
  });

  it('sets updated_date when a checklist toggle is the first edit', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Checklist.md',
      "---\nid: TASK-1\ntitle: Checklist\nstatus: To Do\nassignee: []\ncreated_date: '2026-01-15 09:00'\ndependencies: []\n---\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 First\n<!-- AC:END -->\n"
    );
    await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain('- [x] #1 First');
    expect(frontmatterLine(written, 'updated_date')).toMatch(ISO_UTC);
    expect(frontmatterLine(written, 'created_date')).toBe("'2026-01-15T09:00:00Z'");
  });

  it('writes a stored due date that carries a time as its day, and does not count that as an edit', async () => {
    const stored = UPSTREAM_FULL_TASK.replace(
      "due_date: '2026-12-31'",
      "due_date: '2026-12-31T00:30:00+14:00'"
    );
    const filePath = writeFile('tasks/task-42 - Full-upstream-task.md', stored);
    await writer.updateTask('TASK-42', { dueDate: '2026-12-31' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(UPSTREAM_FULL_TASK);
  });

  it('leaves custom metadata out of the updated_date comparison, even a recursive alias', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Alias.md',
      "---\nid: TASK-1\ntitle: Alias\nstatus: To Do\nassignee: []\ncreated_date: '2026-01-15T09:00:00Z'\nupdated_date: '2026-01-16T09:00:00Z'\ndependencies: []\nordinal: 1\ncustom: &node\n  self: *node\n---\n"
    );
    await writer.updateTask('TASK-1', { ordinal: 2 }, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(frontmatterLine(written, 'ordinal')).toBe('2');
    expect(frontmatterLine(written, 'updated_date')).toBe("'2026-01-16T09:00:00Z'");
  });
});

describe('local Codex review follow-ups, round 2', () => {
  it('sorts a completed column by ordinal first, so a drag within it sticks', () => {
    const tasks = [
      { id: 'TASK-1', ordinal: 2000, updatedAt: '2026-03-01T00:00:00Z' },
      { id: 'TASK-2', ordinal: 1000, updatedAt: '2026-01-01T00:00:00Z' },
      { id: 'TASK-3', updatedAt: '2026-04-01T00:00:00Z' },
      { id: 'TASK-4', updatedAt: '2026-05-01T00:00:00Z' },
    ];
    expect(sortCompletedTasks(tasks).map((t) => t.id)).toEqual([
      'TASK-2',
      'TASK-1',
      'TASK-4',
      'TASK-3',
    ]);
  });

  it('keeps YAML comments and other metadata as written when toggling a checklist item', async () => {
    const header =
      "---\nid: TASK-1\ntitle: Checklist # keep me\nstatus: To Do\nexternal_id: null\ncreated_date: '2026-01-15T09:00:00Z'\nupdated_date: '2026-01-16T09:00:00Z'\nlabels: [a, b]\n---\n";
    const filePath = writeFile(
      'tasks/task-1 - Checklist.md',
      `${header}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 First\n<!-- AC:END -->\n`
    );
    await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    const stamped = frontmatterLine(written, 'updated_date')!;
    expect(stamped).toMatch(ISO_UTC);
    expect(written).toBe(
      `${header.replace("'2026-01-16T09:00:00Z'", stamped)}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [x] #1 First\n<!-- AC:END -->\n`
    );
  });

  it('leaves the file alone when a checklist toggle matches no item', async () => {
    const content =
      '---\nid: TASK-1\ntitle: Checklist\nstatus: To Do\n---\n\n## Acceptance Criteria\n- [ ] #1 First\n';
    const filePath = writeFile('tasks/task-1 - Checklist.md', content);
    await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 9, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('treats a missing list as empty, so saving an empty list is not an edit', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Lists.md',
      "---\nid: TASK-1\ntitle: Lists\nstatus: To Do\ncreated_date: '2026-01-15T09:00:00Z'\nupdated_date: '2026-01-16T09:00:00Z'\n---\n"
    );
    await writer.updateTask('TASK-1', { labels: [], assignee: [], dependencies: [] }, parser);
    expect(frontmatterLine(fs.readFileSync(filePath, 'utf-8'), 'updated_date')).toBe(
      "'2026-01-16T09:00:00Z'"
    );
  });

  it('accepts due dates in years 0000-0099', () => {
    expect(normalizeDueDate('0099-08-10')).toBe('0099-08-10');
    expect(() => normalizeDueDate('0099-02-29')).toThrow(/YYYY-MM-DD/);
  });
});

describe('local Codex review follow-ups, round 3', () => {
  const checklistBody =
    '\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 First\n<!-- AC:END -->\n';

  async function toggleAndParse(header: string) {
    const filePath = writeFile('tasks/task-1 - Checklist.md', `${header}${checklistBody}`);
    await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, parser);
    parser.invalidateTaskCache(filePath);
    const written = fs.readFileSync(filePath, 'utf-8');
    return { written, task: await parser.getTask('TASK-1') };
  }

  it('keeps the YAML valid when updated_date is written with a quoted key', async () => {
    const header =
      '---\nid: TASK-1\ntitle: Quoted\nstatus: To Do\n"updated_date": \'2026-01-15\'\n---\n';
    const { written, task } = await toggleAndParse(header);
    // Not a line the toggle can edit in place, so the header is left exactly as written
    expect(written.startsWith(header)).toBe(true);
    expect(task?.title).toBe('Quoted');
    expect(task?.acceptanceCriteria[0].checked).toBe(true);
  });

  it('leaves a labeled ---yaml header alone when toggling, instead of adding a second one', async () => {
    // The parser reads this as body text, taking the title from the heading
    const header =
      '---yaml\nid: TASK-1\ntitle: Labeled\nstatus: To Do\ncustom: 1 # keep\n---\n\n# Labeled\n';
    const { written } = await toggleAndParse(header);
    expect(written).toBe(
      `${header}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [x] #1 First\n<!-- AC:END -->\n`
    );
  });

  it('keeps the YAML valid when updated_date is an anchor another field refers to', async () => {
    const { task } = await toggleAndParse(
      "---\nid: TASK-1\ntitle: Anchored\nstatus: To Do\nupdated_date: &u '2026-01-15T00:00:00Z'\nreviewed: *u\n---\n"
    );
    expect(task?.title).toBe('Anchored');
    expect(task?.acceptanceCriteria[0].checked).toBe(true);
  });

  it('stamps updated_date in a file that starts with a byte-order mark, keeping the mark', async () => {
    const { written, task } = await toggleAndParse(
      "﻿---\nid: TASK-1\ntitle: Bom\nstatus: To Do\ncreated_date: '2026-01-15 09:00'\n---\n"
    );
    expect(written.startsWith('﻿---\n')).toBe(true);
    expect(frontmatterLine(written, 'created_date')).toBe("'2026-01-15T09:00:00Z'");
    expect(frontmatterLine(written, 'updated_date')).toMatch(ISO_UTC);
    expect(task?.acceptanceCriteria[0].checked).toBe(true);
  });

  it('refuses to rewrite metadata with explicit tags it cannot write back, leaving the file alone', async () => {
    for (const custom of [
      'external: !!timestamp 2026-11-20T23:18:43Z',
      'external: !!set {a: null}',
    ]) {
      const content = `---\nid: TASK-1\ntitle: Tagged\nstatus: To Do\n${custom}\n---\n`;
      const filePath = writeFile('tasks/task-1 - Tagged.md', content);
      parser.invalidateTaskCache(filePath);
      await expect(writer.updateTask('TASK-1', { ordinal: 5 }, parser)).rejects.toThrow(
        /could not be parsed/
      );
      expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
    }
  });

  it('keeps empty and null metadata the record kind does not own', async () => {
    const taskPath = writeFile(
      'tasks/task-1 - Custom.md',
      "---\nid: TASK-1\ntitle: Custom\nstatus: To Do\nassignee: []\ncreated_date: '2026-01-15T09:00:00Z'\ndependencies: []\nsuperseded_by: []\nexternal_id: null\n---\n"
    );
    await writer.updateTask('TASK-1', { title: 'Renamed' }, parser);
    const task = fs.readFileSync(taskPath, 'utf-8');
    expect(task).toContain('superseded_by: []\n');
    expect(task).toContain('external_id: null\n');

    const docPath = writeFile(
      'docs/doc-3 - Spec.md',
      "---\nid: doc-3\ntitle: Spec\ntype: guide\ncreated_date: '2026-11-20T23:18:43Z'\nproject: ''\nmodified_files: []\n---\nBody\n"
    );
    await writer.updateDocument('DOC-3', { title: 'Spec 2' }, parser);
    const doc = fs.readFileSync(docPath, 'utf-8');
    expect(doc).toContain("project: ''\n");
    expect(doc).toContain('modified_files: []\n');
  });
});

describe('local Codex review follow-ups, round 4', () => {
  it('edits a task whose text mentions !!timestamp, and reserves its ID', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Tags.md',
      "---\nid: TASK-1\ntitle: 'Handle !!timestamp tags' # !!timestamp in a comment\nstatus: To Do\n---\n"
    );
    await writer.updateTask('TASK-1', { status: 'Done' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toContain('status: Done');
    const created = await writer.createTask(backlog, { title: 'Next' }, parser);
    expect(created.id).toBe('TASK-2');
  });

  it('refuses tagged timestamps on fields the record kind does not own, in any spelling', async () => {
    for (const custom of [
      'date: !!timestamp 2026-10-19',
      'external: !<tag:yaml.org,2002:timestamp> 2026-10-19',
    ]) {
      const content = `---\nid: TASK-1\ntitle: Tagged\nstatus: To Do\n${custom}\n---\n`;
      const filePath = writeFile('tasks/task-1 - Tagged.md', content);
      parser.invalidateTaskCache(filePath);
      await expect(writer.updateTask('TASK-1', { ordinal: 5 }, parser)).rejects.toThrow(
        /could not be parsed/
      );
      expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
    }
  });

  it("rewrites a tagged timestamp on the record's own date field as upstream's quoted string", async () => {
    const filePath = writeFile(
      'tasks/task-1 - Tagged.md',
      '---\nid: TASK-1\ntitle: Tagged\nstatus: To Do\ncreated_date: !<tag:yaml.org,2002:timestamp> 2026-01-15 09:00:00\n---\n'
    );
    await writer.updateTask('TASK-1', { status: 'Done' }, parser);
    expect(frontmatterLine(fs.readFileSync(filePath, 'utf-8'), 'created_date')).toBe(
      "'2026-01-15T09:00:00Z'"
    );
  });

  it('refuses to rewrite a document whose frontmatter cannot be read, leaving it alone', async () => {
    const content = '---\nid: doc-3\ntitle: Spec\nextra: !!set {a: null}\n---\nBody\n';
    const filePath = writeFile('docs/doc-3 - Spec.md', content);
    await expect(writer.updateDocument('DOC-3', { content: 'New' }, parser)).rejects.toThrow(
      /could not be parsed/
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('gives a task made in the New Task panel created_date only', async () => {
    const draft = await writer.createDraft(backlog, parser);
    await writer.updateTask(draft.id, { title: 'From panel', description: 'Body' }, parser);
    const id = await writer.promoteDraft(draft.id, parser, undefined, { asNewTask: true });
    const task = await parser.getTask(id);
    const written = fs.readFileSync(task!.filePath, 'utf-8');
    expect(frontmatterLine(written, 'created_date')).toMatch(ISO_UTC);
    expect(frontmatterLine(written, 'updated_date')).toBeUndefined();
  });

  it('treats a scalar list as its one item, so saving it back is not an edit', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Scalar.md',
      "---\nid: TASK-1\ntitle: Scalar\nstatus: To Do\nassignee: '@alice'\ncreated_date: '2026-01-15T09:00:00Z'\nupdated_date: '2026-01-16T09:00:00Z'\n---\n"
    );
    await writer.updateTask('TASK-1', { assignee: ['@alice'] }, parser);
    expect(frontmatterLine(fs.readFileSync(filePath, 'utf-8'), 'updated_date')).toBe(
      "'2026-01-16T09:00:00Z'"
    );
  });

  it('leaves a legacy created_date under a quoted key as written when toggling, with unrelated YAML', async () => {
    const header =
      '---\nid: TASK-1\ntitle: Quoted\nstatus: To Do\n"created_date": \'2026-01-15 09:00\'\nreviewed_at: 2026-01-03 # custom\n---\n';
    const filePath = writeFile(
      'tasks/task-1 - Quoted.md',
      `${header}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 First\n<!-- AC:END -->\n`
    );
    await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    // The created_date line can't be edited in place, so the header is not touched at all
    expect(written.startsWith(header)).toBe(true);
    expect(written).toContain('- [x] #1 First');
  });
});

describe('local Codex review follow-ups, round 5', () => {
  const stamped =
    "---\nid: TASK-1\ntitle: Sections\nstatus: To Do\ncreated_date: '2026-01-15T09:00:00Z'\nupdated_date: '2026-01-16T09:00:00Z'\n---\n";

  it('leaves the file alone when a section editor closes with the text it already had', async () => {
    const content = `${stamped}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n`;
    const filePath = writeFile('tasks/task-1 - Sections.md', content);
    await writer.updateTask('TASK-1', { description: '', implementationPlan: '' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('keeps a task readable after an edit when its fields share a YAML anchor', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Merged.md',
      '---\nid: TASK-1\ntitle: Merged\nstatus: To Do\nextra: &defaults {assignee: [bob]}\n<<: *defaults\n---\n'
    );
    await writer.updateTask('TASK-1', { status: 'Done' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).not.toContain('&ref');
    parser.invalidateTaskCache(filePath);
    const task = await parser.getTask('TASK-1');
    expect(task?.status).toBe('Done');
    expect(task?.assignee).toEqual(['bob']);
  });

  it('keeps milestone metadata the task rules would drop or rewrite', async () => {
    fs.mkdirSync(path.join(backlog, 'milestones'), { recursive: true });
    const filePath = writeFile(
      'milestones/m-1 - Launch.md',
      "---\nid: m-1\ntitle: Launch\nproject: ''\nmodified_files: []\ncreated_date: '2026-01-15 09:00'\n---\n\n## Description\n\nLaunch\n"
    );
    await writer.renameMilestone('m-1', 'Launch 2', parser);
    const dir = path.dirname(filePath);
    const written = fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf-8');
    expect(written).toContain('title: Launch 2\n');
    expect(written).toContain("project: ''\n");
    expect(written).toContain('modified_files: []\n');
    expect(written).toContain('created_date: 2026-01-15 09:00\n');
  });

  it('toggles a checklist item in a task with tagged metadata, keeping it and line comments', async () => {
    const header =
      "---\nid: TASK-1\ntitle: Tagged\nstatus: To Do\ncustom: !!set {a: null}\ncreated_date: '2026-01-15 09:00' # imported\nupdated_date: '2026-01-15' # from tracker\n---\n";
    const filePath = writeFile(
      'tasks/task-1 - Tagged.md',
      `${header}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 First\n<!-- AC:END -->\n`
    );
    await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain('custom: !!set {a: null}\n');
    expect(written).toContain("created_date: '2026-01-15T09:00:00Z' # imported\n");
    expect(written).toMatch(
      /^updated_date: '\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z' # from tracker$/m
    );
    expect(written).toContain('- [x] #1 First');
  });
});

describe('local Codex review follow-ups, round 6', () => {
  const header =
    "---\nid: TASK-1\ntitle: Sections\nstatus: To Do\ncreated_date: '2026-01-15T09:00:00Z'\nupdated_date: '2026-01-16T09:00:00Z'\n---\n";

  it('saves a shortened description even when the old one held a ## heading', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Sections.md',
      `${header}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nIntro\n\n## Details\nOld text\n<!-- SECTION:DESCRIPTION:END -->\n`
    );
    await writer.updateTask('TASK-1', { description: 'Intro' }, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).not.toContain('Old text');
    expect(written).toContain(
      '<!-- SECTION:DESCRIPTION:BEGIN -->\nIntro\n<!-- SECTION:DESCRIPTION:END -->'
    );
  });

  it('leaves the file alone when a checklist is saved with the same items', async () => {
    const content = `${header}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n\n- [ ] #1 First\n- [x] #2 Second\n<!-- AC:END -->\n`;
    const filePath = writeFile('tasks/task-1 - Sections.md', content);
    await writer.updateTask(
      'TASK-1',
      { acceptanceCriteria: '- [ ] #1 First\n- [x] #2 Second' } as never,
      parser
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('writes shared metadata with its anchors, and owned lists in full', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Shared.md',
      '---\nid: TASK-1\ntitle: Shared\nstatus: To Do\nbase: &b {x: 1}\ncopy: *b\nextra: &d {assignee: [bob]}\n<<: *d\n---\n'
    );
    await writer.updateTask('TASK-1', { status: 'Done' }, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toMatch(/^base: &\w+\n/m);
    expect(written).toMatch(/^copy: \*\w+$/m);
    expect(written).toMatch(/^assignee:\n {2}- bob$/m);
  });
});

describe('local Codex review follow-ups, round 7', () => {
  const header =
    "---\nid: TASK-1\ntitle: Sections\nstatus: To Do\ncreated_date: '2026-01-15T09:00:00Z'\nupdated_date: '2026-01-16T09:00:00Z'\n---\n";

  it('keeps an indented checkbox line, which is text, when the list is saved empty', async () => {
    // Upstream's parser reads no item there (TASK-181); its composer would drop the line
    const content = `${header}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n  - [ ] #1 First\n<!-- AC:END -->\n`;
    const filePath = writeFile('tasks/task-1 - Sections.md', content);
    expect((await parser.getTask('TASK-1'))?.acceptanceCriteria).toEqual([]);
    await writer.updateTask('TASK-1', { acceptanceCriteria: '' } as never, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('leaves the file alone when a section is saved with its text, blank lines around it or not', async () => {
    const content = `${header}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n\nSome text\n\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Plan\n\n<!-- SECTION:PLAN:BEGIN -->\n\n1. Step\n\n<!-- SECTION:PLAN:END -->\n`;
    const filePath = writeFile('tasks/task-1 - Sections.md', content);
    await writer.updateTask(
      'TASK-1',
      { description: 'Some text', implementationPlan: '1. Step' },
      parser
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('keeps a comment on an empty updated_date line when toggling a checklist item', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Sections.md',
      '---\nid: TASK-1\ntitle: Sections\nstatus: To Do\nupdated_date: # populated on first edit\n---\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 First\n<!-- AC:END -->\n'
    );
    await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toMatch(
      /^updated_date: '\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z' # populated on first edit$/m
    );
  });
});

describe('local Codex review follow-ups, round 9', () => {
  it('refuses to rewrite a task with a tagged timestamp as a mapping key, leaving it alone', async () => {
    const content =
      '---\nid: TASK-1\ntitle: Keys\nstatus: To Do\nhistory:\n  !!timestamp 2026-01-01: reviewed\n---\n';
    const filePath = writeFile('tasks/task-1 - Keys.md', content);
    await expect(writer.updateTask('TASK-1', { status: 'Done' }, parser)).rejects.toThrow(
      /could not be parsed/
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('saves a description whose only change is indenting its first line', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Indent.md',
      '---\nid: TASK-1\ntitle: Indent\nstatus: To Do\n---\n\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nexample\n<!-- SECTION:DESCRIPTION:END -->\n'
    );
    await writer.updateTask('TASK-1', { description: '    example' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toContain(
      '<!-- SECTION:DESCRIPTION:BEGIN -->\n    example\n<!-- SECTION:DESCRIPTION:END -->'
    );
  });

  it('stamps updated_date when the assignee from a legacy assignees list is removed', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Legacy.md',
      "---\nid: TASK-1\ntitle: Legacy\nstatus: To Do\nassignees: [bob]\ncreated_date: '2026-01-15T09:00:00Z'\n---\n"
    );
    await writer.updateTask('TASK-1', { assignee: [] }, parser);
    expect(frontmatterLine(fs.readFileSync(filePath, 'utf-8'), 'updated_date')).toMatch(ISO_UTC);
  });
});

describe('local Codex review follow-ups, round 10', () => {
  it('keeps a task readable after an edit when nested metadata merges in an assignee list', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Nested.md',
      '---\nid: TASK-1\ntitle: Nested\nstatus: To Do\nbase: &base {assignee: [bob]}\nmetadata: {<<: *base}\n---\n'
    );
    await writer.updateTask('TASK-1', { status: 'Done' }, parser);
    // Upstream's parser quotes assignee values too, so no assignee line may carry an anchor
    expect(fs.readFileSync(filePath, 'utf-8')).not.toMatch(/assignee: [&*]/);
    parser.invalidateTaskCache(filePath);
    const task = await parser.getTask('TASK-1');
    expect(task?.status).toBe('Done');
  });

  it('leaves a checklist alone when a save only changes an item number (TASK-179)', async () => {
    // Items are numbered by position, as upstream numbers them; its checklistItemsEqual then
    // finds the list unchanged and keeps it as written
    const content =
      '---\nid: TASK-1\ntitle: Ids\nstatus: To Do\n---\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #2 First\n<!-- AC:END -->\n';
    const filePath = writeFile('tasks/task-1 - Ids.md', content);
    await writer.updateTask('TASK-1', { acceptanceCriteria: '- [ ] #1 First' } as never, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });
});

describe('local Codex review follow-ups, round 11', () => {
  it('leaves a CRLF file alone when a multi-line section is saved with its text', async () => {
    const content = [
      '---',
      'id: TASK-1',
      'title: Crlf',
      'status: To Do',
      "updated_date: '2026-01-16T09:00:00Z'",
      '---',
      '',
      '## Description',
      '',
      '<!-- SECTION:DESCRIPTION:BEGIN -->',
      'Line one',
      'Line two',
      '<!-- SECTION:DESCRIPTION:END -->',
      '',
    ].join('\r\n');
    const filePath = writeFile('tasks/task-1 - Crlf.md', content);
    const task = await parser.getTask('TASK-1');
    await writer.updateTask('TASK-1', { description: task!.description }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);

    await writer.updateTask('TASK-1', { description: 'Line one\r\nLine 2' }, parser);
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain('Line one\r\nLine 2\r\n');
    expect(written).not.toContain('\r\r\n');
  });
});

describe('local Codex review follow-ups, round 12', () => {
  it('reads a per-task status callback as YAML does, keeping quotes inside the command', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Callback.md',
      '---\nid: TASK-1\ntitle: Callback\nstatus: To Do\nonStatusChange: \'echo "https://example.com"\'\n---\n'
    );
    await writer.updateTask('TASK-1', { status: 'Done' }, parser);
    parser.invalidateTaskCache(filePath);
    const task = await parser.getTask('TASK-1');
    expect(task?.onStatusChange).toBe('echo "https://example.com"');
  });
});

describe('local Codex review follow-ups, round 14', () => {
  it('reads a task whose assignee line holds only a comment ahead of its block list', async () => {
    writeFile(
      'tasks/task-1 - Comment.md',
      "---\nid: TASK-1\ntitle: Comment\nstatus: To Do\nassignee: # owner\n  - '@bob'\nonStatusChange: ./notify.sh\n---\n"
    );
    const task = await parser.getTask('TASK-1');
    expect(task?.assignee).toEqual(['@bob']);
    expect(task?.onStatusChange).toBe('./notify.sh');
  });

  it('writes a shared reporter list in full, without an anchor', async () => {
    const filePath = writeFile(
      'tasks/task-1 - Reporter.md',
      '---\nid: TASK-1\ntitle: Reporter\nstatus: To Do\nbase: &details {reporter: [alice, bob]}\nmetadata: {<<: *details}\n---\n'
    );
    await writer.updateTask('TASK-1', { status: 'Done' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).not.toMatch(/(?:assignee|reporter): [&*]/);
  });
});
