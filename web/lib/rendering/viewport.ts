import * as T from 'three';
import {
STUDIO_DEFAULTS as DEFAULTS,
PUZZLE_DEFAULTS,
type CameraDefaults,
type Quality,
type StudioPuzzleId,
} from '@/puzzles/config';
import type { FaceDefinition } from '@/puzzles/engine/types';
import { RenderOptimizer } from './render-optimizer';
import { acquireRenderer, studioEnvironment } from './studio-renderer';
export { releaseRenderer } from './studio-renderer';

export function pixelRatio(
  quality: Quality,
  mobile = matchMedia(`(max-width: ${DEFAULTS.mobileWidth}px)`).matches,
) {
  const limits = DEFAULTS.pixelRatio;
  return Math.min(
    devicePixelRatio,
    quality === 'auto'
      ? mobile
        ? limits.mobile
        : limits.desktop
      : limits[quality],
  );
}

export function createRenderer(id: StudioPuzzleId) {
  const renderer = acquireRenderer();
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = DEFAULTS.exposure;
  renderer.setClearColor(0, 0);
  const ratio = pixelRatio(PUZZLE_DEFAULTS[id].settings.quality);
  if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = PUZZLE_DEFAULTS[id].render.shadows;
  renderer.shadowMap.needsUpdate = renderer.shadowMap.enabled;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.domElement.style.touchAction = 'none';
  return renderer;
}

export function initialView(
  id: StudioPuzzleId,
  faces: readonly FaceDefinition[] = [],
) {
  const preset: CameraDefaults = PUZZLE_DEFAULTS[id].camera;
  const direction = new T.Vector3(...preset.direction).normalize();
  const up = new T.Vector3(...preset.up).normalize();
  if (preset.corner) {
    const normals = preset.corner.map((id) => {
      const face = faces.find((face) => face.id === id);
      if (!face) throw new Error(`Missing initial camera face: ${id}`);
      return new T.Vector3(...face.normal);
    });
    // Adjacent face normals sum to the shared corner's radial direction.
    direction.copy(normals[0]).add(normals[1]).add(normals[2]).normalize();
    if (preset.horizontalEdge) {
      const [lower, upper] = preset.horizontalEdge.map((id) => {
        const face = faces.find((face) => face.id === id);
        if (!face) throw new Error(`Missing initial camera face: ${id}`);
        return new T.Vector3(...face.normal);
      });
      const edge = lower.clone().cross(upper).normalize();
      up.crossVectors(direction, edge).normalize();
      if (up.dot(upper) < 0) up.negate();
    }
  }
  if (preset.face) {
    const face = faces.find((face) => face.id === preset.face);
    if (!face) throw new Error(`Missing initial camera face: ${preset.face}`);
    direction.set(...face.normal);
    up.set(...face.up);
    if (preset.horizontalBottomEdge) {
      // A regular pentagon's edge midpoint points outward in its face plane.
      // The opposite vector is screen-up, putting that edge level at the bottom.
      const midpoint = face.outline
        .map((a, i) => {
          const b = face.outline[(i + 1) % face.outline.length];
          return new T.Vector2((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        })
        .reduce((lowest, point) => (point.y < lowest.y ? point : lowest));
      up.set(...face.right)
        .multiplyScalar(-midpoint.x)
        .addScaledVector(new T.Vector3(...face.up), -midpoint.y)
        .normalize();
    }
  }
  if (preset.initialRollDegrees)
    up.applyAxisAngle(
      direction.clone().normalize(),
      T.MathUtils.degToRad(preset.initialRollDegrees),
    );
  return { direction, up };
}

export function createStudio(
  renderer: T.WebGLRenderer,
  id: StudioPuzzleId,
  faces?: readonly FaceDefinition[],
) {
  const { camera: preset, render: profile } = PUZZLE_DEFAULTS[id];
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(
    preset.fov,
    1,
    preset.near,
    preset.far,
  );
  const target = new T.Vector3(...preset.target);
  const initial = initialView(id, faces);
  camera.position
    .copy(initial.direction)
    .multiplyScalar(preset.distance)
    .add(target);
  camera.up.copy(initial.up);
  camera.lookAt(target);
  const env = studioEnvironment(renderer);
  scene.environment = env.texture;
  scene.environmentIntensity = DEFAULTS.environment.intensity;
  const ambient = DEFAULTS.hemisphere;
  scene.add(
    new T.HemisphereLight(ambient.sky, ambient.ground, ambient.intensity),
  );
  const key = new T.DirectionalLight(
    DEFAULTS.key.color,
    DEFAULTS.key.intensity,
  );
  const fill = new T.DirectionalLight(
    DEFAULTS.fill.color,
    DEFAULTS.fill.intensity,
  );
  const rim = new T.DirectionalLight(
    DEFAULTS.rim.color,
    DEFAULTS.rim.intensity,
  );
  key.position.set(...DEFAULTS.key.position);
  fill.position.set(...DEFAULTS.fill.position);
  rim.position.set(...DEFAULTS.rim.position);
  key.castShadow = profile.shadows;
  const mobile = matchMedia(`(max-width: ${DEFAULTS.mobileWidth}px)`).matches;
  const resolution = mobile
    ? profile.mobileShadowResolution
    : profile.shadowResolution;
  key.shadow.mapSize.set(resolution, resolution);
  Object.assign(key.shadow.camera, {
    left: -profile.shadowExtent,
    right: profile.shadowExtent,
    top: profile.shadowExtent,
    bottom: -profile.shadowExtent,
  });
  key.shadow.normalBias = DEFAULTS.shadow.normalBias;
  key.shadow.bias = DEFAULTS.shadow.bias;
  key.shadow.radius = profile.shadowRadius;
  const rig = new T.Group();
  if (id === 'cube') scene.add(key, key.target, fill, rim);
  else {
    rig.add(key, fill, rim);
    scene.add(rig);
  }
  // Viewports can switch to manual matrix updates after the studio is created.
  scene.updateMatrixWorld(true);
  return {
    scene,
    camera,
    target,
    initial,
    key,
    fill,
    rim,
    rig,
    dispose() {
      key.shadow.dispose();
      env.dispose();
    },
  };
}

export function attachOptimizer(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  key: T.DirectionalLight,
  optimizer: RenderOptimizer | null,
) {
  if (optimizer) scene.add(optimizer.group);
  const shadowMap = renderer.shadowMap;
  // Keep the original method identity for teardown; both calls below supply its receiver.
  // oxlint-disable-next-line typescript/unbound-method
  const drawShadows = shadowMap.render;
  // Three collects the colour list first. Separate light-view instances keep
  // camera culling from removing off-screen shadow casters.
  renderer.shadowMap.render = (lights, shadowScene, shadowCamera) => {
    if (
      !optimizer ||
      !renderer.shadowMap.enabled ||
      !renderer.shadowMap.needsUpdate
    )
      return drawShadows.call(shadowMap, lights, shadowScene, shadowCamera);
    key.shadow.updateMatrices(key);
    optimizer.prepareShadow(key.shadow.camera);
    try {
      drawShadows.call(shadowMap, lights, shadowScene, shadowCamera);
    } finally {
      optimizer.restoreCamera();
    }
  };
  if (import.meta.env.DEV)
    Object.defineProperty(renderer.domElement, 'renderStats', {
      configurable: true,
      get: () => optimizer?.stats,
    });
  return () => {
    shadowMap.render = drawShadows;
    if (import.meta.env.DEV) Reflect.deleteProperty(renderer.domElement, 'renderStats');
  };
}

export function createPuzzleOptimizer(
  renderer: T.WebGLRenderer,
  id: StudioPuzzleId,
  mechanics: T.Mesh[],
  caps: T.Mesh[],
) {
  const profile = PUZZLE_DEFAULTS[id].render;
  const multiDraw = renderer.extensions.has('WEBGL_multi_draw');
  return new RenderOptimizer(mechanics, caps, {
    shadows: profile.shadows,
    multiDraw,
    occlusion: profile.occlusion === 'coverage' ? 'coverage' : undefined,
    batchCaps: multiDraw && id !== 'cube' && id !== 'pyraminx',
    paintedCaps: id === 'cube' || id === 'pyraminx',
  });
}

export function updateShadowQuality(
  renderer: T.WebGLRenderer,
  key: T.DirectionalLight,
  id: StudioPuzzleId,
  quality: Quality,
  mobile = matchMedia(`(max-width: ${DEFAULTS.mobileWidth}px)`).matches,
) {
  const profile = PUZZLE_DEFAULTS[id].render;
  const resolution = quality === 'low'
    ? profile.lowShadowResolution
    : quality === 'auto' && mobile
      ? profile.mobileShadowResolution
      : profile.shadowResolution;
  if (key.shadow.mapSize.x === resolution && key.shadow.mapSize.y === resolution) return;
  key.shadow.mapSize.set(resolution, resolution);
  key.shadow.map?.dispose();
  key.shadow.map = null;
  renderer.shadowMap.needsUpdate = true;
}

export function renderOverlay(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  camera: T.Camera,
) {
  const autoClear = renderer.autoClear;
  renderer.autoClear = false;
  try {
    renderer.render(scene, camera);
  } finally {
    renderer.autoClear = autoClear;
  }
}
