import StudioLoading from '@/components/workspace/StudioLoading';
import { finishStudioStartup } from '@/lib/rendering/startup';
import { getState, patch, subscribe } from '@/puzzles/cube/store';
import { createCubeCamera } from '@/puzzles/cube/viewport-camera';
import { createCubeInteraction } from '@/puzzles/cube/viewport-interaction';
import { createCubeLayout } from '@/puzzles/cube/viewport-layout';
import { createCubeModel } from '@/puzzles/cube/viewport-model';
import { createCubeMotion } from '@/puzzles/cube/viewport-motion';
import { createCubeSurface } from '@/puzzles/cube/viewport-surface';
import { i18n, tx, useLanguage } from '@/lib/i18n';
import { STUDIO_DEFAULTS } from '@/puzzles/config';
import {
  lightDirection,
  lightRotation,
  updateDepthRange,
} from '@/lib/rendering/camera';
import { createFrameLoop } from '@/lib/rendering/frame-loop';
import { MinimalRenderer } from '@/lib/rendering/minimal';
import {
  attachOptimizer,
  createPuzzleOptimizer,
  createRenderer,
  createStudio,
  pixelRatio,
  releaseRenderer,
  renderOverlay,
  updateShadowQuality,
} from '@/lib/rendering/viewport';
import { warmRenderer } from '@/lib/rendering/warmup';
import { memo, useEffect, useRef, useState } from 'react';
import * as T from 'three';
export default memo(function Viewport() {
  useLanguage();
  const host = useRef<HTMLDivElement>(null),
    [error, setError] = useState(''),
    [ready, setReady] = useState(false);
  useEffect(() => {
    const el = host.current!;
    let disposed = false,
      warming = true;
    let firstFrameReady = false;
    let renderer: T.WebGLRenderer;
    try {
      renderer = createRenderer('cube');
    } catch {
      queueMicrotask(() => setError(tx('legacy.m289')));
      return;
    }
    const loop = createFrameLoop(render),
      invalidate = loop.invalidate;
    const mobileViewport = matchMedia(
      `(max-width: ${STUDIO_DEFAULTS.mobileWidth}px)`,
    );
    const localizeCanvas = () =>
      renderer.domElement.setAttribute('aria-label', tx('legacy.m290'));
    localizeCanvas();
    i18n.on('languageChanged', localizeCanvas);
    el.appendChild(renderer.domElement);
    const studio = createStudio(renderer, 'cube');
    const { scene, camera, key, fill, rim } = studio;
    const model = createCubeModel(
      getState().cube,
      renderer.capabilities.getMaxAnisotropy(),
    );
    scene.add(model.root);
    const { models, stickers, hitMeshes, core } = model;
    const layout = createCubeLayout(model);
    const motion = createCubeMotion(layout, invalidate);
    let currentExplode = getState().settings.explode;
    const surface = createCubeSurface(
      model,
      renderer,
      invalidate,
      () => disposed,
    );
    const { mappingScene, updateArt } = surface;
    const optimizationOff =
      import.meta.env.DEV &&
      new URLSearchParams(location.search).get('renderOptimization') === 'off';
    const mechanicalMeshes: T.Mesh[] = [];
    for (const model of models.values())
      model.root.traverse((object) => {
        if (object instanceof T.Mesh && object.userData.component)
          mechanicalMeshes.push(object);
      });
    core.traverse((object) => {
      if (object instanceof T.Mesh) mechanicalMeshes.push(object);
    });
    const optimizer = optimizationOff
      ? null
      : createPuzzleOptimizer(renderer, 'cube', mechanicalMeshes, [
          ...stickers.values(),
        ]);
    const detachOptimizer = attachOptimizer(renderer, scene, key, optimizer);
    // Fixed mechanical details keep their local matrices until layout changes.
    scene.traverse((object) => {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    });
    scene.matrixWorldAutoUpdate = false;
    let previousState = getState();
    const unsub = subscribe(() => {
      const s = getState();
      if (s.cube !== previousState.cube)
        motion.carrySettlements(previousState.cube, s.cube);
      if (s.artVersion !== surface.artVersion) void updateArt();
      if (s.settings.quality !== previousState.settings.quality) applyQuality();
      if (s.selected !== previousState.selected) {
        optimizer?.invalidateVisibility();
        surface.updateSelection(s.selected);
      }
      if (
        s.cube !== previousState.cube ||
        s.partialTurns !== previousState.partialTurns ||
        s.settings !== previousState.settings ||
        s.selected !== previousState.selected ||
        s.view !== previousState.view ||
        s.presentation !== previousState.presentation ||
        s.solving !== previousState.solving ||
        s.busy !== previousState.busy
      )
        invalidate();
      previousState = s;
    });
    let boundsDirty = true,
      optimizerBoundsDirty = true,
      poseVersion = 0;
    function layoutPieces(explode: number) {
      const changed = layout.update(explode, motion.active);
      if (changed) {
        poseVersion++;
        boundsDirty = optimizerBoundsDirty = true;
        renderer.shadowMap.needsUpdate = true;
      }
      return changed;
    }
    const view = createCubeCamera(studio, model, layoutPieces, invalidate);
    const { controls } = view;
    function applyQuality() {
      const { quality } = getState().settings;
      const mobile = mobileViewport.matches;
      updateShadowQuality(renderer, key, 'cube', quality, mobile);
      key.shadow.radius =
        quality === 'low'
          ? STUDIO_DEFAULTS.shadow.lowRadius
          : STUDIO_DEFAULTS.shadow.radius;
      const ratio = pixelRatio(quality, mobile);
      if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
    }
    const resize = () => {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      applyQuality();
      renderer.setSize(w, h);
      view.resize(w / h);
      invalidate();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    view.initialize();
    const interactions = createCubeInteraction({
      el,
      renderer,
      camera,
      controls,
      hitMeshes,
      projectionHits: surface.projectionHits,
      optimizer,
      settlements: motion.settlements,
      invalidate,
      prepareTurn: motion.prepareTurn,
      moveCameraToFit: view.moveCameraToFit,
      cancelCamera: view.cancel,
      state: {
        get drag() {
          return motion.drag;
        },
        set drag(value) {
          motion.drag = value;
        },
        get warming() {
          return warming;
        },
        get animation() {
          return motion.animation;
        },
      },
    });
    let previousShadowExtent = -1;
    const surfaceBounds = new T.Box3(),
      capBounds = new T.Box3();
    const surfaceSize = new T.Vector3();
    const defaultLightDirection = lightDirection(
      STUDIO_DEFAULTS.key.azimuth,
      STUDIO_DEFAULTS.key.elevation,
    );
    const studioRotation = new T.Quaternion();
    const previousStudioRotation = new T.Quaternion(0, 0, 0, 0);
    const lampDistance = STUDIO_DEFAULTS.key.distance;
    let coreInner = NaN,
      coreMagnets: boolean | undefined;
    const minimal = new MinimalRenderer([scene], stickers.values());
    function render(now: number, dt: number) {
      if (disposed || warming) return false;
      motion.advanceSettlements(now, dt);
      const s = getState();
      if (
        !motion.active &&
        !interactions.active &&
        !s.busy &&
        !s.solving &&
        s.settings.magnetStrength > 0 &&
        s.partialTurns
      ) {
        const index = s.partialTurns.angles.findIndex((angle) => angle !== 0);
        if (index >= 0)
          interactions.settleLayer(
            s.partialTurns.axis,
            index - 1,
            s.partialTurns.angles[index],
          );
      }
      currentExplode = T.MathUtils.damp(
        currentExplode,
        s.settings.explode,
        9,
        dt,
      );
      if (Math.abs(currentExplode - s.settings.explode) < 0.000001)
        currentExplode = s.settings.explode;
      const inner = Math.max(0, currentExplode - 1) * s.settings.internal;
      const shapeChanged = layoutPieces(currentExplode);
      core.visible = true;
      if (inner !== coreInner || s.settings.showMagnets !== coreMagnets)
        core.children.forEach((object) => {
          const base = object.userData.base as T.Vector3;
          object.position.copy(base).multiplyScalar(1 + inner * 0.28);
          if (object.userData.magnet) object.visible = s.settings.showMagnets;
          object.updateMatrix();
        });
      coreInner = inner;
      coreMagnets = s.settings.showMagnets;
      motion.applyPoses(now, dt, s);
      view.update(
        dt,
        s.solving,
        s.settings.autoRotate &&
          !motion.active &&
          !interactions.active &&
          !s.solving,
      );
      if (boundsDirty) {
        model.root.updateMatrixWorld();
        surfaceBounds.makeEmpty();
        for (const mesh of stickers.values())
          surfaceBounds.union(
            capBounds
              .copy(mesh.geometry.boundingBox!)
              .applyMatrix4(mesh.matrixWorld),
          );
        boundsDirty = false;
      }
      updateDepthRange(camera, surfaceBounds);
      surfaceBounds.getSize(surfaceSize);
      const shadowExtent = Math.max(2, surfaceSize.length() * 0.62);
      studioRotation.copy(
        lightRotation(
          s.settings.lightAzimuth,
          s.settings.lightElevation,
          s.settings.lightFollowCamera,
          camera.quaternion,
        ),
      );
      key.position
        .copy(defaultLightDirection)
        .applyQuaternion(studioRotation)
        .multiplyScalar(lampDistance);
      key.target.position.set(0, 0, 0);
      key.intensity = s.settings.lightIntensity;
      rim.position
        .set(...STUDIO_DEFAULTS.rim.position)
        .applyQuaternion(studioRotation);
      fill.position
        .set(...STUDIO_DEFAULTS.fill.position)
        .applyQuaternion(studioRotation);
      key.updateMatrix();
      key.updateMatrixWorld();
      rim.updateMatrix();
      rim.updateMatrixWorld();
      fill.updateMatrix();
      fill.updateMatrixWorld();
      rim.intensity =
        (s.settings.lightIntensity * STUDIO_DEFAULTS.rim.intensity) /
        STUDIO_DEFAULTS.key.intensity;
      fill.intensity =
        (s.settings.lightIntensity * STUDIO_DEFAULTS.fill.intensity) /
        STUDIO_DEFAULTS.key.intensity;
      scene.environmentRotation.setFromQuaternion(studioRotation);
      const shadowCamera = key.shadow.camera;
      if (shadowExtent !== previousShadowExtent) {
        shadowCamera.left = shadowCamera.bottom = -shadowExtent;
        shadowCamera.right = shadowCamera.top = shadowExtent;
        shadowCamera.near = Math.max(0.1, lampDistance - shadowExtent * 2);
        shadowCamera.far = lampDistance + shadowExtent * 2;
        shadowCamera.updateProjectionMatrix();
        previousShadowExtent = shadowExtent;
        renderer.shadowMap.needsUpdate = true;
      }
      if (shapeChanged || !studioRotation.equals(previousStudioRotation))
        renderer.shadowMap.needsUpdate = true;
      previousStudioRotation.copy(studioRotation);
      surface.updateProjections(
        s,
        camera,
        controls.target,
        currentExplode,
        poseVersion,
      );
      if (optimizer && optimizerBoundsDirty) {
        optimizer.updateBounds();
        optimizerBoundsDirty = false;
      }
      const minimalMoving = minimal.update(s.settings.minimal, dt);
      renderer.shadowMap.needsUpdate ||= minimal.changed;
      optimizer?.prepareCamera(camera);
      renderer.render(scene, camera);
      if (!firstFrameReady) {
        firstFrameReady = true;
        finishStudioStartup();
        setReady(true);
      }
      if (s.view === 'hidden' && !s.presentation) {
        renderOverlay(renderer, mappingScene, camera);
      }
      if (
        motion.animating ||
        view.moving ||
        minimalMoving ||
        currentExplode !== s.settings.explode ||
        (s.settings.autoRotate &&
          !motion.drag &&
          !interactions.active &&
          !s.solving)
      )
        invalidate();
    }
    patch({ ready: false });
    const warmup = updateArt()
      .then(() => {
        if (!disposed)
          return warmRenderer(renderer, scene, camera, mappingScene);
      })
      .then(() => {
        warming = false;
        if (disposed) return;
        optimizerBoundsDirty = true;
        patch({ ready: true });
        invalidate();
      })
      .catch(() => {
        warming = false;
        if (!disposed) setError(tx('legacy.m295'));
      });
    const loss = (e: Event) => {
      e.preventDefault();
      setError(tx('legacy.m296'));
    };
    renderer.domElement.addEventListener('webglcontextlost', loss);
    return () => {
      i18n.off('languageChanged', localizeCanvas);
      view.dispose();
      disposed = true;
      motion.dispose();
      loop.dispose();
      unsub();
      patch({ ready: false });
      observer.disconnect();
      interactions.dispose();
      if (motion.drag) patch({ busy: false, dragging: false, currentMove: '' });
      renderer.domElement.removeEventListener('webglcontextlost', loss);
      const disposeResources = () => {
        surface.dispose();
        detachOptimizer();
        optimizer?.dispose();
        model.dispose();
        studio.dispose();
        releaseRenderer(renderer);
      };
      if (warming) void warmup.then(disposeResources);
      else disposeResources();
      renderer.domElement.remove();
    };
  }, []);
  return (
    <div ref={host} className="viewport">
      {!ready && !error && <StudioLoading />}
      {error && (
        <div className="webgl-error">
          <strong>{tx('legacy.m297')}</strong>
          <p>{error}</p>
          <button onClick={() => location.reload()}>{tx('legacy.m298')}</button>
        </div>
      )}
    </div>
  );
});
