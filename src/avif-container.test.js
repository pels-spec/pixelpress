import test from 'node:test';
import assert from 'node:assert/strict';
import { animatedAvif } from './avif-container.js';

function box(type, ...parts) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + parts.reduce((size, part) => size + part.length, 0));
  header.write(type, 4);
  return Buffer.concat([header, ...parts]);
}

test('animated AVIF repairs empty pixel channels and preserves media offsets', async () => {
  const tag = box('ftyp', Buffer.from('avis0000'));
  const metadata = box('meta', Buffer.alloc(4), box('iprp', box('ipco', box('pixi', Buffer.alloc(5)))));
  const media = box('mdat', Buffer.from([11, 22, 33]));
  const encoded = Buffer.concat([tag, metadata, media]);
  const corrected = Buffer.from(await animatedAvif(Uint8Array.from(encoded)).arrayBuffer());

  assert.equal(corrected.toString('ascii', tag.length + 4, tag.length + 8), 'free');
  assert.deepEqual(corrected.subarray(tag.length + metadata.length, encoded.length), media);
  const newMetadata = box('meta', Buffer.alloc(4), box('iprp', box('ipco', box('pixi', Buffer.from([0, 0, 0, 0, 3, 8, 8, 8])))));
  assert.deepEqual(corrected.subarray(encoded.length), newMetadata);
});
