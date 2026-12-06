const typesByExtension = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

const types = new Set(Object.values(typesByExtension));
export const fileAccept = [...types, ...Object.keys(typesByExtension).map((extension) => `.${extension}`)].join(',');

export function mediaType(file) {
  if (types.has(file.type)) return file.type;
  return typesByExtension[file.name.split('.').at(-1).toLowerCase()] ?? '';
}

export const isVideo = (type) => type.startsWith('video/');

export function outputFormats(type) {
  if (type === 'image/gif') return ['webp'];
  if (isVideo(type)) return ['webp', 'avif', 'gif'];
  return ['webp', 'avif'];
}

export function supportedFormat(type, preferred) {
  const formats = outputFormats(type);
  return formats.includes(preferred) ? preferred : formats[0];
}

export const formatLabels = { webp: 'WebP', avif: 'AVIF', gif: 'GIF' };

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

export function downloadUrl(url, name) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  downloadUrl(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
