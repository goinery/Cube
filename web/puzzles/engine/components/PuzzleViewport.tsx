import StudioLoading from '@/components/workspace/StudioLoading';
import { finishStudioStartup } from '@/lib/rendering/startup';
import { fitDistance } from '@/lib/rendering/camera';
import { i18n,t } from '@/lib/i18n';
import { PUZZLE_DEFAULTS,STUDIO_DEFAULTS } from '@/puzzles/config';
import { faceArtChanged, paintFace, type Appearance } from '@/puzzles/engine/appearance';
import { buildPuzzle, facePoint } from '@/puzzles/engine/geometry';
import { createSelectionOutlines } from '@/lib/rendering/selection';
import { HiddenFaces } from '@/puzzles/engine/hidden-faces';
import type { Session } from '@/puzzles/engine/session';
import { createPuzzleLayout } from '@/puzzles/engine/viewport-layout';
import { createPuzzleInteraction } from '@/puzzles/engine/viewport-interaction';
import {
lightRotation,
rotateView,
transitionView,
updateDepthRange,
} from '@/lib/rendering/camera';
import { createFrameLoop } from '@/lib/rendering/frame-loop';
import { MinimalRenderer } from '@/lib/rendering/minimal';
import { createPlasticGrain } from '@/lib/rendering/studio';
import {
attachOptimizer,
createPuzzleOptimizer,
createRenderer,
createStudio,
pixelRatio,
releaseRenderer,
updateShadowQuality,
} from '@/lib/rendering/viewport';
import { useEffect,useRef,useState } from 'react';
import * as T from 'three';

export default function PuzzleViewport({ session }: { session: Session }) {
  const host = useRef<HTMLDivElement>(null),
    [error, setError] = useState(false),
    [ready, setReady] = useState(false);
  useEffect(() => {
    const el = host.current!,
      def = session.def;
    let renderer: T.WebGLRenderer;
    try {
      renderer = createRenderer(def.id);
    } catch {
      queueMicrotask(() => setError(true));
      return;
    }
    const defaults = PUZZLE_DEFAULTS[def.id];
    el.appendChild(renderer.domElement);
    const studio = createStudio(renderer, def.id, def.faces);
    const { scene, camera, target, rig, key, fill, rim } =
      studio;
    const model = buildPuzzle(def, renderer.capabilities.getMaxAnisotropy());
    scene.add(model.root);
    const mechanics: T.Mesh[] = [],
      caps = [...model.caps.values()];
    const capSet = new Set(caps);
    model.root.traverse((object) => {
      if (object instanceof T.Mesh && !capSet.has(object))
        mechanics.push(object);
    });
    const optimizer = createPuzzleOptimizer(renderer, def.id, mechanics, caps);
    const detachOptimizer = attachOptimizer(renderer, scene, key, optimizer);
    const grain = createPlasticGrain(renderer.capabilities.getMaxAnisotropy());
    model.capMaterials.forEach((material) => {
      material.bumpMap = grain;
      material.bumpScale = 0.0006;
    });
    const faceTiles = def.faces.map((face) => def.tiles.filter((tile) => tile.face === face.id));
    let paintedAppearance: Appearance | undefined;
    let paintedResolution = 0;
    let firstFrameReady = false,
      initialArtSettled = false;
    const hiddenMaps = new HiddenFaces(def, model.caps);
    const tilesById = new Map(def.tiles.map((tile) => [tile.id, tile]));
    const facesById = new Map(def.faces.map((face) => [face.id, face]));
    const selection = createSelectionOutlines(model.caps, (id) => {
      const tile = tilesById.get(id)!;
      return facePoint(facesById.get(tile.face)!, tile.center)
        .sub(new T.Vector3(...def.pieces[tile.piece].home));
    });
    const minimal = new MinimalRenderer([scene], model.caps.values());
    scene.traverse((object) => {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    });
    scene.matrixWorldAutoUpdate = false;
    let cameraDestination: {
      position: T.Vector3;
      target: T.Vector3;
      orientation: T.Quaternion;
    } | null = null;
    const hitObjects = [
      ...model.caps.values(),
      ...model.models.map((m) => m.shell),
    ];
    let optimizerDirty = true;
    const layout = createPuzzleLayout(session, model, () => {
      hiddenMaps.invalidateTiles();
      optimizerDirty = true;
      renderer.shadowMap.needsUpdate = true;
    });
    const surface = new T.Vector3();
    let disposed = false, art = -1, artRequest = 0, followFit = false;
    let previousSelection: string[] | undefined;
    const loop = createFrameLoop(render),
      invalidate = loop.invalidate;
    function updateArt() {
      if (art === session.state.artVersion) return;
      art = session.state.artVersion;
      const request = ++artRequest;
      const appearance = session.state.appearance,
        res =
          session.state.settings.quality === 'low'
            ? 512
            : def.order >= 4
              ? 1024
              : 768;
      const changed = def.faces.filter((_, i) =>
        paintedResolution !== res || faceArtChanged(faceTiles[i], paintedAppearance, appearance),
      );
      void Promise.all(
        changed.map(async (face) => {
          const canvas = document.createElement('canvas');
          await paintFace(canvas, def, face.id, appearance, [], res);
          return { face, canvas };
        }),
      )
        .then((items) => {
          if (disposed || request !== artRequest) return;
          for (const { face, canvas } of items) {
            const material = model.capMaterials.get(face.id)!;
            if (material.map && res === paintedResolution) {
              material.map.image = canvas;
              material.map.needsUpdate = true;
            } else {
              material.map?.dispose();
              const texture = new T.CanvasTexture(canvas);
              texture.colorSpace = T.SRGBColorSpace;
              texture.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
              material.map = texture;
              material.color.set(0xffffff);
              material.needsUpdate = true;
            }
          }
          paintedAppearance = appearance;
          paintedResolution = res;
          initialArtSettled = true;
          invalidate();
        })
        .catch(() => {
          if (!disposed && request === artRequest) {
            session.notify('art.failed');
            initialArtSettled = true;
            invalidate();
          }
        });
    }
    const previousLightRotation = new T.Quaternion(0, 0, 0, 0);
    let previousShadowRadius = -1;
    function render(now: number, dt: number) {
      if (disposed) return false;
      session.motion.tick(now, dt);
      updateArt();
      const transitioning = layout.update(now, dt),
        settings = session.state.settings;
      if (previousSelection !== session.state.selected) {
        previousSelection = session.state.selected;
        selection.update(previousSelection);
      }
      if (followFit) {
        fit(false);
        if (!transitioning) followFit = false;
      }
      if (cameraDestination) {
        const d = cameraDestination;
        transitionView(
          camera,
          target,
          d.position,
          d.target,
          d.orientation,
          1 - Math.exp(-dt * 7),
        );
        if (
          camera.position.distanceTo(d.position) < 0.002 &&
          target.distanceTo(d.target) < 0.002 &&
          camera.quaternion.angleTo(d.orientation) < 0.001
        ) {
          transitionView(
            camera,
            target,
            d.position,
            d.target,
            d.orientation,
            1,
          );
          cameraDestination = null;
        }
      }
      if (settings.autoRotate && !cameraDestination && !interactions.active)
        rotateView(camera, target, dt * defaults.camera.autoRotateSpeed, 0);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      const targetLight = lightRotation(
        settings.lightAzimuth,
        settings.lightElevation,
        settings.lightFollowCamera,
        camera.quaternion,
      );
      rig.quaternion.slerp(targetLight, 1 - Math.exp(-10 * dt));
      key.intensity = T.MathUtils.damp(
        key.intensity,
        settings.lightIntensity,
        10,
        dt,
      );
      fill.intensity =
        (key.intensity * STUDIO_DEFAULTS.fill.intensity) /
        STUDIO_DEFAULTS.key.intensity;
      rim.intensity =
        (key.intensity * STUDIO_DEFAULTS.rim.intensity) /
        STUDIO_DEFAULTS.key.intensity;
      scene.environmentRotation.setFromQuaternion(rig.quaternion);
      if (!previousLightRotation.equals(rig.quaternion)) {
        previousLightRotation.copy(rig.quaternion);
        rig.updateMatrix();
        rig.updateMatrixWorld();
        renderer.shadowMap.needsUpdate = true;
      }
      const box = layout.bounds();
      box.getSize(surface);
      const shadowRadius = Math.max(3, surface.length() / 2 + 0.5);
      if (shadowRadius !== previousShadowRadius) {
        previousShadowRadius = shadowRadius;
        key.shadow.camera.left = -shadowRadius;
        key.shadow.camera.right = shadowRadius;
        key.shadow.camera.top = shadowRadius;
        key.shadow.camera.bottom = -shadowRadius;
        key.shadow.camera.near = 0.1;
        key.shadow.camera.far = key.position.length() + shadowRadius * 2 + 4;
        key.shadow.camera.updateProjectionMatrix();
        renderer.shadowMap.needsUpdate = true;
      }
      if (optimizerDirty) {
        optimizer.updateBounds();
        optimizerDirty = false;
      }
      updateDepthRange(camera, box);
      const maps = hiddenMaps.update(
        camera,
        target,
        session.state.view === 'hidden' && !session.state.presentation,
        dt,
      );
      session.setFaceAnchors(maps.anchors);
      const minimalMoving = minimal.update(settings.minimal, dt);
      renderer.shadowMap.needsUpdate ||= minimal.changed;
      optimizer.prepareCamera(camera);
      renderer.render(scene, camera);
      if (!firstFrameReady && initialArtSettled) {
        firstFrameReady = true;
        finishStudioStartup();
        setReady(true);
      }
      hiddenMaps.render(renderer, camera);
      if (
        session.motion.moving ||
        cameraDestination ||
        settings.autoRotate ||
        transitioning ||
        minimalMoving ||
        maps.moving ||
        Math.abs(key.intensity - settings.lightIntensity) > 0.001 ||
        rig.quaternion.angleTo(targetLight) > 0.001
      )
        invalidate();
    }
    let lastWidth = 0,
      lastHeight = 0,
      lastPixelRatio = 0;
    function resize() {
      const width = el.clientWidth,
        height = el.clientHeight;
      if (!width || !height) return;
      const ratio = pixelRatio(session.state.settings.quality);
      updateShadowQuality(renderer, key, def.id, session.state.settings.quality);
      if (
        width === lastWidth &&
        height === lastHeight &&
        ratio === lastPixelRatio
      )
        return;
      const resized = lastWidth > 0;
      lastWidth = width;
      lastHeight = height;
      lastPixelRatio = ratio;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height);
      if (resized) fit(false);
      invalidate();
    }
    function moveCamera(
      direction: T.Vector3,
      occupancy = defaults.camera.fitOccupancy,
      up = camera.up,
      objects: T.Object3D[] = [model.root],
      instant = false,
    ) {
      const modelBounds = layout.bounds();
      const box = new T.Box3();
      objects.forEach((object) =>
        box.union(
          object === model.root
            ? modelBounds
            : new T.Box3().setFromObject(object),
        ),
      );
      const center = box.getCenter(new T.Vector3()),
        distance = fitDistance(
          camera,
          box,
          direction,
          center,
          occupancy,
          up,
        ),
        position = center
          .clone()
          .addScaledVector(direction.clone().normalize(), distance),
        destination = camera.clone();
      destination.position.copy(position);
      destination.up.copy(up);
      destination.lookAt(center);
      cameraDestination = {
        position,
        target: center,
        orientation: destination.quaternion.clone(),
      };
      if (instant) {
        transitionView(
          camera,
          target,
          position,
          center,
          destination.quaternion,
          1,
        );
        cameraDestination = null;
      }
      invalidate();
    }
    function fit(reset = false, instant = false) {
      followFit = layout.fitChanging();
      moveCamera(
        reset ? studio.initial.direction : camera.position.clone().sub(target),
        defaults.camera.occupancy,
        reset ? studio.initial.up : camera.up,
        [model.root],
        instant,
      );
    }
    session.setCamera({
      fit: () => fit(),
      reset: () => fit(true),
      focus: () => {
        const selected = session.state.selected[0],
          cap = selected ? model.caps.get(selected) : undefined;
        if (!cap) {
          session.notify('camera.select');
          return;
        }
        moveCamera(camera.position.clone().sub(target), 0.9, camera.up, [cap]);
      },
      face: (id) => {
        const face = def.faces.find((f) => f.id === id);
        if (face)
          moveCamera(
            new T.Vector3(...face.normal),
            defaults.camera.fitOccupancy,
            new T.Vector3(...face.up),
          );
      },
    });
    const interactions = createPuzzleInteraction({
      el,
      renderer,
      camera,
      target,
      session,
      hitObjects,
      mappedObjects: hiddenMaps.hitMeshes,
      optimizer,
      invalidate,
      cancelCamera: () => {
        cameraDestination = null;
      },
    });
    function contextLost(e: Event) {
      e.preventDefault();
      session.pause();
      session.motion.freeze();
      setError(true);
    }
    const canvas = renderer.domElement;
    canvas.addEventListener('webglcontextlost', contextLost);
    const lang = () => canvas.setAttribute('aria-label', t('camera.hint'));
    lang();
    i18n.on('languageChanged', lang);
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    let previousState = session.state;
    const unsubscribe = session.subscribe(() => {
      const state = session.state,
        before = previousState;
      previousState = state;
      if (state.settings.quality !== before.settings.quality) {
        art = -1;
        resize();
      }
      if (
        state.puzzle !== before.puzzle ||
        state.motionVersion !== before.motionVersion ||
        state.settings !== before.settings ||
        state.selected !== before.selected ||
        state.artVersion !== before.artVersion ||
        state.view !== before.view ||
        state.presentation !== before.presentation
      )
        invalidate();
    });
    updateArt();
    layout.update(performance.now(), 1);
    fit(true, true);
    invalidate();
    return () => {
      disposed = true;
      loop.dispose();
      unsubscribe();
      observer.disconnect();
      i18n.off('languageChanged', lang);
      session.motion.freeze();
      interactions.dispose();
      canvas.removeEventListener('webglcontextlost', contextLost);
      canvas.remove();
      hiddenMaps.dispose();
      selection.dispose();
      detachOptimizer();
      optimizer.dispose();
      model.dispose();
      model.capMaterials.forEach((material) => material.map?.dispose());
      grain.dispose();
      studio.dispose();
      releaseRenderer(renderer);
      session.setCamera({
        fit: () => {},
        reset: () => {},
        focus: () => {},
        face: () => {},
      });
    };
  }, [session]);
  return (
    <div className="viewport" ref={host}>
      {!ready && !error && <StudioLoading />}
      {error && <div className="fatal-error">{t('common.error')}</div>}
    </div>
  );
}
