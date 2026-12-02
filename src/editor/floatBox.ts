import { Node } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';
import { gridSize, snap, snapOn } from './snap';

/*
 * The canvas layer of a note. A float box is a block that sits at a fixed position over
 * the page instead of flowing with the text: an image dragged out of the text, or a text
 * box. Its content is ordinary note content, edited in place with the same tools.
 *
 * Because boxes are part of the document, undo/redo covers them (including turning an
 * image into one), and they are saved in the note itself as:
 *
 *   <div class="velora-float" data-x="120" data-y="340" data-w="300">
 *
 *   ...Markdown...
 *
 *   </div>
 */

/** Show or hide the placement grid behind the page while something is being dragged. */
export function showGrid(view: EditorView, on: boolean) {
  // The grid fills the whole scrolling area, not just the text column, and is lined up with
  // the page's own origin so grid lines fall exactly where things snap.
  const host = view.dom.closest('.doc-scroll') as HTMLElement | null;
  if (!host) return;
  host.classList.toggle('show-grid', on && snapOn());
  if (on) {
    const page = view.dom.getBoundingClientRect();
    const area = host.getBoundingClientRect();
    host.style.setProperty('--grid', `${gridSize()}px`);
    host.style.setProperty('--grid-x', `${page.left - area.left + host.scrollLeft}px`);
    host.style.setProperty('--grid-y', `${page.top - area.top + host.scrollTop}px`);
  }
  document.body.classList.toggle('dragging', on);
}

/** Position of a screen rectangle on the page (the editor's own coordinate space). */
export function pagePoint(view: EditorView, rect: DOMRect) {
  const base = view.dom.getBoundingClientRect();
  return { x: snap(rect.left - base.left), y: snap(rect.top - base.top) };
}

const numberAttr = (name: string, fallback: number) => ({
  default: fallback,
  parseHTML: (el: HTMLElement) => Number(el.getAttribute(`data-${name}`)) || fallback,
  renderHTML: (attrs: Record<string, any>) => ({ [`data-${name}`]: attrs[name] }),
});

export const FloatBox = Node.create({
  name: 'floatBox',
  group: 'block',
  content: 'block+',
  isolating: true,
  defining: true,

  addAttributes() {
    return {
      x: numberAttr('x', 0),
      y: numberAttr('y', 0),
      w: numberAttr('w', 240),
      fill: {
        default: false,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-fill') === 'true',
        renderHTML: (attrs: Record<string, any>) => (attrs.fill ? { 'data-fill': 'true' } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div.velora-float' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { class: 'velora-float', ...HTMLAttributes }, 0];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          const { x, y, w, fill } = node.attrs;
          state.write(
            `<div class="velora-float" data-x="${x}" data-y="${y}" data-w="${w}"${fill ? ' data-fill="true"' : ''}>\n\n`,
          );
          state.renderContent(node);
          state.write('</div>');
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current = node;
      const view = editor.view;

      const dom = document.createElement('div');
      dom.className = 'float-box';
      const grip = document.createElement('div');
      grip.className = 'float-grip';
      grip.contentEditable = 'false';
      grip.title = 'Drag to move';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'float-remove';
      remove.textContent = '×';
      remove.title = 'Remove this box';
      grip.append(remove);
      const content = document.createElement('div');
      content.className = 'float-content';
      const handle = document.createElement('span');
      handle.className = 'float-handle';
      handle.contentEditable = 'false';
      handle.title = 'Drag to resize';
      dom.append(grip, content, handle);

      const show = (n: typeof node) => {
        dom.style.left = `${n.attrs.x}px`;
        dom.style.top = `${n.attrs.y}px`;
        dom.style.width = `${n.attrs.w}px`;
        dom.classList.toggle('filled', !!n.attrs.fill);
        // A box holding nothing but a picture is shown as just the picture.
        const only = n.childCount === 1 && n.firstChild!.childCount === 1 ? n.firstChild!.firstChild : null;
        dom.classList.toggle('image-only', only?.type.name === 'image');
      };
      show(node);

      const commit = (attrs: Record<string, number>) => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number') return;
        view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs }));
      };

      const drag = (e: PointerEvent, mode: 'move' | 'size') => {
        if (e.button !== 0 || !editor.isEditable) return;
        e.preventDefault();
        e.stopPropagation();
        const start = { x: e.clientX, y: e.clientY };
        const from = { ...current.attrs } as { x: number; y: number; w: number };
        let next: Record<string, number> = {};
        let moved = false;
        const onMove = (ev: PointerEvent) => {
          const dx = ev.clientX - start.x;
          const dy = ev.clientY - start.y;
          if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
          if (!moved) showGrid(view, true);
          moved = true;
          if (mode === 'move') {
            next = { x: snap(from.x + dx), y: Math.max(0, snap(from.y + dy)) };
            dom.style.left = `${next.x}px`;
            dom.style.top = `${next.y}px`;
          } else {
            next = { w: Math.max(40, snap(from.w + dx)) };
            dom.style.width = `${next.w}px`;
          }
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          showGrid(view, false);
          if (moved) commit(next);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp, { once: true });
      };

      // Text boxes move by their grip; a picture can be grabbed anywhere.
      dom.addEventListener('pointerdown', (e) => {
        const target = e.target as HTMLElement;
        if (target === remove) return;
        if (target === handle) return drag(e, 'size');
        if (target === grip || (target.tagName === 'IMG' && !target.classList.contains('ProseMirror-separator'))) {
          drag(e, 'move');
        }
      });
      remove.addEventListener('click', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos === 'number') view.dispatch(view.state.tr.delete(pos, pos + current.nodeSize));
      });

      return {
        dom,
        contentDOM: content,
        update(next) {
          if (next.type !== current.type) return false;
          current = next;
          show(next);
          return true;
        },
        stopEvent(e) {
          const target = e.target as HTMLElement | null;
          return !!target && (grip.contains(target) || target === handle);
        },
        ignoreMutation(m) {
          if (m.type === 'selection') return false;
          return !content.contains(m.target);
        },
      };
    };
  },
});

/** Does the note have a canvas layer (any float box)? */
export function hasFloats(doc: { forEach: (fn: (node: any) => void) => void }): boolean {
  let found = false;
  doc.forEach((node) => {
    if (node.type.name === 'floatBox') found = true;
  });
  return found;
}
