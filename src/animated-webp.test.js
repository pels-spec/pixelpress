import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleAnimatedWebP, getGifDimensions } from './animated-webp.js';

function fakeVp8Chunk(marker) {
  return Uint8Array.from([
    0x56, 0x50, 0x38, 0x20, // VP8 + space
    0x02, 0x00, 0x00, 0x00,
    marker, 0,
  ]);
}

test('animated WebP assembly creates animation metadata and one ANMF chunk per frame', async () => {
  const blob = assembleAnimatedWebP([
    { duration: 80, imageChunks: fakeVp8Chunk(1) },
    { duration: 120, imageChunks: fakeVp8Chunk(2) },
  ], 320, 180);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes);

  assert.equal(text.slice(0, 4), 'RIFF');
  assert.equal(text.slice(8, 12), 'WEBP');
  assert.ok(text.includes('VP8X'));
  assert.ok(text.includes('ANIM'));
  assert.equal(text.match(/ANMF/g)?.length, 2);
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(4, true), bytes.length - 8);
  const frame = text.indexOf('ANMF');
  assert.equal(view.getUint16(frame + 14, true), 319);
  assert.equal(view.getUint16(frame + 17, true), 179);
  assert.equal(view.getUint16(frame + 20, true), 80);
  assert.equal(blob.type, 'image/webp');
});

test('reads GIF dimensions without decoding pixels', async () => {
  const header = new TextEncoder().encode('GIF89a\x0c\x00\x08\x00');
  assert.deepEqual(await getGifDimensions(new Blob([header])), { width: 12, height: 8 });
  await assert.rejects(getGifDimensions(new Blob(['not a GIF'])), /GIF header/);
  header[6] = 0;
  await assert.rejects(getGifDimensions(new Blob([header])), /GIF dimensions/);
});
