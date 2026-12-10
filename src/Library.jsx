import React, { useEffect, useState } from 'react';
import { Archive, Download, Film, Image, LoaderCircle, Trash2 } from 'lucide-react';
import { downloadBlob, formatBytes, isVideo } from './files.js';
import { deleteConversion, listConversions, readLibraryFile } from './library.js';

function FilePreview({ id, file, label }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let objectUrl;
    readLibraryFile(id).then((blob) => {
      if (!active) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => {
      if (active) setError('This preview could not be loaded.');
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);

  const onError = () => setError('Your browser can’t preview this file.');
  return <div className="library-preview">
    {error ? <p>{error}</p> : !url ? <LoaderCircle className="spin" size={20} aria-label="Loading preview" /> : isVideo(file.type)
      ? <video src={url} controls preload="metadata" aria-label={label} onError={onError} />
      : <img src={url} alt={label} onError={onError} />}
  </div>;
}

function LibraryFile({ id, file, label, showPreview }) {
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');

  const download = async () => {
    setError('');
    setDownloading(true);
    try {
      downloadBlob(await readLibraryFile(id), file.name);
    } catch {
      setError('This file could not be downloaded. Refresh the library and try again.');
    } finally {
      setDownloading(false);
    }
  };

  return <section className="library-file">
    <div className="library-file-heading">
      {isVideo(file.type) ? <Film size={17} /> : <Image size={17} />}
      <h3>{label}</h3>
    </div>
    {showPreview && <FilePreview id={id} file={file} label={`${label} preview for ${file.name}`} />}
    <div className="library-file-name">{file.name}</div>
    <div className="library-meta">{file.width} × {file.height} px · {formatBytes(file.size)}</div>
    <button className="secondary-button library-button" onClick={download} disabled={downloading} aria-label={`Download ${label.toLowerCase()} ${file.name}`}>
      <Download size={16} /> Download {label.toLowerCase()}
    </button>
    {error && <p className="error-line" role="alert">{error}</p>}
  </section>;
}

export default function Library({ revision, mainRef }) {
  const [entries, setEntries] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [previewId, setPreviewId] = useState(null);
  const [removingId, setRemovingId] = useState(null);
  const [removeError, setRemoveError] = useState('');

  useEffect(() => {
    let active = true;
    setLoadError(false);
    listConversions().then((result) => {
      if (active) setEntries(result);
    }).catch(() => {
      if (active) setLoadError(true);
    });
    return () => { active = false; };
  }, [revision, refresh]);

  const remove = async (entry) => {
    if (removingId || !window.confirm(`Remove ${entry.output.name} from your Library?`)) return;
    setRemovingId(entry.id);
    setRemoveError('');
    try {
      await deleteConversion(entry);
      setEntries((current) => current.filter(({ id }) => id !== entry.id));
      setRefresh((current) => current + 1);
    } catch {
      setRemoveError('This conversion could not be removed. Try again.');
    } finally {
      setRemovingId(null);
    }
  };

  return <main className="library-screen" id="library-heading" ref={mainRef} tabIndex={-1}>
    <header className="library-heading">
      <div>
        <h1>Library</h1>
        <p>Converted files and videos you made, saved in this browser.</p>
      </div>
      {entries?.length > 0 && <span className="queue-count">{entries.length} saved</span>}
    </header>
    {removeError && <p className="library-feedback error-line" role="alert">{removeError}</p>}
    {loadError && <div className="library-feedback" role="alert">
      Your browser could not open the local Library.
      <button className="secondary-button library-button" onClick={() => setRefresh((current) => current + 1)}>Retry</button>
    </div>}
    {!entries && !loadError && <p className="library-feedback" role="status">Loading your Library…</p>}
    {entries?.length === 0 && !loadError && <section className="library-empty">
      <Archive size={30} />
      <h2>Nothing saved yet</h2>
      <p>Converted files and videos you export from the Video Editor appear here.</p>
      <a className="primary-button library-button" href="#converter">Go to converter</a>
    </section>}
    {entries?.length > 0 && <div className="library-list">
      {entries.map((entry) => {
        const showPreview = previewId === entry.id;
        return <article className="library-entry" key={entry.id}>
          <header className="library-entry-heading">
            <div>
              <h2>{entry.output.name}</h2>
              <time className="library-meta" dateTime={new Date(entry.createdAt).toISOString()}>{new Date(entry.createdAt).toLocaleString()}</time>
            </div>
            <div className="library-entry-actions">
              <button className="text-button" aria-expanded={showPreview} onClick={() => setPreviewId(showPreview ? null : entry.id)}>
                {showPreview ? 'Hide preview' : entry.originalId ? 'Preview files' : 'Preview'}
              </button>
              <button className="icon-button" title="Remove conversion" aria-label={`Remove ${entry.output.name} from Library`} disabled={Boolean(removingId)} onClick={() => remove(entry)}><Trash2 size={17} /></button>
            </div>
          </header>
          <div className={`library-files${entry.originalId ? '' : ' single'}`}>
            {entry.originalId && <LibraryFile id={entry.originalId} file={entry.original} label="Original" showPreview={showPreview} />}
            <LibraryFile id={entry.id} file={entry.output} label={entry.originalId ? 'Converted' : entry.source === 'clips' ? 'Edited video' : 'Created video'} showPreview={showPreview} />
          </div>
        </article>;
      })}
    </div>}
  </main>;
}
