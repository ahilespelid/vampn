import jsQR from 'jsqr';

import {qrMatrix} from '../src/qr';
import {qrPng} from '../src/qrPng';

const {inflateSync} = jest.requireActual('node:zlib');
const {Buffer} = jest.requireActual('node:buffer');

test('картинка с QR-кодом: правильный PNG, и камера читает из него ту же ссылку', () => {
  const link = 'https://vamp.new.litewms.ru/share/AbC_def-1234567890xyz01';
  const png = Buffer.from(qrPng(qrMatrix(link)), 'base64');
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  const side = png.readUInt32BE(16);
  expect(png.readUInt32BE(20)).toBe(side);
  expect(side).toBeGreaterThan(400);
  // inflate сам сверяет контрольную сумму
  const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  const line = Math.ceil(side / 8) + 1;
  expect(raw).toHaveLength(line * side);
  const rgba = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      // eslint-disable-next-line no-bitwise
      const v = (raw[y * line + 1 + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
      rgba.fill(v, (y * side + x) * 4, (y * side + x) * 4 + 3);
    }
  }
  expect(jsQR(rgba, side, side)?.data).toBe(link);
});
