import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { join, resolve, sep } from 'path';

export type StorageKind = 'photo' | 'signature';

export interface StoredImage {
  /** Storage key "<kind>/<uuid>.<ext>": kept in the database, never sent to clients. */
  ref: string;
  mime: string;
}

const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png' };

/** Image types recognised from the first bytes, never from the declared MIME type. */
export function sniffImage(bytes: Buffer): 'jpg' | 'png' | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes.subarray(1, 4).toString('latin1') === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a) return 'png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  return null;
}

/**
 * Local file storage for holder photos and signatures. Files live under STORAGE_DIR
 * (default apps/backend/storage) as <kind>/<uuid>.<ext>. Swap for object storage by
 * replacing this service only.
 */
@Injectable()
export class StorageService {
  private get root() {
    return resolve(process.env.STORAGE_DIR || join(process.cwd(), 'storage'));
  }

  private path(ref: string) {
    if (!/^(photo|signature)\/[0-9a-f-]{36}\.(jpg|png)$/.test(ref)) throw new BadRequestException('Invalid storage reference');
    const p = resolve(this.root, ref);
    if (!p.startsWith(this.root + sep)) throw new BadRequestException('Invalid storage reference');
    return p;
  }

  async putImage(kind: StorageKind, bytes: Buffer, ext: 'jpg' | 'png'): Promise<StoredImage> {
    const ref = `${kind}/${randomUUID()}.${ext}`;
    await fs.mkdir(join(this.root, kind), { recursive: true });
    await fs.writeFile(this.path(ref), bytes, { flag: 'wx' });
    return { ref, mime: MIME[ext] };
  }

  async read(ref: string): Promise<{ bytes: Buffer; mime: string }> {
    try {
      const bytes = await fs.readFile(this.path(ref));
      return { bytes, mime: MIME[ref.slice(ref.lastIndexOf('.') + 1)] ?? 'application/octet-stream' };
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      throw new NotFoundException('Image not found');
    }
  }

  /** data: URI for the card renderer, or null when the file cannot be read. */
  async dataUri(ref: string | null | undefined): Promise<string | null> {
    if (!ref) return null;
    try {
      const { bytes, mime } = await this.read(ref);
      return `data:${mime};base64,${bytes.toString('base64')}`;
    } catch {
      return null;
    }
  }

  async remove(ref: string | null | undefined) {
    if (!ref) return;
    await fs.unlink(this.path(ref)).catch(() => undefined);
  }
}
