import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleAnimatedWebP } from './animated-webp.js';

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
  assert.equal(blob.type, 'image/webp');
});
