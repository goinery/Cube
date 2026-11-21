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
    const boundsGroup = (root: T.Group) => {
      const meshes: T.Mesh[] = [];
      root.traverse((object) => { if (object instanceof T.Mesh) meshes.push(object); });
      return { meshes, box: new T.Box3(), dirty: true };
    };
    const pieceBounds = model.models.map((piece) => boundsGroup(piece.root));
    const coreBounds = boundsGroup(model.core);
    const allBounds = [...pieceBounds, coreBounds];
    attachOptimizer(renderer, scene, key, optimizer);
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
    const homes = def.pieces.map((piece) => new T.Vector3(...piece.home)),
      radials = homes.map((home) => home.clone().normalize()),
      poses = homes.map(() => new T.Quaternion()),
      modelBounds = new T.Box3(),
      meshBounds = new T.Box3(),
      surface = new T.Vector3();
    let boundsDirty = true,
      optimizerDirty = true;
    let previousLayout: typeof session.state | undefined,
      wasMoving = false;
    const damp = (value: number, goal: number, rate: number, dt: number) => {
      const next = T.MathUtils.damp(value, goal, rate, dt);
      return Math.abs(next - goal) < 1e-6 ? goal : next;
    };
    let disposed = false,
      art = -1,
      artRequest = 0,
      explode = session.state.settings.explode,
      gap = session.state.settings.gap,
      size = session.state.settings.size,
      internal = session.state.settings.internal,
      offset = session.state.settings.stickerOffset,
      magnetWeight = Number(session.state.settings.showMagnets),
      followFit = false;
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
    function layout(now: number, dt: number) {
      const state = session.state,
        settings = state.settings;
      const oldExplode = explode,
        oldGap = gap,
        oldSize = size,
        oldInternal = internal,
        oldOffset = offset,
        oldMagnets = magnetWeight;
      explode = damp(explode, settings.explode, 10, dt);
      gap = damp(gap, settings.gap, 10, dt);
      size = damp(size, settings.size, 10, dt);
      internal = damp(internal, settings.internal, 10, dt);
      offset = damp(offset, settings.stickerOffset, 10, dt);
      magnetWeight = damp(magnetWeight, settings.showMagnets ? 1 : 0, 12, dt);
      const separation = explode * 0.7,
        inner = Math.max(0, explode - 1) * internal;
      const partsChanged =
        !previousLayout ||
        oldExplode !== explode ||
        oldInternal !== internal ||
        oldOffset !== offset ||
        oldMagnets !== magnetWeight;
      const poseChanged =
        !previousLayout ||
        state.puzzle !== previousLayout.puzzle ||
        state.motionVersion !== previousLayout.motionVersion ||
        session.motion.moving ||
        wasMoving;
      const shapeChanged =
        partsChanged || poseChanged || oldGap !== gap || oldSize !== size;
      const transformAll = partsChanged || oldGap !== gap || oldSize !== size;
      if (poseChanged) session.motion.writePoses(poses, now);
      if (shapeChanged)
        model.models.forEach((piece, i) => {
          const home = homes[i],
            pose = poses[i],
            radial = radials[i];
          if (!transformAll && piece.root.quaternion.equals(pose)) return;
          pieceBounds[i].dirty = true;
          piece.root.quaternion.copy(pose);
          piece.root.position
            .copy(home)
            .addScaledVector(radial, separation + gap * 1.5)
            .applyQuaternion(pose);
          piece.root.scale.setScalar(size);
          piece.root.updateMatrix();
          if (partsChanged)
            piece.parts.forEach((part) => {
              part.object.position
                .copy(part.base)
                .addScaledVector(
                  part.direction,
                  inner * part.spread + (part.cap ? offset : 0),
                );
              if (part.magnet) {
                part.object.scale.setScalar(magnetWeight);
                part.object.visible = magnetWeight > 0.001;
              }
              part.object.updateMatrix();
            });
        });
      if (partsChanged) {
        coreBounds.dirty = true;
        model.core.scale.setScalar(1 + inner * 0.18);
        model.core.updateMatrix();
      }
      if (shapeChanged) {
        hiddenMaps.invalidateTiles();
        boundsDirty = optimizerDirty = true;
        renderer.shadowMap.needsUpdate = true;
      }
      model.capMaterials.forEach((mat) => {
        mat.roughness = damp(mat.roughness, settings.roughness, 10, dt);
        mat.clearcoatRoughness = 0.07 + mat.roughness * 0.25;
      });
      if (state.selected !== previousLayout?.selected) selection.update(state.selected);
      previousLayout = state;
      wasMoving = session.motion.moving;
      return (
        Math.abs(explode - settings.explode) +
          Math.abs(gap - settings.gap) +
          Math.abs(size - settings.size) +
          Math.abs(internal - settings.internal) +
          Math.abs(offset - settings.stickerOffset) +
          Math.abs(magnetWeight - (settings.showMagnets ? 1 : 0)) +
          Math.abs(
            (
              model.caps.values().next().value!
                .material as T.MeshPhysicalMaterial
            ).roughness - settings.roughness,
          ) >
        0.0001
      );
    }
    function updateBounds() {
      if (!boundsDirty) return;
      model.root.updateMatrixWorld();
      modelBounds.makeEmpty();
      for (const group of allBounds) {
        if (group.dirty) {
          group.box.makeEmpty();
          for (const mesh of group.meshes)
            group.box.union(meshBounds.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld));
          group.dirty = false;
        }
        modelBounds.union(group.box);
      }
      modelBounds.getSize(surface);
      boundsDirty = false;
    }
    const previousLightRotation = new T.Quaternion(0, 0, 0, 0);
    let previousShadowRadius = -1;
    function render(now: number, dt: number) {
      if (disposed) return false;
      session.motion.tick(now, dt);
      updateArt();
      const transitioning = layout(now, dt),
        settings = session.state.settings;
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
      updateBounds();
      const box = modelBounds;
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
      updateBounds();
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
      followFit =
        Math.abs(explode - session.state.settings.explode) +
          Math.abs(internal - session.state.settings.internal) >
        0.001;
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
    layout(performance.now(), 1);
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
      optimizer.dispose();
      model.dispose();
      model.capMaterials.forEach((material) => material.map?.dispose());
      grain.dispose();
      studio.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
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
