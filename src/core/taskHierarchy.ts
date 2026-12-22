import { canonicalTaskId, taskIdPrefix, isTerminalStatus, type Task } from './types';
type Node = Pick<Task, 'id' | 'parentTaskId' | 'status' | 'ordinal'>;

const numeric = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export function compareChildren(a: Node, b: Node, manual = false) {
  if (manual && a.ordinal !== b.ordinal) return (a.ordinal ?? Infinity) - (b.ordinal ?? Infinity);
  return numeric.compare(a.id, b.id);
}

export function subtaskProgress(
  children: readonly Pick<Task, 'status'>[],
  statuses: readonly string[]
) {
  return children.length
    ? {
        total: children.length,
        done: children.filter((t) => isTerminalStatus(t.status, statuses)).length,
      }
    : undefined;
}

/** 2.0.5 task-subtasks.ts. Only parent_task_id forms an edge. A bare
 * number inherits its child's prefix. Never guess between conflicting IDs. */
export function createTaskHierarchy<T extends Node>(tasks: readonly T[]) {
  const byId = new Map<string, T | null>();
  const children = new Map<T, T[]>();
  for (const task of tasks) {
    const key = canonicalTaskId(task.id);
    byId.set(key, byId.has(key) ? null : task);
  }
  const parentOf = (task: Node) => {
    if (!task.parentTaskId) return;
    const parent = byId.get(canonicalTaskId(task.parentTaskId, taskIdPrefix(task.id)));
    if (parent && canonicalTaskId(parent.id) !== canonicalTaskId(task.id)) return parent;
  };
  for (const child of tasks) {
    const parent = parentOf(child);
    if (!parent) continue;
    const siblings = children.get(parent) ?? [];
    siblings.push(child);
    children.set(parent, siblings);
  }
  for (const siblings of children.values()) siblings.sort((a, b) => compareChildren(a, b));
  const childrenOf = (task: Node) => {
    const owner = byId.get(canonicalTaskId(task.id));
    return owner ? (children.get(owner) ?? []) : [];
  };
  const descendants = (root: Node) => {
    const pending = childrenOf(root).slice().reverse();
    const seen = new Set([canonicalTaskId(root.id)]);
    const result: T[] = [];
    while (pending.length) {
      const next = pending.pop()!;
      const key = canonicalTaskId(next.id);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(next);
      for (const child of childrenOf(next).slice().reverse()) pending.push(child);
    }
    return result;
  };
  return { parentOf, childrenOf, descendants };
}

/** Flatten one rendered group, preserving its sorted root order. List filters
 * may supply the full collection to retain dimmed ancestors for context.
 * Board columns only pass members of the column (and milestone). */
export function treeRows<T extends Node>(
  ordered: readonly T[],
  isOpen: (task: T) => boolean,
  all?: readonly T[],
  manual = false
) {
  const tree = createTaskHierarchy(all ?? ordered);
  const visible = new Set(ordered);
  const group = new Set(ordered);
  if (all) {
    for (const t of ordered) {
      let parent = tree.parentOf(t);
      while (parent && !group.has(parent)) {
        group.add(parent);
        parent = tree.parentOf(parent);
      }
    }
  }
  const members = [...group];
  const index = new Map(members.map((t, i) => [t, i]));
  const parents = new Map<T, T>();
  for (const task of group) {
    const parent = tree.parentOf(task);
    if (parent && group.has(parent)) parents.set(task, parent);
  }
  // Break just the first edge in each cycle, so a collapsed level cannot
  // unexpectedly reappear as a second root. Never recurse on user data.
  const visited = new Set<T>();
  for (const task of group) {
    if (visited.has(task)) continue;
    const path = new Set<T>();
    let cursor: T | undefined = task;
    while (cursor && !visited.has(cursor)) {
      path.add(cursor);
      visited.add(cursor);
      cursor = parents.get(cursor);
    }
    if (cursor && path.has(cursor)) {
      let first = cursor;
      for (let next = parents.get(cursor)!; next !== cursor; next = parents.get(next)!)
        if (index.get(next)! < index.get(first)!) first = next;
      parents.delete(first);
    }
  }
  const result: Array<{
    task: T;
    depth: number;
    expanded: boolean;
    hasChildren: boolean;
    isSubtask: boolean;
    isGhostParent: boolean;
    parentId?: string;
  }> = [];
  const stack = members
    .filter((t) => !parents.has(t))
    .reverse()
    .map((task) => ({ task, depth: 0 }));
  while (stack.length) {
    const { task, depth } = stack.pop()!;
    const isGhostParent = !visible.has(task);
    const children = tree.childrenOf(task).filter((t) => parents.get(t) === task);
    if (manual) children.sort((a, b) => compareChildren(a, b, true));
    const expanded = children.length > 0 && (isGhostParent || isOpen(task));
    result.push({
      task,
      depth,
      expanded,
      hasChildren: !!children.length,
      isGhostParent,
      isSubtask: depth > 0,
      parentId: parents.get(task)?.id,
    });
    if (expanded)
      for (const child of children.reverse()) stack.push({ task: child, depth: depth + 1 });
  }
  return result;
}
