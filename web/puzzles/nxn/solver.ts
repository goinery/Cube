import { apply, colorSolved, definition, pictureSolved } from '../engine/model';
import { simplifyMoves } from '../engine/orbit-solver';
import { shortSolution } from '../engine/short-search';
import type { NxnSolveRequest, SolveOutput } from '../engine/solver-types';
import type { Message } from '../engine/types';

/** One entry point for every supported cube order; only 3×3 offers CFOP. */
export async function solveNxn(
  request: NxnSolveRequest,
  progress: (message: Message) => void = () => {},
): Promise<SolveOutput> {
  if (request.id === 'cube') {
    const { solveState } = await import('../cube/solver-core');
    if (request.mode !== 'standard' && request.mode !== 'cfop')
      throw new Error('solver.unsupportedMode');
    const cfop = request.mode === 'cfop' ? (await import('../cube/cfop')).solveCfop : undefined;
    return solveState(request.state, request.pictures, progress, cfop);
  }
  if (request.mode !== 'standard') throw new Error('solver.unsupportedMode');
  const { state, pictures } = request;
  const def = definition(request.id);
  const isSolved = pictures ? pictureSolved : colorSolved;
  if (isSolved(def, state)) return { moves: [], stages: [] };
  progress({ key: 'solver.searching' });
  const short = shortSolution(def, state);
  let result: SolveOutput;
  if (short) {
    result = { moves: short, stages: [] };
  } else if (def.order === 2) {
    const { solveSmallOrMinx } = await import('../engine/solver-bridge');
    result = { moves: await solveSmallOrMinx(def, state), stages: [] };
  } else {
    const { solveReduction } = await import('./reduction-solver');
    result = await solveReduction(def, state, pictures, progress);
  }
  const moves = simplifyMoves(def, result.moves);
  if (!isSolved(def, apply(def, state, moves))) throw new Error('solver.failed');
  return { ...result, moves };
}
