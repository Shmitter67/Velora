import { get, set } from 'idb-keyval';
import { HandleFS } from './handleFs';
import { seedDemo } from './demo';
import type { OpenVault } from './types';

// The list of known vaults lives in this browser only (folder handles can't be stored anywhere else).
// Everything else about a vault lives inside the vault folder itself.

export interface SavedVault {
  id: string;
  name: string;
  handle: any; // FileSystemDirectoryHandle
  lastOpened: number;
  demo?: boolean;
}

const KEY = 'velora:vaults';
const LAST = 'velora:last';

export const canPickFolders = () => 'showDirectoryPicker' in window;

export async function listVaults(): Promise<SavedVault[]> {
  // 'trellis:vaults' is where the list lived before the app was renamed.
  const all = ((await get(KEY)) ?? (await get('trellis:vaults')) ?? []) as SavedVault[];
  return all.sort((a, b) => b.lastOpened - a.lastOpened);
}

async function saveAll(vaults: SavedVault[]) {
  await set(KEY, vaults);
}

export async function forgetVault(id: string) {
  await saveAll((await listVaults()).filter((v) => v.id !== id));
  if (localStorage.getItem(LAST) === id) localStorage.removeItem(LAST);
}

export async function pickVault(): Promise<SavedVault> {
  const handle = await (window as any).showDirectoryPicker({ mode: 'readwrite', id: 'velora-vault' });
  const all = await listVaults();
  for (const v of all) {
    if (!v.demo && (await v.handle.isSameEntry(handle))) return v;
  }
  const saved: SavedVault = {
    id: crypto.randomUUID(),
    name: handle.name,
    handle,
    lastOpened: Date.now(),
  };
  await saveAll([...all, saved]);
  return saved;
}

export async function demoVault(): Promise<SavedVault> {
  const all = await listVaults();
  const existing = all.find((v) => v.demo);
  if (existing) return existing;
  const root = await navigator.storage.getDirectory();
  const handle = await root.getDirectoryHandle('demo-vault', { create: true });
  await seedDemo(new HandleFS(handle));
  const saved: SavedVault = {
    id: 'demo',
    name: 'Demo vault',
    handle,
    lastOpened: Date.now(),
    demo: true,
  };
  await saveAll([...all, saved]);
  return saved;
}

/** `ask` may only be true inside a click handler; browsers refuse the prompt otherwise. */
export async function hasPermission(v: SavedVault, ask: boolean): Promise<boolean> {
  if (v.demo || !v.handle.queryPermission) return true;
  const opts = { mode: 'readwrite' };
  if ((await v.handle.queryPermission(opts)) === 'granted') return true;
  if (!ask) return false;
  return (await v.handle.requestPermission(opts)) === 'granted';
}

export async function openVault(v: SavedVault): Promise<OpenVault> {
  const all = await listVaults();
  await saveAll(all.map((x) => (x.id === v.id ? { ...x, lastOpened: Date.now() } : x)));
  localStorage.setItem(LAST, v.id);
  return { id: v.id, name: v.name, demo: !!v.demo, fs: new HandleFS(v.handle) };
}

export const lastVaultId = () => localStorage.getItem(LAST);
