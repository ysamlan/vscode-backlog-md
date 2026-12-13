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

const FENCE_OPENING = /^(`{3,}|~{3,})(.*)$/;
const LIST_ITEM_MARKER = /^( *)([-+*]|\d{1,9}[.)])(?:[\t ]+|$)/;

function leadingSpaces(line: string): number {
  let count = 0;
  while (line.charAt(count) === ' ') count += 1;
  return count;
}

/** A fence opener, or undefined: ``` or ~~~, and a backtick opener's info has no backtick. */
function fenceOpener(text: string): { character: string; minLength: number } | undefined {
  const opening = FENCE_OPENING.exec(text);
  const run = opening?.[1] ?? '';
  if (!run || (run[0] === '`' && (opening?.[2] ?? '').includes('`'))) return undefined;
  return { character: run[0], minLength: run.length };
}

const HTML_BLOCK_TAG_NAMES =
  'address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul';
const HTML_BLOCK_TAG_OPENING = new RegExp(
  `^ {0,3}</?(?:${HTML_BLOCK_TAG_NAMES})(?=[\t />]|$)`,
  'i'
);
const HTML_COMPLETE_TAG_LINE = /^ {0,3}<\/?[a-zA-Z][a-zA-Z0-9-]*(?:[\t ][^<>]*)?\/?>[\t ]*$/;

interface HtmlBlock {
  endRegex?: RegExp;
  endsOnBlankLine: boolean;
}

/** A raw HTML block that starts on this line and does not end on it (upstream v1.57.4). */
function htmlBlockStart(line: string, containers: readonly number[]): HtmlBlock | undefined {
  const base = containers[containers.length - 1] ?? 0;
  const text = base > 0 && leadingSpaces(line) >= base ? line.slice(base) : line;
  const type1 = /^ {0,3}<(script|pre|style|textarea)(?=[\t />]|$)/i.exec(text);
  if (type1) {
    const endRegex = new RegExp(`</${type1[1]}>`, 'i');
    return endRegex.test(text) ? undefined : { endRegex, endsOnBlankLine: false };
  }
  const unterminated = (opening: RegExp, end: RegExp): HtmlBlock | undefined | false =>
    opening.test(text)
      ? end.test(text)
        ? undefined
        : { endRegex: end, endsOnBlankLine: false }
      : false;
  for (const [opening, end] of [
    [/^ {0,3}<!--/, /--!?>/],
    [/^ {0,3}<\?/, /\?>/],
    [/^ {0,3}<!\[CDATA\[/, /\]\]>/],
    [/^ {0,3}<![a-zA-Z]/, />/],
  ] as const) {
    const block = unterminated(opening, end);
    if (block !== false) return block;
  }
  if (HTML_BLOCK_TAG_OPENING.test(text) || HTML_COMPLETE_TAG_LINE.test(text)) {
    return { endsOnBlankLine: true };
  }
  return undefined;
}

export interface FenceTracker {
  /**
   * True for a line of a code fence or raw HTML block: text, so a heading or marker on it is
   * not structure.
   */
  (line: string): boolean;
  /** Forget any open fence and list, as at a section boundary. */
  reset(): void;
}

/**
 * Follows fenced code blocks line by line, as upstream v1.57.4's structured-sections does
 * (CommonMark): an opener is indented at most three spaces past the content column of any
 * enclosing list item, and may start a list item itself (`- ```js`); a fence closes only on
 * the character that opened it, at least as many times, with nothing after it.
 */
export function createFenceTracker(): FenceTracker {
  // container: the content column of the list item the fence opened in; the fence ends with it
  let fence: { character: string; minLength: number; container: number } | undefined;
  let htmlBlock: HtmlBlock | undefined;
  const containers: number[] = [];
  const withinContainer = (indent: number) =>
    indent <= 3 || containers.some((base) => indent - base >= 0 && indent - base <= 3);

  const track = ((rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (fence) {
      const indent = leadingSpaces(line);
      const itemEnded = fence.container > 0 && line.trim() !== '' && indent < fence.container;
      if (!itemEnded) {
        if (withinContainer(indent)) {
          const rest = line.slice(indent);
          let run = 0;
          while (rest.charAt(run) === fence.character) run += 1;
          if (run >= fence.minLength && /^[\t ]*$/.test(rest.slice(run))) fence = undefined;
        }
        return true; // inside the fence, or its closing line
      }
      // The list item holding the fence has ended, and the fence with it: read this line afresh
      fence = undefined;
    }
    if (htmlBlock) {
      if (line.trim() === '') {
        if (htmlBlock.endsOnBlankLine) htmlBlock = undefined;
        return false;
      }
      if (htmlBlock.endRegex?.test(line)) htmlBlock = undefined;
      return true;
    }
    if (line.trim() === '') return false;
    const indent = leadingSpaces(line);
    while ((containers[containers.length - 1] ?? 0) > indent) containers.pop();
    const item = LIST_ITEM_MARKER.exec(line);
    if (item) {
      const column = item[0].length;
      containers.push(column);
      const opener = fenceOpener(line.slice(column));
      fence = opener && { ...opener, container: column };
    } else if (withinContainer(indent)) {
      const opener = fenceOpener(line.slice(indent));
      fence = opener && { ...opener, container: containers[containers.length - 1] ?? 0 };
    }
    if (fence) return true;
    // Raw HTML never opens or closes a fence: a ``` line inside <pre> is text
    htmlBlock = htmlBlockStart(line, containers);
    return htmlBlock !== undefined;
  }) as FenceTracker;
  track.reset = () => {
    fence = undefined;
    htmlBlock = undefined;
    containers.length = 0;
  };
  return track;
}

/**
 * Whether a whole-line `<!-- {name}:END -->` marker follows line `from`: a BEGIN marker with no
 * END is text, so it never hides the sections after it.
 */
export function hasEndMarker(lines: readonly string[], from: number, name: string): boolean {
  const end = `<!-- ${name}:END -->`;
  for (let i = from + 1; i < lines.length; i++) {
    if (lines[i].trimEnd() === end) return true;
  }
  return false;
}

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
