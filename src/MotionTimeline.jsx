import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight, ChevronDown, ChevronLeft, ChevronRight, CircleDot, Diamond, Eye, EyeOff, Gauge, Lock, LockOpen,
  Maximize2, Pause, Play, Plus, Repeat, SkipBack, ZoomIn, ZoomOut,
} from 'lucide-react';
import {
  animatableProps, easings, keyAt, layerValues, loopGhosts, loopModes, propInfo, shiftLayer, sortKeys, trackEnd,
  trackValue, upsertKey, uid,
} from './motion.js';
import { dragPointer, formatMs, gesture, round } from './motion-ui.js';
import { EaseCurve, typeIcons } from './MotionInspector.jsx';

const LABEL = 268;
const PAD = 24;
const tickSteps = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000];

function Ruler({ duration, zoom, onScrub }) {
  const step = tickSteps.find((value) => value * zoom >= 64) ?? 20000;
  const ticks = useMemo(() => {
    const result = [];
    for (let t = 0; t <= duration + 0.5; t += step / 5) result.push(Math.round(t));
    return result;
  }, [duration, step]);
  return <div className="mt-ruler" onPointerDown={onScrub}>
    {ticks.map((t) => <span key={t} className={t % step === 0 ? 'major' : ''} style={{ left: t * zoom }}>
      {t % step === 0 && <b>{step >= 1000 ? `${t / 1000}s` : t}</b>}
    </span>)}
  </div>;
}

function EaseMenu({ menu, onPick, onClose }) {
  useEffect(() => {
    const close = (event) => { if (!event.target.closest?.('.mt-ease-menu')) onClose(); };
    const escape = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', escape); };
  }, [onClose]);
  const left = Math.min(menu.x, window.innerWidth - 220);
  const top = Math.min(menu.y, window.innerHeight - 330);
  return <div className="mt-ease-menu" role="menu" style={{ left, top }}>
    <p>Easing</p>
    {Object.entries(easings).map(([name, { label }]) => <button key={name} role="menuitemradio" aria-checked={menu.ease === name} onClick={() => onPick(name)}>
      <EaseCurve name={name} size={24} /> {label}
    </button>)}
  </div>;
}

export default function MotionTimeline({
  doc, time, setTime, playing, onTogglePlay, loopPlayback, setLoopPlayback, autoKey, setAutoKey,
  selection, setSelection, expanded, onToggleExpand, update, updateLayer, toggleKey, onReorder, changeComp,
  zoom, setZoom, total,
}) {
  const { comp, layers, zones } = doc;
  const scrollRef = useRef(null);
  const [menu, setMenu] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const width = comp.duration * zoom + PAD;
  const frame = 1000 / comp.fps;

  const zoomTo = (next) => setZoom(Math.min(3, Math.max(0.02, next)));
  const fit = () => {
    const available = (scrollRef.current?.clientWidth ?? 800) - LABEL - PAD - 8;
    zoomTo(available / comp.duration);
  };

  useEffect(() => {
    const element = scrollRef.current;
    const wheel = (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom((current) => Math.min(3, Math.max(0.02, current * (event.deltaY < 0 ? 1.15 : 1 / 1.15))));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, [setZoom]);

  // Keep the playhead in view while playing.
  useEffect(() => {
    const element = scrollRef.current;
    if (!playing || !element) return;
    const x = LABEL + time * zoom;
    if (x > element.scrollLeft + element.clientWidth - 40 || x < element.scrollLeft + LABEL) {
      element.scrollLeft = Math.max(0, x - LABEL - 40);
    }
  }, [playing, time, zoom]);

  const laneTime = (event) => {
    const lane = event.currentTarget.closest('.mt-lane') ?? scrollRef.current.querySelector('.mt-lane');
    return Math.max(0, Math.min(comp.duration, (event.clientX - lane.getBoundingClientRect().left) / zoom));
  };

  const snapTimes = (exclude) => {
    const times = [0, comp.duration, Math.round(time)];
    for (const layer of layers) {
      times.push(layer.start, layer.end);
      for (const track of Object.values(layer.tracks)) for (const key of track.keys) if (key.id !== exclude) times.push(key.t);
    }
    for (const zone of zones) times.push(zone.start, zone.end);
    return times;
  };
  const snap = (t, event, exclude) => {
    if (event?.altKey) return Math.round(t);
    const threshold = 7 / zoom;
    let best = null;
    for (const candidate of snapTimes(exclude)) {
      if (Math.abs(candidate - t) <= threshold && (best === null || Math.abs(candidate - t) < Math.abs(best - t))) best = candidate;
    }
    if (best !== null) return best;
    const grid = zoom >= 1 ? 5 : zoom >= 0.3 ? 10 : 50;
    return Math.round(t / grid) * grid;
  };

  const scrub = (event) => {
    if (event.button !== 0) return;
    const lane = event.currentTarget.closest('.mt-lane') ?? event.currentTarget;
    const left = lane.getBoundingClientRect().left;
    const at = (e) => Math.max(0, Math.min(comp.duration, (e.clientX - left) / zoom));
    setTime(at(event));
    dragPointer(event, (dx, dy, e) => setTime(e.shiftKey ? at(e) : snap(at(e), { altKey: true })));
  };

  // ------------------------------------------------------------ speed lane
  const zoneBounds = (id, around) => {
    const others = zones.filter((zone) => zone.id !== id);
    const before = others.filter((zone) => zone.end <= around).reduce((max, zone) => Math.max(max, zone.end), 0);
    const after = others.filter((zone) => zone.start >= around).reduce((min, zone) => Math.min(min, zone.start), comp.duration);
    return [before, after];
  };
  const setZone = (id, patch, key) => update((current) => ({
    ...current, zones: current.zones.map((zone) => zone.id === id ? { ...zone, ...patch } : zone),
  }), key);

  const createZone = (event) => {
    if (event.button !== 0 || event.target !== event.currentTarget) return;
    const start = snap(laneTime(event), event);
    if (zones.some((zone) => start >= zone.start && start <= zone.end)) return;
    const [min, max] = zoneBounds(null, start);
    const id = uid();
    const key = gesture();
    update((current) => ({ ...current, zones: [...current.zones, { id, start, end: start, speed: 0.5 }].sort((a, b) => a.start - b.start) }), key);
    const left = event.currentTarget.getBoundingClientRect().left;
    dragPointer(event, (dx, dy, e) => {
      const at = Math.max(min, Math.min(max, snap((e.clientX - left) / zoom, e)));
      setZone(id, { start: Math.min(start, at), end: Math.max(start, at) }, key);
    }, () => {
      update((current) => {
        const zone = current.zones.find((item) => item.id === id);
        if (zone && zone.end - zone.start >= 30) return current;
        // A click makes a half-second section.
        const end = Math.min(max, start + 500);
        if (end - start < 30) return { ...current, zones: current.zones.filter((item) => item.id !== id) };
        return { ...current, zones: current.zones.map((item) => item.id === id ? { ...item, start, end } : item) };
      }, key);
      setSelection((current) => ({ ...current, zoneId: id, key: null }));
    });
  };

  const dragZone = (event, zone, edge) => {
    event.stopPropagation();
    setSelection((current) => ({ ...current, zoneId: zone.id, key: null }));
    const [min, max] = zoneBounds(zone.id, (zone.start + zone.end) / 2);
    const key = gesture();
    dragPointer(event, (dx, dy, e) => {
      const delta = dx / zoom;
      if (edge === 'start') setZone(zone.id, { start: Math.max(min, Math.min(zone.end - 30, snap(zone.start + delta, e))) }, key);
      else if (edge === 'end') setZone(zone.id, { end: Math.min(max, Math.max(zone.start + 30, snap(zone.end + delta, e))) }, key);
      else {
        const length = zone.end - zone.start;
        const start = Math.max(min, Math.min(max - length, snap(zone.start + delta, e)));
        setZone(zone.id, { start, end: start + length }, key);
      }
    });
  };

  // ------------------------------------------------------------ layer bars and keys
  const dragBar = (event, layer, edge) => {
    event.stopPropagation();
    if (layer.locked) return;
    setSelection({ layerId: layer.id, key: null, zoneId: null });
    const key = gesture();
    dragPointer(event, (dx, dy, e) => {
      const delta = dx / zoom;
      if (edge === 'start') {
        const start = Math.max(0, Math.min(layer.end - 50, snap(layer.start + delta, e)));
        updateLayer(layer.id, (current) => ({ ...current, start }), key);
      } else if (edge === 'end') {
        const end = Math.min(comp.duration, Math.max(layer.start + 50, snap(layer.end + delta, e)));
        updateLayer(layer.id, (current) => ({ ...current, end }), key);
      } else {
        const target = snap(layer.start + delta, e);
        const shift = Math.max(-layer.start, Math.min(comp.duration - layer.end, target - layer.start));
        updateLayer(layer.id, () => shiftLayer(layer, shift), key);
      }
    });
  };

  const dragKey = (event, layer, prop, keyframe) => {
    event.stopPropagation();
    setSelection({ layerId: layer.id, key: { layerId: layer.id, prop, id: keyframe.id }, zoneId: null });
    if (layer.locked) return;
    const key = gesture();
    dragPointer(event, (dx, dy, e) => {
      const t = Math.max(0, Math.min(comp.duration, snap(keyframe.t + dx / zoom, e, keyframe.id)));
      updateLayer(layer.id, (current) => {
        const track = current.tracks[prop];
        const keys = sortKeys(track.keys.map((item) => item.id === keyframe.id ? { ...item, t } : item));
        return { ...current, tracks: { ...current.tracks, [prop]: { ...track, keys } } };
      }, key);
    }, (moved) => { if (!moved) setTime(keyframe.t); });
  };

  const addKeyAt = (event, layer, prop) => {
    if (layer.locked) return;
    const t = snap(laneTime(event), event);
    updateLayer(layer.id, (current) => {
      const track = current.tracks[prop];
      return { ...current, tracks: { ...current.tracks, [prop]: upsertKey(track, t, trackValue(track, t, current.props[prop])) } };
    });
    setTime(t);
  };

  const cycleLoop = (layer, prop) => {
    const order = Object.keys(loopModes);
    updateLayer(layer.id, (current) => {
      const track = current.tracks[prop];
      const loop = order[(order.indexOf(track.loop ?? 'none') + 1) % order.length];
      return { ...current, tracks: { ...current.tracks, [prop]: { ...track, loop } } };
    });
  };

  const jumpKey = (track, direction) => {
    const keys = direction > 0 ? track.keys.filter((key) => key.t > time + 0.5) : track.keys.filter((key) => key.t < time - 0.5).reverse();
    if (keys[0]) setTime(keys[0].t);
  };

  const addTrack = (layer, prop) => {
    if (!prop) return;
    const t = Math.round(time);
    updateLayer(layer.id, (current) => ({
      ...current, tracks: { ...current.tracks, [prop]: upsertKey(current.tracks[prop], t, trackValue(current.tracks[prop], t, current.props[prop])) },
    }));
  };

  const pickEase = (name) => {
    const { layerId, prop, keyId } = menu;
    updateLayer(layerId, (current) => {
      const track = current.tracks[prop];
      return { ...current, tracks: { ...current.tracks, [prop]: { ...track, keys: track.keys.map((key) => key.id === keyId ? { ...key, ease: name } : key) } } };
    });
    setMenu(null);
  };

  const dropLayer = (event, index) => {
    event.preventDefault();
    const id = event.dataTransfer.getData('application/x-pixelpress-layer');
    setDropTarget(null);
    if (id) onReorder(id, index);
  };
  const dropIndex = (event, index) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY > rect.top + rect.height / 2 ? index + 1 : index;
  };

  const trackRow = (layer, prop) => {
    const track = layer.tracks[prop];
    const info = propInfo[prop];
    const value = trackValue(track, time, layer.props[prop]);
    const present = keyAt(track, time);
    const first = track.keys[0].t;
    const last = track.keys[track.keys.length - 1].t;
    const looping = track.loop && track.loop !== 'none';
    const loopUntil = Math.min(layer.end, comp.duration, trackEnd(track));
    const ghosts = looping ? loopGhosts(track, loopUntil) : [];
    const LoopIcon = track.loop === 'pingpong' ? ArrowLeftRight : Repeat;
    return <div className="mt-row mt-track" key={`${layer.id}-${prop}`}>
      <div className="mt-label">
        <span className="mt-prop">{info.label}</span>
        <button className={`mt-mini ${looping ? 'active' : ''}`} title={`${loopModes[track.loop ?? 'none']} — click to change`} aria-label={`Loop ${info.label}: ${loopModes[track.loop ?? 'none']}`} onClick={() => cycleLoop(layer, prop)}>
          <LoopIcon size={13} />{looping && track.repeat > 0 && <sub>{track.repeat}</sub>}
        </button>
        <button className="mt-mini" title="Previous keyframe" aria-label={`Previous ${info.label} keyframe`} onClick={() => jumpKey(track, -1)}><ChevronLeft size={13} /></button>
        <button className={`mt-mini ${present ? 'active' : ''}`} title={present ? 'Remove keyframe' : 'Add keyframe at playhead'} aria-label={`${present ? 'Remove' : 'Add'} ${info.label} keyframe`} onClick={() => toggleKey(layer.id, prop)}>
          <Diamond size={11} fill={present ? 'currentColor' : 'none'} />
        </button>
        <button className="mt-mini" title="Next keyframe" aria-label={`Next ${info.label} keyframe`} onClick={() => jumpKey(track, 1)}><ChevronRight size={13} /></button>
        <span className="mt-value">{round(value, 1)}{info.unit ?? ''}</span>
      </div>
      <div className="mt-lane" style={{ width }} onPointerDown={scrub} onDoubleClick={(event) => addKeyAt(event, layer, prop)} title="Double-click to add a keyframe">
        {looping && loopUntil > last && <div className={`mt-loop-band ${track.loop}`} style={{ left: last * zoom, width: (loopUntil - last) * zoom }} />}
        {track.keys.length > 1 && <div className="mt-track-line" style={{ left: first * zoom, width: (last - first) * zoom }} />}
        {track.keys.slice(0, -1).map((key, i) => {
          const next = track.keys[i + 1];
          const span = (next.t - key.t) * zoom;
          if (span < 26) return null;
          return <button key={`ease-${key.id}`} className="mt-ease" style={{ left: (key.t + next.t) / 2 * zoom }}
            title={`${easings[key.ease]?.label ?? 'Linear'} — click to change`} aria-label={`Easing: ${easings[key.ease]?.label ?? 'Linear'}`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              setMenu({ layerId: layer.id, prop, keyId: key.id, ease: key.ease, x: rect.left - 80, y: rect.bottom + 6 });
            }}>
            <EaseCurve name={key.ease} size={16} />
          </button>;
        })}
        {ghosts.map((ghost) => <span key={ghost.id} className="mt-key ghost" style={{ left: ghost.t * zoom }} aria-hidden="true" />)}
        {track.keys.map((key) => {
          const active = selection.key?.id === key.id;
          return <span key={key.id} role="button" tabIndex={-1} aria-label={`${info.label} keyframe at ${key.t} ms`}
            className={`mt-key ${active ? 'selected' : ''} ${Math.abs(key.t - time) < 1 ? 'current' : ''}`}
            style={{ left: key.t * zoom }} title={`${key.t} ms · ${round(key.v, 1)}${info.unit ?? ''}`}
            onPointerDown={(event) => dragKey(event, layer, prop, key)} onDoubleClick={(event) => event.stopPropagation()} />;
        })}
      </div>
    </div>;
  };

  return <section className="motion-timeline" aria-label="Animation timeline">
    <div className="mt-toolbar">
      <button className="mt-btn" onClick={() => setTime(0)} title="Go to start (Home)" aria-label="Go to start"><SkipBack size={16} /></button>
      <button className="mt-btn mt-play" onClick={onTogglePlay} title="Play or pause (Space)" aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
      <label className="mt-time" title="Playhead (ms)"><span className="sr-only">Playhead in milliseconds</span>
        <input type="number" min={0} max={comp.duration} step={Math.round(frame)} value={Math.round(time)} onChange={(event) => setTime(Number(event.target.value) || 0)} />
      </label>
      <span className="mt-sep">/</span>
      <label className="mt-time" title="Composition length (ms)"><span className="sr-only">Composition length in milliseconds</span>
        <input type="number" min={200} max={120000} step={100} value={comp.duration} onChange={(event) => {
          const duration = Math.round(Number(event.target.value));
          if (duration >= 200 && duration <= 120000) changeComp({ duration }, 'timeline-duration');
        }} />
      </label>
      <span className="mt-unit">ms</span>
      {zones.length > 0 && <span className="mt-output" title="Speed sections change how long the video plays">plays {formatMs(total)}</span>}
      <span className="mt-spacer" />
      <button className={`mt-toggle ${autoKey ? 'on rec' : ''}`} aria-pressed={autoKey} onClick={() => setAutoKey(!autoKey)}
        title="Auto-key: any change to a property adds a keyframe at the playhead"><CircleDot size={15} /> Auto-key</button>
      <button className={`mt-toggle ${loopPlayback ? 'on' : ''}`} aria-pressed={loopPlayback} onClick={() => setLoopPlayback(!loopPlayback)} title="Loop playback"><Repeat size={15} /> Loop</button>
      <button className="mt-btn" onClick={() => zoomTo(zoom / 1.4)} title="Zoom out" aria-label="Zoom out"><ZoomOut size={16} /></button>
      <input className="range small mt-zoom" type="range" min={Math.log(0.02)} max={Math.log(3)} step="0.01" value={Math.log(zoom)} aria-label="Timeline zoom"
        style={{ '--range-progress': `${(Math.log(zoom) - Math.log(0.02)) / (Math.log(3) - Math.log(0.02)) * 100}%` }}
        onChange={(event) => zoomTo(Math.exp(Number(event.target.value)))} />
      <button className="mt-btn" onClick={() => zoomTo(zoom * 1.4)} title="Zoom in (Ctrl + scroll)" aria-label="Zoom in"><ZoomIn size={16} /></button>
      <button className="mt-btn" onClick={fit} title="Fit timeline" aria-label="Fit timeline"><Maximize2 size={15} /></button>
    </div>

    <div className="mt-scroll" ref={scrollRef}>
      <div className="mt-grid" style={{ width: LABEL + width }}>
        <div className="mt-row mt-head">
          <div className="mt-label mt-corner">{layers.length} {layers.length === 1 ? 'layer' : 'layers'}</div>
          <div className="mt-lane" style={{ width }}><Ruler duration={comp.duration} zoom={zoom} onScrub={scrub} /></div>
        </div>
        <div className="mt-row mt-speed">
          <div className="mt-label" title="Slow down or speed up sections of the whole video"><Gauge size={14} /> Speed</div>
          <div className="mt-lane" style={{ width }} onPointerDown={createZone}>
            {!zones.length && <span className="mt-hint">Drag here to add a slow-motion or fast section</span>}
            {zones.map((zone) => <div key={zone.id} className={`mt-zone ${zone.speed < 1 ? 'slow' : 'fast'} ${selection.zoneId === zone.id ? 'selected' : ''}`}
              style={{ left: zone.start * zoom, width: Math.max(4, (zone.end - zone.start) * zoom) }}
              onPointerDown={(event) => dragZone(event, zone)} title={`${zone.speed}× from ${zone.start} to ${zone.end} ms`}>
              <span className="mt-edge start" onPointerDown={(event) => dragZone(event, zone, 'start')} />
              <b>{zone.speed}×</b>
              <span className="mt-edge end" onPointerDown={(event) => dragZone(event, zone, 'end')} />
            </div>)}
          </div>
        </div>

        {layers.map((layer, index) => {
          const Icon = typeIcons[layer.type];
          const open = expanded[layer.id];
          const selected = selection.layerId === layer.id;
          const animated = Object.keys(layer.tracks).filter((prop) => layer.tracks[prop].keys.length);
          const ordered = animatableProps(layer).filter((prop) => animated.includes(prop));
          const unused = animatableProps(layer).filter((prop) => !animated.includes(prop));
          const keyTimes = [...new Set(animated.flatMap((prop) => layer.tracks[prop].keys.map((key) => key.t)))];
          return <React.Fragment key={layer.id}>
            <div className={`mt-row mt-layer ${selected ? 'selected' : ''} ${!layer.visible ? 'hidden-layer' : ''} ${dropTarget === index ? 'drop-before' : dropTarget === index + 1 && index === layers.length - 1 ? 'drop-after' : ''}`}
              onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-pixelpress-layer')) { event.preventDefault(); setDropTarget(dropIndex(event, index)); } }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(event) => dropLayer(event, dropIndex(event, index))}>
              <div className="mt-label" draggable={renaming !== layer.id}
                onDragStart={(event) => { event.dataTransfer.setData('application/x-pixelpress-layer', layer.id); event.dataTransfer.effectAllowed = 'move'; }}
                onDragEnd={() => setDropTarget(null)}
                onClick={() => setSelection({ layerId: layer.id, key: null, zoneId: null })}>
                <button className="mt-mini" aria-label={open ? 'Collapse layer' : 'Expand layer'} aria-expanded={Boolean(open)} onClick={(event) => { event.stopPropagation(); onToggleExpand(layer.id); }}>
                  {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                <Icon size={14} className={`mt-type ${layer.type}`} />
                {renaming === layer.id
                  ? <input className="mt-rename" autoFocus defaultValue={layer.name} aria-label="Layer name"
                    onBlur={(event) => { updateLayer(layer.id, (current) => ({ ...current, name: event.target.value.trim() || current.name })); setRenaming(null); }}
                    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setRenaming(null); }} />
                  : <span className="mt-name" onDoubleClick={() => setRenaming(layer.id)} title="Double-click to rename. Drag to reorder.">{layer.name}</span>}
                {animated.length > 0 && <span className="mt-count" title={`${animated.length} animated ${animated.length === 1 ? 'property' : 'properties'}`}>{animated.length}</span>}
                <button className="mt-mini" aria-label={layer.visible ? 'Hide layer' : 'Show layer'} title={layer.visible ? 'Hide' : 'Show'} onClick={(event) => { event.stopPropagation(); updateLayer(layer.id, (current) => ({ ...current, visible: !current.visible })); }}>
                  {layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
                <button className={`mt-mini ${layer.locked ? 'active' : ''}`} aria-label={layer.locked ? 'Unlock layer' : 'Lock layer'} title={layer.locked ? 'Unlock' : 'Lock'} onClick={(event) => { event.stopPropagation(); updateLayer(layer.id, (current) => ({ ...current, locked: !current.locked })); }}>
                  {layer.locked ? <Lock size={13} /> : <LockOpen size={13} />}
                </button>
              </div>
              <div className="mt-lane" style={{ width }} onPointerDown={scrub}>
                <div className={`mt-bar ${layer.type}`} style={{ left: layer.start * zoom, width: Math.max(6, (layer.end - layer.start) * zoom) }}
                  onPointerDown={(event) => dragBar(event, layer)} title={`${layer.name}: ${formatMs(layer.start)} – ${formatMs(layer.end)}. Drag to move, drag the ends to trim.`}>
                  <span className="mt-edge start" onPointerDown={(event) => dragBar(event, layer, 'start')} />
                  <span className="mt-bar-name">{layer.name}</span>
                  <span className="mt-edge end" onPointerDown={(event) => dragBar(event, layer, 'end')} />
                </div>
                {!open && keyTimes.map((t) => <span key={t} className="mt-dot" style={{ left: t * zoom }} />)}
              </div>
            </div>
            {open && ordered.map((prop) => trackRow(layer, prop))}
            {open && unused.length > 0 && <div className="mt-row mt-track mt-add">
              <div className="mt-label">
                <Plus size={13} />
                <select aria-label="Animate a property" value="" disabled={layer.locked} onChange={(event) => addTrack(layer, event.target.value)}>
                  <option value="">Animate property…</option>
                  {unused.map((prop) => <option key={prop} value={prop}>{propInfo[prop].label}</option>)}
                </select>
              </div>
              <div className="mt-lane" style={{ width }} onPointerDown={scrub} />
            </div>}
          </React.Fragment>;
        })}
        {!layers.length && <div className="mt-row"><div className="mt-label mt-empty">Add a layer to animate it.</div><div className="mt-lane" style={{ width }} /></div>}
        <div className="mt-playhead" style={{ left: LABEL + time * zoom }} aria-hidden="true"><span /></div>
      </div>
    </div>
    {menu && <EaseMenu menu={menu} onPick={pickEase} onClose={() => setMenu(null)} />}
  </section>;
}
