import { STUDIO_DEFAULTS } from '@/puzzles/config';
import { createFpsCounter } from './fps';
import { getFrameLimit, subscribeToFrameLimit } from './frame-limit';

/** One outstanding frame and no idle time added to animation. */
export function createFrameLoop(
  render: (now: number, dt: number) => void | boolean,
  options: { measureFps?: boolean } = {},
) {
  const fps = options.measureFps === false ? null : createFpsCounter();
  let frame = 0,
    timer = 0,
    previous = 0,
    lastRendered = 0,
    nextRender = 0,
    disposed = false,
    rendering = false;
  function queueFrame() {
    // Keep the final refresh aligned to the display, sleep through long gaps at low caps.
    const remaining = nextRender - performance.now();
    if (remaining > 24) {
      timer = window.setTimeout(() => {
        timer = 0;
        frame = requestAnimationFrame(tick);
      }, remaining - 16);
    } else {
      frame = requestAnimationFrame(tick);
    }
  }
  const invalidate = () => {
    if (disposed || frame || timer || document.hidden) return;
    // Input can wake a paused loop many times per second. Keep its render
    // deadline even when restarting animation timing after an idle period.
    if (!rendering) previous = 0;
    queueFrame();
  };
  function tick(now: number) {
    frame = 0;
    if (disposed || document.hidden) return;
    const limit = getFrameLimit(),
      interval = limit ? 1000 / limit : 0;
    // Keep a fixed cadence so a display's refresh rate need not divide the cap.
    // Skipped callbacks neither advance animation nor contribute to measured FPS.
    if (interval && now < nextRender) {
      queueFrame();
      return;
    }
    nextRender = interval
      ? nextRender && now - nextRender < interval
        ? nextRender + interval
        : now + interval
      : 0;
    const { initialDelta, maxDelta } = STUDIO_DEFAULTS.frame;
    const maxStep = Math.max(maxDelta, interval / 1000 + initialDelta);
    const dt = previous
      ? Math.min(maxStep, (now - previous) / 1000)
      : initialDelta;
    previous = now;
    rendering = true;
    try {
      if (render(now, dt) !== false) {
        lastRendered = now;
        fps?.frame();
      }
    } finally {
      rendering = false;
    }
  }
  function visibility() {
    if (document.hidden) {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      timer = frame = 0;
      fps?.reset();
    } else {
      previous = 0;
      invalidate();
    }
  }
  const unsubscribe = subscribeToFrameLimit(() => {
    const limit = getFrameLimit();
    nextRender = lastRendered && limit ? lastRendered + 1000 / limit : 0;
    if (!timer) return;
    clearTimeout(timer);
    timer = 0;
    frame = requestAnimationFrame(tick);
  });
  document.addEventListener('visibilitychange', visibility);
  return {
    invalidate,
    dispose() {
      disposed = true;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      unsubscribe();
      fps?.dispose();
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
