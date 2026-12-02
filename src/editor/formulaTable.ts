import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { cellName, evaluateGrid, isFormula } from './formula';

/*
 * Formulas in ordinary Markdown tables. A cell whose text starts with "=" is a formula:
 * the file keeps the formula text, and the editor shows the result whenever the cursor
 * is somewhere else. While typing a formula, clicking another cell inserts its address,
 * and shift-clicking extends that into a range.
 */

const isCell = (n: PMNode) => n.type.name === 'tableCell' || n.type.name === 'tableHeader';

/** Raw text of every cell in a table, plus each cell's document position. */
function readTable(table: PMNode, tablePos: number) {
  const grid: string[][] = [];
  const cells: { pos: number; node: PMNode; r: number; c: number }[] = [];
  table.forEach((row, rowOffset, r) => {
    grid.push([]);
    row.forEach((cell, cellOffset, c) => {
      grid[r].push(cell.textContent);
      cells.push({ pos: tablePos + 1 + rowOffset + 1 + cellOffset, node: cell, r, c });
    });
  });
  return { grid, cells };
}

/** The table cell around a document position: where it starts, which table, and its row and column. */
function cellAt(doc: PMNode, pos: number) {
  const $pos = doc.resolve(pos);
  for (let d = $pos.depth; d > 1; d--) {
    if (isCell($pos.node(d))) {
      return {
        node: $pos.node(d),
        pos: $pos.before(d),
        tablePos: $pos.before(d - 2),
        r: $pos.index(d - 2),
        c: $pos.index(d - 1),
      };
    }
  }
  return null;
}

export const FormulaTables = Extension.create({
  name: 'formulaTables',
  // Must see clicks before the table extension does, or a shift-click becomes a cell selection.
  priority: 1000,

  addKeyboardShortcuts() {
    return {
      // Enter finishes a formula the way a spreadsheet does: leave the cell (so the result shows)
      // and move to the cell below, or out of the table from the last row.
      Enter: ({ editor }) => {
        const { state, view } = editor;
        if (!state.selection.empty) return false;
        const active = cellAt(state.doc, state.selection.from);
        if (!active || !isFormula(active.node.textContent)) return false;
        const table = state.doc.nodeAt(active.tablePos);
        if (!table) return false;
        const below = readTable(table, active.tablePos).cells.find((c) => c.r === active.r + 1 && c.c === active.c);
        let tr = state.tr;
        if (below) {
          tr = tr.setSelection(TextSelection.near(tr.doc.resolve(below.pos + below.node.nodeSize - 1), -1));
        } else {
          const after = active.tablePos + table.nodeSize;
          if (after >= tr.doc.content.size) tr = tr.insert(after, state.schema.nodes.paragraph.create());
          tr = tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
        }
        view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    // The address most recently inserted by a click, so a shift-click can turn it into a range.
    let last: { anchor: string; from: number; to: number; text: string } | null = null;

    const onMouseDown = (view: EditorView, event: MouseEvent): boolean => {
      const { state } = view;
      if (event.button !== 0 || !state.selection.empty) return false;
      const active = cellAt(state.doc, state.selection.from);
      if (!active || !isFormula(active.node.textContent)) return false;
      const td = (event.target as HTMLElement).closest?.('td, th');
      if (!td || !view.dom.contains(td)) return false;
      const target = cellAt(state.doc, view.posAtDOM(td, 0));
      if (!target || target.tablePos !== active.tablePos || target.pos === active.pos) return false;

      const ref = cellName(target.r, target.c);
      const cursor = state.selection.from;
      // "Live" means the cursor is still sitting right after the address the last click inserted.
      const live =
        last && cursor === last.to && state.doc.textBetween(last.from, last.to) === last.text ? last : null;
      let tr = state.tr;
      if (event.shiftKey && live) {
        // Shift-click: stretch the last address into a range.
        const text = `${live.anchor}:${ref}`;
        tr = tr.insertText(text, live.from, live.to);
        last = { anchor: live.anchor, from: live.from, to: live.from + text.length, text };
      } else if ((event.ctrlKey || event.metaKey) || !live) {
        // Ctrl-click adds another argument; a comma goes in unless one is already there.
        const before = state.doc.textBetween(Math.max(0, cursor - 1), cursor);
        const comma = (event.ctrlKey || event.metaKey) && /[A-Za-z0-9)\]%"]/.test(before) ? ',' : '';
        tr = tr.insertText(comma + ref, cursor);
        const from = cursor + comma.length;
        last = { anchor: ref, from, to: from + ref.length, text: ref };
      } else {
        // A plain click right after picking a cell means "that one instead".
        tr = tr.insertText(ref, live.from, live.to);
        last = { anchor: ref, from: live.from, to: live.from + ref.length, text: ref };
      }
      event.preventDefault();
      view.dispatch(tr);
      view.focus();
      return true;
    };

    return [
      new Plugin({
        key: new PluginKey('formulaTables'),
        props: {
          handleDOMEvents: { mousedown: onMouseDown },
          decorations(state) {
            const decorations: Decoration[] = [];
            const cursor = state.selection.from;
            state.doc.descendants((node, pos) => {
              if (node.type.name !== 'table') return true;
              const { grid, cells } = readTable(node, pos);
              if (!grid.some((row) => row.some(isFormula))) return false;
              const values = evaluateGrid(grid);
              for (const cell of cells) {
                const value = values[cell.r][cell.c];
                if (value === null) continue;
                const editing = cursor > cell.pos && cursor < cell.pos + cell.node.nodeSize;
                decorations.push(
                  Decoration.node(cell.pos, cell.pos + cell.node.nodeSize, {
                    class: editing ? 'formula-editing' : `formula-cell${value.startsWith('#') ? ' formula-error' : ''}`,
                    'data-value': value,
                    title: editing ? '' : cell.node.textContent,
                  }),
                );
              }
              // Show cell addresses along the table while a formula is being typed.
              const active = cells.find((c) => cursor > c.pos && cursor < c.pos + c.node.nodeSize);
              if (active && isFormula(active.node.textContent)) {
                decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'formula-picking' }));
                for (const cell of cells) {
                  if (cell === active) continue;
                  decorations.push(
                    Decoration.node(cell.pos, cell.pos + cell.node.nodeSize, {
                      'data-ref': cellName(cell.r, cell.c),
                    }),
                  );
                }
              }
              return false;
            });
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});
