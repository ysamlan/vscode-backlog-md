/**
 * One scan of a task or decision body into its `## ` sections, shared by BacklogParser (what a
 * reader sees) and BacklogWriter (what an edit replaces), so the two always agree on where a
 * section starts and ends. A port of upstream Backlog.md v1.57.4's rules
 * (`src/markdown/structured-sections.ts`):
 *
 * - A marker is a whole unindented line (`<!-- SECTION:{KEY}:BEGIN -->`, AC, DOD, COMMENTS,
 *   COMMENT), trailing whitespace allowed (`tokenizeKnownSentinels`). A BEGIN line opens a
 *   block only when a matching END follows. A block ends at the same-family END at depth zero,
 *   whatever other families' markers lie between (`findSentinelBlocks`); a checklist block (AC,
 *   DOD) pairs only its markers outside other families' blocks (`resolveChecklistSentinels`).
 *   Pairing ignores code fences, as upstream's tokenizer does. A block owns its text: no
 *   heading, marker of another family or code fence in it is structure.
 * - A section's marked body is the block whose BEGIN follows its heading and blank lines only,
 *   in the section's own family (`## Notes` then NOTES). Any other block is text of the
 *   section around it that still hides its contents.
 * - A heading is `## ` indented at most three spaces, outside code fences, raw HTML blocks and
 *   list items (`- item` then `  ## Notes` is list content). This is NOT upstream's task rule
 *   (see below).
 * - Titles match whole, case-insensitively.
 *
 * Divergences, kept on purpose:
 * - A BEGIN inside a code fence (outside any block) opens no block, so the headings after it
 *   stay headings. Upstream's sentinel tokenizer ignores fences; its mdast heading parse and
 *   blank-line collapsing follow them. Pairing itself still matches upstream.
 * - `## Plan`, `## Notes` and `## Summary` name Implementation Plan, Implementation Notes and
 *   Final Summary, as the extension has always read them; upstream knows only the full titles.
 * - A checklist section takes its own block as its marked body even after other text (see
 *   scanBody), so prose its items-only editor never shows is kept.
 * - A task section's text keeps its first line's indentation (sectionContent); upstream trims
 *   it, which can turn an indented marker example into a real marker when it is saved back.
 *
 * Heading detection diverges from upstream and is due to be replaced by upstream's rules
 * (TASK-177, TASK-178). Upstream finds an unmarked task section with a regex: `## Title` up to
 * the next `## <known section title>` line (`legacySectionRegex`), or up to any `##` line for
 * AC/DoD (`findTopLevelHeadings`), code fences and lists ignored. It uses mdast-util-from-markdown
 * only for decision headings (`decisionSectionRanges`) and to refuse rewriting an unmarked
 * section whose text holds a real heading (`mustKeepLegacySection`). This scanner instead follows
 * CommonMark line by line, checked against mdast-util-from-markdown by differential fuzzing.
 * Known approximations: blockquote containers are not modeled, nor are tabs inside list items,
 * and an HTML block or indented code inside a list item can end or outlive the item where
 * CommonMark disagrees; setext headings (`Title` over `---`) are never sections.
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
  afterParagraph = false
): HtmlBlock | undefined {
  const base = containers[containers.length - 1] ?? 0;
  const text = base > 0 && leadingSpaces(line) >= base ? line.slice(base) : line;
  const type1 = /^ {0,3}<(script|pre|style|textarea)(?=[\t />]|$)/i.exec(text);
  if (type1) {
    // Any of the four end tags closes it, whichever opened it (CommonMark)
    const endRegex = /<\/(?:script|pre|style|textarea)>/i;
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

/** Each section's written heading, the heading titles it is read from, and its marker family. */
const SECTION_DEFINITIONS: Record<SectionKey, { heading: string; title: RegExp; family: string }> =
  {
    description: { heading: 'Description', title: /^description$/i, family: 'SECTION:DESCRIPTION' },
    acceptanceCriteria: {
      heading: 'Acceptance Criteria',
      title: /^acceptance criteria$/i,
      family: 'AC',
    },
    definitionOfDone: {
      heading: 'Definition of Done',
      title: /^definition of done$/i,
      family: 'DOD',
    },
    implementationPlan: {
      heading: 'Implementation Plan',
      title: /^(?:implementation )?plan$/i,
      family: 'SECTION:PLAN',
    },
    implementationNotes: {
      heading: 'Implementation Notes',
      title: /^(?:implementation )?notes$/i,
      family: 'SECTION:NOTES',
    },
    finalSummary: {
      heading: 'Final Summary',
      title: /^(?:final )?summary$/i,
      family: 'SECTION:FINAL_SUMMARY',
    },
    comments: { heading: 'Comments', title: /^comments$/i, family: 'COMMENTS' },
    context: { heading: 'Context', title: /^context$/i, family: 'SECTION:CONTEXT' },
    decision: { heading: 'Decision', title: /^decision$/i, family: 'SECTION:DECISION' },
    consequences: {
      heading: 'Consequences',
      title: /^consequences$/i,
      family: 'SECTION:CONSEQUENCES',
    },
    alternatives: {
      heading: 'Alternatives',
      title: /^alternatives$/i,
      family: 'SECTION:ALTERNATIVES',
    },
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
  const { markers, ends, malformed: malformedFamilies } = blockEnds(lines);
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
    // A BEGIN in a code example opens no block (a divergence: see the header)
    const marker = fenced ? null : markers[i];
    const endLine = marker?.[2] === 'BEGIN' ? (ends.get(i) ?? -1) : -1;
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
  const malformed = new Map<SectionKey, ChecklistIssue>();
  for (const key of CHECKLIST_KEYS) {
    const issue = malformedFamilies.get(SECTION_DEFINITIONS[key].family);
    if (issue) malformed.set(key, issue);
  }
  return { sections, titleHeading, malformed };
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
