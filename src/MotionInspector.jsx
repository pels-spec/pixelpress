import React, { useState } from 'react';
import {
  ArrowDown, ArrowUp, Circle, Copy, Diamond, Film, FolderOpen, Gauge, ImagePlus, Maximize, Minimize, Pipette, Sparkle, Sparkles, Square, Sun, Trash2, Type, X,
} from 'lucide-react';
import {
  animatableProps, blendModes, compositionSizes, easings, isMedia, keyAt, layerTypes, layerValues, loopModes, mediaLength,
  outputDuration, presets, propInfo, speedChoices, sortKeys, transformProps,
} from './motion.js';
import { effectDefaults, lightKinds, particleKinds } from './motion-effects.js';
import { keyModes } from './motion-key.js';
import { fontFamilies } from './motion-render.js';
import { dragPointer, formatMs, gesture, round } from './motion-ui.js';

export const typeIcons = { image: ImagePlus, video: Film, text: Type, rect: Square, ellipse: Circle, light: Sun, particles: Sparkle };

export function NumField({ label, value, onChange, step = 1, min, max, unit, keyState, onKey, title }) {
  const [draft, setDraft] = useState(null);
  const clamp = (n) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
  const scrub = (event) => {
    const start = Number(value) || 0;
    const key = gesture();
    dragPointer(event, (dx, dy, e) => onChange(clamp(round(start + Math.round(dx / 2) * step * (e.shiftKey ? 10 : 1))), key));
  };
  return <div className={`mf-field ${keyState === 'on' ? 'is-key' : keyState === 'animated' ? 'is-animated' : ''}`}>
    <span className="mf-scrub" onPointerDown={scrub} title={title ?? `Drag to change ${label.toLowerCase()}`}>{label}</span>
    <input type="number" aria-label={label} step={step} min={min} max={max} value={draft ?? round(Number(value) || 0)}
      onChange={(event) => {
        setDraft(event.target.value);
        const number = Number(event.target.value);
        if (event.target.value !== '' && Number.isFinite(number)) onChange(clamp(number), `type-${label}`);
      }}
      onBlur={() => setDraft(null)} />
    {unit && <span className="mf-unit">{unit}</span>}
    {onKey && <button type="button" className={`mf-key ${keyState ?? ''}`} onClick={onKey}
      title={keyState === 'on' ? 'Remove keyframe at playhead' : 'Add keyframe at playhead'}
      aria-label={`${keyState === 'on' ? 'Remove' : 'Add'} ${label} keyframe`} aria-pressed={keyState === 'on'}>
      <Diamond size={12} fill={keyState === 'on' ? 'currentColor' : 'none'} />
    </button>}
  </div>;
}

export function EaseCurve({ name, size = 28 }) {
  const fn = easings[name]?.fn ?? easings.linear.fn;
  const points = Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    return `${2 + t * (size - 4)},${size * 0.8 - fn(t) * size * 0.6}`;
  }).join(' ');
  return <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" className="ease-curve">
    <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
  </svg>;
}

function Section({ title, children, aside }) {
  return <section className="mi-section">
    <h3>{title}{aside}</h3>
    {children}
  </section>;
}

function ColorField({ label, value, onChange }) {
  return <label className="mi-color">{label}<span><input type="color" value={value} onChange={(event) => onChange(event.target.value)} /><code>{value}</code></span></label>;
}

function ZonePanel({ doc, zone, update, onClose }) {
  const index = doc.zones.indexOf(zone);
  const previousEnd = doc.zones[index - 1]?.end ?? 0;
  const nextStart = doc.zones[index + 1]?.start ?? doc.comp.duration;
  const change = (patch, key) => update((current) => ({
    ...current, zones: current.zones.map((item) => item.id === zone.id ? { ...item, ...patch } : item),
  }), key);
  const length = zone.end - zone.start;
  return <div className="motion-inspector">
    <header className="mi-header"><Gauge size={17} /><h2>Speed section</h2><button className="icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
    <Section title="Playback speed">
      <div className="mi-chips">
        {speedChoices.map((speed) => <button key={speed} aria-pressed={zone.speed === speed} onClick={() => change({ speed })}>{speed}×</button>)}
      </div>
      <label className="editor-label">Custom speed <strong>{zone.speed}×</strong>
        <input className="range" type="range" min="0.1" max="4" step="0.05" value={zone.speed}
          style={{ '--range-progress': `${(zone.speed - 0.1) / 3.9 * 100}%` }}
          onChange={(event) => change({ speed: Number(event.target.value) }, `speed-${zone.id}`)} />
      </label>
      <p className="editor-help">This {formatMs(length)} section plays in {formatMs(length / zone.speed)}. {zone.speed < 1 ? 'Everything inside it moves in slow motion.' : 'Everything inside it moves faster.'}</p>
    </Section>
    <Section title="Range">
      <div className="mi-grid">
        <NumField label="Start" unit="ms" step={10} min={previousEnd} max={zone.end - 10} value={zone.start} onChange={(start, key) => change({ start }, key)} />
        <NumField label="End" unit="ms" step={10} min={zone.start + 10} max={nextStart} value={zone.end} onChange={(end, key) => change({ end }, key)} />
      </div>
    </Section>
    <button className="secondary-button full" onClick={() => { update((current) => ({ ...current, zones: current.zones.filter((item) => item.id !== zone.id) })); onClose(); }}>
      <Trash2 size={15} /> Remove speed section
    </button>
  </div>;
}

function KeyPanel({ layer, selectionKey, updateLayer, setSelection }) {
  const track = layer.tracks[selectionKey.prop];
  const key = track?.keys.find((item) => item.id === selectionKey.id);
  if (!key) return null;
  const info = propInfo[selectionKey.prop];
  const isLast = track.keys[track.keys.length - 1] === key;
  const changeKey = (patch, gestureKey) => updateLayer(layer.id, (current) => {
    const currentTrack = current.tracks[selectionKey.prop];
    const keys = sortKeys(currentTrack.keys.map((item) => item.id === key.id ? { ...item, ...patch } : item));
    return { ...current, tracks: { ...current.tracks, [selectionKey.prop]: { ...currentTrack, keys } } };
  }, gestureKey);
  const changeTrack = (patch) => updateLayer(layer.id, (current) => ({
    ...current, tracks: { ...current.tracks, [selectionKey.prop]: { ...current.tracks[selectionKey.prop], ...patch } },
  }));
  return <Section title={`Keyframe · ${info.label}`} aside={<button className="icon-button" aria-label="Deselect keyframe" onClick={() => setSelection((current) => ({ ...current, key: null }))}><X size={15} /></button>}>
    <div className="mi-grid">
      <NumField label="Time" unit="ms" step={10} min={0} value={key.t} onChange={(t, g) => changeKey({ t: Math.round(t) }, g)} />
      <NumField label="Value" unit={info.unit} step={info.step} min={info.min} max={info.max} value={key.v} onChange={(v, g) => changeKey({ v }, g)} />
    </div>
    <label className="editor-label">{isLast ? 'Easing (used when the track loops)' : 'Easing to the next keyframe'}
      <div className="mi-ease-list" role="radiogroup">
        {Object.entries(easings).map(([name, { label }]) => <button key={name} role="radio" aria-checked={key.ease === name} title={label} onClick={() => changeKey({ ease: name })}>
          <EaseCurve name={name} /><span>{label}</span>
        </button>)}
      </div>
    </label>
    <div className="mi-grid">
      <label className="editor-label">Loop this track
        <select value={track.loop ?? 'none'} onChange={(event) => changeTrack({ loop: event.target.value })}>
          {Object.entries(loopModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {track.loop && track.loop !== 'none' && <NumField label="Plays" title="Total plays. 0 repeats until the layer ends." min={0} step={1} value={track.repeat ?? 0} onChange={(repeat) => changeTrack({ repeat: Math.round(repeat) })} />}
    </div>
    {track.loop && track.loop !== 'none' && <p className="editor-help">{track.repeat > 0 ? `Plays ${track.repeat} times, then holds.` : 'Repeats until the layer ends.'} Faded diamonds on the timeline show the repeats.</p>}
  </Section>;
}

function CompositionPanel({ doc, changeComp, onExample }) {
  const { comp } = doc;
  const sizeKey = `${comp.width}x${comp.height}`;
  const total = outputDuration(comp.duration, doc.zones);
  return <div className="motion-inspector">
    <header className="mi-header"><Sparkles size={17} /><h2>Composition</h2></header>
    <Section title="Video">
      <label className="editor-label">Name<input className="mi-text" value={comp.name ?? ''} placeholder="Untitled video" onChange={(event) => changeComp({ name: event.target.value }, 'comp-name')} /></label>
    </Section>
    <Section title="Frame">
      <label className="editor-label">Size
        <select value={compositionSizes[sizeKey] ? sizeKey : 'custom'} onChange={(event) => {
          if (event.target.value === 'custom') return;
          const [width, height] = event.target.value.split('x').map(Number);
          changeComp({ width, height });
        }}>
          {Object.entries(compositionSizes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          <option value="custom">Custom</option>
        </select>
      </label>
      <div className="mi-grid">
        <NumField label="W" unit="px" min={16} max={3840} value={comp.width} onChange={(width, key) => changeComp({ width: Math.round(width) }, key)} />
        <NumField label="H" unit="px" min={16} max={3840} value={comp.height} onChange={(height, key) => changeComp({ height: Math.round(height) }, key)} />
      </div>
      <label className="aspect-option"><input type="checkbox" checked={Boolean(comp.transparent)} onChange={(event) => changeComp({ transparent: event.target.checked })} /> Transparent background</label>
      <ColorField label={comp.transparent ? 'Color for MP4' : 'Background'} value={comp.background} onChange={(background) => changeComp({ background }, 'background')} />
      {comp.transparent && <p className="editor-help">Saved to the Library as WebM to keep the transparency. You can also download MOV, WebP or GIF with transparency.</p>}
    </Section>
    <Section title="Time">
      <div className="mi-grid">
        <NumField label="Length" unit="ms" step={100} min={200} max={120000} value={comp.duration} onChange={(duration, key) => changeComp({ duration: Math.round(duration) }, key)} />
        <label className="editor-label">Frame rate
          <select value={comp.fps} onChange={(event) => changeComp({ fps: Number(event.target.value) })}>
            {[24, 25, 30, 50, 60].map((fps) => <option key={fps} value={fps}>{fps} FPS</option>)}
          </select>
        </label>
      </div>
      {doc.zones.length > 0 && <p className="editor-help">Speed sections change the video length to {formatMs(total)}.</p>}
    </Section>
    <Section title="Tips">
      <ul className="mi-tips">
        <li>Select a layer, then click ◇ next to a property to keyframe it at the playhead.</li>
        <li>Move the playhead and change the value: a new keyframe is added automatically.</li>
        <li>Click the curve between two keyframes to pick its easing.</li>
        <li>Use <b>⟳</b> on a track to repeat or ping-pong it.</li>
        <li>Drag across the <b>Speed</b> lane to add a slow-motion section.</li>
        <li>For green screen, select a video or image and set <b>Remove color</b>. Use <b>Pick</b> to sample the background.</li>
        <li><kbd>Space</kbd> play · <kbd>,</kbd> <kbd>.</kbd> step frames · <kbd>Del</kbd> delete · <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo</li>
      </ul>
      <button className="secondary-button full" onClick={onExample}><Sparkles size={15} /> Replace with the example</button>
    </Section>
  </div>;
}

function MediaPanel({ doc, layer, asset, values, setProps, updateLayer, onReplace }) {
  const animated = asset?.kind === 'gif' || asset?.kind === 'video';
  const frame = (mode) => {
    const { width, height } = doc.comp;
    const ratio = mode === 'fill' ? Math.max(width / asset.width, height / asset.height) : Math.min(width / asset.width, height / asset.height);
    setProps(layer.id, { width: Math.round(asset.width * ratio), height: Math.round(asset.height * ratio), x: Math.round(width / 2), y: Math.round(height / 2), scale: 100, rotation: 0 });
  };
  return <Section title={asset?.kind === 'video' ? 'Video' : asset?.kind === 'gif' ? 'GIF' : 'Image'}>
    <p className="editor-help mi-asset">{asset ? `${asset.name} · ${asset.width} × ${asset.height}${animated ? ` · ${formatMs(asset.duration)}` : ''}` : 'Media missing — replace it to show this layer.'}</p>
    {asset && <div className="mi-grid mi-buttons">
      <button className="secondary-button" onClick={() => frame('fit')} title="Show the whole picture inside the frame"><Minimize size={15} /> Fit frame</button>
      <button className="secondary-button" onClick={() => frame('fill')} title="Cover the whole frame, cropping the edges"><Maximize size={15} /> Fill frame</button>
    </div>}
    {animated && <>
      <div className="mi-grid">
        <NumField label="Trim" unit="ms" step={10} min={0} max={Math.max(0, asset.duration - 10)} value={values.trim ?? 0}
          title="Where in the source this layer starts playing" onChange={(trim, key) => setProps(layer.id, { trim: Math.round(trim) }, key)} />
        <NumField label="Speed" unit="×" step={0.05} min={0.1} max={8} value={values.rate ?? 1}
          title="Playback speed of the source" onChange={(rate, key) => setProps(layer.id, { rate }, key)} />
      </div>
      <label className="aspect-option"><input type="checkbox" checked={Boolean(values.loopMedia)} onChange={(event) => setProps(layer.id, { loopMedia: event.target.checked })} /> Loop the {asset.kind === 'gif' ? 'GIF' : 'video'} until the layer ends</label>
      {!values.loopMedia && <button className="text-button mi-link" onClick={() => updateLayer(layer.id, (current) => ({
        ...current, end: Math.min(doc.comp.duration, Math.round(current.start + mediaLength(current, asset.duration))),
      }))}>Match layer length to the {asset.kind === 'gif' ? 'GIF' : 'video'} ({formatMs(mediaLength(layer, asset.duration))})</button>}
    </>}
    <button className="secondary-button full" onClick={onReplace}><FolderOpen size={15} /> Replace media</button>
  </Section>;
}

// A number field for a property that is not animated, read from the layer's values or the effect defaults.
function PlainField({ layer, values, setProps, prop, label, fallback = 0 }) {
  const info = propInfo[prop];
  return <NumField label={label ?? info.label} unit={info.unit} step={info.step} min={info.min} max={info.max}
    value={values[prop] ?? effectDefaults[prop] ?? fallback} onChange={(value, key) => setProps(layer.id, { [prop]: value }, key)} />;
}

// Settings of a light layer.
function LightPanel({ layer, values, setProps, field }) {
  const kind = values.lightKind ?? 'glow';
  const dims = kind === 'spotlight' || kind === 'vignette';
  const plain = (prop, label) => <PlainField layer={layer} values={values} setProps={setProps} prop={prop} label={label} />;
  return <Section title="Light">
    <label className="editor-label">Kind
      <select value={kind} onChange={(event) => setProps(layer.id, { lightKind: event.target.value })}>
        {Object.entries(lightKinds).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    <ColorField label={dims ? 'Shade color' : 'Color'} value={values.color ?? '#ffd36e'} onChange={(color) => setProps(layer.id, { color }, `color-${layer.id}`)} />
    <div className="mi-grid">
      {field('intensity', dims ? 'Darkness' : 'Intensity')}
      {plain('softness')}
      {kind === 'rays' && plain('rayCount')}
      {kind === 'rays' && plain('seed')}
    </div>
    <p className="editor-help">{dims ? 'Darkens everything outside the lit area. Use W and H below to size it.' : 'Adds light to what is behind it. Screen or Add blend gives the brightest result.'}</p>
  </Section>;
}

// Settings of a particle layer.
function ParticlePanel({ layer, values, setProps }) {
  const kind = values.particleKind ?? 'sparkles';
  const plain = (prop, label) => <PlainField layer={layer} values={values} setProps={setProps} prop={prop} label={label} />;
  return <Section title="Particles">
    <label className="editor-label">Kind
      <select value={kind} onChange={(event) => setProps(layer.id, { particleKind: event.target.value })}>
        {Object.entries(particleKinds).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {kind !== 'confetti' && <ColorField label="Color" value={values.color ?? '#ffffff'} onChange={(color) => setProps(layer.id, { color }, `color-${layer.id}`)} />}
    <div className="mi-grid">
      {plain('count')}
      {plain('particleSize')}
      {plain('speed')}
      {plain('seed')}
    </div>
    <p className="editor-help">Particles fill the layer's W × H area. Change Seed for a different random layout.</p>
  </Section>;
}

// Glow, shadow, outline, gradient and color adjustments.
function EffectsPanel({ layer, values, setProps, field }) {
  const filled = layer.type === 'text' || layer.type === 'rect' || layer.type === 'ellipse';
  const get = (prop) => values[prop] ?? effectDefaults[prop];
  const plain = (prop, label) => <PlainField layer={layer} values={values} setProps={setProps} prop={prop} label={label} />;
  const color = (prop, label) => <ColorField label={label} value={get(prop)} onChange={(value) => setProps(layer.id, { [prop]: value }, `${prop}-${layer.id}`)} />;
  const baseProp = layer.type === 'text' ? 'color' : 'fill';
  return <Section title="Effects">
    <div className="mi-sub">Glow</div>
    <div className="mi-grid">{field('glow', 'Radius')}{plain('glowIntensity')}</div>
    {get('glow') > 0 && color('glowColor', 'Glow color')}
    <div className="mi-sub">Shadow</div>
    <div className="mi-grid">{plain('shadowBlur')}{plain('shadowOpacity')}{plain('shadowX')}{plain('shadowY')}</div>
    {(get('shadowBlur') > 0 || get('shadowX') !== 0 || get('shadowY') !== 0) && color('shadowColor', 'Shadow color')}
    {filled && <>
      <div className="mi-sub">Outline</div>
      <div className="mi-grid">{field('strokeWidth', 'Width')}</div>
      {get('strokeWidth') > 0 && color('strokeColor', 'Outline color')}
      <div className="mi-sub">Gradient</div>
      {get('fillTo')
        ? <>
          {color('fillTo', 'To color')}
          <div className="mi-grid">{plain('gradientAngle')}</div>
          <button className="secondary-button full" onClick={() => setProps(layer.id, { fillTo: '' })}>Remove gradient</button>
        </>
        : <button className="secondary-button full" onClick={() => setProps(layer.id, { fillTo: values[baseProp] === '#ffffff' ? '#7df9ff' : '#ffffff' })}>
          Add a gradient from the {layer.type === 'text' ? 'text' : 'fill'} color
        </button>}
    </>}
    {isMedia(layer) && <>
      <div className="mi-sub">Adjust</div>
      <div className="mi-grid">{field('brightness')}{field('contrast')}{field('saturation')}{field('hue')}</div>
    </>}
  </Section>;
}

function ColorKeyPanel({ layer, values, setProps, picking, setPicking }) {
  const mode = values.key ?? 'none';
  const change = (patch, key) => setProps(layer.id, patch, key);
  return <Section title="Remove color">
    <label className="editor-label">Key
      <select value={mode} onChange={(event) => change({ key: event.target.value })}>
        {Object.entries(keyModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {mode === 'color' && <div className="mi-key-color">
      <ColorField label="Color" value={values.keyColor ?? '#00ff00'} onChange={(keyColor) => change({ keyColor }, `key-color-${layer.id}`)} />
      <button className={`secondary-button ${picking === layer.id ? 'active' : ''}`} aria-pressed={picking === layer.id}
        onClick={() => setPicking(picking === layer.id ? null : layer.id)} title="Pick the color from the canvas"><Pipette size={15} /> {picking === layer.id ? 'Click canvas…' : 'Pick'}</button>
    </div>}
    {mode === 'color' && <div className="mi-chips mi-swatches">
      {[['#00ff00', 'Green screen'], ['#0047bb', 'Blue screen'], ['#000000', 'Black'], ['#ffffff', 'White']].map(([color, label]) =>
        <button key={color} onClick={() => change({ keyColor: color })} title={label}><span style={{ background: color }} />{label}</button>)}
    </div>}
    {mode !== 'none' && <>
      <div className="mi-grid">
        <NumField label="Range" unit="%" min={0} max={100} value={values.keyTolerance ?? 30} title="How far from the color pixels are removed" onChange={(keyTolerance, key) => change({ keyTolerance }, key)} />
        <NumField label="Soften" unit="%" min={0} max={100} value={values.keySoftness ?? 20} title="Width of the soft edge" onChange={(keySoftness, key) => change({ keySoftness }, key)} />
        {mode === 'color' && <NumField label="Spill" unit="%" min={0} max={100} value={values.keySpill ?? 50} title="Removes the key color reflected on edges" onChange={(keySpill, key) => change({ keySpill }, key)} />}
      </div>
      <p className="editor-help">{mode === 'color' ? 'Raise Range until the background disappears, then Soften to smooth the edges. Spill removes colored fringes.' : mode === 'dark' ? 'Good for fire, smoke, light leaks and other effects shot on black.' : 'Good for ink, line art and scans on white paper.'}</p>
    </>}
  </Section>;
}

export default function MotionInspector({
  doc, time, selection, setSelection, layer, assets, setProps, updateLayer, update, toggleKey, applyPreset, changeComp,
  onDuplicate, onRemove, onReorder, onReplaceImage, onExample, picking, setPicking,
}) {
  const zone = doc.zones.find((item) => item.id === selection.zoneId);
  if (zone) return <ZonePanel doc={doc} zone={zone} update={update} onClose={() => setSelection((current) => ({ ...current, zoneId: null }))} />;
  if (!layer) return <CompositionPanel doc={doc} changeComp={changeComp} onExample={onExample} />;

  const values = layerValues(layer, time);
  const index = doc.layers.indexOf(layer);
  const props = animatableProps(layer);
  const Icon = typeIcons[layer.type];
  const keyState = (prop) => keyAt(layer.tracks[prop], time) ? 'on' : layer.tracks[prop]?.keys.length ? 'animated' : 'off';
  const field = (prop, label) => {
    const info = propInfo[prop];
    return <NumField key={prop} label={label ?? info.label} unit={info.unit} step={info.step} min={info.min} max={info.max}
      value={values[prop]} onChange={(value, key) => setProps(layer.id, { [prop]: value }, key)}
      keyState={keyState(prop)} onKey={() => toggleKey(layer.id, prop)} />;
  };
  const selectionKey = selection.key?.layerId === layer.id ? selection.key : null;

  return <div className="motion-inspector">
    <header className="mi-header">
      <Icon size={17} />
      <input className="mi-name" aria-label="Layer name" value={layer.name} onChange={(event) => updateLayer(layer.id, (current) => ({ ...current, name: event.target.value }), `name-${layer.id}`)} />
      <button className="icon-button" aria-label="Deselect layer" title="Show composition settings" onClick={() => setSelection({ layerId: null, key: null, zoneId: null })}><X size={16} /></button>
    </header>
    {layer.locked && <p className="editor-help">This layer is locked. Unlock it in the timeline to edit it.</p>}
    <fieldset disabled={layer.locked} className="mi-fieldset">
      {selectionKey && <KeyPanel layer={layer} selectionKey={selectionKey} updateLayer={updateLayer} setSelection={setSelection} />}

      {layer.type === 'text' && <Section title="Text">
        <label className="editor-label">Content<textarea rows={2} value={values.text} onChange={(event) => setProps(layer.id, { text: event.target.value }, `text-${layer.id}`)} /></label>
        <div className="mi-grid">
          <label className="editor-label">Font
            <select value={values.fontFamily} onChange={(event) => setProps(layer.id, { fontFamily: event.target.value })}>
              {Object.entries(fontFamilies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="editor-label">Weight
            <select value={values.fontWeight} onChange={(event) => setProps(layer.id, { fontWeight: Number(event.target.value) })}>
              {[400, 600, 700, 900].map((weight) => <option key={weight} value={weight}>{weight}</option>)}
            </select>
          </label>
        </div>
        <ColorField label="Color" value={values.color} onChange={(color) => setProps(layer.id, { color }, `color-${layer.id}`)} />
      </Section>}
      {(layer.type === 'rect' || layer.type === 'ellipse') && <Section title="Fill">
        <ColorField label="Color" value={values.fill} onChange={(fill) => setProps(layer.id, { fill }, `fill-${layer.id}`)} />
      </Section>}
      {isMedia(layer) && <MediaPanel doc={doc} layer={layer} asset={assets[layer.assetId]} values={values} setProps={setProps} updateLayer={updateLayer} onReplace={onReplaceImage} />}
      {isMedia(layer) && <ColorKeyPanel layer={layer} values={values} setProps={setProps} picking={picking} setPicking={setPicking} />}

      {layer.type === 'light' && <LightPanel layer={layer} values={values} setProps={setProps} field={field} />}
      {layer.type === 'particles' && <ParticlePanel layer={layer} values={values} setProps={setProps} />}

      <Section title="Transform">
        <div className="mi-grid">
          {props.filter((prop) => transformProps.includes(prop)).map((prop) => field(prop, { x: 'X', y: 'Y', width: 'W', height: 'H' }[prop]))}
          {props.includes('fontSize') && field('fontSize', 'Size')}
          {props.includes('radius') && field('radius', 'Radius')}
        </div>
      </Section>

      {layer.type !== 'light' && layer.type !== 'particles' && <EffectsPanel layer={layer} values={values} setProps={setProps} field={field} />}

      <Section title="Blend">
        <label className="editor-label">Mode
          <select value={values.blend ?? 'source-over'} onChange={(event) => setProps(layer.id, { blend: event.target.value })}>
            {Object.entries(blendModes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <p className="editor-help">Screen or Add drops dark backgrounds; Multiply drops white ones.</p>
      </Section>

      <Section title="Animate">
        <p className="editor-help">Adds keyframes starting at the playhead ({formatMs(time)}).</p>
        <div className="mi-chips">
          {Object.entries(presets).map(([name, { label }]) => <button key={name} onClick={() => applyPreset(name)}>{label}</button>)}
        </div>
      </Section>

      <Section title="Layer timing">
        <div className="mi-grid">
          <NumField label="In" unit="ms" step={10} min={0} max={layer.end - 10} value={layer.start} onChange={(start, key) => updateLayer(layer.id, (current) => ({ ...current, start: Math.round(start) }), key)} />
          <NumField label="Out" unit="ms" step={10} min={layer.start + 10} max={doc.comp.duration} value={layer.end} onChange={(end, key) => updateLayer(layer.id, (current) => ({ ...current, end: Math.round(end) }), key)} />
        </div>
      </Section>
    </fieldset>

    <Section title="Arrange">
      <div className="editor-actions">
        <button className="icon-button" title="Bring forward" aria-label="Bring forward" disabled={index <= 0} onClick={() => onReorder(layer.id, index - 1)}><ArrowUp size={16} /></button>
        <button className="icon-button" title="Send backward" aria-label="Send backward" disabled={index >= doc.layers.length - 1} onClick={() => onReorder(layer.id, index + 2)}><ArrowDown size={16} /></button>
        <button className="icon-button" title="Duplicate (Ctrl+D)" aria-label="Duplicate layer" onClick={() => onDuplicate(layer.id)}><Copy size={16} /></button>
        <button className="icon-button" title="Delete layer" aria-label="Delete layer" onClick={() => onRemove(layer.id)}><Trash2 size={16} /></button>
        <span className="editor-help mi-type">{layerTypes[layer.type]}</span>
      </div>
    </Section>
  </div>;
}
