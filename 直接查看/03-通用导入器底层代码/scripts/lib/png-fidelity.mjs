import pngjs from 'pngjs';

const { PNG } = pngjs;

function finitePositiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function isBlankPixel(data, offset, whiteThreshold) {
  const alpha = data[offset + 3];
  if (alpha === 0) return true;
  return data[offset] >= whiteThreshold
    && data[offset + 1] >= whiteThreshold
    && data[offset + 2] >= whiteThreshold;
}

function blankTailRows(image, documentHeight, whiteThreshold) {
  const height = finitePositiveInteger(documentHeight);
  if (!height || height >= image.height) return 0;
  for (let y = height; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const offset = (y * image.width + x) * 4;
      if (!isBlankPixel(image.data, offset, whiteThreshold)) return 0;
    }
  }
  return image.height - height;
}

function cropHeight(image, height) {
  if (height === image.height) return image;
  const cropped = new PNG({ width: image.width, height });
  PNG.bitblt(image, cropped, 0, 0, image.width, height, 0, 0);
  return cropped;
}

function normalizeBlankCaptureTails(reference, candidate, options) {
  const referenceDocumentHeight = finitePositiveInteger(options.referenceDocumentHeight);
  const candidateDocumentHeight = finitePositiveInteger(options.candidateDocumentHeight);
  const sameDocumentHeight = referenceDocumentHeight
    && candidateDocumentHeight
    && referenceDocumentHeight === candidateDocumentHeight;
  if (!sameDocumentHeight) {
    return { reference, candidate, referenceRows: 0, candidateRows: 0, applied: false };
  }

  const whiteThreshold = Number.isFinite(options.whiteThreshold)
    ? Math.max(0, Math.min(255, Number(options.whiteThreshold)))
    : 250;
  const referenceRows = blankTailRows(reference, referenceDocumentHeight, whiteThreshold);
  const candidateRows = blankTailRows(candidate, candidateDocumentHeight, whiteThreshold);
  return {
    reference: referenceRows ? cropHeight(reference, referenceDocumentHeight) : reference,
    candidate: candidateRows ? cropHeight(candidate, candidateDocumentHeight) : candidate,
    referenceRows,
    candidateRows,
    applied: referenceRows > 0 || candidateRows > 0,
  };
}

export function comparePngFidelity(referenceBuffer, candidateBuffer, options = {}) {
  const decodedReference = PNG.sync.read(referenceBuffer);
  const decodedCandidate = PNG.sync.read(candidateBuffer);
  const normalized = normalizeBlankCaptureTails(decodedReference, decodedCandidate, options);
  const reference = normalized.reference;
  const candidate = normalized.candidate;
  const width = Math.max(reference.width, candidate.width);
  const height = Math.max(reference.height, candidate.height);
  const left = new PNG({ width, height }); left.data.fill(255);
  const right = new PNG({ width, height }); right.data.fill(255);
  PNG.bitblt(reference, left, 0, 0, reference.width, reference.height, 0, 0);
  PNG.bitblt(candidate, right, 0, 0, candidate.width, candidate.height, 0, 0);
  let squaredError = 0;
  for (let index = 0; index < left.data.length; index += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      const delta = left.data[index + channel] - right.data[index + channel];
      squaredError += delta * delta;
    }
  }
  return {
    similarity: 1 - Math.sqrt(squaredError / (width * height * 3)) / 255,
    exactSize: reference.width === candidate.width && reference.height === candidate.height,
    originalSize: [decodedReference.width, decodedReference.height],
    localSize: [decodedCandidate.width, decodedCandidate.height],
    normalizedOriginalSize: [reference.width, reference.height],
    normalizedLocalSize: [candidate.width, candidate.height],
    blankTailNormalization: {
      applied: normalized.applied,
      originalRowsRemoved: normalized.referenceRows,
      localRowsRemoved: normalized.candidateRows,
    },
  };
}
