/**
 * TASK-174: one section scan shared by BacklogParser and BacklogWriter, following upstream
 * Backlog.md v1.57.4's rules (`src/markdown/structured-sections.ts`). Parser/writer tests run
 * against a real temporary backlog folder, so what a reader sees and what an edit replaces are
 * checked together.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BacklogWriter } from '../../core/BacklogWriter';
import { BacklogParser } from '../../core/BacklogParser';
import {
  decisionSectionRanges,
  findSection,
  foreignBlockRanges,
  legacySectionHeading,
  scanSections,
  sectionText,
  titleHeading,
} from '../../core/sectionScanner';

/** A section's text as the parser shows it: what sectionText finds, trimmed. */
function shown(body: string, key: Parameters<typeof sectionText>[1]): string | undefined {
  return sectionText(body, key)?.trim();
}

describe('scanSections', () => {
  it('finds headings, their keys and where each section ends', () => {
    const body = '\n## Description\n\nText.\n\n## Implementation Notes\n\nMore.\n';
    const sections = scanSections(body);
    expect(sections.map((s) => [s.key, s.title])).toEqual([
      ['description', 'Description'],
      ['implementationNotes', 'Implementation Notes'],
    ]);
    expect(body.slice(sections[0].start, sections[0].end)).toBe('## Description\n\nText.\n\n');
    expect(sections[1].end).toBe(body.length);
  });

  it("keeps an unknown ## heading in a task section's text, as upstream does", () => {
    const body = '\n## Description\n\nText.\n\n## Something else\n\nMore.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description']);
    expect(shown(body, 'description')).toBe('Text.\n\n## Something else\n\nMore.');
    // A decision's section runs from its heading to the next heading of any title
    const decision = '## Context\n\nText.\n\n## Something else\n\nMore.\n';
    const [context] = decisionSectionRanges(decision);
    expect(decision.slice(context.bodyStart, context.bodyEnd)).toBe('\nText.\n\n');
  });

  it('ends a text section at a known title only, in a code fence or list too', () => {
    const body =
      '## Description\n\n```md\n## Implementation Notes\n```\n\n## Final Summary\n\nDone.\n';
    expect(shown(body, 'description')).toBe('```md');
    expect(shown(body, 'implementationNotes')).toBe('```');
    expect(shown(body, 'finalSummary')).toBe('Done.');
    // The variants upstream knows end it too, though they are not read as sections
    const variants =
      '## Description\n\nA\n\n## Notes\n\nB\n\n## Implementation Plan (Optional)\n\nC\n';
    expect(shown(variants, 'description')).toBe('A');
    expect(scanSections(variants).map((s) => s.key)).toEqual(['description']);
  });

  it('ends an unmarked checklist at the next ## line of any title', () => {
    const body = '## Acceptance Criteria\n\n- [ ] One\n\n```\n## Example\n```\n- [ ] Two\n';
    expect(shown(body, 'acceptanceCriteria')).toBe('- [ ] One\n\n```');
    const tabbed = '##\tAcceptance Criteria\n- [ ] One\n';
    expect(scanSections(tabbed).map((s) => s.key)).toEqual(['acceptanceCriteria']);
  });

  // Checked against upstream v1.57.4's getStructuredSections and parseAllCriteria
  it('lets an empty text section take in the heading after it, as upstream does', () => {
    const body = '## Description\n\n## Implementation Plan\n\nP\n\n## Final Summary\n\nDone.\n';
    expect(shown(body, 'description')).toBe('## Implementation Plan\n\nP');
    expect(shown(body, 'implementationPlan')).toBeUndefined();
    expect(shown(body, 'finalSummary')).toBe('Done.');
  });

  it('still reads a checklist an empty text section takes in', () => {
    const body =
      '## Description\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n\n## Implementation Notes\n\nN\n';
    expect(shown(body, 'description')).toBe(
      '## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->'
    );
    expect(shown(body, 'acceptanceCriteria')).toBe('- [ ] #1 One');
    expect(shown(body, 'implementationNotes')).toBe('N');
  });

  it('finds sections in key order, so an earlier key keeps its marked block', () => {
    // An empty Plan takes in the Description heading, but Description's marked block is
    // collected first, so the Plan's range is dropped and Description still reads
    const body =
      '## Implementation Plan\n\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nD\n<!-- SECTION:DESCRIPTION:END -->\n';
    expect(shown(body, 'description')).toBe('D');
    expect(shown(body, 'implementationPlan')).toBe(
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nD\n<!-- SECTION:DESCRIPTION:END -->'
    );
    // A later key's marked block inside an earlier key's range is hidden
    const hidden =
      '## Description\n\n## Implementation Plan\n\n<!-- SECTION:PLAN:BEGIN -->\nP\n<!-- SECTION:PLAN:END -->\n';
    expect(shown(hidden, 'implementationPlan')).toBeUndefined();
  });

  it("ends a text section at upstream's other known titles, which are not sections", () => {
    const body = '## Implementation Plan\n\nP\n\n## Notes\n\nN\n';
    expect(shown(body, 'implementationPlan')).toBe('P');
    expect(shown(body, 'implementationNotes')).toBeUndefined();
  });

  it('takes a task heading only unindented, with one space before a text title', () => {
    expect(scanSections(' ## Description\n\nText.\n')).toEqual([]);
    expect(scanSections('##  Description\n\nText.\n')).toEqual([]);
    expect(scanSections('## description  \n\nText.\n').map((s) => s.key)).toEqual(['description']);
  });

  it("attaches a block to a heading only when it is the section's own family", () => {
    const body =
      '## Implementation Notes\n\n<!-- SECTION:PLAN:BEGIN -->\nPlan text.\n<!-- SECTION:PLAN:END -->\n';
    const [notes] = scanSections(body);
    expect(notes.key).toBe('implementationNotes');
    expect(notes.marked).toBeUndefined();
    // The foreign block is still opaque text of the section
    expect(shown(body, 'implementationNotes')).toContain('Plan text.');
  });

  it('attaches a block only when blank lines alone separate it from the heading', () => {
    const body =
      '## Description\n\nIntro.\n<!-- SECTION:DESCRIPTION:BEGIN -->\nMarked.\n<!-- SECTION:DESCRIPTION:END -->\n';
    expect(scanSections(body)[0].marked).toBeUndefined();
  });

  it('accepts trailing whitespace on marker lines, but not indentation', () => {
    const trailing =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->  \nText.\n<!-- SECTION:DESCRIPTION:END -->\t\n';
    expect(shown(trailing, 'description')).toBe('Text.');
    const indented =
      '## Description\n\n <!-- SECTION:DESCRIPTION:BEGIN -->\nText.\n <!-- SECTION:DESCRIPTION:END -->\n';
    expect(scanSections(indented)[0].marked).toBeUndefined();
  });

  it('reads a BEGIN with no END as text that hides nothing after it', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nOpen.\n\n## Final Summary\n\nDone.\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['description', 'finalSummary']);
    expect(sections[0].marked).toBeUndefined();
  });

  it('depth-counts nested markers of the same family, as upstream findSentinelBlocks', () => {
    const body =
      '## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nOuter.\n<!-- SECTION:NOTES:BEGIN -->\nInner.\n<!-- SECTION:NOTES:END -->\nAfter inner.\n<!-- SECTION:NOTES:END -->\n\n## Final Summary\n\nDone.\n';
    expect(shown(body, 'implementationNotes')).toBe(
      'Outer.\n<!-- SECTION:NOTES:BEGIN -->\nInner.\n<!-- SECTION:NOTES:END -->\nAfter inner.'
    );
    expect(shown(body, 'finalSummary')).toBe('Done.');
  });

  it('reads a ## line inside a list item as list content, not a heading', () => {
    const body =
      '## Description\n\n- Write the plan\n  ## Notes\n  inside the item\n\n1. Ordered\n   ## Summary\n\n## Final Summary\n\nDone.\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['description', 'finalSummary']);
    expect(shown(body, 'description')).toContain('  ## Notes\n  inside the item');
  });

  it('reads a ## line that ends the list (indented less than its content) as a decision heading', () => {
    const body = '## Context\n\n- item\n\n ## Decision\n\nDecision text.\n';
    expect(decisionSectionRanges(body).map((r) => r.key)).toEqual(['context', 'decision']);
  });

  it('matches titles whole, as upstream does: no short Plan, Notes or Summary names', () => {
    const keyOf = (title: string) => scanSections(`## ${title}\n\nx\n`)[0]?.key;
    expect(
      [
        'Project description',
        'Summary of risks',
        'Planning notes',
        'Plan',
        'notes',
        'SUMMARY',
        'Implementation Plan (Optional)',
      ].map(keyOf)
    ).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
    expect(['Implementation Plan', 'implementation notes', 'FINAL SUMMARY'].map(keyOf)).toEqual([
      'implementationPlan',
      'implementationNotes',
      'finalSummary',
    ]);
    expect(decisionSectionRanges('## Decision Drivers\n\nx\n')).toEqual([]);
  });

  it('prefers the first marked section of a key over an earlier legacy one', () => {
    const body =
      '## Description\n\nLegacy.\n\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nMarked.\n<!-- SECTION:DESCRIPTION:END -->\n';
    expect(shown(body, 'description')).toBe('Marked.');
    // Without markers, its own title does not end a section: one legacy section runs on
    const legacy = '## Description\n\nOne.\n\n## Description\n\nTwo.\n';
    expect(shown(legacy, 'description')).toBe('One.\n\n## Description\n\nTwo.');
  });

  it('hides headings in a marked block, even one in a code fence', () => {
    const body =
      '## Description\n\n```md\n<!-- SECTION:NOTES:BEGIN -->\n## Notes\n<!-- SECTION:NOTES:END -->\n```\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description']);
  });

  it('reads a thematic break as a break, not a list item that holds the next heading', () => {
    const body = '## Context\n\nText.\n\n- - -\n\n  ## Decision\n\nKept.\n';
    expect(decisionSectionRanges(body).map((r) => r.key)).toEqual(['context', 'decision']);
  });

  it.each([
    [
      'code fences',
      '```sh\n# install dependencies\n```\n\n## Context\n\nx\n\n# Architecture choice\n',
    ],
    ['list items', '- # Item heading\n\n# Architecture choice\n'],
    ['blockquotes', '> # Quoted\n\n# Architecture choice\n'],
    [
      'an unfinished fence in a marked block',
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n```\nunclosed\n<!-- SECTION:DESCRIPTION:END -->\n\n# Architecture choice\n',
    ],
    [
      'marked blocks',
      '## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\n# Example\n<!-- SECTION:CONTEXT:END -->\n\n# Architecture choice\n',
    ],
    ['setext headings', 'Underlined\n===\n\n#\n\n# Architecture choice\n'],
  ])('takes the first top-level # heading as the title heading, past %s', (_name, body) => {
    expect(titleHeading(body)).toBe('# Architecture choice');
  });

  it('masks only outermost blocks: a marker quoted in one block pairs with nothing', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n<!-- SECTION:NOTES:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n\n# Architecture choice\n\n## Implementation Plan\n\n<!-- SECTION:PLAN:BEGIN -->\n<!-- SECTION:NOTES:END -->\n<!-- SECTION:PLAN:END -->\n';
    expect(titleHeading(body)).toBe('# Architecture choice');
  });

  it('reads a body that starts with a byte order mark as upstream reads it without one', () => {
    const body = '# Title\n\n## Context\nOne\n\n## Context\nTwo';
    const shifted = decisionSectionRanges(body).map((range) => ({
      ...range,
      bodyStart: range.bodyStart + 1,
      bodyEnd: range.bodyEnd + 1,
    }));
    expect(shifted).toHaveLength(2);
    expect(decisionSectionRanges(`\uFEFF${body}`)).toEqual(shifted);
    expect(titleHeading(`\uFEFF${body}`)).toBe('# Title');
  });

  it('finds no title heading in a body without one', () => {
    expect(titleHeading('## Context\n\n#hashtag\n')).toBeUndefined();
  });

  it("takes a checklist's own block after other text as its marked body", () => {
    const body =
      '## Acceptance Criteria\n\nThese must hold:\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n\nTrailing note.\n';
    expect(shown(body, 'acceptanceCriteria')).toBe('- [ ] #1 One');
  });

  it('counts a tab after a list marker to the next tab stop', () => {
    const body = '## Context\n\n-\titem\n  ## Decision\n\nDecision text.\n';
    expect(decisionSectionRanges(body).map((r) => r.key)).toEqual(['context', 'decision']);
  });

  it("skips another family's block when pairing markers, so an END quoted in it is text", () => {
    const body =
      '## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- SECTION:NOTES:BEGIN -->\n<!-- AC:END -->\n<!-- SECTION:NOTES:END -->\n- [ ] #2 Two\n<!-- AC:END -->\n';
    expect(shown(body, 'acceptanceCriteria')).toContain('- [ ] #2 Two');
  });

  it('scans many unmatched markers of alternating families quickly', () => {
    const lines = Array.from({ length: 400 }, (_, i) =>
      i % 2 ? '<!-- AC:BEGIN -->' : '<!-- DOD:BEGIN -->'
    );
    const started = Date.now();
    const sections = scanSections(`## Description\n\n${lines.join('\n')}\n\n## Final Summary\n`);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(sections.map((s) => s.key)).toEqual(['description', 'finalSummary']);
  });

  it('keeps a comment that quotes a BEGIN closed at its own END', () => {
    const body =
      '## Comments\n\n<!-- COMMENTS:BEGIN -->\nQuoting:\n<!-- AC:BEGIN -->\n<!-- COMMENTS:END -->\n\n## Implementation Notes\n\n```\n<!-- AC:END -->\n```\n\n## Final Summary\n\nDone.\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['comments', 'implementationNotes', 'finalSummary']);
    expect(sections[0].marked).toBeDefined();
  });

  it('lets an ordered item numbered other than 1 continue a paragraph, not open a list', () => {
    const body = '## Context\n\nFirst sentence.\n2. second sentence\n\n   ## Decision\n\nKept.\n';
    expect(decisionSectionRanges(body).map((r) => r.key)).toEqual(['context', 'decision']);
  });

  it('does not let quoted foreign markers in two sections pair across the closing END', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nExample:\n<!-- SECTION:PLAN:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n\n## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @a\ncreated: 2026-12-01T00:00:00Z\n\n---\n\nQuoting:\n<!-- SECTION:PLAN:END -->\n<!-- SECTION:DESCRIPTION:END -->\n\n---\n<!-- COMMENTS:END -->\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['description', 'comments']);
    expect(sectionText(body, 'description')).toBe('Example:\n<!-- SECTION:PLAN:BEGIN -->\n');
    expect(sections[1].marked).toBeDefined();
  });

  it('ends an empty list item at a blank line, so an indented heading after it counts', () => {
    const body = '## Context\n\n-\n\n  ## Decision\n\nKept.\n';
    expect(decisionSectionRanges(body).map((r) => r.key)).toEqual(['context', 'decision']);
  });

  it('keeps a multi-paragraph list item open across a blank line', () => {
    const body = '## Context\n\n- item\n\n  ## Decision\n\nText.\n';
    expect(decisionSectionRanges(body).map((r) => r.key)).toEqual(['context']);
  });

  it('masks a foreign pair across code examples, as upstream does', () => {
    // Upstream's sentinel tokenizer ignores fences, so its parser hides the item between too
    const text =
      '```\n<!-- SECTION:NOTES:BEGIN -->\n```\n\n- [ ] #1 One\n\n```\n<!-- SECTION:NOTES:END -->\n```\n';
    expect(foreignBlockRanges(text, 'acceptanceCriteria')).toEqual([
      { start: 4, end: text.indexOf('```', text.indexOf('NOTES:END')) },
    ]);
  });

  it('keeps a lazy continuation line in its list item', () => {
    const body =
      '## Description\n\n1. item\ncontinued\n2. ~~~js\n   code\n   ~~~\n\n## Implementation Notes\n\nNotes.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'implementationNotes']);
  });

  it('keeps two marked sections apart when foreign quotes cross between them', () => {
    const body =
      '## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\n<!-- AC:BEGIN -->\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n\n<!-- SECTION:DECISION:BEGIN -->\nKept.\n<!-- SECTION:DECISION:END -->\n\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\n<!-- AC:END -->\n<!-- SECTION:CONTEXT:END -->\n';
    expect(decisionSectionRanges(body).map((r) => r.key)).toEqual([
      'context',
      'decision',
      'context',
    ]);
  });

  it('closes a marked body at its END right after a raw HTML line', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n<details>\nMore.\n</details>\n<!-- SECTION:DESCRIPTION:END -->\n\n## Final Summary\n\nDone.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'finalSummary']);
    expect(sectionText(body, 'description')).toBe('<details>\nMore.\n</details>\n');
  });

  it('closes a marked body whose fence is unclosed before a later code example', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n```\nunclosed\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\n```\ncode\n```\n<!-- SECTION:NOTES:END -->\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'implementationNotes']);
  });

  it('scans crossing marker pairs quickly', () => {
    const lines = [
      ...Array.from({ length: 800 }, () => '<!-- AC:BEGIN -->'),
      ...Array.from({ length: 800 }, () => '<!-- DOD:BEGIN -->'),
      '<!-- SECTION:NOTES:BEGIN -->',
      ...Array.from({ length: 800 }, () => '<!-- DOD:END -->'),
      '<!-- SECTION:NOTES:END -->',
    ];
    const started = Date.now();
    scanSections(`## Description\n\n${lines.join('\n')}\n\n## Final Summary\n`);
    expect(Date.now() - started).toBeLessThan(250);
  });

  it('never pairs foreign markers quoted in code examples in two sections', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n```\n<!-- AC:BEGIN -->\n```\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n```\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n```\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'implementationNotes']);
    expect(sectionText(body, 'description')).toBe('```\n<!-- AC:BEGIN -->\n```\n');
  });

  it('lets an autolink line be paragraph text that a numbered line continues', () => {
    const body =
      '## Context\n\n<https://example.com>\n2. another note\n\n   ## Decision\n\nKept.\n';
    expect(decisionSectionRanges(body).map((r) => r.key)).toEqual(['context', 'decision']);
  });

  it('keeps an END in a closed code example from closing a quoted BEGIN earlier', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nQuoted:\n<!-- AC:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n```\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n```\n\n## Final Summary\n\nDone.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual([
      'description',
      'implementationNotes',
      'finalSummary',
    ]);
    expect(sectionText(body, 'description')).toBe('Quoted:\n<!-- AC:BEGIN -->\n');
  });

  it('closes a block at its END when a fence inside it is never closed', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n```\nunclosed\n<!-- SECTION:DESCRIPTION:END -->\n\n## Final Summary\n\nDone.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'finalSummary']);
  });

  it('lets an ordered item start after an HTML comment line closed on that line', () => {
    const body =
      '## Description\n\nText.\n<!-- next -->\n2. ```js\n   code\n   ```\n\n## Final Summary\n\nDone.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'finalSummary']);
  });

  // Each decision body's top-level `## ` headings as upstream's mdast parse
  // (mdast-util-from-markdown) reads them, checked against it when written
  it.each([
    [
      'an HTML block after a list item',
      '## Context\n\n- item\n<div>\n## Decision\n</div>\n\n## Consequences\n\nDone.\n',
      ['Context', 'Consequences'],
    ],
    [
      'a details block after an ordered item',
      '## Context\n\n1. item\n<details>\n## Decision\n</details>\n\n## Consequences\n',
      ['Context', 'Consequences'],
    ],
    [
      'an ordered item after a blockquote',
      '## Context\n\n> A quote\n2. ~~~js\n   code\n   ~~~\n\n## Decision\n\nNotes.\n',
      ['Context', 'Decision'],
    ],
    [
      'a paragraph after an item of indented code',
      '## Context\n\n-     code\nparagraph\n\n  ## Decision\n\nKept.\n',
      ['Context', 'Decision'],
    ],
    [
      'a paragraph after indented code in an item',
      '## Context\n\n- item\n\n      code\nparagraph\n\n  ## Decision\n\nKept.\n',
      ['Context', 'Decision'],
    ],
    [
      'a paragraph after an item holding an HTML comment',
      '## Context\n\n- <!-- c -->\nparagraph\n\n  ## Decision\n\nKept.\n',
      ['Context', 'Decision'],
    ],
    [
      'lazy lines then an indented heading in the item',
      '## Context\n\n- item\nlazy one\nlazy two\n  ## Decision\n',
      ['Context'],
    ],
    [
      'a lone closing tag after paragraph text',
      '## Context\n\n<https://x.y>\n</pre>\n## Decision\n\nend\n',
      ['Context', 'Decision'],
    ],
    [
      'a lone closing tag after indented code',
      '## Context\n\n    code\n</pre>\n## Decision\n\nend\n',
      ['Context'],
    ],
    [
      'a lone closing tag after a setext heading',
      '## Context\n\ntext\n===\n</script>\n## Decision\n\nend\n',
      ['Context'],
    ],
    [
      'a pre block closed by another raw-text end tag',
      '## Context\n\n<pre>\n</script>\n\n## Decision\n\nend\n',
      ['Context', 'Decision'],
    ],
    [
      'a paragraph after an item holding an indented subheading',
      '## Context\n\n- item\n    ### Example\nOutside the list.\n\n  ## Decision\n\nKept.\n',
      ['Context', 'Decision'],
    ],
  ])('finds the headings mdast finds: %s', (_name, body, titles) => {
    expect(decisionSectionRanges(body).map((r) => r.key)).toEqual(
      titles.map((title) => title.toLowerCase())
    );
  });

  it('hides markers and headings inside another block, such as a comment', () => {
    const body =
      '## Comments\n\n<!-- COMMENTS:BEGIN -->\n<!-- AC:BEGIN -->\n## Acceptance Criteria\n<!-- AC:END -->\n<!-- COMMENTS:END -->\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['comments']);
    expect(findSection(sections, 'acceptanceCriteria')).toBeUndefined();
  });
});

const FRONTMATTER =
  "---\nid: TASK-9\ntitle: Sections\nstatus: To Do\nassignee: []\ncreated_date: '2026-11-20T10:00:00Z'\nlabels: []\ndependencies: []\n---\n";

/** A comment whose body quotes whole-line Description and AC markers. */
const COMMENT_QUOTING_MARKERS =
  '## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @alice\ncreated: 2026-11-21T09:00:00Z\n\n---\n\nUpstream writes:\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nquoted description\n<!-- SECTION:DESCRIPTION:END -->\n<!-- AC:BEGIN -->\n- [ ] #1 quoted criterion\n<!-- AC:END -->\n\n---\n<!-- COMMENTS:END -->\n';

/** The markdown after the frontmatter block. */
function body(content: string): string {
  return content.slice(content.indexOf('\n---\n', 4) + 5);
}

let root: string;
let backlog: string;
let parser: BacklogParser;
const writer = new BacklogWriter();

function writeFile(relative: string, content: string): string {
  const filePath = path.join(backlog, relative);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

describe('the parser and writer read the same sections', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'section-scanner-'));
    backlog = path.join(root, 'backlog');
    fs.mkdirSync(path.join(backlog, 'tasks'), { recursive: true });
    fs.writeFileSync(path.join(backlog, 'config.yml'), 'project_name: Test\n');
    parser = new BacklogParser(backlog);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('never edits Description or AC markers quoted inside a comment', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n${COMMENT_QUOTING_MARKERS}`
    );
    const before = await parser.getTask('TASK-9');
    expect(before?.description).toBeUndefined();
    expect(before?.acceptanceCriteria).toEqual([]);

    await writer.updateTask(
      'TASK-9',
      // updateTask reads a checklist given as text, as upstreamTaskFormat.test sends it
      { description: 'Real description.', acceptanceCriteria: '- [ ] #1 Real criterion' } as never,
      parser
    );

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain(COMMENT_QUOTING_MARKERS);
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe('Real description.');
    expect(task?.acceptanceCriteria.map((item) => item.text)).toEqual(['Real criterion']);
    expect(task?.comments?.[0].body).toContain('quoted description');
  });

  it('toggles a checklist item in the real section, not one quoted in a comment', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Acceptance Criteria\n\n- [ ] #1 Legacy criterion\n\n${COMMENT_QUOTING_MARKERS}`
    );
    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain('- [x] #1 Legacy criterion');
    expect(written).toContain('- [ ] #1 quoted criterion');
  });

  it('toggles in the body, past a heading-shaped line in the frontmatter', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      FRONTMATTER.replace('---\n', '---\nnotes: |\n  ## Acceptance Criteria\n') +
        '\n## Acceptance Criteria\n\n- [ ] #1 Real criterion\n'
    );
    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toContain('- [x] #1 Real criterion');
  });

  it('keeps a # heading title after a section is added above it', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      '---\nid: TASK-9\nstatus: To Do\n---\n\n# TASK-9 - Heading title\n\nText.\n'
    );
    expect((await parser.getTask('TASK-9'))?.title).toBe('Heading title');

    await writer.updateTask('TASK-9', { description: 'Added.' }, parser);

    const task = await parser.getTask('TASK-9');
    expect(task?.title).toBe('Heading title');
    expect(task?.description).toBe('Added.');
  });

  it('keeps prose around a checklist block that does not follow its heading', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Acceptance Criteria\n\nThese must hold:\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n\nTrailing note.\n`
    );
    expect((await parser.getTask('TASK-9'))?.acceptanceCriteria.map((i) => i.text)).toEqual([
      'One',
    ]);

    await writer.updateTask(
      'TASK-9',
      { acceptanceCriteria: '- [ ] #1 One\n- [ ] #2 Two' } as never,
      parser
    );

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Acceptance Criteria\n\nThese must hold:\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n- [ ] #2 Two\n<!-- AC:END -->\n\nTrailing note.\n'
    );
  });

  it('changes nothing when toggling a checklist the task does not have', async () => {
    const content = `${FRONTMATTER}\n<!-- AC:BEGIN -->\n- [ ] #1 Stray\n<!-- AC:END -->\n\n## Definition of Done\n<!-- DOD:BEGIN -->\n- [ ] #1 Done item\n<!-- DOD:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);
    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('neither reads nor toggles a checklist item in an example block', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 Real\n\nExample notes:\n\n<!-- SECTION:NOTES:BEGIN -->\n- [ ] #1 Example\n<!-- SECTION:NOTES:END -->\n<!-- AC:END -->\n`
    );
    expect((await parser.getTask('TASK-9'))?.acceptanceCriteria.map((i) => i.text)).toEqual([
      'Real',
    ]);

    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain('- [x] #1 Real');
    expect(written).toContain('- [ ] #1 Example');
  });

  it('keeps an example block and prose when checklist items are saved', async () => {
    const content = `${FRONTMATTER}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 Real\n\nExample notes:\n\n<!-- SECTION:NOTES:BEGIN -->\n- [ ] #1 Example\n<!-- SECTION:NOTES:END -->\n<!-- AC:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);

    // The editor sends back the one item it shows: nothing changed, nothing written
    await writer.updateTask('TASK-9', { acceptanceCriteria: '- [ ] #1 Real' } as never, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);

    await writer.updateTask(
      'TASK-9',
      { acceptanceCriteria: '- [x] #1 Real\n- [ ] #2 Added' } as never,
      parser
    );
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [x] #1 Real\n\nExample notes:\n\n<!-- SECTION:NOTES:BEGIN -->\n- [ ] #1 Example\n<!-- SECTION:NOTES:END -->\n\n- [ ] #2 Added\n<!-- AC:END -->\n'
    );
  });

  it('keeps an indented marker example at the start of a section an example when saved', async () => {
    const content = `${FRONTMATTER}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n    <!-- SECTION:DESCRIPTION:BEGIN -->\n    quoted\n    <!-- SECTION:DESCRIPTION:END -->\n<!-- SECTION:DESCRIPTION:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);
    const task = await parser.getTask('TASK-9');
    expect(task?.description?.startsWith('    <!-- SECTION:DESCRIPTION:BEGIN -->')).toBe(true);

    await writer.updateTask('TASK-9', { description: task?.description }, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('refuses to wrap a checklist whose kept text has its own marker line', async () => {
    const content = `${FRONTMATTER}\n## Acceptance Criteria\n\n\`\`\`\n<!-- AC:END -->\n\`\`\`\n\n- [ ] #1 One\n\n## Final Summary\n\nDone.\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);
    // Upstream pairs markers in code fences too, so the stray END makes them ambiguous: no
    // items are shown (parseChecklist), none toggles, and an edit is refused
    expect((await parser.getTask('TASK-9'))?.acceptanceCriteria).toEqual([]);
    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
    // Saving the items shown (none) changes nothing, so it is not refused
    await writer.updateTask('TASK-9', { acceptanceCriteria: '' } as never, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);

    await expect(
      writer.updateTask('TASK-9', { acceptanceCriteria: '- [x] #1 One' } as never, parser)
    ).rejects.toThrow('Malformed Acceptance Criteria markers: found <!-- AC:END --> without');
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('keeps a # heading title that a section edit puts inside markers', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      '---\nid: TASK-9\nstatus: To Do\n---\n\n## Description\n\n# Inner title\n\nBody.\n'
    );
    const before = await parser.getTask('TASK-9');
    expect(before?.title).toBe('Inner title');

    await writer.updateTask('TASK-9', { description: '# Inner title\n\nBody, edited.' }, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toContain('\ntitle: Inner title\n');
    expect((await parser.getTask('TASK-9'))?.title).toBe('Inner title');
  });

  it('toggles a marked checklist when the YAML holds a fence-shaped line it cannot rewrite', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      '---\nid: TASK-9\ntitle: Sections\nstatus: To Do\ncustom: !!set {a: null}\nnote: |\n  ~~~md\n  text\n---\n\n## Acceptance Criteria\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n'
    );
    expect((await parser.getTask('TASK-9'))?.acceptanceCriteria.map((i) => i.checked)).toEqual([
      false,
    ]);

    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toContain('- [x] #1 One');
  });

  it('keeps a later section when a description edit has marker examples in both', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n\`\`\`\n<!-- AC:BEGIN -->\n\`\`\`\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n\`\`\`\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n\`\`\`\n`
    );

    await writer.updateTask('TASK-9', { description: 'Replaced.' }, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toContain(
      '<!-- SECTION:DESCRIPTION:BEGIN -->\nReplaced.\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n```\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n```\n'
    );
    expect((await parser.getTask('TASK-9'))?.implementationNotes).toBe(
      '```\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n```'
    );
  });

  it('refuses a description holding its own END line, even inside another block', async () => {
    const content = `${FRONTMATTER}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nOld.\n<!-- SECTION:DESCRIPTION:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);

    await expect(
      writer.updateTask(
        'TASK-9',
        {
          description: 'New.\n<!-- AC:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n<!-- AC:END -->',
        },
        parser
      )
    ).rejects.toThrow('reserved marker line "<!-- SECTION:DESCRIPTION:END -->"');
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('treats repeated checklist BEGIN markers as ambiguous, as upstream does', async () => {
    const content = `${FRONTMATTER}\n## Acceptance Criteria\n\n<!-- AC:BEGIN -->\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n\n## Implementation Notes\n\n- [ ] #1 Note\n<!-- AC:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);
    const body = content.slice(FRONTMATTER.length);
    expect(scanSections(body).map((s) => [s.key, !!s.marked])).toEqual([
      ['acceptanceCriteria', false],
      ['implementationNotes', false],
    ]);

    await expect(
      writer.updateTask('TASK-9', { acceptanceCriteria: '- [x] #1 One' } as never, parser)
    ).rejects.toThrow('Malformed Acceptance Criteria markers: found a second <!-- AC:BEGIN -->');
    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toContain('- [ ] #1 Note');
  });

  it('refuses to add the first checklist while a stray checklist marker is in the body', async () => {
    const content = `${FRONTMATTER}\n## Description\n\nExample:\n\n\`\`\`\n<!-- AC:END -->\n\`\`\`\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);

    await expect(
      writer.updateTask('TASK-9', { acceptanceCriteria: '- [ ] #1 One' } as never, parser)
    ).rejects.toThrow(
      'Malformed Acceptance Criteria markers: found <!-- AC:END --> without a preceding <!-- AC:BEGIN -->.'
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('reads a CRLF legacy section without a leading blank line', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Description\n\nHello\n`.replace(/\n/g, '\r\n')
    );
    expect((await parser.getTask('TASK-9'))?.description).toBe('Hello');
  });

  it('neither reads nor replaces a heading that only contains a section name', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Project description\n\nBackground.\n\n## Summary of risks\n\nRisky.\n`
    );
    const before = await parser.getTask('TASK-9');
    expect(before?.description).toBeUndefined();
    expect(before?.finalSummary).toBeUndefined();

    await writer.updateTask('TASK-9', { description: 'New.', finalSummary: 'Done.' }, parser);

    const written = body(fs.readFileSync(filePath, 'utf-8'));
    expect(written).toContain('## Project description\n\nBackground.\n');
    expect(written).toContain('## Summary of risks\n\nRisky.\n');
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe('New.');
    expect(task?.finalSummary).toBe('Done.');
  });

  it('keeps a ## line inside a list item in the section that holds the list', async () => {
    const legacy =
      '\n## Description\n\nSteps:\n\n- Write the plan\n  ## Notes\n  inside the list item\n\n## Final Summary\n\nDone.\n';
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${legacy}`);
    const before = await parser.getTask('TASK-9');
    expect(before?.description).toContain('## Notes\n  inside the list item');
    expect(before?.implementationNotes).toBeUndefined();

    await writer.updateTask('TASK-9', { implementationNotes: 'Real notes.' }, parser);

    const written = body(fs.readFileSync(filePath, 'utf-8'));
    expect(written).toContain('- Write the plan\n  ## Notes\n  inside the list item\n');
    expect(written).toContain(
      '## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nReal notes.\n<!-- SECTION:NOTES:END -->\n\n## Final Summary'
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationNotes).toBe('Real notes.');
    expect(task?.description).toContain('inside the list item');
  });

  it('reads and replaces the whole of a section with nested markers of its family', async () => {
    const nested =
      '\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nOuter.\n<!-- SECTION:NOTES:BEGIN -->\nInner.\n<!-- SECTION:NOTES:END -->\nAfter inner.\n<!-- SECTION:NOTES:END -->\n\n## Final Summary\n\n<!-- SECTION:FINAL_SUMMARY:BEGIN -->\nDone.\n<!-- SECTION:FINAL_SUMMARY:END -->\n';
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${nested}`);
    const before = await parser.getTask('TASK-9');
    expect(before?.implementationNotes).toContain('After inner.');
    expect(before?.finalSummary).toBe('Done.');

    await writer.updateTask('TASK-9', { implementationNotes: 'Clean.' }, parser);

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nClean.\n<!-- SECTION:NOTES:END -->\n\n## Final Summary\n\n<!-- SECTION:FINAL_SUMMARY:BEGIN -->\nDone.\n<!-- SECTION:FINAL_SUMMARY:END -->\n'
    );
  });

  it('reads and replaces the whole of a decision section with nested markers', async () => {
    const decision =
      "---\nid: decision-3\ntitle: Nested\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nOuter.\n<!-- SECTION:CONTEXT:BEGIN -->\nInner.\n<!-- SECTION:CONTEXT:END -->\nAfter inner.\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n\n<!-- SECTION:DECISION:BEGIN -->\nKept.\n<!-- SECTION:DECISION:END -->\n";
    const filePath = writeFile('decisions/decision-3 - Nested.md', decision);
    const before = await parser.getDecision('DECISION-3');
    expect(before?.context).toContain('After inner.');
    expect(before?.decision).toBe('Kept.');

    await writer.updateDecision('DECISION-3', { context: 'Clean.' }, parser);

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nClean.\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n\n<!-- SECTION:DECISION:BEGIN -->\nKept.\n<!-- SECTION:DECISION:END -->\n'
    );
  });

  it('shows an HTML comment line in a marked section, so an edit never drops it unseen', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\n<!-- reviewer: check perf -->\nNotes.\n<!-- SECTION:NOTES:END -->\n`
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationNotes).toBe('<!-- reviewer: check perf -->\nNotes.');
  });

  it('refuses to rewrite an unmarked section holding a real ## heading, as upstream does', async () => {
    const legacy =
      '\n## Description\n\nIntro.\n\n## Background\n\nHistory.\n\n## Final Summary\n\nDone.\n';
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${legacy}`);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect((await parser.getTask('TASK-9'))?.description).toBe(
      'Intro.\n\n## Background\n\nHistory.'
    );

    await expect(writer.updateTask('TASK-9', { description: 'Replaced.' }, parser)).rejects.toThrow(
      'Cannot replace Description without section markers: "## Background" may be a separate section. Ask the user to put <!-- SECTION:DESCRIPTION:BEGIN --> after "## Description" and <!-- SECTION:DESCRIPTION:END --> after the intended body in the Markdown file, then retry.'
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('keeps an unmarked section unmarked when the new text keeps its old text', async () => {
    const legacy =
      '\n## Description\n\nIntro.\n\n## Background\n\nHistory.\n\n## Final Summary\n\nDone.\n';
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${legacy}`);

    await writer.updateTask(
      'TASK-9',
      { description: 'Intro.\n\n\n## Background\n\nHistory.\n\nMore.' },
      parser
    );

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Description\n\nIntro.\n\n\n## Background\n\nHistory.\n\nMore.\n\n## Final Summary\n\nDone.\n'
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe('Intro.\n\n\n## Background\n\nHistory.\n\nMore.');
    expect(task?.finalSummary).toBe('Done.');
  });

  it("checks an editing session's saves against the text it started from, not its autosaves", async () => {
    // The editor autosaves while typing; every save carries the text the session started from
    // and what the session last wrote
    const legacy =
      '\n## Description\n\nIntro.\n\n## Background\n\nHistory.\n\n## Final Summary\n\nDone.\n';
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${legacy}`);
    const base = (await parser.getTask('TASK-9'))?.description ?? '';
    let written: string | undefined;
    const save = async (description: string) => {
      await writer.updateTask('TASK-9', { description }, parser, undefined, {
        editSessions: { description: { base, written } },
      });
      written = description;
    };
    // The append ends in a newline: the kept text is trimmed, as upstream trims it
    await save(`${base}\n\nMore.\n`);
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      legacy.replace('History.\n', 'History.\n\nMore.\n')
    );

    // Without the session, a save of shorter text drops text after the heading: refused
    await expect(
      writer.updateTask('TASK-9', { description: `${base}\n\nMore` }, parser)
    ).rejects.toThrow('Cannot replace Description without section markers');
    // A typo fix after an autosave keeps the base
    await save(`${base}\n\nMore`);
    expect((await parser.getTask('TASK-9'))?.description).toBe(`${base}\n\nMore`);
    // Escape sends the base back
    await save(base);

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(legacy);
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe(base);
    expect(task?.finalSummary).toBe('Done.');
  });

  it('checks a session save as upstream does once someone else changed the section', async () => {
    const legacy =
      '\n## Implementation Plan\n\nSteps.\n\n## Background\n\nHistory.\n\n## Final Summary\n\nDone.\n';
    const base = 'Steps.\n\n## Background\n\nHistory.';
    // Another editor appended to the section after the session's last write
    const appended = legacy.replace('History.\n', 'History.\n\n## External\n\nTheirs.\n');
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${appended}`);
    for (const [implementationPlan, written] of [
      // Escape, or a save of the session's own text, would drop the append
      [base, undefined],
      [`${base}\n\nMine.`, `${base}\n\nMine`],
      // A save that drops text from the session's base
      ['Steps.', undefined],
    ]) {
      await expect(
        writer.updateTask('TASK-9', { implementationPlan }, parser, undefined, {
          editSessions: { implementationPlan: { base, written } },
        })
      ).rejects.toThrow('Cannot replace Implementation Plan without section markers');
    }
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(`${FRONTMATTER}${appended}`);
  });

  it('marks an empty section before adding one after it, so the new one is not taken in', async () => {
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}\n## Description\n`);
    await writer.updateTask('TASK-9', { implementationNotes: 'Notes.' }, parser);
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nNotes.\n<!-- SECTION:NOTES:END -->\n'
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationNotes).toBe('Notes.');
    expect(task?.description).toBeUndefined();

    writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}\n## Implementation Plan\n`);
    await writer.updateTask('TASK-9', { acceptanceCriteria: '- [ ] #1 One' } as never, parser);
    const withList = await parser.getTask('TASK-9');
    expect(withList?.implementationPlan).toBeUndefined();
    expect(withList?.acceptanceCriteria.map((item) => item.text)).toEqual(['One']);
  });

  it('drops a repeated empty heading rather than mark it over the section shown', async () => {
    const legacy = `${FRONTMATTER}\n## Description\n\nOriginal\n\n## Implementation Notes\n\nNotes.\n\n## Description\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', legacy);
    await writer.updateTask('TASK-9', { acceptanceCriteria: '- [ ] #1 One' } as never, parser);
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Description\n\nOriginal\n\n## Implementation Notes\n\nNotes.\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n'
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe('Original');
    expect(task?.implementationNotes).toBe('Notes.');
    expect(task?.acceptanceCriteria.map((item) => item.text)).toEqual(['One']);

    writeFile('tasks/task-9 - Sections.md', legacy);
    await writer.updateTask('TASK-9', { finalSummary: 'Done.' }, parser);
    const summed = await parser.getTask('TASK-9');
    expect(summed?.description).toBe('Original');
    expect(summed?.finalSummary).toBe('Done.');
  });

  it('keeps a heading an empty section took in when it adds a section after it', async () => {
    const swallowed = `${FRONTMATTER}\n## Description\n\n## Implementation Plan\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', swallowed);
    await writer.updateTask('TASK-9', { acceptanceCriteria: '- [ ] #1 One' } as never, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toContain('\n## Implementation Plan\n');
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe('## Implementation Plan');
    expect(task?.acceptanceCriteria.map((item) => item.text)).toEqual(['One']);

    writeFile('tasks/task-9 - Sections.md', swallowed);
    await writer.updateTask('TASK-9', { implementationNotes: 'Notes.' }, parser);
    const noted = await parser.getTask('TASK-9');
    expect(noted?.description).toBe('## Implementation Plan');
    expect(noted?.implementationNotes).toBe('Notes.');
  });

  it('decides from the whole body which empty heading to mark before adding a section', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Description\n\n## Final Summary\n\nSummary.\n\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nReal\n<!-- SECTION:DESCRIPTION:END -->\n`
    );
    await writer.updateTask('TASK-9', { implementationNotes: 'Notes.' }, parser);
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe('Real');
    expect(task?.finalSummary).toBe('Summary.');
    expect(task?.implementationNotes).toBe('Notes.');
  });

  it('refuses an edit after which a section would read back differently', async () => {
    const repeated = `${FRONTMATTER}\n## Description\n\nOriginal\n\n## Implementation Plan\n\n## Description\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', repeated);
    // The repeated Description, the Plan's text, would take in the added Notes
    await expect(
      writer.updateTask('TASK-9', { implementationNotes: 'Notes.' }, parser)
    ).rejects.toThrow('Cannot save: Implementation Notes would read back differently.');
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(repeated);

    // Kept unmarked (it holds a real heading), the appended known title would end it
    const legacy = `${FRONTMATTER}\n## Description\n\nIntro\n\n## Background\n\nMore\n`;
    writeFile('tasks/task-9 - Sections.md', legacy);
    await expect(
      writer.updateTask(
        'TASK-9',
        { description: 'Intro\n\n## Background\n\nMore\n\n## Notes\n\nAppended' },
        parser
      )
    ).rejects.toThrow('Cannot save: Description would read back differently.');
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(legacy);
  });

  it('lets a checklist an empty section took in be edited, as a toggle can', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Description\n\n## Acceptance Criteria\n\n- [ ] #1 One\n`
    );
    await writer.updateTask('TASK-9', { acceptanceCriteria: '- [x] #1 One' } as never, parser);
    const task = await parser.getTask('TASK-9');
    expect(task?.acceptanceCriteria.map((item) => item.checked)).toEqual([true]);
    expect(task?.description).toContain('- [x] #1 One');
  });

  it('refuses kept text that would make an unsent checklist ambiguous', async () => {
    const legacy = `${FRONTMATTER}\n## Description\n\nIntro\n\n## Background\n\nMore\n\n## Acceptance Criteria\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', legacy);
    await expect(
      writer.updateTask(
        'TASK-9',
        { description: 'Intro\n\n## Background\n\nMore\n\n```\n<!-- AC:BEGIN -->\n```' },
        parser
      )
    ).rejects.toThrow('Cannot save: Acceptance Criteria would read back differently.');
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(legacy);
  });

  it('does not let an unchanged checklist sent along excuse hiding text', async () => {
    const legacy = `${FRONTMATTER}\n## Description\n\n## Acceptance Criteria\n\n- [ ] #1 One\n\n## Extra\n\nDetails\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', legacy);
    await expect(
      writer.updateTask(
        'TASK-9',
        // The editor numbers the item shown as `#1 One` (unmarked: the #N is text)
        { implementationPlan: 'Plan.', acceptanceCriteria: '- [ ] #1 #1 One' } as never,
        parser
      )
    ).rejects.toThrow('Cannot save: Description would read back differently.');
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(legacy);
  });

  it('refuses an edit after which the comments shown would change', async () => {
    const legacy = `${FRONTMATTER}\n## Description\n\n## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @alice\ncreated: 2026-11-21T09:00:00Z\n\n---\n\nHello\n\n---\n<!-- COMMENTS:END -->\n\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nReal\n<!-- SECTION:DESCRIPTION:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', legacy);
    expect((await parser.getTask('TASK-9'))?.comments?.map((c) => c.body)).toEqual(['Hello']);
    await expect(writer.updateTask('TASK-9', { finalSummary: 'Done.' }, parser)).rejects.toThrow(
      'Cannot save: Comments would read back differently.'
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(legacy);
  });

  it('does not count indenting a heading into code as keeping the old text', async () => {
    const legacy = `${FRONTMATTER}\n## Description\n\n## Background\n\nDetails\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', legacy);
    await expect(
      writer.updateTask('TASK-9', { description: '    ## Background\n\nDetails' }, parser)
    ).rejects.toThrow('Cannot replace Description without section markers');
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(legacy);
  });

  it('refuses to replace a section whose heading follows a blank line and a byte order mark', async () => {
    const legacy = `${FRONTMATTER}\n## Description\n\n\uFEFF## Background\nDetails\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', legacy);
    await expect(writer.updateTask('TASK-9', { description: 'New' }, parser)).rejects.toThrow(
      'Cannot replace Description without section markers'
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(legacy);
  });

  it('keeps the indentation of the line after a section it adds a section after', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Acceptance Criteria\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n    <!-- AC:END -->\n`
    );
    await writer.updateTask('TASK-9', { implementationPlan: 'Plan.' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toContain(
      '<!-- SECTION:PLAN:END -->\n\n    <!-- AC:END -->\n'
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.acceptanceCriteria.map((item) => item.text)).toEqual(['One']);
    expect(task?.implementationPlan).toBe('Plan.');
  });

  it('reads marked comments after an empty Comments heading, as upstream parseComments does', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Comments\n\n## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @alice\ncreated: 2026-11-21T09:00:00Z\n\n---\n\nHello\n\n---\n<!-- COMMENTS:END -->\n`
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.comments?.map((comment) => comment.body)).toEqual(['Hello']);
  });

  it('skips a Comments heading inside a text section, as upstream parseComments does', async () => {
    const comment = (text: string) =>
      `<!-- COMMENTS:BEGIN -->\nauthor: @alice\ncreated: 2026-11-21T09:00:00Z\n\n---\n\n${text}\n\n---\n<!-- COMMENTS:END -->`;
    writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Implementation Notes\n\nExample:\n\n\`\`\`md\n## Description\n\n## Comments\n\n${comment('Example')}\n\`\`\`\n\n## Comments\n\n${comment('Real')}\n`
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.comments?.map((c) => c.body)).toEqual(['Real']);
  });

  it('sees a heading after a byte order mark, as mdast does', () => {
    // So the edit is refused. The quoted text is sliced with mdast's offsets, which skip the
    // mark, as upstream slices it (one character off)
    expect(legacySectionHeading('\uFEFF## Background\nDetails')).toBeDefined();
  });

  it('keeps a code fence open around a quoted checklist block when finding the title', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      '---\nid: TASK-9\nstatus: To Do\n---\n\n```md\n<!-- AC:BEGIN -->\n- [ ] #1 X\n<!-- AC:END -->\n# Example\n```\n\n# Actual\n'
    );
    expect((await parser.getTask('TASK-9'))?.title).toBe('Actual');
  });

  it('keeps the blank line before the next section when it adds markers', async () => {
    const legacy = '\n## Description\n\nOld.\n\n## Final Summary\n\nDone.\n';
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${legacy}`);
    await writer.updateTask('TASK-9', { description: 'New.' }, parser);
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nNew.\n<!-- SECTION:DESCRIPTION:END -->\n\n## Final Summary\n\nDone.\n'
    );
  });

  it('refuses over a setext heading, but adds markers over a ## line in a code fence', async () => {
    const setext = '\n## Implementation Plan\n\nSteps\n---\n\nOne.\n';
    writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${setext}`);
    await expect(
      writer.updateTask('TASK-9', { implementationPlan: 'Other.' }, parser)
    ).rejects.toThrow('Cannot replace Implementation Plan without section markers: "Steps"');

    const fenced = '\n## Implementation Plan\n\n```md\n## Example\n```\n';
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${fenced}`);
    await writer.updateTask('TASK-9', { implementationPlan: 'Other.' }, parser);
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Implementation Plan\n\n<!-- SECTION:PLAN:BEGIN -->\nOther.\n<!-- SECTION:PLAN:END -->\n'
    );
  });

  it('leaves the file byte-for-byte when saved with the text it shows', async () => {
    const tricky = `${FRONTMATTER}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nSteps:\n\n- one\n  ## Notes\n  in the list\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Plan\n\nLegacy plan.\n\n\`\`\`md\n## Final Summary\n\`\`\`\n\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nOuter.\n<!-- SECTION:NOTES:BEGIN -->\nInner.\n<!-- SECTION:NOTES:END -->\n<!-- SECTION:NOTES:END -->\n\n${COMMENT_QUOTING_MARKERS}\n## Final Summary\n\n<!-- SECTION:FINAL_SUMMARY:BEGIN -->\nDone.\n<!-- SECTION:FINAL_SUMMARY:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', tricky);
    const task = await parser.getTask('TASK-9');
    // Upstream ends the legacy plan at the fenced `## Final Summary`
    expect(task?.implementationPlan).toBe('Legacy plan.\n\n```md');
    expect(task?.finalSummary).toBe('Done.');

    await writer.updateTask(
      'TASK-9',
      {
        description: task?.description,
        implementationPlan: task?.implementationPlan,
        implementationNotes: task?.implementationNotes,
        finalSummary: task?.finalSummary,
      },
      parser
    );

    expect(fs.readFileSync(filePath, 'utf-8')).toBe(tricky);
  });
});
