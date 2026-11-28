import * as T from 'three';
import type { CameraDestination } from '@/lib/rendering/camera';
import type { createModel } from './geometry';
import { PUZZLE_DEFAULTS } from '../config';
export const INITIAL_DIRECTION = new T.Vector3(
  ...PUZZLE_DEFAULTS.pyraminx.camera.direction,
).normalize();
export const INITIAL_UP = new T.Vector3(
  ...PUZZLE_DEFAULTS.pyraminx.camera.up,
).normalize();

export function fittedView(
  camera: T.PerspectiveCamera,
  model: ReturnType<typeof createModel>,
  object: T.Object3D,
  direction: T.Vector3,
  up: T.Vector3,
): CameraDestination {
  const destinationTarget =
    object === model.root
      ? new T.Vector3()
      : new T.Box3().setFromObject(object).getCenter(new T.Vector3());
  const destination = camera.clone();
  direction = direction.clone().normalize();
  destination.position.copy(destinationTarget).add(direction);
  destination.up.copy(up);
  destination.lookAt(destinationTarget);
  const view = new T.Matrix4().makeRotationFromQuaternion(destination.quaternion.clone().invert())
    .multiply(new T.Matrix4().makeTranslation(-destinationTarget.x, -destinationTarget.y, -destinationTarget.z));
  const tangent = Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * PUZZLE_DEFAULTS.pyraminx.camera.fitOccupancy;
  const horizontal = 1 / (tangent * camera.aspect), vertical = 1 / tangent;
  const meshView = new T.Matrix4(), bounds = new T.Box3(), p = new T.Vector3();
  let distance = 0;
  // Fit the tetrahedron's actual silhouette; its enclosing box has empty
  // corners that would make the assembled puzzle appear unnecessarily small.
  function measureMesh(object: T.Object3D) {
    if (!(object instanceof T.Mesh)) return;
    meshView.multiplyMatrices(view, object.matrixWorld);
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    bounds.copy(object.geometry.boundingBox!).applyMatrix4(meshView);
    const bound = bounds.max.z + Math.max(
      Math.max(-bounds.min.x, bounds.max.x) * horizontal,
      Math.max(-bounds.min.y, bounds.max.y) * vertical,
    );
    if (bound <= distance) return;
    const positions = object.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      p.fromBufferAttribute(positions, i).applyMatrix4(meshView);
      distance = Math.max(distance, p.z + Math.max(Math.abs(p.x) * horizontal, Math.abs(p.y) * vertical));
    }
  }
  if (object === model.root)
    for (const mesh of model.tiles.values()) measureMesh(mesh);
  object.traverse((part) => {
    if (object !== model.root || !part.userData.cap) measureMesh(part);
  });
  return {
    target: destinationTarget,
    position: destinationTarget
      .clone()
      .addScaledVector(direction, Math.max(0.4, distance)),
    orientation: destination.quaternion.clone(),
  };
}
