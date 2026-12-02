import { basename, dirname, extname, isExternal, join, normalize, relative, safeDecode, stripExt } from '../util/path';
import { TRASH_DIR } from './config';
import type { VaultFS } from './types';

/** Where `p` ends up when `from` (a file or folder) becomes `to`. */
export function movedPath(p: string, from: string, to: string): string {
  if (p === from) return to;
  return p.startsWith(from + '/') ? to + p.slice(from.length) : p;
}

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir + '/');

/**
 * After `from` has been moved or renamed to `to`, fix every reference to it:
 * Markdown links and images, [[wikilinks]], and file cards on canvases. Notes that
 * moved themselves also get their own relative links recalculated.
 *
 * `files` is the vault's file list from BEFORE the move. Returns how many files were changed.
 */
export async function rewriteLinks(fs: VaultFS, files: string[], from: string, to: string): Promise<number> {
  const fileSet = new Map<string, string>();
  const dirSet = new Set<string>();
  for (const f of files) {
    fileSet.set(f.toLowerCase(), f);
    for (let d = dirname(f); d; d = dirname(d)) dirSet.add(d.toLowerCase());
  }
  const fromIsFile = fileSet.has(from.toLowerCase());
  const oldName = basename(from);
  const newName = basename(to);
  const renamedNote = fromIsFile && oldName !== newName;

  /** The real pre-move path a written target refers to, or null if it points at nothing. */
  const real = (abs: string): { path: string; addedExt: string } | null => {
    const lower = abs.toLowerCase();
    if (fileSet.has(lower)) return { path: fileSet.get(lower)!, addedExt: '' };
    if (fileSet.has(lower + '.md')) return { path: fileSet.get(lower + '.md')!, addedExt: '.md' };
    if (dirSet.has(lower)) return { path: abs, addedExt: '' };
    return null;
  };

  let changed = 0;

  for (const oldPath of files) {
    const ext = extname(oldPath);
    if ((ext !== 'md' && ext !== 'canvas') || inside(oldPath, TRASH_DIR)) continue;
    const path = movedPath(oldPath, from, to);
    const selfMoved = path !== oldPath;

    let text: string;
    try {
      text = await fs.readText(path);
    } catch {
      continue;
    }

    // A path-style target as written in this file -> what it should be now, or null to leave it alone.
    const mapPath = (raw: string, rootRelative: boolean): string | null => {
      if (!raw || isExternal(raw) || raw.startsWith('#')) return null;
      const hash = raw.indexOf('#');
      const frag = hash >= 0 ? raw.slice(hash) : '';
      const clean = safeDecode(hash >= 0 ? raw.slice(0, hash) : raw);
      const absolute = clean.startsWith('/');
      const abs = absolute || rootRelative ? normalize(clean) : join(dirname(oldPath), clean);
      const hit = real(abs);
      if (!hit) return null;
      const target = movedPath(hit.path, from, to);
      if (!selfMoved && target === hit.path) return null;
      const written = hit.addedExt ? target.slice(0, -hit.addedExt.length) : target;
      if (rootRelative) return written + frag;
      return (absolute ? '/' + written : relative(dirname(path), written)) + frag;
    };

    const rewriteMarkdown = (md: string) =>
      md
        .replace(/(!?\[[^\]\n]*\]\()(<[^>\n]+>|[^)\s]+)/g, (whole, pre: string, target: string) => {
          const bare = target.startsWith('<') ? target.slice(1, -1) : target;
          const next = mapPath(bare.replace(/\\([()])/g, '$1'), false);
          return next === null ? whole : pre + encodeURI(next).replace(/[()]/g, '\\$&');
        })
        .replace(/(!?\[\[)([^\]\n|#]+)([^\]\n]*\]\])/g, (whole, pre: string, target: string, rest: string) => {
          const t = target.trim();
          if (t.includes('/')) {
            // Path-style wikilinks are written from the vault root.
            const next = mapPath(t, true);
            return next === null ? whole : pre + next + rest;
          }
          if (!renamedNote) return whole;
          const lower = t.toLowerCase();
          if (lower === oldName.toLowerCase()) return pre + newName + rest;
          if (extname(oldName) === 'md' && lower === stripExt(oldName).toLowerCase()) {
            return pre + (extname(newName) === 'md' ? stripExt(newName) : newName) + rest;
          }
          return whole;
        });

    let next = text;
    if (ext === 'md') next = rewriteMarkdown(text);
    else {
      try {
        const data = JSON.parse(text);
        let touched = false;
        for (const node of data.nodes ?? []) {
          if (node.type === 'file' && typeof node.file === 'string') {
            const moved = movedPath(node.file, from, to);
            if (moved !== node.file) {
              node.file = moved;
              touched = true;
            }
          } else if (node.type === 'text' && typeof node.text === 'string') {
            const t = rewriteMarkdown(node.text);
            if (t !== node.text) {
              node.text = t;
              touched = true;
            }
          }
        }
        if (touched) next = JSON.stringify(data, null, '\t');
      } catch {
        /* not valid JSON: leave it */
      }
    }

    if (next !== text) {
      await fs.write(path, next);
      changed++;
    }
  }
  return changed;
}
