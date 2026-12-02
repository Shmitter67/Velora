import { useCallback, useEffect, useMemo, useState } from 'react';
import { basename, stripExt } from '../util/path';
import { SYSTEM_DIR } from '../vault/config';
import type { Ctx } from './context';
import { flushAll } from './useTextDoc';

/*
 * The calendar has no data of its own. It reads dates out of the vault's notes:
 *
 *   - [ ] Submit the single-line diagram @2026-12-05        a task, due that day
 *   - Site walk with the contractor @2026-12-09 14:00       an event, with a time
 *   any other line containing @YYYY-MM-DD                   a reminder
 *   frontmatter  date: / due: / deadline: YYYY-MM-DD        the note itself
 *
 * So anything that can write a line in a file (you, an agent, a script) can add to it.
 */

export const CALENDAR = '~calendar';

interface Item {
  date: string;
  time: string;
  text: string;
  path: string;
  /** Line index in the file, or -1 for a note dated by its frontmatter. */
  line: number;
  task: boolean;
  done: boolean;
}

const DATE = /@(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?/;
const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[( |x|X)\]\s+/;
const FRONT = /^---\r?\n([\s\S]*?)\r?\n---/;

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (s: string) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));

function scanFile(path: string, text: string): Item[] {
  const items: Item[] = [];
  const front = text.match(FRONT);
  const dated = front?.[1].match(/^(?:date|due|deadline):\s*["']?(\d{4}-\d{2}-\d{2})/m);
  if (dated) {
    items.push({ date: dated[1], time: '', text: stripExt(basename(path)), path, line: -1, task: false, done: false });
  }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(DATE);
    if (!m) continue;
    const task = lines[i].match(TASK);
    const label = lines[i]
      .replace(DATE, '')
      .replace(TASK, '')
      .replace(/^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    items.push({
      date: m[1],
      time: m[2] ? m[2].padStart(5, '0') : '',
      text: label || stripExt(basename(path)),
      path,
      line: i,
      task: !!task,
      done: !!task && task[1] !== ' ',
    });
  }
  return items;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function CalendarView({ ctx, files }: { ctx: Ctx; files: string[] }) {
  const { fs } = ctx;
  const today = iso(new Date());
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selected, setSelected] = useState(today);
  const [items, setItems] = useState<Item[] | null>(null);
  const [draft, setDraft] = useState('');

  const notes = useMemo(
    () => files.filter((f) => /\.(md|markdown)$/i.test(f) && !f.startsWith(SYSTEM_DIR + '/')),
    [files],
  );

  const scan = useCallback(async () => {
    await flushAll();
    const found: Item[] = [];
    for (const path of notes) {
      try {
        found.push(...scanFile(path, await fs.readText(path)));
      } catch {
        /* unreadable file: skip */
      }
    }
    setItems(found);
  }, [fs, notes]);

  useEffect(() => {
    scan();
  }, [scan]);

  const byDay = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const item of items ?? []) {
      if (!map.has(item.date)) map.set(item.date, []);
      map.get(item.date)!.push(item);
    }
    for (const list of map.values()) list.sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
    return map;
  }, [items]);

  // Always six weeks, starting on the Sunday on or before the 1st.
  const days = useMemo(() => {
    const start = new Date(month);
    start.setDate(1 - start.getDay());
    return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }, [month]);

  const overdue = (items ?? [])
    .filter((i) => i.task && !i.done && i.date < today)
    .sort((a, b) => a.date.localeCompare(b.date));

  const toggle = async (item: Item) => {
    const text = await fs.readText(item.path);
    const lines = text.split('\n');
    // The file may have changed since the scan: only touch the line if it is still that task.
    if (!TASK.test(lines[item.line] ?? '') || !lines[item.line].includes('@' + item.date)) return scan();
    lines[item.line] = lines[item.line].replace(/\[( |x|X)\]/, item.done ? '[ ]' : '[x]');
    await fs.write(item.path, lines.join('\n'));
    setItems((all) => all?.map((i) => (i === item ? { ...i, done: !i.done } : i)) ?? null);
  };

  const add = async () => {
    const raw = draft.trim();
    if (!raw) return;
    // "14:00 Site walk" or "2pm ..." style times are kept; everything else is the label.
    const m = raw.match(/^(\d{1,2}:\d{2})\s+(.*)$/);
    const line = `- [ ] ${m ? m[2] : raw} @${selected}${m ? ' ' + m[1].padStart(5, '0') : ''}`;
    const file = ctx.config.calendarFile;
    let current = '';
    try {
      current = await fs.readText(file);
    } catch {
      current = `# ${stripExt(basename(file))}\n\n`;
    }
    await fs.write(file, (current.endsWith('\n') ? current : current + '\n') + line + '\n');
    setDraft('');
    const fresh = scanFile(file, await fs.readText(file));
    setItems((all) => [...(all ?? []).filter((i) => i.path !== file), ...fresh]);
  };

  const shift = (n: number) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  const dayItems = byDay.get(selected) ?? [];

  const row = (item: Item, showDate = false) => (
    <li key={`${item.path}:${item.line}`} className={item.done ? 'done' : ''}>
      {item.task ? (
        <input type="checkbox" checked={item.done} onChange={() => toggle(item)} aria-label="Done" />
      ) : (
        <span className="cal-dot" />
      )}
      <button className="cal-link" onClick={() => ctx.openLink('/' + item.path, '')} title={`Open ${item.path}`}>
        {showDate && <span className="muted">{item.date.slice(5)} </span>}
        {item.time && <strong>{item.time} </strong>}
        {item.text}
      </button>
      <span className="muted small cal-src">{stripExt(basename(item.path))}</span>
    </li>
  );

  return (
    <>
      <header className="bar">
        <button className="ghost icon" onClick={ctx.toggleSidebar} aria-label="Toggle file list">
          ☰
        </button>
        <button className="ghost icon" onClick={() => shift(-1)} aria-label="Previous month">
          ‹
        </button>
        <strong className="cal-month">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong>
        <button className="ghost icon" onClick={() => shift(1)} aria-label="Next month">
          ›
        </button>
        <span className="cal-spacer" />
        <span className="status">{items ? `${items.length} dated items` : 'Reading notes…'}</span>
        <button
          className="ghost"
          onClick={() => {
            setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
            setSelected(today);
          }}
        >
          Today
        </button>
        <button className="ghost" onClick={scan} title="Re-read the notes">
          ↻
        </button>
      </header>

      <div className="cal">
        <div className="cal-main">
          <div className="cal-grid cal-head">
            {WEEKDAYS.map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>
          <div className="cal-grid cal-days">
            {days.map((d) => {
              const key = iso(d);
              const list = byDay.get(key) ?? [];
              const cls = [
                'cal-day',
                d.getMonth() !== month.getMonth() ? 'other' : '',
                key === today ? 'today' : '',
                key === selected ? 'selected' : '',
              ].join(' ');
              return (
                <button key={key} className={cls} onClick={() => setSelected(key)}>
                  <span className="cal-num">{d.getDate()}</span>
                  {list.slice(0, 3).map((item) => (
                    <span
                      key={`${item.path}:${item.line}`}
                      className={`cal-chip${item.done ? ' done' : ''}${item.task && !item.done && key < today ? ' late' : ''}`}
                    >
                      {item.time && `${item.time} `}
                      {item.text}
                    </span>
                  ))}
                  {list.length > 3 && <span className="cal-more">+{list.length - 3} more</span>}
                  {list.length > 0 && <span className="cal-count">{list.length}</span>}
                </button>
              );
            })}
          </div>
        </div>

        <aside className="cal-side">
          <h3>{fromIso(selected).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h3>
          <form
            className="cal-add"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input
              value={draft}
              placeholder='Add a task, e.g. "14:00 Site walk"'
              onChange={(e) => setDraft(e.target.value)}
            />
            <button className="primary" type="submit">
              Add
            </button>
          </form>
          {dayItems.length ? <ul className="cal-list">{dayItems.map((i) => row(i))}</ul> : <p className="muted small">Nothing on this day.</p>}

          {overdue.length > 0 && (
            <>
              <h4 className="late">Overdue</h4>
              <ul className="cal-list">{overdue.map((i) => row(i, true))}</ul>
            </>
          )}
          <p className="muted small cal-help">
            Any line in a note with <code>@2026-12-05</code> shows up here; add a time as <code>@2026-12-05 14:00</code>.
            New items go to <code>{ctx.config.calendarFile}</code>.
          </p>
        </aside>
      </div>
    </>
  );
}
