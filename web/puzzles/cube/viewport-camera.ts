import * as T from 'three';
import { tx } from '@/lib/i18n';
import {
  fitDistance,
  PRODUCT_DIRECTION,
  PRODUCT_OCCUPANCY,
  resizeView,
  rotateView,
  transitionView,
} from '@/lib/rendering/camera';
import type { createStudio } from '@/lib/rendering/viewport';
import { PUZZLE_DEFAULTS } from '@/puzzles/config';
import { FACE, type Vec } from './model';
import { cameraActions, getState, notify } from './store';
import type { createCubeModel } from './viewport-model';

const v3 = (v: Vec) => new T.Vector3(...v);

export function createCubeCamera(
  studio: ReturnType<typeof createStudio>,
  model: ReturnType<typeof createCubeModel>,
  layoutPieces: (explode: number) => void,
  invalidate: () => void,
) {
  const { camera } = studio;
  const { models, stickers } = model;
  const defaults = PUZZLE_DEFAULTS.cube;
  const targetOrientation = new T.Quaternion();
  let targetCamera: T.Vector3 | null = null;
  let targetLookAt: T.Vector3 | null = null;
  const controls = {
    target: studio.target,
    update: () => {
      camera.lookAt(controls.target);
      camera.updateMatrixWorld(true);
    },
  };

  function boundsOf(objects: T.Object3D[]) {
    const box = new T.Box3();
    for (const object of objects) {
      object.updateWorldMatrix(true, true);
      object.traverse((child) => {
        if (child instanceof T.Mesh && !child.userData.ignoreBounds) {
          if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
          box.union(
            child.geometry.boundingBox!.clone().applyMatrix4(child.matrixWorld),
          );
        }
      });
    }
    return box;
  }
  function moveCameraToFit(
    direction: T.Vector3,
    objects?: T.Object3D[],
    occupancy = defaults.camera.fitOccupancy,
    up = camera.up,
  ) {
    if (getState().solving) return;
    layoutPieces(getState().settings.explode);
    const box = boundsOf(objects || [...models.values()].map((m) => m.root)),
      target = box.getCenter(new T.Vector3()),
      distance = fitDistance(
        camera,
        box,
        direction,
        target,
        objects?.length === 1 ? 0.9 : occupancy,
        up,
      );
    targetLookAt = target;
    targetCamera = target
      .clone()
      .addScaledVector(direction.clone().normalize(), distance);
    const destination = camera.clone();
    destination.position.copy(targetCamera);
    destination.up.copy(up);
    destination.lookAt(target);
    targetOrientation.copy(destination.quaternion);
    invalidate();
  }
  const previousCameraActions = { ...cameraActions };
  cameraActions.fit = () => {
    moveCameraToFit(
      camera.position.clone().sub(controls.target),
      undefined,
      PRODUCT_OCCUPANCY,
    );
  };
  cameraActions.reset = () => {
    if (getState().solving) return;
    moveCameraToFit(
      PRODUCT_DIRECTION,
      undefined,
      PRODUCT_OCCUPANCY,
      studio.initial.up,
    );
  };
  cameraActions.face = (face) => {
    if (getState().solving) return;
    moveCameraToFit(
      v3(FACE[face].n),
      undefined,
      defaults.camera.fitOccupancy,
      v3(FACE[face].u),
    );
  };
  cameraActions.focus = () => {
    const id = getState().selected[0],
      mesh = id ? stickers.get(id) : undefined;
    if (!mesh) {
      notify(tx('legacy.m291'));
      return;
    }
    moveCameraToFit(camera.position.clone().sub(controls.target), [mesh]);
  };
  let sized = false;
  function resize(aspect: number) {
    if (sized) {
      const box = boundsOf([...models.values()].map((m) => m.root));
      const target = targetLookAt ?? controls.target;
      if (targetCamera) camera.position.copy(targetCamera);
      resizeView(camera, target, aspect, () =>
        fitDistance(
          camera,
          box,
          camera.position.clone().sub(target),
          target,
          PRODUCT_OCCUPANCY,
        ),
      );
      controls.target.copy(target);
      targetCamera = targetLookAt = null;
    } else {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
    sized = true;
  }
  function initialize() {
    cameraActions.reset();
    if (targetCamera) {
      camera.position.copy(targetCamera);
      camera.up.set(0, 1, 0).applyQuaternion(targetOrientation);
      controls.target.copy(targetLookAt!);
      targetCamera = null;
      targetLookAt = null;
      controls.update();
    }
  }
  function update(dt: number, solving: boolean, rotate: boolean) {
    if (solving) {
      targetCamera = null;
      targetLookAt = null;
    }
    if (targetCamera && targetLookAt) {
      transitionView(
        camera,
        controls.target,
        targetCamera,
        targetLookAt,
        targetOrientation,
        1 - Math.exp(-dt * 7),
      );
      if (
        camera.position.distanceTo(targetCamera) < 0.002 &&
        camera.quaternion.angleTo(targetOrientation) < 0.001
      ) {
        transitionView(
          camera,
          controls.target,
          targetCamera,
          targetLookAt,
          targetOrientation,
          1,
        );
        targetCamera = targetLookAt = null;
      }
    }
    if (rotate)
      rotateView(
        camera,
        controls.target,
        dt * defaults.camera.autoRotateSpeed,
        0,
      );
    controls.update();
  }
  return {
    controls,
    moveCameraToFit,
    resize,
    initialize,
    update,
    get moving() {
      return targetCamera !== null;
    },
    cancel: () => {
      targetCamera = targetLookAt = null;
    },
    dispose() {
      Object.assign(cameraActions, previousCameraActions);
    },
  };
}
