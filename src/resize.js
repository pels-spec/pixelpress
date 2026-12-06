export function resizeDimensions(width, height, resize) {
  const parse = (value) => {
    if (value === '') return null;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > 16383) {
      throw new Error('Dimensions must be whole pixels from 1 to 16,383.');
    }
    return number;
  };
  const requestedWidth = parse(resize.width);
  const requestedHeight = parse(resize.height);
  let outputWidth = requestedWidth ?? width;
  let outputHeight = requestedHeight ?? height;
  if (requestedWidth || requestedHeight) {
    if (resize.keepAspect || !requestedWidth || !requestedHeight) {
      const scale = Math.min(requestedWidth ? requestedWidth / width : Infinity, requestedHeight ? requestedHeight / height : Infinity);
      outputWidth = Math.max(1, Math.round(width * scale));
      outputHeight = Math.max(1, Math.round(height * scale));
    }
  }
  if (outputWidth > 16383 || outputHeight > 16383 || outputWidth * outputHeight > 40000000) {
    throw new Error('Output must be at most 16,383 pixels per side and 40 megapixels.');
  }
  return { width: outputWidth, height: outputHeight };
}

export function downloadName(originalName, format, requestedBaseName = '') {
  const originalBaseName = originalName.replace(/\.[^.]+$/, '') || 'image';
  const safeBaseName = requestedBaseName
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/[. ]+$/, '') || originalBaseName;
  return `${safeBaseName}.${format}`;
}
