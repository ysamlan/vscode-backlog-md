import * as vscode from 'vscode';
import type { BacklogParser } from '../core/BacklogParser';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Task, TaskConflict } from '../core/types';
import { GitBranchService } from '../core/GitBranchService';

export const CONFLICT_SCHEME = 'backlog-conflict';

export function conflictUri(file: TaskConflict['files'][number]): vscode.Uri {
  if (!file.revision || !file.relative) return vscode.Uri.file(file.path);
  return vscode.Uri.parse(
    CONFLICT_SCHEME +
      ':/' +
      file.revision +
      '/' +
      encodeURIComponent(file.path) +
      '/' +
      file.relative.split('/').map(encodeURIComponent).join('/')
  );
}

/** Resolve an immutable URI from a trusted task, never from a webview path. */
export function taskMarkdownUri(task: Task): vscode.Uri {
  const source = task.fieldSources?.content;
  if (!source) return vscode.Uri.file(task.filePath);
  const owner = createHash('sha256').update(task.filePath).digest('hex');
  return vscode.Uri.parse(
    CONFLICT_SCHEME +
      ':/source/' +
      owner +
      '/' +
      source.revision +
      '/' +
      source.path.split('/').map(encodeURIComponent).join('/')
  );
}

/** A branch-only claimant has no working file. Serve its immutable Markdown
 * directly, validating the URI against the active project's live conflicts. */
export class ConflictFileProvider implements vscode.TextDocumentContentProvider {
  constructor(private current: () => BacklogParser | undefined) {}
  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const parser = this.current();
    if (parser && /^(?:backlog-conflict:)?\/source\//.test(uri.path)) {
      const task = (await parser.getTasksWithCrossBranch()).find(
        (t) => t.fieldSources?.content && taskMarkdownUri(t).path === uri.path
      );
      const source = task?.fieldSources?.content;
      if (task && source && this.current() === parser) {
        const text = source.worktree
          ? await readFile(task.filePath, 'utf8')
          : await new GitBranchService(parser.getBacklogPath()).readFileFromBranch(
              source.commit,
              './' + source.path
            );
        if (
          text !== null &&
          createHash('sha256').update(text).digest('hex') === source.revision &&
          this.current() === parser
        )
          return text;
      }
      throw new Error('This task source changed. Refresh the Tasks view and try again.');
    }
    const groups = await parser?.getTaskConflicts();
    const file = groups
      ?.flatMap((group) => group.files)
      .find((entry) => entry.revision && conflictUri(entry).path === uri.path);
    if (parser && parser === this.current() && file?.revision && file.relative) {
      const content = await new GitBranchService(parser.getBacklogPath()).readFileFromBranch(
        file.revision,
        './' + file.relative
      );
      if (content !== null && parser === this.current()) return content;
    }
    throw new Error('This task conflict changed. Refresh the Tasks view and try again.');
  }
}
