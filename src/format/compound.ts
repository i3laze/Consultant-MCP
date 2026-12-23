/** The container of the old office formats: named streams cut into sectors. */

const CFB = 'd0cf11e0a1b11ae1';

export const isCompoundFile = (data: Buffer): boolean => data.length > 512 && data.toString('hex', 0, 8) === CFB;

/** Streams of a compound file by name. */
export function streams(data: Buffer): Map<string, () => Buffer> {
  const size = 1 << data.readUInt16LE(30);
  const miniSize = 1 << data.readUInt16LE(32);
  if (size < 512 || size > 4096 || miniSize > size) throw new Error('not a compound file');
  const cutoff = data.readUInt32LE(56);
  const sector = (n: number): Buffer => data.subarray((n + 1) * size, (n + 2) * size);
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) fatSectors.push(data.readUInt32LE(76 + i * 4));
  for (let next = data.readUInt32LE(68), n = data.readUInt32LE(72); n > 0 && next < 0xfffffffa; n--) {
    const s = sector(next);
    if (s.length < size) break;
    for (let i = 0; i < size - 4; i += 4) fatSectors.push(s.readUInt32LE(i));
    next = s.readUInt32LE(size - 4);
  }
  const fat = Buffer.concat(fatSectors.filter((n) => n < 0xfffffffa).map(sector));
  const chain = (table: Buffer, first: number, part: (n: number) => Buffer): Buffer => {
    const parts: Buffer[] = [];
    // No chain is longer than the table: a longer one goes in a circle.
    for (let n = first, left = table.length / 4; n < 0xfffffffa && left > 0; left--) {
      parts.push(part(n));
      n = n * 4 + 4 <= table.length ? table.readUInt32LE(n * 4) : 0xfffffffe;
    }
    return Buffer.concat(parts);
  };
  const directory = chain(fat, data.readUInt32LE(48), sector);
  const miniFat = chain(fat, data.readUInt32LE(60), sector);
  const out = new Map<string, () => Buffer>();
  let mini: Buffer | undefined;
  const root = directory.length >= 128 ? directory.readUInt32LE(116) : 0xfffffffe;
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    if (directory[at + 66] !== 2) continue;
    const name = directory.toString('utf16le', at, at + Math.max(0, Math.min(64, directory.readUInt16LE(at + 64)) - 2));
    const first = directory.readUInt32LE(at + 116);
    const length = directory.readUInt32LE(at + 120);
    if (out.has(name)) continue;
    out.set(name, () => {
      if (length >= cutoff) return chain(fat, first, sector).subarray(0, length);
      const whole = (mini ??= chain(fat, root, sector));
      return chain(miniFat, first, (n) => whole.subarray(n * miniSize, (n + 1) * miniSize)).subarray(0, length);
    });
  }
  return out;
}
