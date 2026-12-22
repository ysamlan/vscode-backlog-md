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
 * - Decision sections are upstream's `decisionSectionRanges`: mdast-util-from-markdown's
 *   top-level depth-2 headings, parsing resumed after each marked body (decisionSectionRanges).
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
const LIST_ITEM_MARKER = /^ *(?:[-+*]|\d{1,9}[.)])(?:[\t ]+|$)/;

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

/**
 * The raw HTML block a line opens and does not close on it, or undefined, as upstream's
 * matchHtmlBlockStart finds one: only a `<pre>`-style block's own end tag closes it.
 */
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

/** A body section the extension reads or writes. */
export type SectionKey =
  | 'description'
  | 'acceptanceCriteria'
  | 'definitionOfDone'
  | 'implementationPlan'
  | 'implementationNotes'
  | 'finalSummary'
  | 'comments'
  | 'questions'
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
  questions: { heading: 'Questions & answers', family: 'SECTION:QUESTIONS' },
  context: { heading: 'Context', family: 'SECTION:CONTEXT' },
  decision: { heading: 'Decision', family: 'SECTION:DECISION' },
  consequences: { heading: 'Consequences', family: 'SECTION:CONSEQUENCES' },
  alternatives: { heading: 'Alternatives', family: 'SECTION:ALTERNATIVES' },
};

/** The heading title upstream writes for a section. */
export function sectionHeading(key: SectionKey): string {
  return SECTION_DEFINITIONS[key].heading;
}

/** The marker lines of a section's marked body. */
export function sectionMarkers(key: SectionKey): { begin: string; end: string } {
  const { family } = SECTION_DEFINITIONS[key];
  return { begin: `<!-- ${family}:BEGIN -->`, end: `<!-- ${family}:END -->` };
}

export interface BodySection {
  /** Which known section the heading names */
  key: SectionKey;
  /** The heading text after `## `, trimmed */
  title: string;
  /** Offset of the heading line */
  start: number;
  /** Offset just past the heading line's text (its newline, or the body's end) */
  headingEnd: number;
  /**
   * Where the section ends: the body's end, or the line that ends it (the line just after a
   * marked section's END, or the next heading its rule ends at)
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

/** A task section: its key is a task section's. */
type TaskSection = BodySection & { key: TaskKey };

/**
 * A section from its heading line (`text`, trailing whitespace trimmed), running to the body's
 * end until something ends it.
 */
function headingSection(
  key: TaskKey,
  text: string,
  offset: number,
  lineLength: number,
  bodyLength: number
): TaskSection {
  const title = text.slice(2).trim();
  return { key, title, start: offset, headingEnd: offset + lineLength, end: bodyLength };
}

export interface BodyScan {
  sections: BodySection[];
  questionError?: string;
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
  const candidates = TEXT_KEY_LIST.map((key) => {
    const { ends } = TASK_RULES[key];
    const { family } = SECTION_DEFINITIONS[key];
    const isHeading = (entry: ScanEntry | undefined): entry is LineEntry =>
      isLine(entry) && entry.heading === key;
    const candidate = (entry: LineEntry): TaskSection =>
      headingSection(key, entry.text, entry.offset, entry.end - entry.offset, length);
    const marked: TaskSection[] = [];
    const unmarked: TaskSection[] = [];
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
      let j = i + 1;
      while (j < entries.length) {
        const next = entries[j];
        // A real Q&A block splits the input to upstream's legacy regex, even after an
        // empty heading. Marker examples do not split it.
        if (next.family === 'SECTION:QUESTIONS') break;
        if (j > i + 1 && isLine(next) && next.text.startsWith('##') && ends.test(next.text)) break;
        j++;
      }
      if (j < entries.length) found.end = entries[j].offset;
      unmarked.push(found);
      i = j - 1;
    }
    return { key, marked, unmarked };
  });
  const collected: TaskSection[] = [];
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

/** Where each line starts in the text it was split from. */
function lineOffsets(lines: readonly string[]): number[] {
  const offsets: number[] = [];
  let offset = 0;
  for (const line of lines) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  return offsets;
}

/** A decision's sections, in upstream's order. */
export const DECISION_KEY_LIST = ['context', 'decision', 'consequences', 'alternatives'] as const;
export type DecisionKey = (typeof DECISION_KEY_LIST)[number];

/** A decision section's heading as upstream matches it: `## Title`, lowercased. */
const decisionHeading = (key: DecisionKey) => `## ${sectionHeading(key)}`.toLowerCase();

/** A decision section's marked body: upstream's SentinelBlock, with its key. */
interface DecisionBlock {
  key: DecisionKey;
  start: number;
  bodyStart: number;
  bodyEnd: number;
  end: number;
}

/**
 * A decision's marked bodies, as upstream's findSentinelBlocks finds them: a `## Title` line
 * (any letter case, trailing whitespace allowed), blank lines, the section's BEGIN line, then
 * its END at depth zero, counting only that section's markers. Code fences are not followed.
 */
function decisionBlocks(body: string): DecisionBlock[] {
  const lines = body.split('\n');
  const offsets = lineOffsets(lines);
  const blocks: DecisionBlock[] = [];
  for (const key of DECISION_KEY_LIST) {
    const heading = decisionHeading(key);
    const { begin, end } = sectionMarkers(key);
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trimEnd().toLowerCase() !== heading) continue;
      let beginLine = i + 1;
      while (beginLine < lines.length && lines[beginLine].trim() === '') beginLine++;
      if ((lines[beginLine] ?? '').trimEnd() !== begin) continue;
      let depth = 1;
      let endLine = beginLine + 1;
      for (; endLine < lines.length; endLine++) {
        const line = lines[endLine].trimEnd();
        if (line === begin) depth++;
        else if (line === end && --depth === 0) break;
      }
      if (depth !== 0) continue;
      blocks.push({
        key,
        start: offsets[i],
        bodyStart: Math.min(offsets[beginLine] + lines[beginLine].length + 1, body.length),
        bodyEnd: offsets[endLine],
        end: offsets[endLine] + lines[endLine].length,
      });
      i = endLine;
    }
  }
  return blocks;
}

/** A decision section's body: between its markers when marked, else up to the next heading. */
export interface DecisionSectionRange {
  key: DecisionKey;
  bodyStart: number;
  bodyEnd: number;
  marked: boolean;
}

/**
 * A decision body's sections, as upstream v1.57.4's decisionSectionRanges finds them: every
 * top-level depth-2 heading (ATX or setext) that mdast-util-from-markdown finds starts a
 * section that runs to the next one's start, and a heading whose text is exactly
 * `## <section title>` (any letter case, trailing whitespace allowed) is that section. It is
 * marked when its block (decisionBlocks) starts on its line; parsing resumes after a marked
 * body's END, so the body owns its Markdown (an unfinished fence in it hides nothing after
 * it). A section can appear twice: the parser reads the first, the writer refuses.
 */
export function decisionSectionRanges(body: string): DecisionSectionRange[] {
  // mdast drops a leading byte order mark from its offsets; upstream never sees one (gray-matter
  // strips it), so read the text after it, as upstream would, and shift the ranges past it
  if (body.startsWith('\uFEFF')) {
    return decisionSectionRanges(body.slice(1)).map((range) => ({
      ...range,
      bodyStart: range.bodyStart + 1,
      bodyEnd: range.bodyEnd + 1,
    }));
  }
  const blocks = decisionBlocks(body);
  const headings: Array<{ start: number; end: number }> = [];
  // Upstream parses again after each heading; after a top-level heading the parser is back at
  // the top level, so one parse yields the same headings up to the next marked body. A marked
  // body owns its Markdown, including unfinished fences: parsing starts again after its END
  let offset: number | undefined = 0;
  while (offset !== undefined && offset < body.length) {
    const from: number = offset;
    offset = undefined;
    for (const node of fromMarkdown(body.slice(from)).children) {
      if (node.type !== 'heading' || node.depth !== 2 || !node.position) continue;
      const start = from + (node.position.start.offset ?? 0);
      headings.push({ start, end: from + (node.position.end.offset ?? 0) });
      offset = blocks.find((block) => block.start === start)?.end;
      if (offset !== undefined) break;
    }
  }
  const ranges: DecisionSectionRange[] = [];
  headings.forEach(({ start, end }, i) => {
    const title = body.slice(start, end).trimEnd().toLowerCase();
    const key = DECISION_KEY_LIST.find((k) => title === decisionHeading(k));
    if (!key) return;
    const block = blocks.find((candidate) => candidate.start === start && candidate.key === key);
    const newline = body.indexOf('\n', end);
    ranges.push({
      key,
      bodyStart: block?.bodyStart ?? (newline < 0 ? body.length : newline + 1),
      bodyEnd: block?.bodyEnd ?? headings[i + 1]?.start ?? body.length,
      marked: block !== undefined,
    });
  });
  return ranges;
}

/** Examples in separate fences must never form a single block around live records.
 * Leave pairs within the same fence intact, especially strictly paired checklists. */
function taskLines(body: string): string[] {
  const lines = body.split('\n');
  if (!/(?:`{3}|~{3})/.test(body) || !/<!-- (?:COMMENTS|SECTION:QUESTIONS):/.test(body))
    return lines;
  const fences = new Map<number, number>();
  for (const node of fromMarkdown(body).children) {
    if (node.type !== 'code' || !node.position) continue;
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(lines[node.position.start.line - 1])?.[1];
    if (!fence || !lines[node.position.end.line - 1].trim().startsWith(fence)) continue;
    for (let i = node.position.start.line; i < node.position.end.line; i++) {
      fences.set(i, node.position.start.line);
    }
  }
  const pairs = familyPairs(lines.map((line) => line.trimEnd().match(BLOCK_MARKER_PATTERN)));
  for (const [begin, end] of pairs) {
    if (!fences.has(begin) || !fences.has(end) || fences.get(begin) === fences.get(end)) continue;
    for (const i of [begin, end]) lines[i] = ' ' + lines[i].slice(1);
  }
  return lines;
}

/** Keep original offsets but prevent an unfinished fence in a managed section
 * from swallowing subsequent Markdown. Upstream masks every other marker family. */
function managedNodes(body: string, key: 'comments' | 'questions') {
  const lines = taskLines(body);
  const { markers, ends } = blockEnds(lines);
  for (let i = 0; i < lines.length; i++) {
    const end = ends.get(i);
    if (end === undefined || markers[i]?.[1] === SECTION_DEFINITIONS[key].family) continue;
    // Jump past the owner. A quoted BEGIN inside it cannot pair with an END
    // in a later section and hide everything in between.
    for (let j = i; j <= end; j++) lines[j] = lines[j].replace(/[^\r]/g, ' ');
    i = end;
  }
  return fromMarkdown(lines.join('\n')).children;
}

/** Only top-level HTML nodes count. The heading is optional, the pair is mandatory. */
export function findQuestionSection(body: string): BodySection | undefined {
  if (!body.includes('<!-- SECTION:QUESTIONS:')) return;
  const { begin, end } = sectionMarkers('questions');
  const title = sectionHeading('questions');
  const nodes = managedNodes(body, 'questions');
  let opening: { start: number; headingEnd: number; beginEnd: number } | undefined;
  let section: BodySection | undefined;
  for (const [i, node] of nodes.entries()) {
    if (node.type !== 'html') continue;
    const marker = node.value.trimEnd();
    if (marker !== begin && marker !== end) continue;
    const start = node.position?.start.offset;
    const stop = node.position?.end.offset;
    if (start === undefined || stop === undefined) continue;
    if (marker === begin && !opening && !section) {
      const prev = nodes[i - 1];
      const headingStart = prev?.position?.start.offset;
      const headingEnd = prev?.position?.end.offset;
      const hasHeading =
        prev?.type === 'heading' &&
        headingStart !== undefined &&
        headingEnd !== undefined &&
        body.slice(headingStart, headingEnd).trimEnd() === '## ' + title;
      opening = {
        start: body.lastIndexOf('\n', (hasHeading ? headingStart : start) - 1) + 1,
        headingEnd: hasHeading ? headingEnd : start,
        beginEnd: stop,
      };
    } else if (marker === end && opening) {
      const after = body.indexOf('\n', stop);
      section = {
        key: 'questions',
        title,
        start: opening.start,
        headingEnd: opening.headingEnd,
        end: after < 0 ? body.length : after + 1,
        marked: { beginEnd: opening.beginEnd, bodyStart: opening.beginEnd, bodyEnd: start },
      };
      opening = undefined;
    } else throw new Error('Questions & answers requires exactly one matching pair of markers.');
  }
  if (opening) throw new Error('Questions & answers is missing its closing marker.');
  return section;
}

/**
 * Scan a task body (the text after its frontmatter) into its sections, by upstream's task
 * rules (TASK_RULES): only known sections are listed, and an unmarked one ends where upstream
 * ends it; a marked one ends after its END line. Decisions: see decisionSectionRanges.
 *
 * A checklist section (Acceptance Criteria, Definition of Done) takes its own block as its
 * marked body even after other text, where upstream would read the whole section as legacy.
 * Its editor shows and sends only the items, so a legacy replace would drop prose the user
 * never saw; between the markers, the old writer's range, it is kept.
 */
export function scanBody(body: string): BodyScan {
  const sections: BodySection[] = [];
  const lines = taskLines(body);
  let questions: BodySection | undefined;
  let questionError: string | undefined;
  try {
    questions = findQuestionSection(body);
  } catch (error) {
    questionError = (error as Error).message;
  }
  // Ignore examples when pairing markers. A heading inside a code block must not
  // terminate an unmarked description, even when a real Comments section follows.
  if (body.includes('<!-- COMMENTS:') && /(?:`{3}|~{3})/.test(body)) {
    const commentHeadings = new Set<number>();
    for (const node of managedNodes(body, 'comments')) {
      if (node.type === 'heading' && node.depth === 2 && node.position) {
        commentHeadings.add(node.position.start.line - 1);
      }
    }
    for (let i = 0; i < lines.length; i++) {
      if (/^## Comments\s*$/i.test(lines[i]) && !commentHeadings.has(i)) {
        lines[i] = ' ' + lines[i].slice(1);
      }
    }
  }
  if (body.includes('<!-- SECTION:QUESTIONS:')) {
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('<!-- SECTION:QUESTIONS:')) lines[i] = ' ' + lines[i].slice(1);
    }
  }
  const { markers, ends, malformed: malformedFamilies } = blockEnds(lines);
  // The non-blank lines outside blocks, and the blocks, in order: task text sections are
  // found from them after the scan (taskTextSections)
  const entries: ScanEntry[] = [];
  // The section the next line belongs to, if any. Only Comments and the checklists are tracked
  // here (a checklist apart, in openList): upstream finds them without regard to text
  // sections, so an empty text section can take in a checklist's text
  let open: TaskSection | undefined;
  let openList: TaskSection | undefined;
  // The section whose heading was the last non-blank line: its BEGIN marker may follow
  let awaitingMarker: TaskSection | undefined;
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    if (questions?.start === offset && questions.marked) {
      sections.push(questions);
      entries.push({
        offset,
        end: questions.end,
        family: 'SECTION:QUESTIONS',
        marked: questions.marked,
      });
      if (open) open.end = offset;
      if (openList) openList.end = offset;
      open = openList = awaitingMarker = undefined;
      while (offset < questions.end && i < lines.length) offset += lines[i++].length + 1;
      i--;
      continue;
    }
    const line = lines[i];
    const text = line.trimEnd();
    if (text === '') {
      offset += line.length + 1;
      continue;
    }
    const marker = markers[i];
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
      entries.push({ offset, end: afterEnd, family: marker[1], marked });
      const owner = [awaitingMarker, openList].find(
        (section) =>
          section !== undefined &&
          !section.marked &&
          SECTION_DEFINITIONS[section.key].family === marker[1] &&
          (section === awaitingMarker || CHECKLIST_KEYS.has(section.key))
      );
      if (owner) {
        owner.marked = marked;
        // Upstream's marked task section ends with its END line
        owner.end = afterEnd;
        if (owner === open) open = undefined;
        if (owner === openList) openList = undefined;
      }
      awaitingMarker = undefined;
      offset = afterEnd;
      i = endLine;
      continue;
    }
    const heading = taskHeading(text);
    entries.push({ offset, end: offset + line.length, text, heading });
    // Whether this is the first line after the open section's heading
    const firstLine = open !== undefined && open === awaitingMarker;
    awaitingMarker = undefined;
    if (text.startsWith('##')) {
      const whole = line.replace(/\r$/, '');
      for (const current of [openList, firstLine ? undefined : open]) {
        // As upstream's legacy regexes, the first line after a Comments heading never ends it
        if (current && TASK_RULES[current.key].ends.test(whole)) {
          current.end = offset;
          if (current === open) open = undefined;
          else openList = undefined;
        }
      }
    }
    // Text sections are found after the scan (taskTextSections)
    if (heading && (CHECKLIST_KEYS.has(heading) || heading === 'comments')) {
      const section = headingSection(heading, text, offset, line.length, body.length);
      if (heading === 'comments') {
        // Upstream reads the first `## Comments` heading with its own block wherever it is
        // (parseComments), so another Comments heading, even the first line, starts a section
        if (open) open.end = offset;
        open = section;
      } else {
        openList = section;
      }
      sections.push(section);
      awaitingMarker = section;
    }
    offset += line.length + 1;
  }
  const { chosen, collected } = taskTextSections(entries, body.length);
  // A Comments heading in a text section's range is its text: upstream's parseComments skips
  // matches inside getStructuredSectionRanges
  const inText = (section: BodySection) =>
    section.key === 'comments' && withinRanges(collected, section.start);
  sections.splice(0, sections.length, ...sections.filter((section) => !inText(section)), ...chosen);
  sections.sort((a, b) => a.start - b.start);
  const malformed = new Map<SectionKey, ChecklistIssue>();
  for (const key of CHECKLIST_KEYS) {
    const issue = malformedFamilies.get(SECTION_DEFINITIONS[key].family);
    if (issue) malformed.set(key, issue);
  }
  return { sections, malformed, ...(questionError && { questionError }) };
}

/** Scan a task body into its sections: scanBody's sections. */
export function scanSections(body: string): BodySection[] {
  return scanBody(body).sections;
}

/**
 * The first top-level ATX `# ` heading that mdast-util-from-markdown finds outside marked
 * blocks, trimmed: a task's or decision's title when its frontmatter has none. Upstream leaves
 * such a title empty; this fallback is the extension's own, so call it only when it is needed.
 * Marked blocks (each family paired as the task scan pairs it) are blanked out before the
 * parse, offsets kept, so a block owns its Markdown: an unfinished fence in it hides nothing.
 */
export function titleHeading(body: string): string | undefined {
  // mdast drops a leading byte order mark from its offsets
  if (body.startsWith('\uFEFF')) return titleHeading(body.slice(1));
  if (!/^ {0,3}#[\t ]+\S/m.test(body)) return undefined;
  const lines = body.split('\n');
  const masked = [...lines];
  // Outermost blocks only, as the task scan consumes them: a marker quoted in a block is its
  // text, even when it pairs with one quoted in a later block
  let maskedTo = -1;
  for (const [begin, end] of [...blockEnds(lines).ends].sort(([a], [b]) => a - b)) {
    if (begin <= maskedTo) continue;
    for (let i = begin; i <= end; i++) masked[i] = ' '.repeat(lines[i].length);
    maskedTo = end;
  }
  for (const node of fromMarkdown(masked.join('\n')).children) {
    if (node.type !== 'heading' || node.depth !== 1 || !node.position) continue;
    const text = body.slice(node.position.start.offset, node.position.end.offset).trim();
    if (/^#[\t ]+\S/.test(text)) return text;
  }
  return undefined;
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
  const offsets = lineOffsets(lines);
  return otherFamilyRanges(markers, familyPairs(markers), family).map((range) => ({
    start: offsets[range.start],
    end: offsets[range.end] + lines[range.end].length + 1,
  }));
}

/**
 * The section of a key that reads and edits use: the first with a marked body, else the first
 * heading, as upstream's extractStructuredSection prefers a sentinel block to a legacy heading.
 */
export function findSection(
  sections: readonly BodySection[],
  key: SectionKey
): BodySection | undefined {
  const named = sections.filter((section) => section.key === key);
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
 * their marker's width), not CommonMark's.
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
    htmlBlock = htmlBlockStart(line, containers);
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
