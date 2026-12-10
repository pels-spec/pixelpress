import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Circle, Clapperboard, Download, Film, FolderOpen, ImagePlus, LoaderCircle, Redo2, Save, Sparkles, Square, Type, Undo2, X, Zap,
} from 'lucide-react';
import {
  animatableProps, clampProp, compTimeAt, createDocument, createLayer, exampleDocument, isActive, keyAt, layerValues,
  mediaTime, normalizeZones, outputDuration, outputTimeAt, presets, propInfo, trackValue, uid, upsertKey, zoneSpeedAt,
} from './motion.js';
import { drawFrame, hitTest, layerSize, sampleLayerColor } from './motion-render.js';
import { createVideo, loadMedia, mediaAccept, mediaKind } from './motion-media.js';
import { dragPointer, formatMs, gesture, round, useHistory } from './motion-ui.js';
import MotionTimeline from './MotionTimeline.jsx';
import MotionInspector from './MotionInspector.jsx';
import { downloadBlob } from './files.js';
import './motion.css';

const maxCompDuration = 120000;

// Keeps one muted <video> per video layer in step with the playhead for the preview.
function useVideoSync(doc, assets, time, playing) {
  const videos = useRef({});
  const [tick, setTick] = useState(0);
  const { layers, zones, comp } = doc;

  useEffect(() => {
    const wanted = new Map(layers.filter((layer) => layer.type === 'video' && assets[layer.assetId]?.kind === 'video')
      .map((layer) => [layer.id, assets[layer.assetId].url]));
    for (const [id, video] of Object.entries(videos.current)) {
      if (wanted.get(id) === video.dataset.url) continue;
      video.pause();
      video.removeAttribute('src');
      video.load();
      delete videos.current[id];
    }
    for (const [id, url] of wanted) {
      if (videos.current[id]) continue;
      const video = createVideo(url);
      video.dataset.url = url;
      const redraw = () => setTick((value) => value + 1);
      video.addEventListener('seeked', redraw);
      video.addEventListener('loadeddata', redraw);
      videos.current[id] = video;
    }
  }, [layers, assets]);

  useEffect(() => () => {
    for (const video of Object.values(videos.current)) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
  }, []);

  useEffect(() => {
    for (const layer of layers) {
      const video = videos.current[layer.id];
      const asset = assets[layer.assetId];
      if (!video || !asset) continue;
      if (!layer.visible || !isActive(layer, time, comp.duration)) {
        if (!video.paused) video.pause();
        continue;
      }
      const target = mediaTime(layer, asset.duration, time) / 1000;
      const finished = !layer.props.loopMedia && target >= asset.duration / 1000 - 0.05;
      if (playing && !finished) {
        const rate = Math.min(16, Math.max(0.0625, (layer.props.rate ?? 1) * zoneSpeedAt(zones, time)));
        if (video.playbackRate !== rate) video.playbackRate = rate;
        if (video.paused) {
          video.currentTime = target;
          video.play().catch(() => {});
        } else if (Math.abs(video.currentTime - target) > 0.3) {
          video.currentTime = target;
        }
      } else {
        if (!video.paused) video.pause();
        if (Math.abs(video.currentTime - target) > 0.01) video.currentTime = target;
      }
    }
  }, [layers, assets, time, playing, zones, comp.duration]);

  return { videos: videos.current, tick };
}

async function readProject(file) {
  if (/\.json$/i.test(file.name) || file.type === 'application/json') {
    const project = JSON.parse(await file.text());
    const media = [];
    for (const asset of project.assets ?? []) {
      if (typeof asset.data === 'string' && asset.data.startsWith('data:')) media.push({ ...asset, blob: await (await fetch(asset.data)).blob() });
    }
    return { project, media };
  }
  const { default: JSZip } = await import('jszip');
  const archive = await JSZip.loadAsync(file);
  const manifest = archive.file('project.json');
  if (!manifest) throw new Error();
  const project = JSON.parse(await manifest.async('string'));
  const media = [];
  for (const asset of project.assets ?? []) {
    const entry = archive.file(`media/${asset.file}`);
    if (entry) media.push({ ...asset, blob: new Blob([await entry.async('arraybuffer')], { type: asset.type || '' }) });
  }
  return { project, media };
}

function isTyping(target) {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

function Stage({ doc, assets, time, selectedId, onSelect, setProps, onDropFiles, empty, videos, tick, picking, onPick }) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const { comp } = doc;
  const scale = box.width && box.height ? Math.min(box.width / comp.width, box.height / comp.height) : 0;
  const width = comp.width * scale;
  const height = comp.height * scale;

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !scale) return;
    const ratio = window.devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    drawFrame(canvas.getContext('2d'), doc, assets, time, scale * ratio, videos);
  }, [doc, assets, time, scale, width, height, videos, tick]);

  const selected = doc.layers.find((layer) => layer.id === selectedId);
  const showSelection = selected && selected.visible && isActive(selected, time, comp.duration);
  const values = showSelection ? layerValues(selected, time) : null;
  const size = values ? layerSize(selected, values) : null;

  const point = (event) => {
    const rect = event.currentTarget.closest('.motion-canvas').getBoundingClientRect();
    return { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale, rect };
  };

  const startMove = (event, layer) => {
    const start = layerValues(layer, time);
    const key = gesture();
    dragPointer(event, (dx, dy, e) => {
      let moveX = dx / scale;
      let moveY = dy / scale;
      if (e.shiftKey) {
        if (Math.abs(moveX) > Math.abs(moveY)) moveY = 0; else moveX = 0;
      }
      setProps(layer.id, { x: Math.round(start.x + moveX), y: Math.round(start.y + moveY) }, key);
    });
  };

  const pointerDown = (event) => {
    if (event.button !== 0) return;
    const { x, y } = point(event);
    if (picking) {
      const layer = doc.layers.find((item) => item.id === picking);
      onPick(layer ? sampleLayerColor(layer, assets[layer.assetId], time, x, y, videos) : null);
      return;
    }
    const hit = hitTest(doc, time, x, y);
    onSelect(hit?.id ?? null);
    if (hit) startMove(event, hit);
  };

  const startScale = (event) => {
    event.stopPropagation();
    const { rect } = point(event);
    const center = { x: rect.left + values.x * scale, y: rect.top + values.y * scale };
    const distance = (e) => Math.hypot(e.clientX - center.x, e.clientY - center.y) || 1;
    const startDistance = distance(event);
    const startScaleValue = values.scale;
    const key = gesture();
    dragPointer(event, (dx, dy, e) => {
      setProps(selected.id, { scale: round(startScaleValue * distance(e) / startDistance, 1) }, key);
    });
  };

  const startRotate = (event) => {
    event.stopPropagation();
    const { rect } = point(event);
    const center = { x: rect.left + values.x * scale, y: rect.top + values.y * scale };
    const angle = (e) => Math.atan2(e.clientY - center.y, e.clientX - center.x) * 180 / Math.PI;
    const startAngle = angle(event);
    const startRotation = values.rotation;
    const key = gesture();
    dragPointer(event, (dx, dy, e) => {
      let rotation = startRotation + angle(e) - startAngle;
      rotation = e.shiftKey ? Math.round(rotation / 15) * 15 : round(rotation, 1);
      setProps(selected.id, { rotation }, key);
    });
  };

  return <div className="motion-stage" ref={wrapRef}
    onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
    onDrop={(event) => { event.preventDefault(); onDropFiles(event.dataTransfer.files); }}>
    <div className={`motion-canvas${picking ? ' picking' : ''}`} style={{ width, height }} onPointerDown={pointerDown}
      title={picking ? 'Click the color to remove' : undefined}>
      <canvas ref={canvasRef} style={{ width, height }} aria-label="Composition preview" role="img" />
      {showSelection && size && <div className="motion-selection" style={{
        left: values.x * scale, top: values.y * scale,
        width: size.width * values.scale / 100 * scale, height: size.height * values.scale / 100 * scale,
        transform: `translate(-50%, -50%) rotate(${values.rotation}deg)`,
      }}>
        {!selected.locked && <>
          {['nw', 'ne', 'sw', 'se'].map((corner) => <span key={corner} className={`motion-handle ${corner}`} title="Drag to scale" onPointerDown={startScale} />)}
          <span className="motion-rotate" title="Drag to rotate. Hold Shift to snap." onPointerDown={startRotate} />
        </>}
      </div>}
    </div>
    {picking && <p className="motion-pick-hint" role="status">Click the color to remove. Press Esc to cancel.</p>}
    {empty}
  </div>;
}

export default function MotionEditor({ hidden, onConvert, onAddToClips }) {
  const history = useHistory(createDocument);
  const { doc, update } = history;
  const [assets, setAssets] = useState({});
  const [time, setTimeState] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loopPlayback, setLoopPlayback] = useState(true);
  const [selection, setSelection] = useState({ layerId: null, key: null, zoneId: null });
  const [expanded, setExpanded] = useState({});
  const [autoKey, setAutoKey] = useState(false);
  const [zoom, setZoom] = useState(0.2);
  const [exporting, setExporting] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [picking, setPicking] = useState(null);
  const [loadingMedia, setLoadingMedia] = useState(0);
  const timeRef = useRef(0);
  const autoKeyRef = useRef(autoKey);
  const loopRef = useRef(loopPlayback);
  const mediaPicker = useRef(null);
  const replacePicker = useRef(null);
  const projectPicker = useRef(null);
  const abortRef = useRef(null);
  autoKeyRef.current = autoKey;
  loopRef.current = loopPlayback;

  const { comp, layers, zones } = doc;
  const selectedLayer = layers.find((layer) => layer.id === selection.layerId) ?? null;
  const total = outputDuration(comp.duration, zones);
  const { videos, tick } = useVideoSync(doc, assets, time, playing);
  const resultUrl = useMemo(() => result ? URL.createObjectURL(result) : '', [result]);
  useEffect(() => () => { if (resultUrl) URL.revokeObjectURL(resultUrl); }, [resultUrl]);

  const setTime = useCallback((value) => {
    const next = Math.max(0, Math.min(comp.duration, value));
    timeRef.current = next;
    setTimeState(next);
  }, [comp.duration]);

  useEffect(() => { if (hidden) setPlaying(false); }, [hidden]);

  useEffect(() => {
    if (!playing) return undefined;
    let frame;
    let last = performance.now();
    let out = outputTimeAt(timeRef.current, zones);
    if (out >= total - 1) out = 0;
    const tick = (now) => {
      out += now - last;
      last = now;
      if (out >= total) {
        if (!loopRef.current) {
          timeRef.current = comp.duration;
          setTimeState(comp.duration);
          setPlaying(false);
          return;
        }
        out %= total;
      }
      const t = compTimeAt(out, zones, comp.duration);
      timeRef.current = t;
      setTimeState(t);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, zones, comp.duration, total]);

  const clearResult = () => setResult(null);

  const updateLayer = useCallback((id, fn, key) => {
    update((current) => ({ ...current, layers: current.layers.map((layer) => layer.id === id ? fn(layer) : layer) }), key);
  }, [update]);

  // Animated properties get a keyframe at the playhead; others change for the whole layer.
  const setProps = useCallback((id, patch, key) => {
    const layer = doc.layers.find((item) => item.id === id);
    if (!layer || layer.locked) return;
    const t = Math.round(timeRef.current);
    let created = false;
    const next = (current) => {
      let result = current;
      for (const [prop, raw] of Object.entries(patch)) {
        const value = propInfo[prop] && typeof raw === 'number' ? clampProp(prop, raw) : raw;
        const track = result.tracks[prop];
        const animatable = animatableProps(result).includes(prop);
        if (animatable && (track?.keys.length || autoKeyRef.current)) {
          if (!track?.keys.length) created = true;
          result = { ...result, tracks: { ...result.tracks, [prop]: upsertKey(track, t, value) } };
        } else {
          result = { ...result, props: { ...result.props, [prop]: value } };
        }
      }
      return result;
    };
    updateLayer(id, next, key);
    if (created || (autoKeyRef.current && Object.keys(patch).some((prop) => animatableProps(layer).includes(prop)))) {
      setExpanded((current) => ({ ...current, [id]: true }));
    }
    clearResult();
  }, [doc.layers, updateLayer]);

  const toggleKey = useCallback((id, prop) => {
    const t = Math.round(timeRef.current);
    updateLayer(id, (layer) => {
      const track = layer.tracks[prop];
      const current = trackValue(track, t, layer.props[prop]);
      const existing = keyAt(track, t);
      if (existing) {
        const keys = track.keys.filter((key) => key !== existing);
        if (keys.length) return { ...layer, tracks: { ...layer.tracks, [prop]: { ...track, keys } } };
        const { [prop]: removed, ...tracks } = layer.tracks;
        return { ...layer, tracks, props: { ...layer.props, [prop]: current } };
      }
      return { ...layer, tracks: { ...layer.tracks, [prop]: upsertKey(track, t, current) } };
    });
    setExpanded((current) => ({ ...current, [id]: true }));
    clearResult();
  }, [updateLayer]);

  const addLayer = (layer) => {
    update((current) => ({ ...current, layers: [layer, ...current.layers] }));
    setSelection({ layerId: layer.id, key: null, zoneId: null });
    clearResult();
  };

  const addShape = (type) => addLayer(createLayer(type, comp, {
    name: `${type === 'text' ? 'Text' : type === 'rect' ? 'Rectangle' : 'Ellipse'} ${layers.filter((layer) => layer.type === type).length + 1}`,
  }));

  const layerForAsset = (asset, compSize, duration) => {
    const name = asset.name.replace(/\.[^.]+$/, '');
    if (asset.kind === 'image') {
      const fit = Math.min(1, compSize.width * 0.6 / asset.width, compSize.height * 0.6 / asset.height);
      return createLayer('image', { ...compSize, duration }, {
        name, assetId: asset.id,
        props: { width: Math.max(1, Math.round(asset.width * fit)), height: Math.max(1, Math.round(asset.height * fit)) },
      });
    }
    const gif = asset.kind === 'gif';
    const fit = gif ? Math.min(1, compSize.width * 0.6 / asset.width, compSize.height * 0.6 / asset.height)
      : Math.min(compSize.width / asset.width, compSize.height / asset.height);
    return createLayer('video', { ...compSize, duration }, {
      name, assetId: asset.id, end: gif ? duration : Math.min(duration, Math.round(asset.duration) || duration),
      props: { width: Math.max(1, Math.round(asset.width * fit)), height: Math.max(1, Math.round(asset.height * fit)), loopMedia: gif },
    });
  };

  const addMedia = async (fileList) => {
    const files = Array.from(fileList ?? []).filter((file) => mediaKind(file));
    if (!files.length) {
      if (fileList?.length) setError('Choose images (PNG, JPG, WebP, SVG), GIFs, or videos (MP4, WebM, MOV).');
      return;
    }
    setError('');
    setNotice('');
    setLoadingMedia((count) => count + files.length);
    const added = {};
    const failed = [];
    let created = null;
    let duration = comp.duration;
    for (const file of files) {
      try {
        const asset = await loadMedia(file, file.name);
        added[asset.id] = asset;
        if (asset.kind === 'video' && asset.duration > duration && duration < maxCompDuration) {
          duration = Math.min(maxCompDuration, Math.ceil(asset.duration / 100) * 100);
          changeComp({ duration });
          setNotice(`The composition is now ${formatMs(duration)} long to fit ${file.name}.`);
        }
        const layer = layerForAsset(asset, comp, duration);
        setAssets((current) => ({ ...current, [asset.id]: asset }));
        update((current) => ({ ...current, layers: [layer, ...current.layers] }));
        created = layer;
      } catch (mediaError) {
        failed.push(mediaError?.message && !/^Could not/.test(mediaError.message) ? `${file.name}: ${mediaError.message}` : file.name);
      } finally {
        setLoadingMedia((count) => count - 1);
      }
    }
    if (created) setSelection({ layerId: created.id, key: null, zoneId: null });
    if (failed.length) setError(`Could not open ${failed.join(' · ')}`);
    clearResult();
  };

  const replaceMedia = async (file) => {
    if (!file || !selectedLayer) return;
    try {
      const asset = await loadMedia(file, file.name);
      setAssets((current) => ({ ...current, [asset.id]: asset }));
      const { width } = layerValues(selectedLayer, timeRef.current);
      const type = asset.kind === 'image' ? 'image' : 'video';
      updateLayer(selectedLayer.id, (layer) => ({
        ...layer, type, assetId: asset.id,
        props: { ...createLayer(type, comp).props, ...layer.props, ...(asset.kind === 'gif' ? { loopMedia: true } : {}) },
      }));
      setProps(selectedLayer.id, { height: Math.max(1, Math.round(width * asset.height / asset.width)) });
    } catch (mediaError) {
      setError(`Could not open ${file.name}. ${mediaError?.message ?? ''}`);
    }
  };

  const removeLayer = (id) => {
    update((current) => ({ ...current, layers: current.layers.filter((layer) => layer.id !== id) }));
    setSelection({ layerId: null, key: null, zoneId: null });
    clearResult();
  };

  const duplicateLayer = (id) => {
    const index = layers.findIndex((layer) => layer.id === id);
    if (index < 0) return;
    const source = layers[index];
    const tracks = Object.fromEntries(Object.entries(source.tracks).map(([prop, track]) => [prop, { ...track, keys: track.keys.map((key) => ({ ...key, id: uid() })) }]));
    const copy = { ...source, id: uid(), name: `${source.name} copy`, tracks, props: { ...source.props } };
    update((current) => {
      const next = [...current.layers];
      next.splice(index, 0, copy);
      return { ...current, layers: next };
    });
    setSelection({ layerId: copy.id, key: null, zoneId: null });
    setExpanded((current) => ({ ...current, [copy.id]: current[id] }));
    clearResult();
  };

  const reorderLayer = (id, toIndex) => {
    update((current) => {
      const from = current.layers.findIndex((layer) => layer.id === id);
      if (from < 0) return current;
      const next = [...current.layers];
      const [layer] = next.splice(from, 1);
      next.splice(Math.max(0, Math.min(next.length, toIndex > from ? toIndex - 1 : toIndex)), 0, layer);
      return next.every((item, i) => item === current.layers[i]) ? current : { ...current, layers: next };
    });
    clearResult();
  };

  const applyPreset = (name) => {
    if (!selectedLayer) return;
    const t = Math.round(timeRef.current);
    updateLayer(selectedLayer.id, (layer) => presets[name].apply(layer, t, comp));
    setExpanded((current) => ({ ...current, [selectedLayer.id]: true }));
    clearResult();
  };

  const changeComp = (patch, key) => {
    update((current) => {
      const nextComp = { ...current.comp, ...patch };
      const duration = nextComp.duration;
      if (duration === current.comp.duration) return { ...current, comp: nextComp };
      const nextLayers = current.layers.map((layer) => {
        const end = layer.end >= current.comp.duration ? duration : Math.min(layer.end, duration);
        const start = Math.min(layer.start, Math.max(0, end - 100));
        return { ...layer, start, end };
      });
      return { ...current, comp: nextComp, layers: nextLayers, zones: normalizeZones(current.zones, duration) };
    }, key);
    if (patch.duration !== undefined && timeRef.current > patch.duration) setTime(patch.duration);
    clearResult();
  };

  const deleteSelection = () => {
    if (selection.key) {
      const { layerId, prop, id } = selection.key;
      updateLayer(layerId, (layer) => {
        const track = layer.tracks[prop];
        if (!track) return layer;
        const keys = track.keys.filter((key) => key.id !== id);
        if (keys.length) return { ...layer, tracks: { ...layer.tracks, [prop]: { ...track, keys } } };
        const { [prop]: removed, ...tracks } = layer.tracks;
        return { ...layer, tracks, props: { ...layer.props, [prop]: track.keys[0]?.v ?? layer.props[prop] } };
      });
      setSelection((current) => ({ ...current, key: null }));
    } else if (selection.zoneId) {
      update((current) => ({ ...current, zones: current.zones.filter((zone) => zone.id !== selection.zoneId) }));
      setSelection((current) => ({ ...current, zoneId: null }));
    } else if (selection.layerId) {
      removeLayer(selection.layerId);
      return;
    }
    clearResult();
  };

  const saveProject = async () => {
    try {
      const { default: JSZip } = await import('jszip');
      const archive = new JSZip();
      const used = [...new Set(doc.layers.map((layer) => layer.assetId).filter((id) => id && assets[id]))];
      const media = used.map((id, index) => {
        const asset = assets[id];
        const extension = asset.name.match(/\.[a-z0-9]+$/i)?.[0] ?? '';
        const entry = { id, name: asset.name, type: asset.blob.type, file: `${index}${extension}` };
        archive.file(`media/${entry.file}`, asset.blob);
        return entry;
      });
      archive.file('project.json', JSON.stringify({ app: 'pixelpress-motion', version: 2, doc, assets: media }));
      downloadBlob(await archive.generateAsync({ type: 'blob', compression: 'STORE' }), 'pixelpress-motion.zip');
    } catch {
      setError('The project could not be saved.');
    }
  };

  const openProject = async (file) => {
    if (!file) return;
    try {
      const { project, media } = await readProject(file);
      if (project?.app !== 'pixelpress-motion' || !project.doc?.comp || !Array.isArray(project.doc.layers)) throw new Error();
      const loaded = {};
      const missing = [];
      for (const asset of media) {
        try {
          loaded[asset.id] = await loadMedia(asset.blob, asset.name, asset.id);
        } catch {
          missing.push(asset.name);
        }
      }
      setAssets(loaded);
      history.reset({ zones: [], ...project.doc });
      setSelection({ layerId: null, key: null, zoneId: null });
      setTime(0);
      setError(missing.length ? `Could not open ${missing.join(', ')} from the project.` : '');
      clearResult();
    } catch {
      setError('That file is not a PixelPress motion project.');
    }
  };

  const loadExample = () => {
    history.reset(exampleDocument());
    setSelection({ layerId: null, key: null, zoneId: null });
    setExpanded({});
    setTime(0);
    clearResult();
  };

  const runExport = async () => {
    if (exporting) return;
    setPlaying(false);
    setError('');
    setResult(null);
    const controller = new AbortController();
    abortRef.current = controller;
    setExporting({ message: 'Preparing…', progress: 0 });
    try {
      const { exportMotion } = await import('./motion-render.js');
      const blob = await exportMotion(doc, assets, {
        signal: controller.signal,
        progress: (message, progress) => setExporting({ message, progress }),
      });
      setResult(blob);
    } catch (exportError) {
      if (exportError?.name !== 'AbortError') setError(exportError?.message || 'The video could not be exported.');
    } finally {
      abortRef.current = null;
      setExporting(null);
    }
  };

  useEffect(() => {
    if (hidden) return undefined;
    const onKey = (event) => {
      if (isTyping(event.target) || event.defaultPrevented) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) history.redo(); else history.undo();
      } else if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        history.redo();
      } else if (mod && event.key.toLowerCase() === 'd' && selection.layerId) {
        event.preventDefault();
        duplicateLayer(selection.layerId);
      } else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault();
        setPlaying((value) => !value);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selection.key || selection.zoneId || selection.layerId) {
          event.preventDefault();
          deleteSelection();
        }
      } else if (event.key.startsWith('Arrow') && selectedLayer && !mod) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const values = layerValues(selectedLayer, timeRef.current);
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        setProps(selectedLayer.id, { x: values.x + dx, y: values.y + dy }, `nudge-${selectedLayer.id}`);
      } else if (event.key === ',' || event.key === '.') {
        event.preventDefault();
        setPlaying(false);
        setTime(timeRef.current + (event.key === '.' ? 1 : -1) * 1000 / comp.fps);
      } else if (event.key === 'Home') {
        event.preventDefault();
        setTime(0);
      } else if (event.key === 'Escape') {
        if (picking) setPicking(null);
        else setSelection({ layerId: null, key: null, zoneId: null });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const empty = !layers.length && <div className="motion-empty">
    <Clapperboard size={30} />
    <h2>Build a video from images, GIFs, clips and shapes</h2>
    <p>Add layers, set keyframes on the timeline, key out green screens, then export an MP4. You can drop files here.</p>
    <div className="motion-empty-actions">
      <button className="primary-button" onClick={() => mediaPicker.current?.click()}><ImagePlus size={16} /> Add media</button>
      <button className="secondary-button" onClick={loadExample}><Sparkles size={16} /> Open an example</button>
    </div>
  </div>;

  return <div className="motion-editor" hidden={hidden}>
    <input ref={mediaPicker} type="file" accept={mediaAccept} multiple hidden onChange={(event) => { addMedia(event.target.files); event.target.value = ''; }} />
    <input ref={replacePicker} type="file" accept={mediaAccept} hidden onChange={(event) => { replaceMedia(event.target.files[0]); event.target.value = ''; }} />
    <input ref={projectPicker} type="file" accept="application/zip,application/json,.zip,.json" hidden onChange={(event) => { openProject(event.target.files[0]); event.target.value = ''; }} />

    <div className="motion-toolbar" role="toolbar" aria-label="Motion tools">
      <div className="motion-tool-group">
        <button className="motion-tool" onClick={() => mediaPicker.current?.click()} title="Add images, GIFs or videos"><ImagePlus size={17} /><span>Media</span></button>
        <button className="motion-tool" onClick={() => addShape('text')} title="Add text"><Type size={17} /><span>Text</span></button>
        <button className="motion-tool" onClick={() => addShape('rect')} title="Add rectangle"><Square size={17} /><span>Rectangle</span></button>
        <button className="motion-tool" onClick={() => addShape('ellipse')} title="Add ellipse"><Circle size={17} /><span>Ellipse</span></button>
      </div>
      <div className="motion-tool-group">
        <button className="icon-button" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!history.canUndo} onClick={history.undo}><Undo2 size={17} /></button>
        <button className="icon-button" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!history.canRedo} onClick={history.redo}><Redo2 size={17} /></button>
        <button className="icon-button" title="Open project" aria-label="Open project" onClick={() => projectPicker.current?.click()}><FolderOpen size={17} /></button>
        <button className="icon-button" title="Save project" aria-label="Save project" disabled={!layers.length} onClick={saveProject}><Save size={17} /></button>
        <button className="primary-button motion-export-button" disabled={!layers.length || Boolean(exporting)} onClick={runExport}>
          {exporting ? <LoaderCircle className="spin" size={16} /> : <Zap size={16} />} Export MP4
        </button>
      </div>
    </div>
    {error && <p className="library-feedback error-line motion-error" role="alert">{error}<button className="icon-button" aria-label="Dismiss" onClick={() => setError('')}><X size={15} /></button></p>}
    {(notice || loadingMedia > 0) && <p className="library-feedback motion-error motion-notice" role="status">
      {loadingMedia > 0 ? <><LoaderCircle className="spin" size={15} /> Opening media…</> : notice}
      {!loadingMedia && <button className="icon-button" aria-label="Dismiss" onClick={() => setNotice('')}><X size={15} /></button>}
    </p>}

    <div className="motion-workspace">
      <Stage doc={doc} assets={assets} time={time} selectedId={selection.layerId}
        onSelect={(layerId) => setSelection({ layerId, key: null, zoneId: null })}
        setProps={setProps} onDropFiles={addMedia} empty={empty} videos={videos} tick={tick}
        picking={picking} onPick={(color) => {
          if (color && picking) setProps(picking, { keyColor: color, key: 'color' });
          if (!color) setNotice('Click inside the selected layer to pick a color.');
          else setPicking(null);
        }} />
      <MotionInspector doc={doc} time={time} selection={selection} setSelection={setSelection} layer={selectedLayer} assets={assets}
        setProps={setProps} updateLayer={(id, fn, key) => { updateLayer(id, fn, key); clearResult(); }}
        update={(fn, key) => { update(fn, key); clearResult(); }}
        toggleKey={toggleKey} applyPreset={applyPreset} changeComp={changeComp}
        onDuplicate={duplicateLayer} onRemove={removeLayer} onReorder={reorderLayer}
        onReplaceImage={() => replacePicker.current?.click()} onExample={loadExample}
        picking={picking} setPicking={setPicking} />
    </div>

    <MotionTimeline doc={doc} time={time} setTime={(t) => { setPlaying(false); setTime(t); }}
      playing={playing} onTogglePlay={() => setPlaying((value) => !value)}
      loopPlayback={loopPlayback} setLoopPlayback={setLoopPlayback} autoKey={autoKey} setAutoKey={setAutoKey}
      selection={selection} setSelection={setSelection} expanded={expanded}
      onToggleExpand={(id) => setExpanded((current) => ({ ...current, [id]: !current[id] }))}
      update={(fn, key) => { update(fn, key); clearResult(); }}
      updateLayer={(id, fn, key) => { updateLayer(id, fn, key); clearResult(); }}
      toggleKey={toggleKey} onReorder={reorderLayer} changeComp={changeComp}
      zoom={zoom} setZoom={setZoom} total={total} />

    {(exporting || result) && <div className="motion-export" role="dialog" aria-label="Export">
      <div className="motion-export-card">
        <header>
          <h2><Film size={18} /> {exporting ? 'Exporting video' : 'Video ready'}</h2>
          {!exporting && <button className="icon-button" aria-label="Close" onClick={() => setResult(null)}><X size={17} /></button>}
        </header>
        {exporting ? <>
          <p role="status">{exporting.message}</p>
          <div className="motion-progress"><span style={{ width: `${Math.round(exporting.progress * 100)}%` }} /></div>
          <button className="secondary-button full" onClick={() => abortRef.current?.abort()}>Cancel</button>
        </> : <>
          <video src={resultUrl} controls autoPlay loop muted aria-label="Exported video" />
          <p className="editor-help">{comp.width} × {comp.height} · {comp.fps} FPS · {formatMs(total)}</p>
          <button className="primary-button full" onClick={() => downloadBlob(result, 'pixelpress-motion.mp4')}><Download size={16} /> Download MP4</button>
          <button className="secondary-button full" onClick={() => { onAddToClips(new File([result], 'pixelpress-motion.mp4', { type: 'video/mp4' })); setResult(null); }}>Add to clip timeline</button>
          <button className="secondary-button full" onClick={() => onConvert(new File([result], 'pixelpress-motion.mp4', { type: 'video/mp4' }))}>Open in Converter (GIF, WebP, AVIF)</button>
        </>}
      </div>
    </div>}
  </div>;
}
