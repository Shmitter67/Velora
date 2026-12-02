// A small spreadsheet formula engine for tables. Cells are addressed like Excel:
// columns A, B, C... and rows from 1, where row 1 is the table's header row.

type Value = number | string | boolean;
type Arg = Value | Value[];

class FormulaError extends Error {}
const fail = (code: string): never => {
  throw new FormulaError(code);
};

export const colName = (c: number) => {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

export const cellName = (r: number, c: number) => colName(c) + (r + 1);

export const isFormula = (text: string) => text.trimStart().startsWith('=');

function parseRef(ref: string): { r: number; c: number } {
  const m = ref.replace(/\$/g, '').match(/^([A-Za-z]{1,2})(\d+)$/);
  if (!m) return fail('#REF!');
  let c = 0;
  for (const ch of m![1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: Number(m![2]) - 1, c: c - 1 };
}

/** Plain cell text -> a value. "1,200", "$5.50" and "1.9%" count as numbers, as they do in Excel. */
function literal(text: string): Value {
  const t = text.trim();
  if (t === '') return '';
  const m = t.match(/^([-+]?)\$?\s*((?:\d[\d,]*)?(?:\.\d+)?(?:[eE][-+]?\d+)?)\s*(%?)$/);
  if (m && /\d/.test(m[2])) {
    const n = Number(m[1] + m[2].replace(/,/g, ''));
    if (!Number.isNaN(n)) return m[3] ? n / 100 : n;
  }
  return t;
}

const num = (v: Value): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === '') return 0;
  const n = literal(v);
  return typeof n === 'number' ? n : fail('#VALUE!');
};

const flat = (args: Arg[]): Value[] => args.flatMap((a) => (Array.isArray(a) ? a : [a]));
const numbers = (args: Arg[]): number[] => flat(args).filter((v): v is number => typeof v === 'number');
const truthy = (v: Value) => (typeof v === 'string' ? v !== '' : !!v);
const one = (a: Arg): Value => (Array.isArray(a) ? (a.length === 1 ? a[0] : fail('#VALUE!')) : a);
const roundTo = (x: number, digits: number, fn: (n: number) => number) => {
  const f = 10 ** digits;
  return fn(x * f) / f;
};

const FUNCTIONS: Record<string, (args: Arg[]) => Value> = {
  SUM: (a) => numbers(a).reduce((s, n) => s + n, 0),
  PRODUCT: (a) => numbers(a).reduce((s, n) => s * n, 1),
  AVERAGE: (a) => {
    const n = numbers(a);
    return n.length ? n.reduce((s, x) => s + x, 0) / n.length : fail('#DIV/0!');
  },
  MIN: (a) => (numbers(a).length ? Math.min(...numbers(a)) : 0),
  MAX: (a) => (numbers(a).length ? Math.max(...numbers(a)) : 0),
  COUNT: (a) => numbers(a).length,
  COUNTA: (a) => flat(a).filter((v) => v !== '').length,
  ROUND: (a) => roundTo(num(one(a[0])), a[1] === undefined ? 0 : num(one(a[1])), Math.round),
  ROUNDUP: (a) => roundTo(num(one(a[0])), a[1] === undefined ? 0 : num(one(a[1])), Math.ceil),
  ROUNDDOWN: (a) => roundTo(num(one(a[0])), a[1] === undefined ? 0 : num(one(a[1])), Math.floor),
  INT: (a) => Math.floor(num(one(a[0]))),
  ABS: (a) => Math.abs(num(one(a[0]))),
  SQRT: (a) => (num(one(a[0])) < 0 ? fail('#NUM!') : Math.sqrt(num(one(a[0])))),
  POWER: (a) => num(one(a[0])) ** num(one(a[1])),
  MOD: (a) => (num(one(a[1])) === 0 ? fail('#DIV/0!') : num(one(a[0])) % num(one(a[1]))),
  PI: () => Math.PI,
  IF: (a) => (truthy(one(a[0])) ? one(a[1] ?? true) : one(a[2] ?? false)),
  AND: (a) => flat(a).every(truthy),
  OR: (a) => flat(a).some(truthy),
  NOT: (a) => !truthy(one(a[0])),
  CONCAT: (a) => flat(a).map(String).join(''),
  LEN: (a) => String(one(a[0])).length,
};
FUNCTIONS.AVG = FUNCTIONS.AVERAGE;

const TOKEN =
  /\s*(?:(\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|\.\d+)|"((?:[^"]|"")*)"|(\$?[A-Za-z]{1,2}\$?\d+)(?![A-Za-z0-9_])|([A-Za-z_][A-Za-z0-9_.]*)|(<=|>=|<>|[-+*/^&=<>(),:%]))/y;

type Token = { kind: 'num' | 'str' | 'ref' | 'name' | 'op'; text: string };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) return fail('#ERROR!');
    pos = TOKEN.lastIndex;
    if (m![1] !== undefined) out.push({ kind: 'num', text: m![1] });
    else if (m![2] !== undefined) out.push({ kind: 'str', text: m![2].replace(/""/g, '"') });
    else if (m![3] !== undefined) out.push({ kind: 'ref', text: m![3] });
    else if (m![4] !== undefined) out.push({ kind: 'name', text: m![4].toUpperCase() });
    else out.push({ kind: 'op', text: m![5] });
  }
  return out;
}

function compare(op: string, a: Value, b: Value): boolean {
  const [x, y] =
    typeof a === 'string' || typeof b === 'string'
      ? [String(a).toLowerCase(), String(b).toLowerCase()]
      : [num(a), num(b)];
  switch (op) {
    case '=':
      return x === y;
    case '<>':
      return x !== y;
    case '<':
      return x < y;
    case '>':
      return x > y;
    case '<=':
      return x <= y;
    default:
      return x >= y;
  }
}

function run(src: string, cell: (r: number, c: number) => Value): Value {
  const tokens = tokenize(src);
  let i = 0;
  const peek = (text?: string) => (text === undefined ? tokens[i] : tokens[i]?.kind === 'op' && tokens[i].text === text);
  const take = (text: string) => (peek(text) ? (i++, true) : false);
  const expect = (text: string) => take(text) || fail('#ERROR!');

  const range = (a: string, b: string): Value[] => {
    const p = parseRef(a);
    const q = parseRef(b);
    const out: Value[] = [];
    for (let r = Math.min(p.r, q.r); r <= Math.max(p.r, q.r); r++) {
      for (let c = Math.min(p.c, q.c); c <= Math.max(p.c, q.c); c++) out.push(cell(r, c));
    }
    return out;
  };

  // An argument may be a whole range; everywhere else a range is an error.
  const argument = (): Arg => {
    const t = tokens[i];
    const colon = tokens[i + 1];
    const end = tokens[i + 2];
    if (t?.kind === 'ref' && colon?.kind === 'op' && colon.text === ':' && end?.kind === 'ref') {
      const after = tokens[i + 3];
      if (!after || (after.kind === 'op' && (after.text === ',' || after.text === ')'))) {
        i += 3;
        return range(t.text, end.text);
      }
    }
    return expression();
  };

  const primary = (): Value => {
    const t = tokens[i++];
    if (!t) return fail('#ERROR!');
    if (t.kind === 'num') return Number(t.text);
    if (t.kind === 'str') return t.text;
    if (t.kind === 'ref') {
      const { r, c } = parseRef(t.text);
      return cell(r, c);
    }
    if (t.kind === 'name') {
      if (t.text === 'TRUE') return true;
      if (t.text === 'FALSE') return false;
      const fn = FUNCTIONS[t.text] ?? fail('#NAME?');
      expect('(');
      const args: Arg[] = [];
      if (!take(')')) {
        do args.push(argument());
        while (take(','));
        expect(')');
      }
      return fn(args);
    }
    if (t.text === '(') {
      const v = expression();
      expect(')');
      return v;
    }
    return fail('#ERROR!');
  };

  const postfix = (): Value => {
    let v = primary();
    while (take('%')) v = num(v) / 100;
    return v;
  };
  const unary = (): Value => (take('-') ? -num(unary()) : take('+') ? num(unary()) : postfix());
  const power = (): Value => {
    let v = unary();
    while (take('^')) v = num(v) ** num(unary());
    return v;
  };
  const product = (): Value => {
    let v = power();
    for (;;) {
      if (take('*')) v = num(v) * num(power());
      else if (take('/')) {
        const d = num(power());
        v = d === 0 ? fail('#DIV/0!') : num(v) / d;
      } else return v;
    }
  };
  const sum = (): Value => {
    let v = product();
    for (;;) {
      if (take('+')) v = num(v) + num(product());
      else if (take('-')) v = num(v) - num(product());
      else if (take('&')) v = String(v) + String(product());
      else return v;
    }
  };
  function expression(): Value {
    let v = sum();
    for (;;) {
      const t = tokens[i];
      if (t?.kind === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(t.text)) {
        i++;
        v = compare(t.text, v, sum());
      } else return v;
    }
  }

  const result = expression();
  if (i < tokens.length) fail('#ERROR!');
  return result;
}

function display(v: Value): string {
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string') return v;
  if (!Number.isFinite(v)) return '#NUM!';
  return String(Math.round(v * 1e8) / 1e8);
}

/**
 * Evaluate every formula in a table. `grid[r][c]` is the raw cell text.
 * Returns the text to show for each formula cell, and null for ordinary cells.
 */
export function evaluateGrid(grid: string[][]): (string | null)[][] {
  const cache = new Map<string, Value | FormulaError>();
  const visiting = new Set<string>();

  const cell = (r: number, c: number): Value => {
    const raw = grid[r]?.[c];
    if (raw === undefined) return fail('#REF!');
    if (!isFormula(raw)) return literal(raw);
    const key = `${r},${c}`;
    const known = cache.get(key);
    if (known instanceof FormulaError) throw known;
    if (known !== undefined) return known;
    if (visiting.has(key)) return fail('#CYCLE!');
    visiting.add(key);
    try {
      const v = run(raw.trimStart().slice(1), cell);
      cache.set(key, v);
      return v;
    } catch (e) {
      const err = e instanceof FormulaError ? e : new FormulaError('#ERROR!');
      cache.set(key, err);
      throw err;
    } finally {
      visiting.delete(key);
    }
  };

  return grid.map((row, r) =>
    row.map((raw, c) => {
      if (!isFormula(raw)) return null;
      if (raw.trim() === '=') return '';
      try {
        return display(cell(r, c));
      } catch (e) {
        return e instanceof FormulaError ? e.message : '#ERROR!';
      }
    }),
  );
}
