import type { TaskComment } from './types';

/**
 * Task comments, as upstream Backlog.md v1.57.4 stores them (`src/markdown/structured-sections.ts`):
 *
 *   ## Comments
 *
 *   <!-- COMMENTS:BEGIN -->
 *   author: @alice
 *   created: 2026-11-21T09:00:00Z
 *
 *   ---
 *
 *   Body markdown
 *
 *   ---
 *   <!-- COMMENTS:END -->
 *
 * Each comment is metadata lines, then its body between two `---` lines. Files from v1.46
 * wrap each comment in `<!-- COMMENT:BEGIN -->` / `<!-- COMMENT:END -->` instead, with the
 * body after the first blank line; both are read.
 */
/**
 * A marker line that opens or closes a marked body block: `<!-- SECTION:{KEY}:BEGIN -->`,
 * AC, DOD or COMMENTS. Group 1 is the block name, group 2 BEGIN or END. A `## ` line inside a
 * block is the block's text, not a new section.
 */
export const BLOCK_MARKER_PATTERN = /^<!-- ((?:SECTION:[A-Z_]+)|COMMENTS|AC|DOD):(BEGIN|END) -->$/;

export const COMMENTS_BEGIN_MARKER = '<!-- COMMENTS:BEGIN -->';
export const COMMENTS_END_MARKER = '<!-- COMMENTS:END -->';
const COMMENT_BEGIN_MARKER = '<!-- COMMENT:BEGIN -->';
const COMMENT_DELIMITER = '---';

/** Parse the lines between COMMENTS:BEGIN and COMMENTS:END. */
export function parseCommentsSection(sectionBody: string): TaskComment[] {
  const body = sectionBody.replace(/\r\n/g, '\n');
  return body.includes(COMMENT_BEGIN_MARKER)
    ? parseMarkedComments(body)
    : parseDelimitedComments(body);
}

function parseCommentMetadata(lines: string[]): { author?: string; createdDate: string } {
  let author: string | undefined;
  let createdDate = '';
  for (const line of lines) {
    const match = line.match(/^([a-zA-Z_]+):\s*(.*)$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    if (key === 'author') author = match[2].trim() || undefined;
    else if (key === 'created') createdDate = match[2].trim();
  }
  return { ...(author && { author }), createdDate };
}

function parseDelimitedComments(sectionBody: string): TaskComment[] {
  const lines = sectionBody.split('\n');
  const comments: TaskComment[] = [];
  const isDelimiter = (line: string | undefined) => line?.trim() === COMMENT_DELIMITER;
  let i = 0;

  while (i < lines.length) {
    while (i < lines.length && lines[i].trim() === '') i++;
    if (i >= lines.length) break;

    const metadata: string[] = [];
    while (i < lines.length && !isDelimiter(lines[i])) metadata.push(lines[i++]);
    if (i >= lines.length) break;
    i++;

    const bodyLines: string[] = [];
    while (i < lines.length && !isDelimiter(lines[i])) bodyLines.push(lines[i++]);
    if (i >= lines.length) break;
    i++;

    const text = bodyLines.join('\n').trim();
    if (!text) continue;
    comments.push({ index: comments.length + 1, ...parseCommentMetadata(metadata), body: text });
  }
  return comments;
}

function parseMarkedComments(sectionBody: string): TaskComment[] {
  const comments: TaskComment[] = [];
  for (const match of sectionBody.matchAll(
    /<!-- COMMENT:BEGIN -->\s*\n([\s\S]*?)<!-- COMMENT:END -->/gi
  )) {
    const block = match[1].trim();
    const separator = block.search(/\n\s*\n/);
    const metadata = separator >= 0 ? block.slice(0, separator).split('\n') : [];
    const text = separator >= 0 ? block.slice(separator).trim() : block;
    if (!text) continue;
    comments.push({ index: comments.length + 1, ...parseCommentMetadata(metadata), body: text });
  }
  return comments;
}
