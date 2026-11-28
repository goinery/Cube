import { solved as cubeSolved, type Basis, type Vec } from '../cube/model';
import { solveState } from '../cube/solver-core';
import { apply, rotatePoint } from '../engine/model';
import { solveFourColor } from './four-phase';
import { solveFiveSkeleton } from './five-reduction';
import { solveOrbit } from '../engine/orbit-solver';
import type { Definition, Message, PuzzleState, Stage } from '../engine/types';
function fiveProjection(def: Definition) {
  const rim = def.order - 1;
  const byAnchor = new Map(def.pieces.map((p, i) => [p.anchor.join(','), i]));
  const three = cubeSolved();
  const representatives = three.map((p) =>
    byAnchor.get(p.home.map((v) => v * rim).join(','))!,
  );
  // Every wing and movable center belongs to a middle edge or fixed center.
  const groups = def.pieces.map((p) =>
    byAnchor.get(p.anchor.map((v) => (Math.abs(v) === rim ? v : 0)).join(','))!,
  );
  return { three, representatives, groups };
}
const projections = new WeakMap<
  Definition,
  ReturnType<typeof fiveProjection>
>();
function projectionFor(def: Definition) {
  let projection = projections.get(def);
  if (!projection) {
    projection = fiveProjection(def);
    projections.set(def, projection);
  }
  return projection;
}
function reducedThree(def: Definition, state: PuzzleState) {
  const { three, representatives } = projectionFor(def);
  return three.map((piece, i) => {
    const rotation = state.rotations[representatives[i]];
    return {
      ...piece,
      pos: rotatePoint(def, rotation, piece.home).map(Math.round) as Vec,
      basis: (
        [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ] as Vec[]
      ).map((v) => rotatePoint(def, rotation, v).map(Math.round)) as Basis,
    };
  });
}

export async function solveReduction(
  def: Definition,
  initial: PuzzleState,
  pictures: boolean,
  progress: (message: Message) => void,
) {
  let state = initial;
  const moves: string[] = [];
  const add = (sequence: string[]) => {
    moves.push(...sequence);
    state = apply(def, state, sequence);
  };
  progress({ key: 'solver.reducing' });
  if (def.order === 5) {
    const { groups } = projectionFor(def);
    // Outer turns and whole-cube rotations preserve each of these groups.
    if (state.rotations.every((r, i) => r === state.rotations[groups[i]]))
      return {
        moves: solveState(reducedThree(def, state), 'standard', pictures).moves,
        stages: [] as Stage[],
      };
  }
  if (def.order === 4) add(solveFourColor(def, state, pictures));
  else add(solveFiveSkeleton(def, state));
  if (pictures && def.order === 5)
    add(solveState(reducedThree(def, state), 'standard', true).moves);
  const kinds =
    def.order === 4
      ? pictures
        ? ['wing', 'center']
        : []
      : pictures
        ? ['wing', 'x-center', 't-center']
        : ['t-center'];
  for (const kind of kinds) {
    progress({ key: 'solver.orbit', params: { kindKey: `puzzle.${kind}` } });
    add(solveOrbit(def, state, kind, pictures));
  }
  return { moves, stages: [] as Stage[] };
}
