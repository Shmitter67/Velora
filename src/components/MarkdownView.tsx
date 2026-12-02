import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Markdown } from 'tiptap-markdown';
import { VaultImage, WikiLink } from '../editor/extensions';
import { FloatBox, hasFloats } from '../editor/floatBox';
import { FormulaTables } from '../editor/formulaTable';
import { snap } from '../editor/snap';
import { dirname, relative } from '../util/path';
import { imagesIn, saveAttachment } from './attachments';
import type { Ctx } from './context';
import { ask } from './dialogs';
import { SnapMenu } from './SnapMenu';
import { useTextDoc } from './useTextDoc';
import { ConflictBanner, RawEditor, Segmented, ViewBar, type ViewProps } from './views';

type Mode = 'rich' | 'raw';
const MODE_KEY = 'velora:md-mode';

export function MarkdownView({ ctx, path }: ViewProps) {
  const doc = useTextDoc(ctx.fs, path);
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === 'raw' ? 'raw' : 'rich'));
  return (
    <>
      <ViewBar ctx={ctx} path={path} status={doc.status}>
        <Segmented
          value={mode}
          options={[
            ['rich', 'Formatted'],
            ['raw', 'Raw'],
          ]}
          onChange={(m) => {
            localStorage.setItem(MODE_KEY, m);
            doc.remount();
            setMode(m);
          }}
        />
      </ViewBar>
      <ConflictBanner doc={doc} />
      {doc.loaded &&
        (mode === 'raw' ? (
          <RawEditor key={`raw-${doc.loaded.rev}`} initial={doc.loaded.text} onChange={doc.change} />
        ) : (
          <RichEditor
            key={`rich-${doc.loaded.rev}`}
            initial={doc.loaded.text}
            path={path}
            ctx={ctx}
            onChange={doc.change}
          />
        ))}
    </>
  );
}

// YAML frontmatter is kept as text and never passed through the formatted editor.
const FRONT = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function splitFront(text: string): { front: string | null; body: string } {
  const m = text.match(FRONT);
  return m ? { front: m[1], body: text.slice(m[0].length) } : { front: null, body: text };
}

const compose = (front: string | null, body: string) =>
  (front === null ? '' : `---\n${front}\n---\n\n`) + body.replace(/^\n+/, '') + '\n';

const saveImage = async (ctx: Ctx, notePath: string, file: File) =>
  relative(dirname(notePath), await saveAttachment(ctx, file));

function RichEditor({
  initial,
  path,
  ctx,
  onChange,
}: {
  initial: string;
  path: string;
  ctx: Ctx;
  onChange: (text: string) => void;
}) {
  const parts = useMemo(() => splitFront(initial), [initial]);
  const front = useRef(parts.front);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const editorRef = useRef<Editor | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // A note that was just created opens with the cursor in it.
  const [takeFocus] = useState(() => ctx.takeFocus(path));

  const emit = () => {
    const ed = editorRef.current;
    if (ed) onChange(compose(front.current, ed.storage.markdown.getMarkdown()));
  };

  const insertImages = async (files: File[]) => {
    for (const file of files) {
      const rel = await saveImage(ctxRef.current, path, file);
      editorRef.current?.chain().focus().setImage({ src: encodeURI(rel) }).run();
    }
  };

  const editor = useEditor({
    extensions: [
      StarterKit,
      FormulaTables,
      FloatBox,
      Placeholder.configure({ placeholder: 'Start writing…' }),
      // Vault-relative paths are valid link targets; the default check only accepts full URLs
      // and would silently drop the link from the file.
      Link.configure({
        openOnClick: false,
        autolink: false,
        isAllowedUri: (url) => !/^\s*(javascript|vbscript):/i.test(url),
      }),
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      // Without this, saving puts a blank line between every checklist item.
      TaskList.extend({
        addAttributes() {
          return { ...this.parent?.(), tight: { default: true, rendered: false } };
        },
      }),
      TaskItem.configure({ nested: true }),
      VaultImage.configure({
        inline: true,
        resolve: (src: string) => ctxRef.current.resolveAsset(src, path),
      }),
      WikiLink.configure({
        onOpen: (target) => ctxRef.current.openLink(target, path),
        resolve: (target) => ctxRef.current.resolveAsset(target, path),
      }),
      Markdown.configure({
        html: true,
        tightLists: true,
        bulletListMarker: '-',
        linkify: false,
        breaks: false,
        transformPastedText: true,
      }),
    ],
    content: parts.body,
    onCreate: ({ editor }) => {
      if (!takeFocus) return;
      // Start typing on a fresh line under the title, not inside the heading.
      const last = editor.state.doc.lastChild;
      const chain = editor.chain();
      if (!last || last.type.name !== 'paragraph' || last.content.size > 0) {
        chain.insertContentAt(editor.state.doc.content.size, { type: 'paragraph' });
      }
      chain.focus('end').run();
    },
    onUpdate: () => emit(),
    editorProps: {
      handleDOMEvents: {
        // Pictures and float boxes are moved by their own pointer handling, not the browser's drag.
        dragstart(_view, event) {
          if (!(event.target as HTMLElement).closest?.('.img-wrap, .float-box')) return false;
          event.preventDefault();
          return true;
        },
      },
      handlePaste(_view, event) {
        const files = imagesIn(event.clipboardData?.files);
        if (!files.length) return false;
        event.preventDefault();
        insertImages(files);
        return true;
      },
      handleDrop(_view, event) {
        const files = imagesIn((event as DragEvent).dataTransfer?.files);
        if (!files.length) return false;
        event.preventDefault();
        insertImages(files);
        return true;
      },
      handleClick(_view, _pos, event) {
        const a = (event.target as HTMLElement).closest('a');
        const href = a?.getAttribute('href');
        if (!href) return false;
        event.preventDefault();
        ctxRef.current.openLink(href, path);
        return true;
      },
    },
  });
  editorRef.current = editor;

  // A note is a canvas once anything on it floats. Tell the file list so it can badge the note.
  const isCanvas = !!editor && hasFloats(editor.state.doc);
  useEffect(() => {
    if (editor) ctxRef.current.setCanvas(path, isCanvas);
  }, [editor, isCanvas, path]);

  // Resized pictures may be wider than the text column, up to the width of the pane.
  // The pane's usable width is kept in --pane-w for the stylesheet and the resize handle.
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const set = () => el.style.setProperty('--pane-w', `${Math.max(200, el.clientWidth - 48)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [editor]);

  if (!editor) return null;

  return (
    <>
      <Toolbar editor={editor} isCanvas={isCanvas} onImage={() => fileInput.current?.click()} />
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          insertImages(imagesIn(e.target.files));
          e.target.value = '';
        }}
      />
      <div className="doc-scroll" ref={scrollRef}>
        <div className="doc">
          {parts.front !== null && (
            <details className="front">
              <summary>Properties</summary>
              <textarea
                defaultValue={parts.front}
                spellCheck={false}
                rows={Math.min(12, parts.front.split('\n').length + 1)}
                onChange={(e) => {
                  front.current = e.target.value;
                  emit();
                }}
              />
            </details>
          )}
          <EditorContent editor={editor} className="prose" />
        </div>
      </div>
    </>
  );
}

function Toolbar({ editor, isCanvas, onImage }: { editor: Editor; isCanvas: boolean; onImage: () => void }) {
  // Canvas tools appear on their own once the note has floating content, or on request.
  const [tools, setTools] = useState(false);
  const canvas = isCanvas || tools;

  const addTextBox = () => {
    const view = editor.view;
    const scroller = view.dom.closest('.doc-scroll');
    const top = scroller ? scroller.getBoundingClientRect().top + 80 - view.dom.getBoundingClientRect().top : 80;
    const end = editor.state.doc.content.size;
    editor
      .chain()
      .insertContentAt(end, {
        type: 'floatBox',
        attrs: { x: snap(40), y: Math.max(0, snap(top)), w: 240, fill: true },
        content: [{ type: 'paragraph' }],
      })
      .focus(end + 2)
      .run();
  };

  const chain = () => editor.chain().focus();
  const B = ({
    label,
    title,
    on,
    run,
  }: {
    label: string;
    title: string;
    on?: boolean;
    run: () => void;
  }) => (
    <button
      className={on ? 'on' : ''}
      title={title}
      aria-label={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      {label}
    </button>
  );

  const setLink = async () => {
    const prev = editor.getAttributes('link').href ?? '';
    const href = await ask.prompt(
      'Link',
      prev,
      'A web address or a path in the vault. Leave it empty to remove the link.',
      'Apply',
    );
    if (href === null) return;
    if (!href.trim()) chain().extendMarkRange('link').unsetLink().run();
    else chain().extendMarkRange('link').setLink({ href: href.trim() }).run();
  };

  const inTable = editor.isActive('table');

  return (
    <div className="toolbar">
      <B label="H1" title="Heading 1" on={editor.isActive('heading', { level: 1 })} run={() => chain().toggleHeading({ level: 1 }).run()} />
      <B label="H2" title="Heading 2" on={editor.isActive('heading', { level: 2 })} run={() => chain().toggleHeading({ level: 2 }).run()} />
      <B label="H3" title="Heading 3" on={editor.isActive('heading', { level: 3 })} run={() => chain().toggleHeading({ level: 3 }).run()} />
      <span className="sep" />
      <B label="B" title="Bold" on={editor.isActive('bold')} run={() => chain().toggleBold().run()} />
      <B label="I" title="Italic" on={editor.isActive('italic')} run={() => chain().toggleItalic().run()} />
      <B label="S" title="Strikethrough" on={editor.isActive('strike')} run={() => chain().toggleStrike().run()} />
      <B label="<>" title="Inline code" on={editor.isActive('code')} run={() => chain().toggleCode().run()} />
      <span className="sep" />
      <B label="• List" title="Bullet list" on={editor.isActive('bulletList')} run={() => chain().toggleBulletList().run()} />
      <B label="1. List" title="Numbered list" on={editor.isActive('orderedList')} run={() => chain().toggleOrderedList().run()} />
      <B label="☑ Tasks" title="Task list" on={editor.isActive('taskList')} run={() => chain().toggleTaskList().run()} />
      <B label="Quote" title="Quote" on={editor.isActive('blockquote')} run={() => chain().toggleBlockquote().run()} />
      <B label="Code" title="Code block" on={editor.isActive('codeBlock')} run={() => chain().toggleCodeBlock().run()} />
      <span className="sep" />
      <B label="Link" title="Link" on={editor.isActive('link')} run={setLink} />
      <B label="Image" title="Insert image" run={onImage} />
      <B
        label="Table"
        title="Insert table"
        run={() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
      />
      <span className="sep" />
      <B
        label="Canvas"
        title="Canvas tools: place pictures and text boxes anywhere on the page. Dragging a picture turns them on."
        on={canvas}
        run={() => !isCanvas && setTools(!tools)}
      />
      {canvas && (
        <>
          <B label="+ Text box" title="Add a text box you can place anywhere" run={addTextBox} />
          {editor.isActive('floatBox') && (
            <B
              label="Fill"
              title="Give this box a solid background, or make it see-through"
              on={!!editor.getAttributes('floatBox').fill}
              run={() => chain().updateAttributes('floatBox', { fill: !editor.getAttributes('floatBox').fill }).run()}
            />
          )}
          <SnapMenu />
        </>
      )}
      {inTable && (
        <>
          <span className="sep" />
          <B label="+ Row" title="Add row below" run={() => chain().addRowAfter().run()} />
          <B label="+ Col" title="Add column to the right" run={() => chain().addColumnAfter().run()} />
          <B label="− Row" title="Delete row" run={() => chain().deleteRow().run()} />
          <B label="− Col" title="Delete column" run={() => chain().deleteColumn().run()} />
          <B label="Delete table" title="Delete table" run={() => chain().deleteTable().run()} />
        </>
      )}
    </div>
  );
}
