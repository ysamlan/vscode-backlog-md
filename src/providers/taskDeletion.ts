import * as vscode from 'vscode';
import { protectsCompletion } from '../core/taskLifecycle';
import type { Task } from '../core/types';
import type { BacklogParser } from '../core/BacklogParser';
import type { BacklogWriter } from '../core/BacklogWriter';

/** Confirmation applies to this selection only. Revalidate after both dialogs
 * and once more under the writer lock before removing the file. */
export async function confirmDeletion(
  task: Task,
  parser: BacklogParser,
  writer: BacklogWriter,
  isCurrent: () => boolean
): Promise<boolean> {
  const confirmation = await vscode.window.showWarningMessage(
    'Permanently delete task "' + task.title + '"? This cannot be undone.',
    { modal: true },
    'Delete'
  );
  if (confirmation !== 'Delete' || !isCurrent()) return false;
  if (!task.fileRevision) {
    if (parser.format?.resolve() === '2.x')
      throw new Error('The project changed. Select the task again.');
    await writer.deleteTask(task.id, parser);
    return true;
  }
  const selected = await parser.getTask(task.id);
  if (
    selected?.filePath !== task.filePath ||
    selected.fileRevision !== task.fileRevision ||
    selected.folder !== task.folder
  )
    throw new Error('The selected task changed. Select it again before deleting.');
  const completed = protectsCompletion(parser, task, await parser.getConfig());
  if (completed) {
    const answer = await vscode.window.showWarningMessage(
      task.id + ' contains completed work. Permanently delete its completed history?',
      { modal: true },
      'Delete completed task'
    );
    if (answer !== 'Delete completed task') return false;
  }
  if (!isCurrent()) return false;
  await writer.deleteTask(task.id, parser, { expected: task, confirmedCompleted: completed });
  return true;
}
