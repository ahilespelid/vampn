/* eslint-disable no-bitwise */
/** Картинка PNG с QR-кодом (base64): строится на устройстве, ключ никуда не отправляется. Два цвета, без сжатия. */
export function qrPng(rows: boolean[][], cell = 14): string {
  const quiet = 4;
  const side = (rows.length + quiet * 2) * cell;
  const line = Math.ceil(side / 8);
  const raw = new Uint8Array((line + 1) * side).fill(0xff);
  for (let y = 0; y < side; y++) {
    const at = y * (line + 1);
    raw[at] = 0; // без фильтра
    const row = rows[Math.floor(y / cell) - quiet];
    for (let x = 0; row && x < side; x++) {
      if (row[Math.floor(x / cell) - quiet]) {
        raw[at + 1 + (x >> 3)] &= ~(0x80 >> (x & 7));
      }
    }
  }
  const zip: number[] = [0x78, 0x01];
  for (let i = 0; i < raw.length; i += 65535) {
    const part = raw.subarray(i, i + 65535);
    zip.push(i + part.length >= raw.length ? 1 : 0, part.length & 255, part.length >> 8, ~part.length & 255, (~part.length >> 8) & 255);
    part.forEach(b => zip.push(b));
  }
  let a = 1;
  let b = 0;
  raw.forEach(v => {
    a = (a + v) % 65521;
    b = (b + a) % 65521;
  });
  zip.push(b >> 8, b & 255, a >> 8, a & 255);
  return base64(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].concat(
      chunk('IHDR', int(side).concat(int(side), [1, 0, 0, 0, 0])),
      chunk('IDAT', zip),
      chunk('IEND', []),
    ),
  );
}

const int = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, data: number[]): number[] {
  const body = [...type].map(c => c.charCodeAt(0)).concat(data);
  let crc = -1;
  for (const v of body) {
    crc ^= v;
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return int(data.length).concat(body, int(~crc));
}

function base64(bytes: number[]): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out.push(abc[n >> 18], abc[(n >> 12) & 63], i + 1 < bytes.length ? abc[(n >> 6) & 63] : '=', i + 2 < bytes.length ? abc[n & 63] : '=');
  }
  return out.join('');
}
