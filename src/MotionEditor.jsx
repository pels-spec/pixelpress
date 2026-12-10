import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot, Circle, Clapperboard, FilePlus2, FolderOpen, ImagePlus, LoaderCircle, Redo2, Save, Sparkle, Sparkles, Square, Sun, Type, Undo2, X, Zap,
} from 'lucide-react';
import {
  animatableProps, clampProp, compTimeAt, createDocument, createLayer, exampleDocument, isActive, keyAt, layerTypes, layerValues,
  mediaTime, normalizeZones, outputDuration, outputTimeAt, presets, propInfo, trackValue, uid, upsertKey, zoneSpeedAt,
} from './motion.js';
import { drawFrame, exportFormats, hitTest, layerSize, libraryFormat, sampleLayerColor } from './motion-render.js';
import { ClaudeDialog, ExportDialog, NewVideoDialog } from './MotionDialogs.jsx';
import { useClaudeBridge } from './claude-bridge.js';
import {
  addEffectLayer, addMediaLayer, addShapeLayer, animateCommand, compSettings, describeDocument, editorReference, effectsCommand, layerForAsset,
  maxCompDuration, newVideoCommand, presetCommand, removeLayerCommand, updateLayerCommand, withComp, zonesCommand,
} from './motion-commands.js';
import { lightKinds, particleKinds } from './motion-effects.js';
import { prepareSvg } from './motion-svg.js';
import { saveCreation } from './library.js';
import { createVideo, loadMedia, mediaAccept, mediaKind, seekVideo, whenReady } from './motion-media.js';
import { dragPointer, formatMs, gesture, round, useHistory } from './motion-ui.js';
import MotionTimeline from './MotionTimeline.jsx';
import MotionInspector from './MotionInspector.jsx';
import { downloadBlob } from './files.js';
import './motion.css';

const fileBase = (name) => (name || 'pixelpress-video').trim().replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-').slice(0, 80) || 'pixelpress-video';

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
    <div className={`motion-canvas${picking ? ' picking' : ''}${comp.transparent ? ' transparent' : ''}`} style={{ width, height }} onPointerDown={pointerDown}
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
  const [downloads, setDownloads] = useState({ ready: {}, preparing: null, error: '' });
  const [showNew, setShowNew] = useState(false);
  const [showClaude, setShowClaude] = useState(false);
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
  const docRef = useRef(doc);
  const assetsRef = useRef(assets);
  const exportingRef = useRef(false);
  docRef.current = doc;
  assetsRef.current = assets;
  autoKeyRef.current = autoKey;
  loopRef.current = loopPlayback;

  const { comp, layers, zones } = doc;
  const selectedLayer = layers.find((layer) => layer.id === selection.layerId) ?? null;
  const total = outputDuration(comp.duration, zones);
  const { videos, tick } = useVideoSync(doc, assets, time, playing);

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

  const clearResult = () => {};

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

  // Text, shapes, lights and particles. Lights and particles start as a soft glow and sparkles.
  const addShape = (type) => {
    const kind = type === 'light' ? lightKinds.glow : type === 'particles' ? particleKinds.sparkles : null;
    addLayer(createLayer(type, comp, {
      name: `${layerTypes[type]} ${layers.filter((layer) => layer.type === type).length + 1}`,
      ...(kind ? { props: kind.make(comp).props } : {}),
    }));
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

  const startNew = (next) => {
    history.reset(next);
    setAssets({});
    setSelection({ layerId: null, key: null, zoneId: null });
    setExpanded({});
    setTime(0);
    setShowNew(false);
    setResult(null);
    setError('');
    setNotice(`${next.comp.name}: ${next.comp.width} × ${next.comp.height}${next.comp.transparent ? ', transparent background' : ''}. Add media, text or shapes to begin.`);
  };

  // Exports the video once and saves it to the Library. Downloading is a separate step.
  const exportNow = async (onProgress) => {
    if (exportingRef.current) throw new Error('A video is already exporting. Wait for it to finish.');
    exportingRef.current = true;
    setPlaying(false);
    setError('');
    setResult(null);
    setDownloads({ ready: {}, preparing: null, error: '' });
    const controller = new AbortController();
    abortRef.current = controller;
    const snapshot = docRef.current;
    const assetSnapshot = assetsRef.current;
    if (!snapshot.layers.length) {
      exportingRef.current = false;
      throw new Error('The video has no layers yet.');
    }
    const format = libraryFormat(snapshot);
    setExporting({ message: 'Preparing…', progress: 0 });
    try {
      const { exportMotion } = await import('./motion-render.js');
      const blob = await exportMotion(snapshot, assetSnapshot, {
        format, signal: controller.signal,
        progress: (message, progress) => {
          setExporting({ message, progress });
          onProgress?.(message, progress);
        },
      });
      const name = `${fileBase(snapshot.comp.name)}.${exportFormats[format].extension}`;
      let saveError = '';
      try {
        await saveCreation(blob, { name, width: snapshot.comp.width, height: snapshot.comp.height });
      } catch {
        saveError = 'Your browser could not save this video to the Library. Check available storage, or download it below.';
      }
      setDownloads({ ready: { [format]: blob }, preparing: null, error: '' });
      const outcome = { blob, format, name, saveError, doc: snapshot, assets: assetSnapshot, duration: outputDuration(snapshot.comp.duration, snapshot.zones) };
      setResult(outcome);
      return outcome;
    } finally {
      abortRef.current = null;
      exportingRef.current = false;
      setExporting(null);
    }
  };

  const runExport = async () => {
    try {
      await exportNow();
    } catch (exportError) {
      if (exportError?.name !== 'AbortError') setError(exportError?.message || 'The video could not be exported.');
    }
  };

  const download = async (format, source = result) => {
    if (!source || downloads.preparing) return null;
    const name = `${fileBase(source.doc.comp.name)}.${exportFormats[format].extension}`;
    const ready = source === result ? downloads.ready[format] : format === source.format ? source.blob : null;
    if (ready) {
      downloadBlob(ready, name);
      return ready;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setDownloads((current) => ({ ...current, preparing: { message: `Preparing ${exportFormats[format].label}…`, progress: 0 }, error: '' }));
    try {
      const { exportMotion } = await import('./motion-render.js');
      const blob = await exportMotion(source.doc, source.assets, {
        format, signal: controller.signal,
        progress: (message, progress) => setDownloads((current) => ({ ...current, preparing: { message, progress } })),
      });
      setDownloads((current) => ({ ...current, ready: { ...current.ready, [format]: blob }, preparing: null }));
      downloadBlob(blob, name);
      return blob;
    } catch (downloadError) {
      setDownloads((current) => ({
        ...current, preparing: null,
        error: downloadError?.name === 'AbortError' ? '' : downloadError?.message || `The ${exportFormats[format].label} file could not be made.`,
      }));
      return null;
    } finally {
      abortRef.current = null;
    }
  };

  useEffect(() => {
    if (hidden) return undefined;
    const onKey = (event) => {
      if (isTyping(event.target) || event.defaultPrevented || showNew || showClaude || result || exporting) return;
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
        if (showNew || showClaude || result || exporting) return;
        if (picking) setPicking(null);
        else setSelection({ layerId: null, key: null, zoneId: null });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------------------------------------------------------------- Claude (MCP bridge)

  const commit = (next) => {
    docRef.current = next;
    update(() => next);
  };
  const layerInfo = (next, id) => describeDocument(next, assetsRef.current).layers.find((layer) => layer.id === id);
  const tell = (text) => setNotice(`Claude: ${text}`);

  const previewFrame = async ({ time: at = 0, maxSize = 640 }) => {
    const current = docRef.current;
    const media = assetsRef.current;
    const out = Math.max(0, Math.min(Number(at) || 0, outputDuration(current.comp.duration, current.zones)));
    const t = compTimeAt(out, current.zones, current.comp.duration);
    const scale = Math.min(1, Math.max(64, Math.min(1280, Number(maxSize) || 640)) / Math.max(current.comp.width, current.comp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(current.comp.width * scale));
    canvas.height = Math.max(1, Math.round(current.comp.height * scale));
    const frameVideos = {};
    try {
      for (const layer of current.layers) {
        const asset = media[layer.assetId];
        if (layer.type !== 'video' || asset?.kind !== 'video' || !layer.visible || !isActive(layer, t, current.comp.duration)) continue;
        const video = createVideo(asset.url);
        frameVideos[layer.id] = video;
        await whenReady(video);
        await seekVideo(video, mediaTime(layer, asset.duration, t) / 1000);
      }
      drawFrame(canvas.getContext('2d'), current, media, t, scale, frameVideos);
    } finally {
      for (const video of Object.values(frameVideos)) {
        video.removeAttribute('src');
        video.load();
      }
    }
    setPlaying(false);
    setTime(t);
    return {
      image: canvas.toDataURL('image/png').split(',')[1],
      note: `Frame at ${Math.round(out)} ms of the output (${Math.round(t)} ms on the composition timeline). Preview ${canvas.width} × ${canvas.height} of a ${current.comp.width} × ${current.comp.height} video${current.comp.transparent ? ' with a transparent background (shown as transparent pixels)' : ''}.`,
    };
  };

  const handleClaude = async (tool, args, progress) => {
    const current = docRef.current;
    const select = (layerId) => setSelection({ layerId, key: null, zoneId: null });
    switch (tool) {
      case 'editor_reference':
        return editorReference();
      case 'get_video':
        return describeDocument(current, assetsRef.current);
      case 'new_video': {
        const { doc: next } = newVideoCommand(current, args);
        startNew(next);
        docRef.current = next;
        assetsRef.current = {};
        tell(`started "${next.comp.name}" (${next.comp.width} × ${next.comp.height}).`);
        return { created: describeDocument(next).composition };
      }
      case 'set_composition': {
        const next = withComp(current, compSettings(current.comp, args));
        commit(next);
        if (timeRef.current > next.comp.duration) setTime(next.comp.duration);
        tell('changed the video settings.');
        return describeDocument(next).composition;
      }
      case 'add_layer': {
        const { doc: next, layer } = addShapeLayer(current, args);
        commit(next);
        select(layer.id);
        tell(`added ${layer.name}.`);
        return layerInfo(next, layer.id);
      }
      case 'add_light':
      case 'add_particles': {
        const { doc: next, layer } = addEffectLayer(current, args, tool === 'add_light' ? 'light' : 'particles');
        commit(next);
        select(layer.id);
        tell(`added ${layer.name}.`);
        return layerInfo(next, layer.id);
      }
      case 'set_effects': {
        const { doc: next, layer, applied } = effectsCommand(current, args);
        commit(next);
        select(layer.id);
        tell(`changed the effects of ${layer.name}.`);
        return { applied, layer: layerInfo(next, layer.id) };
      }
      case 'add_svg': {
        const { svg, ...rest } = args;
        const prepared = prepareSvg(svg);
        const name = String(rest.name ?? 'SVG').replace(/[\\/:*?"<>|]+/g, '').slice(0, 80) || 'SVG';
        let asset;
        try {
          asset = await loadMedia(new File([prepared.markup], `${name}.svg`, { type: 'image/svg+xml' }), `${name}.svg`);
        } catch (svgError) {
          throw new Error(`The browser could not draw this SVG. Check that the markup is valid XML (closed tags, quoted attributes). ${svgError?.message ?? ''}`.trim());
        }
        assetsRef.current = { ...assetsRef.current, [asset.id]: asset };
        setAssets((existing) => ({ ...existing, [asset.id]: asset }));
        const { doc: next, layer } = addMediaLayer(docRef.current, asset, { ...rest, name: rest.name ?? name });
        commit(next);
        select(layer.id);
        tell(`added the SVG ${layer.name}.`);
        return layerInfo(next, layer.id);
      }
      case 'add_media': {
        const { file, ...rest } = args;
        if (!file?.data) throw new Error('No media was sent.');
        setLoadingMedia((count) => count + 1);
        let asset;
        try {
          const blob = await (await fetch(`data:${file.type};base64,${file.data}`)).blob();
          asset = await loadMedia(new File([blob], file.name, { type: file.type }), file.name);
        } catch (mediaError) {
          throw new Error(`PixelPress could not open ${file.name}. ${mediaError?.message ?? ''}`.trim());
        } finally {
          setLoadingMedia((count) => count - 1);
        }
        assetsRef.current = { ...assetsRef.current, [asset.id]: asset };
        setAssets((existing) => ({ ...existing, [asset.id]: asset }));
        const { doc: next, layer, lengthened } = addMediaLayer(docRef.current, asset, rest);
        commit(next);
        select(layer.id);
        tell(`added ${file.name}.`);
        return { layer: layerInfo(next, layer.id), ...(lengthened ? { note: `The video is now ${next.comp.duration} ms long to fit this clip.` } : {}) };
      }
      case 'update_layer': {
        const { doc: next, layer } = updateLayerCommand(current, args);
        commit(next);
        tell(`changed ${layer.name}.`);
        return layerInfo(next, layer.id);
      }
      case 'animate':
      case 'apply_preset': {
        const { doc: next, layer } = (tool === 'animate' ? animateCommand : presetCommand)(current, args);
        commit(next);
        select(layer.id);
        setExpanded((open) => ({ ...open, [layer.id]: true }));
        tell(`animated ${layer.name}.`);
        return layerInfo(next, layer.id);
      }
      case 'remove_layer': {
        const { doc: next, layer } = removeLayerCommand(current, args);
        commit(next);
        setSelection({ layerId: null, key: null, zoneId: null });
        tell(`removed ${layer.name}.`);
        return `Removed ${layer.name}. ${next.layers.length} layer${next.layers.length === 1 ? '' : 's'} left.`;
      }
      case 'set_speed_zones': {
        const { doc: next } = zonesCommand(current, args);
        commit(next);
        tell('changed the speed zones.');
        return { speedZones: describeDocument(next).speedZones, outputDuration: Math.round(outputDuration(next.comp.duration, next.zones)) };
      }
      case 'undo': {
        const steps = Math.max(1, Math.min(50, Math.round(Number(args.steps) || 1)));
        for (let step = 0; step < steps; step++) history.undo();
        tell(`undid ${steps} change${steps === 1 ? '' : 's'}.`);
        return `Undid ${steps} change${steps === 1 ? '' : 's'}. Call get_video to see the result.`;
      }
      case 'preview_frame':
        return previewFrame(args);
      case 'export_video': {
        if (args.download && !exportFormats[args.download]) throw new Error(`download must be one of ${Object.keys(exportFormats).join(', ')}.`);
        tell('is exporting the video.');
        const outcome = await exportNow(progress);
        const reply = {
          savedToLibrary: !outcome.saveError, file: outcome.name, format: outcome.format, bytes: outcome.blob.size,
          ...(outcome.saveError ? { saveError: outcome.saveError } : {}),
        };
        if (args.download) {
          const blob = await download(args.download, outcome);
          if (!blob) throw new Error(`The video was saved to the Library, but the ${exportFormats[args.download].label} download could not be made.`);
          reply.downloaded = `${fileBase(outcome.doc.comp.name)}.${exportFormats[args.download].extension}`;
        }
        tell(outcome.saveError ? 'exported the video.' : 'exported the video and saved it to your Library.');
        return reply;
      }
      default:
        throw new Error(`PixelPress does not know the command ${tool}. Reload PixelPress to update it.`);
    }
  };
  const bridge = useClaudeBridge(handleClaude);
  const claudeOn = bridge.state.status === 'connected';

  const empty = !layers.length && <div className="motion-empty">
    <Clapperboard size={30} />
    <h2>Build a video from images, GIFs, clips and shapes</h2>
    <p>Start a new video at the size you need, or add media to this {comp.width} × {comp.height} frame. You can drop files here.</p>
    <div className="motion-empty-actions">
      <button className="primary-button" onClick={() => setShowNew(true)}><FilePlus2 size={16} /> New video</button>
      <button className="secondary-button" onClick={() => mediaPicker.current?.click()}><ImagePlus size={16} /> Add media</button>
      <button className="secondary-button" onClick={loadExample}><Sparkles size={16} /> Open an example</button>
    </div>
  </div>;

  return <div className="motion-editor" hidden={hidden}>
    <input ref={mediaPicker} type="file" accept={mediaAccept} multiple hidden onChange={(event) => { addMedia(event.target.files); event.target.value = ''; }} />
    <input ref={replacePicker} type="file" accept={mediaAccept} hidden onChange={(event) => { replaceMedia(event.target.files[0]); event.target.value = ''; }} />
    <input ref={projectPicker} type="file" accept="application/zip,application/json,.zip,.json" hidden onChange={(event) => { openProject(event.target.files[0]); event.target.value = ''; }} />

    <div className="motion-toolbar" role="toolbar" aria-label="Motion tools">
      <div className="motion-tool-group">
        <button className="motion-tool" onClick={() => setShowNew(true)} title="Start a new video and choose its size"><FilePlus2 size={17} /><span>New</span></button>
        <span className="motion-tool-divider" aria-hidden="true" />
        <button className="motion-tool" onClick={() => mediaPicker.current?.click()} title="Add images, GIFs or videos"><ImagePlus size={17} /><span>Media</span></button>
        <button className="motion-tool" onClick={() => addShape('text')} title="Add text"><Type size={17} /><span>Text</span></button>
        <button className="motion-tool" onClick={() => addShape('rect')} title="Add rectangle"><Square size={17} /><span>Rectangle</span></button>
        <button className="motion-tool" onClick={() => addShape('ellipse')} title="Add ellipse"><Circle size={17} /><span>Ellipse</span></button>
        <span className="motion-tool-divider" aria-hidden="true" />
        <button className="motion-tool" onClick={() => addShape('light')} title="Add a light: glow, rays, lens flare, spotlight or vignette"><Sun size={17} /><span>Light</span></button>
        <button className="motion-tool" onClick={() => addShape('particles')} title="Add particles: sparkles, snow, bokeh, embers or confetti"><Sparkle size={17} /><span>Particles</span></button>
      </div>
      <div className="motion-tool-group">
        <button className={`motion-tool motion-claude ${bridge.state.status}`} onClick={() => setShowClaude(true)}
          title={claudeOn ? 'Claude is connected' : 'Make videos with Claude'}>
          <Bot size={17} /><span>Claude</span>{bridge.state.status !== 'off' && <i className="motion-claude-dot" aria-hidden="true" />}
        </button>
        <span className="motion-tool-divider" aria-hidden="true" />
        <button className="icon-button" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!history.canUndo} onClick={history.undo}><Undo2 size={17} /></button>
        <button className="icon-button" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!history.canRedo} onClick={history.redo}><Redo2 size={17} /></button>
        <button className="icon-button" title="Open project" aria-label="Open project" onClick={() => projectPicker.current?.click()}><FolderOpen size={17} /></button>
        <button className="icon-button" title="Save project file (.zip with media)" aria-label="Save project" disabled={!layers.length} onClick={saveProject}><Save size={17} /></button>
        <button className="primary-button motion-export-button" disabled={!layers.length || Boolean(exporting)} onClick={runExport}>
          {exporting ? <LoaderCircle className="spin" size={16} /> : <Zap size={16} />} Export video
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

    {showClaude && <ClaudeDialog bridge={bridge} onClose={() => setShowClaude(false)} />}
    {showNew && <NewVideoDialog current={comp} hasWork={layers.length > 0} onCreate={startNew} onClose={() => setShowNew(false)} />}
    {(exporting || result) && <ExportDialog doc={result?.doc ?? doc} exporting={exporting} result={result} downloads={downloads}
      onDownload={download} onCancel={() => abortRef.current?.abort()} onClose={() => setResult(null)}
      onAddToClips={() => { onAddToClips(new File([result.blob], result.name, { type: result.blob.type })); setResult(null); }}
      onConvert={() => onConvert(new File([result.blob], result.name, { type: result.blob.type }))} />}
  </div>;
}
