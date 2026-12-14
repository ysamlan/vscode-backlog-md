/**
 * TASK-182: the e2e/CDP test workspace holds decisions and a document, so F5 runs, CDP tests and
 * screenshots exercise the Decisions and Docs views. decision-1 and doc-1 were written by upstream
 * Backlog.md v1.57.4's CLI; decision-2 by v1.55.3's (no section markers, no Alternatives), with
 * its sections filled in by hand. Expected values are upstream v1.57.4's `getDecisionSections`
 * and `updateDecisionSections` output for these files.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';

const FIXTURE_BACKLOG = path.join(__dirname, '../e2e/fixtures/test-workspace/backlog');

describe('test workspace fixture', () => {
  let copy: string | undefined;

  afterEach(() => {
    if (copy) fs.rmSync(copy, { recursive: true, force: true });
    copy = undefined;
  });

  it('reads every section of both decisions, as upstream', async () => {
    const decisions = await new BacklogParser(FIXTURE_BACKLOG).getDecisions();
    const byId = Object.fromEntries(decisions.map((d) => [d.id, d]));

    expect(byId['DECISION-1']).toMatchObject({
      title: 'Use PostgreSQL for the primary database',
      status: 'accepted',
      context:
        'The app stores users, sessions and tasks, and needs transactions across them. The current database layer (TASK-6) mixes SQLite in development with ad-hoc JSON files.',
      decision:
        'Use PostgreSQL 16 in every environment, accessed through the refactored database layer.',
      consequences:
        '- One engine in development, CI and production\n- Migrations run in the CI/CD pipeline (TASK-7)\n- Developers need Docker, or a local PostgreSQL, to run the app',
      alternatives:
        '- **SQLite everywhere**: simplest, but no concurrent writers\n- **MySQL**: no advantage for this team',
    });
    expect(byId['DECISION-2']).toMatchObject({
      title: 'Use JWT access tokens for sessions',
      status: 'proposed',
      context:
        'User authentication (TASK-2) needs sessions that survive a page reload (TASK-2.3) and work across API instances.',
      decision: 'Issue short-lived JWT access tokens with a refresh token in an HTTP-only cookie.',
      consequences:
        '- No server-side session store for access tokens\n- Revoking a session waits for the access token to expire',
    });
    expect(byId['DECISION-2'].alternatives).toBeUndefined();
  });

  it('reads the document', async () => {
    const [doc] = await new BacklogParser(FIXTURE_BACKLOG).getDocuments();
    expect(doc).toMatchObject({
      id: 'DOC-1',
      title: 'Architecture Overview',
      type: 'guide',
      tags: ['architecture', 'backend'],
    });
    expect(doc.content).toContain('```mermaid\nflowchart LR');
  });

  it('wraps the unmarked decision in markers on its first edit, as upstream', async () => {
    copy = fs.mkdtempSync(path.join(os.tmpdir(), 'fixture-backlog-'));
    fs.cpSync(FIXTURE_BACKLOG, copy, { recursive: true });
    const parser = new BacklogParser(copy);
    const decision = (await parser.getDecisions()).find((d) => d.id === 'DECISION-2')!;

    await new BacklogWriter().updateDecision(
      decision.id,
      { alternatives: 'Server-side sessions in PostgreSQL.' },
      parser
    );

    const written = fs.readFileSync(decision.filePath, 'utf-8');
    expect(written.slice(written.indexOf('\n---\n', 4) + 5)).toBe(
      '## Context\n<!-- SECTION:CONTEXT:BEGIN -->\n\nUser authentication (TASK-2) needs sessions that survive a page reload (TASK-2.3) and work across API instances.\n\n<!-- SECTION:CONTEXT:END -->\n## Decision\n<!-- SECTION:DECISION:BEGIN -->\n\nIssue short-lived JWT access tokens with a refresh token in an HTTP-only cookie.\n\n<!-- SECTION:DECISION:END -->\n## Consequences\n<!-- SECTION:CONSEQUENCES:BEGIN -->\n\n- No server-side session store for access tokens\n- Revoking a session waits for the access token to expire\n<!-- SECTION:CONSEQUENCES:END -->\n\n## Alternatives\n\n<!-- SECTION:ALTERNATIVES:BEGIN -->\nServer-side sessions in PostgreSQL.\n<!-- SECTION:ALTERNATIVES:END -->\n\n'
    );
    const reread = await new BacklogParser(copy).getDecision(decision.id);
    expect(reread?.alternatives).toBe('Server-side sessions in PostgreSQL.');
  });
});
