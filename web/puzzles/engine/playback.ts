import { apply } from './model';
import type { Definition, PuzzleState, Stage } from './types';

export interface Player {
  kind: 'scramble' | 'algorithm' | 'solution' | 'history';
  moves: string[];
  index: number;
  playing: boolean;
  base: PuzzleState;
  historyBase: string[];
  stages: Stage[];
}

// A player keeps the same move list and starting pose across cursor updates.
const timelines = new WeakMap<
  string[],
  { def: Definition; checkpoints: PuzzleState[] }
>();

export function playbackState(
  def: Definition,
  { base, moves }: Player,
  index: number,
) {
  let timeline = timelines.get(moves);
  if (!timeline || timeline.def !== def || timeline.checkpoints[0] !== base) {
    timeline = { def, checkpoints: [base] };
    timelines.set(moves, timeline);
  }
  const { checkpoints } = timeline;
  const stride = Math.max(64, Math.ceil(moves.length / 128));
  const block = Math.floor(index / stride);
  while (checkpoints.length <= block) {
    const end = checkpoints.length * stride;
    checkpoints.push(
      apply(def, checkpoints[checkpoints.length - 1], moves, end - stride, end),
    );
  }
  return apply(def, checkpoints[block], moves, block * stride, index);
}
