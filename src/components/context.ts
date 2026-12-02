import type { VaultConfig } from '../vault/config';
import type { VaultFS } from '../vault/types';

/** What every file view gets from the workspace. */
export interface Ctx {
  fs: VaultFS;
  config: VaultConfig;
  /** Vault path for a link or asset reference written in `from`, or null if nothing matches. */
  findFile(target: string, from: string): string | null;
  /** Object URL for a vault file referenced from `from` (images in notes). */
  resolveAsset(src: string, from: string): Promise<string | null>;
  /** Follow a link: external URLs open a new tab, vault paths open in the app. */
  openLink(target: string, from: string): void;
  toggleSidebar(): void;
  /** Works for files and folders. */
  renameFile(path: string): void;
  /** Moves a file or folder to the vault's trash. */
  deleteFile(path: string): void;
  setConfig(patch: Partial<VaultConfig>): void;
  /** Record whether a note has a canvas layer, so the file list can badge it. */
  setCanvas(path: string, on: boolean): void;
  /** True once for a note that was just created, so its editor takes the cursor. */
  takeFocus(path: string): boolean;
}
