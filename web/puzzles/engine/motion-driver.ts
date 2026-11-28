import { Quaternion, Vector3 } from 'three';
import { moveSpec } from './model';
import type { Definition, Move, PuzzleState, V3 } from './types';

export interface Track {
  id: number;
  key: string;
  axis: V3;
  pieces: number[];
  angle: number;
  from: number;
  target: number;
  velocity: number;
  started: number;
  duration: number;
  mode: 'held' | 'drag' | 'spring' | 'command' | 'glide';
  resolve?: () => void;
  dragTransition?: { started: number; duration: number };
}

export interface MotionDriver {
  step: number;
  count: number;
  pose: (piece: number, target?: Quaternion) => Quaternion;
  move: (token: string) => Move;
  ids: (move: Move) => number[];
  conflicts?: (track: Track, move: Move, ids: number[]) => boolean;
  carry?: (
    track: Track,
    move: Move,
    ids: number[],
  ) => { axis: V3; key: string } | null;
}

export function createMotionDriver(def: Definition, state: () => PuzzleState): MotionDriver {
  return {
    step: def.step,
    count: def.pieces.length,
    pose: (i, target = new Quaternion()) =>
      target.copy(def.group.quaternions[state().rotations[i]]),
    move: (token) => moveSpec(def, token),
    ids: (move) => {
      const rotations = state().rotations;
      const ids: number[] = [];
      for (let i = 0; i < rotations.length; i++) {
        if (move.affects(i, rotations[i])) ids.push(i);
      }
      return ids;
    },
    carry: (track, move) => {
      if (!move.whole) return null;
      const axis = new Vector3(...track.axis).applyQuaternion(def.group.quaternions[move.rotation]);
      if (def.id !== 'megaminx' && /^[xyz]$/.test(track.key)) {
        const component = axis.toArray().findIndex((n) => Math.abs(n) > 0.9);
        const sign = Math.sign(axis.getComponent(component));
        track.angle *= sign;
        track.from *= sign;
        track.target *= sign;
        track.velocity *= sign;
        return {
          axis: new Vector3().setComponent(component, 1).toArray(),
          key: ['x', 'y', 'z'][component],
        };
      }
      const face = def.faces.find((f) => axis.dot(new Vector3(...f.normal)) > 0.99999);
      let key = track.key;
      if (face) {
        key = /^[MES]$/.test(key)
          ? `${(def.order + 1) / 2}${face.id}`
          : key.replace(/(?:BR|BL|FR|FL|DR|DL|[URFDLB])/, face.id);
      }
      return { axis: axis.toArray(), key };
    },
  };
}
