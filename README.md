# Velora

A browser app that turns any folder into a workspace for notes, tables, images and HTML pages.
There is no backend: the app reads and writes the folder directly, so anything else that can
edit files (an AI agent, a sync client, another editor) works on the same content.

## Principles

Keep to these when changing the app:

- **The vault folder is the only storage.** No backend, database or cloud API. The folder is
  synced by whatever the user likes, and the app works anywhere that folder exists.
- **Content is plain files, in whatever format fits it.** Markdown for notes, HTML for pages,
  `.canvas`, CSV, images, and more as needed. Nothing is locked in a format only Velora can read,
  so a person, an agent or another program can open and edit any of it.
- **App files live in `_velora/`.** Settings, attachments, page storage and trash stay in that one
  hidden folder, out of the user's way.
- **Moves and renames rewrite links.** A file's path is never hard-coded: moving or renaming a file
  in the app updates every link and setting that points to it.

## Run it

```powershell
npm install
npm run dev
```

Then open http://localhost:5173 in Chrome or Edge. `npm run build` writes the static site to `dist/`.

## Publish to GitHub Pages

1. Push this folder to a GitHub repository on the `main` branch.
2. In the repository: Settings → Pages → Source → **GitHub Actions**.
3. `.github/workflows/deploy.yml` builds and publishes on every push.

The build uses relative paths, so the same `dist/` also works from any other static host.

## Browser support

The app needs the File System Access API (`showDirectoryPicker`).

| Browser | Status |
| --- | --- |
| Chrome / Edge on desktop | Works |
| Chrome on Android | Expected to work; not yet tested |
| Brave | Off by default; enable `brave://flags/#file-system-access-api` |
| Firefox, Safari, iOS | Not supported |

## How a vault is laid out

A vault is an ordinary folder. Nothing is required in it.

| Path | Purpose |
| --- | --- |
| `**/*.md` | Notes. Standard Markdown, GFM tables, task lists, YAML frontmatter, `[[wikilinks]]`, `![[image.png]]` embeds |
| `**/*.html` | Pages, rendered live in a sandbox |
| `_velora/attachments/` | Where pasted images are saved (configurable) |
| `_velora/config.json` | Per-vault settings: colours, text width (`textWidth`, 0 = fill the window), folders, HTML network access |
| `_velora/style.css` | Optional CSS applied to the app when this vault is open |
| `_velora/storage/` | `localStorage` data of HTML pages, one JSON file per page |
| `_velora/trash/` | Deleted files and folders, named `<UTC timestamp>-<name>`. Emptied after 30 days (configurable) |
| `Notes/Quick Notes/` | Notes made with Alt+N, named after the date and time (configurable) |

A resized image is stored the way Obsidian does it: `![alt|320](path)`.

Folders and files starting with `.` and `node_modules` are not shown. `_velora` is hidden from the
file list unless the vault's settings turn it on.

The browser built into the Claude desktop app can run the demo vault but cannot open real folders.

The list of known vaults is the only thing stored in the browser; everything else lives in the folder.

## Calendar

The calendar stores nothing itself. It reads dates out of the notes:

| In a note | Shows as |
| --- | --- |
| `- [ ] Submit the SLD @2026-12-05` | A task due that day; ticking it in the calendar ticks it in the note |
| `- Site walk @2026-12-09 14:00` | An event with a time |
| Any other line containing `@YYYY-MM-DD` | A reminder |
| Frontmatter `date:`, `due:` or `deadline:` | The note itself on that day |

Items added from the calendar are appended to `Calendar.md` (configurable).

## Formulas in tables

A table cell whose text starts with `=` is a formula. The file keeps the formula; the editor shows
the result. Cells are addressed like a spreadsheet, with the header row as row 1: `=B2*C2`,
`=SUM(D2:D4)`. Available: `+ - * / ^ &`, comparisons, `SUM AVERAGE MIN MAX COUNT COUNTA PRODUCT
ROUND ROUNDUP ROUNDDOWN INT ABS SQRT POWER MOD PI IF AND OR NOT CONCAT LEN`.

## Canvas layer

Any note can have things pinned at fixed positions over the page: pictures dragged out of
the text, and text boxes. The text itself stays an ordinary note. Each pinned item is saved at
the end of the note as a block the editor reads back:

```html
<div class="velora-float" data-x="200" data-y="240" data-w="300" data-fill="true">

Markdown content of the box

</div>
```

`data-x` and `data-y` are pixels from the top-left of the page, `data-w` is the width, and
`data-fill` gives the box a solid background. An agent can add or move items by editing these.

Standalone `.canvas` files (the open JSON Canvas format) also open as a board of cards.
## Moving and renaming

Moving or renaming a file or folder inside the app also updates Markdown links, `[[wikilinks]]`,
canvas file cards and any vault setting that names it. A move made outside the app (in a file
manager, or by an agent) does not; an agent that moves a file should fix the links itself.

## Notes for agents editing a vault

- Edit files directly. The app re-reads an open file within about two seconds and the file list within twenty.
- If a person has unsaved edits in a file you change, the app keeps both and asks them which to keep.
- Use whichever format fits the data: Markdown for prose and small tables, CSV for data, HTML for anything interactive.
- Link between files with relative paths or `[[Note name]]`.

## HTML pages

A page runs in a sandboxed frame with no access to the app or the browser's storage. Stylesheets,
scripts and images it references by relative path are inlined from the vault. Network requests are
blocked unless the vault's settings allow them.

Pages get a small API:

```js
await vault.read('data/circuits.csv');      // relative to the page; a leading / means the vault root
await vault.write('/Notes/log.md', text);
await vault.list('/Notes');                  // [{ name, path, kind }]
vault.open('../Welcome.md');                 // open a file in the app
localStorage.setItem('key', 'value');        // persisted to _velora/storage/, so it syncs with the vault
```

## Code map

| Path | What it is |
| --- | --- |
| `src/vault/types.ts` | `VaultFS`, the one interface the UI uses for storage. A server-backed version (homelab) would implement this |
| `src/vault/handleFs.ts` | `VaultFS` over a local folder handle |
| `src/vault/registry.ts` | The list of known vaults and folder permissions |
| `src/components/Workspace.tsx` | App shell, file tree, link resolution |
| `src/components/MarkdownView.tsx` | Formatted and raw Markdown editing |
| `src/components/HtmlView.tsx` | Sandboxed HTML pages and the `vault` bridge |
| `src/components/useTextDoc.ts` | Autosave and on-disk change detection |
