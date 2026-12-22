import { lstatSync, watch, type FSWatcher } from 'node:fs';
import { basename, join } from 'node:path';
import { localPath } from './storagePaths';
import type { RecordCatalog } from './recordLinks';

/**
 * The Linux workspace watcher can miss edits inside a newly created project
 * tree. Subscribe directly to the existing record directories while the panel
 * is open. Keep the workspace subscription for new folders and nested docs.
 */
export class RecordDirectoryWatchers {
  private readonly active = new Map<string, { identity: string; watcher: FSWatcher }>();

  constructor(private readonly refresh: () => void) {}

  sync(projects: RecordCatalog['projects']) {
    const desired = new Map<string, string>();
    for (const project of projects) {
      for (const folder of ['tasks', 'docs', 'decisions', 'archive/decisions']) {
        const dir = join(project.backlog, folder);
        if (!localPath(project.root, dir)) continue;
        try {
          const info = lstatSync(dir, { bigint: true, throwIfNoEntry: false });
          if (info?.isDirectory()) desired.set(dir, info.dev + ':' + info.ino);
        } catch {
          // An unavailable source contributes no links.
        }
      }
    }
    // Replacing a folder leaves an inotify watch on the old inode.
    for (const [dir, previous] of this.active) {
      if (desired.get(dir) === previous.identity) continue;
      this.active.delete(dir);
      previous.watcher.close();
    }
    for (const [dir, identity] of desired) {
      if (this.active.has(dir)) continue;
      try {
        const watcher = watch(dir, { persistent: false }, (event, name) => {
          if (this.active.get(dir)?.watcher !== watcher) return;
          if (!name || /\.md$/i.test(name) || (event === 'rename' && name === basename(dir)))
            this.refresh();
        });
        this.active.set(dir, { identity, watcher });
        watcher.on('error', () => {
          if (this.active.get(dir)?.watcher === watcher) this.active.delete(dir);
          watcher.close();
        });
      } catch {
        // The workspace watcher still works when native watches are exhausted.
      }
    }
  }
}
