// Editing commands that Claude sends through the MCP bridge. They work on plain documents so they can be tested.
import {
  animatableProps, blendModes, clampProp, createDocument, createLayer, easings, emptyTrack, layerTypes, loopModes,
  normalizeZones, outputDuration, presets, propInfo, sortKeys, speedChoices, uid, videoPresets,
} from './motion.js';
import { keyModes } from './motion-key.js';
import { effectProps, integerProps, lighten, lightKinds, particleKinds } from './motion-effects.js';
import { exportFormats, fontFamilies as fonts } from './motion-render.js';

export const maxCompDuration = 120000;
const fpsChoices = [24, 25, 30, 50, 60];
const hex = /^#[0-9a-f]{6}$/i;

export class CommandError extends Error {}
const fail = (message) => { throw new CommandError(message); };
const round = (value) => Math.round(value * 100) / 100;

function number(value, label, min = -Infinity, max = Infinity) {
  const result = Number(value);
  if (!Number.isFinite(result)) fail(`${label} must be a number.`);
  if (result < min || result > max) fail(`${label} must be between ${min} and ${max}.`);
  return result;
}

function color(value, label) {
  const text = String(value ?? '').trim();
  const short = /^#([0-9a-f]{3})$/i.exec(text);
  const full = short ? `#${short[1].split('').map((digit) => digit + digit).join('')}` : text;
  if (!hex.test(full)) fail(`${label} must be a colour like #ff8800.`);
  return full.toLowerCase();
}

export function findLayer(doc, ref) {
  const layer = doc.layers.find((item) => item.id === ref) ?? doc.layers.find((item) => item.name === ref)
    ?? doc.layers.find((item) => item.name.toLowerCase() === String(ref ?? '').toLowerCase());
  if (!layer) fail(`There is no layer "${ref}". Layers: ${doc.layers.map((item) => `${item.name} (${item.id})`).join(', ') || 'none'}.`);
  return layer;
}

export function compSettings(current, args, { fresh = false } = {}) {
  const next = {};
  if (args.name !== undefined) next.name = String(args.name).slice(0, 120) || 'Untitled video';
  if (args.size !== undefined && args.width === undefined && args.height === undefined) {
    const preset = videoPresets.find((item) => item.size === String(args.size).replace(/\s|×/g, 'x').toLowerCase()
      || item.label.toLowerCase() === String(args.size).toLowerCase());
    if (!preset) fail(`Unknown size "${args.size}". Use one of ${videoPresets.map((item) => `${item.size} (${item.label})`).join(', ')}, or width and height.`);
    [next.width, next.height] = preset.size.split('x').map(Number);
  }
  if (args.width !== undefined) next.width = Math.round(number(args.width, 'width', 16, 3840));
  if (args.height !== undefined) next.height = Math.round(number(args.height, 'height', 16, 3840));
  if (args.duration !== undefined) next.duration = Math.round(number(args.duration, 'duration (ms)', 200, maxCompDuration));
  if (args.fps !== undefined) {
    next.fps = Number(args.fps);
    if (!fpsChoices.includes(next.fps)) fail(`fps must be one of ${fpsChoices.join(', ')}.`);
  }
  if (args.background !== undefined) next.background = color(args.background, 'background');
  if (args.transparent !== undefined) next.transparent = Boolean(args.transparent);
  return fresh ? next : { ...current, ...next };
}

// Composition changes keep layers inside a shorter or longer timeline, as the editor does.
export function withComp(doc, patch) {
  const comp = { ...doc.comp, ...patch };
  if (comp.duration === doc.comp.duration) return { ...doc, comp };
  const layers = doc.layers.map((layer) => {
    const end = layer.end >= doc.comp.duration ? comp.duration : Math.min(layer.end, comp.duration);
    return { ...layer, start: Math.min(layer.start, Math.max(0, end - 100)), end };
  });
  return { ...doc, comp, layers, zones: normalizeZones(doc.zones, comp.duration) };
}

// Effect properties are optional on every layer, so they are always allowed.
const editable = (layer) => new Set([...Object.keys(layer.props), ...effectProps, ...(layer.type === 'text' ? ['text'] : [])]);

function cleanProp(layer, prop, raw) {
  if (integerProps.includes(prop)) return Math.round(clampProp(prop, number(raw, prop)));
  if (propInfo[prop]) return clampProp(prop, number(raw, prop));
  switch (prop) {
    case 'color': case 'fill': case 'keyColor': case 'glowColor': case 'shadowColor': case 'strokeColor': return color(raw, prop);
    case 'fillTo': return raw === '' || raw === null || raw === 'none' ? '' : color(raw, prop);
    case 'lightKind':
      if (!lightKinds[raw]) fail(`lightKind must be one of ${Object.keys(lightKinds).join(', ')}.`);
      return raw;
    case 'particleKind':
      if (!particleKinds[raw]) fail(`particleKind must be one of ${Object.keys(particleKinds).join(', ')}.`);
      return raw;
    case 'blend':
      if (!blendModes[raw]) fail(`blend must be one of ${Object.keys(blendModes).join(', ')}.`);
      return raw;
    case 'key':
      if (!keyModes[raw]) fail(`key must be one of ${Object.keys(keyModes).join(', ')}.`);
      return raw;
    case 'fontFamily': {
      const match = Object.entries(fonts).find(([id, label]) => id === raw || id.replace(/"/g, '') === raw || label.toLowerCase() === String(raw).toLowerCase());
      if (!match) fail(`fontFamily must be one of ${Object.entries(fonts).map(([id, label]) => `${id.replace(/"/g, '')} (${label})`).join(', ')}.`);
      return match[0];
    }
    case 'fontWeight': return Math.round(number(raw, prop, 100, 900) / 100) * 100;
    case 'keyTolerance': case 'keySoftness': case 'keySpill': return number(raw, prop, 0, 100);
    case 'trim': return number(raw, prop, 0);
    case 'rate': return number(raw, prop, 0.1, 4);
    case 'loopMedia': return Boolean(raw);
    case 'text': return String(raw).slice(0, 2000);
    default: return raw;
  }
}

// Constant values. An animated property set here loses its keyframes.
export function applyProps(layer, props = {}) {
  if (!props || typeof props !== 'object') return layer;
  const allowed = editable(layer);
  let result = { ...layer, props: { ...layer.props }, tracks: { ...layer.tracks } };
  for (const [prop, raw] of Object.entries(props)) {
    if (!allowed.has(prop)) fail(`A ${layerTypes[layer.type].toLowerCase()} layer has no "${prop}" property. It has: ${[...allowed].join(', ')}.`);
    result.props[prop] = cleanProp(layer, prop, raw);
    delete result.tracks[prop];
  }
  return result;
}

export function applyTiming(layer, args, duration) {
  if (args.start === undefined && args.end === undefined) return layer;
  const start = args.start === undefined ? layer.start : Math.round(number(args.start, 'start', 0, duration));
  const end = args.end === undefined ? layer.end : Math.round(number(args.end, 'end', 0, duration));
  if (end - start < 50) fail('end must be at least 50 ms after start.');
  return { ...layer, start, end };
}

function placeAt(layers, layer, index) {
  const rest = layers.filter((item) => item.id !== layer.id);
  const at = index === undefined ? 0 : Math.max(0, Math.min(rest.length, Math.round(number(index, 'index'))));
  rest.splice(at, 0, layer);
  return rest;
}

export function addShapeLayer(doc, args) {
  if (!['text', 'rect', 'ellipse'].includes(args.type)) fail('type must be text, rect or ellipse. Use add_media for images and videos.');
  const count = doc.layers.filter((item) => item.type === args.type).length + 1;
  let layer = createLayer(args.type, doc.comp, { name: String(args.name ?? `${layerTypes[args.type]} ${count}`).slice(0, 120) });
  layer = applyProps(layer, { ...(args.text !== undefined ? { text: args.text } : {}), ...args.props });
  layer = applyTiming(layer, args, doc.comp.duration);
  return { doc: { ...doc, layers: placeAt(doc.layers, layer, args.index) }, layer };
}

// A light or particle layer. `kind` picks one of the looks in lightKinds or particleKinds.
export function addEffectLayer(doc, args, type) {
  const kinds = type === 'light' ? lightKinds : particleKinds;
  const kind = String(args.kind ?? Object.keys(kinds)[0]);
  if (!kinds[kind]) fail(`kind must be one of ${Object.keys(kinds).join(', ')}.`);
  const defaults = kinds[kind].make(doc.comp);
  const count = doc.layers.filter((item) => item.type === type && item.props[type === 'light' ? 'lightKind' : 'particleKind'] === kind).length + 1;
  let layer = createLayer(type, doc.comp, { name: String(args.name ?? `${defaults.name}${count > 1 ? ` ${count}` : ''}`).slice(0, 120), props: defaults.props });
  layer = applyProps(layer, { ...(args.color !== undefined ? { color: args.color } : {}), ...args.props });
  layer = applyTiming(layer, args, doc.comp.duration);
  return { doc: { ...doc, layers: placeAt(doc.layers, layer, args.index) }, layer };
}

// Ready-made looks for set_effects. `accent` is the color the caller asked for, if any.
export const effectStyles = {
  // Like a neon sign: a coloured glow around a bright, nearly white core, so letters stay readable.
  neon: {
    label: 'Neon glow',
    apply: (layer, accent) => {
      const glowColor = accent ?? layer.props.color ?? layer.props.fill ?? '#7df9ff';
      return { glow: 22, glowIntensity: 75, glowColor, ...(layer.type === 'text' ? { color: lighten(glowColor, 0.75) } : {}) };
    },
  },
  'soft-glow': { label: 'Soft glow', apply: (layer, accent) => ({ glow: 40, glowIntensity: 35, glowColor: accent ?? '#ffffff' }) },
  'drop-shadow': { label: 'Drop shadow', apply: (layer, accent) => ({ shadowBlur: 18, shadowX: 0, shadowY: 10, shadowOpacity: 55, shadowColor: accent ?? '#000000' }) },
  outline: { label: 'Outline', apply: (layer, accent) => ({ strokeWidth: 6, strokeColor: accent ?? '#000000' }) },
};

// Glow, shadow, outline, gradient and color adjustments for one layer.
export function effectsCommand(doc, args) {
  const layer = findLayer(doc, args.layer);
  const colorProp = layer.type === 'text' ? 'color' : 'fill';
  const props = {};
  if (args.style !== undefined) {
    const style = effectStyles[args.style];
    if (!style) fail(`Unknown style "${args.style}". Use one of ${Object.keys(effectStyles).join(', ')}.`);
    Object.assign(props, style.apply(layer, args.color === undefined ? undefined : color(args.color, 'color')));
  }
  for (const prop of effectProps) if (args[prop] !== undefined) props[prop] = args[prop];
  if (args.gradientFrom !== undefined || args.gradientTo !== undefined) {
    if (!['text', 'rect', 'ellipse'].includes(layer.type)) fail('Gradients work on text, rectangle and ellipse layers.');
    if (args.gradientFrom !== undefined) props[colorProp] = args.gradientFrom;
    if (args.gradientTo !== undefined) props.fillTo = args.gradientTo;
    if (props.fillTo === undefined && !layer.props.fillTo) fail('Give gradientTo, the color the gradient ends with.');
  }
  let next = layer;
  if (args.clear) {
    next = { ...layer, props: { ...layer.props }, tracks: { ...layer.tracks } };
    for (const prop of effectProps) {
      delete next.props[prop];
      delete next.tracks[prop];
    }
  }
  if (!args.clear && !Object.keys(props).length) fail('Give a style, clear: true, or effect values such as glow, glowColor, shadowBlur, strokeWidth, gradientTo or brightness.');
  next = applyProps(next, props);
  return {
    doc: { ...doc, layers: doc.layers.map((item) => item.id === layer.id ? next : item) },
    layer: next,
    applied: args.clear && !Object.keys(props).length ? 'cleared' : Object.keys(props),
  };
}

// A layer sized for a media asset. `fit` contains or covers the frame; by default images use 60% of it.
export function layerForAsset(asset, comp, duration, { fit, name } = {}) {
  const gif = asset.kind === 'gif';
  const still = asset.kind === 'image' || gif;
  const mode = fit ?? (still ? 'partial' : 'contain');
  const scale = {
    partial: Math.min(1, comp.width * 0.6 / asset.width, comp.height * 0.6 / asset.height),
    contain: Math.min(comp.width / asset.width, comp.height / asset.height),
    cover: Math.max(comp.width / asset.width, comp.height / asset.height),
    none: 1,
  }[mode];
  if (scale === undefined) fail('fit must be contain, cover or none.');
  const props = { width: Math.max(1, Math.round(asset.width * scale)), height: Math.max(1, Math.round(asset.height * scale)) };
  const layerName = name ?? asset.name.replace(/\.[^.]+$/, '');
  if (asset.kind === 'image') return createLayer('image', { ...comp, duration }, { name: layerName, assetId: asset.id, props });
  return createLayer('video', { ...comp, duration }, {
    name: layerName, assetId: asset.id, end: gif ? duration : Math.min(duration, Math.round(asset.duration) || duration),
    props: { ...props, loopMedia: gif },
  });
}

export function addMediaLayer(doc, asset, args = {}) {
  let next = doc;
  let duration = doc.comp.duration;
  if (asset.kind === 'video' && asset.duration > duration && duration < maxCompDuration) {
    duration = Math.min(maxCompDuration, Math.ceil(asset.duration / 100) * 100);
    next = withComp(next, { duration });
  }
  let layer = layerForAsset(asset, next.comp, duration, { fit: args.fit, name: args.name ? String(args.name).slice(0, 120) : undefined });
  layer = applyTiming(applyProps(layer, args.props), args, duration);
  return { doc: { ...next, layers: placeAt(next.layers, layer, args.index) }, layer, lengthened: duration !== doc.comp.duration };
}

export function updateLayerCommand(doc, args) {
  const layer = findLayer(doc, args.layer);
  let next = applyProps(layer, { ...(args.text !== undefined ? { text: args.text } : {}), ...args.props });
  next = applyTiming(next, args, doc.comp.duration);
  if (args.name !== undefined) next = { ...next, name: String(args.name).slice(0, 120) || next.name };
  if (args.visible !== undefined) next = { ...next, visible: Boolean(args.visible) };
  if (args.locked !== undefined) next = { ...next, locked: Boolean(args.locked) };
  const layers = doc.layers.map((item) => item.id === layer.id ? next : item);
  return { doc: { ...doc, layers: args.index === undefined ? layers : placeAt(layers, next, args.index) }, layer: next };
}

export function animateCommand(doc, args) {
  const layer = findLayer(doc, args.layer);
  const prop = String(args.property ?? '');
  const props = animatableProps(layer);
  if (!props.includes(prop)) fail(`${prop || 'That property'} cannot be animated on a ${layerTypes[layer.type].toLowerCase()} layer. Use one of ${props.join(', ')}.`);
  if (!Array.isArray(args.keyframes)) fail('keyframes must be a list.');
  const keys = args.keyframes.map((key, index) => {
    const easeName = key.ease ?? 'ease-in-out';
    if (!easings[easeName]) fail(`Keyframe ${index + 1}: ease must be one of ${Object.keys(easings).join(', ')}.`);
    return {
      id: uid(), t: Math.round(number(key.time, `Keyframe ${index + 1} time`, 0, doc.comp.duration)),
      v: clampProp(prop, number(key.value, `Keyframe ${index + 1} value`)), ease: easeName,
    };
  });
  const old = layer.tracks[prop];
  const kept = args.merge ? (old?.keys ?? []).filter((key) => !keys.some((added) => Math.abs(added.t - key.t) < 1)) : [];
  const merged = sortKeys([...kept, ...keys]).filter((key, index, list) => index === 0 || Math.abs(key.t - list[index - 1].t) >= 1);
  const loop = args.loop ?? old?.loop ?? 'none';
  if (!loopModes[loop]) fail('loop must be none, repeat or pingpong.');
  const repeat = args.repeat === undefined ? old?.repeat ?? 0 : Math.round(number(args.repeat, 'repeat', 0, 1000));
  let next;
  if (merged.length) {
    next = { ...layer, tracks: { ...layer.tracks, [prop]: { ...emptyTrack(), keys: merged, loop, repeat } } };
  } else {
    const { [prop]: removed, ...tracks } = layer.tracks;
    next = { ...layer, tracks, props: { ...layer.props, [prop]: old?.keys[0]?.v ?? layer.props[prop] } };
  }
  return { doc: { ...doc, layers: doc.layers.map((item) => item.id === layer.id ? next : item) }, layer: next };
}

export function presetCommand(doc, args) {
  const layer = findLayer(doc, args.layer);
  const preset = presets[args.preset];
  if (!preset) fail(`Unknown preset "${args.preset}". Use one of ${Object.keys(presets).join(', ')}.`);
  const t = args.time === undefined ? layer.start : Math.round(number(args.time, 'time', 0, doc.comp.duration));
  const next = preset.apply(layer, t, doc.comp);
  return { doc: { ...doc, layers: doc.layers.map((item) => item.id === layer.id ? next : item) }, layer: next };
}

export function removeLayerCommand(doc, args) {
  const layer = findLayer(doc, args.layer);
  return { doc: { ...doc, layers: doc.layers.filter((item) => item.id !== layer.id) }, layer };
}

export function zonesCommand(doc, args) {
  if (!Array.isArray(args.zones)) fail('zones must be a list.');
  const zones = args.zones.map((zone, index) => {
    const speed = Number(zone.speed);
    if (!speedChoices.includes(speed)) fail(`Zone ${index + 1}: speed must be one of ${speedChoices.join(', ')}.`);
    const start = Math.round(number(zone.start, `Zone ${index + 1} start`, 0, doc.comp.duration));
    const end = Math.round(number(zone.end, `Zone ${index + 1} end`, 0, doc.comp.duration));
    if (end - start < 50) fail(`Zone ${index + 1}: end must be at least 50 ms after start.`);
    return { id: uid(), start, end, speed };
  }).sort((a, b) => a.start - b.start);
  zones.forEach((zone, index) => {
    if (index && zone.start < zones[index - 1].end) fail('Speed zones cannot overlap.');
  });
  return { doc: { ...doc, zones: normalizeZones(zones, doc.comp.duration) } };
}

export function newVideoCommand(doc, args) {
  if (doc.layers.length && !args.replace) {
    fail(`The editor already has a video with ${doc.layers.length} layer${doc.layers.length === 1 ? '' : 's'} ("${doc.comp.name}"). Ask the user whether to discard it, then call new_video again with replace: true.`);
  }
  return { doc: createDocument(compSettings(null, args, { fresh: true })) };
}

// A readable description of the document for Claude.
export function describeDocument(doc, assets = {}) {
  return {
    composition: { ...doc.comp, outputDuration: Math.round(outputDuration(doc.comp.duration, doc.zones)) },
    layers: doc.layers.map((layer, index) => {
      const asset = assets[layer.assetId];
      return {
        index, id: layer.id, name: layer.name, type: layer.type, start: layer.start, end: layer.end,
        ...(layer.visible ? {} : { visible: false }), ...(layer.locked ? { locked: true } : {}),
        props: Object.fromEntries(Object.entries(layer.props)
          .filter(([key]) => layer.type !== 'text' || !['width', 'height', 'radius'].includes(key)).map(([key, value]) => [key, typeof value === 'number' ? round(value) : value])),
        ...(Object.keys(layer.tracks).length ? {
          animated: Object.fromEntries(Object.entries(layer.tracks).map(([prop, track]) => [prop, {
            keyframes: track.keys.map((key) => ({ time: key.t, value: round(key.v), ease: key.ease })),
            ...(track.loop !== 'none' ? { loop: track.loop, repeat: track.repeat } : {}),
          }])),
        } : {}),
        ...(asset ? { media: { file: asset.name, kind: asset.kind, width: asset.width, height: asset.height, ...(asset.duration ? { duration: Math.round(asset.duration) } : {}) } } : {}),
      };
    }),
    speedZones: doc.zones.map(({ start, end, speed }) => ({ start, end, speed })),
  };
}

export function editorReference() {
  return {
    sizes: videoPresets.map(({ size, label, detail }) => ({ size, label, use: detail })),
    fps: fpsChoices,
    maxDurationMs: maxCompDuration,
    layerTypes: Object.keys(layerTypes),
    properties: Object.fromEntries(Object.entries(propInfo).map(([prop, info]) => [prop, { label: info.label, ...(info.min !== undefined ? { min: info.min } : {}), ...(info.max !== undefined ? { max: info.max } : {}), ...(info.unit ? { unit: info.unit } : {}) }])),
    animatable: Object.fromEntries(Object.keys(layerTypes).map((type) => [type, animatableProps({ type })])),
    defaults: Object.fromEntries(Object.keys(layerTypes).map((type) => [type, createLayer(type, { width: 1280, height: 720, duration: 5000 }).props])),
    effects: {
      note: 'Effect properties are optional on every layer. Set them with set_effects (or update_layer props). They are not listed in get_video until set.',
      glow: 'glow (px radius, 0 = off), glowColor, glowIntensity (0-100). Glows the layer\'s shape and works on text, shapes, SVGs and images.',
      shadow: 'shadowBlur (px), shadowX, shadowY, shadowColor, shadowOpacity (0-100).',
      outline: 'strokeWidth (px, 0 = off) and strokeColor, on text, rectangles and ellipses.',
      gradient: 'gradientFrom and gradientTo set a two-color fill (shapes and text); gradientAngle: 0 = left to right, 90 = top to bottom. gradientTo: "none" removes it.',
      adjust: 'brightness, contrast, saturation (100 = unchanged, 0-300) and hue (-180 to 180) on images, SVGs and videos.',
      styles: Object.fromEntries(Object.entries(effectStyles).map(([id, style]) => [id, style.label])),
      animatable: 'glow, strokeWidth, brightness, contrast, saturation and hue can be animated with the animate tool.',
    },
    lightKinds: Object.fromEntries(Object.entries(lightKinds).map(([id, kind]) => [id, kind.label])),
    lightProps: 'lightKind, color, intensity (0-100), softness (0-100), rayCount (rays), seed (rays), plus width/height for its size. Lights add (blend "lighter"), except spotlight and vignette, which darken everything outside the lit area in their color. Rotate a rays light with animate or the spin preset.',
    particleKinds: Object.fromEntries(Object.entries(particleKinds).map(([id, kind]) => [id, kind.label])),
    particleProps: 'particleKind, color (not used by confetti), count (1-500), particleSize (px), speed (% , 100 = normal), seed (changes the random layout), plus width/height for the area they fill. Particles are repeatable: the same frame always looks the same.',
    svg: 'add_svg takes SVG markup. It needs a viewBox (or numeric width and height). Scripts, foreignObject and links to other files are removed. It becomes an image layer, so key, glow, shadow and adjustments work on it.',
    presets: Object.fromEntries(Object.entries(presets).map(([id, preset]) => [id, preset.label])),
    easings: Object.fromEntries(Object.entries(easings).map(([id, item]) => [id, item.label])),
    loopModes,
    speeds: speedChoices,
    blendModes,
    fonts: Object.fromEntries(Object.entries(fonts).map(([id, label]) => [id.replace(/"/g, ''), label])),
    colorKeyModes: keyModes,
    exportFormats: Object.fromEntries(Object.entries(exportFormats).map(([id, item]) => [id, item.detail])),
    notes: [
      'x and y are the centre of the layer in composition pixels; (0, 0) is the top-left corner.',
      'Layer index 0 is the front. Times are in milliseconds on the composition timeline.',
      'Speed zones stretch or squeeze parts of the timeline, so the output can be longer or shorter than the composition.',
      'Text layers size themselves to their text; use fontSize to change their size.',
    ],
  };
}
