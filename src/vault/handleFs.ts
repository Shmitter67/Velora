import { basename, dirname } from '../util/path';
import type { Entry, Stat, VaultFS } from './types';

// Folders that are never useful to browse and can be enormous.
const SKIP = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information']);
const MAX_DEPTH = 14;

type Dir = any; // FileSystemDirectoryHandle (typings for the newer methods are incomplete)

async function walk(dir: Dir, prefix: string, depth: number): Promise<Entry[]> {
  const out: Entry[] = [];
  const pending: Promise<void>[] = [];
  for await (const [name, handle] of dir.entries()) {
    if (name.startsWith('.') || SKIP.has(name)) continue;
    const path = prefix ? `${prefix}/${name}` : name;
    if (handle.kind === 'directory') {
      const entry: Entry = { path, name, kind: 'dir', children: [] };
      out.push(entry);
      if (depth < MAX_DEPTH) {
        pending.push(
          walk(handle, path, depth + 1).then(
            (c) => void (entry.children = c),
            () => undefined,
          ),
        );
      }
    } else {
      out.push({ path, name, kind: 'file' });
    }
  }
  await Promise.all(pending);
  out.sort((a, b) =>
    a.kind !== b.kind
      ? a.kind === 'dir'
        ? -1
        : 1
      : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  );
  return out;
}

/** VaultFS over a folder handle: a picked local folder, or the browser's private storage. */
export class HandleFS implements VaultFS {
  constructor(private root: Dir) {}

  private async dir(path: string, create = false): Promise<Dir> {
    let d = this.root;
    for (const part of path.split('/').filter(Boolean)) {
      d = await d.getDirectoryHandle(part, { create });
    }
    return d;
  }

  private async file(path: string, create = false): Promise<any> {
    const d = await this.dir(dirname(path), create);
    return d.getFileHandle(basename(path), { create });
  }

  tree() {
    return walk(this.root, '', 0);
  }

  async readBlob(path: string): Promise<File> {
    return (await this.file(path)).getFile();
  }

  async readText(path: string) {
    return (await this.readBlob(path)).text();
  }

  async stat(path: string): Promise<Stat | null> {
    try {
      const f = await this.readBlob(path);
      return { mtime: f.lastModified, size: f.size };
    } catch {
      return null;
    }
  }

  async write(path: string, data: string | Blob) {
    const handle = await this.file(path, true);
    const w = await handle.createWritable();
    await w.write(data);
    await w.close();
  }

  async mkdir(path: string) {
    await this.dir(path, true);
  }

  async remove(path: string) {
    const d = await this.dir(dirname(path));
    await d.removeEntry(basename(path), { recursive: true });
  }

  /** Move a file or a whole folder. Browsers can't move folders directly, so it's copy then remove. */
  async rename(from: string, to: string) {
    let source: Dir | null = null;
    try {
      source = await (await this.dir(dirname(from))).getDirectoryHandle(basename(from));
    } catch {
      /* not a folder */
    }
    if (source) await this.copyDir(source, to);
    else await this.write(to, await this.readBlob(from));
    await this.remove(from);
  }

  private async copyDir(source: Dir, to: string) {
    await this.mkdir(to);
    for await (const [name, handle] of source.entries()) {
      if (handle.kind === 'directory') await this.copyDir(handle, `${to}/${name}`);
      else await this.write(`${to}/${name}`, await handle.getFile());
    }
  }
}
