import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Bot, Check, Copy, Download, Film, LoaderCircle, Plug, Sparkles, Unplug, X } from 'lucide-react';
import { claudePrompt, claudeSetupPrompt, defaultBridgePort, needsOriginSetting, serverFile } from './claude-prompt.js';
import { createDocument, videoPresets } from './motion.js';
import { exportFormats } from './motion-render.js';
import { formatMs } from './motion-ui.js';

function Dialog({ title, icon: Icon, onClose, children, wide, busy }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('input, button, select')?.focus();
    const escape = (event) => { if (event.key === 'Escape' && !busy) onClose?.(); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose, busy]);
  return <div className="motion-export" role="dialog" aria-modal="true" aria-label={title} onPointerDown={(event) => { if (event.target === event.currentTarget && !busy) onClose?.(); }}>
    <div className={`motion-export-card${wide ? ' wide' : ''}`} ref={ref}>
      <header>
        <h2><Icon size={18} /> {title}</h2>
        {onClose && !busy && <button className="icon-button" aria-label="Close" onClick={onClose}><X size={17} /></button>}
      </header>
      {children}
    </div>
  </div>;
}

function Shape({ width, height }) {
  const scale = 34 / Math.max(width, height);
  return <span className="nv-shape" aria-hidden="true"><span style={{ width: width * scale, height: height * scale }} /></span>;
}

export function NewVideoDialog({ current, hasWork, onCreate, onClose }) {
  const [name, setName] = useState('Untitled video');
  const [size, setSize] = useState('1920x1080');
  const [custom, setCustom] = useState({ width: current.width, height: current.height });
  const [seconds, setSeconds] = useState(5);
  const [fps, setFps] = useState(30);
  const [transparent, setTransparent] = useState(false);
  const [background, setBackground] = useState(current.background ?? '#10231b');
  const [width, height] = size === 'custom' ? [custom.width, custom.height] : size.split('x').map(Number);
  const valid = width >= 16 && height >= 16 && width <= 3840 && height <= 3840 && seconds >= 0.2 && seconds <= 120;

  const create = (event) => {
    event.preventDefault();
    if (!valid) return;
    if (hasWork && !window.confirm('Start a new video? Layers in the current video that are not saved as a project will be lost.')) return;
    onCreate(createDocument({
      name: name.trim() || 'Untitled video', width: Math.round(width), height: Math.round(height),
      duration: Math.round(seconds * 1000), fps, background, transparent,
    }));
  };

  return <Dialog title="New video" icon={Sparkles} onClose={onClose} wide>
    <form className="nv-form" onSubmit={create}>
      <label className="editor-label">Name<input className="nv-input" value={name} onChange={(event) => setName(event.target.value)} /></label>
      <fieldset className="nv-sizes">
        <legend>Size</legend>
        {videoPresets.map((preset) => {
          const [w, h] = preset.size.split('x').map(Number);
          return <label key={preset.size} className={`nv-size ${size === preset.size ? 'selected' : ''}`}>
            <input type="radio" name="size" value={preset.size} checked={size === preset.size} onChange={() => setSize(preset.size)} />
            <Shape width={w} height={h} />
            <span><strong>{preset.label}</strong><small>{w} × {h}</small><small>{preset.detail}</small></span>
          </label>;
        })}
        <label className={`nv-size ${size === 'custom' ? 'selected' : ''}`}>
          <input type="radio" name="size" value="custom" checked={size === 'custom'} onChange={() => setSize('custom')} />
          <Shape width={custom.width || 1} height={custom.height || 1} />
          <span><strong>Custom</strong>
            <span className="nv-custom">
              <input type="number" aria-label="Custom width" min={16} max={3840} value={custom.width} onFocus={() => setSize('custom')} onChange={(event) => setCustom({ ...custom, width: Number(event.target.value) })} />
              ×
              <input type="number" aria-label="Custom height" min={16} max={3840} value={custom.height} onFocus={() => setSize('custom')} onChange={(event) => setCustom({ ...custom, height: Number(event.target.value) })} />
            </span>
          </span>
        </label>
      </fieldset>
      <div className="nv-row">
        <label className="editor-label">Length (seconds)<input className="nv-input" type="number" min={0.2} max={120} step="any" value={seconds} onChange={(event) => setSeconds(Number(event.target.value))} /></label>
        <label className="editor-label">Frame rate
          <select value={fps} onChange={(event) => setFps(Number(event.target.value))}>
            {[24, 25, 30, 50, 60].map((value) => <option key={value} value={value}>{value} FPS</option>)}
          </select>
        </label>
      </div>
      <fieldset className="nv-background">
        <legend>Background</legend>
        <label className="aspect-option"><input type="checkbox" checked={transparent} onChange={(event) => setTransparent(event.target.checked)} /> Transparent background</label>
        {transparent
          ? <p className="editor-help">Export as WebM, MOV, WebP or GIF to keep the transparency. MP4 can’t store it and uses the color below instead.</p>
          : null}
        <label className="mi-color">{transparent ? 'Color for MP4' : 'Color'}<span><input type="color" value={background} onChange={(event) => setBackground(event.target.value)} /><code>{background}</code></span></label>
      </fieldset>
      {!valid && <p className="error-line">Use a size from 16 to 3840 px and a length from 0.2 to 120 seconds.</p>}
      <button className="primary-button full" type="submit" disabled={!valid}><Sparkles size={16} /> Create {width} × {height} video</button>
    </form>
  </Dialog>;
}

// Shows export progress, then the saved video with a format choice for downloading.
export function ExportDialog({ doc, exporting, result, downloads, onDownload, onCancel, onClose, onAddToClips, onConvert }) {
  const formats = Object.entries(exportFormats);
  const [format, setFormat] = useState(result?.format ?? 'mp4');
  const url = useMemo(() => result ? URL.createObjectURL(result.blob) : '', [result]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => { if (result) setFormat(result.format); }, [result]);
  const preparing = downloads.preparing;
  const transparent = doc.comp.transparent;

  if (exporting && !result) {
    return <Dialog title="Exporting video" icon={Film} busy>
      <p role="status">{exporting.message}</p>
      <div className="motion-progress"><span style={{ width: `${Math.round(exporting.progress * 100)}%` }} /></div>
      <button className="secondary-button full" onClick={onCancel}>Cancel</button>
    </Dialog>;
  }
  if (!result) return null;
  return <Dialog title="Video ready" icon={Film} onClose={preparing ? undefined : onClose} busy={Boolean(preparing)}>
    <video className={transparent ? 'transparent-preview' : ''} src={url} controls autoPlay loop muted aria-label="Exported video" />
    <p className={`motion-saved ${result.saveError ? 'error-line' : ''}`} role="status">
      {result.saveError
        ? result.saveError
        : <><Check size={15} /> Saved to your <a href="#library">Library</a> as {result.name}</>}
    </p>
    <p className="editor-help">{doc.comp.width} × {doc.comp.height} · {doc.comp.fps} FPS · {formatMs(result.duration)}{transparent ? ' · transparent background' : ''}</p>

    <fieldset className="dl-formats" disabled={Boolean(preparing)}>
      <legend>Download as</legend>
      {formats.map(([key, spec]) => <label key={key} className={`dl-format ${format === key ? 'selected' : ''}`}>
        <input type="radio" name="download-format" value={key} checked={format === key} onChange={() => setFormat(key)} />
        <span><strong>{spec.label}{downloads.ready[key] ? ' · ready' : ''}</strong><small>{transparent && !spec.alpha ? 'Plays everywhere. Uses the background color instead of transparency.' : spec.detail}</small></span>
      </label>)}
    </fieldset>
    {preparing && <div role="status">
      <p className="editor-help">{preparing.message}</p>
      <div className="motion-progress"><span style={{ width: `${Math.round(preparing.progress * 100)}%` }} /></div>
    </div>}
    {downloads.error && <p className="error-line" role="alert">{downloads.error}</p>}
    <button className="primary-button full" disabled={Boolean(preparing)} onClick={() => onDownload(format)}>
      {preparing ? <LoaderCircle className="spin" size={16} /> : <Download size={16} />} {preparing ? 'Preparing…' : `Download ${exportFormats[format].label}`}
    </button>
    {preparing && <button className="secondary-button full" onClick={onCancel}>Cancel</button>}
    {!preparing && <>
      <a className="secondary-button full motion-library-link" href="#library"><Archive size={15} /> Open Library</a>
      <button className="secondary-button full" onClick={onAddToClips}>Add to clip timeline</button>
      <button className="secondary-button full" onClick={onConvert}>Open in Converter</button>
    </>}
  </Dialog>;
}

function CopyBlock({ label, text, rows = 4 }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return <div className="cl-copy">
    <div className="cl-copy-head">
      <span>{label}</span>
      <button type="button" className="secondary-button" onClick={copy}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy'}</button>
    </div>
    <textarea readOnly rows={rows} value={text} aria-label={label} onFocus={(event) => event.target.select()} />
  </div>;
}

const statusText = {
  off: 'Not connected',
  connecting: 'Connecting…',
  waiting: 'Waiting for Claude to start the PixelPress server…',
  connected: 'Connected to Claude',
  error: 'Not connected',
};

export function ClaudeDialog({ bridge, onClose }) {
  const { settings, state, connect, disconnect } = bridge;
  const [port, setPort] = useState(settings.port || defaultBridgePort);
  const [code, setCode] = useState(settings.code);
  const [setup, setSetup] = useState('claude');
  const { origin } = window.location;
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
  const serverUrl = `${origin}/mcp/${serverFile}`;
  const serverPath = `C:\\Users\\YOUR-NAME\\.pixelpress\\${serverFile}`;
  const env = needsOriginSetting(origin) ? { PIXELPRESS_ORIGINS: origin } : null;
  const active = state.status !== 'off' && state.status !== 'error';
  const desktopConfig = JSON.stringify({ mcpServers: { pixelpress: { command: 'node', args: [serverPath], ...(env ? { env } : {}) } } }, null, 2);
  const codeCommand = `claude mcp add --scope user${env ? ` -e PIXELPRESS_ORIGINS=${origin}` : ''} pixelpress -- node "${serverPath}"`;
  const valid = /^[A-Za-z2-9]{4}-?[A-Za-z2-9]{4}$/.test(code.trim()) && port > 0 && port < 65536;
  const submit = (event) => {
    event.preventDefault();
    if (!valid) return;
    const clean = code.trim().toUpperCase().replace(/^(.{4})-?(.{4})$/, '$1-$2');
    setCode(clean);
    connect(Number(port), clean);
  };
  return <Dialog title="Make videos with Claude" icon={Bot} onClose={onClose} wide>
    <p className="nv-help">Claude can build videos in this editor for you: add your images and videos, write text, animate layers and export to your Library. It works through the PixelPress MCP server on your computer, which only talks to this tab over 127.0.0.1. Your media stays on your computer, but the preview frames Claude checks and the details of your video are sent to Claude.</p>

    <section className="cl-step">
      <h3><span>1</span> Add the PixelPress server to Claude</h3>
      <div className="editor-mode-switch cl-tabs" role="group" aria-label="How to set up">
        <button type="button" aria-pressed={setup === 'claude'} onClick={() => setSetup('claude')}>Let Claude set it up</button>
        <button type="button" aria-pressed={setup === 'desktop'} onClick={() => setSetup('desktop')}>Claude Desktop</button>
        <button type="button" aria-pressed={setup === 'code'} onClick={() => setSetup('code')}>Claude Code</button>
      </div>
      {setup === 'claude' && <>
        <CopyBlock label="Paste into Claude Code, or Claude Desktop with file or terminal access" text={claudeSetupPrompt(origin)} rows={8} />
        <p className="nv-help">Claude downloads the server from this site, checks it, and adds it to its settings. If it can't change files where you paste this, it gives you the steps instead. Then restart Claude.</p>
      </>}
      {setup !== 'claude' && <>
        <p className="nv-help">
          <a className="secondary-button cl-download" href={serverUrl} download={serverFile}><Download size={15} /> Download {serverFile}</a>
          {' '}Save it in a folder named <code>.pixelpress</code> in your user folder. Needs Node.js 18 or later.
        </p>
        {setup === 'desktop'
          ? <CopyBlock label="Add to claude_desktop_config.json (Settings → Developer → Edit config), change YOUR-NAME to your user name, then restart Claude" text={desktopConfig} rows={9} />
          : <CopyBlock label="Run in a terminal, changing YOUR-NAME to your user name" text={codeCommand} rows={2} />}
        <p className="nv-help">On a Mac, the path is <code>/Users/YOUR-NAME/.pixelpress/{serverFile}</code>.</p>
      </>}
      {!local && <p className="nv-help">When you connect, your browser may ask to let this site reach devices on your local network. Choose <strong>Allow</strong>: that's how this page talks to the server on your computer. Use Chrome, Edge or Firefox.</p>}
    </section>

    <section className="cl-step">
      <h3><span>2</span> Connect this tab</h3>
      <p className="nv-help">Ask Claude to connect to PixelPress. It will give you a code.</p>
      <form className="cl-connect" onSubmit={submit}>
        <label className="editor-label">Code
          <input className="nv-input cl-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="ABCD-1234" autoComplete="off" spellCheck={false} disabled={active} />
        </label>
        <label className="editor-label cl-port">Port
          <input className="nv-input" type="number" min={1} max={65535} value={port} onChange={(event) => setPort(event.target.value)} disabled={active} />
        </label>
        {active
          ? <button type="button" className="secondary-button" onClick={disconnect}><Unplug size={16} /> Disconnect</button>
          : <button type="submit" className="primary-button" disabled={!valid}><Plug size={16} /> Connect</button>}
      </form>
      <p className={`cl-status ${state.status}`} role="status">
        {(state.status === 'connecting' || state.status === 'waiting') && <LoaderCircle className="spin" size={15} />}
        {state.status === 'connected' && <Check size={15} />}
        {statusText[state.status]}{state.activity ? ` · Claude is working (${state.activity.replace(/_/g, ' ')})` : ''}
        {state.message && <span className="cl-status-message">{state.message}</span>}
      </p>
    </section>

    <section className="cl-step">
      <h3><span>3</span> Paste this prompt into Claude</h3>
      <CopyBlock label="Add what you want at the end: what the video shows, its size, length and any files to use" text={claudePrompt('')} rows={7} />
    </section>
  </Dialog>;
}
