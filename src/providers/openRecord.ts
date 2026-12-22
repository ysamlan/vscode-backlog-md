import * as vscode from 'vscode';
import type { Destination, RecordCatalog } from '../core/recordLinks';
import { openWorkspaceFile } from '../core/openWorkspaceFile';

/** Use the detail view only when its parser owns the destination. Other
 * projects and specific fragments open the exact file in the editor. */
export async function openRecord(target: Destination, catalog: RecordCatalog) {
  if (target.url) {
    const url = vscode.Uri.parse(target.url, true);
    if (url.scheme === 'https' || url.scheme === 'http') await vscode.env.openExternal(url);
    return;
  }
  if (!target.file) return;
  if (target.fragment) return openWorkspaceFile(undefined, target.fragment, target.file);
  if (target.project === catalog.current && target.record) {
    if (target.kind === 'decision')
      return vscode.commands.executeCommand('backlog.openDecisionDetail', target.record.id);
    if (target.kind === 'doc' && 'path' in target.record)
      return vscode.commands.executeCommand(
        'backlog.openDocumentDetail',
        target.record.id || './' + target.record.path
      );
  }
  await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(target.file));
}
