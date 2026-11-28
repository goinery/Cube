import * as T from 'three';
import { magneticEase, stepMagnet } from '@/lib/rendering/magnet';
import { quaternions, turnAxes } from './geometry-frame';
import type { createModel } from './geometry';
import { sameLayer, turnsConflict, visibleTurns } from './interaction';
import { ROTATIONS, affects, type PuzzleState } from './model';
import {
  SHAPE_SETTINGS, applyAlignment, applyPartialTurn, captureAlignment, rebaseTipAlignment,
  updateDragTransition, type AlignmentPose,
} from './motion';
import {
  finishDrag, getState, patch, setAlignmentAnimator, setAnimator, setSettlingReader,
  setTransitionAnimator, type Animation, type State,
} from './store';
import type { Drag } from './viewport-interaction';

interface ActiveTurn extends Animation {
  start: number;
  angle: number;
  velocity: number;
  resolve: (angle: number) => void;
}

interface Alignment extends AlignmentPose {
  start: number;
  duration: number;
  resolve: () => void;
}

interface MotionOptions {
  model: ReturnType<typeof createModel>;
  displayedSettings: State['settings'];
  readDrag: () => Drag | null;
  modelChanged: () => void;
  invalidate: () => void;
}

export function createViewportMotion({
  model, displayedSettings, readDrag, modelChanged, invalidate,
}: MotionOptions) {
  let animation: ActiveTurn | null = null;
  const settlements: ActiveTurn[] = [];
  let alignment: Alignment | null = null;
  const rotation = new T.Quaternion();
  let previousAlignmentPose: AlignmentPose | null = null;
  let previousModel: State | null = null,
    previousTurnAngle = NaN,
    previousTurnAxis = -1,
    previousTurnLayer = '',
    previousAlignment = -1;

  function updateModel(destination = false) {
    const s = getState();
    const drag = readDrag();
    const layout = destination ? s.settings : displayedSettings;
    const turn = animation
      ? { ...animation.move, angle: animation.angle }
      : drag?.move
        ? { ...drag.move, angle: drag.angle }
        : null;
    const progress = alignment?.progress ?? -1;
    if (
      !destination &&
      !settlements.length &&
      previousModel?.puzzle === s.puzzle &&
      previousModel.partials === s.partials &&
      SHAPE_SETTINGS.every(
        (key) => previousModel!.settings[key] === layout[key],
      ) &&
      previousModel.settings.showMagnets === layout.showMagnets &&
      previousTurnAngle === (turn?.angle ?? 0) &&
      previousTurnAxis === (turn?.axis ?? -1) &&
      previousTurnLayer === (turn?.layer ?? '') &&
      previousAlignment === progress &&
      previousAlignmentPose === alignment
    )
      return false;
    model.update({ ...s, settings: layout });
    if (alignment) {
      if (previousModel && previousModel.puzzle !== s.puzzle)
        rebaseTipAlignment(alignment, previousModel.puzzle, s.puzzle);
      model.pieces.forEach((piece, index) => {
        applyAlignment(
          piece.root,
          alignment!.rotations[index],
          alignment!.progress,
        );
      });
      applyAlignment(
        model.core,
        alignment.rotations[model.pieces.length],
        alignment.progress,
      );
    }
    const pendingTurns = settlements.map((a) => ({
      ...a.move,
      angle: a.angle,
    }));
    for (const visible of visibleTurns(
      [
        ...s.partials.filter(
          (p) => !pendingTurns.some((a) => sameLayer(p, a)),
        ),
        ...pendingTurns,
      ],
      turn,
    )) {
      rotation.setFromAxisAngle(turnAxes[visible.axis], visible.angle);
      for (let i = 0; i < model.pieces.length; i++)
        if (affects(i, s.puzzle.rotations[i], visible)) {
          applyPartialTurn(
            model.pieces[i].root,
            s.puzzle.rotations[i],
            visible,
            rotation,
          );
        }
      if (visible.layer === 'base')
        model.core.quaternion.premultiply(rotation);
    }
    model.root.updateMatrixWorld(true);
    if (destination) {
      previousModel = null;
      return true;
    }
    previousModel = { ...s, settings: { ...layout } };
    previousTurnAngle = turn?.angle ?? 0;
    previousTurnAxis = turn?.axis ?? -1;
    previousTurnLayer = turn?.layer ?? '';
    previousAlignment = progress;
    previousAlignmentPose = alignment;
    modelChanged();
    return true;
  }

  function advance(time: number, dt: number) {
    const s = getState();
    const drag = readDrag();
    if (alignment)
      alignment.progress = T.MathUtils.smoothstep(
        time,
        alignment.start,
        alignment.start + alignment.duration,
      );
    if (drag?.move) updateDragTransition(drag, time);
    let completed: typeof animation = null;
    // Iterate a snapshot because settling can remove items from the collection.
    // oxlint-disable-next-line unicorn/no-useless-spread
    for (const a of [...settlements, ...(animation ? [animation] : [])]) {
      a.start ||= time;
      const duration = a.duration ?? 330 / s.settings.speed;
      let done = false;
      if (a.magnetic) {
        if (s.settings.magnetStrength === 0) done = true;
        else {
          const next = stepMagnet(
            a.angle,
            a.velocity,
            a.to,
            dt,
            s.settings.magnetStrength,
            s.settings.magnetDamping,
          );
          a.angle = next.angle;
          a.velocity = next.velocity;
          if (
            Math.abs(a.angle - a.to) < 0.0001 &&
            Math.abs(a.velocity) < 0.003
          ) {
            a.angle = a.to;
            done = true;
          }
        }
      } else {
        const t = Math.min(1, (time - a.start) / duration),
          eased =
            s.settings.easing === 'linear'
              ? t
              : s.settings.easing === 'magnetic' && !a.duration
                ? magneticEase(t)
                : t * t * (3 - 2 * t);
        a.angle = T.MathUtils.lerp(a.from, a.to, eased);
        done = t === 1;
      }
      if (done) {
        if (a === animation) completed = a;
        else {
          settlements.splice(settlements.indexOf(a), 1);
          finishDrag(a.move, a.angle, true);
          a.resolve(a.angle);
        }
      }
    }
    return completed;
  }

  function finishFrame(completed: ActiveTurn | null) {
    if (alignment?.progress === 1) {
      const completedAlignment = alignment;
      alignment = null;
      completedAlignment.resolve();
    }
    if (completed) {
      animation = null;
      completed.resolve(completed.angle);
    }
  }

  function rebaseSettlingTips(before: PuzzleState, after: PuzzleState) {
    for (const turn of settlements) {
      if (turn.move.layer !== 'tip') continue;
      const tip = [0, 1, 2, 3].find((i) => ROTATIONS[before.rotations[i]][i] === turn.move.axis)!;
      turn.move = { ...turn.move, axis: ROTATIONS[after.rotations[tip]][tip] };
    }
  }

  setSettlingReader(() =>
    settlements.map((a) => ({
      axis: a.move.axis,
      layer: a.move.layer,
      angle: a.angle,
      velocity: a.velocity,
      target: a.to,
    })),
  );
  setTransitionAnimator((change) => new Promise<void>((resolve) => {
    updateModel();
    const poses = [...model.pieces.map((piece) => piece.root.quaternion.clone()), model.core.quaternion.clone()];
    change();
    const puzzle = getState().puzzle;
    const rotations = [...puzzle.rotations, puzzle.frame].map((orientation, i) =>
      quaternions[orientation].clone().invert().multiply(poses[i]),
    );
    alignment?.resolve();
    alignment = {
      rotations, progress: 0, start: performance.now(),
      duration: 320 / getState().settings.speed, resolve,
    };
    previousModel = null;
    invalidate();
  }));
  setAlignmentAnimator(
    (partial, duration) =>
      new Promise((resolve) => {
        const pose = captureAlignment(getState().puzzle, partial, alignment);
        alignment?.resolve();
        alignment = { ...pose, start: performance.now(), duration, resolve };
        invalidate();
      }),
  );
  setAnimator(
    (a) =>
      new Promise((resolve) => {
        const pending = {
          ...a,
          start: 0,
          angle: a.from,
          velocity: a.velocity ?? 0,
          resolve,
        };
        if (a.layerTurn) {
          settlements.push(pending);
          patch({ settling: true });
        } else animation = pending;
        invalidate();
      }),
    (move) => {
      // Iterate a snapshot because settling can remove items from the collection.
      // oxlint-disable-next-line unicorn/no-useless-spread
      for (const a of [...settlements]) {
        if (
          move &&
          !sameLayer(a.move, move) &&
          !turnsConflict({ ...a.move, angle: a.angle }, move)
        )
          continue;
        settlements.splice(settlements.indexOf(a), 1);
        finishDrag(a.move, a.angle, true);
        a.resolve(a.angle);
      }
      updateModel();
    },
  );

  return {
    updateModel,
    advance,
    finishFrame,
    rebaseSettlingTips,
    get animating() { return Boolean(animation || alignment); },
    get settling() { return settlements.length > 0; },
    invalidatePose() { previousModel = null; },
    dispose() {
      animation?.resolve(animation.to);
      animation = null;
      alignment?.resolve();
      alignment = null;
      setAnimator();
      setSettlingReader(() => []);
      setAlignmentAnimator(async () => {});
      setTransitionAnimator(async (change) => change());
    },
  };
}
