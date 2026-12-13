import { canonicalTaskId, isArchivedTask, taskIdPrefix, type Task } from './types';

/**
 * The final ("done") status is the last configured status. Matches upstream Backlog.md's
 * isTerminalStatus: compared trimmed and case-insensitively, and absent when no statuses
 * are configured.
 */
export function isTerminalStatus(status: string | undefined, statuses: readonly string[]): boolean {
  const terminal = statuses.length > 0 ? statuses[statuses.length - 1].trim() : '';
  if (!terminal) return false;
  return (status ?? '').trim().toLowerCase() === terminal.toLowerCase();
}

/** Finds the record a dependency names, given the ID of the task that holds the dependency. */
export type DependencyLookup = (
  dependencyId: string,
  holderId: string
) => Pick<Task, 'status'> | undefined;

/**
 * Index board and archived records by canonical ID, so `task-1`, `TASK-001` and a bare `1`
 * (which takes the holder's prefix) all find the same record. Board records win when a board
 * and an archived record claim the same ID.
 */
export function createDependencyLookup(
  activeTasks: readonly Task[],
  archivedTasks: readonly Task[]
): DependencyLookup {
  const byId = new Map<string, Task>();
  for (const task of [...archivedTasks, ...activeTasks]) {
    byId.set(canonicalTaskId(task.id), task);
  }
  return (dependencyId, holderId) =>
    byId.get(canonicalTaskId(dependencyId, taskIdPrefix(holderId) ?? 'TASK'));
}

/**
 * Split a task's dependencies into unfinished ones (`blocking`) and ones no task claims
 * (`missing`); `unsatisfied` is both, in dependency order. As in upstream v1.54+, an archived
 * dependency is satisfied only when it is in the final status. A task that is itself finished
 * or archived is never blocked (upstream getTaskReadiness), though `missing` still lists its
 * broken links.
 */
export function resolveDependencyBlockers(
  task: Pick<Task, 'id' | 'status' | 'folder' | 'dependencies'>,
  lookup: DependencyLookup,
  statuses: readonly string[]
): { blocking: string[]; missing: string[]; unsatisfied: string[] } {
  const actionable = !isArchivedTask(task) && !isTerminalStatus(task.status, statuses);
  const blocking: string[] = [];
  const missing: string[] = [];
  const unsatisfied: string[] = [];
  for (const dependencyId of task.dependencies ?? []) {
    const dependency = lookup(dependencyId, task.id);
    if (!dependency) {
      missing.push(dependencyId);
      if (actionable) unsatisfied.push(dependencyId);
    } else if (actionable && !isTerminalStatus(dependency.status, statuses)) {
      blocking.push(dependencyId);
      unsatisfied.push(dependencyId);
    }
  }
  return { blocking, missing, unsatisfied };
}
