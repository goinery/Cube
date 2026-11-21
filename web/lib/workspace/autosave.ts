/** Debounce content changes, retain dirty work during motion, and flush on detach. */
export function watchAutosave<T>(options: {
  read: () => T;
  subscribe: (listener: () => void) => () => void;
  equal: (a: T, b: T) => boolean;
  enabled: () => boolean;
  ready: () => boolean;
  save: () => unknown;
  onError: () => void;
  delay?: number;
}) {
  let previous = options.read();
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writing = false;
  let detached = false;
  const cancelTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const flush = () => {
    cancelTimer();
    if (!dirty || !options.enabled() || writing) return;
    if (!detached && !options.ready()) return;
    dirty = false;
    writing = true;
    // Invoke synchronously so localStorage can also flush during pagehide.
    try {
      Promise.resolve(options.save()).catch(options.onError).finally(() => {
        writing = false;
        if (detached && dirty) flush();
        else if (dirty) schedule();
      });
    } catch {
      writing = false;
      options.onError();
    }
  };
  const schedule = () => {
    if (timer === undefined && !writing && dirty && options.enabled() && options.ready())
      timer = setTimeout(flush, options.delay ?? 600);
  };
  const unsubscribe = options.subscribe(() => {
    const next = options.read();
    const enabled = options.enabled();
    const changed = enabled && !options.equal(previous, next);
    previous = next;
    dirty = enabled && (dirty || changed);
    if (!dirty) {
      if (timer !== undefined) cancelTimer();
      return;
    }
    // Camera labels and FPS updates must not postpone an outstanding edit.
    if (timer !== undefined && (changed || !options.ready())) cancelTimer();
    schedule();
  });
  const hide = () => { if (document.visibilityState === 'hidden') flush(); };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', hide);
  return () => {
    unsubscribe();
    detached = true;
    flush();
    window.removeEventListener('pagehide', flush);
    document.removeEventListener('visibilitychange', hide);
  };
}

export function sameFields<T>(a: T, b: T, fields: readonly (keyof T)[]) {
  return fields.every((key) => a[key] === b[key]);
}
