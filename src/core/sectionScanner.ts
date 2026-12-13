/**
 * One scan of a task or decision body into its `## ` sections, shared by BacklogParser (what a
 * reader sees) and BacklogWriter (what an edit replaces), so the two always agree on where a
 * section starts and ends. A port of upstream Backlog.md v1.57.4's rules
 * (`src/markdown/structured-sections.ts`):
 *
 * - A marker is a whole unindented line (`<!-- SECTION:{KEY}:BEGIN -->`, AC, DOD, COMMENTS,
 *   COMMENT), trailing whitespace allowed. A BEGIN line opens a block only when a matching END
 *   follows; same-family BEGIN/END pairs nested inside are depth-counted (`findSentinelBlocks`)
 *   and other families' blocks inside are skipped whole (`resolveChecklistSentinels`).
 *   A block owns its text: no heading, marker of another family or code fence in it is
 *   structure.
 * - A section's marked body is the block whose BEGIN follows its heading and blank lines only,
 *   in the section's own family (`## Notes` then NOTES). Any other block is text of the
 *   section around it that still hides its contents.
 * - A heading is `## ` indented at most three spaces, outside code fences, raw HTML blocks and
 *   list items (`- item` then `  ## Notes` is list content, as upstream's mdast parse reads it).
 * - Titles match whole, case-insensitively.
 *
 * Divergences, kept on purpose:
 * - A marker inside a code fence (outside any block) is text. Upstream's sentinel tokenizer
 *   ignores fences; its mdast heading parse and blank-line collapsing follow them.
 * - `## Plan`, `## Notes` and `## Summary` name Implementation Plan, Implementation Notes and
 *   Final Summary, as the extension has always read them; upstream knows only the full titles.
 * - A checklist section takes its own block as its marked body even after other text (see
 *   scanBody), so prose its items-only editor never shows is kept.
 * - A task section's text keeps its first line's indentation (sectionContent); upstream trims
 *   it, which can turn an indented marker example into a real marker when it is saved back.
 */

/**
 * A marker line that opens or closes a marked body block: `<!-- SECTION:{KEY}:BEGIN -->`,
 * AC, DOD, COMMENTS or COMMENT, as upstream's tokenizeKnownSentinels. Group 1 is the block
 * name, group 2 BEGIN or END. Test it against the line with trailing whitespace trimmed.
 */
const BLOCK_MARKER_PATTERN =
  /^<!-- (SECTION:[A-Z][A-Z0-9_]*|COMMENTS|COMMENT|AC|DOD):(BEGIN|END) -->$/;

const FENCE_OPENING = /^(`{3,}|~{3,})(.*)$/;
const LIST_ITEM_MARKER = /^( *)([-+*]|\d{1,9}[.)])(?:[\t ]+|$)/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[\t ]*\1){2,}[\t ]*$/;

/**
 * The column a list item's content starts at, as CommonMark counts it: a tab advances to the
 * next multiple of four, and five or more columns after the marker (indented code) or none
 * (an empty item) put the content one column past the marker.
 */
function listContentColumn(item: RegExpExecArray): number {
  const advance = (column: number, text: string) => {
    for (const char of text) column = char === '\t' ? column + 4 - (column % 4) : column + 1;
    return column;
  };
  const markerEnd = advance(0, item[1]) + item[2].length;
  const padding = advance(markerEnd, item[0].slice(item[1].length + item[2].length)) - markerEnd;
  return padding === 0 || padding > 4 ? markerEnd + 1 : markerEnd + padding;
}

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

interface FenceTracker {
  /**
   * True for a line of a code fence or raw HTML block: text, so a heading or marker on it is
   * not structure.
   */
  (line: string): boolean;
  /** Forget any open fence and list, as at a section boundary. */
  reset(): void;
  /** The content column of the innermost open list item after the last line, or 0. */
  listColumn(): number;
}

/**
 * Follows fenced code blocks line by line, as upstream v1.57.4's structured-sections does
 * (CommonMark): an opener is indented at most three spaces past the content column of any
 * enclosing list item, and may start a list item itself (`- ```js`); a fence closes only on
 * the character that opened it, at least as many times, with nothing after it.
 */
function createFenceTracker(): FenceTracker {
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
    // `- - -` and `* * *` are thematic breaks, not list items (CommonMark)
    const item = THEMATIC_BREAK.test(line) ? null : LIST_ITEM_MARKER.exec(line);
    if (item) {
      const column = listContentColumn(item);
      containers.push(column);
      const opener = fenceOpener(line.slice(item[0].length));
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
  track.listColumn = () => containers[containers.length - 1] ?? 0;
  return track;
}

/** A body section the extension reads or writes. */
export type SectionKey =
  | 'description'
  | 'acceptanceCriteria'
  | 'definitionOfDone'
  | 'implementationPlan'
  | 'implementationNotes'
  | 'finalSummary'
  | 'comments'
  | 'context'
  | 'decision'
  | 'consequences'
  | 'alternatives';

/** Each section's heading titles and the marker family of its marked body. */
const SECTION_DEFINITIONS: Record<SectionKey, { title: RegExp; family: string }> = {
  description: { title: /^description$/i, family: 'SECTION:DESCRIPTION' },
  acceptanceCriteria: { title: /^acceptance criteria$/i, family: 'AC' },
  definitionOfDone: { title: /^definition of done$/i, family: 'DOD' },
  implementationPlan: { title: /^(?:implementation )?plan$/i, family: 'SECTION:PLAN' },
  implementationNotes: { title: /^(?:implementation )?notes$/i, family: 'SECTION:NOTES' },
  finalSummary: { title: /^(?:final )?summary$/i, family: 'SECTION:FINAL_SUMMARY' },
  comments: { title: /^comments$/i, family: 'COMMENTS' },
  context: { title: /^context$/i, family: 'SECTION:CONTEXT' },
  decision: { title: /^decision$/i, family: 'SECTION:DECISION' },
  consequences: { title: /^consequences$/i, family: 'SECTION:CONSEQUENCES' },
  alternatives: { title: /^alternatives$/i, family: 'SECTION:ALTERNATIVES' },
};

const SECTION_KEYS = Object.keys(SECTION_DEFINITIONS) as SectionKey[];

/** The marker lines of a section's marked body. */
export function sectionMarkers(key: SectionKey): { begin: string; end: string } {
  const { family } = SECTION_DEFINITIONS[key];
  return { begin: `<!-- ${family}:BEGIN -->`, end: `<!-- ${family}:END -->` };
}

export interface BodySection {
  /** Which known section the heading names, or undefined for any other `## ` heading */
  key: SectionKey | undefined;
  /** The heading text after `## `, trimmed */
  title: string;
  /** Offset of the heading line */
  start: number;
  /** Offset just past the heading line's text (its newline, or the body's end) */
  headingEnd: number;
  /** Offset of the next section's heading, or the body's end */
  end: number;
  /**
   * The section's marked body, when its own BEGIN marker follows the heading and blank lines
   * only, with a matching END: `beginEnd` is just past the BEGIN marker's text, `bodyStart` the
   * line after it and `bodyEnd` the END line's offset.
   */
  marked?: { beginEnd: number; bodyStart: number; bodyEnd: number };
}

/**
 * The line where the block a BEGIN marker at `from` opens is closed: the END of its family
 * at depth zero, counting nested BEGIN/END pairs of the same family and skipping other
 * families' blocks. -1 when none closes it,
 * so a BEGIN with no END is text and never hides the sections after it.
 */
function matchingEndLine(lines: readonly string[], from: number, family: string): number {
  let depth = 1;
  for (let i = from + 1; i < lines.length; i++) {
    const marker = lines[i].trimEnd().match(BLOCK_MARKER_PATTERN);
    if (!marker) continue;
    if (marker[1] !== family) {
      // Another family's block is skipped whole: an END quoted in it (an example) is its text,
      // as upstream's resolveChecklistSentinels masks foreign blocks before pairing
      const end = marker[2] === 'BEGIN' ? matchingEndLine(lines, i, marker[1]) : -1;
      if (end !== -1) i = end;
      continue;
    }
    depth += marker[2] === 'BEGIN' ? 1 : -1;
    if (depth === 0) return i;
  }
  return -1;
}

/** Checklist sections, whose editor shows only the items: see scanBody. */
const CHECKLIST_KEYS: ReadonlySet<SectionKey> = new Set(['acceptanceCriteria', 'definitionOfDone']);

export interface BodyScan {
  sections: BodySection[];
  /**
   * The first `# ` heading outside code fences, raw HTML, list items and marked blocks,
   * trimmed: a task's or decision's title when its frontmatter has none.
   */
  titleHeading?: string;
}

/**
 * Scan a task or decision body (the text after its frontmatter) into its `## ` sections.
 *
 * A checklist section (Acceptance Criteria, Definition of Done) takes its own block as its
 * marked body even after other text, where upstream would read the whole section as legacy.
 * Its editor shows and sends only the items, so a legacy replace would drop prose the user
 * never saw; between the markers, the old writer's range, it is kept.
 */
export function scanBody(body: string): BodyScan {
  const sections: BodySection[] = [];
  let titleHeading: string | undefined;
  const lines = body.split('\n');
  const inFence = createFenceTracker();
  // The section whose heading was the last non-blank line: its BEGIN marker may follow
  let awaitingMarker: BodySection | undefined;
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const text = line.trimEnd();
    if (text === '') {
      inFence(line);
      offset += line.length + 1;
      continue;
    }
    const fenced = inFence(line);
    const marker = fenced ? null : text.match(BLOCK_MARKER_PATTERN);
    const endLine = marker?.[2] === 'BEGIN' ? matchingEndLine(lines, i, marker[1]) : -1;
    if (marker && endLine !== -1) {
      // The block owns its text up to the END line: skip it
      let endOffset = offset;
      for (let j = i; j < endLine; j++) endOffset += lines[j].length + 1;
      const owner = sections[sections.length - 1];
      if (
        owner?.key &&
        !owner.marked &&
        SECTION_DEFINITIONS[owner.key].family === marker[1] &&
        (owner === awaitingMarker || CHECKLIST_KEYS.has(owner.key))
      ) {
        owner.marked = {
          beginEnd: offset + text.length,
          bodyStart: offset + line.length + 1,
          bodyEnd: endOffset,
        };
      }
      awaitingMarker = undefined;
      inFence.reset(); // a fence or list never runs past a block's end
      offset = endOffset + lines[endLine].length + 1;
      i = endLine;
      continue;
    }
    awaitingMarker = undefined;
    // A heading line in a list item is the item's content, not a heading
    const heading = !fenced && inFence.listColumn() === 0;
    if (heading && titleHeading === undefined && /^ {0,3}#[\t ]+\S/.test(line)) {
      titleHeading = text.trim();
    }
    if (heading && /^ {0,3}## /.test(line)) {
      const title = text.trim().slice(3).trim();
      if (sections.length > 0) sections[sections.length - 1].end = offset;
      const section: BodySection = {
        key: SECTION_KEYS.find((key) => SECTION_DEFINITIONS[key].title.test(title)),
        title,
        start: offset,
        headingEnd: offset + line.length,
        end: body.length,
      };
      sections.push(section);
      awaitingMarker = section;
    }
    offset += line.length + 1;
  }
  return { sections, titleHeading };
}

/** Scan a body into its `## ` sections: scanBody's sections. */
export function scanSections(body: string): BodySection[] {
  return scanBody(body).sections;
}

/**
 * Where, in a section's text, other families' marked blocks are (an example NOTES block in
 * an Acceptance Criteria body): their checklist lines are text, as upstream's parseChecklist
 * masks foreign sentinel ranges.
 */
export function foreignBlockRanges(
  text: string,
  key: SectionKey
): Array<{ start: number; end: number }> {
  const { family } = SECTION_DEFINITIONS[key];
  const lines = text.split('\n');
  const ranges: Array<{ start: number; end: number }> = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const marker = lines[i].trimEnd().match(BLOCK_MARKER_PATTERN);
    const endLine =
      marker?.[2] === 'BEGIN' && marker[1] !== family ? matchingEndLine(lines, i, marker[1]) : -1;
    if (endLine === -1) {
      offset += lines[i].length + 1;
      continue;
    }
    const start = offset;
    for (; i <= endLine; i++) offset += lines[i].length + 1;
    i = endLine;
    ranges.push({ start, end: offset });
  }
  return ranges;
}

const DECISION_KEYS: ReadonlySet<SectionKey> = new Set([
  'context',
  'decision',
  'consequences',
  'alternatives',
]);

/**
 * The section of a key that reads and edits use. A task section: the first with a marked body,
 * else the first heading, as upstream's extractStructuredSection prefers a sentinel block to a
 * legacy heading. A decision section: the first heading, as upstream's getDecisionSections
 * (its writer refuses a decision with two).
 */
export function findSection(
  sections: readonly BodySection[],
  key: SectionKey
): BodySection | undefined {
  const named = sections.filter((section) => section.key === key);
  if (DECISION_KEYS.has(key)) return named[0];
  return named.find((section) => section.marked) ?? named[0];
}

/**
 * Where a section's text is: between its markers when marked, else from the line after its
 * heading to the next section.
 */
export function sectionBodyRange(
  body: string,
  section: BodySection
): { start: number; end: number } {
  if (section.marked) return { start: section.marked.bodyStart, end: section.marked.bodyEnd };
  return { start: Math.min(section.headingEnd + 1, body.length), end: section.end };
}

/**
 * The text of the section reads and edits use for `key`, as written (untrimmed), or undefined
 * when the body has none. Pass `sections` when the body is already scanned.
 */
export function sectionText(
  body: string,
  key: SectionKey,
  sections: readonly BodySection[] = scanSections(body)
): string | undefined {
  const section = findSection(sections, key);
  if (!section) return undefined;
  const range = sectionBodyRange(body, section);
  return body.slice(range.start, range.end);
}

/**
 * Section text without the blank lines around it, as the editor shows it and a save compares
 * it. Leading spaces on the first line stay: they can make it a code block, or keep a marker
 * example from becoming a real marker when the text is saved back.
 */
export function sectionContent(text: string): string {
  return text.replace(/^(?:[ \t]*\n)+/, '').trimEnd();
}

/** A section's text without other families' blocks in it (see foreignBlockRanges). */
export function withoutForeignBlocks(text: string, key: SectionKey): string {
  let result = text;
  for (const range of foreignBlockRanges(text, key).reverse()) {
    result = result.slice(0, range.start) + result.slice(range.end);
  }
  return result;
}
