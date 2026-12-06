function findBox(view, type, start, end) {
  for (let offset = start; offset + 8 <= end;) {
    const size = view.getUint32(offset);
    if (size < 8 || offset + size > end) break;
    const name = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + offset + 4, 4));
    if (name === type) return { offset, size, end: offset + size };
    offset += size;
  }
  throw new Error(`The local AVIF muxer did not create a valid ${type} box.`);
}

export function animatedAvif(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const meta = findBox(view, 'meta', 0, bytes.length);
  const iprp = findBox(view, 'iprp', meta.offset + 12, meta.end);
  const ipco = findBox(view, 'ipco', iprp.offset + 8, iprp.end);
  const pixi = findBox(view, 'pixi', ipco.offset + 8, ipco.end);
  if (bytes[pixi.offset + 12] === 3) return new Blob([bytes], { type: 'image/avif' });

  // FFmpeg 5.1 leaves pixi empty when stream-copying AV1 from IVF. The encoder
  // produces three 8-bit channels. Place the corrected meta box at the end so
  // the original item and track offsets into the media data stay valid.
  const pixelInfo = Uint8Array.of(0, 0, 0, 16, 112, 105, 120, 105, 0, 0, 0, 0, 3, 8, 8, 8);
  const correction = pixelInfo.length - pixi.size;
  const metadata = new Uint8Array(meta.size + correction);
  const metadataView = new DataView(metadata.buffer);
  metadata.set(bytes.subarray(meta.offset, pixi.offset));
  metadata.set(pixelInfo, pixi.offset - meta.offset);
  metadata.set(bytes.subarray(pixi.end, meta.end), pixi.offset - meta.offset + pixelInfo.length);
  for (const box of [meta, iprp, ipco]) {
    metadataView.setUint32(box.offset - meta.offset, box.size + correction);
  }
  view.setUint32(meta.offset + 4, 0x66726565); // free
  return new Blob([bytes, metadata], { type: 'image/avif' });
}
