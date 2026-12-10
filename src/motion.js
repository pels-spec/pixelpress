// Motion composition model: layers with keyframed property tracks, looping
// tracks and speed zones that slow down or speed up parts of the timeline.
// All times are milliseconds of composition time unless named otherwise.

import { keyDefaults } from './motion-key.js';
import { effectNumbers, lightKinds, particleKinds } from './motion-effects.js';

export const uid = () => crypto.randomUUID();

export const propInfo = {
  x: { label: 'X', step: 1 },
  y: { label: 'Y', step: 1 },
  width: { label: 'Width', step: 1, min: 1 },
  height: { label: 'Height', step: 1, min: 1 },
  scale: { label: 'Scale', step: 1, min: 0, unit: '%' },
  rotation: { label: 'Rotation', step: 1, unit: '°' },
  opacity: { label: 'Opacity', step: 1, min: 0, max: 100, unit: '%' },
  blur: { label: 'Blur', step: 0.5, min: 0, unit: 'px' },
  fontSize: { label: 'Font size', step: 1, min: 1, unit: 'px' },
  radius: { label: 'Corner radius', step: 1, min: 0, unit: 'px' },
  ...effectNumbers,
};

// Properties of the Transform section, in the order they are shown.
export const transformProps = ['x', 'y', 'width', 'height', 'scale', 'rotation', 'opacity', 'blur'];

export function animatableProps(layer) {
  if (layer.type === 'text') return ['x', 'y', 'scale', 'rotation', 'opacity', 'blur', 'fontSize', 'glow', 'strokeWidth'];
  if (layer.type === 'rect') return [...transformProps, 'radius', 'glow', 'strokeWidth'];
  if (layer.type === 'ellipse') return [...transformProps, 'glow', 'strokeWidth'];
  if (layer.type === 'light') return [...transformProps, 'intensity'];
  if (layer.type === 'particles') return transformProps;
  return [...transformProps, 'glow', 'brightness', 'contrast', 'saturation', 'hue'];
}

export function clampProp(prop, value) {
  const { min = -Infinity, max = Infinity } = propInfo[prop] ?? {};
  return Math.min(max, Math.max(min, value));
}

// ---------------------------------------------------------------- Easing

function cubicBezier(x1, y1, x2, y2) {
  const sample = (a, b, t) => ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
  const slope = (a, b, t) => 3 * (1 - 3 * b + 3 * a) * t * t + 2 * (3 * b - 6 * a) * t + 3 * a;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const error = sample(x1, x2, t) - x;
      if (Math.abs(error) < 1e-6) return sample(y1, y2, t);
      const d = slope(x1, x2, t);
      if (Math.abs(d) < 1e-6) break;
      t -= error / d;
    }
    let low = 0;
    let high = 1;
    t = x;
    for (let i = 0; i < 30; i++) {
      const value = sample(x1, x2, t);
      if (Math.abs(value - x) < 1e-6) break;
      if (value < x) low = t; else high = t;
      t = (low + high) / 2;
    }
    return sample(y1, y2, t);
  };
}

function bounceOut(t) {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
}

function elasticOut(t) {
  if (t <= 0 || t >= 1) return Math.min(1, Math.max(0, t));
  return 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1;
}

export const easings = {
  linear: { label: 'Linear', fn: (t) => t },
  'ease-in': { label: 'Ease in', fn: cubicBezier(0.42, 0, 1, 1) },
  'ease-out': { label: 'Ease out', fn: cubicBezier(0, 0, 0.58, 1) },
  'ease-in-out': { label: 'Ease in and out', fn: cubicBezier(0.42, 0, 0.58, 1) },
  'back-out': { label: 'Overshoot', fn: cubicBezier(0.34, 1.56, 0.64, 1) },
  bounce: { label: 'Bounce', fn: bounceOut },
  elastic: { label: 'Elastic', fn: elasticOut },
  hold: { label: 'Hold', fn: (t) => (t >= 1 ? 1 : 0) },
};

export const ease = (name, t) => (easings[name] ?? easings.linear).fn(t);

// ---------------------------------------------------------------- Tracks

export const loopModes = { none: 'No loop', repeat: 'Repeat', pingpong: 'Ping-pong' };

export function sortKeys(keys) {
  return [...keys].sort((a, b) => a.t - b.t);
}

// Maps a time past the last keyframe back into the keyed range for looping tracks.
export function loopTime(track, t) {
  const keys = track.keys;
  const first = keys[0].t;
  const last = keys[keys.length - 1].t;
  const length = last - first;
  if (!track.loop || track.loop === 'none' || length <= 0 || t <= last) return t;
  const plays = track.repeat > 0 ? track.repeat : Infinity;
  let cycle = Math.floor((t - first) / length);
  let phase = t - first - cycle * length;
  if (cycle >= plays) {
    cycle = plays - 1;
    phase = length;
  }
  if (track.loop === 'pingpong' && cycle % 2 === 1) phase = length - phase;
  return first + phase;
}

export function trackValue(track, t, fallback) {
  const keys = track?.keys;
  if (!keys?.length) return fallback;
  if (keys.length === 1) return keys[0].v;
  const time = loopTime(track, t);
  if (time <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (time >= last.t) return last.v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (time < b.t) {
      const progress = b.t === a.t ? 1 : (time - a.t) / (b.t - a.t);
      return a.v + (b.v - a.v) * ease(a.ease, progress);
    }
  }
  return last.v;
}

// Time at which a looping track stops changing (Infinity for endless loops).
export function trackEnd(track) {
  const keys = track.keys;
  const first = keys[0].t;
  const last = keys[keys.length - 1].t;
  if (!track.loop || track.loop === 'none' || last <= first) return last;
  return track.repeat > 0 ? first + (last - first) * track.repeat : Infinity;
}

// Repeated keyframe positions drawn faintly after the last real keyframe.
export function loopGhosts(track, until, limit = 240) {
  const keys = track.keys;
  if (keys.length < 2 || !track.loop || track.loop === 'none') return [];
  const first = keys[0].t;
  const last = keys[keys.length - 1].t;
  const length = last - first;
  if (length <= 0) return [];
  const plays = track.repeat > 0 ? track.repeat : Infinity;
  const ghosts = [];
  for (let cycle = 1; cycle < plays && first + cycle * length < until; cycle++) {
    const reverse = track.loop === 'pingpong' && cycle % 2 === 1;
    for (const key of reverse ? [...keys].reverse() : keys) {
      const offset = reverse ? last - key.t : key.t - first;
      if (offset === 0) continue;
      const t = first + cycle * length + offset;
      if (t > until) break;
      ghosts.push({ t, id: `${key.id}-${cycle}` });
      if (ghosts.length >= limit) return ghosts;
    }
  }
  return ghosts;
}

export function emptyTrack() {
  return { keys: [], loop: 'none', repeat: 0 };
}

export function upsertKey(track, t, v, easeName) {
  const base = track ?? emptyTrack();
  const time = Math.max(0, Math.round(t));
  const existing = base.keys.find((key) => Math.abs(key.t - time) < 1);
  const keys = existing
    ? base.keys.map((key) => key === existing ? { ...key, v, ease: easeName ?? key.ease } : key)
    : sortKeys([...base.keys, { id: uid(), t: time, v, ease: easeName ?? 'ease-in-out' }]);
  return { ...base, keys };
}

export function keyAt(track, t, tolerance = 1) {
  return track?.keys.find((key) => Math.abs(key.t - t) < tolerance);
}

// ---------------------------------------------------------------- Layers

export const layerTypes = { image: 'Image', video: 'Video', text: 'Text', rect: 'Rectangle', ellipse: 'Ellipse', light: 'Light', particles: 'Particles' };
export const isMedia = (layer) => layer.type === 'image' || layer.type === 'video';

export const blendModes = {
  'source-over': 'Normal',
  multiply: 'Multiply',
  screen: 'Screen',
  overlay: 'Overlay',
  darken: 'Darken',
  lighten: 'Lighten',
  lighter: 'Add',
  'color-dodge': 'Color dodge',
  'color-burn': 'Color burn',
  'soft-light': 'Soft light',
  difference: 'Difference',
};

export function createLayer(type, comp, extra = {}) {
  const base = {
    x: Math.round(comp.width / 2), y: Math.round(comp.height / 2),
    width: Math.round(comp.width * 0.25), height: Math.round(comp.width * 0.25),
    scale: 100, rotation: 0, opacity: 100, blur: 0, blend: 'source-over',
  };
  const byType = {
    text: { text: 'Your headline', fontSize: Math.round(comp.height * 0.09), fontWeight: 700, fontFamily: 'system-ui', color: '#ffffff', radius: 0 },
    rect: { fill: '#12835f', radius: 24 },
    ellipse: { fill: '#f26a3d' },
    image: { ...keyDefaults },
    video: { ...keyDefaults, trim: 0, rate: 1, loopMedia: false },
    light: lightKinds.glow.make(comp).props,
    particles: particleKinds.sparkles.make(comp).props,
  };
  const { props, ...rest } = extra;
  return {
    id: uid(), type, name: layerTypes[type], visible: true, locked: false,
    start: 0, end: comp.duration, tracks: {},
    ...rest,
    props: { ...base, ...byType[type], ...props },
  };
}

export function isActive(layer, t, duration) {
  return t >= layer.start && (t < layer.end || (layer.end >= duration && t <= duration));
}

export function layerValues(layer, t) {
  const values = { ...layer.props };
  for (const [prop, track] of Object.entries(layer.tracks)) {
    if (track.keys.length) values[prop] = trackValue(track, t, layer.props[prop]);
  }
  return values;
}

export function shiftLayer(layer, delta) {
  const tracks = Object.fromEntries(Object.entries(layer.tracks).map(([prop, track]) =>
    [prop, { ...track, keys: track.keys.map((key) => ({ ...key, t: Math.max(0, key.t + delta) })) }]));
  return { ...layer, start: layer.start + delta, end: layer.end + delta, tracks };
}

// ---------------------------------------------------------------- Speed zones

export const speedChoices = [0.1, 0.25, 0.5, 0.75, 1.5, 2, 3, 4];

export function zoneSpeedAt(zones, t) {
  return zones.find((zone) => t >= zone.start && t < zone.end)?.speed ?? 1;
}

// Time in ms within a video or GIF source shown by a layer at composition time t.
export function mediaTime(layer, sourceDuration, t) {
  const rate = layer.props.rate ?? 1;
  const trim = Math.max(0, layer.props.trim ?? 0);
  const elapsed = Math.max(0, t - layer.start) * rate;
  if (!(sourceDuration > 0)) return trim + elapsed;
  const start = Math.min(trim, Math.max(0, sourceDuration - 1));
  const span = sourceDuration - start;
  if (layer.props.loopMedia) return start + elapsed % span;
  return Math.min(start + elapsed, sourceDuration - 1);
}

// Composition time needed to play a source once from its trim point.
export function mediaLength(layer, sourceDuration) {
  const trim = Math.min(layer.props.trim ?? 0, sourceDuration);
  return (sourceDuration - trim) / (layer.props.rate || 1);
}

export function normalizeZones(zones, duration) {
  const sorted = [...zones]
    .map((zone) => ({ ...zone, start: Math.max(0, zone.start), end: Math.min(duration, zone.end) }))
    .filter((zone) => zone.end - zone.start >= 1 && zone.speed > 0)
    .sort((a, b) => a.start - b.start);
  const result = [];
  for (const zone of sorted) {
    const previous = result[result.length - 1];
    const start = previous ? Math.max(zone.start, previous.end) : zone.start;
    if (zone.end - start >= 1) result.push({ ...zone, start });
  }
  return result;
}

export function outputDuration(duration, zones) {
  return zones.reduce((total, zone) => total + (zone.end - zone.start) * (1 / zone.speed - 1), duration);
}

// Output (playback) time to composition time.
export function compTimeAt(output, zones, duration) {
  let comp = 0;
  let out = 0;
  for (const zone of zones) {
    const normal = zone.start - comp;
    if (output <= out + normal) return comp + (output - out);
    out += normal;
    const slowed = (zone.end - zone.start) / zone.speed;
    if (output <= out + slowed) return zone.start + (output - out) * zone.speed;
    out += slowed;
    comp = zone.end;
  }
  return Math.min(duration, comp + (output - out));
}

// Composition time to output (playback) time.
export function outputTimeAt(time, zones) {
  let out = time;
  for (const zone of zones) {
    if (time <= zone.start) break;
    const inside = Math.min(time, zone.end) - zone.start;
    out += inside * (1 / zone.speed - 1);
  }
  return out;
}

// ---------------------------------------------------------------- Presets

const at = (layer, prop, t) => trackValue(layer.tracks[prop], t, layer.props[prop]);

function addKeys(layer, prop, keys, loop) {
  let track = layer.tracks[prop];
  for (const [t, v, easeName] of keys) track = upsertKey(track, t, clampProp(prop, v), easeName);
  if (loop) track = { ...track, loop: loop.mode, repeat: loop.repeat ?? 0 };
  return { ...layer, tracks: { ...layer.tracks, [prop]: track } };
}

export const presets = {
  'fade-in': { label: 'Fade in', apply: (layer, t) => addKeys(layer, 'opacity', [[t, 0, 'ease-out'], [t + 500, at(layer, 'opacity', t + 500) || 100]]) },
  'fade-out': { label: 'Fade out', apply: (layer, t) => addKeys(layer, 'opacity', [[t, at(layer, 'opacity', t), 'ease-in'], [t + 500, 0]]) },
  'slide-up': {
    label: 'Slide up',
    apply: (layer, t, comp) => {
      const y = at(layer, 'y', t);
      const moved = addKeys(layer, 'y', [[t, y + comp.height * 0.15, 'ease-out'], [t + 600, y]]);
      return addKeys(moved, 'opacity', [[t, 0, 'ease-out'], [t + 400, at(layer, 'opacity', t + 400) || 100]]);
    },
  },
  'slide-in': {
    label: 'Slide in',
    apply: (layer, t, comp) => {
      const x = at(layer, 'x', t);
      return addKeys(layer, 'x', [[t, -comp.width * 0.3, 'ease-out'], [t + 700, x]]);
    },
  },
  'pop-in': { label: 'Pop in', apply: (layer, t) => addKeys(layer, 'scale', [[t, 0, 'back-out'], [t + 500, at(layer, 'scale', t + 500) || 100]]) },
  'drop-in': {
    label: 'Bounce in',
    apply: (layer, t, comp) => {
      const y = at(layer, 'y', t);
      return addKeys(layer, 'y', [[t, -comp.height * 0.25, 'bounce'], [t + 900, y]]);
    },
  },
  spin: {
    label: 'Spin loop',
    apply: (layer, t) => {
      const r = at(layer, 'rotation', t);
      return addKeys(layer, 'rotation', [[t, r, 'linear'], [t + 2000, r + 360, 'linear']], { mode: 'repeat' });
    },
  },
  pulse: {
    label: 'Pulse loop',
    apply: (layer, t) => {
      const s = at(layer, 'scale', t);
      return addKeys(layer, 'scale', [[t, s, 'ease-in-out'], [t + 600, s * 1.12, 'ease-in-out']], { mode: 'pingpong' });
    },
  },
  float: {
    label: 'Float loop',
    apply: (layer, t, comp) => {
      const y = at(layer, 'y', t);
      return addKeys(layer, 'y', [[t, y, 'ease-in-out'], [t + 1200, y - comp.height * 0.03, 'ease-in-out']], { mode: 'pingpong' });
    },
  },
  shake: {
    label: 'Shake',
    apply: (layer, t) => {
      const r = at(layer, 'rotation', t);
      return addKeys(layer, 'rotation', [[t, r, 'ease-in-out'], [t + 80, r - 8, 'ease-in-out'], [t + 160, r + 8, 'ease-in-out'],
        [t + 240, r - 6, 'ease-in-out'], [t + 320, r + 4, 'ease-in-out'], [t + 400, r, 'ease-in-out']]);
    },
  },
};

// ---------------------------------------------------------------- Documents

// Sizes offered when starting a new video. The key is width x height.
export const videoPresets = [
  { size: '1920x1080', label: 'Full HD', detail: 'YouTube, presentations', shape: 'landscape' },
  { size: '1280x720', label: 'HD', detail: 'Smaller, faster to export', shape: 'landscape' },
  { size: '3840x2160', label: '4K', detail: 'Large and slow to export', shape: 'landscape' },
  { size: '1080x1920', label: 'Vertical', detail: 'Reels, TikTok, Shorts, Stories', shape: 'portrait' },
  { size: '1080x1350', label: 'Portrait 4:5', detail: 'Instagram and Facebook feed', shape: 'portrait' },
  { size: '1080x1080', label: 'Square', detail: 'Social posts', shape: 'square' },
];

export const compositionSizes = Object.fromEntries(videoPresets.map(({ size, label }) => [size, `${label} ${size.replace('x', ' × ')}`]));

export function createDocument(options = {}) {
  const { name = 'Untitled video', width = 1280, height = 720, duration = 5000, fps = 30, background = '#10231b', transparent = false } = options;
  return {
    comp: { name, width, height, duration, fps, background, transparent },
    layers: [],
    zones: [],
  };
}

export function exampleDocument() {
  const doc = createDocument();
  const { comp } = doc;
  let circle = createLayer('ellipse', comp, { name: 'Orb', props: { width: 220, height: 220, x: 300, y: 360, fill: '#f26a3d' } });
  circle = presets.float.apply(presets['pop-in'].apply(circle, 0, comp), 500, comp);
  let card = createLayer('rect', comp, { name: 'Card', props: { width: 420, height: 260, x: 860, y: 360, fill: '#12835f', radius: 32 } });
  card = presets['slide-in'].apply(card, 200, comp);
  card = presets.spin.apply(card, 1500, comp);
  let title = createLayer('text', comp, { name: 'Title', start: 300, props: { text: 'Made in PixelPress', y: 600, fontSize: 64 } });
  title = presets['slide-up'].apply(title, 300, comp);
  return { ...doc, layers: [title, card, circle], zones: [{ id: uid(), start: 1500, end: 2500, speed: 0.4 }] };
}

export function framesFor(doc) {
  const total = outputDuration(doc.comp.duration, doc.zones);
  return Math.max(1, Math.round(total / 1000 * doc.comp.fps));
}
