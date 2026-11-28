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
  let retryOnEdit = false;
  const cancelTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const flush = async (final = false) => {
    cancelTimer();
    if (!dirty || !options.enabled() || writing) return;
    if (!final && !options.ready()) return;
    dirty = false;
    writing = true;
    let failed = false;
    try {
      failed = (await options.save()) === false;
    } catch {
      failed = true;
      options.onError();
    } finally {
      writing = false;
      // Keep a failed edit for the next change or lifecycle flush. Repeated
      // quota failures must not trigger a loop of writes and notifications.
      retryOnEdit = failed && !dirty;
      dirty ||= failed;
      if (dirty && !retryOnEdit) {
        if (detached || document.hidden) void flush(true);
        else schedule();
      }
    }
  };
  const schedule = () => {
    if (timer === undefined && !writing && dirty && !retryOnEdit && options.enabled() && options.ready())
      timer = setTimeout(() => void flush(), options.delay ?? 600);
  };
  const unsubscribe = options.subscribe(() => {
    const next = options.read();
    const enabled = options.enabled();
    const changed = enabled && !options.equal(previous, next);
    previous = next;
    if (changed) retryOnEdit = false;
    dirty = enabled && (dirty || changed);
    if (!dirty) {
      if (timer !== undefined) cancelTimer();
      return;
    }
    // Camera labels and FPS updates must not postpone an outstanding edit.
    if (timer !== undefined && (changed || !options.ready())) cancelTimer();
    schedule();
  });
  const flushFinal = () => { void flush(true); };
  const hide = () => { if (document.visibilityState === 'hidden') flushFinal(); };
  window.addEventListener('pagehide', flushFinal);
  document.addEventListener('visibilitychange', hide);
  return () => {
    unsubscribe();
    detached = true;
    flushFinal();
    window.removeEventListener('pagehide', flushFinal);
    document.removeEventListener('visibilitychange', hide);
  };
}

export function sameFields<T>(a: T, b: T, fields: readonly (keyof T)[]) {
  return fields.every((key) => a[key] === b[key]);
}
