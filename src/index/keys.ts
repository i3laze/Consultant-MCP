/**
 * Word keys of the text index.
 *
 * One byte per character, upper case only:
 *   0x42..0x4b  digits 0-9
 *   0x4c..0x7e  Latin A-Z   (step 2)
 *   0x80..0xc0  Russian А-Я with Ё after Е (step 2)
 * Bytes below 0x42 are markers of special (non-word) keys.
 */

const RUSSIAN = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ';

const toByte = new Map<string, number>();
const toChar = new Map<number, string>();
for (let i = 0; i < 10; i++) set(String(i), 0x42 + i);
for (let i = 0; i < 26; i++) set(String.fromCharCode(65 + i), 0x4c + 2 * i);
for (let i = 0; i < RUSSIAN.length; i++) set(RUSSIAN[i], 0x80 + 2 * i);

function set(ch: string, byte: number): void {
  toByte.set(ch, byte);
  toChar.set(byte, ch);
}

/** Encode a word for lookup; undefined when it has a character the index cannot hold. */
export function encodeKey(word: string): Buffer | undefined {
  const up = word.toUpperCase();
  const out = Buffer.alloc(up.length);
  for (let i = 0; i < up.length; i++) {
    const b = toByte.get(up[i]);
    if (b === undefined) return undefined;
    out[i] = b;
  }
  return out;
}

/** Decode a key to text; special bytes are shown as \xNN. */
export function decodeKey(key: Buffer): string {
  let s = '';
  for (const b of key) s += toChar.get(b) ?? `\\x${b.toString(16).padStart(2, '0')}`;
  return s;
}

/** True when every byte of the key is a letter or digit. */
export function isWordKey(key: Buffer): boolean {
  for (const b of key) if (!toChar.has(b)) return false;
  return key.length > 0;
}
