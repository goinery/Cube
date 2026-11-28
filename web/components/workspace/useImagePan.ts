import { type Dispatch, type PointerEvent, type SetStateAction, useEffect, useRef } from 'react';

type Offset = { x: number; y: number };
type Size = { width: number; height: number };
interface Drag extends Size {
  target: HTMLElement;
  pointerId: number;
  startX: number;
  startY: number;
  offset: Offset;
}

function release(drag: Drag | null) {
  if (drag?.target.hasPointerCapture(drag.pointerId))
    drag.target.releasePointerCapture(drag.pointerId);
}

export function useImagePan<T extends Offset>(
  value: T,
  setValue: Dispatch<SetStateAction<T>>,
  sizeFor: (rect: DOMRect) => Size = (rect) => rect,
  disabled = false,
) {
  const active = useRef<Drag | null>(null);
  useEffect(() => () => {
    const drag = active.current;
    active.current = null;
    release(drag);
  }, [disabled]);

  const end = (event: PointerEvent<HTMLElement>) => {
    const drag = active.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    active.current = null;
    release(drag);
  };

  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (disabled || active.current || !event.isPrimary || event.button !== 0) return;
      const target = event.currentTarget;
      const { width, height } = sizeFor(target.getBoundingClientRect());
      if (!width || !height) return;
      target.setPointerCapture(event.pointerId);
      active.current = {
        width, height, target, pointerId: event.pointerId,
        startX: event.clientX, startY: event.clientY, offset: { x: value.x, y: value.y },
      };
      event.preventDefault();
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const drag = active.current;
      if (disabled || !drag || drag.pointerId !== event.pointerId) return;
      const x = Math.max(-2, Math.min(2, drag.offset.x + (event.clientX - drag.startX) / drag.width));
      const y = Math.max(-2, Math.min(2, drag.offset.y + (event.clientY - drag.startY) / drag.height));
      setValue((current) => current.x === x && current.y === y ? current : { ...current, x, y });
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
  };
}
