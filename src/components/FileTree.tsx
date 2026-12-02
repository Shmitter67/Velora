import { useState, type DragEvent, type MouseEvent } from 'react';
import { dirname, extname } from '../util/path';
import type { Entry } from '../vault/types';

interface Props {
  entries: Entry[];
  files: string[];
  openPath: string;
  /** Notes with a canvas layer, which get the same badge as .canvas files. */
  canvasNotes: Set<string>;
  filter: string;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  onOpen: (path: string) => void;
  /** Move `path` into the folder `destDir` ('' is the vault root). */
  onMove: (path: string, destDir: string) => void;
  /** Right-click (or long-press) on an entry, or on empty space when `entry` is null. */
  onMenu: (e: MouseEvent, entry: Entry | null) => void;
}

interface Shared extends Props {
  over: string | null;
  setOver: (path: string | null) => void;
}

const DRAG_TYPE = 'text/x-velora-path';

const label = (name: string) => (extname(name) === 'md' ? name.slice(0, -3) : name);

function Badge({ name, canvas }: { name: string; canvas?: boolean }) {
  const ext = extname(name);
  if (canvas) return <span className="ext">canvas</span>;
  if (ext === 'md' || !ext) return null;
  return <span className="ext">{ext}</span>;
}

/** Drag-and-drop handlers for a row. Dropping on a file means "into that file's folder". */
function dnd(p: Shared, entry: Entry) {
  const target = entry.kind === 'dir' ? entry.path : dirname(entry.path);
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, entry.path);
      e.dataTransfer.effectAllowed = 'move';
    },
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (p.over !== target) p.setOver(target);
    },
    onDrop: (e: DragEvent) => {
      const from = e.dataTransfer.getData(DRAG_TYPE);
      if (!from) return;
      e.preventDefault();
      e.stopPropagation();
      p.setOver(null);
      p.onMove(from, target);
    },
    onDragEnd: () => p.setOver(null),
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      p.onMenu(e, entry);
    },
  };
}

function Node({ entry, depth, p }: { entry: Entry; depth: number; p: Shared }) {
  const pad = { paddingLeft: 10 + depth * 14 };
  if (entry.kind === 'dir') {
    const open = p.expanded.has(entry.path);
    return (
      <>
        <button
          className={`tree-row dir${p.over === entry.path ? ' drop' : ''}`}
          style={pad}
          onClick={() => p.onToggle(entry.path)}
          {...dnd(p, entry)}
        >
          <span className={`caret${open ? ' open' : ''}`}>›</span>
          <span className="tree-name">{entry.name}</span>
        </button>
        {open && entry.children?.map((c) => <Node key={c.path} entry={c} depth={depth + 1} p={p} />)}
      </>
    );
  }
  return (
    <button
      className={`tree-row file${entry.path === p.openPath ? ' active' : ''}`}
      style={pad}
      onClick={() => p.onOpen(entry.path)}
      {...dnd(p, entry)}
    >
      <span className="caret" />
      <span className="tree-name">{label(entry.name)}</span>
      <Badge name={entry.name} canvas={p.canvasNotes.has(entry.path)} />
    </button>
  );
}

export function FileTree(props: Props) {
  const [over, setOver] = useState<string | null>(null);
  const p: Shared = { ...props, over, setOver };
  const q = p.filter.trim().toLowerCase();

  if (q) {
    const hits = p.files.filter((f) => f.toLowerCase().includes(q)).slice(0, 200);
    if (!hits.length) return <div className="tree-empty">No files match.</div>;
    return (
      <div className="tree">
        {hits.map((path) => (
          <button
            key={path}
            className={`tree-row file hit${path === p.openPath ? ' active' : ''}`}
            onClick={() => p.onOpen(path)}
          >
            <span className="tree-name">{label(path.slice(path.lastIndexOf('/') + 1))}</span>
            <span className="hit-dir">{path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''}</span>
          </button>
        ))}
      </div>
    );
  }

  // Empty space below the rows is the vault root: a drop target and a place to right-click.
  return (
    <div
      className={`tree${over === '' ? ' drop-root' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (over !== '') setOver('');
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setOver(null);
      }}
      onDrop={(e) => {
        const from = e.dataTransfer.getData(DRAG_TYPE);
        if (!from) return;
        e.preventDefault();
        setOver(null);
        p.onMove(from, '');
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        p.onMenu(e, null);
      }}
    >
      {p.entries.length ? (
        p.entries.map((e) => <Node key={e.path} entry={e} depth={0} p={p} />)
      ) : (
        <div className="tree-empty">This vault is empty. Create a note to start.</div>
      )}
    </div>
  );
}
