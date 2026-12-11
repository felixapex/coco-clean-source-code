import assert from 'node:assert/strict';
import test from 'node:test';
import pngjs from 'pngjs';
import { comparePngFidelity } from '../scripts/lib/png-fidelity.mjs';

const { PNG } = pngjs;

function image(width, height, pixel) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const [red, green, blue, alpha = 255] = pixel(x, y);
      png.data[offset] = red;
      png.data[offset + 1] = green;
      png.data[offset + 2] = blue;
      png.data[offset + 3] = alpha;
    }
  }
  return PNG.sync.write(png);
}

test('blank source screenshot tail is removed only when both measured document heights agree', () => {
  const source = image(2, 4, (x, y) => (y < 3 ? [20 + x, 30 + y, 40] : [255, 255, 255]));
  const local = image(2, 3, (x, y) => [20 + x, 30 + y, 40]);

  const result = comparePngFidelity(source, local, {
    referenceDocumentHeight: 3,
    candidateDocumentHeight: 3,
  });

  assert.equal(result.exactSize, true);
  assert.equal(result.similarity, 1);
  assert.deepEqual(result.originalSize, [2, 4]);
  assert.deepEqual(result.normalizedOriginalSize, [2, 3]);
  assert.deepEqual(result.blankTailNormalization, {
    applied: true,
    originalRowsRemoved: 1,
    localRowsRemoved: 0,
  });
});

test('nonblank screenshot tail remains a real size mismatch', () => {
  const source = image(2, 4, (x, y) => (y === 3 && x === 1 ? [0, 0, 0] : [255, 255, 255]));
  const local = image(2, 3, () => [255, 255, 255]);

  const result = comparePngFidelity(source, local, {
    referenceDocumentHeight: 3,
    candidateDocumentHeight: 3,
  });

  assert.equal(result.exactSize, false);
  assert.equal(result.blankTailNormalization.applied, false);
});

test('blank tails are not normalized when measured document heights differ', () => {
  const source = image(2, 4, () => [255, 255, 255]);
  const local = image(2, 3, () => [255, 255, 255]);

  const result = comparePngFidelity(source, local, {
    referenceDocumentHeight: 3,
    candidateDocumentHeight: 2,
  });

  assert.equal(result.exactSize, false);
  assert.equal(result.blankTailNormalization.applied, false);
});
