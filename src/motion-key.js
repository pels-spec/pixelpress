// Keying: makes pixels close to a color, or very dark or very light pixels, transparent.
// Pure functions over RGBA pixel data so they can run on any canvas and be tested in Node.

export const keyModes = {
  none: 'Off',
  color: 'Remove a color',
  dark: 'Remove dark areas',
  light: 'Remove light areas',
};

export const keyDefaults = { key: 'none', keyColor: '#00ff00', keyTolerance: 30, keySoftness: 20, keySpill: 50 };

export function hexToRgb(hex) {
  const value = /^#?([\da-f]{6})$/i.exec(String(hex ?? ''))?.[1] ?? '00ff00';
  return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
}

export function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
}

const ramp = (value, low, high) => (value <= low ? 0 : value >= high ? 1 : (value - low) / (high - low));

export function keyPixels(data, settings) {
  const mode = settings.key ?? 'none';
  if (mode === 'none') return data;
  const tolerance = Math.max(0, settings.keyTolerance ?? 30);
  const softness = Math.max(0.5, settings.keySoftness ?? 20);

  if (mode === 'dark' || mode === 'light') {
    const low = tolerance * 2.55;
    const high = low + softness * 2.55;
    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const keep = mode === 'dark' ? ramp(luma, low, high) : ramp(255 - luma, low, high);
      data[i + 3] *= keep;
    }
    return data;
  }

  const [kr, kg, kb] = hexToRgb(settings.keyColor);
  const keyCb = -0.168736 * kr - 0.331264 * kg + 0.5 * kb;
  const keyCr = 0.5 * kr - 0.418688 * kg - 0.081312 * kb;
  // Grey, black or white keys have no hue to match, so compare full colors instead.
  const byColor = Math.hypot(keyCb, keyCr) < 20;
  const unit = byColor ? 4.4 : 1.8;
  const low = tolerance * unit;
  const high = low + softness * unit;
  const spill = byColor ? 0 : Math.min(1, Math.max(0, (settings.keySpill ?? 0) / 100));
  const dominant = kg >= kr && kg >= kb ? 1 : kb >= kr ? 2 : 0;
  const others = [0, 1, 2].filter((channel) => channel !== dominant);

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const distance = byColor
      ? Math.hypot(r - kr, g - kg, b - kb)
      : Math.hypot(-0.168736 * r - 0.331264 * g + 0.5 * b - keyCb, 0.5 * r - 0.418688 * g - 0.081312 * b - keyCr);
    const keep = ramp(distance, low, high);
    data[i + 3] *= keep;
    if (spill && keep > 0) {
      // Pull the key color's channel down to its neighbours, removing a colored fringe.
      const limit = Math.max(data[i + others[0]], data[i + others[1]]);
      const value = data[i + dominant];
      if (value > limit) data[i + dominant] = value - (value - limit) * spill;
    }
  }
  return data;
}
