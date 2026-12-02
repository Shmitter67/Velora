import type { VaultFS } from './types';

// Sample content for the demo vault, which lives in the browser's private storage.
const FILES: Record<string, string> = {
  'Welcome.md': `---
title: Welcome
tags: [demo]
---

# Welcome to Velora

This vault is a plain folder. Every note is a Markdown file, and anything else (images, HTML pages, CSV data) sits beside it as an ordinary file.

## Things to try

- [ ] Edit this table: click a cell, then use the table buttons in the toolbar
- [ ] Paste a screenshot into this note
- [ ] Open [[Second note]] or the [dashboard page](pages/dashboard.html)
- [x] Open the demo vault

| Circuit | Load (A) | Length (ft) | Voltage drop |
| --- | --- | --- | --- |
| EV-1 | 48 | 120 | 1.9% |
| EV-2 | 48 | 185 | 2.8% |
| BESS aux | 20 | 60 | 0.7% |

![Velora logo](assets/logo.svg)

> Switch to **Raw** in the top bar to see the Markdown underneath.
`,
  'Notes/Second note.md': `# Second note

Linked from [[Welcome]]. Links work by note name, the same way they do in Obsidian.

1. Numbered lists
2. \`inline code\`
3. **Bold**, *italic*, ~~strikethrough~~

\`\`\`python
def voltage_drop(i, r, length):
    return 2 * i * r * length / 1000
\`\`\`
`,
  'pages/dashboard.html': `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<link rel="stylesheet" href="dashboard.css">
</head>
<body>
  <h1>Dashboard page</h1>
  <p>This is a normal HTML file in the vault. It runs in a sandbox and can read and write vault files through <code>window.vault</code>.</p>
  <div class="cards">
    <div class="card"><div class="n" id="rows">–</div><div>rows in data/circuits.csv</div></div>
    <div class="card"><div class="n" id="count">0</div><div>clicks (saved in the vault)</div></div>
  </div>
  <button id="btn">Click me</button>
  <button id="log">Append a line to Notes/log.md</button>
  <p><a href="../Welcome.md">Back to Welcome</a></p>
<script>
  const el = (id) => document.getElementById(id);
  let n = Number(localStorage.getItem('clicks') || 0);
  el('count').textContent = n;
  el('btn').onclick = () => { localStorage.setItem('clicks', ++n); el('count').textContent = n; };
  vault.read('/data/circuits.csv').then((t) => { el('rows').textContent = t.trim().split('\\n').length - 1; });
  el('log').onclick = async () => {
    let cur = '';
    try { cur = await vault.read('/Notes/log.md'); } catch (e) { cur = '# Log\\n\\n'; }
    await vault.write('/Notes/log.md', cur + '- ' + new Date().toLocaleString() + '\\n');
    el('log').textContent = 'Appended';
  };
</script>
</body>
</html>
`,
  'pages/dashboard.css': `body { font: 15px/1.5 system-ui, sans-serif; margin: 2rem; color: #1f2430; background: #f6f5f1; }
.cards { display: flex; gap: 1rem; flex-wrap: wrap; margin: 1rem 0; }
.card { background: #fff; border: 1px solid #ddd; border-radius: 10px; padding: 1rem 1.25rem; min-width: 180px; }
.n { font-size: 2rem; font-weight: 700; color: #3d8b6e; }
button { font: inherit; padding: .5rem .9rem; border-radius: 8px; border: 1px solid #3d8b6e; background: #3d8b6e; color: #fff; cursor: pointer; margin-right: .5rem; }
`,
  'data/circuits.csv': `circuit,load_a,length_ft,vd_pct
EV-1,48,120,1.9
EV-2,48,185,2.8
BESS aux,20,60,0.7
"Panel LP-2, feeder",100,210,2.1
`,
  'assets/logo.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="96" height="96"><rect width="64" height="64" rx="14" fill="#1f2430"/><g fill="none" stroke="#7cc4a4" stroke-width="4" stroke-linecap="round"><path d="M18 14v36M32 14v36M46 14v36M12 22h40M12 34h40M12 46h40"/></g></svg>
`,
};

export async function seedDemo(fs: VaultFS) {
  for (const [path, text] of Object.entries(FILES)) {
    if (!(await fs.stat(path))) await fs.write(path, text);
  }
}
