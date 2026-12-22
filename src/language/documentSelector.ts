import * as vscode from 'vscode';

/**
 * Create a DocumentSelector that scopes language providers to backlog task files.
 * Matches markdown files inside {backlogDir}/{tasks,drafts,completed,archive}/ directories.
 */
export function createBacklogDocumentSelector(
  backlogDir: string = 'backlog',
  absolutePath?: string
): vscode.DocumentSelector {
  if (absolutePath)
    return ['tasks', 'drafts', 'completed', 'archive'].map((folder) => ({
      language: 'markdown',
      scheme: 'file',
      pattern: new vscode.RelativePattern(absolutePath, folder + '/**/*.md'),
    }));
  return [
    { language: 'markdown', pattern: `**/${backlogDir}/tasks/**/*.md` },
    { language: 'markdown', pattern: `**/${backlogDir}/drafts/**/*.md` },
    { language: 'markdown', pattern: `**/${backlogDir}/completed/**/*.md` },
    { language: 'markdown', pattern: `**/${backlogDir}/archive/**/*.md` },
  ];
}
