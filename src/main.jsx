import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Archive,
  Check,
  ChevronDown,
  Download,
  FileImage,
  Film,
  ImagePlus,
  LoaderCircle,
  Lock,
  RotateCcw,
  Settings2,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
  Zap,
} from 'lucide-react';
import './styles.css';
import { downloadName, resizeDimensions } from './resize.js';
import { convertAnimatedGif, getGifDimensions } from './animated-webp.js';
import { downloadBlob, fileAccept, formatBytes, formatLabels, isVideo, mediaType, outputFormats, prepareInPairs, supportedFormat } from './files.js';
import { saveConversion } from './library.js';
import Library from './Library.jsx';
import VideoEditor from './VideoEditor.jsx';

const defaultClip = { start: '', duration: '', fps: 12 };
let nativeAvifSupport;

function currentScreen() {
  if (window.location.hash === '#library') return 'library';
  if (window.location.hash === '#editor') return 'editor';
  return 'converter';
}

async function getDimensions(file) {
  const bitmap = await createImageBitmap(file);
  const dimensions = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return dimensions;
}

async function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function supportsNativeAvif() {
  if (!nativeAvifSupport) {
    const probe = document.createElement('canvas');
    probe.width = probe.height = 1;
    nativeAvifSupport = canvasToBlob(probe, 'image/avif', 0.8).then((blob) => blob?.type === 'image/avif');
  }
  return nativeAvifSupport;
}

async function convertImage(file, type, format, quality, dimensions) {
  if (type === 'image/gif') return convertAnimatedGif(file, quality, dimensions);
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  const context = canvas.getContext('2d', { alpha: true, willReadFrequently: format === 'avif' });
  try {
    if (!context) throw new Error('The browser could not create a canvas for this image.');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }

  if (format === 'webp') {
    const blob = await canvasToBlob(canvas, 'image/webp', quality / 100);
    if (!blob || blob.type !== 'image/webp') throw new Error('WebP encoding is unavailable in this browser.');
    return blob;
  }

  if (await supportsNativeAvif()) {
    const nativeBlob = await canvasToBlob(canvas, 'image/avif', quality / 100);
    if (nativeBlob?.type === 'image/avif') return nativeBlob;
  }

  const { encode } = await import('@jsquash/avif');
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const encoded = await encode(imageData, {
    quality,
    qualityAlpha: quality,
    chromaDeltaQ: false,
    denoiseLevel: 0,
    tileColsLog2: 0,
    tileRowsLog2: 0,
    speed: 6,
    subsample: 1,
    tune: 0,
  });
  return new Blob([encoded], { type: 'image/avif' });
}

function ResizeControls({ value, onChange, disabled = false, compact = false }) {
  return <fieldset className="resize-controls" disabled={disabled}>
    <legend>Resize in pixels</legend>
    <div className="dimension-fields">
      <label>Width (px)<input type="number" min="1" max="16383" step="1" placeholder="Auto" value={value.width} onChange={(event) => onChange({ ...value, width: event.target.value })} /></label>
      <label>Height (px)<input type="number" min="1" max="16383" step="1" placeholder="Auto" value={value.height} onChange={(event) => onChange({ ...value, height: event.target.value })} /></label>
    </div>
    <label className="aspect-option"><input type="checkbox" checked={value.keepAspect} onChange={(event) => onChange({ ...value, keepAspect: event.target.checked })} /> Keep aspect ratio</label>
    {!compact && <small>Leave both blank for original size. Set one to scale proportionally. Set both to fit inside a box, or turn off aspect ratio for an exact size.</small>}
    {(value.width || value.height) && <button className="reset-size" type="button" onClick={() => onChange({ width: '', height: '', keepAspect: true })}>Reset to original</button>}
  </fieldset>;
}

function DimensionPreview({ image }) {
  try {
    const size = resizeDimensions(image.width, image.height, image.resize);
    return <p className="dimension-preview">Output: {size.width} × {size.height} px</p>;
  } catch (error) {
    return <p className="error-line" role="alert">{error.message}</p>;
  }
}

function ClipControls({ image, onChange, disabled }) {
  const { clip, duration } = image;
  return <fieldset className="resize-controls clip-controls" disabled={disabled}>
    <legend>Video clip</legend>
    <div className="dimension-fields">
      <label>Start (seconds)<input type="number" min="0" step="any" placeholder="0" value={clip.start} onChange={(event) => onChange({ ...clip, start: event.target.value })} /></label>
      <label>Length (seconds)<input type="number" min="0" step="any" placeholder="To end" value={clip.duration} onChange={(event) => onChange({ ...clip, duration: event.target.value })} /></label>
      <label>Frame rate (FPS)<input type="number" min="1" max="30" step="1" value={clip.fps} onChange={(event) => onChange({ ...clip, fps: event.target.value })} /></label>
    </div>
    <small>{duration ? `Source is ${Number(duration.toFixed(2))} seconds. ` : ''}Leave length blank to use the rest of the video. Animations play without audio.</small>
  </fieldset>;
}

function QueueThumbnail({ image }) {
  const [unavailable, setUnavailable] = useState(false);
  return <div className="thumbnail-wrap">
    {isVideo(image.type)
      ? unavailable ? <Film aria-label="Video" size={21} /> : <video src={image.previewUrl} preload="metadata" muted playsInline aria-hidden="true" onError={() => setUnavailable(true)} />
      : <img src={image.previewUrl} alt="" loading="lazy" decoding="async" />}
  </div>;
}

function App() {
  const [screen, setScreen] = useState(currentScreen);
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [images, setImages] = useState([]);
  const [bulkFormat, setBulkFormat] = useState('webp');
  const [bulkQuality, setBulkQuality] = useState(82);
  const [bulkResize, setBulkResize] = useState({ width: '', height: '', keepAspect: true });
  const [dragging, setDragging] = useState(false);
  const [addingFiles, setAddingFiles] = useState(0);
  const [notice, setNotice] = useState('');
  const [isZipping, setIsZipping] = useState(false);
  const [conversionProgress, setConversionProgress] = useState(null);
  const inputRef = useRef(null);
  const mainRef = useRef(null);
  const convertingRef = useRef(false);
  const previewUrls = useRef(new Set());
  const queueVersion = useRef(0);
  const shouldFocusPage = useRef(false);

  const isConverting = Boolean(conversionProgress);
  const readyImages = images.filter((image) => image.outputBlob);
  const selectedImages = images.filter((image) => image.selected);
  const hasVideo = images.some((image) => isVideo(image.type));
  const totalInputSize = images.reduce((sum, image) => sum + image.file.size, 0);
  const totalOutputSize = readyImages.reduce((sum, image) => sum + image.outputSize, 0);
  const completedInputSize = readyImages.reduce((sum, image) => sum + image.file.size, 0);
  const matchesBulkSettings = (image) => image.format === supportedFormat(image.type, bulkFormat)
    && (image.format === 'gif' || image.quality === bulkQuality)
    && image.resize.width === bulkResize.width && image.resize.height === bulkResize.height
    && image.resize.keepAspect === bulkResize.keepAspect;
  const bulkPending = selectedImages.some((image) => !matchesBulkSettings(image));

  useEffect(() => {
    const showScreen = () => {
      shouldFocusPage.current = true;
      setScreen(currentScreen());
    };
    window.addEventListener('hashchange', showScreen);
    return () => window.removeEventListener('hashchange', showScreen);
  }, []);
  useEffect(() => {
    if (!shouldFocusPage.current) return;
    shouldFocusPage.current = false;
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [screen]);
  useEffect(() => {
    const current = new Set(images.map((image) => image.previewUrl));
    previewUrls.current.forEach((url) => {
      if (!current.has(url)) URL.revokeObjectURL(url);
    });
    previewUrls.current = current;
  }, [images]);
  useEffect(() => () => previewUrls.current.forEach(URL.revokeObjectURL), []);

  const addFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const validFiles = files.map((file) => ({ file, type: mediaType(file) })).filter(({ type }) => type);
    const unsupported = files.length - validFiles.length;
    setNotice(unsupported ? 'Choose JPG, PNG, WebP, GIF, MP4, or WebM files.' : '');
    if (!validFiles.length) return;

    if (screen !== 'converter') window.location.hash = 'converter';
    const version = queueVersion.current;
    setAddingFiles((current) => current + validFiles.length);
    const prepared = await prepareInPairs(validFiles, async ({ file, type }) => {
      const source = file.type === type ? file : file.slice(0, file.size, type);
      const dimensions = isVideo(type)
        ? await (await import('./video.js')).getVideoDetails(source, type)
        : type === 'image/gif' ? await getGifDimensions(source) : await getDimensions(source);
      return {
        id: crypto.randomUUID(),
        file,
        source,
        type,
        ...dimensions,
        previewUrl: URL.createObjectURL(source),
        outputBaseName: file.name.replace(/\.[^.]+$/, ''),
        format: supportedFormat(type, bulkFormat),
        quality: bulkQuality,
        resize: { ...bulkResize },
        clip: { ...defaultClip },
        selected: true,
        status: 'idle',
        outputBlob: null,
        outputSize: 0,
        error: '',
      };
    });
    setAddingFiles((current) => current - validFiles.length);
    const added = prepared.filter((result) => result.status === 'fulfilled').map((result) => result.value);
    if (version !== queueVersion.current) {
      added.forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl));
      return;
    }
    setImages((current) => [...current, ...added]);
    const unreadable = prepared.flatMap((result, index) => result.status === 'rejected'
      ? [`${validFiles[index].file.name} (${result.reason?.message || 'could not read file'})`]
      : []);
    if (unsupported || unreadable.length) {
      setNotice([
        unsupported ? `Skipped ${unsupported} unsupported ${unsupported === 1 ? 'file' : 'files'}.` : '',
        unreadable.length ? `Could not open ${unreadable.join(', ')}.` : '',
      ].filter(Boolean).join(' '));
    }
  };

  const updateImage = (id, patch) => setImages((current) => current.map((image) => {
    if (image.id !== id) return image;
    if (isConverting) return image;
    const settingsChanged = ['format', 'quality', 'resize', 'clip'].some((key) => key in patch);
    return {
      ...image,
      ...patch,
      ...(settingsChanged ? { status: 'idle', outputBlob: null, outputSize: 0, savePending: null, error: '' } : {}),
    };
  }));

  const applyBulkSettings = () => {
    if (isConverting) return;
    try {
      selectedImages.forEach((image) => resizeDimensions(image.width, image.height, bulkResize));
    } catch (error) { setNotice(error.message); return; }
    setImages((current) => current.map((image) => {
      if (!image.selected || matchesBulkSettings(image)) return image;
      return { ...image, format: supportedFormat(image.type, bulkFormat), quality: bulkQuality, resize: { ...bulkResize }, status: 'idle', outputBlob: null, outputSize: 0, savePending: null, error: '' };
    }));
    setNotice(`Settings applied to ${selectedImages.length} selected file${selectedImages.length === 1 ? '' : 's'}.`);
  };

  const removeImage = (id) => setImages((current) => current.filter((image) => image.id !== id));

  const clearAll = () => {
    queueVersion.current++;
    setImages([]);
    setNotice('');
  };

  const storeResult = async (entry, image, blob) => {
    await saveConversion(entry, image.source, blob);
  };

  const retrySave = async (image) => {
    const entry = image.savePending;
    const updateSave = (patch) => setImages((current) => current.map((item) =>
      item.savePending === entry ? { ...item, ...patch } : item));
    updateSave({ saving: true });
    try {
      await storeResult(entry, image, image.outputBlob);
      setLibraryRevision((current) => current + 1);
      updateSave({ saving: false, savePending: null });
      setNotice(`Saved ${entry.output.name} to your Library.`);
    } catch {
      updateSave({ saving: false });
      setNotice('Your browser could not save this conversion. Check available storage or download the file.');
    }
  };

  const convertTargets = async (targets) => {
    if (convertingRef.current || !targets.length) return;
    convertingRef.current = true;
    setNotice('');
    let converted = 0;
    let saved = 0;
    try {
      for (const [index, target] of targets.entries()) {
        setConversionProgress(`${index + 1} of ${targets.length}`);
        const updateTarget = (patch) => setImages((current) => current.map((image) =>
          image.id === target.id ? { ...image, ...patch } : image));
        updateTarget({ status: 'converting', error: '' });
        try {
          const dimensions = resizeDimensions(target.width, target.height, target.resize);
          const blob = isVideo(target.type)
            ? await (await import('./video.js')).convertVideo(target.source, target.type, target.format, target.quality, dimensions, target.clip, target.duration)
            : await convertImage(target.source, target.type, target.format, target.quality, dimensions);
          const entry = {
            id: crypto.randomUUID(),
            originalId: target.id,
            createdAt: Date.now(),
            original: { name: target.file.name, type: target.type, size: target.file.size, width: target.width, height: target.height },
            output: { name: downloadName(target.file.name, target.format, target.outputBaseName), type: blob.type, size: blob.size, ...dimensions },
          };
          let savePending = null;
          try {
            await storeResult(entry, target, blob);
            saved++;
          } catch {
            savePending = entry;
          }
          updateTarget({ status: 'done', outputBlob: blob, outputSize: blob.size, savePending, saving: false });
          converted++;
        } catch (error) {
          updateTarget({ status: 'error', error: error.message || 'Conversion failed.' });
        }
      }
      if (saved) setLibraryRevision((current) => current + 1);
      setNotice([
        saved ? `Saved ${saved} ${saved === 1 ? 'conversion' : 'conversions'} to your Library.` : '',
        converted > saved ? `${converted - saved} could not be saved. Download the converted files or retry saving.` : '',
        targets.length > converted ? `${targets.length - converted} could not be converted. Check the file details below.` : '',
      ].filter(Boolean).join(' '));
    } finally {
      convertingRef.current = false;
      setConversionProgress(null);
    }
  };

  const downloadImage = (image) => {
    downloadBlob(image.outputBlob, downloadName(image.file.name, image.format, image.outputBaseName));
  };

  const downloadAll = async () => {
    if (!readyImages.length) return;
    setIsZipping(true);
    try {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      const usedNames = new Set();
      readyImages.forEach((image) => {
        const desiredName = downloadName(image.file.name, image.format, image.outputBaseName);
        const extension = `.${image.format}`;
        const baseName = desiredName.slice(0, -extension.length);
        let name = desiredName;
        let copy = 2;
        while (usedNames.has(name.toLowerCase())) name = `${baseName} (${copy++})${extension}`;
        usedNames.add(name.toLowerCase());
        zip.file(name, image.outputBlob);
      });
      const archive = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      downloadBlob(archive, 'pixelpress-files.zip');
    } catch {
      setNotice('The ZIP could not be created. Download the converted files individually.');
    } finally {
      setIsZipping(false);
    }
  };

  const onDrop = (event) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const allSelected = images.length > 0 && images.every((image) => image.selected);

  return (
    <div className={`app-shell ${images.length ? 'has-images' : ''}`}>
      <header className="topbar">
        <a className="brand" href="#converter" aria-label="PixelPress home">
          <span className="brand-mark"><Sparkles size={19} strokeWidth={2.4} /></span>
          <span>PixelPress</span>
        </a>
        <nav className="main-nav" aria-label="PixelPress">
          <a href="#converter" aria-current={screen === 'converter' ? 'page' : undefined}>Converter</a>
          <a href="#editor" aria-current={screen === 'editor' ? 'page' : undefined}>Video Editor</a>
          <a href="#library" aria-current={screen === 'library' ? 'page' : undefined}>Library</a>
        </nav>
        <button className="ghost-button add-files" aria-label="Add files" onClick={() => inputRef.current?.click()}><ImagePlus size={17} /><span>Add files</span></button>
      </header>
      <input ref={inputRef} type="file" accept={fileAccept} multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ''; }} />
      <VideoEditor hidden={screen !== 'editor'} mainRef={screen === 'editor' ? mainRef : undefined} onConvert={(file) => addFiles([file])} />
      {screen === 'library' && <Library revision={libraryRevision} mainRef={mainRef} />}
      {screen === 'converter' && <main id="top" ref={mainRef} tabIndex={-1}>
        <section className="hero">
          <div className="eyebrow"><Zap size={14} fill="currentColor" /> Resize · Convert · Download</div>
          <h1>Smaller images.<br /><span>Sharper websites.</span></h1>
          <p>Resize images or turn videos into animations. Convert one file or a batch, right in your browser.</p>
        </section>

        <section
          className={`dropzone ${dragging ? 'is-dragging' : ''}`}
          role="button"
          tabIndex={0}
          aria-label="Add JPG, PNG, WebP, GIF, MP4, or WebM files"
          onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); inputRef.current?.click(); } }}
          onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
          onDrop={onDrop}
          onClick={() => inputRef.current?.click()}
        >
          <span className="upload-icon"><UploadCloud size={31} /></span>
          <div>
            <h2>Drop images or videos here</h2>
            <p>or <span>browse files</span> from your computer</p>
          </div>
          <small>JPG, PNG, WebP, GIF, MP4, WebM</small>
        </section>

        {addingFiles > 0 && <div className="notice" role="status"><LoaderCircle className="spin" size={17} /> Opening {addingFiles} {addingFiles === 1 ? 'file' : 'files'}…</div>}
        {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={18} /></button></div>}

        {images.length > 0 && (
          <section className="workspace">
            <div className="workspace-heading">
              <div>
                <p className="section-kicker">Conversion queue</p>
                <h2>{images.length} file{images.length === 1 ? '' : 's'} <span className="queue-count">{readyImages.length} converted</span></h2>
              </div>
              <button className="text-button danger" onClick={clearAll} disabled={isConverting}><Trash2 size={15} /> Clear all</button>
            </div>

            <div className="workspace-grid">
              <aside className="settings-card">
                <div className="card-title"><Settings2 size={18} /><div><h3>Bulk settings</h3><p>Apply to selected files</p></div></div>

                <span className="field-label" id="bulk-format-label">Output format</span>
                <div className="segmented" role="group" aria-labelledby="bulk-format-label">
                  {Object.entries(formatLabels).filter(([format]) => format !== 'gif' || hasVideo || bulkFormat === 'gif').map(([format, label]) =>
                    <button key={format} aria-pressed={bulkFormat === format} disabled={isConverting} className={bulkFormat === format ? 'active' : ''} onClick={() => setBulkFormat(format)}>{label}</button>)}
                </div>

                <div className="quality-heading"><label className="field-label" htmlFor="bulk-quality">Quality</label><strong>{bulkQuality}%</strong></div>
                <input id="bulk-quality" disabled={isConverting} className="range" type="range" min="10" max="100" value={bulkQuality} onChange={(event) => setBulkQuality(Number(event.target.value))} style={{ '--range-progress': `${(bulkQuality - 10) / 0.9}%` }} />
                <div className="range-labels"><span>Smaller file</span><span>Better quality</span></div>

                <ResizeControls value={bulkResize} onChange={setBulkResize} disabled={isConverting} />

                <p className="apply-hint">{bulkPending ? 'Apply changes to your selection, or convert with each file’s current settings.' : 'Select files to apply settings or convert them together.'}{bulkFormat === 'gif' && ' GIF output is available for video. Image files use WebP.'}</p>

                <button className="secondary-button full" onClick={applyBulkSettings} disabled={isConverting || !bulkPending}><RotateCcw size={16} /> Apply to {selectedImages.length} selected</button>
                <button className="primary-button full" onClick={() => convertTargets(selectedImages)} disabled={isConverting || !selectedImages.length}>
                  {isConverting ? <LoaderCircle className="spin" size={17} /> : <Zap size={17} fill="currentColor" />}
                  {isConverting ? `Converting ${conversionProgress}…` : `Convert selected (${selectedImages.length})`}
                </button>
                {isConverting && <span className="sr-only" role="status">Converting {conversionProgress}</span>}

                <div className="summary">
                  <div><span>{readyImages.length ? 'Originals converted' : 'Queue size'}</span><strong>{formatBytes(readyImages.length ? completedInputSize : totalInputSize)}</strong></div>
                  <div><span>Converted</span><strong>{readyImages.length ? formatBytes(totalOutputSize) : '—'}</strong></div>
                  <div><span>Saved</span><strong className="saving">{readyImages.length && totalOutputSize < completedInputSize ? `${Math.round((1 - totalOutputSize / completedInputSize) * 100)}%` : '—'}</strong></div>
                </div>
              </aside>

              <div className="queue-panel">
                <div className="queue-toolbar">
                  <label className="checkbox-label">
                    <input type="checkbox" disabled={isConverting} checked={allSelected} ref={(input) => { if (input) input.indeterminate = !allSelected && selectedImages.length > 0; }} onChange={(event) => {
                      const selected = event.target.checked;
                      setImages((current) => current.map((image) => ({ ...image, selected })));
                    }} />
                    <span className="custom-check" aria-hidden="true"><Check size={13} /></span>
                    Select all
                  </label>
                  <div className="selection-details">
                    <span>{selectedImages.length} selected</span>
                    <button className="text-button" disabled={isConverting || !selectedImages.length} onClick={() => setImages((current) => current.map((image) => ({ ...image, selected: false })))}>Clear selection</button>
                  </div>
                </div>

                <div className="image-list">
                  {images.map((image) => (
                    <article className={`image-row ${image.selected ? 'selected' : ''}`} key={image.id}>
                      <label className="row-check">
                        <input aria-label={`Select ${image.file.name}`} type="checkbox" disabled={isConverting} checked={image.selected} onChange={(event) => updateImage(image.id, { selected: event.target.checked })} />
                        <span className="custom-check" aria-hidden="true"><Check size={13} /></span>
                      </label>
                      <QueueThumbnail image={image} />
                      <div className="file-info">
                        <h3 title={image.file.name}>{image.file.name}</h3>
                        <p>{formatBytes(image.file.size)} <span>·</span> {image.width} × {image.height}</p>
                        {image.outputBlob && <div className="result-line"><Check size={12} /> {formatBytes(image.outputSize)} <span>·</span> {image.outputSize < image.file.size ? `${Math.round((1 - image.outputSize / image.file.size) * 100)}% smaller` : 'converted'}</div>}
                        {image.status === 'error' && <div className="error-line" role="alert">{image.error}</div>}
                        {image.savePending && <div className="error-line">Library save failed. <button className="retry-save" onClick={() => retrySave(image)} disabled={isConverting || image.saving}>{image.saving ? 'Saving…' : 'Retry save'}</button></div>}
                        <button className="row-convert" aria-label={`Convert ${image.file.name}`} disabled={isConverting} onClick={() => convertTargets([image])}>
                          {image.status === 'converting' ? <LoaderCircle className="spin" size={15} /> : <Zap size={15} />}
                          {image.status === 'converting' ? 'Converting…' : isVideo(image.type) ? 'Convert video' : 'Convert image'}
                        </button>
                      </div>
                      <div className="row-control format-control">
                        <span>Format</span>
                        <div className="select-wrap"><select aria-label={`Output format for ${image.file.name}`} disabled={isConverting || image.type === 'image/gif'} value={image.format} onChange={(event) => updateImage(image.id, { format: event.target.value })}>
                          {outputFormats(image.type).map((format) => <option key={format} value={format}>{formatLabels[format]}{image.type === 'image/gif' ? ' (animated)' : ''}</option>)}
                        </select><ChevronDown size={14} /></div>
                      </div>
                      <div className="row-control quality-control">
                        {image.format === 'gif' ? <span>GIF uses a colour palette</span> : <>
                          <span>Quality <b>{image.quality}%</b></span>
                          <input className="range small" aria-label={`Quality for ${image.file.name}`} disabled={isConverting} type="range" min="10" max="100" value={image.quality} onChange={(event) => updateImage(image.id, { quality: Number(event.target.value) })} style={{ '--range-progress': `${(image.quality - 10) / 0.9}%` }} />
                        </>}
                      </div>
                      <label className="row-control rename-control">
                        <span>Download filename</span>
                        <span className="filename-field"><input aria-label={`Download filename for ${image.file.name}`} disabled={isConverting} value={image.outputBaseName} onChange={(event) => updateImage(image.id, { outputBaseName: event.target.value })} /><b>.{image.format}</b></span>
                      </label>
                      <div className="row-actions">
                        {image.outputBlob
                          ? <button className="icon-button success" title="Download converted file" aria-label={`Download converted ${image.file.name}`} onClick={() => downloadImage(image)}><Download size={18} /></button>
                          : <span className="file-type">{formatLabels[image.type.split('/')[1]] || (image.type === 'image/jpeg' ? 'JPG' : image.type.split('/')[1].toUpperCase())}</span>}
                        <button className="icon-button" title="Remove file" aria-label={`Remove ${image.file.name}`} disabled={isConverting} onClick={() => removeImage(image.id)}><X size={18} /></button>
                      </div>
                      <div className="row-resize">
                        <ResizeControls compact value={image.resize} onChange={(resize) => updateImage(image.id, { resize })} disabled={isConverting} />
                        <DimensionPreview image={image} />
                        {isVideo(image.type) && <ClipControls image={image} onChange={(clip) => updateImage(image.id, { clip })} disabled={isConverting} />}
                      </div>
                    </article>
                  ))}
                </div>

                {readyImages.length > 0 && (
                  <div className="download-bar">
                    <div className="download-copy"><span className="download-icon"><Archive size={20} /></span><div><strong>{readyImages.length} file{readyImages.length === 1 ? '' : 's'} converted</strong><small>{formatBytes(totalOutputSize)} total</small></div></div>
                    <button className="download-button" onClick={downloadAll} disabled={isZipping}>{isZipping ? <LoaderCircle className="spin" size={17} /> : <Download size={17} />} Download all as ZIP</button>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {images.length === 0 && (
          <section className="benefits">
            <div><span><Lock size={19} /></span><h3>100% private</h3><p>Files are processed locally and never uploaded.</p></div>
            <div><span><Zap size={19} /></span><h3>One file or a batch</h3><p>Choose which files to convert and set options for each.</p></div>
            <div><span><FileImage size={19} /></span><h3>Modern formats</h3><p>Choose efficient WebP or next-gen AVIF.</p></div>
          </section>
        )}
      </main>}

      <footer><span>PixelPress</span><p>Private image and video conversion, right in your browser.</p></footer>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
