import { Matrix4,Vector3 } from 'three';
import { useSyncExternalStore } from 'react';
import { FACE, FACES, type Face } from './model';

export type FaceAnchors = Partial<Record<Face, { x: number; y: number }>>;
const initialOverlay = { visible: ['U', 'R', 'F'] as Face[], anchors: {} as FaceAnchors };
let overlay = initialOverlay;
const subscribers = new Set<() => void>();
function subscribe(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}
export function useFaceOverlay() {
  return useSyncExternalStore(subscribe, () => overlay, () => initialOverlay);
}
export function updateFaceOverlay(visible: Face[], anchors: FaceAnchors) {
  const changedFaces = visible.length !== overlay.visible.length ||
    visible.some((face, i) => face !== overlay.visible[i]);
  if (!changedFaces && FACES.every((face) => {
    const a = anchors[face], b = overlay.anchors[face];
    return a?.x === b?.x && a?.y === b?.y;
  })) return;
  overlay = { visible, anchors };
  for (const notify of subscribers) notify();
}

export function projectionTransform(
  face: Face,
  radius: number,
  reverse: boolean,
) {
  const f = FACE[face];
  const inverse = new Matrix4()
    .makeBasis(new Vector3(...f.r), new Vector3(...f.u), new Vector3(...f.n))
    .invert();
  return new Matrix4()
    .makeRotationY(reverse ? Math.PI : 0)
    .multiply(new Matrix4().makeTranslation(0, 0, -radius))
    .multiply(inverse);
}

export function facesProjection(world: Matrix4, face: Face) {
  const e = world.elements;
  const [x, y, z] = FACE[face].n;
  const facing = e[8] * x + e[9] * y + e[10] * z;
  return facing > 0 && facing * facing > 1e-6 * (e[8] ** 2 + e[9] ** 2 + e[10] ** 2);
}
