import { describe, expect, it } from 'vitest';
import { createTaskHierarchy, treeRows, subtaskProgress } from '../../core/taskHierarchy';
import { computeSubtasks } from '../../core/BacklogParser';
import type { Task } from '../../core/types';

const task = (id: string, parentTaskId?: string, status = 'To Do', ordinal?: number) =>
  ({ id, parentTaskId, title: id, status, ordinal, filePath: id }) as Task;
describe('nested tasks', () => {
  it('uses canonical explicit parents, direct progress and numeric sibling order', () => {
    const root = task('APP-0001');
    const second = task('APP-1.2', '1', 'Done');
    const last = task('APP-1.10', 'app-01', 'released');
    const grand = task('APP-4', '001.02', 'Released');
    const tasks = [last, grand, second, root, task('TASK-1'), task('APP-1.3')];
    const tree = createTaskHierarchy(tasks);
    expect(tree.parentOf(grand)).toBe(second);
    expect(tree.childrenOf(root)).toEqual([second, last]);
    expect(subtaskProgress(tree.childrenOf(root), ['Done', 'Released'])).toEqual({
      done: 1,
      total: 2,
    });
    computeSubtasks(tasks);
    expect(root.subtasks).toEqual(['APP-1.2', 'APP-1.10']);
    expect(second.subtasks).toEqual(['APP-4']);
    computeSubtasks([root]);
    expect(root.subtasks).toBeUndefined();
  });
  it('shows each reachable task once, preserving roots, ghost ancestors and independent expansion', () => {
    const [a, b, c, d] = [task('A-1'), task('A-2', 'A-1'), task('A-3', 'A-2'), task('A-4', 'A-1')];
    const tasks = [d, c, b, a];
    expect(treeRows(tasks, (t) => t !== b).map((r) => r.task)).toEqual([a, b, d]);
    expect(
      treeRows([c], () => true, tasks).map((r) => [r.task.id, r.depth, r.isGhostParent])
    ).toEqual([
      ['A-1', 0, true],
      ['A-2', 1, true],
      ['A-3', 2, false],
    ]);
    expect(treeRows([c], () => true)[0].depth).toBe(0);
    expect(treeRows([b, d, c], () => true).map((r) => r.task)).toEqual([b, c, d]);
  });
  it('breaks cycles deterministically and keeps orphans and self-links reachable', () => {
    const tasks = [
      task('A-1', 'A-2'),
      task('A-2', 'A-1'),
      task('A-3', 'A-2'),
      task('A-4', 'A-4'),
      task('A-5', 'A-9'),
    ];
    expect(treeRows(tasks, () => true).map((r) => [r.task.id, r.depth])).toEqual([
      ['A-1', 0],
      ['A-2', 1],
      ['A-3', 2],
      ['A-4', 0],
      ['A-5', 0],
    ]);
    expect(treeRows(tasks, () => false).map((r) => r.task.id)).toEqual(['A-1', 'A-4', 'A-5']);
  });
  it('does not attach to ambiguous canonical IDs and can walk a long chain iteratively', () => {
    const tasks = [task('A-01'), task('a-1'), task('A-2', 'A-1')];
    expect(treeRows(tasks, () => true).every((r) => r.depth === 0)).toBe(true);
    const deep = Array.from({ length: 5000 }, (_, i) =>
      task('TASK-' + (i + 1), i ? 'TASK-' + i : undefined)
    );
    expect(treeRows(deep, () => true).at(-1)?.depth).toBe(4999);
  });
  it('preserves explicit board sibling ordering separately from numeric list order', () => {
    const tasks = [
      task('T-1'),
      task('T-2', 'T-1', 'To Do', 800),
      task('T-10', 'T-1', 'To Do', 200),
    ];
    expect(treeRows(tasks, () => true, undefined, true).map((r) => r.task.id)).toEqual([
      'T-1',
      'T-10',
      'T-2',
    ]);
    expect(treeRows(tasks, () => true).map((r) => r.task.id)).toEqual(['T-1', 'T-2', 'T-10']);
  });
});
