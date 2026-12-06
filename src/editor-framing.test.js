import test from 'node:test';
import assert from 'node:assert/strict';
import { framePlacement, versionSize } from './editor-framing.js';

test('portrait fill pans within the crop while landscape fills from the same source', () => {
  const crop = { x: 40, y: 20, width: 1600, height: 900 };
  const framing = { fit: 'cover', x: 100, y: 50 };
  const landscape = framePlacement(crop, versionSize('landscape', 720), framing);
  const portrait = framePlacement(crop, versionSize('portrait', 720), framing);

  assert.deepEqual(landscape.source, crop);
  assert.deepEqual(portrait.source, { x: 1134, y: 20, width: 506, height: 900 });
  assert.deepEqual(portrait.target, { x: 0, y: 0, width: 720, height: 1280 });
});

test('fit inside uses the selected position in the available letterbox space', () => {
  const crop = { x: 0, y: 0, width: 900, height: 1600 };
  const size = versionSize('landscape', 720);
  const { source, target } = framePlacement(crop, size, { fit: 'contain', x: 0, y: 50 });

  assert.deepEqual(source, crop);
  assert.deepEqual(target, { x: 0, y: 0, width: 404, height: 720 });
});
