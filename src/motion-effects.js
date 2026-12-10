// Visual effects for Motion layers: glow, drop shadow, outline, gradient fills and color adjustments
// for any layer, plus the drawing for light layers (glows, rays, lens flares, spotlights) and
// particle layers (sparkles, snow, bokeh, embers, confetti).
// Everything is a pure function of the layer's values and the time, so previews and exports match
// and the file can be tested in Node. Drawing functions expect a 2D context already moved to the
// layer's centre.

import { hexToRgb, rgbToHex } from './motion-key.js';

// Numeric effect properties. These are merged into propInfo, so they get the same limits,
// units and keyframe controls as the transform properties.
export const effectNumbers = {
  glow: { label: 'Glow', step: 1, min: 0, max: 200, unit: 'px' },
  glowIntensity: { label: 'Strength', step: 1, min: 0, max: 100, unit: '%' },
  shadowBlur: { label: 'Blur', step: 1, min: 0, max: 200, unit: 'px' },
  shadowX: { label: 'X', step: 1, min: -500, max: 500, unit: 'px' },
  shadowY: { label: 'Y', step: 1, min: -500, max: 500, unit: 'px' },
  shadowOpacity: { label: 'Opacity', step: 1, min: 0, max: 100, unit: '%' },
  strokeWidth: { label: 'Outline', step: 0.5, min: 0, max: 100, unit: 'px' },
  gradientAngle: { label: 'Angle', step: 1, min: 0, max: 360, unit: '°' },
  brightness: { label: 'Brightness', step: 1, min: 0, max: 300, unit: '%' },
  contrast: { label: 'Contrast', step: 1, min: 0, max: 300, unit: '%' },
  saturation: { label: 'Saturation', step: 1, min: 0, max: 300, unit: '%' },
  hue: { label: 'Hue', step: 1, min: -180, max: 180, unit: '°' },
  intensity: { label: 'Intensity', step: 1, min: 0, max: 100, unit: '%' },
  softness: { label: 'Softness', step: 1, min: 0, max: 100, unit: '%' },
  rayCount: { label: 'Rays', step: 1, min: 3, max: 48 },
  count: { label: 'Count', step: 1, min: 1, max: 500 },
  particleSize: { label: 'Size', step: 1, min: 1, max: 200, unit: 'px' },
  speed: { label: 'Speed', step: 5, min: 0, max: 500, unit: '%' },
  seed: { label: 'Seed', step: 1, min: 0, max: 9999 },
};

// Values that mean "no effect". Effect properties are only stored on a layer once they are set.
export const effectDefaults = {
  glow: 0, glowColor: '#ffd36e', glowIntensity: 60,
  shadowBlur: 0, shadowX: 0, shadowY: 0, shadowColor: '#000000', shadowOpacity: 50,
  strokeWidth: 0, strokeColor: '#000000',
  fillTo: '', gradientAngle: 90,
  brightness: 100, contrast: 100, saturation: 100, hue: 0,
};

// Properties any layer accepts, whether or not it has them yet.
export const effectProps = Object.keys(effectDefaults);
export const integerProps = ['rayCount', 'count', 'seed'];

const get = (values, prop) => values[prop] ?? effectDefaults[prop];
const rgba = (hex, alpha) => {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
};
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// A color moved `amount` (0-1) of the way toward white.
export function lighten(hex, amount) {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(...[r, g, b].map((channel) => channel + (255 - channel) * clamp(amount, 0, 1)));
}
const round2 = (value) => Math.round(value * 100) / 100;

// ---------------------------------------------------------------- Filters (adjustments, blur, glow, shadow)

// A canvas `filter` string for a layer's color adjustments, blur, glow and shadow.
// `k` converts composition pixels to canvas pixels.
export function effectFilter(values, k = 1) {
  const parts = [];
  const percent = (name, prop) => {
    const value = get(values, prop);
    if (Math.abs(value - 100) > 0.01) parts.push(`${name}(${round2(Math.max(0, value))}%)`);
  };
  percent('brightness', 'brightness');
  percent('contrast', 'contrast');
  percent('saturate', 'saturation');
  if (Math.abs(get(values, 'hue')) > 0.01) parts.push(`hue-rotate(${round2(get(values, 'hue'))}deg)`);
  if (values.blur > 0) parts.push(`blur(${round2(values.blur * k)}px)`);

  const glow = get(values, 'glow');
  const strength = get(values, 'glowIntensity');
  if (glow > 0 && strength > 0) {
    // Stacked drop shadows build a bright core inside a wide halo; higher strength stacks more.
    const passes = 1 + Math.floor(clamp(strength, 0, 100) / 34);
    const color = rgba(get(values, 'glowColor'), 1);
    [1, 0.45, 1.9].slice(0, passes).forEach((size) => parts.push(`drop-shadow(0px 0px ${round2(glow * size * k)}px ${color})`));
  }
  const blur = get(values, 'shadowBlur');
  const offsetX = get(values, 'shadowX');
  const offsetY = get(values, 'shadowY');
  if ((blur > 0 || offsetX || offsetY) && get(values, 'shadowOpacity') > 0) {
    parts.push(`drop-shadow(${round2(offsetX * k)}px ${round2(offsetY * k)}px ${round2(blur * k)}px ${rgba(get(values, 'shadowColor'), get(values, 'shadowOpacity') / 100)})`);
  }
  return parts.join(' ') || 'none';
}

// ---------------------------------------------------------------- Gradient fills

// A linear gradient across a box centred on the origin. 0° runs left to right, 90° top to bottom.
export function gradientFill(context, from, to, width, height, angle = 90) {
  const radians = angle * Math.PI / 180;
  const dx = Math.cos(radians);
  const dy = Math.sin(radians);
  const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2 || 1;
  const gradient = context.createLinearGradient(-dx * half, -dy * half, dx * half, dy * half);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  return gradient;
}

// The fill for text and shapes: their solid color, or a gradient when a second color is set.
export function fillFor(context, values, base, width, height) {
  return values.fillTo ? gradientFill(context, base, values.fillTo, width, height, get(values, 'gradientAngle')) : base;
}

// ---------------------------------------------------------------- Random numbers

// A repeatable number in [0, 1) for a seed, particle index and purpose, so animation never flickers.
export function hashRandom(seed, index, salt = 0) {
  let h = (Math.imul(seed | 0, 374761393) + Math.imul(index | 0, 668265263) + Math.imul(salt | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

// ---------------------------------------------------------------- Light layers

// Default size and look for each kind of light on a composition.
export const lightKinds = {
  glow: {
    label: 'Soft glow',
    make: ({ width, height }) => {
      const size = Math.round(Math.min(width, height) * 0.7);
      return { name: 'Glow', props: { lightKind: 'glow', color: '#ffd36e', width: size, height: size, softness: 60, intensity: 100, blend: 'lighter' } };
    },
  },
  rays: {
    label: 'Light rays',
    make: ({ width, height }) => {
      const size = Math.round(Math.max(width, height) * 0.9);
      return { name: 'Light rays', props: { lightKind: 'rays', color: '#fff2c4', width: size, height: size, softness: 60, intensity: 80, rayCount: 14, seed: 3, blend: 'lighter' } };
    },
  },
  flare: {
    label: 'Lens flare',
    make: ({ width, height }) => {
      const size = Math.round(Math.min(width, height) * 0.8);
      return { name: 'Lens flare', props: { lightKind: 'flare', color: '#ffd9a0', width: size, height: size, softness: 60, intensity: 100, blend: 'lighter' } };
    },
  },
  spotlight: {
    label: 'Spotlight',
    make: ({ width, height }) => {
      const size = Math.round(Math.min(width, height) * 0.8);
      return { name: 'Spotlight', props: { lightKind: 'spotlight', color: '#000000', width: size, height: size, softness: 50, intensity: 80, blend: 'source-over' } };
    },
  },
  vignette: {
    label: 'Vignette',
    make: ({ width, height }) => ({
      name: 'Vignette',
      props: { lightKind: 'vignette', color: '#000000', width: Math.round(width * 1.4), height: Math.round(height * 1.4), softness: 80, intensity: 65, blend: 'source-over' },
    }),
  },
};

// Fills the unit circle with a radial gradient whose alpha falls off from the center.
function fillGlow(context, color, peak, softness, width, height) {
  const gamma = 1 + (1 - softness) * 3;
  const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (let step = 0; step <= 8; step++) gradient.addColorStop(step / 8, rgba(color, peak * (1 - step / 8) ** gamma));
  context.save();
  context.scale(width / 2, height / 2);
  context.fillStyle = gradient;
  context.beginPath();
  context.arc(0, 0, 1, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

function fillDisc(context, x, y, radius, stops) {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  context.fillStyle = gradient;
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
  context.fill();
}

export function drawLight(context, values) {
  const kind = values.lightKind ?? 'glow';
  const color = values.color ?? '#ffd36e';
  const peak = clamp((values.intensity ?? 100) / 100, 0, 1);
  const softness = clamp((values.softness ?? 60) / 100, 0, 1);
  const width = Math.max(1, values.width);
  const height = Math.max(1, values.height);
  const radius = Math.max(width, height) / 2;
  context.save();

  if (kind === 'glow') {
    fillGlow(context, color, peak, softness, width, height);
  } else if (kind === 'rays') {
    const rays = Math.round(clamp(values.rayCount ?? 14, 3, 48));
    const seed = values.seed ?? 3;
    fillGlow(context, color, peak * 0.9, softness, width * 0.4, height * 0.4);
    context.scale(width / (2 * radius), height / (2 * radius));
    for (let index = 0; index < rays; index++) {
      const pitch = Math.PI * 2 / rays;
      const angle = index * pitch + (hashRandom(seed, index, 1) - 0.5) * pitch * 0.6;
      const half = pitch / 2 * (0.2 + 0.45 * hashRandom(seed, index, 2)) * (1.1 - 0.5 * softness);
      const length = radius * (0.55 + 0.45 * hashRandom(seed, index, 3));
      const gradient = context.createRadialGradient(0, 0, 0, 0, 0, length);
      gradient.addColorStop(0, rgba(color, peak * 0.85));
      gradient.addColorStop(1, rgba(color, 0));
      context.fillStyle = gradient;
      context.beginPath();
      context.moveTo(0, 0);
      context.lineTo(Math.cos(angle - half) * length, Math.sin(angle - half) * length);
      context.lineTo(Math.cos(angle + half) * length, Math.sin(angle + half) * length);
      context.closePath();
      context.fill();
    }
  } else if (kind === 'flare') {
    fillGlow(context, color, peak * 0.55, softness, width, height);
    // Bright core, horizontal streak, ring and a few faint reflections along the lens axis.
    fillDisc(context, 0, 0, radius * 0.22, [[0, rgba('#ffffff', peak)], [0.3, rgba(color, peak * 0.9)], [1, rgba(color, 0)]]);
    context.save();
    context.scale(width / 2, Math.max(1, height * 0.018));
    const streak = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    streak.addColorStop(0, rgba('#ffffff', peak * 0.9));
    streak.addColorStop(1, rgba(color, 0));
    context.fillStyle = streak;
    context.beginPath();
    context.arc(0, 0, 1, 0, Math.PI * 2);
    context.fill();
    context.restore();
    context.strokeStyle = rgba(color, peak * 0.22);
    context.lineWidth = Math.max(1, radius * 0.025);
    context.beginPath();
    context.arc(0, 0, radius * 0.55, 0, Math.PI * 2);
    context.stroke();
    for (const [at, size, alpha] of [[-0.55, 0.12, 0.2], [0.42, 0.08, 0.26], [0.85, 0.2, 0.12], [-1.1, 0.06, 0.18]]) {
      fillDisc(context, at * radius, at * radius * 0.35, radius * size, [[0, rgba(color, peak * alpha * 0.5)], [0.85, rgba(color, peak * alpha)], [1, rgba(color, 0)]]);
    }
  } else {
    // Spotlight and vignette: the layer color (usually black) darkens everything outside an ellipse.
    const inner = clamp(1 - softness, 0, 0.995);
    const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, rgba(color, 0));
    gradient.addColorStop(inner, rgba(color, 0));
    gradient.addColorStop(1, rgba(color, peak));
    context.scale(width / 2, height / 2);
    context.fillStyle = gradient;
    const reach = 20000 / Math.min(width, height);
    context.fillRect(-reach, -reach, reach * 2, reach * 2);
  }
  context.restore();
}

// ---------------------------------------------------------------- Particle layers

export const particleKinds = {
  sparkles: {
    label: 'Sparkles',
    make: ({ width, height }) => ({ name: 'Sparkles', props: { particleKind: 'sparkles', color: '#fff1b8', count: 50, particleSize: Math.max(4, Math.round(height * 0.016)), speed: 100, seed: 1, width, height, blend: 'lighter' } }),
  },
  snow: {
    label: 'Snow',
    make: ({ width, height }) => ({ name: 'Snow', props: { particleKind: 'snow', color: '#ffffff', count: 120, particleSize: Math.max(2, Math.round(height * 0.008)), speed: 100, seed: 1, width, height, blend: 'source-over' } }),
  },
  bokeh: {
    label: 'Bokeh',
    make: ({ width, height }) => ({ name: 'Bokeh', props: { particleKind: 'bokeh', color: '#ffd9a0', count: 24, particleSize: Math.max(6, Math.round(height * 0.02)), speed: 100, seed: 1, width, height, blend: 'lighter' } }),
  },
  embers: {
    label: 'Embers',
    make: ({ width, height }) => ({ name: 'Embers', props: { particleKind: 'embers', color: '#ff8a3d', count: 70, particleSize: Math.max(2, Math.round(height * 0.008)), speed: 100, seed: 1, width, height, blend: 'lighter' } }),
  },
  confetti: {
    label: 'Confetti',
    make: ({ width, height }) => ({ name: 'Confetti', props: { particleKind: 'confetti', color: '#ffffff', count: 90, particleSize: Math.max(3, Math.round(height * 0.012)), speed: 100, seed: 1, width, height, blend: 'source-over' } }),
  },
};

export const confettiColors = ['#ff4d6d', '#ffd166', '#06d6a0', '#4cc9f0', '#b794f6'];

const wrap = (value) => ((value % 1) + 1) % 1;

// Where one particle is, how big and how visible, `seconds` after its layer started.
// x and y are offsets from the centre of the particle area.
export function particleState(kind, index, values, seconds) {
  const seed = values.seed ?? 1;
  const r = (salt) => hashRandom(seed, index, salt);
  const width = values.width;
  const height = values.height;
  const speed = (values.speed ?? 100) / 100;
  const size = values.particleSize ?? 6;
  const t = seconds * speed;
  const fade = (progress) => Math.min(1, progress * 12, (1 - progress) * 12);

  if (kind === 'snow') {
    const progress = wrap(r(2) + t * (0.05 + 0.09 * r(3)));
    return {
      x: (r(1) - 0.5) * width + Math.sin(t * (0.6 + r(4)) + r(5) * 6.283) * size * 3,
      y: (progress - 0.5) * height, size: size * (0.35 + r(3) * 0.9), alpha: (0.45 + 0.55 * r(4)) * fade(progress), rotation: 0, tint: 0, flip: 1,
    };
  }
  if (kind === 'embers') {
    const progress = wrap(r(2) + t * (0.07 + 0.13 * r(3)));
    return {
      x: (r(1) - 0.5) * width + Math.sin(t * (0.8 + r(4)) + r(5) * 6.283) * size * 4,
      y: (0.5 - progress) * height, size: size * (0.3 + r(3) * 0.8),
      alpha: Math.min(1, progress * 8) * (1 - progress) ** 0.7 * (0.6 + 0.4 * r(4)), rotation: 0, tint: 0, flip: 1,
    };
  }
  if (kind === 'confetti') {
    const progress = wrap(r(2) + t * (0.1 + 0.14 * r(3)));
    const rotation = t * (2 + r(4) * 5) + r(5) * 6.283;
    return {
      x: (r(1) - 0.5) * width + Math.sin(t * (0.5 + r(4)) + r(5) * 6.283) * size * 4,
      y: (progress - 0.5) * height, size: size * (0.7 + r(3) * 0.8), alpha: fade(progress), rotation,
      tint: Math.floor(r(6) * confettiColors.length), flip: Math.abs(Math.cos(rotation * 1.3)) * 0.9 + 0.1,
    };
  }
  if (kind === 'bokeh') {
    const drift = t * 0.25 * (0.4 + r(4));
    return {
      x: (r(1) - 0.5) * width + Math.sin(drift + r(5) * 6.283) * size * 3,
      y: (r(2) - 0.5) * height + Math.cos(drift * 0.8 + r(6) * 6.283) * size * 3,
      size: size * (2 + r(3) * 3.5), alpha: (0.07 + 0.15 * r(4)) * (0.7 + 0.3 * Math.sin(t * (0.5 + r(2)) + r(6) * 6.283)), rotation: 0, tint: 0, flip: 1,
    };
  }
  // sparkles: fixed positions that twinkle
  const twinkle = Math.max(0, Math.sin(Math.PI * 2 * (t * (0.35 + 0.7 * r(4)) + r(5))));
  return {
    x: (r(1) - 0.5) * width, y: (r(2) - 0.5) * height, size: size * (0.4 + r(3) * 1.1) * (0.6 + 0.4 * twinkle),
    alpha: twinkle ** 2, rotation: 0, tint: 0, flip: 1,
  };
}

function starPath(context, size) {
  const inner = size * 0.18;
  context.beginPath();
  for (let point = 0; point < 8; point++) {
    const angle = point * Math.PI / 4 - Math.PI / 2;
    const reach = point % 2 === 0 ? size : inner;
    context[point ? 'lineTo' : 'moveTo'](Math.cos(angle) * reach, Math.sin(angle) * reach);
  }
  context.closePath();
}

export function drawParticles(context, kind, values, seconds) {
  const count = Math.round(clamp(values.count ?? 60, 0, 500));
  const color = values.color ?? '#ffffff';
  const base = context.globalAlpha;
  for (let index = 0; index < count; index++) {
    const p = particleState(kind, index, values, seconds);
    if (p.alpha <= 0.003 || p.size <= 0.05) continue;
    context.globalAlpha = base * Math.min(1, p.alpha);
    if (kind === 'confetti') {
      context.save();
      context.translate(p.x, p.y);
      context.rotate(p.rotation);
      context.scale(1, p.flip);
      context.fillStyle = confettiColors[p.tint];
      context.fillRect(-p.size, -p.size * 0.5, p.size * 2, p.size);
      context.restore();
    } else if (kind === 'sparkles') {
      fillDisc(context, p.x, p.y, p.size * 2.4, [[0, rgba(color, 0.55)], [1, rgba(color, 0)]]);
      context.save();
      context.translate(p.x, p.y);
      context.fillStyle = '#ffffff';
      starPath(context, p.size);
      context.fill();
      context.restore();
    } else if (kind === 'bokeh') {
      fillDisc(context, p.x, p.y, p.size, [[0, rgba(color, 0.55)], [0.8, rgba(color, 0.75)], [0.94, rgba(color, 1)], [1, rgba(color, 0)]]);
    } else {
      fillDisc(context, p.x, p.y, p.size, [[0, rgba(color, 1)], [0.5, rgba(color, 0.85)], [1, rgba(color, 0)]]);
    }
  }
  context.globalAlpha = base;
}
