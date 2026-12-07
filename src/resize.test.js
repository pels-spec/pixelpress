import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadName, resizeDimensions } from './resize.js';

const size = (width, height, keepAspect = true, originalWidth = 1200, originalHeight = 800) =>
  resizeDimensions(originalWidth, originalHeight, { width, height, keepAspect });

test('blank dimensions preserve original size', () => {
  assert.deepEqual(size('', ''), { width: 1200, height: 800 });
});
test('one dimension maintains proportions, including when unlocked', () => {
  assert.deepEqual(size('600', ''), { width: 600, height: 400 });
  assert.deepEqual(size('', '200', false), { width: 300, height: 200 });
});
test('locked dimensions fit landscape and portrait images within the box', () => {
  assert.deepEqual(size('300', '300'), { width: 300, height: 200 });
  assert.deepEqual(size('300', '300', true, 800, 1200), { width: 200, height: 300 });
});
test('unlocked dimensions produce an exact size and allow upscaling', () => {
  assert.deepEqual(size('2400', '900', false), { width: 2400, height: 900 });
});
test('rounding never creates a zero pixel dimension', () => {
  assert.deepEqual(size('1', '', true, 1200, 1), { width: 1, height: 1 });
});
test('invalid and excessive dimensions are rejected', () => {
  for (const value of ['0', '-1', '1.5', 'abc', 'Infinity', '16384']) {
    assert.throws(() => size(value, ''));
  }
  assert.throws(() => size('10000', '10000', false));
  assert.throws(() => size('16000', '', true, 1, 2));
});

test('download names use a custom base name and retain the selected format', () => {
  assert.equal(downloadName('original.gif', 'webp', 'homepage hero'), 'homepage hero.webp');
  assert.equal(downloadName('original.gif', 'avif', 'homepage hero'), 'homepage hero.avif');
});

test('download names remove unsafe path characters and fall back when blank', () => {
  assert.equal(downloadName('original.gif', 'webp', 'folder/name:*'), 'folder_name__.webp');
  assert.equal(downloadName('original.gif', 'avif', '   '), 'original.avif');
  assert.equal(downloadName('folder\\original.gif', 'webp'), 'folder_original.webp');
  assert.equal(downloadName('CON.gif', 'webp'), '_CON.webp');
  assert.equal(downloadName('original.gif', 'webp', 'lpt².backup'), '_lpt².backup.webp');
  assert.equal(downloadName('.gif', 'webp'), 'image.webp');
});
