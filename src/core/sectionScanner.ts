/**
 * One scan of a task or decision body into its sections, shared by BacklogParser (what a reader
 * sees) and BacklogWriter (what an edit replaces), so the two always agree on where a section
 * starts and ends. A port of upstream Backlog.md v1.57.4's rules
 * (`src/markdown/structured-sections.ts`):
 *
 * - A marker is a whole unindented line (`<!-- SECTION:{KEY}:BEGIN -->`, AC, DOD, COMMENTS,
 *   COMMENT), trailing whitespace allowed (`tokenizeKnownSentinels`). A BEGIN line opens a
 *   block only when a matching END follows. A block ends at the same-family END at depth zero,
 *   whatever other families' markers lie between (`findSentinelBlocks`); a checklist block (AC,
 *   DOD) pairs only its markers outside other families' blocks, strictly alternating, or none
 *   do (`resolveChecklistSentinels`). Code fences are ignored, as upstream's tokenizer does.
 * - A section's marked body is the block whose BEGIN follows its heading and blank lines only,
 *   in the section's own family (`## Implementation Notes` then NOTES).
 * - Task sections (TASK_RULES, taskTextSections) follow upstream's regexes, code fences, lists
 *   and HTML ignored: `## Title` unindented, the full title only (no `## Notes`); an unmarked
 *   text section ends at the next `## <known title>` line, an unmarked checklist or Comments
 *   section at the next `##` line, and an empty text section takes in the heading after it.
 *   Before rewriting an unmarked text section that holds a real `##` heading (mdast), the
 *   writer refuses, as upstream's mustKeepLegacySection (legacySectionHeading).
 * - Decision sections still follow CommonMark headings with a line tracker (code fences, raw
 *   HTML, list items), checked against mdast-util-from-markdown by differential fuzzing; upstream
 *   parses them with mdast (`decisionSectionRanges`). TASK-178 replaces the tracker.
 * - Titles match whole, case-insensitively.
 *
 * Divergences from upstream, kept on purpose:
 * - A block owns its text: no line in it starts or ends a section. Upstream's text-section
 *   regexes see through blocks, so its reader finds `## Implementation Notes` quoted inside an
 *   AC block, and its writer would strip text out of that block.
 * - A text heading is found only at the start of a line. Upstream's reader
 *   (`sectionHeaderRegex`) also matches ` ## Description` or `### Description`, but its writer
 *   (`legacySectionRegex`) does not; this follows the writer, so an edit replaces what is shown.
 * - A checklist section takes its own block as its marked body even after other text (see
 *   scanBody), so prose its items-only editor never shows is kept.
 * - Only the first checklist section of a kind is read and edited; upstream merges the items of
 *   every one (`parseAllChecklistItems`) and writes them back as one section.
 * - A task section's text keeps its first line's indentation (sectionContent); upstream trims
 *   it, which can turn an indented marker example into a real marker when it is saved back.
 * - Whether new text keeps an unmarked section's old text (so the section stays unmarked)
 *   collapses blank-line runs in code fences too (keepsLegacyText); upstream keeps them there.
 * - A decision's BEGIN inside a code fence (outside any block) opens no block (the tracker).
 * - A checklist save keeps every line the parser reads as text. Upstream's composeChecklistBody
 *   matches item lines trimmed, so it takes an indented `  - [ ] x` (text to its parser) for
 *   an item and drops it when the list has no item left to put there.
 * - A checklist item is a whole LF line: a line holding a Unicode line separator is text, where
 *   upstream's /gm item match reads the separator as a line break.
 */
import { fromMarkdown } from 'mdast-util-from-markdown';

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
/** A complete open or closing tag alone on its line (CommonMark type 7) */
const HTML_COMPLETE_TAG_LINE = /^ {0,3}<\/?[a-zA-Z][a-zA-Z0-9-]*(?:[\t ][^<>]*)?\/?>[\t ]*$/;

interface HtmlBlock {
  endRegex?: RegExp;
  endsOnBlankLine: boolean;
}

/** A raw HTML block that starts on this line and does not end on it (upstream v1.57.4). */
/** An HTML block opening of CommonMark types 1-5, which may close on the same line. */
const HTML_BLOCK_OPENING =
  /^ {0,3}<(?:(?:script|pre|style|textarea)(?=[\t />]|$)|!--|\?|!\[CDATA\[|![a-zA-Z])/i;

/**
 * The HTML block a line opens, or undefined. After paragraph text (`afterParagraph`), a lone
 * complete tag (type 7) is more of the paragraph: it cannot interrupt one (CommonMark).
 */
function htmlBlockStart(
  line: string,
  containers: readonly number[],
  afterParagraph = false,
  /** 'same': only the opening tag's own end tag closes a `<pre>`-style block, as upstream's
   *  matchHtmlBlockStart has it; 'any': any of the four, as CommonMark has it */
  rawEnd: 'any' | 'same' = 'any'
): HtmlBlock | undefined {
  const base = containers[containers.length - 1] ?? 0;
  const text = base > 0 && leadingSpaces(line) >= base ? line.slice(base) : line;
  const type1 = /^ {0,3}<(script|pre|style|textarea)(?=[\t />]|$)/i.exec(text);
  if (type1) {
    const endRegex =
      rawEnd === 'same' ? new RegExp(`</${type1[1]}>`, 'i') : /<\/(?:script|pre|style|textarea)>/i;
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
  if (HTML_BLOCK_TAG_OPENING.test(text) || (!afterParagraph && HTML_COMPLETE_TAG_LINE.test(text))) {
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
  // Whether the last line was top-level paragraph text, which an ordered list item numbered
  // other than 1, or an empty item, cannot interrupt (CommonMark)
  let paragraph = false;
  // Whether the innermost list item has no content yet (`-` alone on its line)
  let emptyItem = false;
  // Whether the last line was paragraph text in a list item, which a less indented line of
  // plain text continues lazily (CommonMark) without ending the item
  let itemText = false;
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
    if (line.trim() === '') {
      paragraph = false;
      itemText = false;
      // An empty list item ends at a blank line: it can't start with one (CommonMark)
      if (emptyItem) containers.pop();
      emptyItem = false;
      return false;
    }
    const indent = leadingSpaces(line);
    // Whether this line follows paragraph text in the same container
    const afterParagraph =
      paragraph || (itemText && indent >= (containers[containers.length - 1] ?? 0));
    // A setext underline (`===`, `---`, `-`) after paragraph text makes it a heading, which ends it
    if (afterParagraph && /^ {0,3}(?:=+|-+)[\t ]*$/.test(line)) {
      paragraph = false;
      itemText = false;
      return false;
    }
    const lazy =
      itemText &&
      indent < (containers[containers.length - 1] ?? 0) &&
      !LIST_ITEM_MARKER.test(line) &&
      !THEMATIC_BREAK.test(line) &&
      !/^ {0,3}(?:#{1,6}(?:[\t ]|$)|`{3}|~{3}|>)/.test(line) &&
      !HTML_BLOCK_OPENING.test(line) &&
      !HTML_BLOCK_TAG_OPENING.test(line);
    if (lazy) return false;
    itemText = false;
    while ((containers[containers.length - 1] ?? 0) > indent) containers.pop();
    // `- - -` and `* * *` are thematic breaks, not list items (CommonMark)
    let item = THEMATIC_BREAK.test(line) ? null : LIST_ITEM_MARKER.exec(line);
    const continuesParagraph =
      item &&
      paragraph &&
      containers.length === 0 &&
      ((/^\d/.test(item[2]) && Number.parseInt(item[2], 10) !== 1) || line.trim() === item[2]);
    if (continuesParagraph) item = null;
    emptyItem = item !== null && line.trim() === item[2];
    // A blockquote line is a container of its own: what follows it is no top-level paragraph
    const paragraphText =
      !item &&
      containers.length === 0 &&
      !THEMATIC_BREAK.test(line) &&
      !/^ {0,3}(?:#{1,6}(?:[\t ]|$)|>)/.test(line) &&
      // Indented code, unless it continues a paragraph (it cannot interrupt one)
      (afterParagraph || !/^(?: {4}| {0,3}\t)/.test(line));
    paragraph = false;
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
    htmlBlock = htmlBlockStart(line, containers, afterParagraph && !item);
    // An autolink or inline HTML (`<https://…>`) is paragraph text; an HTML block is not, even
    // one closed on its own line (`<!-- note -->`)
    paragraph = paragraphText && htmlBlock === undefined && !HTML_BLOCK_OPENING.test(line);
    // Paragraph text only: an item's indented code (`-     code`, or four spaces past its
    // column), heading or HTML is not continued lazily
    const content = item
      ? line.slice(item[0].length)
      : line.slice(Math.min(indent, containers[containers.length - 1] ?? 0));
    const indentedCode = item
      ? item[0].length - item[1].length - item[2].length > 4
      : !afterParagraph && indent - (containers[containers.length - 1] ?? 0) >= 4;
    itemText =
      containers.length > 0 &&
      !emptyItem &&
      !indentedCode &&
      htmlBlock === undefined &&
      !THEMATIC_BREAK.test(line) &&
      !HTML_BLOCK_OPENING.test(content) &&
      !/^ {0,3}#{1,6}(?:[\t ]|$)/.test(content);
    return htmlBlock !== undefined;
  }) as FenceTracker;
  track.reset = () => {
    fence = undefined;
    htmlBlock = undefined;
    containers.length = 0;
    paragraph = false;
    emptyItem = false;
    itemText = false;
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

/** Each section's heading (written, and read in any letter case) and its marker family. */
const SECTION_DEFINITIONS: Record<SectionKey, { heading: string; family: string }> = {
  description: { heading: 'Description', family: 'SECTION:DESCRIPTION' },
  acceptanceCriteria: { heading: 'Acceptance Criteria', family: 'AC' },
  definitionOfDone: { heading: 'Definition of Done', family: 'DOD' },
  implementationPlan: { heading: 'Implementation Plan', family: 'SECTION:PLAN' },
  implementationNotes: { heading: 'Implementation Notes', family: 'SECTION:NOTES' },
  finalSummary: { heading: 'Final Summary', family: 'SECTION:FINAL_SUMMARY' },
  comments: { heading: 'Comments', family: 'COMMENTS' },
  context: { heading: 'Context', family: 'SECTION:CONTEXT' },
  decision: { heading: 'Decision', family: 'SECTION:DECISION' },
  consequences: { heading: 'Consequences', family: 'SECTION:CONSEQUENCES' },
  alternatives: { heading: 'Alternatives', family: 'SECTION:ALTERNATIVES' },
};

/** The heading title upstream writes for a section. */
export function sectionHeading(key: SectionKey): string {
  return SECTION_DEFINITIONS[key].heading;
}

const SECTION_KEYS = Object.keys(SECTION_DEFINITIONS) as SectionKey[];

/** The marker lines of a section's marked body. */
export function sectionMarkers(key: SectionKey): { begin: string; end: string } {
  const { family } = SECTION_DEFINITIONS[key];
  return { begin: `<!-- ${family}:BEGIN -->`, end: `<!-- ${family}:END -->` };
}

export interface BodySection {
  /**
   * Which known section the heading names. Decision rules list every `## ` heading, so
   * there it is undefined for any other title; task rules list known sections only.
   */
  key: SectionKey | undefined;
  /** The heading text after `## `, trimmed */
  title: string;
  /** Offset of the heading line */
  start: number;
  /** Offset just past the heading line's text (its newline, or the body's end) */
  headingEnd: number;
  /**
   * Where the section ends: the body's end, or the line that ends it (under decision rules
   * the next heading; under task rules the line just after a marked section's END, or the
   * next heading its rule ends at)
   */
  end: number;
  /**
   * The section's marked body, when its own BEGIN marker follows the heading and blank lines
   * only, with a matching END: `beginEnd` is just past the BEGIN marker's text, `bodyStart` the
   * line after it and `bodyEnd` the END line's offset.
   */
  marked?: { beginEnd: number; bodyStart: number; bodyEnd: number };
}

/** Lines `start` to `end` (inclusive) */
interface LineRange {
  start: number;
  end: number;
}

/**
 * Each family's BEGIN/END pairs, by BEGIN line, as upstream's pairForeignFamily pairs them: one
 * stack per family, so a pair is the same-family END at depth zero (findSentinelBlocks) and
 * other families never affect it. Fences are not followed, as upstream's tokenizer does not.
 */
function familyPairs(markers: ReadonlyArray<RegExpMatchArray | null>): Map<number, number> {
  const ends = new Map<number, number>();
  const open = new Map<string, number[]>();
  markers.forEach((marker, i) => {
    if (!marker) return;
    const stack = open.get(marker[1]) ?? [];
    open.set(marker[1], stack);
    if (marker[2] === 'BEGIN') stack.push(i);
    else {
      const begin = stack.pop();
      if (begin !== undefined) ends.set(begin, i);
    }
  });
  return ends;
}

/** The merged line ranges of every pair not in `family`: upstream's resolveKnownSentinelRanges. */
function otherFamilyRanges(
  markers: ReadonlyArray<RegExpMatchArray | null>,
  ends: ReadonlyMap<number, number>,
  family: string
): LineRange[] {
  const ranges = [...ends]
    .filter(([begin]) => markers[begin]?.[1] !== family)
    .map(([start, end]) => ({ start, end }))
    .sort((a, b) => a.start - b.start);
  const merged: LineRange[] = [];
  for (const range of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end);
    else merged.push({ ...range });
  }
  return merged;
}

/** The marker families of the checklist sections. */
const CHECKLIST_FAMILIES = ['AC', 'DOD'];

/**
 * Where each marked block ends, by BEGIN line (absent when nothing closes it: the BEGIN is
 * text then, and hides nothing after it).
 * - A checklist block (AC, DOD) pairs only its markers outside other families' blocks, as
 *   upstream's resolveChecklistSentinels does, so an END quoted in an example block inside the
 *   checklist is that example's text.
 * - Any other block ends at the same-family END at depth zero, as upstream's
 *   findSentinelBlocks finds it.
 */
function blockEnds(lines: readonly string[]): {
  markers: Array<RegExpMatchArray | null>;
  ends: Map<number, number>;
  malformed: Map<string, ChecklistIssue>;
} {
  const malformed = new Map<string, ChecklistIssue>();
  const markers = lines.map((line) => line.trimEnd().match(BLOCK_MARKER_PATTERN));
  const pairs = familyPairs(markers);
  const ends = new Map(pairs);
  for (const family of CHECKLIST_FAMILIES) {
    const masked = otherFamilyRanges(markers, pairs, family);
    let next = 0; // masked is sorted: walk it alongside the lines
    const own = markers.map((marker, i) => {
      while (next < masked.length && masked[next].end < i) next++;
      const hidden = next < masked.length && masked[next].start <= i;
      return marker?.[1] === family && !hidden ? marker : null;
    });
    for (const [begin] of pairs) if (markers[begin]?.[1] === family) ends.delete(begin);
    const { pairs: ownPairs, issue } = checklistPairs(own);
    for (const [begin, end] of ownPairs) ends.set(begin, end);
    if (issue) malformed.set(family, issue);
  }
  return { markers, ends, malformed };
}

/** Why a checklist family's markers are ambiguous, in upstream's terms. */
export type ChecklistIssue = 'unexpected-end' | 'repeated-begin' | 'unclosed-begin';

/**
 * A checklist family's BEGIN/END pairs as upstream's resolveChecklistSentinels takes them:
 * strictly alternating. A second BEGIN before the END, an END with no BEGIN, or a BEGIN left
 * open makes every one of them ambiguous, and none pairs: the section reads as unmarked, and
 * an edit that would keep its stray markers is refused (replaceSectionText).
 */
function checklistPairs(markers: ReadonlyArray<RegExpMatchArray | null>): {
  pairs: Map<number, number>;
  issue?: ChecklistIssue;
} {
  const pairs = new Map<number, number>();
  let open: number | undefined;
  for (let i = 0; i < markers.length; i++) {
    const kind = markers[i]?.[2];
    if (kind === undefined) continue;
    if (kind === 'BEGIN') {
      if (open !== undefined) return { pairs: new Map(), issue: 'repeated-begin' };
      open = i;
    } else {
      if (open === undefined) return { pairs: new Map(), issue: 'unexpected-end' };
      pairs.set(open, i);
      open = undefined;
    }
  }
  return open === undefined ? { pairs } : { pairs: new Map(), issue: 'unclosed-begin' };
}

/** Checklist sections, whose editor shows only the items: see scanBody. */
export const CHECKLIST_KEYS: ReadonlySet<SectionKey> = new Set([
  'acceptanceCriteria',
  'definitionOfDone',
]);

/** A task's sections, in upstream's order. */
const TASK_KEYS = [
  'description',
  'acceptanceCriteria',
  'definitionOfDone',
  'implementationPlan',
  'implementationNotes',
  'comments',
  'finalSummary',
] as const;
type TaskKey = (typeof TASK_KEYS)[number];

/**
 * The text sections, which upstream finds without markers by `legacySectionRegex` and refuses
 * to rewrite over a real heading (`mustKeepLegacySection`).
 */
const TEXT_KEY_LIST: readonly TaskKey[] = [
  'description',
  'implementationPlan',
  'implementationNotes',
  'finalSummary',
];
export const TEXT_KEYS: ReadonlySet<SectionKey> = new Set(TEXT_KEY_LIST);

/**
 * The titles upstream knows: the task sections' own, and the variants in section-titles.ts
 * (with "Acceptance Criteria (Optional)"). An unmarked text section ends at a `## ` line naming
 * any of them but its own.
 */
const KNOWN_SECTION_TITLES = [
  ...TASK_KEYS.map(sectionHeading),
  'Acceptance Criteria (Optional)',
  'Implementation Plan (Optional)',
  'Implementation Notes (Optional)',
  'Notes',
  'Notes & Comments (Optional)',
];

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * How a task section is found, as upstream v1.57.4 finds it, code fences and lists ignored.
 * `heading` is tested against a line with trailing whitespace trimmed, `ends` against the
 * whole line (`##` and two spaces is a checklist's end; for the other rules trimming changes
 * nothing): the first line after the heading it matches ends an unmarked section. Every one
 * of them starts `##`.
 * - A text section: `## Title`, one space, its own title only (`legacySectionRegex`,
 *   `findSentinelBlocks`); it ends at the next `## <known title>` line
 *   (`structuredSectionLookahead`), so an unknown `## ` heading is part of its text.
 * - A checklist: `##`, any blanks, its title (`findTopLevelHeadings`); it ends at the next
 *   `##` line of any title.
 * - Comments: `## Comments`; it ends at the next `##` line (`commentsLegacyRegex`).
 */
const TASK_RULES = Object.fromEntries(
  TASK_KEYS.map((key) => {
    const title = SECTION_DEFINITIONS[key].heading;
    if (CHECKLIST_KEYS.has(key)) {
      return [
        key,
        { heading: new RegExp(`^##[\\t ]+${escapeRegex(title)}$`, 'i'), ends: /^##[\t ]+./ },
      ];
    }
    const heading = new RegExp(`^## ${escapeRegex(title)}$`, 'i');
    if (key === 'comments') return [key, { heading, ends: /^##(?:\s|$)/ }];
    const others = KNOWN_SECTION_TITLES.filter((t) => t.toLowerCase() !== title.toLowerCase());
    return [
      key,
      { heading, ends: new RegExp(`^## (?:${others.map(escapeRegex).join('|')})(?:\\s|$)`, 'i') },
    ];
  })
) as Record<TaskKey, { heading: RegExp; ends: RegExp }>;

/** The task section a line (trailing whitespace trimmed) is the heading of, if any. */
function taskHeading(text: string): TaskKey | undefined {
  return text.startsWith('##')
    ? TASK_KEYS.find((key) => TASK_RULES[key].heading.test(text))
    : undefined;
}

/** A section from its heading line, running to the body's end until something ends it. */
function headingSection(
  key: SectionKey | undefined,
  title: string,
  offset: number,
  lineLength: number,
  bodyLength: number
): BodySection {
  return { key, title, start: offset, headingEnd: offset + lineLength, end: bodyLength };
}

export interface BodyScan {
  sections: BodySection[];
  /**
   * The first `# ` heading outside code fences, raw HTML, list items and marked blocks,
   * trimmed: a task's or decision's title when its frontmatter has none.
   */
  titleHeading?: string;
  /** The checklist sections whose markers are ambiguous, and why: they read as unmarked */
  malformed: Map<SectionKey, ChecklistIssue>;
}

/**
 * A non-blank line outside blocks (`text`, trailing whitespace trimmed; `heading`, the task
 * section it is the heading of), or a block.
 */
type LineEntry = {
  offset: number;
  end: number;
  text: string;
  heading?: TaskKey;
  family?: undefined;
};
type ScanEntry =
  | LineEntry
  | { offset: number; end: number; family: string; marked: NonNullable<BodySection['marked']> };

const isLine = (entry: ScanEntry | undefined): entry is LineEntry =>
  entry !== undefined && entry.family === undefined;

/**
 * The text sections (Description, Plan, Notes, Final Summary) of a task, chosen as upstream
 * v1.57.4 chooses them, from the scan's lines and blocks:
 * - A marked candidate is a `## Title` line followed (blank lines aside) by its own block
 *   (`findSentinelBlocks`). It ends with the block's END line.
 * - An unmarked candidate is a `## Title` line up to the next `## <other known title>` line, or
 *   the end (`legacySectionRegex`), the next found after the last one ends. Upstream's regex
 *   needs a newline in the text before that line, so the first line after the heading never
 *   ends it: an empty section takes in the next heading and its text.
 * - In key order, every marked candidate is collected, then each unmarked one that overlaps
 *   none collected so far (`getStructuredSectionRanges`).
 * - A key's section is its first marked candidate, else its first unmarked one, that does not
 *   start inside another key's collected range (`extractStructuredSection`).
 * A block owns its text: no line in it is a heading (upstream's regexes see through blocks).
 */
function taskTextSections(
  entries: readonly ScanEntry[],
  length: number
): { chosen: BodySection[]; collected: BodySection[] } {
  type Candidate = BodySection & { key: TaskKey };
  const candidates = TEXT_KEY_LIST.map((key) => {
    const { ends } = TASK_RULES[key];
    const { family } = SECTION_DEFINITIONS[key];
    const isHeading = (entry: ScanEntry | undefined): entry is LineEntry =>
      isLine(entry) && entry.heading === key;
    const candidate = (entry: LineEntry): Candidate => ({
      ...headingSection(
        key,
        entry.text.slice(2).trim(),
        entry.offset,
        entry.end - entry.offset,
        length
      ),
      key,
    });
    const marked: Candidate[] = [];
    const unmarked: Candidate[] = [];
    entries.forEach((entry, i) => {
      const block = entries[i + 1];
      if (isHeading(entry) && block?.family === family) {
        marked.push({ ...candidate(entry), end: block.end, marked: block.marked });
      }
    });
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!isHeading(entry)) continue;
      const found = candidate(entry);
      // Skip the first line after the heading, then stop at another known title
      let j = i + 2;
      while (j < entries.length) {
        const next = entries[j];
        if (isLine(next) && next.text.startsWith('##') && ends.test(next.text)) break;
        j++;
      }
      if (j < entries.length) found.end = entries[j].offset;
      unmarked.push(found);
      i = j - 1;
    }
    return { key, marked, unmarked };
  });
  const collected: Candidate[] = [];
  const overlaps = (a: BodySection, b: BodySection) => a.start < b.end && b.start < a.end;
  for (const { marked, unmarked } of candidates) {
    collected.push(...marked);
    for (const candidate of unmarked) {
      if (!collected.some((range) => overlaps(range, candidate))) collected.push(candidate);
    }
  }
  const chosen: BodySection[] = [];
  for (const { key, marked, unmarked } of candidates) {
    const others = collected.filter((range) => range.key !== key);
    const free = (candidate: BodySection) => !withinRanges(others, candidate.start);
    const section = marked.find(free) ?? unmarked.find(free);
    if (section) chosen.push(section);
  }
  return { chosen, collected };
}

/**
 * Which rules find a body's sections: a task's are upstream's task rules (TASK_RULES); a
 * decision's follow CommonMark headings (the line tracker), as upstream's mdast parse does.
 */
export type SectionRules = 'task' | 'decision';

/**
 * Scan a task or decision body (the text after its frontmatter) into its sections.
 *
 * Task rules (TASK_RULES): only known sections are listed, and an unmarked one ends where
 * upstream ends it; a marked one ends after its END line. Decision rules: every `## ` heading
 * outside code fences, raw HTML and list items starts a section that runs to the next.
 *
 * A checklist section (Acceptance Criteria, Definition of Done) takes its own block as its
 * marked body even after other text, where upstream would read the whole section as legacy.
 * Its editor shows and sends only the items, so a legacy replace would drop prose the user
 * never saw; between the markers, the old writer's range, it is kept.
 */
export function scanBody(body: string, rules: SectionRules = 'task'): BodyScan {
  const sections: BodySection[] = [];
  let titleHeading: string | undefined;
  const lines = body.split('\n');
  const { markers, ends, malformed: malformedFamilies } = blockEnds(lines);
  const inFence = createFenceTracker();
  // The non-blank lines outside blocks, and the blocks, in order: task text sections are
  // found from them after the scan (taskTextSections)
  const entries: ScanEntry[] = [];
  // The section the next line belongs to, if any. Under task rules, only Comments and the
  // checklists are tracked here (a checklist apart, in openList): upstream finds them without
  // regard to text sections, so an empty text section can take in a checklist's text
  let open: BodySection | undefined;
  let openList: BodySection | undefined;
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
    // A decision's BEGIN in a code example opens no block (a divergence: see the header)
    const marker = rules === 'decision' && fenced ? null : markers[i];
    const endLine = marker?.[2] === 'BEGIN' ? (ends.get(i) ?? -1) : -1;
    if (marker && endLine !== -1) {
      // The block owns its text up to the END line: skip it
      let endOffset = offset;
      for (let j = i; j < endLine; j++) endOffset += lines[j].length + 1;
      const afterEnd = Math.min(endOffset + lines[endLine].length + 1, body.length);
      const marked = {
        beginEnd: offset + text.length,
        bodyStart: offset + line.length + 1,
        bodyEnd: endOffset,
      };
      if (rules === 'task') entries.push({ offset, end: afterEnd, family: marker[1], marked });
      const owner = (rules === 'task' ? [awaitingMarker, openList] : [open]).find(
        (section) =>
          section?.key &&
          !section.marked &&
          SECTION_DEFINITIONS[section.key].family === marker[1] &&
          (section === awaitingMarker || CHECKLIST_KEYS.has(section.key))
      );
      if (owner) {
        owner.marked = marked;
        // Upstream's marked task section ends with its END line
        if (rules === 'task') {
          owner.end = afterEnd;
          if (owner === open) open = undefined;
          if (owner === openList) openList = undefined;
        }
      }
      awaitingMarker = undefined;
      if (fenced) {
        // A task's block quoted in a code example: the fence goes on around it
        for (let j = i + 1; j <= endLine; j++) inFence(lines[j]);
      } else {
        inFence.reset(); // a fence or list never runs past a block's end
      }
      offset = afterEnd;
      i = endLine;
      continue;
    }
    const heading = rules === 'task' ? taskHeading(text) : undefined;
    if (rules === 'task') entries.push({ offset, end: offset + line.length, text, heading });
    // Whether this is the first line after the open section's heading
    const firstLine = open !== undefined && open === awaitingMarker;
    awaitingMarker = undefined;
    // A heading line in a list item is the item's content, not a heading
    const outsideCode = !fenced && inFence.listColumn() === 0;
    if (outsideCode && titleHeading === undefined && /^ {0,3}#[\t ]+\S/.test(line)) {
      titleHeading = text.trim();
    }
    let section: BodySection | undefined;
    if (rules === 'task') {
      if (text.startsWith('##')) {
        const whole = line.replace(/\r$/, '');
        for (const current of [openList, firstLine ? undefined : open]) {
          // As upstream's legacy regexes, the first line after a Comments heading never ends it
          if (current && TASK_RULES[current.key as TaskKey].ends.test(whole)) {
            current.end = offset;
            if (current === open) open = undefined;
            else openList = undefined;
          }
        }
      }
      if (heading && CHECKLIST_KEYS.has(heading)) {
        section = headingSection(heading, text.slice(2).trim(), offset, line.length, body.length);
        openList = section;
      } else if (heading === 'comments') {
        // Upstream reads the first `## Comments` heading with its own block wherever it is
        // (parseComments), so another Comments heading, even the first line, starts a section
        if (open) open.end = offset;
        section = headingSection(heading, text.slice(2).trim(), offset, line.length, body.length);
        open = section;
      }
    } else if (outsideCode && /^ {0,3}## /.test(line)) {
      const title = text.trim().slice(3).trim();
      if (open) open.end = offset;
      const key = SECTION_KEYS.find(
        (k) => SECTION_DEFINITIONS[k].heading.toLowerCase() === title.toLowerCase()
      );
      section = headingSection(key, title, offset, line.length, body.length);
      open = section;
    }
    if (section) {
      sections.push(section);
      awaitingMarker = section;
    }
    offset += line.length + 1;
  }
  if (rules === 'task') {
    const { chosen, collected } = taskTextSections(entries, body.length);
    // A Comments heading in a text section's range is its text: upstream's parseComments skips
    // matches inside getStructuredSectionRanges
    const inText = (section: BodySection) =>
      section.key === 'comments' && withinRanges(collected, section.start);
    sections.splice(
      0,
      sections.length,
      ...sections.filter((section) => !inText(section)),
      ...chosen
    );
    sections.sort((a, b) => a.start - b.start);
  }
  const malformed = new Map<SectionKey, ChecklistIssue>();
  for (const key of CHECKLIST_KEYS) {
    const issue = malformedFamilies.get(SECTION_DEFINITIONS[key].family);
    if (issue) malformed.set(key, issue);
  }
  return { sections, titleHeading, malformed };
}

/** Scan a body into its sections: scanBody's sections. */
export function scanSections(body: string, rules: SectionRules = 'task'): BodySection[] {
  return scanBody(body, rules).sections;
}

/**
 * The text section heading that ends `text` (the start of `body`) with nothing under it, if
 * any: an empty unmarked
 * section, which (as upstream reads it, taskTextSections) would take in a section added after
 * it. `start` is the heading line's offset; `shown` is whether it is the section read for its
 * key, else it repeats a heading read elsewhere. None for a heading that is another section's
 * text. Upstream's writer drops such a section on every save.
 */
export function trailingEmptyTextSection(
  text: string,
  body = text
): { key: SectionKey; start: number; shown: boolean } | undefined {
  const trimmed = text.trimEnd();
  const start = trimmed.lastIndexOf('\n') + 1;
  const key = taskHeading(trimmed.slice(start));
  if (!key || !TEXT_KEYS.has(key)) return undefined;
  // Which section is read for the key is decided by the whole body
  const sections = scanSections(body);
  const shown = findSection(sections, key);
  if (shown?.start === start) return { key, start, shown: true };
  // A heading another section reads as its text (one an empty section took in) is that text,
  // and one that is neither that nor a repeat of a section read elsewhere is left alone
  if (sections.some((section) => section.start < start && start < section.end)) return undefined;
  return shown ? { key, start, shown: false } : undefined;
}

/**
 * The first line of the first top-level `##` heading (ATX or setext) that upstream's mdast
 * parse (mdast-util-from-markdown) finds in an unmarked section's text, or undefined. Upstream's
 * mustKeepLegacySection refuses to rewrite such a section: the heading may start a section of
 * its own. Self-closing raw-text tags (`<pre/>`) are masked first, as upstream does.
 */
export function legacySectionHeading(section: string): string | undefined {
  // Upstream's legacy regex leaves the blank lines after the heading out of the section
  const text = section.replace(/^(?:[\t ]*\n)+/, '');
  // A top-level level-2 heading needs an ATX `##` line or a setext `-` underline: without
  // either, skip the parse
  // (mdast skips a byte order mark at the start)
  if (!/^\uFEFF? {0,3}(?:##(?:[\t ]|$)|-+[\t ]*$)/m.test(text)) return undefined;
  const markdown = text.replace(/^ {0,3}<(?:pre|script|style|textarea)\/>[\t ]*$/gim, (line) =>
    line.replace(/</g, 'x')
  );
  const heading = fromMarkdown(markdown).children.find(
    (node) => node.type === 'heading' && node.depth === 2
  );
  if (!heading?.position) return undefined;
  const { start, end } = heading.position;
  return text.slice(start.offset, end.offset).split('\n')[0].trimEnd();
}

/**
 * Whether new text for an unmarked section keeps its old text at the start, blank-line runs
 * collapsed, as upstream's mustKeepLegacySection checks before keeping the section unmarked.
 * Upstream's collapse keeps blank lines inside code fences; this one collapses them too.
 */
export function keepsLegacyText(next: string, old: string): boolean {
  // Leading blank lines go, first-line indentation stays: the writer keeps it, so indenting
  // a heading into code does not count as keeping it
  const collapse = (value: string) =>
    value
      .replace(/^(?:[\t ]*\n)+/, '')
      .trimEnd()
      .replace(/\n{3,}/g, '\n\n');
  return collapse(next).startsWith(collapse(old));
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
  const markers = lines.map((line) => line.trimEnd().match(BLOCK_MARKER_PATTERN));
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  return otherFamilyRanges(markers, familyPairs(markers), family).map((range) => ({
    start: offsets[range.start],
    end: offsets[range.end] + lines[range.end].length + 1,
  }));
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
  return text.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd();
}

/**
 * A checklist item line, as upstream v1.57.4's parseChecklistBody reads one: unindented,
 * `- [ ] ` or `- [x] ` (lowercase x, one space each side). In a marked section a leading `#N `
 * is dropped from the text; in an unmarked (legacy) one it is part of the text. Groups: the
 * check mark and the text, untrimmed. Any other line is text. Kept divergence: upstream
 * matches with /gm, reading a Unicode line separator (U+2028, U+2029) as a line break; here an
 * item is a whole LF line (a line holding one is text), so an edit only ever replaces whole
 * lines.
 */
const MARKED_ITEM = /^- \[([ x])\] (?:#\d+ )?(.+)$/;
const LEGACY_ITEM = /^- \[([ x])\] (.+)$/;
/** A row in item form with any check mark, as upstream's assertValidChecklistMarks reads it. */
const ANY_MARK_ROW = /^- \[([^\]\n])\] (.+)$/;

/** Whether an offset is in one of the half-open ranges, as upstream's isIndexWithinRanges. */
function withinRanges(ranges: ReadonlyArray<{ start: number; end: number }>, at: number): boolean {
  return ranges.some((range) => at >= range.start && at < range.end);
}

/** Where a checklist section's text is in the body, and whether it has its markers. */
export interface ChecklistSection {
  start: number;
  end: number;
  marked: boolean;
}

/**
 * The checklist section reads and edits of `key` use, or undefined when there is none or its
 * markers are ambiguous (then upstream's parser shows no items and its writer refuses). A
 * section that ends the body ends where its text does: upstream's parseMarkdown trims the body
 * before reading checklists, so the last item's trailing spaces are not text. Pass `scan` when
 * the body is already scanned.
 */
export function checklistSection(
  body: string,
  key: SectionKey,
  scan: Pick<BodyScan, 'sections' | 'malformed'> = scanBody(body)
): ChecklistSection | undefined {
  if (scan.malformed.has(key)) return undefined;
  const section = findSection(scan.sections, key);
  if (!section) return undefined;
  const range = sectionBodyRange(body, section);
  const end = Math.max(range.start, Math.min(range.end, body.trimEnd().length));
  return { start: range.start, end, marked: !!section.marked };
}

/** A line's check mark and text when it is a checklist item in a marked or unmarked list. */
export function parseChecklistLine(
  line: string,
  marked: boolean
): { checked: boolean; text: string } | undefined {
  const match = line.replace(/\r$/, '').match(marked ? MARKED_ITEM : LEGACY_ITEM);
  return match ? { checked: match[1] === 'x', text: match[2] } : undefined;
}

/**
 * Whether a line starts like a checklist item (`- [ ] `, `- [x] `), whether or not it reads as
 * one: a line the editor sends for an item it shows. */
export function hasChecklistItemForm(line: string): boolean {
  return /^- \[[ x]\] /.test(line);
}

/** A checklist item in a section's text: its line's offset and its check mark's. */
export interface ChecklistLine {
  start: number;
  checkAt: number;
  checked: boolean;
  text: string;
}

/**
 * A checklist section's items in order, as the parser shows them and the writer edits them.
 * An item is identified by its position in this list, as upstream numbers items
 * (parseAllCriteria): the `#N` written is not its ID. A line in another family's block (an
 * example) is text. `marked`: whether the section has its markers. Offsets are in `text`.
 */
export function checklistItemLines(
  text: string,
  key: SectionKey,
  marked: boolean
): ChecklistLine[] {
  const masked = foreignBlockRanges(text, key);
  const items: ChecklistLine[] = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    const start = offset;
    offset += line.length + 1;
    if (withinRanges(masked, start)) continue;
    const item = parseChecklistLine(line, marked);
    // The check mark is the fourth character: `- [x]`
    if (item) items.push({ start, checkAt: start + 3, ...item });
  }
  return items;
}

/**
 * The first row of a checklist section (`section`, as checklistSection gives it) with a check
 * mark other than a space or `x` (`- [X] `, `- [-] `), or undefined. Upstream's
 * assertValidChecklistMarks refuses an edit of a checklist holding one, so a row that looks
 * checked is never rewritten as text. This ports its loop: from the top of the body, other
 * families' blocks skipped, then code fences and raw HTML followed with its simpler rules (a
 * fence closes only on its closer, even after its list item ends; list items are tracked by
 * their marker's width), not createFenceTracker's CommonMark ones.
 */
export function invalidChecklistMark(
  body: string,
  key: SectionKey,
  section: ChecklistSection
): string | undefined {
  const masked = foreignBlockRanges(body, key);
  let fence: { character: string; minLength: number } | undefined;
  let htmlBlock: HtmlBlock | undefined;
  const containers: number[] = [];
  const withinContainer = (indent: number) =>
    indent <= 3 || containers.some((base) => indent - base >= 0 && indent - base <= 3);
  let offset = 0;
  for (const rawLine of body.split('\n')) {
    const start = offset;
    offset += rawLine.length + 1;
    if (start >= section.end) break;
    if (withinRanges(masked, start)) continue;
    // Only the section's text: a list that ends the body ends where its text does
    const line = rawLine.slice(0, section.end - start).replace(/\r$/, '');
    const indent = leadingSpaces(line);
    if (fence) {
      const rest = line.slice(indent);
      let run = 0;
      while (rest.charAt(run) === fence.character) run += 1;
      const closes = run >= fence.minLength && /^[\t ]*$/.test(rest.slice(run));
      if (withinContainer(indent) && closes) fence = undefined;
      continue;
    }
    if (htmlBlock) {
      if (htmlBlock.endRegex?.test(line) || (htmlBlock.endsOnBlankLine && line.trim() === '')) {
        htmlBlock = undefined;
      }
      continue;
    }
    while ((containers[containers.length - 1] ?? 0) > indent) containers.pop();
    const item = LIST_ITEM_MARKER.exec(line);
    if (item) containers.push(item[0].length);
    fence = withinContainer(indent) ? fenceOpener(line.slice(indent)) : undefined;
    if (fence) continue;
    htmlBlock = htmlBlockStart(line, containers, false, 'same');
    if (htmlBlock || start < section.start) continue;
    const mark = ANY_MARK_ROW.exec(line)?.[1];
    if (mark !== undefined && mark !== ' ' && mark !== 'x') return line;
  }
  return undefined;
}

/** A section's text without other families' blocks in it (see foreignBlockRanges). */
export function withoutForeignBlocks(text: string, key: SectionKey): string {
  const kept: string[] = [];
  let from = 0;
  for (const range of foreignBlockRanges(text, key)) {
    kept.push(text.slice(from, range.start));
    from = range.end;
  }
  kept.push(text.slice(from));
  return kept.join('');
}

/**
 * Where a record's markdown body starts: after the line that closes its `---` frontmatter, as
 * the parser splits it (the end of the file when nothing closes it; 0 with no frontmatter).
 * Found from the delimiters alone, so it holds whatever the YAML in between is.
 */
export function bodyStart(content: string): number {
  const lines = content.split('\n');
  if (lines[0]?.trim() !== '---') return 0;
  let offset = lines[0].length + 1;
  for (let i = 1; i < lines.length; i++) {
    offset += lines[i].length + 1;
    if (lines[i].trim() === '---') return Math.min(offset, content.length);
  }
  return content.length;
}

/**
 * Where the first line starting `## ` at or after `from` begins, or -1. Upstream ends a
 * milestone's Description section at any such line, one in a code fence too (its
 * `extractSection` regex stops at `\n## `), so a description holding one would read back
 * shorter. Expects LF line endings.
 */
export function milestoneHeadingLine(body: string, from = 0): number {
  if (from === 0 && body.startsWith('## ')) return 0;
  const at = body.indexOf('\n## ', from);
  return at === -1 ? -1 : at + 1;
}

/**
 * A milestone's description, found as upstream v1.57.4's parseMilestone finds it: in the
 * trimmed body (`parseMarkdown` trims it), `extractSection(rawContent, "Description")` takes
 * the first `## Description` line (any letter case, trailing blanks allowed) up to the next
 * `milestoneHeadingLine` or the end. Milestones have no section markers. Offsets are into
 * `body`: `start` is just after the heading line and `end` is the newline before the next
 * heading (or the body's length). Expects LF line endings.
 */
export function milestoneDescriptionRange(
  body: string
): { start: number; end: number } | undefined {
  const lead = body.length - body.trimStart().length;
  const trimmed = body.slice(lead, body.trimEnd().length);
  const heading = /(?:^|\n)## Description[\t ]*(?=\n|$)/i.exec(trimmed);
  if (!heading) return undefined;
  const start = heading.index + heading[0].length;
  const next = milestoneHeadingLine(trimmed, start);
  return { start: lead + start, end: next === -1 ? body.length : lead + next - 1 };
}

/** A milestone's description as the parser shows it: its range, trimmed (undefined with none). */
export function milestoneDescription(body: string): string | undefined {
  const range = milestoneDescriptionRange(body);
  return range && body.slice(range.start, range.end).trim();
}
