import * as vscode from 'vscode';
import type { BacklogParser } from '../core/BacklogParser';
import { StatusCallbackRunner } from '../core/StatusCallbackRunner';
import type { Task } from '../core/types';
import type { ConfirmChange } from '../core/taskConfirmation';

/** A notification can be dismissed. Check the selection again when it closes. */
export function confirmTaskChange(
  current: (owner: BacklogParser, id: string) => boolean
): ConfirmChange {
  return async (prompt, owner, id) => {
    if (!current(owner, id)) return false;
    const answer = await vscode.window.showWarningMessage(prompt, 'Confirm', 'Cancel');
    return answer === 'Confirm' && current(owner, id);
  };
}

/** The status menus use the same successful-write callback as board drops. */
export async function notifyStatusChange(
  parser: BacklogParser,
  task: Task,
  id: string,
  status?: string
) {
  if (!status || status === task.status || !parser.trusted || parser.format.resolve() !== '2.x')
    return;
  const config = await parser.getConfig();
  await StatusCallbackRunner.run(
    parser.getBacklogPath(),
    task.onStatusChange,
    config.on_status_change,
    {
      taskId: id,
      oldStatus: task.status,
      newStatus: status,
      taskTitle: task.title,
    },
    parser.getProjectRoot?.()
  );
}
