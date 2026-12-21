/**
 * Packed date used across the database: uint16 LE,
 * year = 1910 + (n >> 9), month = (n >> 5) & 15, day = n & 31.
 * Returns an ISO date or null for empty/invalid values; 0x0101 marks a date that is not set.
 */
export const DATE_NOT_SET = 0x0101;

export function unpackDate(n: number): string | null {
  if (n === DATE_NOT_SET) return null;
  const y = 1910 + (n >> 9);
  const m = (n >> 5) & 15;
  const d = n & 31;
  if (!m || m > 12 || !d) return null;
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function dateField(v: Buffer | undefined): string | null {
  return datesField(v)[0] ?? null;
}

/**
 * All dates of a card date field. The field holds one packed date per value (a joint act has one date per
 * authority); a 4-byte value whose second half is a plausible year is a single date with its full year
 * (used past 2037, where the packed year runs out).
 */
export function datesField(v: Buffer | undefined): string[] {
  if (!v || v.length < 2 || v.length % 2) return [];
  if (v.length === 4) {
    const year = v.readUInt16LE(2);
    if (year >= 1900 && year <= 2200) {
      const n = v.readUInt16LE(0);
      const m = (n >> 5) & 15;
      const d = n & 31;
      if (n !== DATE_NOT_SET && m && m <= 12 && d && d <= new Date(Date.UTC(year, m, 0)).getUTCDate()) {
        return [`${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`];
      }
    }
  }
  const out: string[] = [];
  for (let i = 0; i < v.length; i += 2) {
    const d = unpackDate(v.readUInt16LE(i));
    if (d && !out.includes(d)) out.push(d);
  }
  return out;
}
