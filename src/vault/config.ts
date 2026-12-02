import type { VaultFS } from './types';

// Per-vault settings live in the vault, so every device that opens the folder gets the same setup.
export const SYSTEM_DIR = '_velora';
/** The system folder's name before the app was renamed. Migrated on open. */
export const LEGACY_DIR = '_trellis';
export const TRASH_DIR = `${SYSTEM_DIR}/trash`;
const CONFIG_PATH = `${SYSTEM_DIR}/config.json`;
const STYLE_PATH = `${SYSTEM_DIR}/style.css`;

export interface VaultConfig {
  theme: 'system' | 'light' | 'dark';
  accent: string;
  /** Custom background colour as #rrggbb. Empty means "use the theme's". */
  background: string;
  attachmentsFolder: string;
  quickNotesFolder: string;
  /** Note that items added from the calendar are written to. */
  calendarFile: string;
  /** Items in the trash older than this many days are deleted for good when the vault opens. */
  trashDays: number;
  /** Whether rendered HTML pages may reach the internet. Off keeps vault content from leaving the device. */
  htmlNetwork: boolean;
  /** Show the system folder (settings, pasted images, trash) in the file list. */
  showSystem: boolean;
  /** Widest the text column gets, in pixels. 0 is automatic: wider on wide screens, always centred. */
  textWidth: number;
}

export const DEFAULT_CONFIG: VaultConfig = {
  theme: 'system',
  accent: '#3d8b6e',
  background: '',
  attachmentsFolder: `${SYSTEM_DIR}/attachments`,
  quickNotesFolder: 'Notes/Quick Notes',
  calendarFile: 'Calendar.md',
  trashDays: 30,
  htmlNetwork: false,
  showSystem: false,
  textWidth: 0,
};

export async function loadConfig(fs: VaultFS): Promise<{ config: VaultConfig; css: string }> {
  let config = DEFAULT_CONFIG;
  let css = '';
  try {
    config = { ...DEFAULT_CONFIG, ...JSON.parse(await fs.readText(CONFIG_PATH)) };
  } catch {
    /* no config yet: defaults */
  }
  try {
    css = await fs.readText(STYLE_PATH);
  } catch {
    /* optional */
  }
  return { config, css };
}

export async function loadCss(fs: VaultFS): Promise<string> {
  try {
    return await fs.readText(STYLE_PATH);
  } catch {
    return '';
  }
}

export async function saveConfig(fs: VaultFS, config: VaultConfig) {
  // Only settings that differ from the defaults are written, so a vault follows the defaults as they evolve.
  const changed = Object.fromEntries(
    Object.entries(config).filter(([k, v]) => v !== (DEFAULT_CONFIG as any)[k]),
  );
  await fs.write(CONFIG_PATH, JSON.stringify(changed, null, 2) + '\n');
}

/** Settings that hold a vault path, and so must follow the file or folder when it's moved or renamed. */
export const PATH_SETTINGS = ['attachmentsFolder', 'quickNotesFolder', 'calendarFile'] as const;

export const isHex = (s: string) => /^#[0-9a-f]{6}$/i.test(s);

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const INK_DARK = '#1c1e22';
const INK_LIGHT = '#eceae6';

export function applyConfig(config: VaultConfig, css: string) {
  const root = document.documentElement;
  if (config.theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = config.theme;
  root.style.setProperty('--accent', isHex(config.accent) ? config.accent : DEFAULT_CONFIG.accent);
  const width = Number(config.textWidth) || 0;
  if (width > 0) root.style.setProperty('--text-width', `${Math.max(320, width)}px`);
  else root.style.removeProperty('--text-width');

  // A custom background picks its own text colour: whichever of dark or light ink reads better on it.
  // Panels, borders and muted text are all mixed from these two in the stylesheet.
  if (isHex(config.background)) {
    const light = contrast(config.background, INK_LIGHT) > contrast(config.background, INK_DARK);
    root.style.setProperty('--bg', config.background);
    root.style.setProperty('--text', light ? INK_LIGHT : INK_DARK);
    root.style.colorScheme = light ? 'dark' : 'light';
  } else {
    root.style.removeProperty('--bg');
    root.style.removeProperty('--text');
    root.style.colorScheme = '';
  }

  let el = document.getElementById('vault-style');
  if (!el) {
    el = document.createElement('style');
    el.id = 'vault-style';
    document.head.appendChild(el);
  }
  el.textContent = css;
}

/** Trash entries are named `<UTC timestamp>-<original name>`; delete the ones past their keep time. */
export async function purgeTrash(fs: VaultFS, days: number) {
  if (!(days > 0)) return;
  const tree = await fs.tree();
  const trash =
    tree.find((e) => e.path === SYSTEM_DIR)?.children?.find((e) => e.path === TRASH_DIR)?.children ?? [];
  const cutoff = Date.now() - days * 86_400_000;
  for (const entry of trash) {
    const m = entry.name.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)-/);
    if (!m) continue;
    const when = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    if (when < cutoff) await fs.remove(entry.path).catch(() => undefined);
  }
}
