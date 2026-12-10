import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, trackValue } from './motion.js';
import {
  addMediaLayer, addShapeLayer, animateCommand, CommandError, compSettings, describeDocument, editorReference, findLayer,
  newVideoCommand, presetCommand, removeLayerCommand, updateLayerCommand, withComp, zonesCommand,
} from './motion-commands.js';

const base = () => createDocument({ width: 1080, height: 1920, duration: 4000 });

test('new_video takes a preset size and refuses to discard work without replace', () => {
  const { doc } = newVideoCommand(base(), { name: 'Promo', size: '1080x1080', transparent: true, duration: 3000 });
  assert.deepEqual([doc.comp.width, doc.comp.height, doc.comp.duration, doc.comp.transparent, doc.comp.name], [1080, 1080, 3000, true, 'Promo']);
  const { doc: withLayer } = addShapeLayer(doc, { type: 'text', text: 'Hi' });
  assert.throws(() => newVideoCommand(withLayer, { size: 'Square' }), CommandError);
  assert.equal(newVideoCommand(withLayer, { size: 'Square', replace: true }).doc.layers.length, 0);
  assert.throws(() => compSettings(null, { size: '999x1' }, { fresh: true }), /Unknown size/);
  assert.throws(() => compSettings(null, { fps: 29 }, { fresh: true }), /fps/);
});

test('layers are added in front or at an index, with validated props and timing', () => {
  let { doc, layer: title } = addShapeLayer(base(), { type: 'text', name: 'Title', text: 'Sale\nNow on', props: { color: '#fff', fontFamily: 'Serif', y: 400 }, start: 500 });
  assert.equal(title.props.text, 'Sale\nNow on');
  assert.equal(title.props.color, '#ffffff');
  assert.equal(title.props.fontFamily, 'Georgia');
  assert.equal(title.start, 500);
  ({ doc } = addShapeLayer(doc, { type: 'rect', name: 'Card', index: 5 }));
  assert.deepEqual(doc.layers.map((layer) => layer.name), ['Title', 'Card']);
  assert.throws(() => addShapeLayer(doc, { type: 'rect', props: { text: 'x' } }), /no "text" property/);
  assert.throws(() => addShapeLayer(doc, { type: 'rect', props: { blend: 'nope' } }), /blend must be/);
  assert.throws(() => addShapeLayer(doc, { type: 'rect', start: 3000, end: 3010 }), /at least 50 ms/);
  assert.equal(findLayer(doc, 'card').name, 'Card');
  assert.throws(() => findLayer(doc, 'missing'), /no layer "missing"/);
});

test('animate replaces or merges keyframes, loops them, and constant props clear animation', () => {
  let { doc, layer } = addShapeLayer(base(), { type: 'ellipse', name: 'Dot' });
  ({ doc } = animateCommand(doc, { layer: 'Dot', property: 'x', keyframes: [{ time: 1000, value: 900 }, { time: 0, value: 100, ease: 'linear' }], loop: 'pingpong' }));
  let dot = findLayer(doc, 'Dot');
  assert.deepEqual(dot.tracks.x.keys.map((key) => [key.t, key.v]), [[0, 100], [1000, 900]]);
  assert.equal(dot.tracks.x.loop, 'pingpong');
  assert.equal(trackValue(dot.tracks.x, 500, 0), 500);
  ({ doc } = animateCommand(doc, { layer: dot.id, property: 'x', keyframes: [{ time: 2000, value: 300 }], merge: true }));
  assert.equal(findLayer(doc, 'Dot').tracks.x.keys.length, 3);
  assert.throws(() => animateCommand(doc, { layer: 'Dot', property: 'fontSize', keyframes: [] }), /cannot be animated/);
  assert.throws(() => animateCommand(doc, { layer: 'Dot', property: 'x', keyframes: [{ time: 0, value: 1, ease: 'wobble' }] }), /ease must be/);
  ({ doc } = updateLayerCommand(doc, { layer: 'Dot', props: { x: 540 }, name: 'Ball', index: 0 }));
  dot = findLayer(doc, 'Ball');
  assert.equal(dot.tracks.x, undefined);
  assert.equal(dot.props.x, 540);
  ({ doc } = animateCommand(doc, { layer: 'Ball', property: 'opacity', keyframes: [{ time: 0, value: 200 }] }));
  assert.equal(findLayer(doc, 'Ball').tracks.opacity.keys[0].v, 100, 'values are clamped');
  ({ doc } = animateCommand(doc, { layer: 'Ball', property: 'opacity', keyframes: [] }));
  assert.equal(findLayer(doc, 'Ball').tracks.opacity, undefined);
  assert.equal(layer.type, 'ellipse');
});

test('presets, removal, speed zones and composition changes', () => {
  let { doc } = addShapeLayer(base(), { type: 'rect', name: 'Box', start: 1000 });
  ({ doc } = presetCommand(doc, { layer: 'Box', preset: 'fade-in' }));
  assert.equal(findLayer(doc, 'Box').tracks.opacity.keys[0].t, 1000);
  assert.throws(() => presetCommand(doc, { layer: 'Box', preset: 'zoom' }), /Unknown preset/);
  ({ doc } = zonesCommand(doc, { zones: [{ start: 2000, end: 3000, speed: 0.5 }] }));
  assert.equal(describeDocument(doc).composition.outputDuration, 5000);
  assert.throws(() => zonesCommand(doc, { zones: [{ start: 0, end: 1000, speed: 0.3 }] }), /speed must be/);
  assert.throws(() => zonesCommand(doc, { zones: [{ start: 0, end: 1500, speed: 2 }, { start: 1000, end: 2000, speed: 2 }] }), /overlap/);
  doc = withComp(doc, compSettings(doc.comp, { duration: 2500 }));
  assert.equal(findLayer(doc, 'Box').end, 2500);
  ({ doc } = removeLayerCommand(doc, { layer: 'Box' }));
  assert.equal(doc.layers.length, 0);
});

test('media layers fit the frame and long videos lengthen the composition', () => {
  const image = { id: 'a1', kind: 'image', name: 'logo.png', width: 2000, height: 1000 };
  let { doc, layer } = addMediaLayer(base(), image, { fit: 'contain' });
  assert.deepEqual([layer.props.width, layer.props.height], [1080, 540]);
  ({ layer } = addMediaLayer(doc, image, { fit: 'cover' }));
  assert.deepEqual([layer.props.width, layer.props.height], [3840, 1920]);
  const clip = { id: 'v1', kind: 'video', name: 'clip.mp4', width: 1920, height: 1080, duration: 7340 };
  let lengthened;
  ({ doc, layer, lengthened } = addMediaLayer(doc, clip, { name: 'Footage', props: { key: 'color', keyColor: '#0f0' } }));
  assert.equal(lengthened, true);
  assert.equal(doc.comp.duration, 7400);
  assert.equal(layer.end, 7340);
  assert.equal(layer.props.keyColor, '#00ff00');
  const described = describeDocument(doc, { v1: clip });
  assert.equal(described.layers[0].media.file, 'clip.mp4');
  assert.ok(editorReference().presets['pop-in']);
});
