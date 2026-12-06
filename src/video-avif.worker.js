import encode from '@jsquash/avif/encode.js';

function imagePayload(image) {
  const bytes = new Uint8Array(image);
  const view = new DataView(image);
  for (let offset = 0; offset + 8 <= bytes.length;) {
    const size = view.getUint32(offset);
    if (size < 8 || offset + size > bytes.length) break;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (type === 'mdat') return bytes.subarray(offset + 8, offset + size);
    offset += size;
  }
  throw new Error('The AVIF encoder returned a frame without image data.');
}

self.onmessage = async ({ data: { raw, width, height, quality } }) => {
  try {
    const rgbaBytes = width * height * 4;
    const frames = [];
    for (let offset = 0; offset < raw.length; offset += rgbaBytes) {
      const data = new Uint8ClampedArray(raw.subarray(offset, offset + rgbaBytes));
      // An opaque still AVIF has a single AV1 item in its media data box.
      frames.push(imagePayload(await encode({ data, width, height }, { quality, speed: 8 })));
    }
    self.postMessage({ frames }, frames.map((frame) => frame.buffer));
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
