import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, createLayer, layerTypes, animatableProps, propInfo } from './motion.js';
import {
  addEffectLayer, addShapeLayer, CommandError, describeDocument, editorReference, effectsCommand, findLayer, updateLayerCommand,
} from './motion-commands.js';
import { effectFilter, hashRandom, lighten, lightKinds, particleKinds, particleState } from './motion-effects.js';
import { prepareSvg } from './motion-svg.js';

const base = () => createDocument({ width: 1280, height: 720, duration: 4000 });

test('hashRandom is repeatable and spread over 0 to 1', () => {
  assert.equal(hashRandom(1, 5, 2), hashRandom(1, 5, 2));
  assert.notEqual(hashRandom(1, 5, 2), hashRandom(2, 5, 2));
  let total = 0;
  for (let index = 0; index < 2000; index++) {
    const value = hashRandom(7, index, 1);
    assert.ok(value >= 0 && value < 1);
    total += value;
  }
  assert.ok(Math.abs(total / 2000 - 0.5) < 0.03);
});

test('effectFilter builds blur, adjustments, glow and shadow, and is empty when nothing is set', () => {
  assert.equal(effectFilter({ blur: 0 }), 'none');
  assert.equal(effectFilter({ blur: 0, brightness: 100, glow: 0 }), 'none');
  assert.equal(effectFilter({ blur: 4 }, 2), 'blur(8px)');
  const adjusted = effectFilter({ blur: 0, brightness: 120, saturation: 0, hue: 30 });
  assert.match(adjusted, /brightness\(120%\) saturate\(0%\) hue-rotate\(30deg\)/);
  const weak = effectFilter({ blur: 0, glow: 10, glowIntensity: 20, glowColor: '#ff0000' });
  const strong = effectFilter({ blur: 0, glow: 10, glowIntensity: 100, glowColor: '#ff0000' });
  assert.equal(weak.match(/drop-shadow/g).length, 1);
  assert.equal(strong.match(/drop-shadow/g).length, 3);
  assert.match(weak, /rgba\(255, 0, 0, 1\)/);
  assert.match(effectFilter({ blur: 0, shadowBlur: 12, shadowY: 8, shadowOpacity: 50 }, 1), /drop-shadow\(0px 8px 12px rgba\(0, 0, 0, 0\.5\)\)/);
  assert.equal(effectFilter({ blur: 0, shadowBlur: 12, shadowOpacity: 0 }), 'none');
});

test('particles are a pure function of time and stay inside their area while looping', () => {
  const values = { width: 800, height: 600, particleSize: 6, speed: 100, seed: 4 };
  for (const kind of Object.keys(particleKinds)) {
    assert.deepEqual(particleState(kind, 3, values, 1.5), particleState(kind, 3, values, 1.5), kind);
    for (let index = 0; index < 40; index++) {
      for (const seconds of [0, 0.7, 12.3, 99]) {
        const p = particleState(kind, index, values, seconds);
        // Bokeh discs drift a few sizes past the edge of the area; the other kinds stay inside it.
        assert.ok(Math.abs(p.y) <= 300.001 + (kind === 'bokeh' ? values.particleSize * 3 : 0), `${kind} y ${p.y}`);
        assert.ok(p.alpha >= 0 && p.alpha <= 1.001, `${kind} alpha ${p.alpha}`);
        assert.ok(Number.isFinite(p.x) && p.size > 0);
      }
    }
  }
  const moved = particleState('snow', 2, values, 0).y !== particleState('snow', 2, values, 2).y;
  assert.ok(moved, 'snow falls');
  assert.equal(particleState('snow', 2, { ...values, speed: 0 }, 0).y, particleState('snow', 2, { ...values, speed: 0 }, 50).y, 'speed 0 freezes');
});

test('prepareSvg cleans markup, adds the namespace and a size, and scales it up', () => {
  const dirty = '<?xml version="1.0"?><svg viewBox="0 0 100 50" onload="alert(1)"><script>alert(1)</script>'
    + '<foreignObject><div>hi</div></foreignObject><image href="https://evil.example/x.png"/><use xlink:href="#a"/>'
    + '<rect width="10" height="10" fill="url(#g)" style="fill:url(https://evil.example/a.svg#b)" onclick="x()"/></svg>';
  const { markup, width, height } = prepareSvg(dirty);
  assert.deepEqual([width, height], [2048, 1024]);
  assert.match(markup, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(markup, /xmlns:xlink=/);
  assert.match(markup, /width="2048"/);
  assert.doesNotMatch(markup, /script|foreignObject|onload|onclick|evil\.example|<\?xml/i);
  assert.match(markup, /xlink:href="#a"/);
  assert.match(markup, /fill="url\(#g\)"/);
  const sized = prepareSvg('<svg xmlns="http://www.w3.org/2000/svg" width="300px" height="600"><circle r="5"/></svg>', { maxSide: 1000 });
  assert.deepEqual([sized.width, sized.height], [500, 1000]);
  assert.match(sized.markup, /viewBox="0 0 300 600"/);
  const quoted = prepareSvg('<svg viewBox="0 0 10 10" stroke-width="2"><rect fill="url(\'#a\')"/></svg>');
  assert.match(quoted.markup, /stroke-width="2"/);
  assert.match(quoted.markup, /url\('#a'\)/);
  assert.throws(() => prepareSvg('<svg><rect/></svg>'), /viewBox/);
  assert.throws(() => prepareSvg('<html></html>'), /not SVG/);
  assert.throws(() => prepareSvg(''), /empty/);
});

test('light and particle layers get defaults sized to the video and accept their kinds', () => {
  let { doc, layer } = addEffectLayer(base(), { kind: 'rays', color: '#fff', props: { rayCount: 20.4, y: 200 } }, 'light');
  assert.equal(layer.type, 'light');
  assert.equal(layer.props.lightKind, 'rays');
  assert.equal(layer.props.color, '#ffffff');
  assert.equal(layer.props.rayCount, 20);
  assert.equal(layer.props.y, 200);
  assert.equal(layer.props.blend, 'lighter');
  ({ doc, layer } = addEffectLayer(doc, { kind: 'vignette' }, 'light'));
  assert.equal(layer.name, 'Vignette');
  assert.ok(layer.props.width > 1280 && layer.props.blend === 'source-over');
  ({ doc, layer } = addEffectLayer(doc, { kind: 'snow', props: { count: 9999, particleSize: 3 } }, 'particles'));
  assert.equal(layer.props.count, 500, 'clamped');
  assert.equal(layer.props.width, 1280);
  assert.equal(doc.layers.length, 3);
  assert.throws(() => addEffectLayer(doc, { kind: 'lasers' }, 'light'), /kind must be one of glow/);
  assert.throws(() => addEffectLayer(doc, { kind: 'rays', props: { lightKind: 'nope' } }, 'light'), /lightKind must be/);
  assert.throws(() => addEffectLayer(doc, { kind: 'snow', props: { color: 'red' } }, 'particles'), /colour like/);
  for (const kind of Object.keys(lightKinds)) assert.ok(lightKinds[kind].make({ width: 1080, height: 1920 }).props.width > 0);
});

test('set_effects applies styles and values, validates them and can clear', () => {
  let { doc } = addShapeLayer(base(), { type: 'text', name: 'Title', props: { color: '#ff00aa' } });
  ({ doc } = effectsCommand(doc, { layer: 'Title', style: 'neon' }));
  let title = findLayer(doc, 'Title');
  assert.deepEqual([title.props.glow, title.props.glowColor], [22, '#ff00aa']);
  assert.equal(title.props.color, lighten('#ff00aa', 0.75), 'neon text gets a bright core');
  assert.equal(lighten('#000000', 0.5), '#808080');
  assert.equal(lighten('#ff0000', 1), '#ffffff');
  ({ doc } = effectsCommand(doc, { layer: 'Title', style: 'outline', color: '#fff', strokeWidth: 3 }));
  title = findLayer(doc, 'Title');
  assert.deepEqual([title.props.strokeWidth, title.props.strokeColor], [3, '#ffffff']);
  ({ doc } = effectsCommand(doc, { layer: 'Title', gradientFrom: '#ffcc00', gradientTo: '#ff3366', gradientAngle: 0 }));
  title = findLayer(doc, 'Title');
  assert.deepEqual([title.props.color, title.props.fillTo, title.props.gradientAngle], ['#ffcc00', '#ff3366', 0]);
  ({ doc } = effectsCommand(doc, { layer: 'Title', gradientTo: 'none' }));
  assert.equal(findLayer(doc, 'Title').props.fillTo, '');
  assert.throws(() => effectsCommand(doc, { layer: 'Title', glow: 'big' }), /must be a number/);
  assert.throws(() => effectsCommand(doc, { layer: 'Title', style: 'sparkly' }), /Unknown style/);
  assert.throws(() => effectsCommand(doc, { layer: 'Title' }), /Give a style/);
  assert.throws(() => effectsCommand(doc, { layer: 'Title', gradientFrom: '#fff' }), /gradientTo/);
  assert.equal(effectsCommand(doc, { layer: 'Title', glow: 999 }).layer.props.glow, 200, 'clamped');

  ({ doc } = effectsCommand(doc, { layer: 'Title', clear: true }));
  title = findLayer(doc, 'Title');
  assert.equal(title.props.glow, undefined);
  assert.equal(title.props.strokeWidth, undefined);
  assert.equal(title.props.color, '#ffcc00', 'the layer keeps its own properties');
  assert.equal(effectsCommand(doc, { layer: 'Title', clear: true }).applied, 'cleared');

  const lamp = addEffectLayer(doc, { name: 'Lamp' }, 'light').doc;
  assert.throws(() => effectsCommand(lamp, { layer: 'Lamp', gradientTo: '#000000' }), /Gradients work on/);
  assert.equal(effectsCommand(lamp, { layer: 'Lamp', glow: 12 }).layer.props.glow, 12, 'other effects work on lights');
});

test('effects can be keyframed, and constant values replace animation', () => {
  assert.ok(animatableProps({ type: 'text' }).includes('glow'));
  assert.ok(animatableProps({ type: 'image' }).includes('hue'));
  assert.ok(animatableProps({ type: 'light' }).includes('intensity'));
  assert.ok(!animatableProps({ type: 'particles' }).includes('intensity'));
  assert.equal(propInfo.glow.max, 200);
  const layer = createLayer('light', { width: 1920, height: 1080, duration: 5000 });
  assert.equal(layer.props.lightKind, 'glow');
  assert.equal(createLayer('particles', { width: 1920, height: 1080, duration: 5000 }).props.particleKind, 'sparkles');
});

test('the editor reference documents every layer type and effect', () => {
  const reference = editorReference();
  assert.deepEqual(Object.keys(reference.defaults).sort(), Object.keys(layerTypes).sort());
  assert.deepEqual(Object.keys(reference.lightKinds), ['glow', 'rays', 'flare', 'spotlight', 'vignette']);
  assert.deepEqual(Object.keys(reference.particleKinds), ['sparkles', 'snow', 'bokeh', 'embers', 'confetti']);
  assert.ok(reference.effects.styles.neon);
  assert.match(reference.svg, /viewBox/);
  assert.ok(reference.properties.glow.max);
});

test('layers with effects are described with their effect values', () => {
  let { doc } = addEffectLayer(base(), { kind: 'flare' }, 'light');
  ({ doc } = updateLayerCommand(doc, { layer: 'Lens flare', props: { intensity: 50, softness: 90 } }));
  const described = describeDocument(doc).layers[0];
  assert.equal(described.type, 'light');
  assert.equal(described.props.lightKind, 'flare');
  assert.equal(described.props.intensity, 50);
  assert.ok(new CommandError('x') instanceof Error);
});
