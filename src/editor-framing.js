const standardSizes = {
  480: [854, 480],
  720: [1280, 720],
  1080: [1920, 1080],
};

export const exportResolutions = Object.keys(standardSizes).map(Number);
export const versionLayouts = { landscape: 'Landscape', portrait: 'Portrait' };

export function versionSize(layout, resolution) {
  const [wide, short] = standardSizes[resolution];
  return layout === 'portrait' ? [short, wide] : [wide, short];
}

export function cropBounds({ crop, width, height }) {
  const x = Number(crop.x);
  const y = Number(crop.y);
  const cropWidth = crop.width === '' ? width - x : Number(crop.width);
  const cropHeight = crop.height === '' ? height - y : Number(crop.height);
  if (![x, y, cropWidth, cropHeight].every(Number.isInteger) || x < 0 || y < 0 ||
    cropWidth < 2 || cropHeight < 2 || x + cropWidth > width || y + cropHeight > height) return null;
  return { x, y, width: cropWidth, height: cropHeight };
}

const even = (value) => Math.max(2, Math.floor(value / 2) * 2);
const offset = (available, percent) => Math.round(available * percent / 100);

export function framePlacement(crop, [width, height], framing = { fit: 'contain', x: 50, y: 50 }) {
  const ratioX = width / crop.width;
  const ratioY = height / crop.height;
  if (framing.fit === 'cover') {
    const scale = Math.max(ratioX, ratioY);
    const sourceWidth = Math.min(crop.width, Math.max(2, Math.round(width / scale)));
    const sourceHeight = Math.min(crop.height, Math.max(2, Math.round(height / scale)));
    return {
      source: {
        x: crop.x + offset(crop.width - sourceWidth, framing.x),
        y: crop.y + offset(crop.height - sourceHeight, framing.y),
        width: sourceWidth,
        height: sourceHeight,
      },
      target: { x: 0, y: 0, width, height },
    };
  }
  const scale = Math.min(ratioX, ratioY);
  const targetWidth = Math.min(width, even(crop.width * scale));
  const targetHeight = Math.min(height, even(crop.height * scale));
  return {
    source: crop,
    target: {
      x: offset(width - targetWidth, framing.x),
      y: offset(height - targetHeight, framing.y),
      width: targetWidth,
      height: targetHeight,
    },
  };
}
