import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { basename, dirname, extname, isExternal, join, normalize, safeDecode } from '../util/path';
import { movedPath, rewriteLinks } from '../vault/links';
import { CALENDAR, CalendarView } from './CalendarView';
import { flushAll } from './useTextDoc';
import {
  applyConfig,
  DEFAULT_CONFIG,
  LEGACY_DIR,
  PATH_SETTINGS,
  loadConfig,
  loadCss,
  purgeTrash,
  saveConfig,
  SYSTEM_DIR,
  TRASH_DIR,
  type VaultConfig,
} from '../vault/config';
import type { Entry, OpenVault } from '../vault/types';
import type { Ctx } from './context';
import { ContextMenu, type MenuState } from './ContextMenu';
import { ask } from './dialogs';
import { FileTree } from './FileTree';
import { FileView } from './views';
import { Settings } from './Settings';

const HOME_FILES = ['Home.md', 'Welcome.md', 'README.md', 'index.md', 'index.html'];
const isNarrow = () => window.innerWidth < 760;

const pathFromHash = () => normalize(safeDecode(location.hash.replace(/^#\/?/, '')));
const hashFor = (p: string) => '#/' + p.split('/').map(encodeURIComponent).join('/');
const inside = (path: string, dir: string) => path === dir || path.startsWith(dir + '/');

function flatten(entries: Entry[], out: string[] = []): string[] {
  for (const e of entries) {
    if (e.kind === 'file') out.push(e.path);
    else if (e.children) flatten(e.children, out);
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** UTC timestamp used to name trash entries; purgeTrash reads it back. */
function stamp() {
  return new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

export function Workspace({ vault, onSwitch }: { vault: OpenVault; onSwitch: () => void }) {
  const fs = vault.fs;
  const [tree, setTree] = useState<Entry[] | null>(null);
  const [config, setConfigState] = useState<VaultConfig>(DEFAULT_CONFIG);
  const [openPath, setOpenPath] = useState(pathFromHash);
  const [filter, setFilter] = useState('');
  const [sidebar, setSidebar] = useState(!isNarrow());
  const [settings, setSettings] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const expKey = `velora:expanded:${vault.id}`;
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(expKey) ?? '[]'));
    } catch {
      return new Set();
    }
  });

  // Notes known to have a canvas layer. Learned as notes are opened, remembered per browser.
  const canvasKey = `velora:canvas:${vault.id}`;
  const [canvasNotes, setCanvasNotes] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(canvasKey) ?? '[]'));
    } catch {
      return new Set();
    }
  });

  const configRef = useRef(config);
  configRef.current = config;
  const focusNext = useRef('');

  const files = useMemo(() => (tree ? flatten(tree) : []), [tree]);

  // Lookup tables for resolving links: exact path first, then file name anywhere in the vault.
  const lookup = useMemo(() => {
    const byPath = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const f of files) {
      byPath.set(f.toLowerCase(), f);
      const n = basename(f).toLowerCase();
      const prev = byName.get(n);
      if (!prev || f.length < prev.length) byName.set(n, f);
    }
    return { byPath, byName };
  }, [files]);
  const lookupRef = useRef(lookup);
  lookupRef.current = lookup;

  const folders = useMemo(() => {
    const set = new Set<string>();
    const walk = (entries: Entry[]) => {
      for (const e of entries) {
        if (e.kind !== 'dir') continue;
        set.add(e.path.toLowerCase());
        walk(e.children ?? []);
      }
    };
    if (tree) walk(tree);
    return set;
  }, [tree]);
  const foldersRef = useRef(folders);
  foldersRef.current = folders;

  /** Is there already a file or folder at this path? Moves must never merge into or overwrite one. */
  const taken = useCallback(
    async (path: string) =>
      lookupRef.current.byPath.has(path.toLowerCase()) ||
      foldersRef.current.has(path.toLowerCase()) ||
      !!(await fs.stat(path)),
    [fs],
  );

  const refresh = useCallback(async () => {
    try {
      setTree(await fs.tree());
    } catch {
      setTree((t) => t ?? []);
    }
  }, [fs]);

  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    const t = window.setInterval(() => !document.hidden && refresh(), 20000);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(t);
    };
  }, [refresh]);

  useEffect(() => {
    (async () => {
      // Vaults opened before the rename keep their system folder under the old name: carry it over.
      const top = await fs.tree().catch(() => []);
      const has = (name: string) => top.some((e) => e.kind === 'dir' && e.path === name);
      if (has(LEGACY_DIR) && !has(SYSTEM_DIR)) {
        const before = flatten(top);
        await fs.rename(LEGACY_DIR, SYSTEM_DIR);
        await rewriteLinks(fs, before, LEGACY_DIR, SYSTEM_DIR);
        const moved = (await loadConfig(fs)).config;
        const patch: Partial<VaultConfig> = {};
        for (const key of PATH_SETTINGS) {
          if (movedPath(moved[key], LEGACY_DIR, SYSTEM_DIR) !== moved[key]) {
            patch[key] = movedPath(moved[key], LEGACY_DIR, SYSTEM_DIR);
          }
        }
        if (Object.keys(patch).length) await saveConfig(fs, { ...moved, ...patch });
        refresh();
      }
      const { config, css } = await loadConfig(fs);
      configRef.current = config;
      setConfigState(config);
      applyConfig(config, css);
      purgeTrash(fs, config.trashDays).catch(() => undefined);
    })();
    document.title = `${vault.name} · Velora`;
    return () => applyConfig(DEFAULT_CONFIG, '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fs, vault.name]);

  useEffect(() => {
    const onHash = () => setOpenPath(pathFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const open = useCallback((path: string) => {
    location.hash = hashFor(path);
    if (isNarrow()) setSidebar(false);
  }, []);

  // With nothing open, return to this vault's last file, or its home note.
  const lastKey = `velora:open:${vault.id}`;
  useEffect(() => {
    if (openPath) return localStorage.setItem(lastKey, openPath);
    if (!tree) return;
    const last = localStorage.getItem(lastKey)?.toLowerCase();
    const home = HOME_FILES.map((h) => h.toLowerCase()).find((h) => lookup.byPath.has(h));
    const target = (last && lookup.byPath.get(last)) || (home && lookup.byPath.get(home));
    if (target) open(target);
  }, [tree, openPath, lookup, open, lastKey]);

  // Keep the open file visible in the tree.
  useEffect(() => {
    if (!openPath.includes('/')) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      let d = dirname(openPath);
      while (d) {
        next.add(d);
        d = dirname(d);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [openPath]);

  useEffect(() => {
    localStorage.setItem(expKey, JSON.stringify([...expanded]));
  }, [expanded, expKey]);

  const urlCache = useRef(new Map<string, { mtime: number; url: string }>());
  useEffect(() => {
    const cache = urlCache.current;
    return () => cache.forEach((v) => URL.revokeObjectURL(v.url));
  }, []);

  const saveTimer = useRef<number | undefined>(undefined);
  const setConfig = useCallback(
    (patch: Partial<VaultConfig>) => {
      const next = { ...configRef.current, ...patch };
      configRef.current = next;
      setConfigState(next);
      loadCss(fs).then((css) => applyConfig(next, css));
      // Colour pickers fire many changes a second; write the file once they settle.
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => saveConfig(fs, configRef.current), 400);
    },
    [fs],
  );

  const filesRef = useRef(files);
  filesRef.current = files;

  /**
   * Move or rename a file or folder. Everything that refers to it follows: links in other
   * notes, cards on canvases, settings that name it, and the page that's open.
   */
  const relocate = useCallback(
    async (from: string, to: string) => {
      await flushAll();
      const current = pathFromHash();
      const before = filesRef.current;
      await fs.rename(from, to);
      await rewriteLinks(fs, before, from, to);

      const patch: Partial<VaultConfig> = {};
      for (const key of PATH_SETTINGS) {
        const value = configRef.current[key];
        if (movedPath(value, from, to) !== value) patch[key] = movedPath(value, from, to);
      }
      if (Object.keys(patch).length) setConfig(patch);

      // Data that HTML pages saved is filed under the page's path.
      const storage = (p: string) => `${SYSTEM_DIR}/storage/${p.replace(/\//g, '__')}.json`;
      for (const old of before) {
        if (!/\.html?$/i.test(old) || movedPath(old, from, to) === old) continue;
        if (await fs.stat(storage(old))) await fs.rename(storage(old), storage(movedPath(old, from, to)));
      }

      await refresh();
      if (inside(current, from)) open(movedPath(current, from, to));
    },
    [fs, refresh, open, setConfig],
  );

  const ctx = useMemo<Ctx>(() => {
    const findFile = (target: string, from: string): string | null => {
      const t = safeDecode(target.split('#')[0].split('?')[0]).trim();
      if (!t) return from;
      const { byPath, byName } = lookupRef.current;
      const candidates = t.startsWith('/') ? [normalize(t)] : [join(dirname(from), t), normalize(t)];
      for (const c of candidates) {
        for (const suffix of ['', '.md', '.html']) {
          const hit = byPath.get((c + suffix).toLowerCase());
          if (hit) return hit;
        }
      }
      const name = basename(normalize(t)).toLowerCase();
      return byName.get(name) ?? byName.get(name + '.md') ?? null;
    };

    const createAndOpen = async (path: string, content: string) => {
      await fs.write(path, content);
      await refresh();
      open(path);
    };

    return {
      fs,
      config,
      findFile,
      async resolveAsset(src, from) {
        // The file list can lag behind the disk (an image pasted a moment ago, a file an agent
        // just wrote), so fall back to asking the disk for the path exactly as written.
        const clean = safeDecode(src.split('#')[0].split('?')[0]).trim();
        const direct = clean.startsWith('/') ? normalize(clean) : join(dirname(from), clean);
        let path = findFile(src, from);
        let st = path ? await fs.stat(path) : null;
        if (!st && clean) {
          path = direct;
          st = await fs.stat(direct);
        }
        if (!path || !st) return null;
        const hit = urlCache.current.get(path);
        if (hit && hit.mtime === st.mtime) return hit.url;
        if (hit) URL.revokeObjectURL(hit.url);
        const url = URL.createObjectURL(await fs.readBlob(path));
        urlCache.current.set(path, { mtime: st.mtime, url });
        return url;
      },
      async openLink(target, from) {
        if (isExternal(target)) {
          window.open(target, '_blank', 'noopener,noreferrer');
          return;
        }
        const path = findFile(target, from);
        if (path) return open(path);
        const clean = safeDecode(target.split('#')[0]).trim();
        const ext = extname(clean);
        if (ext && ext !== 'md') {
          // The file list may be stale (a file an agent just created): check the disk before giving up.
          const direct = join(dirname(from), clean);
          if (await fs.stat(direct)) return open(direct);
          return void ask.alert('File not found', `"${clean}" isn't in this vault.`);
        }
        const dest = join(dirname(from), ext ? clean : clean + '.md');
        if (await fs.stat(dest)) return open(dest);
        if (await ask.confirm(`Create "${clean}"?`, `It doesn't exist yet. It will be created at ${dest}.`, 'Create')) {
          createAndOpen(dest, `# ${basename(dest).replace(/\.md$/, '')}\n\n`);
        }
      },
      toggleSidebar: () => setSidebar((s) => !s),
      async renameFile(path) {
        const name = (await ask.prompt('Rename', basename(path), undefined, 'Rename'))?.trim();
        if (!name || name === basename(path)) return;
        if (/[\\/]/.test(name)) return void ask.alert("Names can't contain slashes");
        const dest = join(dirname(path), name);
        if (dest.toLowerCase() !== path.toLowerCase() && (await taken(dest))) {
          return void ask.alert('Name already in use', `${dest} already exists.`);
        }
        await relocate(path, dest);
      },
      async deleteFile(path) {
        const days = configRef.current.trashDays;
        const ok = await ask.confirm(
          `Move "${basename(path)}" to trash?`,
          days > 0
            ? `It can be restored from ${TRASH_DIR} for ${days} days, then it's deleted for good.`
            : `It can be restored from ${TRASH_DIR}.`,
          'Move to trash',
        );
        if (!ok) return;
        await flushAll();
        const current = pathFromHash();
        await fs.rename(path, `${TRASH_DIR}/${stamp()}-${basename(path)}`);
        await refresh();
        if (inside(current, path)) {
          localStorage.removeItem(lastKey);
          location.hash = '';
        }
      },
      setConfig,
      setCanvas(path, on) {
        setCanvasNotes((prev) => {
          if (prev.has(path) === on) return prev;
          const next = new Set(prev);
          if (on) next.add(path);
          else next.delete(path);
          localStorage.setItem(canvasKey, JSON.stringify([...next]));
          return next;
        });
      },
      takeFocus(path) {
        if (focusNext.current !== path) return false;
        focusNext.current = '';
        return true;
      },
    };
  }, [fs, config, open, refresh, relocate, taken, lastKey, setConfig]);

  const currentDir = () => (openPath ? dirname(openPath) : '');

  const newFile = async (dir = currentDir()) => {
    const name = (
      await ask.prompt(
        `New file in ${dir || 'the vault root'}`,
        'Untitled',
        'A name with no extension becomes a Markdown note. "board.canvas", "page.html" or "data.csv" also work.',
        'Create',
      )
    )?.trim();
    if (!name || /[\\]/.test(name)) return;
    const path = join(dir, extname(name) ? name : name + '.md');
    if (!(await fs.stat(path))) {
      const ext = extname(path);
      const title = basename(path).replace(/\.[^.]+$/, '');
      const content =
        ext === 'md'
          ? `# ${title}\n\n`
          : ext === 'html'
            ? `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<title>${title}</title>\n</head>\n<body>\n  <h1>${title}</h1>\n</body>\n</html>\n`
            : ext === 'canvas'
              ? '{\n\t"nodes": [],\n\t"edges": []\n}\n'
              : '';
      await fs.write(path, content);
      focusNext.current = path;
      await refresh();
    }
    open(path);
  };

  const newFolder = async (dir = currentDir()) => {
    const name = (await ask.prompt(`New folder in ${dir || 'the vault root'}`, '', undefined, 'Create'))?.trim();
    if (!name || /[\\]/.test(name)) return;
    const path = join(dir, name);
    await fs.mkdir(path);
    setExpanded((p) => new Set(p).add(path));
    await refresh();
  };

  /** A new note named after the current date and time, ready to type in. */
  const quickNote = useCallback(async () => {
    const d = new Date();
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const folder = configRef.current.quickNotesFolder;
    let name = `${day} ${pad(d.getHours())}${pad(d.getMinutes())}`;
    if (await fs.stat(join(folder, name + '.md'))) name += pad(d.getSeconds());
    const path = join(folder, name + '.md');
    await fs.write(path, `# ${day} ${pad(d.getHours())}:${pad(d.getMinutes())}\n\n`);
    focusNext.current = path;
    await refresh();
    open(path);
  }, [fs, refresh, open]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyN') {
        e.preventDefault();
        quickNote();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickNote]);

  const move = async (from: string, destDir: string) => {
    const dest = join(destDir, basename(from));
    if (dest === from) return;
    if (inside(destDir, from)) return void ask.alert("A folder can't be moved into itself");
    if (from === SYSTEM_DIR) return;
    if (await taken(dest)) {
      return void ask.alert('Already there', `${destDir || 'The vault root'} already has "${basename(from)}".`);
    }
    if (destDir) setExpanded((p) => new Set(p).add(destDir));
    await relocate(from, dest);
  };

  const openMenu = (e: MouseEvent, entry: Entry | null) => {
    const items = !entry
      ? [
          { label: 'New file', run: () => newFile('') },
          { label: 'New folder', run: () => newFolder('') },
          { label: 'Quick note', run: quickNote },
        ]
      : entry.kind === 'dir'
        ? [
            { label: 'New file here', run: () => newFile(entry.path) },
            { label: 'New folder here', run: () => newFolder(entry.path) },
            { label: 'Rename', run: () => ctx.renameFile(entry.path) },
            { label: 'Delete', run: () => ctx.deleteFile(entry.path), danger: true },
          ]
        : [
            { label: 'Open', run: () => open(entry.path) },
            { label: 'Rename', run: () => ctx.renameFile(entry.path) },
            { label: 'Delete', run: () => ctx.deleteFile(entry.path), danger: true },
          ];
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const toggle = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const exists = !tree || openPath === CALENDAR || lookup.byPath.has(openPath.toLowerCase());

  // A file made outside the app (by an agent or a sync client) may not be in the tree yet: look again once.
  const retried = useRef('');
  useEffect(() => {
    if (openPath && !exists && retried.current !== openPath) {
      retried.current = openPath;
      refresh();
    }
  }, [openPath, exists, refresh]);

  const visible = (f: string) => config.showSystem || !inside(f, SYSTEM_DIR);
  const userFiles = files.filter((f) => !inside(f, SYSTEM_DIR));

  return (
    <div className={`app${sidebar ? '' : ' no-sidebar'}`}>
      {sidebar && <div className="scrim" onClick={() => setSidebar(false)} />}
      <aside className="sidebar">
        <div className="side-head">
          <button className="vault-switch" onClick={onSwitch} title="Switch vault">
            <span className="vault-name">{vault.name}</span>
            <span className="muted small">Switch</span>
          </button>
        </div>
        <div className="side-tools">
          <input
            className="filter"
            placeholder="Find a file…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="tool-row">
            <button onClick={() => newFile()}>New file</button>
            <button onClick={() => newFolder()}>New folder</button>
            <button onClick={quickNote} title="New note named after the date and time (Alt+N)">
              Quick note
            </button>
          </div>
        </div>
        <button
          className={`tree-row special${openPath === CALENDAR ? ' active' : ''}`}
          onClick={() => open(CALENDAR)}
        >
          <span className="caret" />
          <span className="tree-name">Calendar</span>
        </button>
        <div className="side-scroll">
          {tree ? (
            <FileTree
              entries={tree.filter((e) => visible(e.path))}
              files={files.filter(visible)}
              openPath={openPath}
              canvasNotes={canvasNotes}
              filter={filter}
              expanded={expanded}
              onToggle={toggle}
              onOpen={open}
              onMove={move}
              onMenu={openMenu}
            />
          ) : (
            <div className="tree-empty">Reading folder…</div>
          )}
        </div>
        <div className="side-foot">
          <button className="ghost" onClick={() => setSettings(true)}>
            Vault settings
          </button>
          <button className="ghost small" onClick={refresh} title="Re-read the folder from disk">
            {userFiles.length} files ↻
          </button>
        </div>
      </aside>

      <main className="main">
        {!openPath ? (
          <div className="empty">
            <button className="ghost show-narrow" onClick={() => setSidebar(true)}>
              Browse files
            </button>
            <p className="muted">Select a file, or create one.</p>
          </div>
        ) : !exists ? (
          <div className="empty">
            <button className="ghost show-narrow" onClick={() => setSidebar(true)}>
              Browse files
            </button>
            <p className="muted">{openPath} isn't in this vault.</p>
          </div>
        ) : openPath === CALENDAR ? (
          <CalendarView ctx={ctx} files={files} />
        ) : (
          <FileView key={openPath} ctx={ctx} path={openPath} />
        )}
      </main>

      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
      {settings && <Settings ctx={ctx} vaultName={vault.name} demo={vault.demo} onClose={() => setSettings(false)} />}
    </div>
  );
}
