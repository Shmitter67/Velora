import { join } from '../util/path';
import type { Ctx } from './context';

export const imagesIn = (list?: FileList | null) =>
  Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));

/** Save a pasted or dropped image into the vault's attachments folder. Returns its vault path. */
export async function saveAttachment(ctx: Ctx, file: File): Promise<string> {
  const ext = (file.name.match(/\.(\w+)$/)?.[1] ?? file.type.split('/')[1] ?? 'png').toLowerCase();
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const generic = !file.name || /^image\.\w+$/i.test(file.name);
  const base = generic ? 'pasted' : file.name.replace(/\.\w+$/, '').replace(/[^\w.-]+/g, '-');
  let dest = join(ctx.config.attachmentsFolder, `${base}-${stamp}.${ext}`);
  for (let i = 2; await ctx.fs.stat(dest); i++) {
    dest = join(ctx.config.attachmentsFolder, `${base}-${stamp}-${i}.${ext}`);
  }
  await ctx.fs.write(dest, file);
  return dest;
}

/** Natural pixel size of an image file, or null if it can't be decoded. */
export function imageSize(blob: Blob): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img.naturalWidth ? { width: img.naturalWidth, height: img.naturalHeight } : null);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}
