import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import MarkdownIt from 'markdown-it';
import { gridSize, snap, snapOn } from '../editor/snap';
import { basename, extname } from '../util/path';
import { imageSize, imagesIn, saveAttachment } from './attachments';
import type { Ctx } from './context';
import { SnapMenu } from './SnapMenu';
import { useTextDoc } from './useTextDoc';
import { ConflictBanner, ViewBar, type ViewProps } from './views';

/*
 * A canvas is a page where cards sit at fixed positions instead of flowing like text.
 * The file is JSON Canvas (the open .canvas format Obsidian also uses): a list of nodes,
 * each with x, y, width and height. Text cards hold Markdown; file cards point at a vault file.
 */

interface CanvasNode {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  file?: string;
  url?: string;
  [key: string]: unknown;
}

interface CanvasData {
  nodes: CanvasNode[];
  edges?: unknown[];
  [key: string]: unknown;
}

/** A card before it has been given an id and a position. */
type NewNode = { type: string; width: number; height: number; text?: string; file?: string };

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const md = new MarkdownIt({ html: false, linkify: false });
const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16);

function parse(text: string): CanvasData {
  try {
    const data = JSON.parse(text || '{}');
    return { ...data, nodes: Array.isArray(data.nodes) ? data.nodes : [] };
  } catch {
    return { nodes: [] };
  }
}

export function CanvasView({ ctx, path }: ViewProps) {
  const doc = useTextDoc(ctx.fs, path);
  const [data, setData] = useState<CanvasData>({ nodes: [] });
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [, redraw] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;

  // Load, and reload when the file changes on disk (an agent rearranged or added cards).
  useEffect(() => {
    if (doc.loaded) setData(parse(doc.loaded.text));
  }, [doc.loaded]);

  // Cards may have negative coordinates; shift everything so the top-left card is in view.
  const origin = useMemo(() => {
    const nodes = doc.loaded ? parse(doc.loaded.text).nodes : [];
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    return { x: Math.max(0, -Math.min(0, ...xs)) + 40, y: Math.max(0, -Math.min(0, ...ys)) + 40 };
    // Fixed while the file is open so cards don't jump mid-drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.loaded]);

  const commit = (next: CanvasData) => {
    setData(next);
    doc.change(JSON.stringify(next, null, '\t'));
  };
  const update = (id: string, patch: Partial<CanvasNode>, save = true) => {
    const next = { ...dataRef.current, nodes: dataRef.current.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
    if (save) commit(next);
    else setData(next);
  };
  const remove = (id: string) => {
    commit({ ...dataRef.current, nodes: dataRef.current.nodes.filter((n) => n.id !== id) });
    setSelected(null);
  };

  /** Canvas coordinates of the middle of what's currently on screen. */
  const viewCentre = () => {
    const el = scroller.current!;
    return {
      x: el.scrollLeft + el.clientWidth / 2 - origin.x,
      y: el.scrollTop + el.clientHeight / 2 - origin.y,
    };
  };

  const add = (node: NewNode) => {
    const c = viewCentre();
    const full = {
      ...node,
      id: newId(),
      x: snap(c.x - node.width / 2),
      y: snap(c.y - node.height / 2),
    } as CanvasNode;
    commit({ ...dataRef.current, nodes: [...dataRef.current.nodes, full] });
    setSelected(full.id);
    return full;
  };

  const addImages = async (files: File[]) => {
    for (const file of files) {
      const dest = await saveAttachment(ctx, file);
      const size = await imageSize(file);
      const width = Math.min(size?.width ?? 320, 480);
      const height = size ? Math.round((width * size.height) / size.width) : 240;
      add({ type: 'file', file: dest, width: snap(width) || width, height: snap(height) || height });
    }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('textarea, input')) return;
      const files = imagesIn(e.clipboardData?.files);
      if (!files.length) return;
      e.preventDefault();
      addImages(files);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('textarea, input, select')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) remove(selected);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKey);
    };
  });

  /** Drag a card (mode "move") or its corner (mode "size"), snapping to the grid as it goes. */
  const startDrag = (e: RPointerEvent, node: CanvasNode, mode: 'move' | 'size') => {
    if (e.button !== 0 || editing === node.id) return;
    e.preventDefault();
    e.stopPropagation();
    setSelected(node.id);
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!moved) setDragging(true);
      moved = true;
      if (mode === 'move') update(node.id, { x: snap(node.x + dx), y: snap(node.y + dy) }, false);
      else {
        const min = Math.max(40, gridSize());
        update(
          node.id,
          { width: Math.max(min, snap(node.width + dx)), height: Math.max(min, snap(node.height + dy)) },
          false,
        );
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      setDragging(false);
      if (moved) commit(dataRef.current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  };

  const extent = data.nodes.reduce(
    (m, n) => ({ w: Math.max(m.w, n.x + n.width), h: Math.max(m.h, n.y + n.height) }),
    { w: 0, h: 0 },
  );
  const grid = gridSize();

  return (
    <>
      <ViewBar ctx={ctx} path={path} status={doc.status}>
        <button className="ghost" onClick={() => setEditing(add({ type: 'text', text: '', width: 320, height: 160 }).id)}>
          + Text
        </button>
        <button className="ghost" onClick={() => fileInput.current?.click()}>
          + Image
        </button>
        {selected && (
          <button className="ghost" onClick={() => remove(selected)}>
            Remove card
          </button>
        )}
        <SnapMenu onChange={() => redraw((n) => n + 1)} />
      </ViewBar>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          addImages(imagesIn(e.target.files));
          e.target.value = '';
        }}
      />
      <ConflictBanner doc={doc} />
      <div
        ref={scroller}
        className="canvas-scroll"
        onPointerDown={(e) => {
          if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('canvas-area')) {
            setSelected(null);
            setEditing(null);
          }
        }}
      >
        <div
          className={`canvas-area${dragging && snapOn() ? ' show-grid' : ''}`}
          style={{
            width: extent.w + origin.x + 1200,
            height: extent.h + origin.y + 900,
            backgroundSize: `${grid}px ${grid}px`,
            backgroundPosition: `${origin.x}px ${origin.y}px`,
          }}
        >
          {data.nodes.length === 0 && doc.loaded && (
            <p className="canvas-hint muted">Empty canvas. Add a text card or an image, or paste an image here.</p>
          )}
          {data.nodes.map((node) => (
            <div
              key={node.id}
              className={`card ${node.type}${selected === node.id ? ' selected' : ''}`}
              style={{ left: node.x + origin.x, top: node.y + origin.y, width: node.width, height: node.height }}
              onPointerDown={(e) => startDrag(e, node, 'move')}
              onDoubleClick={() => node.type === 'text' && setEditing(node.id)}
            >
              <Card
                ctx={ctx}
                canvasPath={path}
                node={node}
                editing={editing === node.id}
                onText={(text) => {
                  setEditing(null);
                  if (text !== node.text) update(node.id, { text });
                }}
              />
              <span className="card-handle" onPointerDown={(e) => startDrag(e, node, 'size')} />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function Card({
  ctx,
  canvasPath,
  node,
  editing,
  onText,
}: {
  ctx: Ctx;
  canvasPath: string;
  node: CanvasNode;
  editing: boolean;
  onText: (text: string) => void;
}) {
  const followLink = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    const href = a?.getAttribute('href');
    if (!href) return;
    e.preventDefault();
    ctx.openLink(href, canvasPath);
  };

  if (node.type === 'text') {
    if (editing) {
      return (
        <textarea
          className="card-edit"
          autoFocus
          defaultValue={node.text ?? ''}
          onPointerDown={(e) => e.stopPropagation()}
          onBlur={(e) => onText(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && (e.target as HTMLTextAreaElement).blur()}
        />
      );
    }
    return node.text ? (
      <div className="card-body prose" onClick={followLink} dangerouslySetInnerHTML={{ __html: md.render(node.text) }} />
    ) : (
      <div className="card-body muted">Double-click to write</div>
    );
  }

  if (node.type === 'file' && node.file) {
    if (IMAGE.test(node.file)) return <CardImage ctx={ctx} file={node.file} />;
    return <CardFile ctx={ctx} file={node.file} onLink={followLink} />;
  }

  if (node.type === 'link' && node.url) {
    return (
      <div className="card-body" onClick={followLink}>
        <a href={node.url}>{node.url}</a>
      </div>
    );
  }
  return <div className="card-body muted">{String(node.label ?? node.type)}</div>;
}

function CardImage({ ctx, file }: { ctx: Ctx; file: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    ctx.resolveAsset('/' + file, '').then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [ctx, file]);
  return url ? (
    <img className="card-img" src={url} alt={basename(file)} draggable={false} />
  ) : (
    <div className="card-body muted">{basename(file)}</div>
  );
}

function CardFile({ ctx, file, onLink }: { ctx: Ctx; file: string; onLink: (e: React.MouseEvent) => void }) {
  const [text, setText] = useState<string | null>(null);
  const isNote = extname(file) === 'md';
  useEffect(() => {
    let live = true;
    if (isNote) {
      ctx.fs.readText(file).then(
        (t) => live && setText(t.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')),
        () => live && setText(null),
      );
    }
    return () => {
      live = false;
    };
  }, [ctx.fs, file, isNote]);
  return (
    <>
      <button
        className="card-title"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => ctx.openLink('/' + file, '')}
        title={`Open ${file}`}
      >
        {basename(file)}
      </button>
      {isNote && text !== null && (
        <div className="card-body prose" onClick={onLink} dangerouslySetInnerHTML={{ __html: md.render(text) }} />
      )}
    </>
  );
}
