import { FFFSType } from '@ffmpeg/ffmpeg';
import { createEngine, encode, probeVideo, videoInputOptions } from './video.js';
import { cropBounds, framePlacement, versionSize } from './editor-framing.js';

const frameRate = 24;
const videoCodec = ['-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-crf', '20', '-pix_fmt', 'yuv420p'];
const audioCodec = ['-c:a', 'aac', '-b:a', '160k'];

function clipRange(clip) {
  const start = Number(clip.start);
  const end = clip.end === '' ? clip.duration : Number(clip.end);
  if (!Number.isFinite(start) || start < 0 || (clip.duration && start >= clip.duration)) {
    throw new Error(`Choose a start time within ${clip.name}.`);
  }
  if (end !== null && (!Number.isFinite(end) || end <= start || (clip.duration && end > clip.duration + 0.05))) {
    throw new Error(`Choose an end time after the start and within ${clip.name}.`);
  }
  return { start, length: end === null ? null : Math.min(end, clip.duration ?? end) - start };
}

function exportSize(layout, firstCrop) {
  if (layout === 'landscape') return [1280, 720];
  if (layout === 'portrait') return [720, 1280];
  if (layout === 'square') return [720, 720];
  const { width, height } = firstCrop;
  const scale = Math.min(1, 1920 / Math.max(width, height), 1080 / Math.min(width, height));
  return [width, height].map((side) => Math.max(2, 2 * Math.floor(side * scale / 2)));
}

async function overlayImage(clip, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const fontSize = Math.max(8, Math.round(Math.min(width, height) * 0.085));
  const margin = Math.round(height * 0.07);
  const lineHeight = fontSize * 1.2;
  const lines = clip.text.trim().split('\n').slice(0, 4);
  const offset = clip.textPosition === 'top' ? margin
    : clip.textPosition === 'center' ? (height - lineHeight * lines.length) / 2
      : height - margin - lineHeight * lines.length;
  context.font = `700 ${fontSize}px "Segoe UI", sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.lineWidth = Math.max(1, fontSize / 11);
  context.lineJoin = 'round';
  context.strokeStyle = '#202020';
  context.fillStyle = '#ffffff';
  lines.forEach((line, index) => {
    const y = offset + index * lineHeight;
    context.strokeText(line, width / 2, y, width * 0.9);
    context.fillText(line, width / 2, y, width * 0.9);
  });
  const blob = await new Promise((resolve) => canvas.toBlob(resolve));
  if (!blob) throw new Error('This text overlay could not be created.');
  return new Uint8Array(await blob.arrayBuffer());
}

async function renderClip(engine, clip, index, size, work, input, keepAudio) {
  const [width, height] = size;
  const { source, target } = framePlacement(clip.bounds, size, clip.framing);
  const args = [
    '-ss', String(clip.range.start), ...videoInputOptions(clip.type), '-i', input,
  ];
  const filters = [
    `[0:V:0]scale=${clip.width}:${clip.height},crop=${source.width}:${source.height}:${source.x}:${source.y}:exact=1`,
    `scale=${target.width}:${target.height}`,
    `pad=${width}:${height}:${target.x}:${target.y}`,
    `fps=${frameRate}:round=up:eof_action=pass,setsar=1`,
  ].join(',');
  let inputCount = 1;
  let filter = `${filters}[v]`;
  if (clip.text.trim()) {
    const overlay = `${work}/text-${index}.png`;
    await engine.writeFile(overlay, await overlayImage(clip, width, height));
    args.push('-i', overlay);
    filter = `${filters}[base];[base][${inputCount++}:v:0]overlay=eof_action=repeat[v]`;
  }
  const originalAudio = keepAudio && clip.hasAudio;
  if (!originalAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  const destination = `${work}/clip-${index}.mp4`;
  const metadata = `${work}/clip-${index}.json`;
  await encode(engine, [
    ...args, '-filter_complex_threads', '1', '-filter_complex', filter, '-map', '[v]',
    '-map', originalAudio ? '0:a:0' : `${inputCount}:a:0`, '-af', 'apad',
    '-ar', '48000', '-ac', '2', ...videoCodec, ...audioCodec, '-shortest',
    ...(clip.range.length === null ? [] : ['-t', String(clip.range.length)]), destination,
  ], `Could not render the selected section of ${clip.name}.`);
  const { duration } = await probeVideo(engine, destination, metadata);
  if (!duration) throw new Error(`The selected section of ${clip.name} contains no usable frames.`);
  return { destination, duration, transition: clip.transition };
}

function joinClips(clips) {
  const graph = clips.flatMap((_, i) => [
    `[${i}:v:0]fps=${frameRate},format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`,
    `[${i}:a:0]asetpts=PTS-STARTPTS[a${i}]`,
  ]);
  let total = clips[0].duration;
  let video = '[v0]';
  let audio = '[a0]';
  for (let index = 1; index < clips.length; index++) {
    const next = clips[index];
    const outputVideo = `[joinedV${index}]`;
    const outputAudio = `[joinedA${index}]`;
    if (next.transition === 'fade') {
      const overlap = Math.max(1, Math.min(12, Math.floor(Math.min(clips[index - 1].duration, next.duration) * frameRate / 2))) / frameRate;
      graph.push(
        `${video}[v${index}]xfade=transition=fade:duration=${overlap}:offset=${total - overlap}${outputVideo}`,
        `${audio}[a${index}]acrossfade=d=${overlap}${outputAudio}`,
      );
      total -= overlap;
    } else {
      graph.push(`${video}${audio}[v${index}][a${index}]concat=n=2:v=1:a=1${outputVideo}${outputAudio}`);
    }
    total += next.duration;
    video = outputVideo;
    audio = outputAudio;
  }
  return { graph, video, audio };
}

async function renderTimeline(clips, { music, musicVolume, keepAudio, layout, resolution }, progress) {
  const prepared = clips.map((clip) => {
    const bounds = cropBounds(clip);
    if (!bounds) throw new Error(`Keep the crop rectangle within ${clip.name} (${clip.width} × ${clip.height} px).`);
    return { ...clip, range: clipRange(clip), bounds };
  });
  const size = resolution ? versionSize(layout, resolution) : exportSize(layout, prepared[0].bounds);
  const engine = await createEngine();
  const work = '/edit';
  const mount = `${work}/uploads`;
  const output = `${work}/edit.mp4`;
  const sources = new Map(prepared.map(({ source, type }, index) => [source, `source-${index}.${type === 'video/webm' ? 'webm' : 'mp4'}`]));
  const blobs = [...sources].map(([data, name]) => ({ name, data }));
  if (music) blobs.push({ name: 'music', data: music });
  try {
    await engine.createDir(work);
    await engine.createDir(mount);
    if (!await engine.mount(FFFSType.WORKERFS, { blobs }, mount)) throw new Error('The editor could not open the selected files.');
    const rendered = [];
    for (const [index, clip] of prepared.entries()) {
      progress(`Preparing clip ${index + 1} of ${prepared.length}…`);
      rendered.push(await renderClip(engine, clip, index, size, work, `${mount}/${sources.get(clip.source)}`, keepAudio));
    }

    progress('Stitching the timeline…');
    const hasFade = rendered.slice(1).some((clip) => clip.transition === 'fade');
    const args = [];
    let graph = [];
    let video = '0:v:0';
    let audio = '0:a:0';
    if (hasFade) {
      for (const clip of rendered) args.push('-i', clip.destination);
      ({ graph, video, audio } = joinClips(rendered));
    } else if (rendered.length > 1) {
      const sequence = `${work}/sequence.txt`;
      await engine.writeFile(sequence, new TextEncoder().encode(rendered.map((clip) => `file '${clip.destination}'`).join('\n')));
      args.push('-f', 'concat', '-safe', '0', '-i', sequence);
    } else {
      args.push('-i', rendered[0].destination);
    }

    if (music) {
      args.push(
        '-stream_loop', '-1', '-protocol_whitelist', 'file', '-format_whitelist',
        'aac,aiff,asf,flac,matroska,mov,mp3,ogg,wav', '-i', `${mount}/music`,
      );
      graph.push(
        `[${hasFade ? rendered.length : 1}:a:0]aresample=48000,aformat=channel_layouts=stereo,volume=${musicVolume / 100}[music]`,
        `${hasFade ? audio : '[0:a:0]'}[music]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[mixed]`,
      );
      audio = '[mixed]';
    }
    if (graph.length) args.push('-filter_complex_threads', '1', '-filter_complex', graph.join(';'));
    await encode(engine, [
      ...args, '-map', video, '-map', audio,
      ...(hasFade ? videoCodec : ['-c:v', 'copy']),
      ...(hasFade || music ? audioCodec : ['-c:a', 'copy']),
      '-movflags', '+faststart', output,
    ], music ? 'The timeline could not be exported. Check that the music file has a readable audio track.' : 'The timeline could not be exported.');
    return { mp4: new Blob([await engine.readFile(output)], { type: 'video/mp4' }), size };
  } finally {
    engine.terminate();
  }
}

async function encodeWebm(mp4) {
  const engine = await createEngine();
  try {
    await engine.createDir('/source');
    if (!await engine.mount(FFFSType.WORKERFS, { blobs: [{ name: 'edit.mp4', data: mp4 }] }, '/source')) {
      throw new Error('The editor could not open the video for WebM export.');
    }
    await encode(engine, [
      '-threads', '1', '-i', '/source/edit.mp4', '-filter_threads', '1',
      '-c:v', 'libvpx', '-threads', '1', '-deadline', 'realtime', '-cpu-used', '6',
      '-crf', '12', '-b:v', '4M', '-c:a', 'libopus', '-b:a', '128k', '/edit.webm',
    ], 'The WebM export could not be encoded.');
    return new Blob([await engine.readFile('/edit.webm')], { type: 'video/webm' });
  } finally {
    engine.terminate();
  }
}

export async function exportEdit(clips, options, progress, onOutput) {
  const { mp4, size } = await renderTimeline(clips, options, progress);
  if (options.formats.includes('mp4')) onOutput('mp4', mp4, size);
  if (options.formats.includes('webm')) {
    progress('Encoding WebM…');
    onOutput('webm', await encodeWebm(mp4), size);
  }
}
