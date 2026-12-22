import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BacklogWriter,
  computeContentHash,
  FileConflictError,
  detectCRLF,
  normalizeToLF,
  restoreLineEndings,
} from '../../core/BacklogWriter';
import { BacklogParser } from '../../core/BacklogParser';
import { ProjectFormat } from '../../core/projectFormat';
import * as fs from 'fs';
import * as yaml from 'js-yaml';

vi.mock('fs', async () => {
  const actual = await vi.importActual<typeof import('fs')>('fs');
  return {
    ...actual,
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    readdirSync: vi.fn(() => []),
    statSync: vi.fn().mockReturnValue({ mtimeMs: 1000 }),
    mkdirSync: vi.fn(),
    renameSync: vi.fn(),
    unlinkSync: vi.fn(),
  };
});

// Directories exist but the move destination file does not (moves refuse to overwrite)
// Helper: every path exists except task files under tasks/ (the promote destination)
function mockNoTaskFileExists() {
  vi.mocked(fs.existsSync).mockImplementation(
    (p) => !/[\\/]tasks[\\/][^\\/]+\.md$/.test(String(p))
  );
}

function mockDirectoriesOnlyExist() {
  vi.mocked(fs.existsSync).mockImplementation((p) => !String(p).endsWith('.md'));
}

// Helper to mock readdirSync with string array (simulating withFileTypes: false)
function mockReaddirSync(files: string[]) {
  vi.mocked(fs.readdirSync).mockReturnValue(files as unknown as ReturnType<typeof fs.readdirSync>);
}

describe('BacklogWriter', () => {
  let writer: BacklogWriter;
  let mockParser: BacklogParser;

  beforeEach(() => {
    // These 1.x fixtures mock all reads as a single Markdown file, including config reads.
    // projectFormat.test.ts exercises the writer with real mixed-version directories.
    vi.spyOn(ProjectFormat.prototype, 'resolve').mockReturnValue('1.x');
    writer = new BacklogWriter();
    mockParser = new BacklogParser('/fake/backlog');
    vi.mocked(fs.existsSync).mockReturnValue(true);
    mockReaddirSync([]);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('updateTaskStatus', () => {
    it('should update status in YAML frontmatter', async () => {
      const originalContent = `---
id: TASK-1
title: Test Task
status: To Do
priority: high
---

## Description
Test description
`;
      vi.mocked(fs.readFileSync).mockReturnValue(originalContent);
      mockReaddirSync(['task-1 - Test-Task.md']);

      await writer.updateTaskStatus('TASK-1', 'In Progress', mockParser);

      expect(fs.writeFileSync).toHaveBeenCalled();
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;

      // Parse the written YAML to verify
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      expect(match).toBeTruthy();
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.status).toBe('In Progress');
    });

    it('should update status for all status types', async () => {
      const testCases = [
        { status: 'To Do' as const },
        { status: 'In Progress' as const },
        { status: 'Done' as const },
        { status: 'Draft' as const },
      ];

      for (const { status } of testCases) {
        vi.mocked(fs.writeFileSync).mockClear();

        const content = `---
id: TASK-1
title: Test
status: To Do
---
`;
        vi.mocked(fs.readFileSync).mockReturnValue(content);
        mockReaddirSync(['task-1.md']);

        await writer.updateTaskStatus('TASK-1', status, mockParser);

        const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
        const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
        const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
        expect(frontmatter.status).toBe(status);
      }
    });
  });

  describe('toggleChecklistItem', () => {
    it('should toggle unchecked item to checked', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
- [ ] #1 First item
- [ ] #2 Second item
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [x] #1 First item');
      expect(writtenContent).toContain('- [ ] #2 Second item');
    });

    it('should toggle checked item to unchecked', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
- [x] #1 First item
- [ ] #2 Second item
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [ ] #1 First item');
    });

    it('toggles only the targeted list when AC and DoD share an item number', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 AC first
- [ ] #2 AC second
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 DoD first
<!-- DOD:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [x] #1 AC first');
      expect(writtenContent).toContain('- [ ] #1 DoD first');
    });

    it('toggles the DoD item without affecting the AC item of the same number', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 AC first
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 DoD first
- [ ] #2 DoD second
<!-- DOD:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'definitionOfDone', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [ ] #1 AC first');
      expect(writtenContent).toContain('- [x] #1 DoD first');
    });

    it('scopes the toggle by section for legacy files without AC/DoD markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
- [ ] #1 AC first

## Definition of Done
- [ ] #1 DoD first
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [x] #1 AC first');
      expect(writtenContent).toContain('- [ ] #1 DoD first');
    });
  });

  describe('updateTask', () => {
    it('should update priority', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
priority: low
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { priority: 'high' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.priority).toBe('high');
    });

    it('should update title', async () => {
      const content = `---
id: TASK-1
title: Old Title
status: To Do
---

# TASK-1 - Old Title
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { title: 'New Title' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.title).toBe('New Title');
    });

    it('should update labels array', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
labels: []
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { labels: ['bug', 'urgent'] }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.labels).toEqual(['bug', 'urgent']);
    });

    it('should update dependencies array', async () => {
      const content = `---
id: TASK-2
title: Test
status: To Do
dependencies: []
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-2.md']);

      await writer.updateTask('TASK-2', { dependencies: ['TASK-1', 'TASK-3'] }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.dependencies).toEqual(['TASK-1', 'TASK-3']);
    });

    it('should preserve body content', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description
Important description text

## Acceptance Criteria
- [ ] #1 First criterion
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('## Description');
      expect(writtenContent).toContain('Important description text');
      expect(writtenContent).toContain('## Acceptance Criteria');
      expect(writtenContent).toContain('- [ ] #1 First criterion');
    });

    it('should update description with markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Old description
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
- [ ] #1 First criterion
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { description: 'New description text' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- SECTION:DESCRIPTION:BEGIN -->');
      expect(writtenContent).toContain('New description text');
      expect(writtenContent).toContain('<!-- SECTION:DESCRIPTION:END -->');
      expect(writtenContent).not.toContain('Old description');
      expect(writtenContent).toContain('## Acceptance Criteria');
    });
  });

  describe('createTask', () => {
    it('should create a new task file with auto-generated ID', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync(['task-1.md', 'task-5.md', 'task-3.md']);

      const result = await writer.createTask('/fake/backlog', {
        title: 'New Feature',
      });

      expect(result.id).toBe('TASK-6'); // Next after highest ID (5)
      expect(result.filePath).toContain('task-6 - New-Feature.md');
      expect(fs.writeFileSync).toHaveBeenCalled();

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      expect(match).toBeTruthy();
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.id).toBe('TASK-6');
      expect(frontmatter.title).toBe('New Feature');
      expect(frontmatter.status).toBe('To Do');
    });

    it('should create task with all optional fields', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      await writer.createTask('/fake/backlog', {
        title: 'Full Task',
        description: 'Task description',
        status: 'In Progress',
        priority: 'high',
        labels: ['bug', 'urgent'],
        milestone: 'v1.0',
      });

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.status).toBe('In Progress');
      expect(frontmatter.priority).toBe('high');
      expect(frontmatter.labels).toEqual(['bug', 'urgent']);
      expect(frontmatter.milestone).toBe('v1.0');
      expect(writtenContent).toContain('Task description');
    });

    it('should create tasks directory if it does not exist', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      mockReaddirSync([]);

      await writer.createTask('/fake/backlog', { title: 'Test' });

      expect(fs.mkdirSync).toHaveBeenCalledWith(
        expect.stringContaining('tasks'),
        expect.objectContaining({ recursive: true })
      );
    });

    it('should sanitize special characters in filename', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createTask('/fake/backlog', {
        title: 'Fix: bug #123 (urgent!)',
      });

      expect(result.filePath).toContain('task-1 - Fix-bug-123-urgent.md');
    });

    it('should handle task ID generation with gaps', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      // Files with gaps: 1, 3, 5, 10 - should create task-11
      mockReaddirSync(['task-1.md', 'task-3.md', 'task-5.md', 'task-10.md']);

      const result = await writer.createTask('/fake/backlog', {
        title: 'Gap Test',
      });

      expect(result.id).toBe('TASK-11');
    });

    it('should handle empty tasks directory', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createTask('/fake/backlog', {
        title: 'First Task',
      });

      expect(result.id).toBe('TASK-1');
    });

    it('should handle title with only special characters', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createTask('/fake/backlog', {
        title: '!@#$%^&*()',
      });

      // Should still create a file with sanitized (possibly empty) title portion
      expect(result.filePath).toContain('task-1');
    });

    it('should handle title with unicode characters', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      await writer.createTask('/fake/backlog', {
        title: '🚀 Feature with émojis and café',
      });

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      // Mirrors upstream canonical serialization: js-yaml escapes astral-plane
      // codepoints when dumped; YAML parsers decode them back to the original.
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      expect(match).toBeTruthy();
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.title).toBe('🚀 Feature with émojis and café');
    });

    it('should handle very long title by truncating filename', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const longTitle = 'A'.repeat(200);
      const result = await writer.createTask('/fake/backlog', {
        title: longTitle,
      });

      // Filename should be truncated but full title preserved in content
      expect(result.filePath.length).toBeLessThan(200);
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain(longTitle);
    });

    it('should use default TASK prefix when no parser provided', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createTask('/fake/backlog', {
        title: 'Test Task',
      });

      expect(result.id).toBe('TASK-1');
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('id: TASK-1');
    });

    it('should use custom task_prefix from config when parser provided', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      // Create a mock parser with custom config
      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ task_prefix: 'ISSUE' }),
      } as unknown as BacklogParser;

      const result = await writer.createTask(
        '/fake/backlog',
        { title: 'Test Issue' },
        mockParserWithConfig
      );

      expect(result.id).toBe('ISSUE-1');
      expect(result.filePath).toContain('issue-1 - Test-Issue.md');
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('id: ISSUE-1');
    });

    it('should return uppercase ID regardless of config prefix case', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ task_prefix: 'task' }),
      } as unknown as BacklogParser;

      const result = await writer.createTask(
        '/fake/backlog',
        { title: 'Test Task' },
        mockParserWithConfig
      );

      expect(result.id).toBe('TASK-1');
      expect(result.filePath).toContain('task-1 - Test-Task.md');
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('id: TASK-1');
    });

    it('should fallback to TASK prefix when config has no task_prefix', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      // Create a mock parser with config that lacks task_prefix
      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ project_name: 'My Project' }),
      } as unknown as BacklogParser;

      const result = await writer.createTask(
        '/fake/backlog',
        { title: 'Test Task' },
        mockParserWithConfig
      );

      expect(result.id).toBe('TASK-1');
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('id: TASK-1');
    });
  });

  describe('createTask with zero_padded_ids', () => {
    it('should zero-pad task ID when zero_padded_ids is 3', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ zero_padded_ids: 3 }),
      } as unknown as BacklogParser;

      const result = await writer.createTask(
        '/fake/backlog',
        { title: 'Padded Task' },
        mockParserWithConfig
      );

      expect(result.id).toBe('TASK-001');
      expect(result.filePath).toContain('task-001 - Padded-Task.md');
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('id: TASK-001');
    });

    it('should not pad when zero_padded_ids is undefined', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({}),
      } as unknown as BacklogParser;

      const result = await writer.createTask(
        '/fake/backlog',
        { title: 'Unpadded Task' },
        mockParserWithConfig
      );

      expect(result.id).toBe('TASK-1');
      expect(result.filePath).toContain('task-1 - Unpadded-Task.md');
    });

    it('should pad with custom width (4)', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync(['task-0009 - Existing.md']);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ zero_padded_ids: 4 }),
      } as unknown as BacklogParser;

      const result = await writer.createTask(
        '/fake/backlog',
        { title: 'Wide Pad' },
        mockParserWithConfig
      );

      expect(result.id).toBe('TASK-0010');
      expect(result.filePath).toContain('task-0010 - Wide-Pad.md');
    });

    it('should combine zero_padded_ids and custom task_prefix', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ task_prefix: 'PROJ', zero_padded_ids: 3 }),
      } as unknown as BacklogParser;

      const result = await writer.createTask(
        '/fake/backlog',
        { title: 'Project Task' },
        mockParserWithConfig
      );

      expect(result.id).toBe('PROJ-001');
      expect(result.filePath).toContain('proj-001 - Project-Task.md');
    });
  });

  describe('createTask with custom prefix file scanning', () => {
    it('should scan files with custom prefix for next ID', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync(['proj-1 - First.md', 'proj-3 - Third.md']);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ task_prefix: 'PROJ' }),
      } as unknown as BacklogParser;

      const result = await writer.createTask(
        '/fake/backlog',
        { title: 'Next Project' },
        mockParserWithConfig
      );

      expect(result.id).toBe('PROJ-4');
    });
  });

  describe('createSubtask with custom prefix', () => {
    it('should use prefix from parent ID in filename', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createSubtask('ISSUE-5', '/fake/backlog', mockParser);

      expect(result.id).toBe('ISSUE-5.1');
      expect(result.filePath).toContain('issue-5.1 - Untitled.md');
    });

    it('should scan with correct prefix pattern for existing subtasks', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync(['proj-3 - Parent.md', 'proj-3.1 - Sub-A.md', 'proj-3.2 - Sub-B.md']);

      const result = await writer.createSubtask('PROJ-3', '/fake/backlog', mockParser);

      expect(result.id).toBe('PROJ-3.3');
      expect(result.filePath).toContain('proj-3.3 - Untitled.md');
    });
  });

  describe('createTask with config defaults', () => {
    it('should use default_status from config when no explicit status', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ default_status: 'Backlog' }),
      } as unknown as BacklogParser;

      await writer.createTask('/fake/backlog', { title: 'Default Status' }, mockParserWithConfig);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.status).toBe('Backlog');
    });

    it('should use explicit status over config default_status', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ default_status: 'Backlog' }),
      } as unknown as BacklogParser;

      await writer.createTask(
        '/fake/backlog',
        { title: 'Explicit Status', status: 'In Progress' },
        mockParserWithConfig
      );

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.status).toBe('In Progress');
    });

    it('should apply default_assignee from config', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ default_assignee: '@dev' }),
      } as unknown as BacklogParser;

      await writer.createTask('/fake/backlog', { title: 'With Assignee' }, mockParserWithConfig);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.assignee).toEqual(['@dev']);
    });

    it('should use explicit assignee over config default_assignee', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ default_assignee: '@dev' }),
      } as unknown as BacklogParser;

      await writer.createTask(
        '/fake/backlog',
        { title: 'Custom Assignee', assignee: ['@alice'] },
        mockParserWithConfig
      );

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.assignee).toEqual(['@alice']);
    });

    it('should apply default_reporter from config', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({ default_reporter: '@pm' }),
      } as unknown as BacklogParser;

      await writer.createTask('/fake/backlog', { title: 'With Reporter' }, mockParserWithConfig);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.reporter).toBe('@pm');
    });

    it('should include DoD section when definition_of_done configured', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({
          definition_of_done: ['Tests pass', 'Code reviewed'],
        }),
      } as unknown as BacklogParser;

      await writer.createTask('/fake/backlog', { title: 'With DoD' }, mockParserWithConfig);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('## Definition of Done');
      expect(writtenContent).toContain('- [ ] #1 Tests pass');
      expect(writtenContent).toContain('- [ ] #2 Code reviewed');
    });

    it('should not include DoD section when definition_of_done not configured', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const mockParserWithConfig = {
        getConfig: vi.fn().mockResolvedValue({}),
      } as unknown as BacklogParser;

      await writer.createTask('/fake/backlog', { title: 'Without DoD' }, mockParserWithConfig);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).not.toContain('## Definition of Done');
    });
  });

  describe('promoteDraft with config defaults', () => {
    it('should use default_status from config when promoting', async () => {
      mockNoTaskFileExists();

      const mockParserWithConfig = {
        getTask: vi.fn().mockResolvedValue({
          id: 'DRAFT-1',
          title: 'My Draft',
          status: 'Draft',
          folder: 'drafts',
          filePath: '/fake/backlog/drafts/draft-1 - My-Draft.md',
          description: '',
          labels: [],
          assignee: [],
          dependencies: [],
          acceptanceCriteria: [],
          definitionOfDone: [],
        }),
        getConfig: vi.fn().mockResolvedValue({ default_status: 'Backlog' }),
        format: mockParser.format,
        getBacklogPath: () => '/fake/backlog',
        invalidateTaskCache: vi.fn(),
      } as unknown as BacklogParser;

      vi.mocked(fs.readFileSync).mockReturnValue(`---
id: DRAFT-1
title: My Draft
status: Draft
---
`);

      await writer.promoteDraft('DRAFT-1', mockParserWithConfig);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.status).toBe('Backlog');
    });
  });

  describe('Edge Cases: updateTask', () => {
    it('should throw error when task not found', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      await expect(writer.updateTask('TASK-999', { status: 'Done' }, mockParser)).rejects.toThrow(
        'Task TASK-999 not found'
      );
    });

    it('should preserve all fields when updating single field', async () => {
      const content = `---
id: TASK-1
title: Original Title
status: To Do
priority: high
labels:
  - bug
  - urgent
milestone: v1.0
assignee:
  - alice
---

## Description

Original description
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;

      expect(frontmatter.status).toBe('Done');
      expect(frontmatter.title).toBe('Original Title');
      expect(frontmatter.priority).toBe('high');
      expect(frontmatter.labels).toEqual(['bug', 'urgent']);
      expect(frontmatter.milestone).toBe('v1.0');
    });

    it('should add description markers when updating description without markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

Old description without markers

## Acceptance Criteria

- [ ] #1 Test
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { description: 'New description' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- SECTION:DESCRIPTION:BEGIN -->');
      expect(writtenContent).toContain('New description');
      expect(writtenContent).toContain('<!-- SECTION:DESCRIPTION:END -->');
    });

    it('should handle task file without frontmatter', async () => {
      const content = `# TASK-1 - No Frontmatter Task

## Description

Just a plain markdown file
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      // Parser can find task by extracting title from heading
      // The update should succeed and add frontmatter
      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      // Should write the updated content (frontmatter may be added)
      expect(fs.writeFileSync).toHaveBeenCalled();
      // The file content should still contain the description
      expect(writtenContent).toContain('Just a plain markdown file');
    });

    it('should handle file with malformed frontmatter', async () => {
      const content = `---
id: TASK-1
title: Test
status: {malformed: yaml:
---

## Description
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      // Should handle gracefully - parser might return undefined for malformed YAML
      await expect(writer.updateTask('TASK-1', { status: 'Done' }, mockParser)).rejects.toThrow(); // Will throw because parser returns undefined for malformed YAML
    });
  });

  describe('Edge Cases: toggleChecklistItem', () => {
    it('should handle toggle of non-existent item ID gracefully', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] #1 First item
- [ ] #2 Second item
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      // Toggle non-existent #999 - should not throw, and leaves the file untouched
      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 999, mockParser);

      expect(fs.writeFileSync).not.toHaveBeenCalled();
    });

    it('should handle checklist item with special regex characters', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] #1 Fix $100.00 bug (urgent!)
- [ ] #2 Test [link](url) and *bold*
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [x] #1 Fix $100.00 bug (urgent!)');
    });

    it('should toggle definition of done items', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Definition of Done

- [ ] #1 Code reviewed
- [ ] #2 Tests passing
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'definitionOfDone', 2, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [ ] #1 Code reviewed');
      expect(writtenContent).toContain('- [x] #2 Tests passing');
    });

    it('toggles only the item at the position given when two items share a #N', async () => {
      // Upstream addresses items by position (parseAllCriteria, --check-ac, its web UI)
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] #1 First with ID 1
- [ ] #1 Second with same ID 1
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 2, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [ ] #1 First with ID 1');
      expect(writtenContent).toContain('- [x] #1 Second with same ID 1');
    });

    it('toggles items by position, whatever #N they carry', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #3 First
- [ ] #1 Second
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [x] #3 First');
      expect(writtenContent).toContain('- [ ] #1 Second');
    });

    it('toggles a legacy item without #N (TASK-176)', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] First without a number
- [ ] Second without a number
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 2, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [ ] First without a number');
      expect(writtenContent).toContain('- [x] Second without a number');
    });

    it('does not count an indented line as an item, as upstream does not', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

  - [ ] #1 Indented
- [ ] #2 Plain
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('\n  - [ ] #1 Indented\n');
      expect(writtenContent).toContain('- [x] #2 Plain');
    });

    it('refuses a toggle when the checklist has a row with an invalid check mark', async () => {
      // Upstream's assertValidChecklistMarks: `- [X]` is not an item, and an edit is refused
      // rather than leave it looking checked
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Definition of Done
<!-- DOD:BEGIN -->
- [X] #1 Uppercase
- [ ] #2 Plain
<!-- DOD:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await expect(
        writer.toggleChecklistItem('TASK-1', 'definitionOfDone', 1, mockParser)
      ).rejects.toThrow(
        'Invalid Definition of Done checkbox mark in row "- [X] #1 Uppercase". Use [ ] or [x].'
      );
      expect(fs.writeFileSync).not.toHaveBeenCalled();
    });

    it('toggles past an invalid mark inside a code fence or another family block', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
\`\`\`
- [X] In a fence
\`\`\`
<!-- SECTION:NOTES:BEGIN -->
- [X] In a notes block
<!-- SECTION:NOTES:END -->
- [ ] #1 Plain
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [x] #1 Plain');
    });

    it("checks marks with upstream's fence rules: a fence outlasts its list item", async () => {
      // Upstream's assertValidChecklistMarks closes a fence only on its closer: the unindented
      // line ends no fence, so the `- [X]` row after the closer is checked and refused
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Valid
  ~~~md
example
  ~~~
- [X] #2 Invalid
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await expect(
        writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser)
      ).rejects.toThrow('Invalid Acceptance Criteria checkbox mark in row "- [X] #2 Invalid"');
    });

    it('skips an invalid mark inside a fence that outlasts its list item, as upstream does', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Valid
  ~~~md
example
- [X] Example row
  ~~~
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [x] #1 Valid');
    });

    it('does not check a row past the end of a list that ends the body trimmed', async () => {
      // Upstream trims the body first: `- [X]` with only spaces after it is no row there
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] #1 Valid
- [X]  
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [x] #1 Valid');
    });

    it('closes a <pre> block only on </pre> when checking marks, as upstream does', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Valid
<pre>
<script>example</script>
</pre>
- [X] #2 Invalid
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await expect(
        writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser)
      ).rejects.toThrow('Invalid Acceptance Criteria checkbox mark in row "- [X] #2 Invalid"');
    });

    it('does not count items in another family block of the section', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
<!-- SECTION:NOTES:BEGIN -->
- [ ] #1 Example in a notes block
<!-- SECTION:NOTES:END -->
- [ ] #1 Real first
- [ ] #2 Real second
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [ ] #1 Example in a notes block');
      expect(writtenContent).toContain('- [x] #1 Real first');
      expect(writtenContent).toContain('- [ ] #2 Real second');
    });

    it('refuses a toggle whose item text no longer matches the item at that position', async () => {
      // The list changed on disk after the view showed it: the position now names another item
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 B moved up
- [ ] #2 A clicked
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser, {
        text: 'A clicked',
        checked: false,
      });

      expect(fs.writeFileSync).not.toHaveBeenCalled();
    });

    it('refuses a toggle when an item with the same text but another state took its place', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #2 Verify
- [ ] #1 Verify
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      // The view showed an unchecked Verify first
      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser, {
        text: 'Verify',
        checked: false,
      });

      expect(fs.writeFileSync).not.toHaveBeenCalled();
    });

    it('toggles when the item text sent matches the item at that position', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A clicked
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser, {
        text: 'A clicked',
        checked: false,
      });

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('- [x] #1 A clicked');
    });

    it('leaves the file alone for a position past the last item', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] #1 Only
- [ ] #3 Numbered past the count
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 3, mockParser);

      expect(fs.writeFileSync).not.toHaveBeenCalled();
    });
  });

  describe('Edge Cases: Description Updates', () => {
    it('should handle updating description with nested markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Old content with <!-- nested comment -->
<!-- SECTION:DESCRIPTION:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { description: 'New clean description' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('New clean description');
      expect(writtenContent).not.toContain('Old content');
    });

    it('should handle description with code blocks containing markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Here is some code:
\`\`\`html
<!-- SECTION:DESCRIPTION:BEGIN -->
This is inside a code block
<!-- SECTION:DESCRIPTION:END -->
\`\`\`
<!-- SECTION:DESCRIPTION:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { description: 'Updated description' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('Updated description');
    });

    it('should add description section when file has no description header', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] #1 Test
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { description: 'Added description' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('## Description');
      expect(writtenContent).toContain('Added description');
    });

    it('should handle description with multiline content', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Old
<!-- SECTION:DESCRIPTION:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      const multilineDesc = `Line 1
Line 2
Line 3

With blank line above`;

      await writer.updateTask('TASK-1', { description: multilineDesc }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('Line 1');
      expect(writtenContent).toContain('Line 2');
      expect(writtenContent).toContain('With blank line above');
    });
  });

  describe('New Fields: references, documentation, type', () => {
    it('should update references array', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { references: ['https://github.com/issue/1', 'docs/spec.md'] },
        mockParser
      );

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.references).toEqual(['https://github.com/issue/1', 'docs/spec.md']);
    });

    it('should update documentation array', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { documentation: ['https://docs.example.com', 'README.md'] },
        mockParser
      );

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.documentation).toEqual(['https://docs.example.com', 'README.md']);
    });

    it('should update type field', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { type: 'feature' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.type).toBe('feature');
    });

    it('should preserve existing references when updating other fields', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
references:
  - existing-ref.md
documentation:
  - existing-doc.md
type: bug
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.references).toEqual(['existing-ref.md']);
      expect(frontmatter.documentation).toEqual(['existing-doc.md']);
      expect(frontmatter.type).toBe('bug');
    });

    it('should omit empty references array to match canonical format', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
references:
  - old-ref.md
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { references: [] }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      // Upstream omits empty optional arrays (references, documentation, etc.)
      // entirely rather than emitting `references: []`.
      expect(writtenContent).not.toMatch(/^references:/m);
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.references).toBeUndefined();
    });
  });

  describe('Canonical Format Compatibility', () => {
    it('should output arrays in block-style (upstream canonical format)', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
labels: [feature, ui]
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      // Canonical backlog.md format uses block-style arrays with leading dash.
      expect(writtenContent).toMatch(/labels:\n {2}- feature\n {2}- ui/);
      expect(writtenContent).not.toMatch(/labels: \[/);
    });

    it('should preserve date strings without converting to timestamps', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
created: 2026-02-01
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      // Must not convert to ISO timestamp. Canonical format single-quotes dates
      // to prevent YAML from parsing them as timestamps.
      expect(writtenContent).not.toContain('T00:00:00');
      expect(writtenContent).toContain("created: '2026-02-01'");
    });

    it('should have newline between closing --- and body content', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

# Test

Description here.
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      // Should have newline after closing ---, not ---# or ---\n#
      expect(writtenContent).toMatch(/---\n\n/);
      expect(writtenContent).not.toMatch(/---#/);
    });

    it('should format empty arrays as []', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
labels: []
dependencies: []
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('labels: []');
      expect(writtenContent).toContain('dependencies: []');
    });
  });

  describe('Edge Cases: YAML Serialization', () => {
    it('should handle empty arrays properly', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
labels: []
assignee: []
dependencies: []
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;

      expect(frontmatter.labels).toEqual([]);
      expect(frontmatter.assignee).toEqual([]);
    });

    it('should handle special characters in string fields', async () => {
      const content = `---
id: TASK-1
title: "Test: with special chars (urgent!) & more"
status: To Do
milestone: "v1.0-beta.1"
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      // Should preserve the special characters
      expect(writtenContent).toContain('Test: with special chars (urgent!) & more');
      expect(writtenContent).toContain('v1.0-beta.1');
    });
  });

  describe('Task Archiving', () => {
    beforeEach(() => {
      vi.spyOn(mockParser, 'getTasks').mockResolvedValue([]);
      mockDirectoriesOnlyExist();
    });

    it('should move task to archive/tasks/ folder', async () => {
      mockReaddirSync(['task-2 - Cancelled-Task.md']);

      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'TASK-2',
        title: 'Cancelled Task',
        status: 'To Do',
        filePath: '/fake/backlog/tasks/task-2 - Cancelled-Task.md',
        description: '',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      const result = await writer.archiveTask('TASK-2', mockParser);

      expect(fs.renameSync).toHaveBeenCalledWith(
        '/fake/backlog/tasks/task-2 - Cancelled-Task.md',
        '/fake/backlog/archive/tasks/task-2 - Cancelled-Task.md'
      );
      expect(result).toBe('/fake/backlog/archive/tasks/task-2 - Cancelled-Task.md');
    });

    it('should create destination folder if it does not exist', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      mockReaddirSync(['task-1 - Test-Task.md']);

      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'TASK-1',
        title: 'Test Task',
        status: 'Done',
        filePath: '/fake/backlog/tasks/task-1 - Test-Task.md',
        description: '',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      await writer.archiveTask('TASK-1', mockParser);

      expect(fs.mkdirSync).toHaveBeenCalledWith('/fake/backlog/archive/tasks', { recursive: true });
    });

    it('should throw error for non-existent task', async () => {
      mockReaddirSync([]);

      vi.spyOn(mockParser, 'getTask').mockResolvedValue(undefined);

      await expect(writer.archiveTask('TASK-999', mockParser)).rejects.toThrow(
        'Task TASK-999 not found'
      );
    });

    it('should return new file path after move', async () => {
      mockReaddirSync(['task-5 - Feature.md']);

      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'TASK-5',
        title: 'Feature',
        status: 'Done',
        filePath: '/fake/backlog/tasks/task-5 - Feature.md',
        description: '',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      const newPath = await writer.archiveTask('TASK-5', mockParser);

      expect(newPath).toBe('/fake/backlog/archive/tasks/task-5 - Feature.md');
    });

    it('should handle a custom backlog directory', async () => {
      mockReaddirSync(['task-1.md']);
      const customParser = new BacklogParser('/project/my-backlog');

      vi.spyOn(customParser, 'getTask').mockResolvedValue({
        id: 'TASK-1',
        title: 'Test',
        status: 'Done',
        filePath: '/project/my-backlog/tasks/task-1.md',
        description: '',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      await writer.archiveTask('TASK-1', customParser);

      expect(fs.renameSync).toHaveBeenCalledWith(
        '/project/my-backlog/tasks/task-1.md',
        '/project/my-backlog/archive/tasks/task-1.md'
      );
    });

    it('should keep links other tasks hold to the archived task (upstream v1.54+)', async () => {
      vi.mocked(fs.existsSync).mockImplementation((p) => !String(p).includes('/archive/tasks/'));

      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'TASK-2',
        title: 'Cancelled Task',
        status: 'To Do',
        filePath: '/fake/backlog/tasks/task-2 - Cancelled-Task.md',
        description: '',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });
      const updateTaskSpy = vi.spyOn(writer, 'updateTask').mockResolvedValue(undefined);

      await writer.archiveTask('TASK-2', mockParser);

      expect(updateTaskSpy).not.toHaveBeenCalled();
      expect(fs.writeFileSync).not.toHaveBeenCalled();
    });
  });

  describe('promoteDraft', () => {
    it('should move file from drafts/ to tasks/ with new task ID', async () => {
      mockNoTaskFileExists();
      mockReaddirSync([]);

      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'DRAFT-1',
        title: 'My Draft',
        status: 'Draft',
        folder: 'drafts',
        filePath: '/fake/backlog/drafts/draft-1 - My-Draft.md',
        description: '',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      vi.spyOn(mockParser, 'getConfig').mockResolvedValue({});

      vi.mocked(fs.readFileSync).mockReturnValue(`---
id: DRAFT-1
title: My Draft
status: Draft
---
`);

      const result = await writer.promoteDraft('DRAFT-1', mockParser);

      expect(fs.renameSync).toHaveBeenCalledWith(
        '/fake/backlog/drafts/draft-1 - My-Draft.md',
        '/fake/backlog/tasks/task-1 - My-Draft.md'
      );
      expect(result).toBe('TASK-1');
    });

    it('should update status from Draft to To Do and assign new task ID', async () => {
      mockNoTaskFileExists();
      mockReaddirSync([]);

      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'DRAFT-1',
        title: 'My Draft',
        status: 'Draft',
        folder: 'drafts',
        filePath: '/fake/backlog/drafts/draft-1 - My-Draft.md',
        description: '',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      vi.spyOn(mockParser, 'getConfig').mockResolvedValue({});

      vi.mocked(fs.readFileSync).mockReturnValue(`---
id: DRAFT-1
title: My Draft
status: Draft
---
`);

      await writer.promoteDraft('DRAFT-1', mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.status).toBe('To Do');
      expect(frontmatter.id).toBe('TASK-1');
    });

    it('should throw error when task not found', async () => {
      vi.spyOn(mockParser, 'getTask').mockResolvedValue(undefined);

      await expect(writer.promoteDraft('DRAFT-999', mockParser)).rejects.toThrow(
        'Task DRAFT-999 not found'
      );
    });

    it('should create tasks directory if it does not exist', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      mockReaddirSync([]);

      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'DRAFT-1',
        title: 'My Draft',
        status: 'Draft',
        folder: 'drafts',
        filePath: '/fake/backlog/drafts/draft-1 - My-Draft.md',
        description: '',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      vi.spyOn(mockParser, 'getConfig').mockResolvedValue({});

      vi.mocked(fs.readFileSync).mockReturnValue(`---
id: DRAFT-1
title: My Draft
status: Draft
---
`);

      await writer.promoteDraft('DRAFT-1', mockParser);

      expect(fs.mkdirSync).toHaveBeenCalledWith('/fake/backlog/tasks', { recursive: true });
    });
  });

  describe('createDraft', () => {
    it('should create a draft file in drafts/ folder', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createDraft('/fake/backlog');

      expect(result.id).toBe('DRAFT-1');
      expect(result.filePath).toContain('drafts');
      expect(result.filePath).toContain('draft-1 - Untitled.md');
      expect(fs.writeFileSync).toHaveBeenCalled();

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      expect(match).toBeTruthy();
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.id).toBe('DRAFT-1');
      expect(frontmatter.title).toBe('Untitled');
      expect(frontmatter.status).toBe('Draft');
    });

    it('should generate sequential draft IDs', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync(['draft-1 - Untitled.md', 'draft-3 - Some-Draft.md']);

      const result = await writer.createDraft('/fake/backlog');

      expect(result.id).toBe('DRAFT-4');
      expect(result.filePath).toContain('draft-4 - Untitled.md');
    });

    it('should return uppercase ID', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createDraft('/fake/backlog');

      expect(result.id).toBe('DRAFT-1');
      expect(result.id).toMatch(/^DRAFT-\d+$/);
    });

    it('should create drafts directory if missing', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      mockReaddirSync([]);

      await writer.createDraft('/fake/backlog');

      expect(fs.mkdirSync).toHaveBeenCalledWith(
        expect.stringContaining('drafts'),
        expect.objectContaining({ recursive: true })
      );
    });
  });

  describe('createMilestone', () => {
    it('creates first milestone with m-0 id when none exist', async () => {
      const result = await writer.createMilestone('/fake/backlog', 'Launch');

      expect(result).toEqual({
        id: 'm-0',
        name: 'Launch',
        description: 'Milestone: Launch',
      });
      expect(fs.writeFileSync).toHaveBeenCalledWith(
        '/fake/backlog/milestones/m-0 - launch.md',
        expect.stringContaining('id: m-0'),
        'utf-8'
      );
    });

    it('scans active and archived milestones and uses max id + 1', async () => {
      vi.mocked(fs.readdirSync).mockImplementation((dirPath) => {
        const dir = String(dirPath);
        if (dir.endsWith('/fake/backlog/milestones')) {
          return ['m-2 - one.md'] as unknown as ReturnType<typeof fs.readdirSync>;
        }
        if (dir.endsWith('/fake/backlog/archive/milestones')) {
          return ['m-7 - two.md'] as unknown as ReturnType<typeof fs.readdirSync>;
        }
        return [] as unknown as ReturnType<typeof fs.readdirSync>;
      });

      vi.mocked(fs.readFileSync).mockImplementation((filePath) => {
        const file = String(filePath);
        if (file.endsWith('/fake/backlog/milestones/m-2 - one.md')) {
          return '---\nid: m-2\ntitle: "One"\n---\n';
        }
        if (file.endsWith('/fake/backlog/archive/milestones/m-7 - two.md')) {
          return '---\nid: m-10\ntitle: "Two"\n---\n';
        }
        return '';
      });

      const result = await writer.createMilestone('/fake/backlog', 'Release');

      expect(result.id).toBe('m-11');
      expect(fs.writeFileSync).toHaveBeenCalledWith(
        '/fake/backlog/milestones/m-11 - release.md',
        expect.stringContaining('id: m-11'),
        'utf-8'
      );
    });

    it('rejects milestone aliases that would duplicate existing IDs', async () => {
      const parserWithMilestones = {
        getMilestones: vi.fn().mockResolvedValue([{ id: 'm-1', name: 'Launch' }]),
      } as unknown as BacklogParser;

      await expect(
        writer.createMilestone('/fake/backlog', '1', undefined, parserWithMilestones)
      ).rejects.toThrow('A milestone with this title or ID already exists');
    });
  });

  describe('createSubtask', () => {
    it('should create subtask with dot-notation ID', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createSubtask('TASK-2', '/fake/backlog', mockParser);

      expect(result.id).toBe('TASK-2.1');
      expect(result.filePath).toContain('task-2.1 - Untitled.md');
      expect(fs.writeFileSync).toHaveBeenCalled();

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      expect(match).toBeTruthy();
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.id).toBe('TASK-2.1');
      expect(frontmatter.title).toBe('Untitled');
      expect(frontmatter.status).toBe('To Do');
      expect(frontmatter.parent_task_id).toBe('TASK-2');
    });

    it('should find next sub-number with existing subtasks', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync(['task-2 - Parent.md', 'task-2.1 - First-Sub.md', 'task-2.3 - Third-Sub.md']);

      const result = await writer.createSubtask('TASK-2', '/fake/backlog', mockParser);

      // Should be 2.4 (next after max existing = 3), not 2.2 (filling gap)
      expect(result.id).toBe('TASK-2.4');
      expect(result.filePath).toContain('task-2.4 - Untitled.md');
    });

    it('should handle parent IDs with large numbers', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createSubtask('TASK-100', '/fake/backlog', mockParser);

      expect(result.id).toBe('TASK-100.1');
      expect(result.filePath).toContain('task-100.1 - Untitled.md');
    });

    it('should create tasks directory if missing', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      mockReaddirSync([]);

      await writer.createSubtask('TASK-1', '/fake/backlog', mockParser);

      expect(fs.mkdirSync).toHaveBeenCalledWith(
        expect.stringContaining('tasks'),
        expect.objectContaining({ recursive: true })
      );
    });

    it('should throw error if parent ID has no numeric part', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      await expect(writer.createSubtask('INVALID', '/fake/backlog', mockParser)).rejects.toThrow(
        'Cannot extract numeric ID'
      );
    });

    it('should use correct prefix from parent ID', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(true);
      mockReaddirSync([]);

      const result = await writer.createSubtask('ISSUE-5', '/fake/backlog', mockParser);

      expect(result.id).toBe('ISSUE-5.1');
    });
  });

  describe('Conflict Detection', () => {
    describe('computeContentHash', () => {
      it('should return consistent hash for same content', () => {
        const content = 'test content';
        const hash1 = computeContentHash(content);
        const hash2 = computeContentHash(content);
        expect(hash1).toBe(hash2);
      });

      it('should return different hash for different content', () => {
        const hash1 = computeContentHash('content A');
        const hash2 = computeContentHash('content B');
        expect(hash1).not.toBe(hash2);
      });

      it('should return valid MD5 hash format', () => {
        const hash = computeContentHash('test');
        expect(hash).toMatch(/^[a-f0-9]{32}$/);
      });

      it('should handle empty content', () => {
        const hash = computeContentHash('');
        expect(hash).toMatch(/^[a-f0-9]{32}$/);
      });

      it('should handle unicode content', () => {
        const hash = computeContentHash('Hello World');
        expect(hash).toMatch(/^[a-f0-9]{32}$/);
      });
    });

    describe('updateTask with expectedHash', () => {
      it('should succeed when hash matches', async () => {
        const content = `---
id: TASK-1
title: Test
status: To Do
---
`;
        vi.mocked(fs.readFileSync).mockReturnValue(content);
        mockReaddirSync(['task-1.md']);

        const expectedHash = computeContentHash(content);
        await writer.updateTask('TASK-1', { status: 'Done' }, mockParser, expectedHash);

        expect(fs.writeFileSync).toHaveBeenCalled();
      });

      it('should throw FileConflictError when hash does not match', async () => {
        const originalContent = `---
id: TASK-1
title: Test
status: To Do
---
`;
        const modifiedContent = `---
id: TASK-1
title: Test Modified Externally
status: To Do
---
`;
        vi.mocked(fs.readFileSync).mockReturnValue(modifiedContent);
        mockReaddirSync(['task-1.md']);

        const originalHash = computeContentHash(originalContent);

        await expect(
          writer.updateTask('TASK-1', { status: 'Done' }, mockParser, originalHash)
        ).rejects.toThrow(FileConflictError);
      });

      it('should include current content in FileConflictError', async () => {
        const originalContent = `---
id: TASK-1
title: Original
status: To Do
---
`;
        const modifiedContent = `---
id: TASK-1
title: Modified
status: To Do
---
`;
        vi.mocked(fs.readFileSync).mockReturnValue(modifiedContent);
        mockReaddirSync(['task-1.md']);

        const originalHash = computeContentHash(originalContent);

        try {
          await writer.updateTask('TASK-1', { status: 'Done' }, mockParser, originalHash);
          expect.fail('Should have thrown FileConflictError');
        } catch (error) {
          expect(error).toBeInstanceOf(FileConflictError);
          expect((error as FileConflictError).currentContent).toBe(modifiedContent);
          expect((error as FileConflictError).code).toBe('CONFLICT');
        }
      });

      it('should skip conflict check when expectedHash is not provided', async () => {
        const content = `---
id: TASK-1
title: Test
status: To Do
---
`;
        vi.mocked(fs.readFileSync).mockReturnValue(content);
        mockReaddirSync(['task-1.md']);

        // No expectedHash provided - should succeed regardless
        await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

        expect(fs.writeFileSync).toHaveBeenCalled();
      });

      it('should detect conflict for whitespace-only changes', async () => {
        const originalContent = `---
id: TASK-1
title: Test
status: To Do
---
`;
        // Added extra newline at the end - this is a real difference
        const modifiedContent = `---
id: TASK-1
title: Test
status: To Do
---

`;
        vi.mocked(fs.readFileSync).mockReturnValue(modifiedContent);
        mockReaddirSync(['task-1.md']);

        const originalHash = computeContentHash(originalContent);

        await expect(
          writer.updateTask('TASK-1', { status: 'Done' }, mockParser, originalHash)
        ).rejects.toThrow(FileConflictError);
      });
    });
  });

  describe('restoreArchivedTask', () => {
    beforeEach(() => {
      mockDirectoriesOnlyExist();
    });

    it('should move task from archive/tasks/ to tasks/', async () => {
      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'TASK-5',
        title: 'Archived Task',
        status: 'Done' as const,
        folder: 'archive' as const,
        filePath: '/fake/backlog/archive/tasks/task-5 - Archived-Task.md',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      const result = await writer.restoreArchivedTask('TASK-5', mockParser);

      expect(fs.renameSync).toHaveBeenCalledWith(
        '/fake/backlog/archive/tasks/task-5 - Archived-Task.md',
        '/fake/backlog/tasks/task-5 - Archived-Task.md'
      );
      expect(result).toBe('/fake/backlog/tasks/task-5 - Archived-Task.md');
    });

    it('should throw when task is not found', async () => {
      vi.spyOn(mockParser, 'getTask').mockResolvedValue(undefined);

      await expect(writer.restoreArchivedTask('TASK-999', mockParser)).rejects.toThrow(
        'Task TASK-999 not found'
      );
    });
  });

  describe('deleteTask', () => {
    it('should permanently delete the task file', async () => {
      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'TASK-5',
        title: 'Task to Delete',
        status: 'Done' as const,
        folder: 'archive' as const,
        filePath: '/fake/backlog/archive/tasks/task-5 - Task-to-Delete.md',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      await writer.deleteTask('TASK-5', mockParser);

      expect(fs.unlinkSync).toHaveBeenCalledWith(
        '/fake/backlog/archive/tasks/task-5 - Task-to-Delete.md'
      );
    });

    it('should throw when task is not found', async () => {
      vi.spyOn(mockParser, 'getTask').mockResolvedValue(undefined);

      await expect(writer.deleteTask('TASK-999', mockParser)).rejects.toThrow(
        'Task TASK-999 not found'
      );
    });
  });

  describe('Round-trip: parse -> write -> parse preserves fields', () => {
    /**
     * Helper that simulates a round-trip:
     * 1. Parse original content with BacklogParser
     * 2. Write via BacklogWriter.updateTask (making a trivial status change)
     * 3. Parse the written content again
     * 4. Return both parsed tasks for comparison
     */
    async function roundTrip(originalContent: string) {
      const parser = new BacklogParser('/fake/backlog');

      // Step 1: parse original
      const originalTask = parser.parseTaskContent(
        originalContent,
        '/fake/backlog/tasks/task-1.md'
      );
      expect(originalTask).toBeDefined();

      // Step 2: write via updateTask
      vi.mocked(fs.readFileSync).mockReturnValue(originalContent);
      mockReaddirSync(['task-1.md']);
      await writer.updateTask('TASK-1', { status: originalTask!.status }, mockParser);

      // An update that changes nothing leaves the file alone (no write)
      const writtenContent =
        (vi.mocked(fs.writeFileSync).mock.calls[0]?.[1] as string | undefined) ?? originalContent;

      // Step 3: parse written content
      const roundTrippedTask = parser.parseTaskContent(
        writtenContent,
        '/fake/backlog/tasks/task-1.md'
      );
      expect(roundTrippedTask).toBeDefined();

      return { original: originalTask!, roundTripped: roundTrippedTask!, writtenContent };
    }

    it('should preserve assignee array with @-prefixed values', async () => {
      const content = `---
id: TASK-1
title: Assignee Test
status: To Do
assignee: ["@alice", "@bob"]
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.assignee).toEqual(original.assignee);
      expect(roundTripped.assignee).toEqual(['@alice', '@bob']);
    });

    it('should preserve single assignee as array', async () => {
      const content = `---
id: TASK-1
title: Single Assignee
status: To Do
assignee: "@charlie"
---
`;
      const { roundTripped } = await roundTrip(content);
      expect(roundTripped.assignee).toEqual(['@charlie']);
    });

    it('should preserve references array', async () => {
      const content = `---
id: TASK-1
title: References Test
status: To Do
references: ["https://github.com/org/repo/issues/42", "docs/spec.md"]
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.references).toEqual(original.references);
    });

    it('should preserve documentation array', async () => {
      const content = `---
id: TASK-1
title: Documentation Test
status: To Do
documentation: ["https://docs.example.com/api", "README.md"]
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.documentation).toEqual(original.documentation);
    });

    it('should preserve type field', async () => {
      const content = `---
id: TASK-1
title: Type Test
status: To Do
type: feature
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.type).toBe(original.type);
      expect(roundTripped.type).toBe('feature');
    });

    it('should preserve milestone field', async () => {
      const content = `---
id: TASK-1
title: Milestone Test
status: To Do
milestone: v2.0
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.milestone).toBe(original.milestone);
      expect(roundTripped.milestone).toBe('v2.0');
    });

    it('should preserve ordinal field', async () => {
      const content = `---
id: TASK-1
title: Ordinal Test
status: To Do
ordinal: 42.5
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.ordinal).toBe(original.ordinal);
      expect(roundTripped.ordinal).toBe(42.5);
    });

    it('should preserve subtasks array', async () => {
      const content = `---
id: TASK-1
title: Parent with Subtasks
status: In Progress
subtasks: [TASK-1.1, TASK-1.2, TASK-1.3]
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.subtasks).toEqual(original.subtasks);
      expect(roundTripped.subtasks).toEqual(['TASK-1.1', 'TASK-1.2', 'TASK-1.3']);
    });

    it('should preserve parent_task_id field', async () => {
      const content = `---
id: TASK-1
title: Subtask
status: To Do
parent_task_id: TASK-5
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.parentTaskId).toBe(original.parentTaskId);
      expect(roundTripped.parentTaskId).toBe('TASK-5');
    });

    it('should preserve created_date field', async () => {
      const content = `---
id: TASK-1
title: Date Test
status: To Do
created_date: 2026-01-15
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.createdAt).toBe(original.createdAt);
      expect(roundTripped.createdAt).toBe('2026-01-15');
    });

    it('should preserve updated_date field', async () => {
      const content = `---
id: TASK-1
title: Updated Date Test
status: To Do
created_date: 2026-01-15
updated_date: 2026-01-20
---
`;
      // The round-trip update changes nothing, so updated_date keeps its value (upstream v1.48+)
      const { roundTripped } = await roundTrip(content);
      expect(roundTripped.updatedAt).toBe('2026-01-20');
    });

    it('should preserve reporter field', async () => {
      const content = `---
id: TASK-1
title: Reporter Test
status: To Do
reporter: "@pm-lead"
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.reporter).toBe(original.reporter);
      expect(roundTripped.reporter).toBe('@pm-lead');
    });

    it('should preserve labels array', async () => {
      const content = `---
id: TASK-1
title: Labels Test
status: To Do
labels: [bug, urgent, "feature/new-ui"]
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.labels).toEqual(original.labels);
    });

    it('should preserve dependencies array', async () => {
      const content = `---
id: TASK-1
title: Dependencies Test
status: To Do
dependencies: [TASK-2, TASK-3]
---
`;
      const { original, roundTripped } = await roundTrip(content);
      expect(roundTripped.dependencies).toEqual(original.dependencies);
    });

    it('should preserve dollar-sign numeric strings through parse-write-parse round-trip', async () => {
      const content = `---
id: TASK-1
title: "Budget increase to $15,000 approved"
status: To Do
---
`;
      const { roundTripped } = await roundTrip(content);
      expect(roundTripped.title).toBe('Budget increase to $15,000 approved');
    });

    it('should preserve all fields together on round-trip', async () => {
      const content = `---
id: TASK-1
title: Full Field Test
status: In Progress
priority: high
milestone: v2.0
labels: [bug, critical]
assignee: ["@alice", "@bob"]
reporter: "@pm"
created_date: 2026-01-10
updated_date: 2026-01-15
dependencies: [TASK-2]
references: ["https://github.com/issue/1"]
documentation: ["docs/design.md"]
parent_task_id: TASK-0
subtasks: [TASK-1.1, TASK-1.2]
ordinal: 3.5
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Full test description
<!-- SECTION:DESCRIPTION:END -->
`;
      const { original, roundTripped } = await roundTrip(content);

      expect(roundTripped.id).toBe(original.id);
      expect(roundTripped.title).toBe(original.title);
      expect(roundTripped.status).toBe(original.status);
      expect(roundTripped.priority).toBe(original.priority);
      expect(roundTripped.milestone).toBe(original.milestone);
      expect(roundTripped.labels).toEqual(original.labels);
      expect(roundTripped.assignee).toEqual(original.assignee);
      expect(roundTripped.reporter).toBe(original.reporter);
      expect(roundTripped.createdAt).toBe(original.createdAt);
      expect(roundTripped.dependencies).toEqual(original.dependencies);
      expect(roundTripped.references).toEqual(original.references);
      expect(roundTripped.documentation).toEqual(original.documentation);
      expect(roundTripped.parentTaskId).toBe(original.parentTaskId);
      expect(roundTripped.subtasks).toEqual(original.subtasks);
      expect(roundTripped.ordinal).toBe(original.ordinal);
      expect(roundTripped.type).toBe(original.type);
      expect(roundTripped.description).toBe(original.description);
    });

    it('should preserve always-emitted empty arrays and drop optional ones on round-trip', async () => {
      const content = `---
id: TASK-1
title: Empty Arrays Test
status: To Do
labels: []
assignee: []
dependencies: []
references: []
documentation: []
---
`;
      const { roundTripped } = await roundTrip(content);
      // Canonical format always emits labels, assignee, dependencies — even when empty.
      expect(roundTripped.labels).toEqual([]);
      expect(roundTripped.assignee).toEqual([]);
      expect(roundTripped.dependencies).toEqual([]);
      // Optional arrays (references, documentation) are omitted when empty to
      // match upstream's "only emit when non-empty" behaviour.
      expect(roundTripped.references).toBeUndefined();
      expect(roundTripped.documentation).toBeUndefined();
    });

    it('should preserve body sections on round-trip', async () => {
      const content = `---
id: TASK-1
title: Body Sections Test
status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The description content.
<!-- SECTION:DESCRIPTION:END -->

## Plan

1. Step one
2. Step two

## Implementation Notes

Some notes here.

## Final Summary

Summary text.

## Acceptance Criteria

- [ ] #1 First criterion
- [x] #2 Second criterion done

## Definition of Done

- [ ] #1 Code reviewed
- [x] #2 Tests passing
`;
      const { original, roundTripped } = await roundTrip(content);

      expect(roundTripped.description).toBe(original.description);
      expect(roundTripped.implementationPlan).toBe(original.implementationPlan);
      expect(roundTripped.implementationNotes).toBe(original.implementationNotes);
      expect(roundTripped.finalSummary).toBe(original.finalSummary);
      expect(roundTripped.acceptanceCriteria).toEqual(original.acceptanceCriteria);
      expect(roundTripped.definitionOfDone).toEqual(original.definitionOfDone);
    });
  });

  describe('Canonical byte-for-byte round-trip (TASK-155)', () => {
    /**
     * Freeze Date.now so updated_date auto-bumping in updateTask matches the
     * date embedded in the CLI fixture, letting us assert zero diff.
     */
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-02-10T12:00:00Z'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should round-trip a CLI-produced task file with zero diff', async () => {
      // Canonical backlog.md v1.57.4 output: single-quoted UTC timestamps, block-style
      // arrays, canonical field order, blank line between frontmatter and body.
      const cliProduced = `---
id: TASK-10
title: Example task
status: In Progress
assignee:
  - '@alice'
created_date: '2026-02-09T10:00:00Z'
updated_date: '2026-02-10T12:00:00Z'
labels:
  - parser
  - upstream
dependencies:
  - TASK-5
priority: high
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Canonical example.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 First criterion
<!-- AC:END -->
`;

      vi.mocked(fs.readFileSync).mockReturnValue(cliProduced);
      mockReaddirSync(['task-10.md']);

      // Rewrite the file from a status change; the frozen clock matches updated_date.
      vi.mocked(fs.readFileSync).mockReturnValue(
        cliProduced.replace('status: In Progress', 'status: To Do')
      );
      await writer.updateTask('TASK-10', { status: 'In Progress' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toBe(cliProduced);
    });

    it('should omit optional empty fields just like the CLI does', async () => {
      // Minimal CLI-produced file — no references, documentation, reporter,
      // milestone, parent_task_id, subtasks, ordinal, or onStatusChange.
      const cliProduced = `---
id: TASK-11
title: Minimal task
status: To Do
assignee: []
created_date: '2026-02-10T12:00:00Z'
updated_date: '2026-02-10T12:00:00Z'
labels: []
dependencies: []
---

## Description

Body.
`;

      vi.mocked(fs.readFileSync).mockReturnValue(cliProduced.replace('Minimal task', 'Old title'));
      mockReaddirSync(['task-11.md']);

      await writer.updateTask('TASK-11', { title: 'Minimal task' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toBe(cliProduced);
    });

    it('should write a decision in upstream order (id, title, date, status) with no blank line after frontmatter', async () => {
      // Upstream serializeDecision emits id, title, date, status and does NOT
      // apply the blank-line-after-frontmatter regex.
      const cliProduced = `---
id: DECISION-001
title: Use TypeScript
date: '2026-02-10T12:00:00Z'
status: proposed
---
## Context

We need type safety.

## Decision

Adopt TypeScript.

## Consequences

Steeper learning curve.

## Alternatives

`;

      vi.spyOn(mockParser, 'getDecision').mockResolvedValue({
        id: 'DECISION-001',
        title: 'Use TypeScript',
        filePath: '/fake/backlog/decisions/decision-001 - Use-TypeScript.md',
      });
      vi.mocked(fs.readFileSync).mockReturnValue(cliProduced);

      // No-op update to trigger a reserialize pass.
      await writer.updateDecision('DECISION-001', {}, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toBe(cliProduced);
    });

    it('should write a document in upstream order (id, title, type, created_date, ...) with no blank line after frontmatter', async () => {
      // Upstream serializeDocument emits id, title, type, created_date,
      // updated_date?, tags? and does NOT apply the blank-line regex.
      const cliProduced = `---
id: DOC-001
title: API Guide
type: guide
created_date: '2026-02-09T10:00:00Z'
updated_date: '2026-02-10T12:00:00Z'
tags:
  - api
---
Document body.
`;

      vi.spyOn(mockParser, 'getDocument').mockResolvedValue({
        id: 'DOC-001',
        title: 'API Guide',
        type: 'guide',
        tags: ['api'],
        content: 'Document body.',
        filePath: '/fake/backlog/docs/doc-001 - API-Guide.md',
      });
      vi.mocked(fs.readFileSync).mockReturnValue(cliProduced);

      // updateDocument always bumps updated_date; the frozen clock matches the
      // fixture value so the file round-trips with zero diff.
      await writer.updateDocument('DOC-001', {}, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toBe(cliProduced);
    });
  });

  describe('cache invalidation', () => {
    it('should invalidate cache after updateTask', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      const invalidateSpy = vi.spyOn(mockParser, 'invalidateTaskCache');

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      expect(invalidateSpy).toHaveBeenCalledWith(expect.stringContaining('task-1.md'));
    });

    it('should invalidate cache after deleteTask', async () => {
      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'TASK-1',
        title: 'Test',
        status: 'Done',
        folder: 'archive',
        filePath: '/fake/backlog/archive/tasks/task-1.md',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      const invalidateSpy = vi.spyOn(mockParser, 'invalidateTaskCache');

      await writer.deleteTask('TASK-1', mockParser);

      expect(invalidateSpy).toHaveBeenCalledWith('/fake/backlog/archive/tasks/task-1.md');
    });

    it('should invalidate cache for both old and new paths after archiveTask', async () => {
      mockDirectoriesOnlyExist();
      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'TASK-1',
        title: 'Test',
        status: 'Done',
        filePath: '/fake/backlog/tasks/task-1.md',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      const invalidateSpy = vi.spyOn(mockParser, 'invalidateTaskCache');

      await writer.archiveTask('TASK-1', mockParser);

      expect(invalidateSpy).toHaveBeenCalledWith('/fake/backlog/tasks/task-1.md');
      expect(invalidateSpy).toHaveBeenCalledWith('/fake/backlog/archive/tasks/task-1.md');
    });

    it('should invalidate cache for both old and new paths after promoteDraft', async () => {
      mockNoTaskFileExists();
      mockReaddirSync([]);

      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'DRAFT-1',
        title: 'My Draft',
        status: 'Draft',
        folder: 'drafts',
        filePath: '/fake/backlog/drafts/draft-1 - My-Draft.md',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
      });

      vi.spyOn(mockParser, 'getConfig').mockResolvedValue({});

      vi.mocked(fs.readFileSync).mockReturnValue(`---
id: DRAFT-1
title: My Draft
status: Draft
---
`);

      const invalidateSpy = vi.spyOn(mockParser, 'invalidateTaskCache');

      await writer.promoteDraft('DRAFT-1', mockParser);

      expect(invalidateSpy).toHaveBeenCalledWith('/fake/backlog/drafts/draft-1 - My-Draft.md');
      expect(invalidateSpy).toHaveBeenCalledWith('/fake/backlog/tasks/task-1 - My-Draft.md');
    });

    it('should invalidate cache after toggleChecklistItem', async () => {
      vi.spyOn(mockParser, 'getTask').mockResolvedValue({
        id: 'TASK-1',
        title: 'Test',
        status: 'To Do',
        filePath: '/fake/backlog/tasks/task-1.md',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [{ id: 1, text: 'Test criterion', checked: false }],
        definitionOfDone: [],
      });

      vi.mocked(fs.readFileSync).mockReturnValue(`---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
- [ ] #1 Test criterion
`);

      const invalidateSpy = vi.spyOn(mockParser, 'invalidateTaskCache');

      await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, mockParser);

      expect(invalidateSpy).toHaveBeenCalledWith('/fake/backlog/tasks/task-1.md');
    });
  });

  describe('updateTask: checklist text updates', () => {
    it('leaves a list alone when the save only renumbers it (items compare by position)', async () => {
      // The editor writes items numbered by position; upstream's checklistItemsEqual compares
      // the positional index too, so an unchanged list keeps the numbers written
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 First
- [x] #1 Second
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { acceptanceCriteria: '- [ ] #1 First\n- [x] #2 Second' } as never,
        mockParser
      );

      const written = vi.mocked(fs.writeFileSync).mock.calls.at(-1)?.[1] as string | undefined;
      expect(written ?? content).toContain('- [x] #1 Second');
    });

    it('refuses a checklist save when the list has a row with an invalid check mark', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [X] #1 Uppercase
- [ ] #2 Plain
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await expect(
        writer.updateTask('TASK-1', { acceptanceCriteria: '- [x] #1 Plain' } as never, mockParser)
      ).rejects.toThrow(
        'Invalid Acceptance Criteria checkbox mark in row "- [X] #1 Uppercase". Use [ ] or [x].'
      );
      expect(fs.writeFileSync).not.toHaveBeenCalled();
    });

    it('saves an unmarked numbered list as upstream does: marked, its #N kept in the text', async () => {
      // Upstream's legacy pattern keeps `#1 ` in the text; its save writes `#1 #1 Foo` in
      // markers, which reads back as the text shown. An indented line is text and stays
      // (upstream's composeChecklistBody would drop it)
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] #1 Foo
  - [ ] indented note
- [ ] #2 Bar
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { acceptanceCriteria: '- [x] #1 #1 Foo\n- [ ] #2 #2 Bar' } as never,
        mockParser
      );

      const written = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(written).toContain(
        '<!-- AC:BEGIN -->\n- [x] #1 #1 Foo\n  - [ ] indented note\n- [ ] #2 #2 Bar\n<!-- AC:END -->'
      );
    });

    it("keeps an item's trailing spaces when a section is added after its list", async () => {
      // Item text is untrimmed, as upstream reads it: trimming the list's last line would
      // change the item, and the read-back check would refuse the save
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] A  

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Done.
<!-- SECTION:FINAL_SUMMARY:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { implementationNotes: 'Notes.' }, mockParser);

      const written = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(written).toContain('\n- [ ] A  \n\n## Implementation Notes\n');
    });

    it('adds a section after a list that ends the body, which upstream reads trimmed', async () => {
      // Upstream trims the body before reading it, so the last item reads as `A`
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] A  
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { implementationPlan: 'Plan.' }, mockParser);

      const written = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(written).toContain('\n- [ ] A\n\n## Implementation Plan\n');
    });

    it('refuses an item the editor sends that would not read back as one', async () => {
      // A pasted U+2028 makes the line text (items are whole LF lines): saving it would drop
      // the item from the list shown, so the save is refused and the prose stays
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
Some prose.

- [ ] #1 Foo
- [ ] #2 Bar
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      for (const sent of [
        '- [ ] #1 New\u2028\n- [ ] #2 Bar',
        '- [ ] #1 Foo\n- [ ] #2 Bar\n- [ ] #3 C\u2029',
      ]) {
        await expect(
          writer.updateTask('TASK-1', { acceptanceCriteria: sent } as never, mockParser)
        ).rejects.toThrow('would not read back as an item');
      }
      expect(fs.writeFileSync).not.toHaveBeenCalled();
    });

    it('keeps a line holding a Unicode line separator when the list is saved', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 First\u2028- [ ] #2 Second
- [ ] #3 Third
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { acceptanceCriteria: '- [ ] #1 Third\n- [ ] #2 New' } as never,
        mockParser
      );

      const written = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(written).toContain(
        '- [ ] #1 First\u2028- [ ] #2 Second\n- [ ] #1 Third\n- [ ] #2 New\n<!-- AC:END -->'
      );
    });

    it('adds a missing checklist after a list that ends the body, which upstream reads trimmed', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] A  
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { definitionOfDone: '- [ ] #1 Done' } as never, mockParser);

      const written = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(written).toContain('\n- [ ] A\n\n## Definition of Done\n');
    });

    it("keeps an item's spaces when a repeated empty heading after its list is dropped", async () => {
      // The list does not end the body (the heading does), so the spaces are item text
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

Text

## Acceptance Criteria

- [ ] Foo  

## Description
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { definitionOfDone: '- [ ] #1 Done' } as never, mockParser);

      const written = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(written).toContain('\n- [ ] Foo  \n\n## Definition of Done\n');
    });

    it("keeps an item's spaces when a section is added after a list and a repeated empty heading", async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

Text

## Acceptance Criteria

- [ ] Foo  

## Description
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { implementationPlan: 'Plan.' }, mockParser);

      const written = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(written).toContain('\n- [ ] Foo  \n\n## Implementation Plan\n');
    });

    it('leaves an unmarked numbered list alone when the editor sends back the items shown', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] #1 Foo
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { acceptanceCriteria: '- [ ] #1 #1 Foo' } as never,
        mockParser
      );

      const written = vi.mocked(fs.writeFileSync).mock.calls.at(-1)?.[1] as string | undefined;
      expect(written ?? content).toContain('\n- [ ] #1 Foo\n');
      expect(written ?? content).not.toContain('AC:BEGIN');
    });

    it('should update acceptance criteria content between markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Old criterion
- [x] #2 Old done criterion
<!-- AC:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        {
          acceptanceCriteria: '- [ ] #1 New first\n- [ ] #2 New second\n- [ ] #3 Added third',
        } as never,
        mockParser
      );

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- AC:BEGIN -->');
      expect(writtenContent).toContain('- [ ] #1 New first');
      expect(writtenContent).toContain('- [ ] #2 New second');
      expect(writtenContent).toContain('- [ ] #3 Added third');
      expect(writtenContent).toContain('<!-- AC:END -->');
      expect(writtenContent).not.toContain('Old criterion');
    });

    it('should update definition of done content between markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Old DoD item
<!-- DOD:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { definitionOfDone: '- [x] #1 Code reviewed\n- [ ] #2 Tests pass' } as never,
        mockParser
      );

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- DOD:BEGIN -->');
      expect(writtenContent).toContain('- [x] #1 Code reviewed');
      expect(writtenContent).toContain('- [ ] #2 Tests pass');
      expect(writtenContent).toContain('<!-- DOD:END -->');
      expect(writtenContent).not.toContain('Old DoD item');
    });

    it('should add AC section with markers when none exists', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

Some description
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { acceptanceCriteria: '- [ ] #1 New criterion' } as never,
        mockParser
      );

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('## Acceptance Criteria');
      expect(writtenContent).toContain('<!-- AC:BEGIN -->');
      expect(writtenContent).toContain('- [ ] #1 New criterion');
      expect(writtenContent).toContain('<!-- AC:END -->');
    });

    it('should add markers to existing AC section header without markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Acceptance Criteria

- [ ] #1 Old item without markers

## Definition of Done
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { acceptanceCriteria: '- [ ] #1 Updated item' } as never,
        mockParser
      );

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- AC:BEGIN -->');
      expect(writtenContent).toContain('- [ ] #1 Updated item');
      expect(writtenContent).toContain('<!-- AC:END -->');
      expect(writtenContent).toContain('## Definition of Done');
    });
  });

  describe('updateTask: reporter field', () => {
    it('should update reporter field', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { reporter: '@new-reporter' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.reporter).toBe('@new-reporter');
    });

    it('should preserve existing reporter when updating other fields', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
reporter: "@original-reporter"
---
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      const match = writtenContent.match(/^---\n([\s\S]*?)\n---/);
      const frontmatter = yaml.load(match![1]) as Record<string, unknown>;
      expect(frontmatter.reporter).toBe('@original-reporter');
    });
  });

  describe('updateTask structured sections', () => {
    it('should update implementationPlan between existing SECTION:PLAN markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Old plan content
<!-- SECTION:PLAN:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { implementationPlan: 'New plan content' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- SECTION:PLAN:BEGIN -->');
      expect(writtenContent).toContain('New plan content');
      expect(writtenContent).toContain('<!-- SECTION:PLAN:END -->');
      expect(writtenContent).not.toContain('Old plan content');
    });

    it('should add SECTION:PLAN markers when ## Implementation Plan header exists but markers do not', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Implementation Plan

Existing plan text without markers

## Acceptance Criteria
- [ ] #1 First criterion
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { implementationPlan: 'New plan content' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- SECTION:PLAN:BEGIN -->');
      expect(writtenContent).toContain('New plan content');
      expect(writtenContent).toContain('<!-- SECTION:PLAN:END -->');
      expect(writtenContent).toContain('## Acceptance Criteria');
    });

    it('should create new ## Implementation Plan section when nothing exists', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

Some description
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { implementationPlan: 'Brand new plan' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('## Implementation Plan');
      expect(writtenContent).toContain('<!-- SECTION:PLAN:BEGIN -->');
      expect(writtenContent).toContain('Brand new plan');
      expect(writtenContent).toContain('<!-- SECTION:PLAN:END -->');
    });

    it('should update implementationNotes between existing SECTION:NOTES markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Old notes
<!-- SECTION:NOTES:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { implementationNotes: 'Updated notes' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- SECTION:NOTES:BEGIN -->');
      expect(writtenContent).toContain('Updated notes');
      expect(writtenContent).toContain('<!-- SECTION:NOTES:END -->');
      expect(writtenContent).not.toContain('Old notes');
    });

    it('should create new ## Implementation Notes section when nothing exists', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

Some description
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { implementationNotes: 'Brand new notes' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('## Implementation Notes');
      expect(writtenContent).toContain('<!-- SECTION:NOTES:BEGIN -->');
      expect(writtenContent).toContain('Brand new notes');
      expect(writtenContent).toContain('<!-- SECTION:NOTES:END -->');
    });

    it('should update finalSummary between existing SECTION:FINAL_SUMMARY markers', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Old summary
<!-- SECTION:FINAL_SUMMARY:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { finalSummary: 'Updated summary' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- SECTION:FINAL_SUMMARY:BEGIN -->');
      expect(writtenContent).toContain('Updated summary');
      expect(writtenContent).toContain('<!-- SECTION:FINAL_SUMMARY:END -->');
      expect(writtenContent).not.toContain('Old summary');
    });

    it('should create new ## Final Summary section when nothing exists', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Description

Some description
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { finalSummary: 'Brand new summary' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('## Final Summary');
      expect(writtenContent).toContain('<!-- SECTION:FINAL_SUMMARY:BEGIN -->');
      expect(writtenContent).toContain('Brand new summary');
      expect(writtenContent).toContain('<!-- SECTION:FINAL_SUMMARY:END -->');
    });

    it('should handle ## Notes header variant (legacy)', async () => {
      const content = `---
id: TASK-1
title: Test
status: To Do
---

## Notes

Some legacy notes without markers

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Summary
<!-- SECTION:FINAL_SUMMARY:END -->
`;
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask(
        'TASK-1',
        { implementationNotes: 'Updated legacy notes' },
        mockParser
      );

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('<!-- SECTION:NOTES:BEGIN -->');
      expect(writtenContent).toContain('Updated legacy notes');
      expect(writtenContent).toContain('<!-- SECTION:NOTES:END -->');
      expect(writtenContent).toContain('## Final Summary');
    });
  });

  describe('line ending preservation', () => {
    it('detectCRLF should detect CRLF line endings', () => {
      expect(detectCRLF('line1\r\nline2')).toBe(true);
      expect(detectCRLF('line1\nline2')).toBe(false);
      expect(detectCRLF('')).toBe(false);
    });

    it('normalizeToLF should convert CRLF to LF', () => {
      expect(normalizeToLF('line1\r\nline2\r\n')).toBe('line1\nline2\n');
      expect(normalizeToLF('line1\nline2\n')).toBe('line1\nline2\n');
    });

    it('restoreLineEndings should restore CRLF when useCRLF is true', () => {
      expect(restoreLineEndings('line1\nline2\n', true)).toBe('line1\r\nline2\r\n');
      expect(restoreLineEndings('line1\nline2\n', false)).toBe('line1\nline2\n');
    });

    it('should preserve CRLF line endings when updating tasks', async () => {
      const content =
        '---\r\nid: TASK-1\r\ntitle: Test\r\nstatus: To Do\r\n---\r\n\r\n## Description\r\nHello\r\n';
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('\r\n');
      expect(writtenContent).toContain('status: Done');
    });

    it('should preserve LF line endings when updating tasks', async () => {
      const content = '---\nid: TASK-1\ntitle: Test\nstatus: To Do\n---\n\n## Description\nHello\n';
      vi.mocked(fs.readFileSync).mockReturnValue(content);
      mockReaddirSync(['task-1.md']);

      await writer.updateTask('TASK-1', { status: 'Done' }, mockParser);

      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).not.toContain('\r\n');
      expect(writtenContent).toContain('status: Done');
    });
  });

  describe('demoteTask', () => {
    it('should demote a task to a draft', async () => {
      const taskContent =
        '---\nid: TASK-5\ntitle: Some Task\nstatus: In Progress\n---\n\n## Description\nContent\n';
      vi.mocked(fs.readFileSync).mockReturnValue(taskContent);
      mockReaddirSync(['task-5 - Some-Task.md']);
      vi.mocked(fs.existsSync).mockImplementation(
        (p) => !String(p).endsWith('.md') || String(p).includes('task-5')
      );

      const newDraftId = await writer.demoteTask('TASK-5', mockParser);

      expect(newDraftId).toBe('DRAFT-1');
      expect(fs.renameSync).toHaveBeenCalled();
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('id: DRAFT-1');
      expect(writtenContent).toContain('status: Draft');
    });
  });

  describe('cross-branch ID collision prevention', () => {
    it('should skip IDs already used on other branches', async () => {
      mockReaddirSync(['task-1 - First.md', 'task-2 - Second.md']);
      vi.mocked(fs.existsSync).mockReturnValue(true);
      vi.mocked(fs.readFileSync).mockReturnValue('');

      const result = await writer.createTask(
        '/fake/backlog',
        { title: 'New Task' },
        undefined,
        ['TASK-3', 'TASK-5'] // cross-branch IDs
      );

      // Should skip TASK-1, TASK-2 (local), TASK-3, TASK-5 (cross-branch) → TASK-6
      expect(result.id).toBe('TASK-6');
    });
  });

  describe('document CRUD', () => {
    it('should create a new document', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      vi.mocked(fs.readdirSync).mockReturnValue([] as unknown as ReturnType<typeof fs.readdirSync>);

      const result = await writer.createDocument('/fake/backlog', 'API Reference', {
        type: 'guide',
        tags: ['api'],
      });

      expect(result.id).toBe('DOC-001');
      expect(fs.writeFileSync).toHaveBeenCalled();
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('title: API Reference');
      expect(writtenContent).toContain('type: guide');
    });

    it('should delete a document', async () => {
      vi.spyOn(mockParser, 'getDocument').mockResolvedValue({
        id: 'DOC-001',
        title: 'Test',
        tags: [],
        content: 'Content',
        filePath: '/fake/backlog/docs/doc-001 - Test.md',
      });

      await writer.deleteDocument('DOC-001', mockParser);

      expect(fs.unlinkSync).toHaveBeenCalledWith('/fake/backlog/docs/doc-001 - Test.md');
    });
  });

  describe('decision CRUD', () => {
    it('should create a new decision', async () => {
      vi.mocked(fs.existsSync).mockReturnValue(false);
      vi.mocked(fs.readdirSync).mockReturnValue([] as unknown as ReturnType<typeof fs.readdirSync>);

      const result = await writer.createDecision('/fake/backlog', 'Use React', {
        status: 'proposed',
        context: 'We need a UI framework',
      });

      expect(result.id).toBe('DECISION-001');
      expect(fs.writeFileSync).toHaveBeenCalled();
      const writtenContent = vi.mocked(fs.writeFileSync).mock.calls[0][1] as string;
      expect(writtenContent).toContain('title: Use React');
      expect(writtenContent).toContain('status: proposed');
      expect(writtenContent).toContain('## Context');
      expect(writtenContent).toContain('We need a UI framework');
      expect(writtenContent).toContain('## Decision');
      expect(writtenContent).toContain('## Consequences');
      expect(writtenContent).toContain('## Alternatives');
    });

    it('should delete a decision', async () => {
      vi.spyOn(mockParser, 'getDecision').mockResolvedValue({
        id: 'DECISION-001',
        title: 'Test',
        filePath: '/fake/backlog/decisions/decision-001 - Test.md',
      });

      await writer.deleteDecision('DECISION-001', mockParser);

      expect(fs.unlinkSync).toHaveBeenCalledWith('/fake/backlog/decisions/decision-001 - Test.md');
    });
  });

  describe('milestone lifecycle', () => {
    it('should archive a milestone', async () => {
      // Mock getMilestones to return a milestone
      vi.spyOn(mockParser, 'getMilestones').mockResolvedValue([{ id: 'm-1', name: 'v1.0' }]);
      vi.spyOn(mockParser, 'getBacklogPath').mockReturnValue('/fake/backlog');
      vi.mocked(fs.readdirSync).mockReturnValue(['m-1 - v1.0.md'] as unknown as ReturnType<
        typeof fs.readdirSync
      >);
      vi.mocked(fs.existsSync).mockReturnValue(true);

      await writer.archiveMilestone('m-1', mockParser);

      expect(fs.renameSync).toHaveBeenCalled();
    });

    it('should delete a milestone', async () => {
      vi.spyOn(mockParser, 'getMilestones').mockResolvedValue([{ id: 'm-1', name: 'v1.0' }]);
      vi.spyOn(mockParser, 'getBacklogPath').mockReturnValue('/fake/backlog');
      vi.mocked(fs.readdirSync).mockReturnValue(['m-1 - v1.0.md'] as unknown as ReturnType<
        typeof fs.readdirSync
      >);
      vi.mocked(fs.existsSync).mockReturnValue(true);

      await writer.deleteMilestone('m-1', mockParser);

      expect(fs.unlinkSync).toHaveBeenCalled();
    });
  });
});
