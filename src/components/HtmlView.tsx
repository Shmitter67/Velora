import { useCallback, useEffect, useRef, useState } from 'react';
import { basename, dirname, isExternal, join, normalize, safeDecode } from '../util/path';
import { SYSTEM_DIR } from '../vault/config';
import type { Ctx } from './context';
import { useTextDoc } from './useTextDoc';
import { ConflictBanner, RawEditor, Segmented, ViewBar, type ViewProps } from './views';

/*
 * HTML files from the vault run inside a sandboxed frame with its own (opaque) origin:
 * a page cannot reach the app, other vaults, or browser storage. What it can do is talk
 * to the vault through the small `window.vault` bridge below. Unless the vault allows it,
 * a Content-Security-Policy also blocks every network request the page tries to make.
 */

const storagePath = (page: string) => `${SYSTEM_DIR}/storage/${page.replace(/\//g, '__')}.json`;

const embedJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

function bridgeScript(page: string, storage: Record<string, string>) {
  return `(function(){
var pending=new Map(),seq=0;
function call(op,args){return new Promise(function(res,rej){var id=++seq;pending.set(id,{res:res,rej:rej});parent.postMessage({__velora:1,id:id,op:op,args:args},'*');});}
addEventListener('message',function(e){var m=e.data;if(!m||m.__veloraReply!==1)return;var p=pending.get(m.id);if(!p)return;pending.delete(m.id);if(m.error)p.rej(new Error(m.error));else p.res(m.result);});
window.vault={path:${embedJson(page)},
read:function(p){return call('read',[p]);},
write:function(p,text){return call('write',[p,String(text)]);},
list:function(p){return call('list',[p||'']);},
open:function(p){return call('open',[p]);}};
var data=${embedJson(storage)},timer;
function sync(){clearTimeout(timer);timer=setTimeout(function(){parent.postMessage({__velora:1,id:0,op:'storage',args:[data]},'*');},250);}
var store={getItem:function(k){return Object.prototype.hasOwnProperty.call(data,k)?data[k]:null;},
setItem:function(k,v){data[k]=String(v);sync();},
removeItem:function(k){delete data[k];sync();},
clear:function(){for(var k in data)delete data[k];sync();},
key:function(i){var ks=Object.keys(data);return i<ks.length?ks[i]:null;},
get length(){return Object.keys(data).length;}};
try{Object.defineProperty(window,'localStorage',{value:store,configurable:true});}catch(e){}
document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href');if(!h||h.charAt(0)==='#'||/^javascript:/i.test(h))return;e.preventDefault();call('open',[h]);});
})();`;
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

async function buildPage(ctx: Ctx, path: string): Promise<{ srcdoc: string; external: number }> {
  const { fs } = ctx;
  const dom = new DOMParser().parseFromString(await fs.readText(path), 'text/html');
  const dir = dirname(path);
  let external = 0;

  // A sandboxed page can't fetch its neighbours, so files it references in the vault are inlined.
  const local = (ref: string | null): string | null => {
    if (!ref || ref.startsWith('data:') || ref.startsWith('#')) return null;
    if (isExternal(ref)) {
      external++;
      return null;
    }
    const clean = safeDecode(ref.split('#')[0].split('?')[0]);
    return clean.startsWith('/') ? normalize(clean) : join(dir, clean);
  };

  for (const el of Array.from(dom.querySelectorAll('script[src]'))) {
    const p = local(el.getAttribute('src'));
    if (!p) continue;
    try {
      const js = await fs.readText(p);
      el.removeAttribute('src');
      el.textContent = js.replace(/<\/script/gi, '<\\/script');
    } catch {
      /* missing file: leave the tag as written */
    }
  }
  for (const el of Array.from(dom.querySelectorAll('link[rel~="stylesheet"][href]'))) {
    const p = local(el.getAttribute('href'));
    if (!p) continue;
    try {
      const style = dom.createElement('style');
      style.textContent = await fs.readText(p);
      el.replaceWith(style);
    } catch {
      /* missing file */
    }
  }
  for (const el of Array.from(dom.querySelectorAll('img[src], audio[src], video[src], source[src]'))) {
    const p = local(el.getAttribute('src'));
    if (!p) continue;
    try {
      el.setAttribute('src', await toDataUrl(await fs.readBlob(p)));
    } catch {
      /* missing file */
    }
  }

  let storage: Record<string, string> = {};
  try {
    storage = JSON.parse(await fs.readText(storagePath(path)));
  } catch {
    /* page has stored nothing yet */
  }

  const bridge = dom.createElement('script');
  bridge.textContent = bridgeScript(path, storage);
  dom.head.prepend(bridge);

  if (!ctx.config.htmlNetwork) {
    const csp = dom.createElement('meta');
    csp.setAttribute('http-equiv', 'Content-Security-Policy');
    csp.setAttribute('content', "default-src 'unsafe-inline' 'unsafe-eval' data: blob:; form-action 'none'");
    dom.head.prepend(csp);
  }

  return { srcdoc: '<!doctype html>\n' + dom.documentElement.outerHTML, external };
}

export function HtmlView({ ctx, path }: ViewProps) {
  const [mode, setMode] = useState<'page' | 'source'>('page');
  return mode === 'page' ? (
    <PageMode ctx={ctx} path={path} onMode={setMode} />
  ) : (
    <SourceMode ctx={ctx} path={path} onMode={setMode} />
  );
}

type ModeProps = ViewProps & { onMode: (m: 'page' | 'source') => void };

const MODES: ['page' | 'source', string][] = [
  ['page', 'Page'],
  ['source', 'Source'],
];

function SourceMode({ ctx, path, onMode }: ModeProps) {
  const doc = useTextDoc(ctx.fs, path);
  return (
    <>
      <ViewBar ctx={ctx} path={path} status={doc.status}>
        <Segmented value="source" options={MODES} onChange={onMode} />
      </ViewBar>
      <ConflictBanner doc={doc} />
      {doc.loaded && <RawEditor key={doc.loaded.rev} initial={doc.loaded.text} onChange={doc.change} />}
    </>
  );
}

function PageMode({ ctx, path, onMode }: ModeProps) {
  const { fs } = ctx;
  const [page, setPage] = useState<{ srcdoc: string; external: number; rev: number } | null>(null);
  const [error, setError] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const mtime = useRef(0);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const network = ctx.config.htmlNetwork;

  const build = useCallback(async () => {
    try {
      mtime.current = (await fs.stat(path))?.mtime ?? 0;
      const built = await buildPage(ctxRef.current, path);
      setPage((p) => ({ ...built, rev: (p?.rev ?? 0) + 1 }));
      setError('');
    } catch (e: any) {
      setError(e?.message ?? String(e));
    }
  }, [fs, path]);

  // Rebuild on open, when the network setting changes, and whenever the file changes on disk.
  useEffect(() => {
    build();
    const t = window.setInterval(async () => {
      if (document.hidden) return;
      const st = await fs.stat(path);
      if (st && st.mtime !== mtime.current) build();
    }, 2000);
    return () => window.clearInterval(t);
  }, [build, fs, path, network]);

  useEffect(() => {
    const dir = dirname(path);
    const at = (p: unknown) => {
      const s = String(p ?? '');
      return s.startsWith('/') ? normalize(s) : join(dir, s);
    };
    const onMessage = async (e: MessageEvent) => {
      const win = frame.current?.contentWindow;
      const m = e.data;
      if (!win || e.source !== win || !m || m.__velora !== 1) return;
      const reply = (result: unknown, err?: string) =>
        m.id && win.postMessage({ __veloraReply: 1, id: m.id, result, error: err }, '*');
      try {
        switch (m.op) {
          case 'read':
            return reply(await fs.readText(at(m.args[0])));
          case 'write':
            await fs.write(at(m.args[0]), String(m.args[1]));
            return reply(true);
          case 'list': {
            const want = at(m.args[0]);
            let level = await fs.tree();
            for (const part of want.split('/').filter(Boolean)) {
              level = level.find((x) => x.kind === 'dir' && x.name === part)?.children ?? [];
            }
            return reply(level.map((x) => ({ name: x.name, path: x.path, kind: x.kind })));
          }
          case 'open':
            ctxRef.current.openLink(String(m.args[0]), path);
            return reply(true);
          case 'storage':
            await fs.write(storagePath(path), JSON.stringify(m.args[0], null, 1));
            return;
          default:
            return reply(null, `Unknown vault operation: ${m.op}`);
        }
      } catch (err: any) {
        reply(null, err?.message ?? String(err));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [fs, path]);

  return (
    <>
      <ViewBar ctx={ctx} path={path}>
        <button className="ghost" onClick={build} title="Reload the page">
          Reload
        </button>
        <Segmented value="page" options={MODES} onChange={onMode} />
      </ViewBar>
      {!network && page && page.external > 0 && (
        <div className="banner">
          <span>
            This page refers to {page.external} resource{page.external === 1 ? '' : 's'} on the internet. They are
            blocked, so parts of it may be missing.
          </span>
          <button onClick={() => ctx.setConfig({ htmlNetwork: true })}>Allow internet for this vault</button>
        </div>
      )}
      {error && <div className="banner">{error}</div>}
      {page && (
        <iframe
          key={page.rev}
          ref={frame}
          className="frame"
          title={basename(path)}
          sandbox="allow-scripts allow-forms allow-modals allow-downloads"
          srcDoc={page.srcdoc}
        />
      )}
    </>
  );
}
