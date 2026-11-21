import { PUZZLE_DEFAULTS,STUDIO_DEFAULTS } from '@/puzzles/config';
import { Box3,MathUtils,Matrix4,PerspectiveCamera,Quaternion,Vector3 } from 'three';

const depthCenter = new Vector3(),
  depthSize = new Vector3();
const orbitOffset = new Vector3(),
  orbitBackward = new Vector3(),
  orbitRight = new Vector3(),
  orbitRotation = new Quaternion(),
  orbitStep = new Quaternion();

/** Keep depth precision when zooming out without separating mating surfaces.
 * The padded sphere also leaves room for contact shadows and auxiliary faces.
 */
export function updateDepthRange(camera: PerspectiveCamera, bounds: Box3) {
  if (bounds.isEmpty()) return;
  const radius = bounds.getSize(depthSize).length() / 2;
  const depth = -bounds
    .getCenter(depthCenter)
    .applyMatrix4(camera.matrixWorldInverse).z;
  const near = Math.max(0.005, (depth - radius * 1.25) * 0.25);
  const far = Math.max(50, depth + radius * 8 + 20);
  if (camera.near === near && camera.far === far) return;
  camera.near = near;
  camera.far = far;
  camera.updateProjectionMatrix();
}

export const PRODUCT_DIRECTION = new Vector3(
  ...PUZZLE_DEFAULTS.cube.camera.direction,
).normalize();
export const PRODUCT_OCCUPANCY = PUZZLE_DEFAULTS.cube.camera.occupancy;

export function rotateView(
  camera: PerspectiveCamera,
  target: Vector3,
  yaw: number,
  pitch: number,
  roll = 0,
) {
  orbitOffset.copy(camera.position).sub(target);
  orbitBackward.copy(orbitOffset).normalize();
  orbitRight.crossVectors(camera.up, orbitBackward).normalize();
  orbitRotation.setFromAxisAngle(camera.up, -yaw);
  orbitRotation.multiply(orbitStep.setFromAxisAngle(orbitRight, -pitch));
  orbitRotation.multiply(orbitStep.setFromAxisAngle(orbitBackward, roll));
  camera.up.applyQuaternion(orbitRotation).normalize();
  camera.position.copy(target).add(orbitOffset.applyQuaternion(orbitRotation));
  camera.lookAt(target);
}

export function zoomView(
  camera: PerspectiveCamera,
  target: Vector3,
  factor: number,
) {
  orbitOffset.copy(camera.position).sub(target);
  orbitOffset.setLength(MathUtils.clamp(orbitOffset.length() * factor, 0.08, 100));
  camera.position.copy(target).add(orbitOffset);
}

export function transitionView(
  camera: PerspectiveCamera,
  target: Vector3,
  destination: Vector3,
  destinationTarget: Vector3,
  orientation: Quaternion,
  alpha: number,
) {
  const distance = MathUtils.lerp(
    camera.position.distanceTo(target),
    destination.distanceTo(destinationTarget),
    alpha,
  );
  target.lerp(destinationTarget, alpha);
  camera.quaternion.slerp(orientation, alpha);
  camera.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
  camera.position
    .set(0, 0, distance)
    .applyQuaternion(camera.quaternion)
    .add(target);
}

export function lightDirection(azimuth: number, elevation: number) {
  const a = MathUtils.degToRad(azimuth),
    e = MathUtils.degToRad(elevation);
  return new Vector3(
    Math.sin(a) * Math.cos(e),
    Math.sin(e),
    Math.cos(a) * Math.cos(e),
  );
}

export function lightRotation(
  azimuth: number,
  elevation: number,
  followCamera: boolean,
  camera: Quaternion,
) {
  const rotation = new Quaternion().setFromUnitVectors(
    lightDirection(STUDIO_DEFAULTS.key.azimuth, STUDIO_DEFAULTS.key.elevation),
    lightDirection(azimuth, elevation),
  );
  return followCamera ? rotation.premultiply(camera) : rotation;
}

export interface CameraDestination {
  position: Vector3;
  target: Vector3;
  orientation: Quaternion;
}

/** Preserve zoom relative to a fitted model as the viewport changes shape. */
export function resizeView(camera: PerspectiveCamera, target: Vector3, aspect: number, fit: () => number) {
  const before = fit();
  const offset = camera.position.clone().sub(target);
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  const after = fit();
  if (before > 0 && Number.isFinite(after))
    camera.position.copy(target).add(offset.multiplyScalar(after / before));
  camera.updateMatrixWorld();
}

export function fitDistance(
  camera: PerspectiveCamera,
  box: Box3,
  direction: Vector3,
  target: Vector3,
  occupancy = 0.75,
  up = camera.up,
): number {
  const basis = new Matrix4().lookAt(direction, new Vector3(), up).transpose();
  const corner = new Vector3();
  const horizontal = camera.projectionMatrix.elements[0] / occupancy;
  const vertical = camera.projectionMatrix.elements[5] / occupancy;
  // In camera-aligned coordinates, a corner at z has depth distance - z.
  // Each side of the frame gives a lower bound on that distance.
  let distance = 0.015;
  for (let i = 0; i < 8; i++) {
    corner.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    ).sub(target).applyMatrix4(basis);
    distance = Math.max(distance, corner.z + Math.max(
      0.01, Math.abs(corner.x) * horizontal, Math.abs(corner.y) * vertical,
    ));
  }
  return Math.min(distance, 150);
}
