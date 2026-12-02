import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCloseOnOutside } from './SnapMenu';
import { basename, dirname, extname } from '../util/path';
import { CanvasView } from './CanvasView';
import type { Ctx } from './context';
import { HtmlView } from './HtmlView';
import { MarkdownView } from './MarkdownView';
import { useTextDoc, type DocStatus } from './useTextDoc';

const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico']);
const TEXT = new Set([
  'txt', 'json', 'jsonl', 'js', 'mjs', 'ts', 'tsx', 'jsx', 'css', 'yaml', 'yml', 'toml', 'ini', 'xml',
  'py', 'sh', 'ps1', 'bat', 'log', 'sql', 'env', 'base',
]);

export interface ViewProps {
  ctx: Ctx;
  path: string;
}

export function FileView({ ctx, path }: ViewProps) {
  const ext = extname(path);
  if (ext === 'md' || ext === 'markdown') return <MarkdownView ctx={ctx} path={path} />;
  if (ext === 'html' || ext === 'htm') return <HtmlView ctx={ctx} path={path} />;
  if (ext === 'canvas') return <CanvasView ctx={ctx} path={path} />;
  if (IMAGE.has(ext)) return <ImageView ctx={ctx} path={path} />;
  if (ext === 'pdf') return <PdfView ctx={ctx} path={path} />;
  if (ext === 'csv' || ext === 'tsv') return <CsvView ctx={ctx} path={path} />;
  if (TEXT.has(ext)) return <TextView ctx={ctx} path={path} />;
  return <OtherView ctx={ctx} path={path} />;
}

const STATUS_TEXT: Record<DocStatus, string> = {
  loading: '',
  saved: 'Saved',
  dirty: 'Editing…',
  saving: 'Saving…',
  conflict: 'Changed on disk',
  error: 'Save failed',
};

export function ViewBar({
  ctx,
  path,
  status,
  children,
}: ViewProps & { status?: DocStatus; children?: ReactNode }) {
  const dir = dirname(path);
  const menu = useRef<HTMLDetailsElement>(null);
  useCloseOnOutside(menu);
  return (
    <header className="bar">
      <button className="ghost icon" onClick={ctx.toggleSidebar} aria-label="Toggle file list">
        ☰
      </button>
      <div className="crumbs" title={path}>
        {dir && <span className="muted">{dir.replace(/\//g, ' / ')} / </span>}
        <strong>{basename(path)}</strong>
      </div>
      {status && <span className={`status ${status}`}>{STATUS_TEXT[status]}</span>}
      {children}
      <details ref={menu} className="menu">
        <summary className="ghost icon" aria-label="File actions">
          ⋯
        </summary>
        <div className="menu-pop">
          <button onClick={() => ctx.renameFile(path)}>Rename</button>
          <button onClick={() => ctx.deleteFile(path)}>Move to trash</button>
        </div>
      </details>
    </header>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg">
      {options.map(([v, label]) => (
        <button key={v} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function ConflictBanner({ doc }: { doc: ReturnType<typeof useTextDoc> }) {
  if (doc.status !== 'conflict') return null;
  return (
    <div className="banner">
      <span>This file was changed outside the app while you had unsaved edits. Nothing has been overwritten.</span>
      <button onClick={doc.reload}>Load the version on disk</button>
      <button onClick={doc.overwrite}>Keep mine</button>
    </div>
  );
}

export function RawEditor({ initial, onChange }: { initial: string; onChange: (t: string) => void }) {
  return (
    <textarea
      className="raw"
      defaultValue={initial}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function TextView({ ctx, path }: ViewProps) {
  const doc = useTextDoc(ctx.fs, path);
  return (
    <>
      <ViewBar ctx={ctx} path={path} status={doc.status} />
      <ConflictBanner doc={doc} />
      {doc.loaded && <RawEditor key={doc.loaded.rev} initial={doc.loaded.text} onChange={doc.change} />}
    </>
  );
}

function useObjectUrl(ctx: Ctx, path: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let cancelled = false;
    ctx.fs.readBlob(path).then((b) => {
      if (cancelled) return;
      made = URL.createObjectURL(b);
      setUrl(made);
    });
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [ctx.fs, path]);
  return url;
}

function ImageView({ ctx, path }: ViewProps) {
  const url = useObjectUrl(ctx, path);
  return (
    <>
      <ViewBar ctx={ctx} path={path} />
      <div className="media">{url && <img src={url} alt={basename(path)} />}</div>
    </>
  );
}

function PdfView({ ctx, path }: ViewProps) {
  const url = useObjectUrl(ctx, path);
  return (
    <>
      <ViewBar ctx={ctx} path={path}>
        {url && (
          <a className="btn" href={url} target="_blank" rel="noreferrer">
            Open in new tab
          </a>
        )}
      </ViewBar>
      {url && <iframe className="frame" src={url} title={basename(path)} />}
    </>
  );
}

function parseDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const MAX_ROWS = 2000;

function CsvView({ ctx, path }: ViewProps) {
  const doc = useTextDoc(ctx.fs, path);
  const [mode, setMode] = useState<'table' | 'raw'>('table');
  const delim = extname(path) === 'tsv' ? '\t' : ',';
  const rows = useMemo(
    () => (doc.loaded && mode === 'table' ? parseDelimited(doc.loaded.text, delim) : []),
    [doc.loaded, mode, delim],
  );
  return (
    <>
      <ViewBar ctx={ctx} path={path} status={doc.status}>
        <Segmented
          value={mode}
          options={[
            ['table', 'Table'],
            ['raw', 'Raw'],
          ]}
          onChange={(m) => {
            doc.remount();
            setMode(m);
          }}
        />
      </ViewBar>
      <ConflictBanner doc={doc} />
      {doc.loaded && mode === 'raw' && (
        <RawEditor key={doc.loaded.rev} initial={doc.loaded.text} onChange={doc.change} />
      )}
      {doc.loaded && mode === 'table' && (
        <div className="doc-scroll">
          <div className="sheet-wrap">
            <table className="sheet">
              <thead>
                <tr>{rows[0]?.map((h, i) => <th key={i}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {rows.slice(1, MAX_ROWS + 1).map((r, i) => (
                  <tr key={i}>
                    {r.map((c, j) => (
                      <td key={j}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > MAX_ROWS + 1 && (
              <p className="muted small">
                Showing the first {MAX_ROWS} of {rows.length - 1} rows.
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function OtherView({ ctx, path }: ViewProps) {
  const url = useObjectUrl(ctx, path);
  const [asText, setAsText] = useState(false);
  if (asText) return <TextView ctx={ctx} path={path} />;
  return (
    <>
      <ViewBar ctx={ctx} path={path} />
      <div className="empty">
        <p className="muted">There's no built-in view for .{extname(path) || 'this'} files yet.</p>
        <div className="tool-row">
          {url && (
            <a className="btn" href={url} download={basename(path)}>
              Download a copy
            </a>
          )}
          <button onClick={() => setAsText(true)}>Open as text</button>
        </div>
      </div>
    </>
  );
}
