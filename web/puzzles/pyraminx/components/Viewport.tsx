import StudioLoading from '@/components/workspace/StudioLoading';
import { finishStudioStartup } from '@/lib/rendering/startup';
import { i18n,tx,useLanguage } from '@/lib/i18n';
import { PUZZLE_DEFAULTS } from '@/puzzles/config';
import { fittedView, INITIAL_DIRECTION, INITIAL_UP } from '@/puzzles/pyraminx/camera';
import { createModel, normals } from '@/puzzles/pyraminx/geometry';
import { SHAPE_SETTINGS, updateShapeTransition } from '@/puzzles/pyraminx/motion';
import { createViewportMotion } from '@/puzzles/pyraminx/viewport-motion';
import { FACE_BASES,createHiddenProjections } from '@/puzzles/pyraminx/projection';
import {
cameraActions,
cancelSolve,
finishDrag,
getState,
interruptSettling,
notify,
patch,
pause,
subscribe,
type State,
} from '@/puzzles/pyraminx/store';
import {
createPyraminxInteraction,
type Drag,
} from '@/puzzles/pyraminx/viewport-interaction';
import { createPyraminxSurface } from '@/puzzles/pyraminx/viewport-surface';
import {
lightRotation,
rotateView,
transitionView,
updateDepthRange,
type CameraDestination,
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
} from '@/lib/rendering/viewport';
import { warmRenderer } from '@/lib/rendering/warmup';
import { memo,useEffect,useRef,useState } from 'react';
import * as T from 'three';
export default memo(function PyraminxViewport() {
  useLanguage();
  const host = useRef<HTMLDivElement>(null),
    [error, setError] = useState(''),
    [ready, setReady] = useState(false);
  useEffect(() => {
    const el = host.current!;
    let firstFrameReady = false;
    let renderer: T.WebGLRenderer;
    try {
      renderer = createRenderer('pyraminx');
    } catch {
      queueMicrotask(() => setError(tx('legacy.m403')));
      return;
    }
    let disposed = false,
      warming = true,
      drag: Drag | null = null;
    let width = 0, height = 0, fitPending = false;
    const displayedSettings = { ...getState().settings };
    const viewWeights = { hidden: 0, six: 0, net: 0 };
    let cameraDestination: CameraDestination | null = null;
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-label', tx('legacy.m404'));
    const maps = document.createElement('canvas');
    maps.className = 'pyr-maps';
    el.append(canvas, maps);
    const defaults = PUZZLE_DEFAULTS.pyraminx;
    const studio = createStudio(renderer, 'pyraminx');
    const { scene, camera, target, rig: lights, key } = studio;
    // Model matrices are updated by updateModel; camera-only frames need only
    // the light rig, not another traversal of every piece.
    scene.matrixWorldAutoUpdate = false;
    const model = createModel(renderer.capabilities.getMaxAnisotropy());
    scene.add(model.root);
    const mechanics: T.Mesh[] = [];
    model.root.traverse((object) => {
      if (object instanceof T.Mesh && !object.userData.cap)
        mechanics.push(object);
    });
    const optimizer = createPuzzleOptimizer(renderer, 'pyraminx', mechanics, [
      ...model.tiles.values(),
    ]);
    const detachOptimizer = attachOptimizer(renderer, scene, key, optimizer);
    const projections = createHiddenProjections(model.tiles, (face) =>
      cameraActions.face(face),
    );
    el.append(projections.labels);
    let previousState: State | null = null;
    let surfaceBoundsDirty = true;
    const surfaceBounds = new T.Box3(),
      meshBounds = new T.Box3();
    const loop = createFrameLoop(render),
      invalidate = loop.invalidate;
    const surface = createPyraminxSurface(
      model,
      maps,
      invalidate,
      () => disposed,
      projections.invalidateTiles,
    );
    const { updateAppearance, drawMaps } = surface;
    const motion = createViewportMotion({
      model,
      displayedSettings,
      readDrag: () => drag,
      invalidate,
      modelChanged() {
        surfaceBoundsDirty = true;
        surface.invalidateMaps();
        projections.invalidateTiles();
        optimizer.updateBounds();
      },
    });
    const localizeCanvas = () => {
      canvas.setAttribute('aria-label', tx('legacy.m404'));
      maps.setAttribute('aria-label', tx('legacy.m405'));
      projections.localize();
      surface.invalidateMaps();
      invalidate();
    };
    localizeCanvas();
    i18n.on('languageChanged', localizeCanvas);
    function moveCameraToFit(
      direction: T.Vector3,
      object: T.Object3D = model.root,
      up = camera.up,
      immediate = false,
    ) {
      fitPending = false;
      if (getState().solving) return;
      // Measure the destination assembly, then restore the displayed pose before
      // the next frame. Fitting must not snap an unfinished disassembly.
      const settings = getState().settings;
      const useDestination = SHAPE_SETTINGS.some((key) => displayedSettings[key] !== settings[key]) ||
        displayedSettings.showMagnets !== settings.showMagnets;
      motion.updateModel(useDestination);
      cameraDestination = fittedView(camera, model, object, direction, up);
      if (useDestination) motion.updateModel();
      if (immediate) {
        transitionView(
          camera,
          target,
          cameraDestination.position,
          cameraDestination.target,
          cameraDestination.orientation,
          1,
        );
        cameraDestination = null;
      }
      invalidate();
    }
    const viewDirection = () => camera.position.clone().sub(target).normalize();
    cameraActions.fit = () => moveCameraToFit(viewDirection());
    cameraActions.reset = () =>
      moveCameraToFit(INITIAL_DIRECTION, model.root, INITIAL_UP);
    cameraActions.face = (face) => {
      if (normals[face])
        moveCameraToFit(normals[face], model.root, FACE_BASES[face].y);
    };
    cameraActions.focus = () => {
      const selected = getState().selected[0],
        mesh = selected ? model.tiles.get(selected) : undefined;
      if (mesh) {
        moveCameraToFit(viewDirection(), mesh);
      } else notify(tx('legacy.m291'));
    };
    const minimal = new MinimalRenderer([scene], model.tiles.values());
    function render(time: number, dt: number) {
      if (disposed || warming) return false;
      const s = getState();
      if (fitPending) cameraActions.fit();
      const shapeMoving = updateShapeTransition(
        displayedSettings,
        s.settings,
        dt,
      );
      let viewMoving = false;
      for (const view of ['hidden', 'six', 'net'] as const) {
        const goal = !s.presentation && s.view === view ? 1 : 0;
        const value = T.MathUtils.damp(viewWeights[view], goal, 10, dt);
        viewWeights[view] = Math.abs(value - goal) < 0.001 ? goal : value;
        viewMoving ||= viewWeights[view] !== goal;
      }
      const completed = motion.advance(time, dt);
      if (s.solving) cameraDestination = null;
      if (cameraDestination) {
        const { position, target: lookAt, orientation } = cameraDestination;
        transitionView(
          camera,
          target,
          position,
          lookAt,
          orientation,
          1 - Math.exp(-dt * 7),
        );
        if (
          camera.position.distanceTo(position) < 0.002 &&
          target.distanceTo(lookAt) < 0.002 &&
          camera.quaternion.angleTo(orientation) < 0.001
        ) {
          transitionView(camera, target, position, lookAt, orientation, 1);
          cameraDestination = null;
        }
      }
      if (
        s.settings.autoRotate &&
        !drag &&
        !cameraDestination &&
        !motion.animating &&
        !s.solving
      )
        rotateView(camera, target, dt * defaults.camera.autoRotateSpeed, 0);
      camera.lookAt(target);
      camera.updateMatrixWorld(true);
      lights.quaternion.copy(
        lightRotation(
          s.settings.lightAzimuth,
          s.settings.lightElevation,
          s.settings.lightFollowCamera,
          camera.quaternion,
        ),
      );
      key.intensity = s.settings.lightIntensity;
      motion.updateModel();
      if (surfaceBoundsDirty) {
        surfaceBounds.makeEmpty();
        for (const mesh of model.tiles.values())
          surfaceBounds.union(
            meshBounds
              .copy(mesh.geometry.boundingBox!)
              .applyMatrix4(mesh.matrixWorld),
          );
        surfaceBoundsDirty = false;
      }
      updateDepthRange(camera, surfaceBounds);
      canvas.style.opacity = String(1 - viewWeights.net);
      canvas.style.visibility = viewWeights.net === 1 ? 'hidden' : 'visible';
      const projectionsMoving = projections.update(
        { ...s, settings: displayedSettings },
        camera,
        target,
        viewWeights.hidden,
        dt,
      );
      const minimalMoving = minimal.update(s.settings.minimal, dt);
      if (canvas.style.visibility !== 'hidden') {
        lights.updateMatrixWorld();
        optimizer.prepareCamera(camera);
        renderer.render(scene, camera);
        if (viewWeights.hidden > 0) {
          // Preserve the main model's depth so it occludes the auxiliary faces.
          renderOverlay(renderer, projections.scene, camera);
        }
      }
      drawMaps(s, viewWeights.six, viewWeights.net, width, height);
      if (!firstFrameReady) {
        firstFrameReady = true;
        finishStudioStartup();
        setReady(true);
      }
      motion.finishFrame(completed);
      if (
        motion.animating || motion.settling ||
        drag?.transition ||
        cameraDestination ||
        shapeMoving ||
        viewMoving ||
        projectionsMoving ||
        minimalMoving ||
        (s.settings.autoRotate && !s.solving && !drag && viewWeights.net < 1)
      )
        invalidate();
    }
    function sync() {
      const s = getState();
      if (
        previousState?.puzzle === s.puzzle &&
        previousState.partials === s.partials &&
        previousState.settings === s.settings &&
        previousState.colors === s.colors &&
        previousState.photos === s.photos &&
        previousState.selected === s.selected &&
        previousState.view === s.view &&
        previousState.presentation === s.presentation &&
        previousState.solving === s.solving
      ) return;
      if (previousState && previousState.puzzle !== s.puzzle)
        motion.rebaseSettlingTips(previousState.puzzle, s.puzzle);
      if (
        !previousState ||
        previousState.colors !== s.colors ||
        previousState.photos !== s.photos ||
        previousState.selected !== s.selected ||
        previousState.settings.roughness !== s.settings.roughness
      )
        updateAppearance(s);
      if (
        !previousState ||
        previousState.settings.quality !== s.settings.quality
      ) {
        renderer.setPixelRatio(pixelRatio(s.settings.quality));
        renderer.setSize(width, height);
      }
      if (
        previousState &&
        SHAPE_SETTINGS.some(
          (key) => previousState!.settings[key] !== s.settings[key],
        )
      )
        fitPending = true;
      previousState = s;
      invalidate();
    }
    const unsubscribe = subscribe(sync);
    function resize() {
      const nextWidth = Math.max(1, el.clientWidth), nextHeight = Math.max(1, el.clientHeight);
      if (nextWidth === width && nextHeight === height) return;
      width = nextWidth;
      height = nextHeight;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      surface.invalidateMaps();
      fitPending = true;
      invalidate();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    const disposeInteraction = createPyraminxInteraction({
      canvas,
      camera,
      target,
      model,
      projections,
      optimizer,
      invalidate,
      viewDirection,
      moveCameraToFit,
      state: {
        get drag() {
          return drag;
        },
        set drag(value) {
          drag = value;
        },
        get warming() {
          return warming;
        },
        get cameraDestination() {
          return cameraDestination;
        },
        set cameraDestination(value) {
          cameraDestination = value;
        },
        get width() {
          return width;
        },
        get height() {
          return height;
        },
      },
    });
    function detachViewport() {
      if (disposed) return;
      disposed = true;
      loop.dispose();
      observer.disconnect();
      disposeInteraction();
      i18n.off('languageChanged', localizeCanvas);
      pause();
      cancelSolve();
      interruptSettling();
      if (drag?.move) finishDrag(drag.move, drag.angle);
      unsubscribe();
      drag = null;
      motion.dispose();
      patch({ ready: false, busy: false, dragging: false, settling: false, currentMove: '' });
      cameraActions.fit = cameraActions.reset = cameraActions.focus = () => {};
      cameraActions.face = () => {};
    }
    function contextLost(e: Event) {
      e.preventDefault();
      detachViewport();
      setError(tx('legacy.m407'));
    }
    canvas.addEventListener('webglcontextlost', contextLost);
    camera.position
      .copy(studio.initial.direction)
      .multiplyScalar(defaults.camera.distance);
    resize();
    moveCameraToFit(INITIAL_DIRECTION, model.root, INITIAL_UP, true);
    sync();
    patch({ ready: false });
    const warmup = warmRenderer(renderer, scene, camera, projections.scene)
      .then(() => {
        warming = false;
        if (disposed) return;
        motion.invalidatePose();
        patch({ ready: true });
        invalidate();
      })
      .catch(() => {
        warming = false;
        if (!disposed) {
          detachViewport();
          setError(tx('legacy.m295'));
        }
      });
    return () => {
      detachViewport();
      canvas.removeEventListener('webglcontextlost', contextLost);
      const disposeResources = () => {
        detachOptimizer();
        optimizer.dispose();
        model.dispose();
        projections.dispose();
        surface.dispose();
        studio.dispose();
        releaseRenderer(renderer);
      };
      if (warming) void warmup.then(disposeResources);
      else disposeResources();
      canvas.remove();
      maps.remove();
      projections.labels.remove();
    };
  }, []);
  return (
    <div className="viewport pyr-viewport" ref={host}>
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
