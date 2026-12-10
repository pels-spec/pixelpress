import { useCallback, useRef, useState } from 'react';

// Follows a pointer drag on the window. onMove receives the pointer's offset from where it started.
export function dragPointer(event, onMove, onEnd) {
  if (event.button !== undefined && event.button !== 0) return;
  event.preventDefault();
  const startX = event.clientX;
  const startY = event.clientY;
  let moved = false;
  const move = (e) => {
    moved ||= Math.abs(e.clientX - startX) > 2 || Math.abs(e.clientY - startY) > 2;
    onMove?.(e.clientX - startX, e.clientY - startY, e);
  };
  const up = (e) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    onEnd?.(moved, e);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

export const gesture = () => `g-${Math.random().toString(36).slice(2)}`;

// Undo history. Updates that share a key within a short time merge into one undo step,
// so a drag or a burst of typing undoes in one go.
export function useHistory(initial) {
  const [state, setState] = useState(() => ({ past: [], present: typeof initial === 'function' ? initial() : initial, future: [] }));
  const last = useRef({ key: null, at: 0 });
  const update = useCallback((updater, key) => {
    const now = Date.now();
    const merge = Boolean(key) && last.current.key === key && now - last.current.at < 1500;
    last.current = { key, at: now };
    setState(({ past, present, future }) => {
      const next = typeof updater === 'function' ? updater(present) : updater;
      if (next === present) return { past, present, future };
      return { past: merge ? past : [...past.slice(-149), present], present: next, future: merge ? future : [] };
    });
  }, []);
  const undo = useCallback(() => {
    last.current = { key: null, at: 0 };
    setState(({ past, present, future }) => past.length
      ? { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] }
      : { past, present, future });
  }, []);
  const redo = useCallback(() => {
    last.current = { key: null, at: 0 };
    setState(({ past, present, future }) => future.length
      ? { past: [...past, present], present: future[0], future: future.slice(1) }
      : { past, present, future });
  }, []);
  const reset = useCallback((doc) => {
    last.current = { key: null, at: 0 };
    setState({ past: [], present: doc, future: [] });
  }, []);
  return { doc: state.present, canUndo: state.past.length > 0, canRedo: state.future.length > 0, update, undo, redo, reset };
}

export const formatMs = (ms) => `${Number((ms / 1000).toFixed(2))}s`;
export const round = (value, places = 2) => Math.round(value * 10 ** places) / 10 ** places;
