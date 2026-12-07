import test from 'node:test';
import assert from 'node:assert/strict';
import { mediaType, prepareInPairs } from './files.js';

test('extension fallback recognizes only allowed filename suffixes', () => {
  assert.equal(mediaType({ type: '', name: 'photo.JPG' }), 'image/jpeg');
  assert.equal(mediaType({ type: '', name: 'mp4' }), '');
  assert.equal(mediaType({ type: '', name: 'media.constructor' }), '');
  assert.equal(mediaType({ type: '', name: 'media.__proto__' }), '');
});

test('prepares a batch in order with at most two active jobs', async () => {
  let active = 0;
  let peak = 0;
  const results = await prepareInPairs([0, 1, 2, 3, 4], async (id) => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    if (id === 1) throw new Error('Unreadable file');
    return id;
  });
  assert.equal(peak, 2);
  assert.deepEqual(results.map((result) => result.value ?? result.reason.message), [0, 'Unreadable file', 2, 3, 4]);
});
