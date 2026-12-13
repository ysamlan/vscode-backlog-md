import type { Task } from './types';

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

/**
 * Split a task's dependencies into unfinished ones (`blocking`) and ones no task claims
 * (`missing`); `unsatisfied` is both, in dependency order. `lookup` must cover tasks on the
 * board and archived tasks: as in upstream v1.54+, an archived dependency is satisfied only
 * when it is in the final status.
 */
export function resolveDependencyBlockers(
  dependencies: readonly string[],
  lookup: (taskId: string) => Pick<Task, 'status'> | undefined,
  statuses: readonly string[]
): { blocking: string[]; missing: string[]; unsatisfied: string[] } {
  const blocking: string[] = [];
  const missing: string[] = [];
  const unsatisfied: string[] = [];
  for (const dependencyId of dependencies) {
    const dependency = lookup(dependencyId);
    if (!dependency) {
      missing.push(dependencyId);
      unsatisfied.push(dependencyId);
    } else if (!isTerminalStatus(dependency.status, statuses)) {
      blocking.push(dependencyId);
      unsatisfied.push(dependencyId);
    }
  }
  return { blocking, missing, unsatisfied };
}
