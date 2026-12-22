import * as vscode from 'vscode';
import type { BacklogParser } from '../core/BacklogParser';
import type { TaskConflict } from '../core/types';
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

/** A branch-only claimant has no working file. Serve its immutable Markdown
 * directly, validating the URI against the active project's live conflicts. */
export class ConflictFileProvider implements vscode.TextDocumentContentProvider {
  constructor(private current: () => BacklogParser | undefined) {}
  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const parser = this.current();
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
