import React from 'react';
import { cropBounds, exportResolutions, framePlacement, versionLayouts, versionSize } from './editor-framing.js';

const defaultFraming = { fit: 'cover', x: 50, y: 50 };

export function versionClip(clip, layout) {
  return { ...clip, framing: defaultFraming, ...clip.versions?.[layout] };
}

export function CropFields({ clip, disabled, onChange }) {
  return <fieldset className="resize-controls editor-fields" disabled={disabled}>
    <legend>Crop</legend>
    <div className="dimension-fields editor-crop-fields">
      {Object.entries({ x: 'Left', y: 'Top', width: 'Width', height: 'Height' }).map(([key, label]) => <label key={key}>{label} (px)
        <input type="number" step="1" min={key === 'width' || key === 'height' ? '2' : '0'} value={clip.crop[key]}
          placeholder={key === 'width' ? clip.width : key === 'height' ? clip.height : '0'}
          onChange={(event) => onChange({ crop: { ...clip.crop, [key]: event.target.value } })} />
      </label>)}
    </div>
  </fieldset>;
}

export function OverlayFields({ clip, disabled, onChange }) {
  return <fieldset className="resize-controls editor-fields" disabled={disabled}>
    <legend>Text overlay</legend>
    <label className="editor-label">Overlay text
      <textarea value={clip.text} maxLength={180} rows={2} onChange={(event) => onChange({ text: event.target.value })} />
    </label>
    <label className="editor-label">Text position
      <select value={clip.textPosition} onChange={(event) => onChange({ textPosition: event.target.value })}>
        <option value="top">Top</option><option value="center">Centre</option><option value="bottom">Bottom</option>
      </select>
    </label>
  </fieldset>;
}

const percent = (value, total) => `${100 * value / total}%`;

function FramedPreview({ clip, layout, resolution, url, previewVideos, syncPreview }) {
  const size = versionSize(layout, resolution);
  const [width, height] = size;
  const crop = cropBounds(clip);
  const placement = crop && framePlacement(crop, size, clip.framing);
  const { source, target } = placement ?? {};
  return <div className={`version-canvas version-${layout}`} style={{ aspectRatio: `${width} / ${height}` }}>
    {placement ? <>
      <div className="version-window" style={{
        left: percent(target.x, width), top: percent(target.y, height),
        width: percent(target.width, width), height: percent(target.height, height),
      }}>
        <video key={clip.id} ref={(node) => { previewVideos.current[layout] = node; }}
          src={url || undefined} muted playsInline preload="metadata" aria-label={`${versionLayouts[layout]} preview`}
          onLoadedMetadata={() => syncPreview(true)} style={{
            left: percent(-source.x, source.width), top: percent(-source.y, source.height),
            width: percent(clip.width, source.width), height: percent(clip.height, source.height),
          }} />
      </div>
      {clip.text.trim() && <div className={`version-caption caption-${clip.textPosition}`} aria-hidden="true">{clip.text}</div>}
    </> : <p className="version-preview-error">Enter a crop inside the source frame.</p>}
  </div>;
}

export function EditorVersions({ clip, url, disabled, profiles, onChange, previewVideos, syncPreview }) {
  return <section className="editor-versions" aria-label="Landscape and portrait versions">
    <header>
      <h2>Landscape and portrait versions</h2>
      <p className="editor-help">Play the source to preview both versions. Each clip has separate framing, crop, and text for landscape and portrait.</p>
    </header>
    <div className="version-grid">
      {Object.entries(versionLayouts).map(([layout, label]) => {
        const visual = versionClip(clip, layout);
        const updateFraming = (patch) => onChange(layout, { framing: { ...visual.framing, ...patch } });
        return <section className="settings-card version-card" key={layout} aria-label={`${label} version`}>
          <h3>{label} <span>{layout === 'landscape' ? '16:9' : '9:16'}</span></h3>
          <FramedPreview clip={visual} layout={layout} resolution={profiles[layout].sizes[0] ?? 720} url={url}
            previewVideos={previewVideos} syncPreview={syncPreview} />
          <fieldset className="resize-controls editor-fields" disabled={disabled}>
            <legend>Framing</legend>
            <label className="editor-label">Fit
              <select value={visual.framing.fit} onChange={(event) => updateFraming({ fit: event.target.value })}>
                <option value="cover">Fill frame</option><option value="contain">Fit inside frame</option>
              </select>
            </label>
            <div className="version-sliders">
              {Object.entries({ x: 'Horizontal position', y: 'Vertical position' }).map(([axis, name]) => <label key={axis} className="editor-label">{name} <span aria-hidden="true">{visual.framing[axis]}%</span>
                <input className="range" type="range" min="0" max="100" value={visual.framing[axis]}
                  style={{ '--range-progress': `${visual.framing[axis]}%` }} onChange={(event) => updateFraming({ [axis]: Number(event.target.value) })} />
              </label>)}
            </div>
          </fieldset>
          <CropFields clip={visual} disabled={disabled} onChange={(patch) => onChange(layout, patch)} />
          <OverlayFields clip={visual} disabled={disabled} onChange={(patch) => onChange(layout, patch)} />
        </section>;
      })}
    </div>
  </section>;
}

export function VersionExportOptions({ profiles, onToggle, disabled }) {
  return Object.entries(versionLayouts).map(([layout, label]) => <fieldset key={layout} className="resize-controls editor-fields export-profile" disabled={disabled}>
    <legend>{label} exports</legend>
    <div className="export-options">
      {exportResolutions.map((resolution) => {
        const [width, height] = versionSize(layout, resolution);
        return <label key={resolution}>
          <input type="checkbox" checked={profiles[layout].sizes.includes(resolution)}
            aria-label={`${label} ${width} by ${height}`}
            onChange={() => onToggle(layout, 'sizes', resolution)} /> {width} × {height}
        </label>;
      })}
    </div>
    <div className="export-options export-formats">
      {['mp4', 'webm'].map((format) => <label key={format}>
        <input type="checkbox" checked={profiles[layout].formats.includes(format)}
          aria-label={`${label} ${format === 'mp4' ? 'MP4' : 'WebM'}`}
          onChange={() => onToggle(layout, 'formats', format)} /> {format === 'mp4' ? 'MP4' : 'WebM'}
      </label>)}
    </div>
  </fieldset>);
}
