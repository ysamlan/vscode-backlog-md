/**
 * TASK-167.4: configured priorities and the final configured status, as upstream Backlog.md
 * v1.57.4 (`src/utils/priority-config.ts`, `src/utils/terminal-status.ts`, `src/markdown/parser.ts`).
 *
 * Parser and writer tests run against a real temporary backlog folder (no fs mocks).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { compareByOrdinal, sortCardsByOrdinal } from '../../core/ordinalUtils';
import { effectiveStatuses, inStatusColumn, statusMenuOptions } from '../../core/types';
import {
  formatPriorityLabel,
  getPriorityOptions,
  priorityClassName,
  priorityMenuOptions,
  priorityRanker,
  resolvePriorityUpdate,
} from '../../core/priorityConfig';

describe('priorityConfig', () => {
  it('lists configured priorities highest first, collapsing whitespace and dropping duplicates', () => {
    expect(getPriorityOptions(['Critical', ' Very   High ', 'critical', '', 'Low'])).toEqual([
      { label: 'Critical', value: 'critical' },
      { label: 'Very High', value: 'very high' },
      { label: 'Low', value: 'low' },
    ]);
  });

  it('falls back to High, Medium, Low when none are configured', () => {
    const defaults = [
      { label: 'High', value: 'high' },
      { label: 'Medium', value: 'medium' },
      { label: 'Low', value: 'low' },
    ];
    expect(getPriorityOptions(undefined)).toEqual(defaults);
    expect(getPriorityOptions([])).toEqual(defaults);
    expect(getPriorityOptions(['  '])).toEqual(defaults);
  });

  it('falls back to the defaults when config priorities is not a list', () => {
    expect(getPriorityOptions('Critical').map((o) => o.value)).toEqual(['high', 'medium', 'low']);
    expect(getPriorityOptions(false).map((o) => o.value)).toEqual(['high', 'medium', 'low']);
    expect(getPriorityOptions({ high: 1 }).map((o) => o.value)).toEqual(['high', 'medium', 'low']);
  });

  it('resolves only configured priorities, in any letter case', () => {
    const configured = ['P0', 'P1', 'P2'];
    expect(resolvePriorityUpdate('p1', configured)).toBe('p1');
    expect(resolvePriorityUpdate(' P0 ', configured)).toBe('p0');
    expect(resolvePriorityUpdate('high', configured)).toBeUndefined();
    expect(resolvePriorityUpdate('high', undefined)).toBe('high');
    expect(resolvePriorityUpdate('critical', undefined)).toBeUndefined();
  });

  it('treats an empty webview priority as clearing it and ignores unconfigured ones', () => {
    expect(resolvePriorityUpdate('', ['Critical'])).toBe('');
    expect(resolvePriorityUpdate('Critical', ['Critical'])).toBe('critical');
    expect(resolvePriorityUpdate('high', ['Critical'])).toBeUndefined();
    expect(resolvePriorityUpdate(undefined, ['Critical'])).toBeUndefined();
  });

  it('ranks the highest configured priority heaviest and anything else as no priority', () => {
    const rank = priorityRanker(getPriorityOptions(['Critical', 'High', 'Medium', 'Low']));
    expect(rank('critical')).toBe(4);
    expect(rank(' Low ')).toBe(1);
    expect(rank('urgent')).toBe(0);
    expect(rank(undefined)).toBe(0);
    expect(priorityRanker()('high')).toBe(3);
  });

  it('makes a safe CSS class fragment from any priority', () => {
    expect(priorityClassName('Very  High')).toBe('very-high');
    expect(priorityClassName('P0!')).toBe('p0-');
    expect(priorityClassName('Urgent/Now')).toBe('urgent-now');
  });

  it('labels a priority with its configured spelling, or title case when not configured', () => {
    expect(formatPriorityLabel('very high', getPriorityOptions(['Very HIGH']))).toBe('Very HIGH');
    expect(formatPriorityLabel('very high')).toBe('Very High');
    expect(formatPriorityLabel('')).toBe('');
  });

  it('keeps a task priority that is not configured in its priority menu', () => {
    const configured = getPriorityOptions(['P0', 'P1']);
    expect(priorityMenuOptions(configured, 'p1')).toEqual(configured);
    expect(priorityMenuOptions(configured, undefined)).toEqual(configured);
    expect(priorityMenuOptions(configured, 'urgent')).toEqual([
      ...configured,
      { label: 'Urgent', value: 'urgent' },
    ]);
    expect(priorityMenuOptions(configured, 'urgent', 'p0', 'urgent', 'later')).toEqual([
      ...configured,
      { label: 'Urgent', value: 'urgent' },
      { label: 'Later', value: 'later' },
    ]);
  });
});

describe('statuses config does not list', () => {
  const statuses = ['To Do', 'In Progress', 'Done'];

  it('adds a task status config does not list to its status menu', () => {
    expect(statusMenuOptions(statuses, 'done')).toEqual(statuses);
    expect(statusMenuOptions(statuses, 'Completed')).toEqual([...statuses, 'Completed']);
    expect(statusMenuOptions(statuses, undefined)).toEqual(statuses);
  });

  it('matches configured columns in any letter case and other columns only as spelled', () => {
    expect(inStatusColumn('to do', 'To Do', statuses)).toBe(true);
    expect(inStatusColumn('Blocked', 'Blocked', statuses)).toBe(true);
    expect(inStatusColumn('blocked', 'Blocked', statuses)).toBe(false);
    expect(inStatusColumn('Released', ' Released ', ['Open', ' Released '])).toBe(true);
  });

  it('trims configured statuses and ignores blank or non-scalar entries', () => {
    expect(effectiveStatuses(['Open', ' Released ', '', null, {}])).toEqual(['Open', 'Released']);
    expect(effectiveStatuses(['  '])).toEqual(['To Do', 'In Progress', 'Done']);
    expect(effectiveStatuses(['Open', ' Open ', 'Released'])).toEqual(['Open', 'Released']);
    expect(effectiveStatuses(['Open', 100])).toEqual(['Open', '100']);
    expect(getPriorityOptions([new Date('2026-01-01T00:00:00Z'), 'Later'])).toEqual([
      { label: '2026-01-01', value: '2026-01-01' },
      { label: 'Later', value: 'later' },
    ]);
    expect(effectiveStatuses(['Open', true])).toEqual(['Open', 'true']);
    expect(effectiveStatuses(['Open', new Date('2026-01-01T00:00:00Z')])).toEqual([
      'Open',
      '2026-01-01',
    ]);
    // The final status stays last, and letter case does not make a second status
    expect(effectiveStatuses(['Open', 'Released', 'Review', ' released '])).toEqual([
      'Open',
      'Review',
      'released',
    ]);
  });
});

describe('ordinal tiebreaker uses the configured priorities', () => {
  it('sorts the highest configured priority first when ordinals tie', () => {
    const configured = getPriorityOptions(['critical', 'high', 'medium', 'low']);
    const cards = [
      { taskId: 'TASK-1', ordinal: undefined, priority: 'high' },
      { taskId: 'TASK-2', ordinal: undefined, priority: 'critical' },
      { taskId: 'TASK-3', ordinal: undefined, priority: 'urgent' },
      { taskId: 'TASK-4', ordinal: undefined },
    ];
    expect(sortCardsByOrdinal(cards, configured).map((c) => c.taskId)).toEqual([
      'TASK-2',
      'TASK-1',
      'TASK-3',
      'TASK-4',
    ]);
  });

  it('defaults to high, medium, low', () => {
    const high = { taskId: 'TASK-2', ordinal: undefined, priority: 'high' };
    const low = { taskId: 'TASK-1', ordinal: undefined, priority: 'low' };
    expect(compareByOrdinal(high, low)).toBeLessThan(0);
  });
});

describe('parser and writer with configured priorities and statuses', () => {
  let root: string;
  let backlog: string;

  function writeConfig(lines: string[]): void {
    fs.writeFileSync(path.join(backlog, 'config.yml'), lines.join('\n') + '\n');
  }

  function writeTask(id: number, frontmatter: string[]): string {
    const filePath = path.join(backlog, 'tasks', `task-${id} - Task-${id}.md`);
    fs.writeFileSync(
      filePath,
      ['---', `id: TASK-${id}`, `title: Task ${id}`, ...frontmatter, '---', '', ''].join('\n')
    );
    return filePath;
  }

  async function parse(id: number) {
    const parser = new BacklogParser(backlog);
    await parser.getConfig();
    const tasks = await parser.getTasks();
    return { parser, task: tasks.find((t) => t.id === `TASK-${id}`)! };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'priorities-'));
    backlog = path.join(root, 'backlog');
    fs.mkdirSync(path.join(backlog, 'tasks'), { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('matches a configured status that starts with a status symbol as written', async () => {
    writeConfig(['project_name: Test', "statuses: [Open, '● Released']"]);
    writeTask(1, ["status: '● Released'"]);
    writeTask(2, ['status: ● Open']);
    expect((await parse(1)).task.status).toBe('● Released');
    expect((await parse(2)).task.status).toBe('Open');
  });

  it('re-reads tasks parsed before config.yml was first loaded', async () => {
    writeConfig(['project_name: Test', "statuses: [Open, '● Released']"]);
    writeTask(1, ["status: '● Released'"]);
    const parser = new BacklogParser(backlog);
    await parser.getTasks(); // no config loaded yet
    await parser.getConfig();
    const tasks = await parser.getTasks();
    expect(tasks.find((t) => t.id === 'TASK-1')!.status).toBe('● Released');
  });

  it('keeps a priority or status of 0', async () => {
    writeConfig(['project_name: Test', 'statuses: [Open, 0]', 'priorities: [0, 1]']);
    writeTask(1, ['status: 0', 'priority: 0']);
    const { task } = await parse(1);
    expect(task.status).toBe('0');
    expect(task.priority).toBe('0');
  });

  it('re-reads task statuses when config.yml is emptied', async () => {
    writeConfig(['statuses: [Open, DONE]']);
    writeTask(1, ['status: done']);
    const { parser, task } = await parse(1);
    expect(task.status).toBe('DONE');

    writeConfig(['# nothing configured']);
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(backlog, 'config.yml'), later, later);
    await parser.getConfig();
    const tasks = await parser.getTasks();
    expect(tasks.find((t) => t.id === 'TASK-1')!.status).toBe('Done');
  });

  it('re-reads task statuses when config.yml changes', async () => {
    writeConfig(['project_name: Test', 'statuses: [Open, Closed]']);
    writeTask(1, ['status: DONE']);
    const { parser, task } = await parse(1);
    expect(task.status).toBe('DONE');

    writeConfig(['project_name: Test', 'statuses: [Open, Done]']);
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(backlog, 'config.yml'), later, later);
    await parser.getConfig();
    const tasks = await parser.getTasks();
    expect(tasks.find((t) => t.id === 'TASK-1')!.status).toBe('Done');
  });

  it('reads any priority lowercased, without mapping it onto high/medium/low', async () => {
    writeConfig(['project_name: Test', 'priorities: [Critical, Highest, Low]']);
    writeTask(1, ['status: To Do', 'priority: Critical']);
    writeTask(2, ['status: To Do', 'priority: HIGHEST']);
    writeTask(3, ['status: To Do', "priority: 'Very   High'"]);

    expect((await parse(1)).task.priority).toBe('critical');
    expect((await parse(2)).task.priority).toBe('highest');
    expect((await parse(3)).task.priority).toBe('very high');
  });

  it('offers the configured priorities from the parser', async () => {
    writeConfig(['project_name: Test', 'priorities: [P0, P1]']);
    const parser = new BacklogParser(backlog);
    expect(await parser.getPriorityOptions()).toEqual([
      { label: 'P0', value: 'p0' },
      { label: 'P1', value: 'p1' },
    ]);
  });

  it('writes a priority lowercased', async () => {
    writeConfig(['project_name: Test', 'priorities: [Critical, Low]']);
    const filePath = writeTask(1, ['status: To Do']);
    const { parser } = await parse(1);

    await new BacklogWriter().updateTask('TASK-1', { priority: 'Critical' }, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toContain('\npriority: critical\n');
  });

  it('never rewrites a configured status', async () => {
    writeConfig(['project_name: Test', "statuses: ['Not Done', 'In Review', 'Completed']"]);
    writeTask(1, ["status: 'Not Done'"]);
    writeTask(2, ['status: completed']);
    writeTask(3, ['status: Blocked']);

    expect((await parse(1)).task.status).toBe('Not Done');
    expect((await parse(2)).task.status).toBe('Completed');
    expect((await parse(3)).task.status).toBe('Blocked');
  });

  it('keeps an unconfigured status as written instead of guessing a default one', async () => {
    writeConfig(['project_name: Test']);
    writeTask(1, ['status: done']);
    writeTask(2, ['status: Completed']);
    writeTask(3, ['status: todo']);

    expect((await parse(1)).task.status).toBe('Done');
    expect((await parse(2)).task.status).toBe('Completed');
    expect((await parse(3)).task.status).toBe('todo');
  });
});
