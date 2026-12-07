import { decompressFrame, parseGIF } from 'gifuct-js';

const maxGifFileBytes = 128 * 1024 * 1024;
const maxAnimationBytes = 256 * 1024 * 1024;
const maxGifFramePixels = 40_000_000;
const maxGifWorkPixels = 600_000_000;
const maxGifFrames = 1500;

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
  const chunks = [fourCC('WEBP'), makeChunk('VP8X', vp8x), makeChunk('ANIM', anim)];
  let bytes = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  frames.forEach((frame) => {
    const header = new Uint8Array(24);
    const chunkSize = 16 + frame.imageChunks.length;
    header.set(fourCC('ANMF'));
    new DataView(header.buffer).setUint32(4, chunkSize, true);
    writeUint24(header, 14, width - 1);
    writeUint24(header, 17, height - 1);
    writeUint24(header, 20, Math.max(1, Math.min(0xffffff, Math.round(frame.duration || 100))));
    header[23] = 0x02; // Full composited frame: replace instead of alpha-blending.
    chunks.push(header, frame.imageChunks);
    if (chunkSize % 2) chunks.push(Uint8Array.of(0));
    bytes += 8 + chunkSize + (chunkSize % 2);
  });
  const riff = new Uint8Array(8);
  riff.set(fourCC('RIFF'));
  new DataView(riff.buffer).setUint32(4, bytes, true);
  return new Blob([riff, ...chunks], { type: 'image/webp' });
}

function canvasToWebP(canvas, quality) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob?.type === 'image/webp') resolve(blob);
    else reject(new Error('WebP encoding is unavailable in this browser.'));
  }, 'image/webp', quality / 100));
}

export async function getGifDimensions(file) {
  if (file.size > maxGifFileBytes) throw new Error('GIF input must be 128 MB or smaller.');
  const bytes = await file.slice(0, 10).arrayBuffer();
  if (bytes.byteLength !== 10 || !/^GIF8[79]a$/.test(String.fromCharCode(...new Uint8Array(bytes, 0, 6)))) {
    throw new Error('This file does not have a readable GIF header.');
  }
  const header = new DataView(bytes);
  const width = header.getUint16(6, true);
  const height = header.getUint16(8, true);
  if (!width || !height || width > 16383 || height > 16383 || width * height > maxGifFramePixels) {
    throw new Error('GIF dimensions must be at most 16,383 px per side and 40 megapixels.');
  }
  return { width, height };
}

export async function convertAnimatedGif(file, quality, dimensions) {
  const source = await getGifDimensions(file);
  const gif = parseGIF(await file.arrayBuffer());
  const frames = gif.frames.filter((frame) => frame.image);
  if (!frames.length) throw new Error('This GIF does not contain any readable frames.');
  if (frames.length > maxGifFrames) throw new Error('GIF input must contain 1,500 frames or fewer.');
  let workPixels = 0;
  const outputPixels = dimensions.width * dimensions.height;
  for (const { image } of frames) {
    const { width, height, left, top } = image.descriptor;
    const { minCodeSize } = image.data;
    if (!width || !height || left + width > source.width || top + height > source.height ||
      !Number.isInteger(minCodeSize) || minCodeSize < 2 || minCodeSize > 8) throw new Error('The GIF contains an invalid frame.');
    workPixels += width * height + outputPixels;
    if (workPixels > maxGifWorkPixels) throw new Error('This GIF has too many pixels across its frames. Try a smaller output size or a shorter GIF.');
  }

  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = source.width;
  sourceCanvas.height = source.height;
  const sourceContext = sourceCanvas.getContext('2d');
  const patchCanvas = document.createElement('canvas');
  const patchContext = patchCanvas.getContext('2d');
  const outputCanvas = document.createElement('canvas');
  outputCanvas.width = dimensions.width;
  outputCanvas.height = dimensions.height;
  const outputContext = outputCanvas.getContext('2d', { alpha: true });
  if (!sourceContext || !patchContext || !outputContext) throw new Error('The browser could not allocate a canvas for this GIF.');
  outputContext.imageSmoothingEnabled = true;
  outputContext.imageSmoothingQuality = 'high';

  const encodedFrames = [];
  let outputBytes = 30;
  let previousFrame = null;
  let restoreImage = null;
  for (const encodedFrame of frames) {
    const frame = decompressFrame(encodedFrame, gif.gct, true);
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
    const imageChunks = extractWebPImageChunks(await frameBlob.arrayBuffer());
    outputBytes += 24 + imageChunks.length + (imageChunks.length % 2);
    if (outputBytes > maxAnimationBytes) throw new Error('This animation exceeds the 256 MB output limit. Try a smaller output size.');
    encodedFrames.push({ duration: frame.delay, imageChunks });
    previousFrame = { dims: frame.dims, disposalType: frame.disposalType };
  }
  return assembleAnimatedWebP(encodedFrames, dimensions.width, dimensions.height);
}
