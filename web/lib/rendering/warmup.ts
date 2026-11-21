import type { Camera, Scene, WebGLRenderer } from 'three';
import { hasStudioStarted } from './startup';

export async function warmRenderer(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  projections: Scene,
) {
  if (hasStudioStarted()) return;
  // The first turn can expose internal parts absent from the initial draw.
  await Promise.all([
    renderer.compileAsync(scene, camera),
    renderer.compileAsync(projections, camera),
  ]);
}
