import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg';
import coreUrl from '@ffmpeg/core?url&no-inline';
import wasmUrl from '@ffmpeg/core/wasm?url&no-inline';
import { animatedAvif } from './avif-container.js';

let enginePromise;

export async function createEngine() {
  const engine = new FFmpeg();
  try {
    await engine.load({ coreURL: coreUrl, wasmURL: wasmUrl });
    return engine;
  } catch {
    engine.terminate();
    throw new Error('The local video encoder could not start. Reload PixelPress and try again.');
  }
}

export function getEngine() {
  if (!enginePromise) {
    enginePromise = createEngine().catch((error) => {
      enginePromise = undefined;
      throw error;
    });
  }
  return enginePromise;
}

async function withVideo(file, type, outputNames, run) {
  const engine = await getEngine();
  const work = `/${crypto.randomUUID()}`;
  const mount = `${work}/source`;
  const name = type === 'video/webm' ? 'source.webm' : 'source.mp4';
  await engine.createDir(work);
  try {
    await engine.createDir(mount);
    if (!await engine.mount(FFFSType.WORKERFS, { blobs: [{ name, data: file }] }, mount)) {
      throw new Error('The local video encoder could not open this file.');
    }
    return await run(engine, `${mount}/${name}`, work);
  } finally {
    await Promise.allSettled(outputNames.map((name) => engine.deleteFile(`${work}/${name}`)));
    await engine.unmount(mount).catch(() => {});
    await engine.deleteDir(mount).catch(() => {});
    await engine.deleteDir(work).catch(() => {});
  }
}

export function videoInputOptions(type) {
  const format = type === 'video/webm' ? ['-f', 'matroska'] : ['-f', 'mov', '-enable_drefs', '0'];
  return ['-protocol_whitelist', 'file', ...format];
}

export async function probeVideo(engine, input, destination, type = 'video/mp4') {
  await engine.ffprobe([
    '-v', 'error', ...videoInputOptions(type), '-show_streams', '-show_format', '-of', 'json', '-o', destination, input,
  ]);
  const metadata = await engine.readFile(destination, 'utf8').catch(() => '');
  if (!metadata) throw new Error('The video could not be read.');
  const { streams = [], format = {} } = JSON.parse(metadata);
  const stream = streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  if (!stream?.width || !stream.height) throw new Error('The file has no readable video track.');
  const sar = stream.sample_aspect_ratio?.split(':').map(Number);
  const sourceWidth = sar?.[0] > 0 && sar[1] > 0 ? Math.max(1, Math.round(stream.width * sar[0] / sar[1])) : stream.width;
  const rotation = Number(stream.side_data_list?.find((sideData) => sideData.rotation !== undefined)?.rotation ?? stream.tags?.rotate ?? 0);
  const rotated = Math.abs(rotation % 180) === 90;
  const duration = Number(stream.duration) || Number(format.duration);
  return {
    width: rotated ? stream.height : sourceWidth,
    height: rotated ? sourceWidth : stream.height,
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    hasAudio: streams.some((stream) => stream.codec_type === 'audio'),
  };
}

export function getVideoDetails(file, type) {
  return withVideo(file, type, ['metadata.json'], (engine, input, work) =>
    probeVideo(engine, input, `${work}/metadata.json`, type));
}

export function videoClip(clip, sourceDuration) {
  const start = Number(clip.start);
  const duration = clip.duration === '' ? null : Number(clip.duration);
  const fps = Number(clip.fps);
  if (!Number.isFinite(start) || start < 0) throw new Error('Enter a start time of zero seconds or later.');
  if (sourceDuration && start >= sourceDuration) throw new Error('The start time must be before the end of the video.');
  if (duration !== null && (!Number.isFinite(duration) || duration <= 0)) throw new Error('Enter a clip length greater than zero seconds.');
  if (!Number.isInteger(fps) || fps < 1 || fps > 30) throw new Error('Frame rate must be a whole number from 1 to 30 FPS.');
  return { start, duration, fps };
}

export async function encode(engine, args, message) {
  const status = await engine.exec(['-hide_banner', '-loglevel', 'error', ...args]);
  if (status !== 0) throw new Error(message);
}

function encodeAv1Frames(worker, raw, width, height, quality) {
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data: { frames, error } }) => {
      if (error) reject(new Error(error));
      else resolve(frames);
    };
    worker.onerror = () => reject(new Error('The local AVIF encoder could not load.'));
    worker.postMessage({ raw, width, height, quality }, [raw.buffer]);
  });
}

function av1Video(frames, width, height, fps) {
  // IVF holds the AV1 samples and timestamps for FFmpeg's animated AVIF muxer.
  const header = new Uint8Array(32);
  const container = new DataView(header.buffer);
  header.set([0x44, 0x4b, 0x49, 0x46], 0); // DKIF
  container.setUint16(6, header.length, true);
  header.set([0x41, 0x56, 0x30, 0x31], 8); // AV01
  container.setUint16(12, width, true);
  container.setUint16(14, height, true);
  container.setUint32(16, fps, true);
  container.setUint32(20, 1, true);
  container.setUint32(24, frames.length, true);
  const parts = [header];
  frames.forEach((frame, index) => {
    const sample = new DataView(new ArrayBuffer(12));
    sample.setUint32(0, frame.byteLength, true);
    sample.setUint32(4, index, true);
    parts.push(sample.buffer, frame);
  });
  return new Blob(parts);
}

async function encodeAnimatedAvif(engine, input, work, output, { width, height }, clip, quality, filter, message, inputOptions) {
  const worker = new Worker(new URL('./video-avif.worker.js', import.meta.url), { type: 'module' });
  const { start, duration, fps } = clip;
  const rawPath = `${work}/frames.rgba`;
  const rgbaBytes = width * height * 4;
  const framesPerBatch = Math.max(1, Math.min(fps * 3, Math.floor(32 * 1024 * 1024 / rgbaBytes)));
  const desiredFrames = duration === null ? Infinity : Math.ceil(duration * fps);
  const frames = [];
  try {
    while (frames.length < desiredFrames) {
      const frameCount = Math.min(framesPerBatch, desiredFrames - frames.length);
      const seek = start + frames.length / fps;
      await encode(engine, [
        '-ss', String(seek), ...inputOptions, '-i', input, '-map', '0:V:0', '-vf', `${filter},format=rgb24`,
        '-frames:v', String(frameCount), '-pix_fmt', 'rgba', '-c:v', 'rawvideo', '-f', 'rawvideo', rawPath,
      ], message);
      const raw = await engine.readFile(rawPath);
      await engine.deleteFile(rawPath);
      const count = raw.byteLength / rgbaBytes;
      if (!count) break;
      if (!Number.isInteger(count)) throw new Error(message);
      for (const frame of await encodeAv1Frames(worker, raw, width, height, quality)) frames.push(frame);
      if (count < frameCount) break;
    }
  } finally {
    worker.terminate();
  }
  if (!frames.length) throw new Error(message);
  const mount = `${work}/sequence`;
  await engine.createDir(mount);
  try {
    if (!await engine.mount(FFFSType.WORKERFS, {
      blobs: [{ name: 'frames.ivf', data: av1Video(frames, width, height, fps) }],
    }, mount)) throw new Error(message);
    await encode(engine, ['-i', `${mount}/frames.ivf`, '-c:v', 'copy', '-f', 'avif', output], message);
  } finally {
    await engine.unmount(mount).catch(() => {});
    await engine.deleteDir(mount).catch(() => {});
  }
}

export async function convertVideo(file, type, format, quality, dimensions, clip, sourceDuration) {
  const range = videoClip(clip, sourceDuration);
  const { start, duration, fps } = range;
  const outputName = `animation.${format}`;
  const filter = `fps=${fps}:round=up:eof_action=pass,scale=${dimensions.width}:${dimensions.height}:flags=lanczos,setsar=1`;
  const inputOptions = videoInputOptions(type);
  const inputArgs = [...(start > 0 ? ['-ss', String(start)] : []), ...inputOptions, '-i'];
  const lengthArgs = duration === null ? [] : ['-t', String(duration)];

  return withVideo(file, type, [outputName, 'palette.png', 'frames.rgba'], async (engine, input, work) => {
    const output = `${work}/${outputName}`;
    const message = 'The video could not be converted. Check the clip range or try smaller dimensions.';
    if (format === 'avif') {
      await encodeAnimatedAvif(engine, input, work, output, dimensions, range, quality, filter, message, inputOptions);
    } else if (format === 'gif') {
      const palette = `${work}/palette.png`;
      const paletteFilter = `${filter}${duration === null ? '' : `,trim=duration=${duration}`},palettegen`;
      await encode(engine, [...inputArgs, input, '-map', '0:V:0', '-vf', paletteFilter, '-frames:v', '1', '-update', '1', palette], message);
      await encode(engine, [
        ...inputArgs, input, '-i', palette, '-filter_complex',
        `[0:V:0]${filter}[frames];[frames][1:v:0]paletteuse[out]`,
        '-map', '[out]', ...lengthArgs, '-loop', '0', output,
      ], message);
    } else {
      await encode(engine, [
        ...inputArgs, input, '-map', '0:V:0', ...lengthArgs, '-vf', filter,
        '-c:v', 'libwebp_anim', '-quality', String(quality), '-loop', '0', output,
      ], message);
    }
    const data = await engine.readFile(output);
    if (!data.byteLength) throw new Error(message);
    return format === 'avif' ? animatedAvif(data) : new Blob([data], { type: `image/${format}` });
  });
}
