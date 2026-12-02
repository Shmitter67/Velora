export interface Entry {
  path: string;
  name: string;
  kind: 'file' | 'dir';
  children?: Entry[];
}

export interface Stat {
  mtime: number;
  size: number;
}

/**
 * Everything the app knows about storage goes through this interface.
 * Today the only implementation is a local folder (HandleFS). A server-backed
 * one (homelab, WebDAV, ...) can be added later without touching the UI.
 */
export interface VaultFS {
  tree(): Promise<Entry[]>;
  readText(path: string): Promise<string>;
  readBlob(path: string): Promise<Blob>;
  stat(path: string): Promise<Stat | null>;
  write(path: string, data: string | Blob): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

export interface OpenVault {
  id: string;
  name: string;
  demo: boolean;
  fs: VaultFS;
}
