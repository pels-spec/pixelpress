import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Clapperboard, Copy, Download, Film, LoaderCircle, Plus, Scissors, Sparkles, Trash2, Zap } from 'lucide-react';
import { downloadBlob, isVideo, mediaType, prepareInPairs } from './files.js';
import { CropFields, EditorVersions, OverlayFields, VersionExportOptions, versionClip } from './EditorVersions.jsx';
import { versionLayouts } from './editor-framing.js';
import MotionEditor from './MotionEditor.jsx';
import { saveCreation } from './library.js';

const cropDefaults = { x: '', y: '', width: '', height: '' };
const videoAccept = 'video/mp4,video/webm,.mp4,.webm';
const defaultProfiles = {
  landscape: { sizes: [720], formats: ['mp4'] },
  portrait: { sizes: [720], formats: ['mp4'] },
};

function useObjectUrl(blob) {
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!blob) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setPreview({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return preview && preview.blob === blob ? preview.url : '';
}

function seconds(value) {
  return value === null ? 'end' : `${Number(Number(value).toFixed(2))}s`;
}

function CropPreview({ clip, url, videoRef, syncPreview }) {
  const x = Number(clip.crop.x);
  const y = Number(clip.crop.y);
  const width = clip.crop.width === '' ? clip.width - x : Number(clip.crop.width);
  const height = clip.crop.height === '' ? clip.height - y : Number(clip.crop.height);
  const showCrop = x >= 0 && y >= 0 && width > 0 && height > 0
    && x + width <= clip.width && y + height <= clip.height
    && (x || y || width !== clip.width || height !== clip.height);
  return <div className="editor-source" style={{ aspectRatio: `${clip.width} / ${clip.height}`, maxWidth: `min(100%, ${270 * clip.width / clip.height}px)` }}>
    <video key={clip.id} ref={videoRef} src={url || undefined} controls preload="metadata" aria-label="Source video preview"
      onLoadedMetadata={(event) => { if (Number(clip.start) > 0) event.currentTarget.currentTime = Number(clip.start); syncPreview(true); }}
      onPlay={() => syncPreview(true)} onPause={() => syncPreview(true)} onEnded={() => syncPreview(true)}
      onSeeking={() => syncPreview(true)} onTimeUpdate={() => syncPreview(false)} />
    {Boolean(showCrop) && <div className="crop-guide" aria-hidden="true" style={{
      left: `${x / clip.width * 100}%`, top: `${y / clip.height * 100}%`,
      width: `${width / clip.width * 100}%`, height: `${height / clip.height * 100}%`,
    }} />}
  </div>;
}

export default function VideoEditor({ hidden, mainRef, onConvert }) {
  const [mode, setMode] = useState('motion');
  const [clips, setClips] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [music, setMusic] = useState(null);
  const [musicVolume, setMusicVolume] = useState(25);
  const [keepAudio, setKeepAudio] = useState(true);
  const [layout, setLayout] = useState('source');
  const [compare, setCompare] = useState(false);
  const [profiles, setProfiles] = useState(defaultProfiles);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [results, setResults] = useState([]);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [zipping, setZipping] = useState(false);
  const picker = useRef(null);
  const musicPicker = useRef(null);
  const videoRef = useRef(null);
  const musicRef = useRef(null);
  const resultRef = useRef(null);
  const previewVideos = useRef({});
  const rendering = useRef(false);
  const selected = clips.find(({ id }) => id === selectedId);
  const index = clips.indexOf(selected);
  const sourceUrl = useObjectUrl(selected?.source);
  const result = results[previewIndex];
  const resultUrl = useObjectUrl(result?.blob);
  const musicUrl = useObjectUrl(music);
  const busy = loading || Boolean(status);
  const jobProfiles = compare ? Object.entries(profiles).flatMap(([layout, profile]) =>
    profile.formats.length ? profile.sizes.map((resolution) => ({ layout, resolution, formats: profile.formats })) : [])
    : [{ layout, formats: ['mp4'] }];
  const fileCount = jobProfiles.reduce((total, job) => total + job.formats.length, 0);

  useEffect(() => {
    if (hidden) {
      videoRef.current?.pause();
      musicRef.current?.pause();
      resultRef.current?.pause();
      for (const video of Object.values(previewVideos.current)) video?.pause();
    }
  }, [hidden]);

  const clearResults = () => {
    setResults([]);
    setPreviewIndex(0);
  };

  const syncPreview = (seek) => {
    const source = videoRef.current;
    if (!source?.readyState) return;
    for (const video of Object.values(previewVideos.current)) {
      if (!video?.readyState) continue;
      if (seek || Math.abs(video.currentTime - source.currentTime) > 0.15) video.currentTime = source.currentTime;
      if (source.paused || source.ended) video.pause();
      else if (video.paused) video.play().catch(() => {});
    }
  };

  const add = async (fileList) => {
    const files = Array.from(fileList);
    if (!files.length) return;
    setLoading(true);
    setError('');
    try {
      const { getVideoDetails } = await import('./video.js');
      const accepted = await prepareInPairs(files, async (file) => {
        const type = mediaType(file);
        if (!isVideo(type)) throw new Error('Choose an MP4 or WebM video.');
        const source = file.type === type ? file : file.slice(0, file.size, type);
        return {
          ...(await getVideoDetails(source, type)),
          id: crypto.randomUUID(), name: file.name, source, type,
          start: '', end: '', crop: { ...cropDefaults }, text: '', textPosition: 'bottom', transition: 'cut',
        };
      });
      const added = accepted.filter(({ status }) => status === 'fulfilled').map(({ value }) => value);
      if (added.length) {
        setClips((current) => [...current, ...added]);
        setSelectedId((current) => current ?? added[0].id);
        clearResults();
      }
      const failed = accepted.flatMap((item, i) => item.status === 'rejected' ? [files[i].name] : []);
      if (failed.length) setError(`Could not open ${failed.join(', ')}. Use readable MP4 or WebM videos.`);
    } catch (error) {
      setError(error.message || 'The local video editor could not start.');
    } finally {
      setLoading(false);
    }
  };

  const edit = (patch) => {
    clearResults();
    setClips((current) => current.map((clip) => clip.id === selectedId ? { ...clip, ...patch } : clip));
  };

  const move = (direction) => {
    if (index + direction < 0 || index + direction >= clips.length) return;
    const next = [...clips];
    next.splice(index, 1);
    next.splice(index + direction, 0, selected);
    setClips(next);
    clearResults();
  };

  const duplicate = () => {
    const copy = { ...selected, id: crypto.randomUUID(), transition: 'cut' };
    const next = [...clips];
    next.splice(index + 1, 0, copy);
    setClips(next);
    setSelectedId(copy.id);
    clearResults();
  };

  const remove = () => {
    setClips((current) => current.filter((clip) => clip.id !== selectedId));
    setSelectedId((clips[index + 1] ?? clips[index - 1])?.id ?? null);
    clearResults();
  };

  const split = () => {
    const cut = Number(videoRef.current?.currentTime.toFixed(3));
    const end = selected.end === '' ? selected.duration : Number(selected.end);
    if (!Number.isFinite(cut) || cut <= Number(selected.start) || (end !== null && cut >= end)) {
      setError('Move the preview playhead between the in and out points to split this clip.');
      return;
    }
    const right = { ...selected, id: crypto.randomUUID(), start: String(cut), transition: 'cut' };
    const next = [...clips];
    next.splice(index, 1, { ...selected, end: String(cut) }, right);
    setClips(next);
    setSelectedId(right.id);
    clearResults();
    setError('');
  };

  const changeProfile = (key, field, value) => {
    setProfiles((current) => {
      const values = current[key][field];
      const next = values.includes(value) ? values.filter((option) => option !== value) : [...values, value];
      return { ...current, [key]: { ...current[key], [field]: next } };
    });
    clearResults();
  };

  const render = async () => {
    if (!clips.length || !fileCount || rendering.current) return;
    rendering.current = true;
    setStatus('Starting the local video editor…');
    setError('');
    clearResults();
    try {
      const { exportEdit } = await import('./editor-export.js');
      const failures = [];
      for (const job of jobProfiles) {
        const jobName = compare ? `${versionLayouts[job.layout]} ${job.resolution}p` : '';
        const clipVersions = compare ? clips.map((clip) => versionClip(clip, job.layout)) : clips;
        try {
          await exportEdit(clipVersions, { music, musicVolume, keepAudio, ...job },
            (message) => setStatus(jobName ? `${jobName} · ${message}` : message),
            (format, blob, size) => {
              const name = compare ? `pixelpress-${job.layout}-${size.join('x')}.${format}` : 'pixelpress-edit.mp4';
              setResults((current) => [...current, { name, blob, format, size }]);
              saveCreation(blob, { name, width: size[0], height: size[1], source: 'clips' })
                .catch(() => setError('A render could not be saved to the Library. Download it before leaving.'));
            });
        } catch (error) {
          const message = error?.message || (typeof error === 'string' ? error : 'The video could not be exported.');
          failures.push(jobName ? `${jobName} — ${message}` : message);
        }
      }
      if (failures.length) setError(failures.join(' '));
    } catch (error) {
      setError(error.message || 'The video edit could not be exported.');
    } finally {
      rendering.current = false;
      setStatus('');
    }
  };

  const downloadExports = async () => {
    setZipping(true);
    try {
      const { default: JSZip } = await import('jszip');
      const archive = new JSZip();
      results.forEach(({ name, blob }) => archive.file(name, blob));
      downloadBlob(await archive.generateAsync({ type: 'blob', compression: 'STORE' }), 'pixelpress-video-exports.zip');
    } catch {
      setError('The ZIP could not be created. Download the exports individually.');
    } finally {
      setZipping(false);
    }
  };

  const motion = mode === 'motion';
  return <main className={`library-screen editor-screen${motion ? ' motion-mode' : ''}`} hidden={hidden} ref={mainRef} tabIndex={-1}>
    <header className="library-heading">
      <div>
        <h1>Video Editor</h1>
        <p>{motion ? 'Composite videos, GIFs, images, text and shapes with keyframes, color keying, loops and slow-motion sections.' : 'Arrange clips, add text and music, and export for landscape or portrait.'}</p>
        <div className="editor-mode-switch" role="group" aria-label="Editor mode">
          <button type="button" aria-pressed={motion} onClick={() => setMode('motion')}><Sparkles size={16} /> Motion</button>
          <button type="button" aria-pressed={!motion} onClick={() => setMode('clips')}><Film size={16} /> Clips{clips.length > 0 && <span className="queue-count">{clips.length}</span>}</button>
        </div>
      </div>
      {!motion && <button className="ghost-button" onClick={() => picker.current?.click()} disabled={busy}><Plus size={17} /> Add videos</button>}
    </header>
    <MotionEditor hidden={hidden || !motion} onConvert={onConvert} onAddToClips={(file) => { setMode('clips'); add([file]); }} />
    {!motion && <>
    <input ref={picker} type="file" accept={videoAccept} multiple hidden onChange={(event) => {
      add(event.target.files);
      event.target.value = '';
    }} />
    {loading && <p className="library-feedback editor-status" role="status"><LoaderCircle className="spin" size={17} /> Opening clips…</p>}
    {error && <p className="library-feedback error-line" role="alert">{error}</p>}
    {!clips.length ? <section className="library-empty">
      <Clapperboard size={34} />
      <h2>Start with a video</h2>
      <p>Choose one or more MP4 or WebM files to build a timeline.</p>
    </section> : <div className="editor-grid">
      <section className="settings-card editor-timeline" aria-label="Timeline">
        <h2>Timeline <span className="queue-count">{clips.length} {clips.length === 1 ? 'clip' : 'clips'}</span></h2>
        <ol className="editor-clips">
          {clips.map((clip, i) => <li key={clip.id}>
            <button type="button" aria-pressed={selectedId === clip.id} onClick={() => setSelectedId(clip.id)}>
              <Film size={17} />
              <span><strong>{clip.name}</strong><small>{seconds(clip.start)} – {seconds(clip.end === '' ? clip.duration : clip.end)}{i > 0 && clip.transition === 'fade' ? ' · Crossfade' : ''}</small></span>
            </button>
          </li>)}
        </ol>
        <div className="editor-actions">
          <button className="icon-button" title="Move clip earlier" aria-label="Move clip earlier" disabled={busy || index <= 0} onClick={() => move(-1)}><ArrowUp size={17} /></button>
          <button className="icon-button" title="Move clip later" aria-label="Move clip later" disabled={busy || index === clips.length - 1} onClick={() => move(1)}><ArrowDown size={17} /></button>
          <button className="icon-button" title="Duplicate clip" aria-label="Duplicate clip" disabled={busy || !selected} onClick={duplicate}><Copy size={17} /></button>
          <button className="icon-button" title="Remove clip" aria-label="Remove clip" disabled={busy || !selected} onClick={remove}><Trash2 size={17} /></button>
        </div>
        <p className="editor-help">Split on either side of an unwanted section, then remove that clip from the timeline.</p>
      </section>

      {selected && <section className="settings-card editor-clip-settings">
        <h2>{selected.name}</h2>
        <CropPreview clip={selected} url={sourceUrl} videoRef={videoRef} syncPreview={syncPreview} />
        <button className="row-convert" disabled={busy} onClick={split}><Scissors size={16} /> Split at playhead</button>
        <fieldset className="resize-controls editor-fields" disabled={busy}>
          <legend>Trim</legend>
          <div className="dimension-fields">
            <label>In point (seconds)<input type="number" min="0" step="any" placeholder="0" value={selected.start} onChange={(event) => edit({ start: event.target.value })} /></label>
            <label>Out point (seconds)<input type="number" min="0" step="any" placeholder={seconds(selected.duration)} value={selected.end} onChange={(event) => edit({ end: event.target.value })} /></label>
          </div>
          <small>Leave the out point blank to use the end of the video.</small>
        </fieldset>
        {!compare && <><CropFields clip={selected} disabled={busy} onChange={edit} /><OverlayFields clip={selected} disabled={busy} onChange={edit} /></>}
        {index > 0 && <label className="editor-label">Transition from previous clip
          <select disabled={busy} value={selected.transition} onChange={(event) => edit({ transition: event.target.value })}><option value="cut">Cut</option><option value="fade">Crossfade</option></select>
        </label>}
        {compare && !fileCount && <p className="editor-help">Select a size and format for at least one version.</p>}
      </section>}

      {compare && selected && <EditorVersions clip={selected} url={sourceUrl} disabled={busy} profiles={profiles}
        previewVideos={previewVideos} syncPreview={syncPreview} onChange={(layout, patch) => edit({
          versions: { ...selected.versions, [layout]: { ...selected.versions?.[layout], ...patch } },
        })} />}

      <section className="settings-card editor-export">
        <h2>Audio and export</h2>
        <fieldset className="resize-controls editor-fields" disabled={busy}>
          <legend>Background music</legend>
          <input ref={musicPicker} type="file" accept="audio/*,.m4a,.mp3,.wav,.flac,.ogg,.aac" hidden onChange={(event) => {
            const file = event.target.files[0];
            if (file) { setMusic(file); clearResults(); }
            event.target.value = '';
          }} />
          <button className="ghost-button" onClick={() => musicPicker.current?.click()}><Plus size={16} /> {music ? 'Replace music' : 'Add music'}</button>
          {music && <>
            <div className="editor-actions"><span className="editor-music-name">{music.name}</span><button className="icon-button" aria-label="Remove music" onClick={() => { setMusic(null); clearResults(); }}><Trash2 size={16} /></button></div>
            <audio ref={musicRef} controls src={musicUrl || undefined} aria-label="Music preview" preload="none" />
            <label className="editor-label">Music volume <strong>{musicVolume}%</strong><input className="range" type="range" min="0" max="100" value={musicVolume} style={{ '--range-progress': `${musicVolume}%` }}
              onChange={(event) => { setMusicVolume(Number(event.target.value)); clearResults(); }} /></label>
          </>}
          <label className="aspect-option"><input type="checkbox" checked={keepAudio} onChange={(event) => { setKeepAudio(event.target.checked); clearResults(); }} /> Keep original clip audio</label>
        </fieldset>
        <label className="aspect-option compare-toggle"><input type="checkbox" checked={compare} disabled={busy} onChange={(event) => {
          setCompare(event.target.checked);
          clearResults();
        }} /> Edit landscape and portrait side by side</label>
        {compare ? <VersionExportOptions profiles={profiles} onToggle={changeProfile} disabled={busy} /> : <label className="editor-label">Export layout
          <select disabled={busy} value={layout} onChange={(event) => { setLayout(event.target.value); clearResults(); }}>
            <option value="source">Match first clip</option><option value="landscape">Landscape (16:9)</option><option value="portrait">Portrait (9:16)</option><option value="square">Square (1:1)</option>
          </select>
        </label>}
        <button className="primary-button full" disabled={busy || !fileCount} onClick={render}>
          {status ? <LoaderCircle className="spin" size={17} /> : <Zap size={17} />} {status || (compare ? `Render ${fileCount} ${fileCount === 1 ? 'file' : 'files'}` : 'Render MP4')}
        </button>
        {status && <p className="sr-only" role="status">{status}</p>}
        {result && <div className="editor-result">
          <h3>{compare ? `${results.length} ${results.length === 1 ? 'export' : 'exports'} ready` : 'Export ready'}</h3>
          <p className="editor-help">Saved to your <a href="#library">Library</a>.</p>
          {compare && <label className="editor-label">Export preview
            <select value={previewIndex} onChange={(event) => setPreviewIndex(Number(event.target.value))}>
              {results.map((output, index) => <option key={output.name} value={index}>{output.name}</option>)}
            </select>
          </label>}
          <video ref={resultRef} controls src={resultUrl || undefined} preload="metadata" aria-label="Edited video preview" />
          <button className="primary-button full" onClick={() => downloadBlob(result.blob, result.name)}><Download size={16} /> Download {result.format === 'mp4' ? 'MP4' : 'WebM'}</button>
          {compare && results.length > 1 && <button className="secondary-button full" disabled={busy || zipping} onClick={downloadExports}><Download size={16} /> Download all as ZIP</button>}
          <button className="secondary-button full" onClick={() => onConvert(new File([result.blob], result.name, { type: result.blob.type }))}>Open in Converter</button>
        </div>}
      </section>
    </div>}
    </>}
  </main>;
}
