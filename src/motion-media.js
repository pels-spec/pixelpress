import { uid } from './motion.js';

const maxGifFrames = 900;
const maxGifPixels = 160_000_000;

export const mediaAccept = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,video/mp4,video/webm,video/quicktime,.png,.jpg,.jpeg,.webp,.gif,.svg,.mp4,.webm,.mov,.m4v';

export function mediaKind(file) {
  const name = file.name?.toLowerCase() ?? '';
  if (file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/.test(name)) return 'video';
  if (file.type === 'image/gif' || name.endsWith('.gif')) return 'gif';
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|svg)$/.test(name)) return 'image';
  return null;
}

async function loadBitmap(blob) {
  try {
    return await createImageBitmap(blob);
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
  }
}

// Decodes every GIF frame into a full composited bitmap, honouring frame disposal.
async function decodeGif(blob) {
  const { decompressFrame, parseGIF } = await import('gifuct-js');
  const gif = parseGIF(await blob.arrayBuffer());
  const encoded = gif.frames.filter((frame) => frame.image);
  const width = gif.lsd.width;
  const height = gif.lsd.height;
  if (!encoded.length || !width || !height) throw new Error('This GIF has no readable frames.');
  if (encoded.length > maxGifFrames) throw new Error(`GIF layers can have up to ${maxGifFrames} frames.`);
  if (encoded.length * width * height > maxGifPixels) throw new Error('This GIF is too large to use as a layer. Try a smaller or shorter GIF.');
  if (encoded.length === 1) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const patch = document.createElement('canvas');
  const patchContext = patch.getContext('2d');
  const frames = [];
  let time = 0;
  let previous = null;
  let restore = null;
  for (const item of encoded) {
    const frame = decompressFrame(item, gif.gct, true);
    if (previous?.disposalType === 2) context.clearRect(previous.dims.left, previous.dims.top, previous.dims.width, previous.dims.height);
    else if (previous?.disposalType === 3 && restore) context.putImageData(restore, 0, 0);
    restore = frame.disposalType === 3 ? context.getImageData(0, 0, width, height) : null;
    patch.width = frame.dims.width;
    patch.height = frame.dims.height;
    patchContext.putImageData(new ImageData(frame.patch, frame.dims.width, frame.dims.height), 0, 0);
    context.drawImage(patch, frame.dims.left, frame.dims.top);
    frames.push({ start: time, bitmap: await createImageBitmap(canvas) });
    // Browsers play delays under 20 ms at 100 ms, matching what people expect from GIFs.
    time += frame.delay >= 20 ? frame.delay : 100;
    previous = frame;
  }
  return { frames, duration: time, width, height };
}

export function createVideo(url) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.crossOrigin = 'anonymous';
  video.src = url;
  return video;
}

export function whenReady(video) {
  if (video.readyState >= 2) return Promise.resolve(video);
  return new Promise((resolve, reject) => {
    const done = () => { cleanup(); resolve(video); };
    const fail = () => { cleanup(); reject(new Error('This video could not be played in the browser. Try an MP4 (H.264) or WebM file.')); };
    const cleanup = () => { video.removeEventListener('loadeddata', done); video.removeEventListener('error', fail); };
    video.addEventListener('loadeddata', done);
    video.addEventListener('error', fail);
  });
}

// Seeks a video and resolves once the requested frame can be drawn.
export function seekVideo(video, seconds) {
  const target = Math.max(0, Math.min(seconds, (video.duration || seconds) - 0.001));
  if (Math.abs(video.currentTime - target) < 0.0005 && video.readyState >= 2 && !video.seeking) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); video.removeEventListener('seeked', done); resolve(); };
    const timer = setTimeout(done, 5000);
    video.addEventListener('seeked', done);
    video.currentTime = target;
  });
}

async function loadVideo(blob) {
  const url = URL.createObjectURL(blob);
  const video = createVideo(url);
  try {
    await whenReady(video);
    if (!video.videoWidth || !video.videoHeight) throw new Error('This file has no picture to show.');
    if (!Number.isFinite(video.duration)) {
      // Some recorded WebM files only learn their length after seeking to the end.
      await seekVideo(video, 1e7);
    }
    const duration = Number.isFinite(video.duration) ? video.duration * 1000 : 0;
    if (!duration) throw new Error('The length of this video could not be read.');
    await seekVideo(video, 0);
    const poster = await createImageBitmap(video);
    return { url, duration, width: video.videoWidth, height: video.videoHeight, poster };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

// Loads an image, animated GIF or video into a motion asset.
export async function loadMedia(blob, name, id = uid()) {
  const kind = mediaKind({ name, type: blob.type });
  if (!kind) throw new Error(`${name} is not a supported image or video.`);
  if (kind === 'video') return { id, name, blob, kind: 'video', ...(await loadVideo(blob)) };
  if (kind === 'gif') {
    const animation = await decodeGif(blob);
    if (animation) return { id, name, blob, kind: 'gif', bitmap: animation.frames[0].bitmap, ...animation };
  }
  const bitmap = await loadBitmap(blob);
  return { id, name, blob, kind: 'image', bitmap, width: bitmap.naturalWidth || bitmap.width, height: bitmap.naturalHeight || bitmap.height };
}

export function releaseMedia(asset) {
  if (asset?.url) URL.revokeObjectURL(asset.url);
}
