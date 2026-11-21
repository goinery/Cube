type Handlers = {
  [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void;
};

export function bindViewportEvents(
  canvas: HTMLCanvasElement,
  handlers: Handlers,
  capture = false,
) {
  canvas.tabIndex = 0;
  const focusCanvas = (event: PointerEvent) => {
    if (event.isPrimary && event.button === 0)
      canvas.focus({ preventScroll: true });
  };
  canvas.addEventListener('pointerdown', focusCanvas, true);
  const entries = Object.entries(handlers) as [
    keyof HTMLElementEventMap,
    EventListener,
  ][];
  for (const [type, handler] of entries)
    canvas.addEventListener(type, handler, { capture, passive: false });
  return () => {
    canvas.removeEventListener('pointerdown', focusCanvas, true);
    for (const [type, handler] of entries)
      canvas.removeEventListener(type, handler, capture);
  };
}
