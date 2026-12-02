import { Node } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import { isExternal } from '../util/path';
import { pagePoint, showGrid } from './floatBox';

const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;

type Resolve = (src: string) => Promise<string | null>;

/**
 * Standard Markdown images. The document keeps the path exactly as written in the file;
 * only the on-screen <img> is pointed at the vault file.
 */
export const VaultImage = Image.extend<{ resolve: Resolve } & Record<string, any>>({
  addOptions() {
    return { ...(this.parent?.() as any), resolve: async () => null };
  },

  // A resized image is written the way Obsidian does it: ![alt|320](path).
  addAttributes() {
    return {
      ...this.parent?.(),
      alt: {
        default: null,
        parseHTML: (el) => (el.getAttribute('alt') ?? '').replace(/\|\d+$/, '') || null,
      },
      width: {
        default: null,
        parseHTML: (el) => {
          const m = (el.getAttribute('alt') ?? '').match(/\|(\d+)$/);
          return m ? Number(m[1]) : parseInt(el.getAttribute('width') ?? '', 10) || null;
        },
        renderHTML: (attrs) => (attrs.width ? { width: attrs.width } : {}),
      },
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          const { src, alt, title, width } = node.attrs;
          // Inside a table a bare | would end the cell.
          const size = width ? (state.inTable ? '\\|' : '|') + width : '';
          state.write(
            `![${state.esc(alt ?? '')}${size}](${String(src ?? '').replace(/[()]/g, '\\$&')}` +
              (title ? ` "${String(title).replace(/"/g, '\\"')}"` : '') +
              ')',
          );
        },
        parse: {},
      },
    };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current = node;
      const wrap = document.createElement('span');
      wrap.className = 'img-wrap';
      const img = document.createElement('img');
      const handle = document.createElement('span');
      handle.className = 'img-handle';
      handle.title = 'Drag to resize. Double-click for the original size.';
      const size = document.createElement('span');
      size.className = 'img-size';
      wrap.append(img, handle, size);

      const show = (n: typeof node) => {
        img.alt = n.attrs.alt ?? '';
        img.title = n.attrs.title ?? '';
        img.style.width = n.attrs.width ? `${n.attrs.width}px` : '';
        place(n.attrs.width);
      };
      // A picture given a width may be wider than the text column (up to the pane). It then
      // stays centred on the column, spilling out evenly on both sides. One that isn't resized
      // keeps to the column.
      const place = (w: number | null) => {
        wrap.classList.toggle('sized', !!w);
        // An explicit width: left to size itself, the wrapper would shrink to the room the
        // negative margin leaves, squeezing the picture.
        wrap.style.width = w ? `${w}px` : '';
        wrap.style.marginLeft = w ? `min(0px, calc((100% - min(${w}px, var(--pane-w, 100%))) / 2))` : '';
      };
      show(node);

      const src: string = node.attrs.src ?? '';
      if (isExternal(src)) img.src = src;
      else {
        this.options.resolve(src).then((url) => {
          if (url) img.src = url;
          else img.alt = `Missing image: ${src}`;
        });
      }

      const commit = (width: number | null) => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number') return;
        editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, width }));
      };

      handle.addEventListener('pointerdown', (e) => {
        if (!editor.isEditable) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startWidth = img.getBoundingClientRect().width;
        const pane = wrap.closest('.doc-scroll') as HTMLElement | null;
        const max = pane ? pane.clientWidth - 48 : 4000;
        let width = Math.round(startWidth);
        wrap.classList.add('resizing');
        const col = (wrap.parentElement ?? wrap).getBoundingClientRect();
        const grab = startX - img.getBoundingClientRect().right; // keep the handle under the pointer
        const move = (ev: PointerEvent) => {
          // Within the column a picture grows to the right. Past it, the picture is centred on
          // the column and grows on both sides, so its right edge is half its width from the centre.
          const right = ev.clientX - grab;
          const narrow = startWidth <= col.width ? startWidth + ev.clientX - startX : right - col.left;
          const w = narrow <= col.width ? narrow : 2 * (right - (col.left + col.width / 2));
          width = Math.max(20, Math.min(max, Math.round(w)));
          img.style.width = `${width}px`;
          place(width);
          size.textContent = `${width} px`;
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          wrap.classList.remove('resizing');
          commit(width);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up, { once: true });
      });
      handle.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        commit(null);
      });

      // Dragging a picture lifts it out of the text and pins it where it's dropped, as a float
      // box on the note's canvas layer. It is one edit, so a single undo puts it back.
      img.draggable = false;
      wrap.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !editor.isEditable || e.target === handle) return;
        if (wrap.closest('.float-box')) return; // already floating: the box moves it
        const view = editor.view;
        const start = { x: e.clientX, y: e.clientY };
        let moved = false;
        const onMove = (ev: PointerEvent) => {
          const dx = ev.clientX - start.x;
          const dy = ev.clientY - start.y;
          if (!moved && Math.abs(dx) + Math.abs(dy) < 6) return;
          if (!moved) {
            showGrid(view, true);
            wrap.classList.add('lifting');
          }
          moved = true;
          wrap.style.transform = `translate(${dx}px, ${dy}px)`;
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          if (!moved) return;
          const rect = img.getBoundingClientRect();
          const { x, y } = pagePoint(view, rect);
          wrap.style.transform = '';
          wrap.classList.remove('lifting');
          showGrid(view, false);

          const pos = typeof getPos === 'function' ? getPos() : undefined;
          const { schema, doc } = view.state;
          if (typeof pos !== 'number' || !schema.nodes.floatBox) return;
          const picture = current.type.create({ ...current.attrs, width: null });
          const box = schema.nodes.floatBox.create({ x, y: Math.max(0, y), w: Math.round(rect.width), fill: false }, [
            schema.nodes.paragraph.create(null, [picture]),
          ]);
          // Take the picture out of the text; if that empties its paragraph, take the paragraph too.
          const $pos = doc.resolve(pos);
          const alone = $pos.parent.type.name === 'paragraph' && $pos.parent.childCount === 1 && $pos.depth === 1;
          let tr = view.state.tr;
          if (alone && doc.childCount > 1) tr = tr.delete($pos.before(), $pos.after());
          else tr = tr.delete(pos, pos + current.nodeSize);
          tr = tr.insert(tr.doc.content.size, box);
          view.dispatch(tr);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp, { once: true });
      });

      return {
        dom: wrap,
        update(next) {
          if (next.type !== current.type || next.attrs.src !== current.attrs.src) return false;
          current = next;
          show(next);
          return true;
        },
        // The resize handle manages its own pointer events; the editor must not start a drag from it.
        stopEvent: (e) => (e.target as HTMLElement | null)?.classList?.contains('img-handle') ?? false,
        ignoreMutation: () => true,
      };
    };
  },
});

// markdown-it rule for [[Target]], [[Target|Alias]] and ![[embed.png]].
function wikilinkPlugin(md: any) {
  md.inline.ruler.before('link', 'wikilink', (state: any, silent: boolean) => {
    const src: string = state.src;
    let pos: number = state.pos;
    const embed = src.charCodeAt(pos) === 0x21; // !
    if (embed) pos++;
    if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5b) return false;
    const end = src.indexOf(']]', pos + 2);
    if (end < 0) return false;
    const inner = src.slice(pos + 2, end);
    if (!inner || /[\n[\]]/.test(inner)) return false;
    if (!silent) {
      const bar = inner.indexOf('|');
      const token = state.push('wikilink', '', 0);
      token.meta = {
        target: bar < 0 ? inner : inner.slice(0, bar),
        alias: bar < 0 ? null : inner.slice(bar + 1),
        embed,
      };
    }
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.wikilink = (tokens: any[], idx: number) => {
    const { target, alias, embed } = tokens[idx].meta;
    const e = md.utils.escapeHtml;
    return (
      `<span data-wikilink="${e(target)}"` +
      (alias != null ? ` data-alias="${e(alias)}"` : '') +
      (embed ? ' data-embed="true"' : '') +
      `>${e(alias ?? target)}</span>`
    );
  };
}

/** Obsidian-style links, kept byte-for-byte as [[...]] in the Markdown file. */
export const WikiLink = Node.create<{ onOpen: (target: string) => void; resolve: Resolve }>({
  name: 'wikilink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return { onOpen: () => undefined, resolve: async () => null };
  },

  addAttributes() {
    return {
      target: { default: '' },
      alias: { default: null },
      embed: { default: false },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-wikilink]',
        getAttrs: (el) => {
          const node = el as HTMLElement;
          return {
            target: node.getAttribute('data-wikilink'),
            alias: node.getAttribute('data-alias'),
            embed: node.hasAttribute('data-embed'),
          };
        },
      },
    ];
  },

  renderHTML({ node }) {
    const attrs: Record<string, string> = { 'data-wikilink': node.attrs.target };
    if (node.attrs.alias != null) attrs['data-alias'] = node.attrs.alias;
    if (node.attrs.embed) attrs['data-embed'] = 'true';
    return ['span', attrs, node.attrs.alias ?? node.attrs.target];
  },

  addNodeView() {
    return ({ node }) => {
      const { target, alias, embed } = node.attrs;
      if (embed && IMAGE_FILE.test(target)) {
        const img = document.createElement('img');
        img.alt = target;
        this.options.resolve(target).then((url) => {
          if (url) img.src = url;
          else img.alt = `Missing image: ${target}`;
        });
        return { dom: img };
      }
      const el = document.createElement('span');
      el.className = 'wikilink';
      el.textContent = alias || target;
      el.addEventListener('click', () => this.options.onOpen(target));
      return { dom: el };
    };
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: any, node: any) {
          const { target, alias, embed } = node.attrs;
          state.write(`${embed ? '!' : ''}[[${target}${alias != null ? '|' + alias : ''}]]`);
        },
        parse: {
          setup(md: any) {
            md.use(wikilinkPlugin);
          },
        },
      },
    };
  },
});
