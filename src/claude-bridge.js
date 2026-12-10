// Connects this tab to the PixelPress MCP server on 127.0.0.1 and runs the commands Claude sends.
import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultBridgePort } from './claude-prompt.js';

const storageKey = 'pixelpress-claude-bridge';

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return { port: Number(saved.port) || defaultBridgePort, code: String(saved.code ?? ''), auto: Boolean(saved.auto) };
  } catch {
    return { port: defaultBridgePort, code: '', auto: false };
  }
}

const wait = (ms, signal) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

// status: off | connecting | waiting (server not reachable yet) | connected | error
export function useClaudeBridge(handle) {
  const [settings, setSettings] = useState(loadSettings);
  const [state, setState] = useState({ status: 'off', message: '', activity: '' });
  const handleRef = useRef(handle);
  const runRef = useRef(null);
  handleRef.current = handle;

  const stop = useCallback((status = 'off', message = '') => {
    runRef.current?.abort();
    runRef.current = null;
    setState({ status, message, activity: '' });
  }, []);

  const start = useCallback((port, code) => {
    runRef.current?.abort();
    const controller = new AbortController();
    runRef.current = controller;
    const { signal } = controller;
    const base = `http://127.0.0.1:${port}`;
    const headers = { 'X-PixelPress-Code': code.trim().toUpperCase(), 'X-PixelPress-Page': crypto.randomUUID() };
    const post = (path, body) => fetch(`${base}${path}`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
    });
    let chain = Promise.resolve();
    const finish = (status, message) => {
      if (runRef.current === controller) stop(status, message);
    };
    const run = (command) => {
      chain = chain.then(async () => {
        setState((current) => ({ ...current, activity: command.tool }));
        let reply;
        try {
          const result = await handleRef.current(command.tool, command.args ?? {}, (message, progress) => {
            post('/progress', { id: command.id, message, progress }).catch(() => {});
          });
          reply = { id: command.id, ok: true, result };
        } catch (error) {
          reply = { id: command.id, ok: false, error: error?.message || String(error) };
        }
        setState((current) => ({ ...current, activity: '' }));
        await post('/reply', reply).catch(() => {});
      });
    };

    setSettings((current) => {
      const next = { ...current, port, code: headers['X-PixelPress-Code'], auto: true };
      localStorage.setItem(storageKey, JSON.stringify(next));
      return next;
    });
    setState({ status: 'connecting', message: '', activity: '' });

    (async () => {
      while (!signal.aborted) {
        // Connect, or wait for the MCP server to start (it starts when Claude does).
        try {
          const response = await post('/connect', { url: location.origin });
          if (response.status === 401) return finish('error', 'That code is not right. Use the code Claude gives you.');
          if (response.status === 403) return finish('error', 'The PixelPress MCP server does not allow this website. Add its address to PIXELPRESS_ORIGINS.');
          if (!response.ok) throw new Error();
        } catch {
          if (signal.aborted) return;
          setState((current) => ({ ...current, status: 'waiting', message: '' }));
          await wait(3000, signal);
          continue;
        }
        setState((current) => ({ ...current, status: 'connected', message: '' }));
        // Long-poll for commands until the server goes away.
        while (!signal.aborted) {
          let response;
          try {
            response = await fetch(`${base}/poll`, { headers, signal, cache: 'no-store' });
          } catch {
            break;
          }
          if (response.status === 409) return finish('error', 'Another PixelPress tab is connected to Claude. Connect again here to use this tab.');
          if (response.status === 401) return finish('error', 'The connection code changed. Enter the new code from Claude.');
          if (response.status === 200) run(await response.json());
          else if (response.status !== 204) break;
        }
        if (signal.aborted) return;
        setState((current) => ({ ...current, status: 'waiting' }));
        await wait(2000, signal);
      }
    })();
  }, [stop]);

  const disconnect = useCallback(() => {
    setSettings((current) => {
      const next = { ...current, auto: false };
      localStorage.setItem(storageKey, JSON.stringify(next));
      return next;
    });
    stop();
  }, [stop]);

  // Reconnect by itself after a reload if the tab was connected before.
  useEffect(() => {
    const saved = loadSettings();
    if (saved.auto && saved.code) start(saved.port, saved.code);
    return () => runRef.current?.abort();
  }, [start]);

  return { settings, state, connect: start, disconnect };
}
