import * as T from 'three';
import { stepMagnet } from '@/lib/rendering/magnet';
import { heldAngle } from './interaction';
import { moveSpec, type CubeState } from './model';
import {
  finishLayerTurn,
  getState,
  setAlignmentAnimator,
  setAnimator,
  setSettlingReader,
  setTransitionAnimator,
  type AppState,
} from './store';
import type { Drag, LayerAnimation } from './viewport-interaction';
import { basisQuaternion, type createCubeLayout } from './viewport-layout';

export function createCubeMotion(
  layout: ReturnType<typeof createCubeLayout>,
  invalidate: () => void,
) {
  let animation: LayerAnimation | null = null;
  let drag: Drag | null = null;
  const identityRotation = new T.Quaternion();
  let alignment: {
    rotations: Map<string, T.Quaternion>;
    progress: number;
    start: number;
    duration: number;
    resolve: () => void;
  } | null = null;
  setAlignmentAnimator(
    (partial) =>
      new Promise<void>((resolve) => {
        const rotations = new Map<string, T.Quaternion>();
        const axis = new T.Vector3().setComponent(partial.axis, 1);
        for (const piece of getState().cube) {
          const basis = basisQuaternion(piece);
          const rotation = basis
            .clone()
            .invert()
            .multiply(
              new T.Quaternion().setFromAxisAngle(
                axis,
                heldAngle(partial, partial.axis, piece.pos[partial.axis]),
              ),
            )
            .multiply(basis);
          const previous = alignment?.rotations.get(piece.id);
          if (previous)
            rotation.multiply(
              previous.clone().slerp(identityRotation, alignment!.progress),
            );
          rotations.set(piece.id, rotation);
        }
        alignment?.resolve();
        alignment = {
          rotations,
          progress: 0,
          start: performance.now(),
          duration:
            (160 + Math.max(...partial.angles.map(Math.abs)) * 90) /
            getState().settings.speed,
          resolve,
        };
        invalidate();
      }),
  );

  setTransitionAnimator(
    (change) =>
      new Promise<void>((resolve) => {
        const poses = new Map(
          getState().cube.map((piece) => {
            const pose = basisQuaternion(piece);
            const partial = getState().partialTurns;
            if (partial)
              pose.premultiply(
                new T.Quaternion().setFromAxisAngle(
                  new T.Vector3().setComponent(partial.axis, 1),
                  heldAngle(partial, partial.axis, piece.pos[partial.axis]),
                ),
              );
            const offset = alignment?.rotations.get(piece.id);
            if (offset)
              pose.multiply(
                offset.clone().slerp(identityRotation, alignment!.progress),
              );
            return [piece.id, pose];
          }),
        );
        change();
        const rotations = new Map(
          getState().cube.map((piece) => [
            piece.id,
            basisQuaternion(piece).invert().multiply(poses.get(piece.id)!),
          ]),
        );
        alignment?.resolve();
        alignment = {
          rotations,
          progress: 0,
          start: performance.now(),
          duration: 320 / getState().settings.speed,
          resolve,
        };
        invalidate();
      }),
  );
  const settlements: LayerAnimation[] = [];
  setSettlingReader(() =>
    settlements.map((a) => ({
      axis: a.axis,
      layer: a.layers[0],
      angle: a.angle!,
      velocity: a.velocity!,
      target: a.to,
    })),
  );
  function prepareTurn(token?: string) {
    const spec = token ? moveSpec(token) : null;
    // Iterate a snapshot because settling can remove items from the collection.
    // oxlint-disable-next-line unicorn/no-useless-spread
    for (const a of [...settlements]) {
      if (
        spec &&
        (spec.layers.length === 3 ||
          (spec.axis === a.axis && !spec.layers.includes(a.layers[0])))
      )
        continue;
      settlements.splice(settlements.indexOf(a), 1);
      finishLayerTurn(a.axis, a.layers[0], a.angle!, true);
    }
  }

  setAnimator(
    (token, duration) =>
      new Promise((resolve) => {
        const spec = moveSpec(token);
        animation = {
          token,
          axis: spec.axis,
          layers: spec.layers,
          from: 0,
          to: (spec.turns * Math.PI) / 2,
          start: performance.now(),
          duration,
          resolve,
        };
        invalidate();
      }),
    prepareTurn,
  );

  const turnAxis = new T.Vector3(),
    turnRotation = new T.Quaternion(),
    localAlignment = new T.Quaternion(),
    inverseOrientation = new T.Quaternion();
  function carrySettlements(beforeCube: CubeState, afterCube: CubeState) {
    for (const a of settlements) {
      const before = beforeCube.find((p) => p.pos[a.axis] === a.layers[0])!;
      const after = afterCube.find((p) => p.id === before.id)!;
      const delta = basisQuaternion(after).multiply(
        basisQuaternion(before).invert(),
      );
      const v = new T.Vector3().setComponent(a.axis, 1).applyQuaternion(delta);
      const axis = v.toArray().findIndex((x) => Math.abs(x) > 0.99);
      if (axis >= 0) {
        const sign = Math.sign(v.getComponent(axis));
        a.axis = axis;
        a.layers = [a.layers[0] * sign];
        a.angle! *= sign;
        a.to *= sign;
        a.velocity! *= sign;
      }
    }
  }
  function advanceSettlements(now: number, dt: number) {
    // Iterate a snapshot because settling can remove items from the collection.
    // oxlint-disable-next-line unicorn/no-useless-spread
    for (const a of [...settlements]) {
      const settings = getState().settings;
      const t = T.MathUtils.smoothstep(now, a.start, a.start + a.duration);
      const next = a.magnetic
        ? stepMagnet(
            a.angle!,
            a.velocity!,
            a.to,
            dt,
            settings.magnetStrength,
            settings.magnetDamping,
          )
        : { angle: T.MathUtils.lerp(a.from, a.to, t), velocity: 0 };
      a.angle = next.angle;
      a.velocity = next.velocity;
      if (
        (a.magnetic && settings.magnetStrength === 0) ||
        (Math.abs(a.angle - a.to) < 0.0001 && Math.abs(a.velocity) < 0.003)
      ) {
        settlements.splice(settlements.indexOf(a), 1);
        finishLayerTurn(
          a.axis,
          a.layers[0],
          settings.magnetStrength === 0 ? a.angle : a.to,
          true,
        );
      }
    }
  }
  function applyPoses(now: number, dt: number, s: AppState) {
    for (const a of settlements) {
      const angle = a.angle! - heldAngle(s.partialTurns, a.axis, a.layers[0]);
      turnRotation.setFromAxisAngle(
        turnAxis.set(0, 0, 0).setComponent(a.axis, 1),
        angle,
      );
      for (const p of s.cube)
        if (a.layers.includes(p.pos[a.axis])) {
          const root = layout.animatedRoot(p.id);
          root.position.applyQuaternion(turnRotation);
          root.quaternion.premultiply(turnRotation);
          root.updateMatrix();
        }
    }
    if (alignment) {
      const a = alignment;
      const t = Math.min(1, (now - a.start) / a.duration);
      a.progress = t * t * (3 - 2 * t);
      for (const piece of s.cube) {
        const rotation = a.rotations.get(piece.id);
        if (!rotation) continue;
        const root = layout.animatedRoot(piece.id);
        // Local offsets follow a piece even when another layer commits mid-snap.
        localAlignment.copy(rotation).slerp(identityRotation, a.progress);
        inverseOrientation.copy(root.quaternion).invert();
        turnRotation
          .copy(root.quaternion)
          .multiply(localAlignment)
          .multiply(inverseOrientation);
        root.position.applyQuaternion(turnRotation);
        root.quaternion.multiply(localAlignment);
        root.updateMatrix();
      }
      if (t === 1) {
        alignment = null;
        a.resolve();
      }
    }
    if (drag?.transition) {
      const { start, duration } = drag.transition;
      const t = T.MathUtils.smoothstep(now, start, start + duration);
      drag.angle = T.MathUtils.lerp(drag.initialAngle, drag.targetAngle, t);
      if (t === 1) drag.transition = undefined;
    }
    if (animation || drag) {
      const a = animation;
      let angle = drag?.angle || 0,
        axis = drag?.axis || 0,
        layers = drag?.layers || [];
      if (a) {
        axis = a.axis;
        layers = a.layers;
        if (a.magnetic) {
          const next = stepMagnet(
            a.angle!,
            a.velocity!,
            a.to,
            dt,
            s.settings.magnetStrength,
            s.settings.magnetDamping,
          );
          a.angle = angle = next.angle;
          a.velocity = next.velocity;
          if (s.settings.magnetStrength === 0) {
            animation = null;
            finishLayerTurn(axis, layers[0], angle);
          } else if (
            Math.abs(angle - a.to) < 0.0001 &&
            Math.abs(a.velocity) < 0.003
          ) {
            angle = a.to;
            animation = null;
            a.resolve();
          }
        } else {
          const raw = Math.min(1, (now - a.start) / a.duration);
          let t = raw;
          if (s.settings.easing === 'smooth') t = raw * raw * (3 - 2 * raw);
          else if (s.settings.easing === 'magnetic')
            t = 1 - Math.pow(1 - raw, 3);
          a.angle = angle = a.from + (a.to - a.from) * t;
          if (raw === 1) {
            animation = null;
            a.resolve();
          }
        }
      }
      if (drag || a?.layerTurn)
        angle -= heldAngle(s.partialTurns, axis, layers[0]);
      const q = turnRotation.setFromAxisAngle(
        turnAxis.set(0, 0, 0).setComponent(axis, 1),
        angle,
      );
      for (const p of s.cube)
        if (layers.includes(p.pos[axis])) {
          const root = layout.animatedRoot(p.id);
          root.position.applyQuaternion(q);
          root.quaternion.premultiply(q);
          root.updateMatrix();
        }
    }
  }
  return {
    settlements,
    prepareTurn,
    carrySettlements,
    advanceSettlements,
    applyPoses,
    get animation() {
      return animation;
    },
    get drag() {
      return drag;
    },
    set drag(value: Drag | null) {
      drag = value;
    },
    get active() {
      return Boolean(animation || settlements.length || alignment || drag);
    },
    get animating() {
      return Boolean(
        animation || settlements.length || alignment || drag?.transition,
      );
    },
    dispose() {
      prepareTurn();
      alignment?.resolve();
      setAlignmentAnimator(async () => {});
      setTransitionAnimator(async (change) => change());
      if (animation?.layerTurn)
        finishLayerTurn(animation.axis, animation.layers[0], animation.angle!);
      else animation?.resolve();
      setAnimator(async () => {});
      setSettlingReader(() => []);
    },
  };
}
