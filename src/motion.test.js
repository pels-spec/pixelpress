import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compTimeAt, createDocument, createLayer, ease, exampleDocument, framesFor, loopGhosts, normalizeZones,
  outputDuration, outputTimeAt, presets, shiftLayer, trackEnd, trackValue, upsertKey,
} from './motion.js';

const track = (keys, loop = 'none', repeat = 0) => ({
  keys: keys.map(([t, v, e = 'linear'], i) => ({ id: String(i), t, v, ease: e })), loop, repeat,
});

test('easings start at 0 and end at 1', () => {
  for (const name of ['linear', 'ease-in', 'ease-out', 'ease-in-out', 'back-out', 'bounce', 'elastic']) {
    assert.ok(Math.abs(ease(name, 0)) < 1e-6, name);
    assert.ok(Math.abs(ease(name, 1) - 1) < 1e-6, name);
  }
  assert.equal(ease('hold', 0.99), 0);
  assert.ok(ease('back-out', 0.6) > 1, 'overshoot goes past the target');
});

test('tracks interpolate between keyframes and hold outside them', () => {
  const t = track([[1000, 0], [2000, 100]]);
  assert.equal(trackValue(t, 0, 5), 0);
  assert.equal(trackValue(t, 1500, 5), 50);
  assert.equal(trackValue(t, 3000, 5), 100);
  assert.equal(trackValue(undefined, 100, 5), 5);
});

test('repeat and ping-pong loops cycle the keyed range', () => {
  const repeat = track([[0, 0], [1000, 100]], 'repeat');
  assert.equal(trackValue(repeat, 1250, 0), 25);
  assert.equal(trackValue(repeat, 5500, 0), 50);
  const pingpong = track([[0, 0], [1000, 100]], 'pingpong');
  assert.equal(trackValue(pingpong, 1250, 0), 75);
  assert.equal(trackValue(pingpong, 2250, 0), 25);
});

test('a loop with a repeat count stops on its final play', () => {
  const twice = track([[0, 0], [1000, 100]], 'repeat', 2);
  assert.equal(trackValue(twice, 1500, 0), 50);
  assert.equal(trackValue(twice, 4000, 0), 100);
  assert.equal(trackEnd(twice), 2000);
  const pingpong = track([[0, 0], [1000, 100]], 'pingpong', 2);
  assert.equal(trackValue(pingpong, 4000, 0), 0);
  assert.equal(trackEnd(track([[0, 0], [1000, 1]], 'repeat')), Infinity);
});

test('loop ghosts mark repeated keyframes', () => {
  const ghosts = loopGhosts(track([[0, 0], [500, 1], [1000, 0]], 'repeat'), 2000);
  assert.deepEqual(ghosts.map(({ t }) => t), [1500, 2000]);
  const mirrored = loopGhosts(track([[0, 0], [250, 1], [1000, 0]], 'pingpong', 2), 5000);
  assert.deepEqual(mirrored.map(({ t }) => t), [1750, 2000]);
});

test('speed zones stretch playback and map times both ways', () => {
  const zones = normalizeZones([{ id: 'a', start: 1000, end: 2000, speed: 0.5 }], 4000);
  assert.equal(outputDuration(4000, zones), 5000);
  assert.equal(compTimeAt(500, zones, 4000), 500);
  assert.equal(compTimeAt(2000, zones, 4000), 1500);
  assert.equal(compTimeAt(3500, zones, 4000), 2500);
  assert.equal(compTimeAt(9000, zones, 4000), 4000);
  for (const t of [0, 800, 1500, 2600, 4000]) assert.equal(compTimeAt(outputTimeAt(t, zones), zones, 4000), t);
});

test('overlapping zones are trimmed and clamped to the composition', () => {
  const zones = normalizeZones([
    { id: 'b', start: 1500, end: 3000, speed: 2 },
    { id: 'a', start: -100, end: 2000, speed: 0.5 },
    { id: 'c', start: 4500, end: 6000, speed: 0.5 },
  ], 5000);
  assert.deepEqual(zones.map(({ id, start, end }) => [id, start, end]), [['a', 0, 2000], ['b', 2000, 3000], ['c', 4500, 5000]]);
});

test('upserting a key at an existing time replaces its value', () => {
  let t = upsertKey(undefined, 500, 1);
  t = upsertKey(t, 100, 2);
  t = upsertKey(t, 500.4, 3);
  assert.deepEqual(t.keys.map(({ t: time, v }) => [time, v]), [[100, 2], [500, 3]]);
});

test('moving a layer moves its keyframes', () => {
  const comp = createDocument().comp;
  const layer = presets['fade-in'].apply(createLayer('rect', comp), 0, comp);
  const moved = shiftLayer(layer, 300);
  assert.equal(moved.start, 300);
  assert.deepEqual(moved.tracks.opacity.keys.map(({ t }) => t), [300, 800]);
});

test('the example document plays longer because of its slow section', () => {
  const doc = exampleDocument();
  assert.equal(doc.layers.length, 3);
  assert.equal(framesFor(doc), Math.round((5000 + 1000 * (1 / 0.4 - 1)) / 1000 * 30));
});

test('media layers map composition time into their source with trim, speed and looping', async () => {
  const { mediaTime, mediaLength } = await import('./motion.js');
  const comp = createDocument().comp;
  const clip = createLayer('video', comp, { start: 1000, props: { trim: 500, rate: 2 } });
  assert.equal(mediaTime(clip, 4000, 0), 500);
  assert.equal(mediaTime(clip, 4000, 1500), 1500);
  assert.equal(mediaTime(clip, 4000, 9000), 3999);
  assert.equal(mediaLength(clip, 4000), 1750);
  const looping = { ...clip, props: { ...clip.props, loopMedia: true } };
  assert.equal(mediaTime(looping, 4000, 2750), 500);
  assert.equal(mediaTime(looping, 4000, 3000), 1000);
});

test('color keys remove matching pixels and keep others', async () => {
  const { keyPixels } = await import('./motion-key.js');
  const pixels = (...colors) => new Uint8ClampedArray(colors.flatMap((rgb) => [...rgb, 255]));
  const green = keyPixels(pixels([0, 255, 0], [20, 230, 30], [220, 30, 40], [255, 255, 255]), { key: 'color', keyColor: '#00ff00', keyTolerance: 30, keySoftness: 10, keySpill: 0 });
  assert.equal(green[3], 0);
  assert.equal(green[7], 0);
  assert.equal(green[11], 255);
  assert.equal(green[15], 255);
  const spill = keyPixels(pixels([120, 180, 110]), { key: 'color', keyColor: '#00ff00', keyTolerance: 5, keySoftness: 5, keySpill: 100 });
  assert.equal(spill[1], 120);
  const dark = keyPixels(pixels([5, 5, 5], [128, 128, 128], [250, 250, 250]), { key: 'dark', keyTolerance: 10, keySoftness: 10 });
  assert.deepEqual([dark[3], dark[7], dark[11]], [0, 255, 255]);
  const light = keyPixels(pixels([5, 5, 5], [250, 250, 250]), { key: 'light', keyTolerance: 10, keySoftness: 10 });
  assert.deepEqual([light[3], light[7]], [255, 0]);
});

test('new documents take a size and can have a transparent background', () => {
  const doc = createDocument({ name: 'Promo', width: 1080, height: 1920, transparent: true });
  assert.deepEqual([doc.comp.name, doc.comp.width, doc.comp.height, doc.comp.transparent], ['Promo', 1080, 1920, true]);
  assert.equal(createDocument().comp.transparent, false);
});
