import { useCallback, useEffect, useRef, useState } from 'react';
import type { VaultFS } from '../vault/types';

// Every open document's save function, so callers that are about to move or read files
// (rename, calendar scan, canvas conversion) can get pending edits onto disk first.
const savers = new Set<() => Promise<void>>();
export const flushAll = () => Promise.all([...savers].map((save) => save())).then(() => undefined);

export type DocStatus = 'loading' | 'saved' | 'dirty' | 'saving' | 'conflict' | 'error';

/**
 * Loads a text file, autosaves edits, and watches the file on disk.
 * If something else (an agent, a sync client) changes the file:
 *  - with no unsaved edits here, the new content is loaded;
 *  - with unsaved edits here, nothing is overwritten and the status becomes 'conflict'.
 */
export function useTextDoc(fs: VaultFS, path: string) {
  const [loaded, setLoaded] = useState<{ text: string; rev: number } | null>(null);
  const [status, setStatus] = useState<DocStatus>('loading');
  const text = useRef('');
  const dirty = useRef(false);
  const mtime = useRef(0);
  const busy = useRef(false);
  const alive = useRef(true);
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const t = await fs.readText(path);
      const st = await fs.stat(path);
      if (!alive.current) return;
      text.current = t;
      mtime.current = st?.mtime ?? 0;
      dirty.current = false;
      setLoaded((l) => ({ text: t, rev: (l?.rev ?? 0) + 1 }));
      setStatus('saved');
    } catch {
      if (alive.current) setStatus('error');
    }
  }, [fs, path]);

  const save = useCallback(
    async (force = false) => {
      if (!dirty.current || busy.current) return;
      busy.current = true;
      if (alive.current) setStatus('saving');
      try {
        const st = await fs.stat(path);
        if (!force && st && st.mtime !== mtime.current) {
          if (alive.current) setStatus('conflict');
          return;
        }
        const snapshot = text.current;
        await fs.write(path, snapshot);
        mtime.current = (await fs.stat(path))?.mtime ?? 0;
        if (text.current === snapshot) {
          dirty.current = false;
          if (alive.current) setStatus('saved');
        } else {
          timer.current = window.setTimeout(() => save(), 400);
        }
      } catch {
        if (alive.current) setStatus('error');
      } finally {
        busy.current = false;
      }
    },
    [fs, path],
  );

  const change = useCallback(
    (t: string) => {
      if (t === text.current) return;
      text.current = t;
      dirty.current = true;
      setStatus((s) => (s === 'conflict' ? s : 'dirty'));
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => save(), 700);
    },
    [save],
  );

  useEffect(() => {
    alive.current = true;
    load();
    const poll = window.setInterval(async () => {
      if (busy.current || document.hidden) return;
      const st = await fs.stat(path);
      if (!alive.current || !st || st.mtime === mtime.current) return;
      if (dirty.current) setStatus('conflict');
      else load();
    }, 2000);
    const flush = () => {
      if (document.hidden) save();
    };
    document.addEventListener('visibilitychange', flush);
    const saver = () => {
      window.clearTimeout(timer.current);
      return save();
    };
    savers.add(saver);
    return () => {
      savers.delete(saver);
      alive.current = false;
      window.clearInterval(poll);
      window.clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', flush);
      save(); // flush pending edits when leaving the file
    };
  }, [fs, path, load, save]);

  return {
    loaded,
    status,
    change,
    /** Current text, including edits not yet saved. */
    current: () => text.current,
    /** Re-mount the editor with the current text (used when switching edit modes). */
    remount: () => setLoaded((l) => ({ text: text.current, rev: (l?.rev ?? 0) + 1 })),
    reload: load,
    overwrite: () => save(true),
  };
}
