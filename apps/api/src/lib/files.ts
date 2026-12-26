import { randomUUID } from 'node:crypto';
import { createReadStream, mkdirSync } from 'node:fs';
import { rename, rm, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import exifReader from 'exif-reader';
import sharp from 'sharp';
import { Throttle } from '../services/external.ts';
import { HttpError } from './errors.ts';

sharp.cache(false);
sharp.concurrency(2);

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export function sniffImage(b: Buffer): ImageMime | null {
  if (b.length > 12) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  }
  return null;
}

// Large phone photos are fine; the byte limits and one-at-a-time processing keep memory in check.
const openImage = (b: Buffer) => sharp(b, { limitInputPixels: 120_000_000, failOn: 'error' });
const imageWork = new Throttle(2);
const badImage = () => new HttpError(400, 'bad_image', 'Use a JPEG, PNG or WebP picture');

/** Left free so a disk full of uploads cannot stop the database from saving. */
const RESERVE_BYTES = 1_000_000_000;

const EXTENSIONS: Record<string, string[]> = {
  'application/pdf': ['pdf'], 'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/webp': ['webp'], 'text/plain': ['txt'],
};

/** Decides the type from the content, and insists the file name agrees with it. */
export async function checkDocument(name: string, b: Buffer): Promise<string> {
  const mime = b.subarray(0, 5).toString('latin1') === '%PDF-' ? 'application/pdf' : (sniffImage(b) ?? (isPlainText(b) ? 'text/plain' : null));
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  if (!mime || !EXTENSIONS[mime]!.includes(ext))
    throw new HttpError(400, 'bad_document', 'Only PDF, JPEG, PNG, WebP and plain TXT files are allowed');
  if (mime.startsWith('image/')) await openImage(b).metadata().catch(() => { throw badImage(); });
  return mime;
}

function isPlainText(b: Buffer) {
  let s: string;
  try {
    s = new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return false;
  }
  // No control characters, and nothing a browser might be talked into treating as markup.
  return s.trim() !== '' && !/[\0-\x08\x0e-\x1f\x7f]/.test(s) && !/<\s*(!doctype|\?xml|html|head|body|script|svg|iframe|meta|style|object|embed)\b/i.test(s);
}

export class FileStore {
  private readonly root: string;
  constructor(dataDir: string, private readonly freeBytes = async (dir: string) => { const s = await statfs(dir); return s.bavail * s.bsize; }) {
    this.root = join(dataDir, 'files');
    for (const d of ['images', 'documents', 'photos']) mkdirSync(join(this.root, d), { recursive: true });
  }

  // Ids are always UUIDs we generated, read back from the database: never user input.
  imagePath = (id: string, thumb: boolean) => join(this.root, 'images', `${id}${thumb ? '-thumb' : ''}.webp`);
  documentPath = (id: string) => join(this.root, 'documents', id);
  photoPath = (id: string, thumb: boolean) => join(this.root, 'photos', thumb ? `${id}-thumb.webp` : `${id}.jpg`);
  open = (path: string) => createReadStream(path);

  private async write(path: string, data: Buffer) {
    if ((await this.freeBytes(this.root)) < RESERVE_BYTES + data.length)
      throw new HttpError(507, 'storage_full', 'The server is almost out of storage space, so nothing more can be uploaded');
    await writeFile(`${path}.tmp`, data, { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }

  async saveDocument(data: Buffer) {
    const id = randomUUID();
    await this.write(this.documentPath(id), data);
    return id;
  }

  /** Re-encodes from pixels, which drops EXIF, GPS and anything hidden in the file. */
  async saveCover(data: Buffer) {
    if (!sniffImage(data)) throw badImage();
    const id = randomUUID();
    try {
      const base = openImage(data).rotate();
      const size = (n: number) => base.clone().resize(n, n, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      const [full, thumb] = await imageWork.run(async () => [await size(1600), await size(480)] as const);
      await this.write(this.imagePath(id, false), full);
      await this.write(this.imagePath(id, true), thumb);
    } catch (e) {
      await this.removeImages([id]);
      if ((e as NodeJS.ErrnoException).code) throw e; // disk problem, not a bad picture
      throw badImage();
    }
    return id;
  }

  /** Keeps the date taken for the database, then re-encodes: location and all other metadata are gone. */
  async savePhoto(data: Buffer) {
    if (!sniffImage(data)) throw badImage();
    const id = randomUUID();
    try {
      return await imageWork.run(async () => {
        const base = openImage(data).rotate();
        const taken = dateTaken((await openImage(data).metadata()).exif);
        const full = await base.clone().resize(4096, 4096, { fit: 'inside', withoutEnlargement: true })
          .flatten({ background: '#fff' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer({ resolveWithObject: true });
        const thumb = await sharp(full.data).resize(640, 640, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
        await this.write(this.photoPath(id, false), full.data);
        await this.write(this.photoPath(id, true), thumb);
        return { id, taken, width: full.info.width, height: full.info.height };
      });
    } catch (e) {
      await this.removePhotos([id]);
      if ((e as NodeJS.ErrnoException).code) throw e;
      throw badImage();
    }
  }

  removePhotos = (ids: string[]) =>
    Promise.all(ids.flatMap((id) => [true, false].map((t) => rm(this.photoPath(id, t), { force: true }))));
  removeImages = (ids: string[]) =>
    Promise.all(ids.flatMap((id) => [true, false].map((t) => rm(this.imagePath(id, t), { force: true }))));
  removeDocuments = (ids: string[]) => Promise.all(ids.map((id) => rm(this.documentPath(id), { force: true })));
}

/** Camera clocks record local time without a zone: returned as "YYYY-MM-DDTHH:mm". */
function dateTaken(exif: Buffer | undefined): string | null {
  if (!exif) return null;
  try {
    const p = exifReader(exif).Photo;
    const d = p?.DateTimeOriginal ?? p?.DateTimeDigitized;
    return d instanceof Date && d.getTime() > 0 ? d.toISOString().slice(0, 16) : null;
  } catch {
    return null; // damaged metadata is no reason to refuse a photo
  }
}
