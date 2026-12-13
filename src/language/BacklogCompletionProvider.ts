import * as vscode from 'vscode';
import * as yaml from 'js-yaml';
import type { BacklogParser } from '../core/BacklogParser';
import { getFrontmatterContext } from './frontmatterContext';

/**
 * Provides autocomplete suggestions for backlog task markdown files.
 * Handles frontmatter field values (status, priority, labels, etc.)
 * and task ID references in the document body.
 */
export class BacklogCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private parser: BacklogParser) {}

  setParser(parser: BacklogParser): void {
    this.parser = parser;
  }

  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    _token: vscode.CancellationToken,
    _context: vscode.CompletionContext
  ): Promise<vscode.CompletionList | undefined> {
    const fmContext = getFrontmatterContext(document, position);

    if (fmContext.inFrontmatter && fmContext.fieldName) {
      return this.getFrontmatterCompletions(fmContext.fieldName, document, position);
    }

    // Body context: offer task ID completions
    return this.getTaskIdCompletions(document, position);
  }

  private async getFrontmatterCompletions(
    fieldName: string,
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<vscode.CompletionList | undefined> {
    const items: vscode.CompletionItem[] = [];

    switch (fieldName) {
      case 'status': {
        const statuses = await this.parser.getStatuses();
        for (const status of statuses) {
          const item = new vscode.CompletionItem(status, vscode.CompletionItemKind.EnumMember);
          item.detail = 'Task status';
          items.push(item);
        }
        break;
      }
      case 'priority': {
        const valueRange = scalarValueRange(document, position);
        // Inside a quoted value that goes on to the next line, or after a YAML anchor or tag,
        // no insertion is safe
        if (valueRange === 'unsafe') break;
        const options = await this.parser.getPriorityOptions();
        for (const [index, { value }] of options.entries()) {
          const item = new vscode.CompletionItem(value, vscode.CompletionItemKind.EnumMember);
          item.detail = 'Task priority';
          // Highest first, as configured, not alphabetical
          item.sortText = String(index).padStart(4, '0');
          // A configured priority such as '#1' or 'urgent: now' needs quotes to stay a YAML
          // string; it replaces the whole value, quotes included, so none are doubled
          const yamlValue = yaml.dump(value, { lineWidth: -1 }).trimEnd();
          if (yamlValue !== value) item.insertText = yamlValue;
          if (valueRange) {
            item.range = valueRange.range;
            // Keep a space before a comment that directly follows the value
            if (valueRange.beforeComment) item.insertText = `${yamlValue} `;
            // Filter against what is typed: the opening quote, if any, then the value
            item.filterText = `${valueRange.quote}${value}`;
          }
          items.push(item);
        }
        break;
      }
      case 'milestone': {
        const milestones = await this.parser.getMilestones();
        for (const ms of milestones) {
          const name = typeof ms === 'string' ? ms : ms.name;
          const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
          item.detail = 'Milestone';
          items.push(item);
        }
        break;
      }
      case 'labels': {
        const labels = await this.parser.getUniqueLabels();
        for (const label of labels) {
          const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Keyword);
          item.detail = 'Label';
          items.push(item);
        }
        break;
      }
      case 'assignee':
      case 'assignees': {
        const assignees = await this.parser.getUniqueAssignees();
        for (const assignee of assignees) {
          const item = new vscode.CompletionItem(assignee, vscode.CompletionItemKind.User);
          item.detail = 'Assignee';
          items.push(item);
        }
        break;
      }
      case 'dependencies': {
        const tasks = await this.parser.getTasks();
        for (const task of tasks) {
          const item = new vscode.CompletionItem(task.id, vscode.CompletionItemKind.Reference);
          item.detail = task.title;
          items.push(item);
        }
        break;
      }
      default:
        return undefined;
    }

    if (items.length === 0) return undefined;
    return new vscode.CompletionList(items, false);
  }

  private async getTaskIdCompletions(
    document: vscode.TextDocument,
    position: vscode.Position
  ): Promise<vscode.CompletionList | undefined> {
    // Check if the text before cursor looks like a task ID prefix (e.g., "TASK-")
    const lineText = document.lineAt(position.line).text;
    const textBeforeCursor = lineText.substring(0, position.character);

    // Match a partial task ID prefix: letters followed by a dash
    const prefixMatch = textBeforeCursor.match(/\b([A-Za-z]+-\d*)$/);
    if (!prefixMatch) return undefined;

    const tasks = await this.parser.getTasks();
    const items: vscode.CompletionItem[] = [];

    for (const task of tasks) {
      const item = new vscode.CompletionItem(task.id, vscode.CompletionItemKind.Reference);
      item.detail = task.title;
      item.documentation = new vscode.MarkdownString(
        `**${task.title}**\n\nStatus: ${task.status}${task.priority ? `\nPriority: ${task.priority}` : ''}`
      );
      items.push(item);
    }

    if (items.length === 0) return undefined;
    return new vscode.CompletionList(items, false);
  }
}

/**
 * The scalar value of a `key: value` frontmatter line: a quoted value through its closing
 * quote, or a plain one up to an inline ` #` comment, trailing spaces excluded. Undefined when
 * the cursor is not in it. `quote` is the opening quote typed, if any.
 */
function scalarValueRange(
  document: vscode.TextDocument,
  position: vscode.Position
): { range: vscode.Range; quote: string; beforeComment: boolean } | 'unsafe' | undefined {
  const text = document.lineAt(position.line).text;
  const colon = text.indexOf(':');
  if (colon === -1) return undefined;
  const rest = text.slice(colon + 1);
  const start = colon + 1 + (rest.length - rest.trimStart().length);
  // A YAML anchor, alias or tag (&level, *level, !tag) is not a value to replace, and a
  // block scalar (| or >) continues on the lines below
  if (/[&*!|>]/.test(text[start] ?? '')) return position.character >= start ? 'unsafe' : undefined;
  const quote = text[start] === "'" || text[start] === '"' ? text[start] : '';
  let end = -1;
  if (quote) {
    // The closing quote: '' inside single quotes and \" inside double quotes are escapes
    for (let i = start + 1; i < text.length; i++) {
      if (quote === '"' && text[i] === '\\') {
        i++;
      } else if (text[i] === quote) {
        if (quote === "'" && text[i + 1] === "'") {
          i++;
        } else {
          end = i + 1;
          break;
        }
      }
    }
    // No closing quote on this line: the value goes on below
    if (end === -1) return position.character > start ? 'unsafe' : undefined;
  } else if (text[start] === '#') {
    end = start; // no value yet, only a comment
  } else {
    const comment = text.slice(start).search(/\s#/);
    end = comment === -1 ? text.trimEnd().length : start + comment;
  }
  end = Math.max(start, end);
  if (position.character < start || position.character > end) return undefined;
  return {
    range: new vscode.Range(
      new vscode.Position(position.line, start),
      new vscode.Position(position.line, end)
    ),
    quote,
    beforeComment: text[end] === '#',
  };
}
