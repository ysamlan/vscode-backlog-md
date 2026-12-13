/**
 * TASK-167.1: data-integrity rules from upstream Backlog.md v1.57.4.
 *
 * These tests run against a real temporary backlog folder (no fs mocks) so they
 * exercise the parser and writer together the way the extension uses them.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { BacklogWriter } from '../../core/BacklogWriter';
import { BacklogParser } from '../../core/BacklogParser';
import { initializeBacklog } from '../../core/initBacklog';
import {
  createDependencyLookup,
  isTerminalStatus,
  resolveDependencyBlockers,
} from '../../core/dependencyReadiness';
import { canonicalTaskId, taskIdsEqual, type Task } from '../../core/types';

let root: string;
let backlog: string;
let parser: BacklogParser;
let writer: BacklogWriter;

function writeRecord(
  relativePath: string,
  frontmatter: Record<string, unknown>,
  body = ''
): string {
  const filePath = path.join(backlog, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const fm = yaml.dump(frontmatter, { lineWidth: -1 }).trimEnd();
  fs.writeFileSync(filePath, `---\n${fm}\n---\n${body}`, 'utf-8');
  return filePath;
}

function writeTask(
  folder: string,
  id: string,
  extra: Partial<Record<string, unknown>> = {}
): string {
  const lower = id.toLowerCase();
  return writeRecord(`${folder}/${lower} - Title.md`, {
    id,
    title: `Title ${id}`,
    status: 'To Do',
    assignee: [],
    dependencies: [],
    ...extra,
  });
}

function readFrontmatter(filePath: string): Record<string, unknown> {
  const content = fs.readFileSync(filePath, 'utf-8');
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  return yaml.load(match![1]) as Record<string, unknown>;
}

function writeConfig(lines: string[]): void {
  fs.writeFileSync(
    path.join(backlog, 'config.yml'),
    ['project_name: "Test"', 'statuses: ["To Do", "In Progress", "Done"]', ...lines].join('\n'),
    'utf-8'
  );
  parser.invalidateConfigCache();
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'backlog-integrity-'));
  backlog = path.join(root, 'backlog');
  fs.mkdirSync(path.join(backlog, 'tasks'), { recursive: true });
  parser = new BacklogParser(backlog);
  writer = new BacklogWriter();
  writeConfig([]);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('task ID allocation reserves archived IDs (AC #1)', () => {
  it('skips IDs held in archive/tasks/', async () => {
    writeTask('tasks', 'TASK-1');
    writeTask('archive/tasks', 'TASK-5');

    const created = await writer.createTask(backlog, { title: 'New' }, parser);

    expect(created.id).toBe('TASK-6');
  });

  it('skips IDs held in the legacy completed/ folder', async () => {
    writeTask('tasks', 'TASK-1');
    writeTask('completed', 'TASK-7');

    const created = await writer.createTask(backlog, { title: 'New' }, parser);

    expect(created.id).toBe('TASK-8');
  });

  it('skips archived IDs when promoting a draft', async () => {
    writeTask('archive/tasks', 'TASK-3');
    writeRecord('drafts/draft-1 - Idea.md', {
      id: 'DRAFT-1',
      title: 'Idea',
      status: 'Draft',
      assignee: [],
      dependencies: [],
    });

    const newId = await writer.promoteDraft('DRAFT-1', parser);

    expect(newId).toBe('TASK-4');
  });

  it('skips subtask IDs held in archive/tasks/ and completed/', async () => {
    writeTask('tasks', 'TASK-2');
    writeTask('tasks', 'TASK-2.1', { parent_task_id: 'TASK-2' });
    writeTask('archive/tasks', 'TASK-2.3', { parent_task_id: 'TASK-2' });

    const first = await writer.createSubtask('TASK-2', backlog, parser);
    expect(first.id).toBe('TASK-2.4');

    writeTask('completed', 'TASK-2.6', { parent_task_id: 'TASK-2' });
    const second = await writer.createSubtask('TASK-2', backlog, parser);
    expect(second.id).toBe('TASK-2.7');
  });
});

describe('doc and decision ID allocation reserves archived IDs (AC #2)', () => {
  it('skips IDs held by archived docs, including nested ones', async () => {
    writeRecord('docs/doc-001 - Live.md', { id: 'doc-001', title: 'Live' });
    writeRecord('archive/docs/guides/doc-004 - Old.md', { id: 'doc-004', title: 'Old' });

    const created = await writer.createDocument(backlog, 'New doc');

    expect(created.id.toLowerCase()).toBe('doc-005');
  });

  it('skips IDs held by archived decisions', async () => {
    writeRecord('decisions/decision-001 - Live.md', { id: 'decision-001', title: 'Live' });
    writeRecord('archive/decisions/decision-003 - Old.md', { id: 'decision-003', title: 'Old' });

    const created = await writer.createDecision(backlog, 'New decision');

    expect(created.id.toLowerCase()).toBe('decision-004');
  });
});

describe('default_assignee list values (AC #3)', () => {
  it('writes a flat assignee list when default_assignee is a list', async () => {
    writeConfig(['default_assignee:', '  - "@alice"', '  - "@bob"']);

    const created = await writer.createTask(backlog, { title: 'New' }, parser);

    expect(readFrontmatter(created.filePath).assignee).toEqual(['@alice', '@bob']);
  });

  it('writes a flat assignee list for subtasks when default_assignee is a list', async () => {
    writeConfig(['default_assignee: ["@alice"]']);
    writeTask('tasks', 'TASK-1');

    const created = await writer.createSubtask('TASK-1', backlog, parser);

    expect(readFrontmatter(created.filePath).assignee).toEqual(['@alice']);
  });

  it('keeps wrapping a single-string default_assignee', async () => {
    writeConfig(['default_assignee: "@carol"']);

    const created = await writer.createTask(backlog, { title: 'New' }, parser);

    expect(readFrontmatter(created.filePath).assignee).toEqual(['@carol']);
  });
});

describe('archiving keeps links (AC #4)', () => {
  it('leaves other tasks dependencies and references to the archived task intact', async () => {
    writeTask('tasks', 'TASK-2');
    const dependentPath = writeTask('tasks', 'TASK-9', {
      dependencies: ['TASK-2', 'TASK-3'],
      references: ['TASK-2', 'https://example.com'],
    });
    const before = fs.readFileSync(dependentPath, 'utf-8');

    await writer.archiveTask('TASK-2', parser);

    expect(fs.existsSync(path.join(backlog, 'archive/tasks/task-2 - Title.md'))).toBe(true);
    expect(fs.readFileSync(dependentPath, 'utf-8')).toBe(before);
  });
});

describe('archiving drafts (AC #5)', () => {
  it('moves an archived draft to archive/drafts/ and lists it with archived items', async () => {
    writeRecord('drafts/draft-1 - Idea.md', {
      id: 'DRAFT-1',
      title: 'Idea',
      status: 'Draft',
      assignee: [],
      dependencies: [],
    });

    const destination = await writer.archiveTask('DRAFT-1', parser);

    expect(destination).toBe(path.join(backlog, 'archive/drafts/draft-1 - Idea.md'));
    const archived = await parser.getArchivedTasks();
    expect(archived.map((t) => t.id)).toContain('DRAFT-1');
    expect(archived.find((t) => t.id === 'DRAFT-1')?.folder).toBe('archive');
  });

  it('restores an archived draft back to drafts/', async () => {
    writeRecord('archive/drafts/draft-2 - Idea.md', {
      id: 'DRAFT-2',
      title: 'Idea',
      status: 'Draft',
      assignee: [],
      dependencies: [],
    });

    const destination = await writer.restoreArchivedTask('DRAFT-2', parser);

    expect(destination).toBe(path.join(backlog, 'drafts/draft-2 - Idea.md'));
  });
});

describe('demote and delete remove links to the vacated ID (AC #6)', () => {
  function seedDependents() {
    return {
      active: writeTask('tasks', 'TASK-9', {
        dependencies: ['TASK-2', 'TASK-3'],
        references: [' task-2 ', 'https://example.com/TASK-2'],
      }),
      archived: writeTask('archive/tasks', 'TASK-4', { dependencies: ['TASK-2'] }),
      completed: writeTask('completed', 'TASK-6', { dependencies: ['task-2'] }),
      draft: writeRecord('drafts/draft-3 - Idea.md', {
        id: 'DRAFT-3',
        title: 'Idea',
        status: 'Draft',
        assignee: [],
        dependencies: ['TASK-2'],
      }),
      unrelated: writeTask('tasks', 'TASK-10', { dependencies: ['TASK-20'] }),
    };
  }

  function expectCleaned(paths: ReturnType<typeof seedDependents>, unrelatedBefore: string) {
    const active = readFrontmatter(paths.active);
    expect(active.dependencies).toEqual(['TASK-3']);
    expect(active.references).toEqual(['https://example.com/TASK-2']);
    expect(readFrontmatter(paths.archived).dependencies).toEqual([]);
    expect(readFrontmatter(paths.completed).dependencies).toEqual([]);
    expect(readFrontmatter(paths.draft).dependencies).toEqual([]);
    expect(fs.existsSync(paths.archived)).toBe(true);
    expect(fs.readFileSync(paths.unrelated, 'utf-8')).toBe(unrelatedBefore);
  }

  it('demoting a task removes links to it from tasks, archived tasks, and drafts', async () => {
    writeTask('tasks', 'TASK-2');
    const paths = seedDependents();
    const unrelatedBefore = fs.readFileSync(paths.unrelated, 'utf-8');

    await writer.demoteTask('TASK-2', parser);

    expectCleaned(paths, unrelatedBefore);
  });

  it('deleting an archived task removes links to it from tasks, archived tasks, and drafts', async () => {
    const target = writeTask('archive/tasks', 'TASK-2');
    const paths = seedDependents();
    const unrelatedBefore = fs.readFileSync(paths.unrelated, 'utf-8');

    await writer.deleteTask('TASK-2', parser);

    expect(fs.existsSync(target)).toBe(false);
    expectCleaned(paths, unrelatedBefore);
  });

  it('refuses to delete a task that is still on the board (archive it first)', async () => {
    const target = writeTask('tasks', 'TASK-2');

    await expect(writer.deleteTask('TASK-2', parser)).rejects.toThrow(/archive/i);
    expect(fs.existsSync(target)).toBe(true);
  });

  it('refuses to delete a task that other tasks name as their parent', async () => {
    const target = writeTask('archive/tasks', 'TASK-2');
    writeTask('tasks', 'TASK-2.1', { parent_task_id: 'TASK-2' });

    await expect(writer.deleteTask('TASK-2', parser)).rejects.toThrow(/TASK-2\.1/);
    expect(fs.existsSync(target)).toBe(true);
  });
});

describe('completed/ is legacy archive (AC #7)', () => {
  it('does not create completed/ on init', () => {
    const initRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'backlog-init-'));
    try {
      const created = initializeBacklog(initRoot, {
        projectName: 'X',
        taskPrefix: 'task',
        statuses: ['To Do', 'Done'],
      });
      expect(fs.existsSync(path.join(created, 'completed'))).toBe(false);
      expect(fs.existsSync(path.join(created, 'archive', 'tasks'))).toBe(true);
      expect(fs.existsSync(path.join(created, 'archive', 'drafts'))).toBe(true);
    } finally {
      fs.rmSync(initRoot, { recursive: true, force: true });
    }
  });

  it('no longer offers a way to move tasks into completed/', () => {
    expect((writer as unknown as Record<string, unknown>).completeTask).toBeUndefined();
  });

  it('lists completed/ files as archived tasks', async () => {
    writeTask('completed', 'TASK-7', { status: 'Done' });

    const archived = await parser.getArchivedTasks();
    const legacy = archived.find((t) => t.id === 'TASK-7');
    expect(legacy?.folder).toBe('archive');
    expect((await parser.getTask('TASK-7'))?.folder).toBe('archive');
  });

  it('restores a completed/ task to tasks/', async () => {
    writeTask('completed', 'TASK-7', { status: 'Done' });

    const destination = await writer.restoreArchivedTask('TASK-7', parser);

    expect(destination).toBe(path.join(backlog, 'tasks/task-7 - Title.md'));
  });
});

describe('archived tasks are read-only (AC #8)', () => {
  it('refuses field updates to an archived task', async () => {
    const archivedPath = writeTask('archive/tasks', 'TASK-4');
    const before = fs.readFileSync(archivedPath, 'utf-8');

    await expect(writer.updateTask('TASK-4', { status: 'Done' }, parser)).rejects.toThrow(
      /archived/i
    );
    expect(fs.readFileSync(archivedPath, 'utf-8')).toBe(before);
  });

  it('refuses to archive a task that is already archived', async () => {
    writeTask('archive/tasks', 'TASK-4');

    await expect(writer.archiveTask('TASK-4', parser)).rejects.toThrow(/already archived/i);
  });
});

describe('dependency readiness (AC #9)', () => {
  const statuses = ['To Do', 'In Progress', 'Done'];
  const task = (id: string, status: string): Task =>
    ({
      id,
      title: id,
      status,
      filePath: '',
      labels: [],
      assignee: [],
      dependencies: [],
      acceptanceCriteria: [],
      definitionOfDone: [],
    }) as Task;

  it('treats the last configured status as final, case-insensitively', () => {
    expect(isTerminalStatus('done', statuses)).toBe(true);
    expect(isTerminalStatus(' Done ', statuses)).toBe(true);
    expect(isTerminalStatus('In Progress', statuses)).toBe(false);
    // No configured statuses: upstream falls back to its defaults, whose last is Done
    expect(isTerminalStatus('Done', [])).toBe(true);
    expect(isTerminalStatus('To Do', [])).toBe(false);
  });

  it('counts an archived dependency as satisfied only in the final status', () => {
    const lookup = new Map<string, Task>([
      ['TASK-1', task('TASK-1', 'Done')],
      ['TASK-2', task('TASK-2', 'To Do')],
      ['TASK-3', task('TASK-3', 'In Progress')],
    ]);

    const holder = {
      ...task('TASK-9', 'To Do'),
      dependencies: ['TASK-1', 'TASK-2', 'TASK-3', 'TASK-404'],
    };
    const result = resolveDependencyBlockers(holder, (id) => lookup.get(id), statuses);

    expect(result.blocking).toEqual(['TASK-2', 'TASK-3']);
    expect(result.missing).toEqual(['TASK-404']);
  });

  it('never marks a finished or archived task as blocked, but still reports missing links', () => {
    const lookup = createDependencyLookup([], [task('TASK-2', 'To Do')]);
    const finished = { ...task('TASK-9', 'Done'), dependencies: ['TASK-2', 'TASK-404'] };
    const archived = {
      ...task('TASK-8', 'To Do'),
      folder: 'archive' as const,
      dependencies: ['TASK-2'],
    };

    expect(resolveDependencyBlockers(finished, lookup, statuses)).toEqual({
      blocking: [],
      missing: ['TASK-404'],
      unsatisfied: [],
    });
    expect(resolveDependencyBlockers(archived, lookup, statuses).unsatisfied).toEqual([]);
  });

  it('treats a dependency that two archived records claim with different statuses as unresolved', () => {
    const lookup = createDependencyLookup(
      [],
      [task('TASK-3', 'Done'), { ...task('TASK-003', 'To Do') }]
    );
    const holder = { ...task('TASK-9', 'To Do'), dependencies: ['TASK-3'] };

    expect(resolveDependencyBlockers(holder, lookup, statuses).missing).toEqual(['TASK-3']);
  });

  it('looks dependencies up by canonical ID, giving bare numbers the holder prefix', () => {
    const lookup = createDependencyLookup(
      [task('BUG-7', 'Done')],
      [task('BUG-008', 'To Do'), task('TASK-7', 'To Do')]
    );
    const holder = { ...task('BUG-1', 'To Do'), dependencies: ['bug-07', '8', 'BUG-404'] };

    expect(resolveDependencyBlockers(holder, lookup, statuses)).toEqual({
      blocking: ['8'],
      missing: ['BUG-404'],
      unsatisfied: ['8', 'BUG-404'],
    });
  });
});

describe('Codex review follow-ups', () => {
  it('reserves draft IDs held by archived drafts so they are not shadowed', async () => {
    writeRecord('archive/drafts/draft-1 - Old.md', {
      id: 'DRAFT-1',
      title: 'Old',
      status: 'Draft',
      assignee: [],
      dependencies: [],
    });
    writeRecord('archive/tasks/draft-2 - Legacy.md', {
      id: 'DRAFT-2',
      title: 'Legacy',
      status: 'Draft',
      assignee: [],
      dependencies: [],
    });

    const created = await writer.createDraft(backlog, parser);

    expect(created.id).toBe('DRAFT-3');
  });

  it('reserves task IDs claimed by archived frontmatter, not just file names', async () => {
    writeRecord('archive/tasks/task-2 - Old.md', {
      id: 'TASK-3',
      title: 'Old',
      status: 'Done',
      assignee: [],
      dependencies: [],
    });

    const created = await writer.createTask(backlog, { title: 'New' }, parser);

    expect(created.id).toBe('TASK-4');
  });

  it('reserves doc IDs claimed by archived frontmatter', async () => {
    writeRecord('archive/docs/doc-001 - Old.md', { id: 'doc-007', title: 'Old' });

    const created = await writer.createDocument(backlog, 'New');

    expect(created.id.toLowerCase()).toBe('doc-008');
  });

  it('treats leading zeros as cosmetic when matching parents and links', async () => {
    const target = writeTask('archive/tasks', 'TASK-001');
    writeTask('tasks', 'TASK-2', { parent_task_id: 'TASK-1' });

    await expect(writer.deleteTask('TASK-001', parser)).rejects.toThrow(/TASK-2/);
    expect(fs.existsSync(target)).toBe(true);
  });

  it('removes zero-padded spellings of the vacated ID', async () => {
    writeTask('tasks', 'TASK-5');
    const dependent = writeTask('tasks', 'TASK-9', { dependencies: ['TASK-005', 'TASK-6'] });

    await writer.demoteTask('TASK-5', parser);

    expect(readFrontmatter(dependent).dependencies).toEqual(['TASK-6']);
  });

  it('cleans links in records whose frontmatter has unquoted @ values', async () => {
    writeTask('tasks', 'TASK-5');
    const dependent = path.join(backlog, 'tasks/task-9 - Title.md');
    fs.writeFileSync(
      dependent,
      '---\nid: TASK-9\ntitle: Dependent\nstatus: To Do\nreporter: @alice\nassignee: []\ndependencies:\n  - TASK-5\n---\n\nBody stays\n',
      'utf-8'
    );

    await writer.demoteTask('TASK-5', parser);

    const fm = readFrontmatter(dependent);
    expect(fm.dependencies).toEqual([]);
    expect(fm.reporter).toBe('@alice');
    expect(fs.readFileSync(dependent, 'utf-8')).toContain('Body stays');
  });

  it('refuses to rewrite a task whose frontmatter cannot be parsed, instead of dropping it', async () => {
    const broken = path.join(backlog, 'tasks/task-9 - Title.md');
    const brokenContent = '---\nid: TASK-9\ntitle: Broken\nlabels: [unclosed\n---\n\nBody\n';
    fs.writeFileSync(broken, brokenContent, 'utf-8');

    await expect(writer.updateTask('TASK-9', { status: 'Done' }, parser)).rejects.toThrow();
    expect(fs.readFileSync(broken, 'utf-8')).toBe(brokenContent);
  });

  it('applies default_assignee to new drafts (the New Task flow creates then promotes a draft)', async () => {
    writeConfig(['default_assignee: ["@alice", "@bob"]']);

    const draft = await writer.createDraft(backlog, parser);
    const taskId = await writer.promoteDraft(draft.id, parser);

    const task = await parser.getTask(taskId);
    expect(task?.assignee).toEqual(['@alice', '@bob']);
  });

  it('restores a legacy archived draft from archive/tasks/ to drafts/', async () => {
    writeRecord('archive/tasks/draft-4 - Legacy.md', {
      id: 'DRAFT-4',
      title: 'Legacy',
      status: 'Draft',
      assignee: [],
      dependencies: [],
    });

    const destination = await writer.restoreArchivedTask('DRAFT-4', parser);

    expect(destination).toBe(path.join(backlog, 'drafts/draft-4 - Legacy.md'));
  });

  it('removes links to its own old ID from the demoted draft', async () => {
    writeTask('tasks', 'TASK-5', { dependencies: ['TASK-5'], references: ['TASK-5', 'x.md'] });

    const draftId = await writer.demoteTask('TASK-5', parser);

    const draft = await parser.getTask(draftId);
    expect(draft?.dependencies).toEqual([]);
    expect(draft?.references).toEqual(['x.md']);
  });

  it('compares task IDs canonically (case and leading zeros)', () => {
    expect(canonicalTaskId('task-001')).toBe(canonicalTaskId('TASK-1'));
    expect(canonicalTaskId('TASK-2.01')).toBe(canonicalTaskId('task-2.1'));
    expect(canonicalTaskId('TASK-10')).not.toBe(canonicalTaskId('TASK-1'));
    expect(canonicalTaskId('BUG-1')).not.toBe(canonicalTaskId('TASK-1'));
    expect(canonicalTaskId('TASK-9007199254740992')).not.toBe(
      canonicalTaskId('TASK-9007199254740993')
    );
    expect(canonicalTaskId('TASK-0')).toBe('TASK-0');
    expect(taskIdsEqual('5', 'TASK-005')).toBe(true);
    expect(taskIdsEqual('bug-5', '5')).toBe(true);
    expect(taskIdsEqual('BUG-5', 'TASK-5')).toBe(false);
  });

  it('reserves an archived frontmatter ID even when the line has a YAML comment', async () => {
    const filePath = path.join(backlog, 'archive/tasks/task-2 - Old.md');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      filePath,
      '---\nid: TASK-3 # retained identity\ntitle: Old\nstatus: Done\n---\n\nBody\n',
      'utf-8'
    );

    const created = await writer.createTask(backlog, { title: 'New' }, parser);

    expect(created.id).toBe('TASK-4');
  });

  it('keeps a dependent body that starts with a horizontal rule intact during link cleanup', async () => {
    writeTask('tasks', 'TASK-5');
    const dependent = path.join(backlog, 'tasks/task-9 - Title.md');
    const body = '---\n\nA paragraph between rules.\n\n---\n\nTail\n';
    fs.writeFileSync(
      dependent,
      `---\nid: TASK-9\ntitle: Dependent\nstatus: To Do\nassignee: []\ndependencies:\n  - TASK-5\n---\n\n${body}`,
      'utf-8'
    );

    await writer.demoteTask('TASK-5', parser);

    const content = fs.readFileSync(dependent, 'utf-8');
    expect(content).toContain(body);
    expect(readFrontmatter(dependent).dependencies).toEqual([]);
  });

  it('does not reinterpret valid YAML when rewriting a record', async () => {
    const filePath = path.join(backlog, 'tasks/task-9 - Title.md');
    fs.writeFileSync(
      filePath,
      '---\nid: TASK-9\ntitle: T\nstatus: To Do\nreporter: alice # note\nassignee: ["last,first"]\ndependencies: []\n---\n\nBody\n',
      'utf-8'
    );

    await writer.updateTask('TASK-9', { priority: 'high' }, parser);

    const fm = readFrontmatter(filePath);
    expect(fm.reporter).toBe('alice');
    expect(fm.assignee).toEqual(['last,first']);
  });

  it('gives concurrent new drafts different IDs and files', async () => {
    writeConfig(['default_assignee: "@alice"']);

    const [a, b] = await Promise.all([
      writer.createDraft(backlog, parser),
      writer.createDraft(backlog, parser),
    ]);

    expect(a.id).not.toBe(b.id);
    expect(fs.existsSync(a.filePath) && fs.existsSync(b.filePath)).toBe(true);
  });

  it('treats a bare numeric parent or dependency as the same task', async () => {
    const target = writeTask('archive/tasks', 'TASK-5');
    writeTask('tasks', 'TASK-6', { parent_task_id: '5' });
    await expect(writer.deleteTask('TASK-5', parser)).rejects.toThrow(/TASK-6/);
    expect(fs.existsSync(target)).toBe(true);
  });

  it("resolves a bare dependency in the holder's namespace when deleting a draft", async () => {
    writeTask('tasks', 'TASK-5');
    const draft = writeTask('archive/drafts', 'DRAFT-5', { status: 'Draft' });
    const dependent = writeTask('tasks', 'TASK-9', { dependencies: ['5'] });
    writeTask('tasks', 'TASK-10', { parent_task_id: '5' });

    await writer.deleteTask('DRAFT-5', parser);

    expect(fs.existsSync(draft)).toBe(false);
    expect(readFrontmatter(dependent).dependencies).toEqual(['5']);
  });

  it('recomputes links from the current file, so concurrent removals both stick', async () => {
    writeTask('archive/tasks', 'TASK-5');
    writeTask('archive/tasks', 'TASK-12');
    const dependent = writeTask('tasks', 'TASK-9', {
      dependencies: ['TASK-5', 'TASK-12', 'TASK-7'],
    });

    await Promise.all([writer.deleteTask('TASK-5', parser), writer.deleteTask('TASK-12', parser)]);

    expect(readFrontmatter(dependent).dependencies).toEqual(['TASK-7']);
  });

  it('keeps structured and numeric link entries intact, removing only the vacated ID', async () => {
    writeTask('archive/tasks', 'TASK-5');
    const dependent = path.join(backlog, 'tasks/task-9 - Title.md');
    fs.writeFileSync(
      dependent,
      '---\nid: TASK-9\ntitle: T\nstatus: To Do\nassignee: []\ndependencies: [5, {id: TASK-12}, 7]\n---\n\nBody\n',
      'utf-8'
    );

    await writer.deleteTask('TASK-5', parser);

    expect(readFrontmatter(dependent).dependencies).toEqual([{ id: 'TASK-12' }, 7]);
  });

  it('removes a numeric self-dependency from the demoted draft', async () => {
    const source = path.join(backlog, 'tasks/task-5 - Title.md');
    fs.writeFileSync(
      source,
      '---\nid: TASK-5\ntitle: T\nstatus: To Do\nassignee: []\ndependencies: [5, TASK-6]\n---\n\nBody\n',
      'utf-8'
    );

    const draftId = await writer.demoteTask('TASK-5', parser);

    expect((await parser.getTask(draftId))?.dependencies).toEqual(['TASK-6']);
  });

  it('refuses to promote a draft whose frontmatter cannot be parsed, without moving it', async () => {
    const draft = path.join(backlog, 'drafts/draft-1 - Broken.md');
    const content = '---\nid: DRAFT-1\ntitle: Broken\nlabels: [unclosed\n---\n\n# Broken\n';
    fs.mkdirSync(path.dirname(draft), { recursive: true });
    fs.writeFileSync(draft, content, 'utf-8');

    await expect(writer.promoteDraft('DRAFT-1', parser)).rejects.toThrow(/could not be parsed/);
    expect(fs.readFileSync(draft, 'utf-8')).toBe(content);
  });

  it('refuses to restore or delete when two archived records share the ID', async () => {
    const legacy = writeTask('completed', 'TASK-3');
    const archived = writeTask('archive/tasks', 'TASK-3');

    await expect(writer.deleteTask('TASK-3', parser)).rejects.toThrow(/more than one/i);
    await expect(writer.restoreArchivedTask('TASK-3', parser)).rejects.toThrow(/more than one/i);
    expect(fs.existsSync(legacy) && fs.existsSync(archived)).toBe(true);
  });

  it('refuses to delete an ID claimed by another file, even in the same folder or on the board', async () => {
    const first = writeTask('archive/tasks', 'TASK-1');
    const second = writeRecord('archive/tasks/task-1 - Copy.md', {
      id: 'TASK-1',
      title: 'Copy',
      status: 'Done',
      assignee: [],
      dependencies: [],
    });
    await expect(writer.deleteTask('TASK-1', parser)).rejects.toThrow(/more than one/i);
    expect(fs.existsSync(first) && fs.existsSync(second)).toBe(true);

    writeTask('archive/tasks', 'TASK-2');
    writeTask('tasks', 'TASK-002');
    await expect(writer.deleteTask('TASK-2', parser)).rejects.toThrow(/more than one/i);
  });

  // Root ignores file permissions, so the read-only file would still be writable
  it.skipIf(process.getuid?.() === 0)(
    'refuses to demote, without moving anything, when a dependent file is not writable',
    async () => {
      const target = writeTask('tasks', 'TASK-5');
      const dependent = writeTask('tasks', 'TASK-9', { dependencies: ['TASK-5'] });
      fs.chmodSync(dependent, 0o444);
      try {
        await expect(writer.demoteTask('TASK-5', parser)).rejects.toThrow(/TASK-9/);
        expect(fs.existsSync(target)).toBe(true);
      } finally {
        fs.chmodSync(dependent, 0o644);
      }
    }
  );

  it('removes a scalar (non-list) link to the vacated ID', async () => {
    writeTask('archive/tasks', 'TASK-2');
    const dependent = path.join(backlog, 'tasks/task-9 - Title.md');
    fs.writeFileSync(
      dependent,
      '---\nid: TASK-9\ntitle: T\nstatus: To Do\nassignee: []\ndependencies: TASK-2\nreferences: task-2\n---\n\nBody\n',
      'utf-8'
    );

    await writer.deleteTask('TASK-2', parser);

    const fm = readFrontmatter(dependent);
    expect(fm.dependencies).toEqual([]);
    expect(fm.references ?? []).toEqual([]);
  });

  it('quotes only the bare @ values when recovering invalid frontmatter', async () => {
    writeTask('tasks', 'TASK-5');
    const dependent = path.join(backlog, 'tasks/task-9 - Title.md');
    fs.writeFileSync(
      dependent,
      '---\nid: TASK-9\ntitle: T\nstatus: To Do\nreporter: @alice\nassignee: ["last,first", @bob]\ndependencies:\n  - TASK-5\n---\n\nBody\n',
      'utf-8'
    );

    await writer.demoteTask('TASK-5', parser);

    const fm = readFrontmatter(dependent);
    expect(fm.reporter).toBe('@alice');
    expect(fm.assignee).toEqual(['last,first', '@bob']);
  });

  it('finds a task by any spelling of its ID', async () => {
    writeTask('tasks', 'TASK-7');

    expect((await parser.getTask('task-007'))?.id).toBe('TASK-7');
    expect((await parser.getTask('7'))?.id).toBe('TASK-7');
  });

  it('removes bare numeric dependencies on a vacated ID but keeps bare free-text references', async () => {
    writeTask('tasks', 'TASK-5');
    const dependent = writeTask('tasks', 'TASK-9', {
      dependencies: ['5', 'TASK-6'],
      references: ['5', 'task-005', 'docs/a.md'],
    });

    await writer.demoteTask('TASK-5', parser);

    const fm = readFrontmatter(dependent);
    expect(fm.dependencies).toEqual(['TASK-6']);
    expect(fm.references).toEqual(['5', 'docs/a.md']);
  });
});
