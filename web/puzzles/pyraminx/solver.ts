import { tx } from '@/lib/i18n';
import {
AXES,
COMPOSE,
INVERSE,
ROTATIONS,
apply,
isSolved,
moveEffect,
moveRotation,
moveToken,
parseMove,
turn,
type PuzzleState,
} from './model';
const MOVES = AXES.flatMap((a) => [a, a + "'"]);
const specs = MOVES.map(parseMove);
const encode = (r: number[]) => r.reduce((n, x) => n * 12 + x, 0);
interface Coordinate {
  index: Map<number, number>;
  transitions: Uint16Array;
}
function coordinate(pieces: number[]): Coordinate {
  const effects = MOVES.map(moveEffect);
  const states = [pieces.map(() => 0)],
    index = new Map([[0, 0]]),
    transitions: number[] = [];
  for (let head = 0; head < states.length; head++) {
    const current = states[head];
    for (let m = 0; m < specs.length; m++) {
      const rotations = effects[m].pieces;
      let key = 0;
      for (let i = 0; i < pieces.length; i++)
        key = key * 12 + rotations[pieces[i]][current[i]];
      let n = index.get(key);
      if (n === undefined) {
        n = states.length;
        index.set(key, n);
        states.push(current.map((r, i) => rotations[pieces[i]][r]));
      }
      transitions.push(n);
    }
  }
  return { index, transitions: Uint16Array.from(transitions) };
}
function buildTables(progress?: (status: string) => void) {
  progress?.(tx('legacy.m500'));
  const edges = coordinate([8, 9, 10, 11, 12, 13]),
    centers = coordinate([4, 5, 6, 7]);
  const width = centers.index.size;
  function advance(key: number, move: number) {
    const edge = Math.floor(key / width), center = key % width;
    return edges.transitions[edge * MOVES.length + move] * width +
      centers.transitions[center * MOVES.length + move];
  }
  progress?.(tx('legacy.m501'));
  // Cache a complete five-turn neighbourhood. The forward search stops on
  // first contact with its boundary, preserving shortest body solutions.
  const distance = new Map([[0, 0]]);
  let frontier = [0];
  for (let depth = 1; depth <= 5; depth++) {
    const nextFrontier: number[] = [];
    for (const state of frontier) {
      for (let m = 0; m < MOVES.length; m++) {
        const next = advance(state, m);
        if (distance.has(next)) continue;
        distance.set(next, depth);
        nextFrontier.push(next);
      }
    }
    frontier = nextFrontier;
  }
  return { edges, centers, distance, width, advance };
}
type SolverTables = ReturnType<typeof buildTables>;
let tables: SolverTables | undefined;
export function prepareSolver(progress?: (status: string) => void) {
  return tables ??= buildTables(progress);
}
function bodySolution(start: number, { distance, advance }: SolverTables) {
  const path: string[] = [];
  let meeting = start;
  if (!distance.has(start)) {
    const queue = [start], incoming = new Map([[start, -1]]);
    search: for (let head = 0; head < queue.length; head++) {
      for (let m = 0; m < MOVES.length; m++) {
        const next = advance(queue[head], m);
        if (incoming.has(next)) continue;
        incoming.set(next, m);
        if (distance.has(next)) {
          meeting = next;
          break search;
        }
        queue.push(next);
      }
    }
    if (meeting === start) throw new Error(tx('legacy.m502'));
    for (let key = meeting; key !== start;) {
      const m = incoming.get(key)!;
      path.push(MOVES[m]);
      key = advance(key, m ^ 1);
    }
    path.reverse();
  }
  while (meeting !== 0) {
    const depth = distance.get(meeting)!;
    const move = specs.findIndex((_, m) => distance.get(advance(meeting, m)) === depth - 1);
    path.push(MOVES[move]);
    meeting = advance(meeting, move);
  }
  return path;
}
export function solvePuzzle(
  original: PuzzleState,
  progress?: (status: string) => void,
) {
  const inv = INVERSE[original.frame];
  let state: PuzzleState = {
    rotations: original.rotations.map((r) => COMPOSE[inv][r]),
    frame: 0,
  };
  const moves: string[] = [];
  if (state.rotations.slice(4).some((r) => r !== 0)) {
    const tables = prepareSolver(progress);
    const e = tables.edges.index.get(encode(state.rotations.slice(8))),
      c = tables.centers.index.get(encode(state.rotations.slice(4, 8)));
    if (e === undefined || c === undefined) throw new Error(tx('legacy.m502'));
    moves.push(...bodySolution(e * tables.width + c, tables));
    state = apply(state, moves);
  }
  const bodyLength = moves.length;
  for (let axis = 0; axis < 4; axis++) {
    if (!state.rotations[axis]) continue;
    const token = [moveToken(axis, 'tip'), moveToken(axis, 'tip', -1)].find(
      (m) => turn(state, m).rotations[axis] === 0,
    );
    if (!token) throw new Error(tx('legacy.m503'));
    moves.push(token);
    state = turn(state, token);
  }
  const result = moves.map((token) => {
    const m = parseMove(token);
    return moveToken(ROTATIONS[original.frame][m.axis], m.layer, m.direction);
  });
  const tipLength = result.length - bodyLength;
  // A base turn changes the puzzle frame. Matching all colours alone leaves
  // that frame rotated, which also leaves face photos in the wrong direction.
  // A matching body/base pair rotates the complete tetrahedron by 120 degrees.
  const frames = [{ frame: original.frame, moves: [] as string[] }];
  const seen = new Set([original.frame]);
  for (let i = 0; i < frames.length; i++) {
    const current = frames[i];
    if (current.frame === 0) {
      result.push(...current.moves);
      break;
    }
    for (const move of specs) {
      const frame = COMPOSE[moveRotation(move)][current.frame];
      if (seen.has(frame)) continue;
      seen.add(frame);
      frames.push({
        frame,
        moves: [
          ...current.moves,
          moveToken(move.axis, 'body', move.direction),
          moveToken(move.axis, 'base', move.direction),
        ],
      });
    }
  }
  const restored = apply(original, result);
  if (!isSolved(restored) || restored.frame !== 0)
    throw new Error(tx('legacy.m504'));
  return {
    moves: result,
    bodyLength,
    tipLength,
    orientationLength: result.length - bodyLength - tipLength,
  };
}
