import { RomError } from '@awm/rom';

/**
 * Just enough of the zip format to take a game out of an archive the player
 * picked (stored or deflated entries, through the browser's DecompressionStream).
 * A damaged archive gives a `RomError`, never a partial file.
 */
export const isZip = (b: Uint8Array) => b.length > 22 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;

export interface ZipEntry {
  name: string;
  size: number;
  read(): Promise<Uint8Array>;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  try {
    const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    throw new RomError('unknown', 'Damaged zip: entry not readable');
  }
}

export function zipEntries(b: Uint8Array): ZipEntry[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // End of central directory: last signature 0x06054b50 within the final 64 KiB.
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 0x10016); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) return [];
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const out: ZipEntry[] = [];
  for (let n = 0; n < count && p + 46 <= b.length && v.getUint32(p, true) === 0x02014b50; n++) {
    const method = v.getUint16(p + 10, true);
    const packed = v.getUint32(p + 20, true);
    const size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extra = v.getUint16(p + 30, true);
    const comment = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extra + comment;
    const read = async () => {
      if (local + 30 > b.length) throw new RomError('unknown', 'Damaged zip: entry outside the archive');
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      if (start + packed > b.length) throw new RomError('unknown', 'Damaged zip: entry cut short');
      const data = b.subarray(start, start + packed);
      if (method !== 0 && method !== 8) throw new RomError('unknown', 'Zip compression method not supported');
      const out = method === 0 ? data.slice() : await inflate(data);
      if (out.length !== size) throw new RomError('unknown', 'Damaged zip: wrong entry size');
      return out;
    };
    if (!name.endsWith('/')) out.push({ name, size, read });
  }
  return out;
}
