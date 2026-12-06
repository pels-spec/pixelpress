import { decompressFrames, parseGIF } from 'gifuct-js';

function writeUint24(view, offset, value) {
  view[offset] = value & 0xff;
  view[offset + 1] = (value >>> 8) & 0xff;
  view[offset + 2] = (value >>> 16) & 0xff;
}

function fourCC(value) {
  return Uint8Array.from(value, (character) => character.charCodeAt(0));
}

function makeChunk(type, payload) {
  const paddedLength = payload.length + (payload.length % 2);
  const result = new Uint8Array(8 + paddedLength);
  result.set(fourCC(type), 0);
  new DataView(result.buffer).setUint32(4, payload.length, true);
  result.set(payload, 8);
  return result;
}

function concat(parts) {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  parts.forEach((part) => {
    result.set(part, offset);
    offset += part.length;
  });
  return result;
}

export function extractWebPImageChunks(buffer) {
  const bytes = new Uint8Array(buffer);
  const text = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (text(0, 4) !== 'RIFF' || text(8, 4) !== 'WEBP') throw new Error('A GIF frame could not be encoded as WebP.');

  const chunks = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const type = text(offset, 4);
    const size = view.getUint32(offset + 4, true);
    const end = offset + 8 + size + (size % 2);
    if (end > bytes.length) throw new Error('The browser returned an invalid WebP frame.');
    if (type === 'ALPH' || type === 'VP8 ' || type === 'VP8L') chunks.push(bytes.slice(offset, end));
    offset = end;
  }
  if (!chunks.some((chunk) => String.fromCharCode(...chunk.subarray(0, 4)) === 'VP8 ' || String.fromCharCode(...chunk.subarray(0, 4)) === 'VP8L')) {
    throw new Error('The browser returned a WebP frame without image data.');
  }
  return concat(chunks);
}

export function assembleAnimatedWebP(frames, width, height) {
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x12; // Animation and alpha.
  writeUint24(vp8x, 4, width - 1);
  writeUint24(vp8x, 7, height - 1);

  const anim = new Uint8Array(6); // Transparent background, infinite loop.
  const chunks = [makeChunk('VP8X', vp8x), makeChunk('ANIM', anim)];
  frames.forEach((frame) => {
    const header = new Uint8Array(16);
    writeUint24(header, 6, width - 1);
    writeUint24(header, 9, height - 1);
    writeUint24(header, 12, Math.max(1, Math.min(0xffffff, Math.round(frame.duration))));
    header[15] = 0x02; // Full composited frame: replace instead of alpha-blending.
    chunks.push(makeChunk('ANMF', concat([header, frame.imageChunks])));
  });

  const body = concat([fourCC('WEBP'), ...chunks]);
  const file = new Uint8Array(8 + body.length);
  file.set(fourCC('RIFF'), 0);
  new DataView(file.buffer).setUint32(4, body.length, true);
  file.set(body, 8);
  return new Blob([file], { type: 'image/webp' });
}

function canvasToWebP(canvas, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob?.type === 'image/webp') resolve(blob);
    else reject(new Error('WebP encoding is unavailable in this browser.'));
  }, 'image/webp', quality / 100));
}

export async function convertAnimatedGif(file, quality, dimensions) {
  const gif = parseGIF(await file.arrayBuffer());
  const frames = decompressFrames(gif, true);
  if (!frames.length) throw new Error('This GIF does not contain any readable frames.');

  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = gif.lsd.width;
  sourceCanvas.height = gif.lsd.height;
  const sourceContext = sourceCanvas.getContext('2d');
  const patchCanvas = document.createElement('canvas');
  const patchContext = patchCanvas.getContext('2d');
  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = dimensions.width;
  outputCanvas.height = dimensions.height;
  const outputContext = outputCanvas.getContext('2d', { alpha: true });
  outputContext.imageSmoothingEnabled = true;
  outputContext.imageSmoothingQuality = 'high';

  const encodedFrames = [];
  let previousFrame = null;
  let restoreImage = null;
  for (const frame of frames) {
    if (previousFrame?.disposalType === 2) {
      sourceContext.clearRect(previousFrame.dims.left, previousFrame.dims.top, previousFrame.dims.width, previousFrame.dims.height);
    } else if (previousFrame?.disposalType === 3 && restoreImage) {
      sourceContext.putImageData(restoreImage, 0, 0);
    }

    restoreImage = frame.disposalType === 3
      ? sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height)
      : null;
    patchCanvas.width = frame.dims.width;
    patchCanvas.height = frame.dims.height;
    patchContext.putImageData(new ImageData(frame.patch, frame.dims.width, frame.dims.height), 0, 0);
    sourceContext.drawImage(patchCanvas, frame.dims.left, frame.dims.top);

    outputContext.clearRect(0, 0, outputCanvas.width, outputCanvas.height);
    outputContext.drawImage(sourceCanvas, 0, 0, outputCanvas.width, outputCanvas.height);
    const frameBlob = await canvasToWebP(outputCanvas, quality);
    encodedFrames.push({ duration: frame.delay, imageChunks: extractWebPImageChunks(await frameBlob.arrayBuffer()) });
    previousFrame = frame;
  }
  return assembleAnimatedWebP(encodedFrames, dimensions.width, dimensions.height);
}
