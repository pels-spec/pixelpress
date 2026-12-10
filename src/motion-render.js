import { compTimeAt, framesFor, isActive, layerValues, mediaTime } from './motion.js';
import { keyPixels, rgbToHex } from './motion-key.js';
import { createVideo, seekVideo, whenReady } from './motion-media.js';

export const fontFamilies = {
  'system-ui': 'Sans serif',
  Georgia: 'Serif',
  '"Courier New"': 'Monospace',
  Impact: 'Display',
};

const fontFor = (values) => `${values.fontWeight ?? 700} ${Math.max(1, values.fontSize)}px ${values.fontFamily ?? 'system-ui'}, sans-serif`;
const linesOf = (text) => String(text ?? '').split('\n');

let measureContext;

// Unscaled size of a layer's box in composition pixels.
export function layerSize(layer, values) {
  if (layer.type !== 'text') return { width: values.width, height: values.height };
  measureContext ??= document.createElement('canvas').getContext('2d');
  measureContext.font = fontFor(values);
  const lines = linesOf(values.text);
  const width = Math.max(...lines.map((line) => measureContext.measureText(line).width), values.fontSize * 0.5);
  return { width, height: lines.length * values.fontSize * 1.2 };
}

function gifFrame(asset, ms) {
  const { frames } = asset;
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (frames[middle].start <= ms) low = middle; else high = middle - 1;
  }
  return frames[low].bitmap;
}

// The picture a media layer shows at composition time t, with its pixel size.
// `videos` maps layer ids to <video> elements already positioned at the right time.
export function layerSource(layer, asset, t, videos) {
  if (!asset) return null;
  if (asset.kind === 'gif') return { image: gifFrame(asset, mediaTime(layer, asset.duration, t)), width: asset.width, height: asset.height };
  if (asset.kind === 'video') {
    const video = videos?.[layer.id];
    if (video?.readyState >= 2 && video.videoWidth) return { image: video, width: video.videoWidth, height: video.videoHeight };
    return asset.poster ? { image: asset.poster, width: asset.width, height: asset.height } : null;
  }
  return asset.bitmap ? { image: asset.bitmap, width: asset.width, height: asset.height } : null;
}

const keyCanvases = new Map();

// Applies the layer's key at about the size it will be drawn, so keying stays fast.
function keyed(layer, source, values, scale) {
  const drawScale = Math.abs(scale * values.scale / 100);
  const fit = Math.min(1, 1920 / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(Math.min(source.width * fit, Math.abs(values.width) * drawScale + 2)));
  const height = Math.max(1, Math.round(Math.min(source.height * fit, Math.abs(values.height) * drawScale + 2)));
  let canvas = keyCanvases.get(layer.id);
  if (!canvas) {
    canvas = document.createElement('canvas');
    keyCanvases.set(layer.id, canvas);
  }
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.clearRect(0, 0, width, height);
  context.drawImage(source.image, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height);
  keyPixels(pixels.data, values);
  context.putImageData(pixels, 0, 0);
  return canvas;
}

function drawLayer(context, layer, values, asset, t, scale, videos) {
  if (layer.type === 'image' || layer.type === 'video') {
    const source = layerSource(layer, asset, t, videos);
    if (!source) return;
    const image = values.key && values.key !== 'none' ? keyed(layer, source, values, scale) : source.image;
    context.drawImage(image, -values.width / 2, -values.height / 2, values.width, values.height);
    return;
  }
  if (layer.type === 'text') {
    context.font = fontFor(values);
    context.fillStyle = values.color;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const lines = linesOf(values.text);
    const lineHeight = values.fontSize * 1.2;
    lines.forEach((line, index) => context.fillText(line, 0, (index - (lines.length - 1) / 2) * lineHeight));
    return;
  }
  context.fillStyle = values.fill;
  context.beginPath();
  if (layer.type === 'ellipse') {
    context.ellipse(0, 0, Math.max(0, values.width / 2), Math.max(0, values.height / 2), 0, 0, Math.PI * 2);
  } else {
    const radius = Math.max(0, Math.min(values.radius ?? 0, values.width / 2, values.height / 2));
    if (context.roundRect) context.roundRect(-values.width / 2, -values.height / 2, values.width, values.height, radius);
    else context.rect(-values.width / 2, -values.height / 2, values.width, values.height);
  }
  context.fill();
}

// Draws the composition at composition time t. `scale` maps composition pixels to canvas pixels.
export function drawFrame(context, doc, assets, t, scale = 1, videos) {
  const { comp, layers } = doc;
  context.save();
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.fillStyle = comp.background;
  context.fillRect(0, 0, comp.width, comp.height);
  for (let index = layers.length - 1; index >= 0; index--) {
    const layer = layers[index];
    if (!layer.visible || !isActive(layer, t, comp.duration)) continue;
    const values = layerValues(layer, t);
    if (values.opacity <= 0 || values.scale <= 0) continue;
    context.save();
    context.translate(values.x, values.y);
    context.rotate(values.rotation * Math.PI / 180);
    context.scale(values.scale / 100, values.scale / 100);
    context.globalAlpha = Math.min(1, values.opacity / 100);
    if (values.blend && values.blend !== 'source-over') context.globalCompositeOperation = values.blend;
    if (values.blur > 0) context.filter = `blur(${values.blur * scale * values.scale / 100}px)`;
    drawLayer(context, layer, values, assets[layer.assetId], t, scale, videos);
    context.restore();
  }
  context.restore();
}

function localPoint(layer, values, x, y) {
  const angle = -values.rotation * Math.PI / 180;
  const dx = x - values.x;
  const dy = y - values.y;
  const s = Math.max(0.001, values.scale / 100);
  return { x: (dx * Math.cos(angle) - dy * Math.sin(angle)) / s, y: (dx * Math.sin(angle) + dy * Math.cos(angle)) / s, s };
}

// Topmost unlocked, visible layer under a composition point.
export function hitTest(doc, t, x, y) {
  for (const layer of doc.layers) {
    if (!layer.visible || layer.locked || !isActive(layer, t, doc.comp.duration)) continue;
    const values = layerValues(layer, t);
    const { width, height } = layerSize(layer, values);
    const local = localPoint(layer, values, x, y);
    const pad = 6 / local.s;
    if (Math.abs(local.x) <= width / 2 + pad && Math.abs(local.y) <= height / 2 + pad) return layer;
  }
  return null;
}

// Color of a media layer's original (unkeyed) picture under a composition point.
export function sampleLayerColor(layer, asset, t, x, y, videos) {
  const source = layerSource(layer, asset, t, videos);
  if (!source) return null;
  const values = layerValues(layer, t);
  const local = localPoint(layer, values, x, y);
  const u = (local.x / values.width + 0.5) * source.width;
  const v = (local.y / values.height + 0.5) * source.height;
  if (u < 0 || v < 0 || u >= source.width || v >= source.height) return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 5;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source.image, Math.max(0, Math.floor(u) - 2), Math.max(0, Math.floor(v) - 2), 5, 5, 0, 0, 5, 5);
  const data = context.getImageData(0, 0, 5, 5).data;
  const sum = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2];
    count++;
  }
  return count ? rgbToHex(sum[0] / count, sum[1] / count, sum[2] / count) : null;
}

export const maxExportFrames = 3600;

// Video layers in the document and the elements used to draw them during export.
async function exportVideos(doc, assets) {
  const videos = {};
  for (const layer of doc.layers) {
    const asset = assets[layer.assetId];
    if (layer.type !== 'video' || asset?.kind !== 'video' || !layer.visible) continue;
    const video = createVideo(asset.url);
    videos[layer.id] = video;
    await whenReady(video);
  }
  return videos;
}

export async function exportMotion(doc, assets, { progress, signal }) {
  const frames = framesFor(doc);
  if (frames > maxExportFrames) throw new Error(`This video would have ${frames} frames. Shorten it or lower the frame rate to stay under ${maxExportFrames}.`);
  const even = (side) => Math.max(2, Math.round(side / 2) * 2);
  const width = even(doc.comp.width);
  const height = even(doc.comp.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  progress('Opening media…', 0);
  const videos = await exportVideos(doc, assets);
  const { createEngine, encode } = await import('./video.js');
  progress('Starting the local video encoder…', 0);
  const engine = await createEngine();
  const stop = () => engine.terminate();
  signal?.addEventListener('abort', stop);
  try {
    await engine.createDir('/motion');
    // toBlob copies the canvas when called, so several frames can encode while the next is drawn.
    const pending = [];
    const write = async ({ frame, blob }) => {
      const data = await blob;
      if (!data) throw new Error('A video frame could not be drawn.');
      await engine.writeFile(`/motion/f${String(frame).padStart(5, '0')}.jpg`, new Uint8Array(await data.arrayBuffer()));
      if (frame % 5 === 0) progress(`Drawing frame ${frame + 1} of ${frames}…`, frame / frames * 0.7);
    };
    for (let frame = 0; frame < frames; frame++) {
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const t = compTimeAt(frame * 1000 / doc.comp.fps, doc.zones, doc.comp.duration);
      await Promise.all(doc.layers.filter((layer) => videos[layer.id] && isActive(layer, t, doc.comp.duration)).map((layer) =>
        seekVideo(videos[layer.id], mediaTime(layer, assets[layer.assetId].duration, t) / 1000)));
      drawFrame(context, doc, assets, t, width / doc.comp.width, videos);
      pending.push({ frame, blob: new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.93)) });
      if (pending.length >= 6) await write(pending.shift());
    }
    while (pending.length) await write(pending.shift());
    progress('Encoding MP4…', 0.75);
    await encode(engine, [
      '-framerate', String(doc.comp.fps), '-i', '/motion/f%05d.jpg',
      '-c:v', 'libx264', '-threads', '1', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', '/motion/out.mp4',
    ], 'The animation could not be encoded.');
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    return new Blob([await engine.readFile('/motion/out.mp4')], { type: 'video/mp4' });
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    throw error;
  } finally {
    signal?.removeEventListener('abort', stop);
    engine.terminate();
    for (const video of Object.values(videos)) {
      video.removeAttribute('src');
      video.load();
    }
  }
}
