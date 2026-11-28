import { type Mesh, type PerspectiveCamera, Raycaster, Vector2, Vector3 } from 'three';

export function createViewportPicker(canvas: HTMLCanvasElement, camera: PerspectiveCamera) {
  const raycaster = new Raycaster();
  const pointer = new Vector2();
  const viewDirection = new Vector3();
  raycaster.layers.enable(1);

  return (event: MouseEvent, physical: Mesh[], projections: Mesh[]) => {
    const bounds = canvas.getBoundingClientRect();
    pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      1 - ((event.clientY - bounds.top) / bounds.height) * 2,
    );
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    const depth = -viewDirection
      .copy(raycaster.ray.direction)
      .transformDirection(camera.matrixWorldInverse).z;
    raycaster.near = camera.near / depth;
    raycaster.far = camera.far / depth;
    // The overlay shares the model's depth buffer. Pick the closest surface in both scenes.
    const objects = projections.length ? physical.concat(projections) : physical;
    return raycaster.intersectObjects(objects, false).at(0);
  };
}
