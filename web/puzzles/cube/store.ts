import { tx } from '@/lib/i18n';
import { alignedPartialForTurn, canTurnSequence, layerFace, moveForAngle, partialAfterAllowedMove, partialAfterMove, QUARTER, type PartialTurns } from './interaction';
import { apply, inverseMove, parseAlgorithm, solved, turn, type CubeState, type Face } from './model';
import { notify, patch, state, subscribe, type AppState, type Stage } from './state';

export { defaultSettings, getState, notify, patch, selectSticker, setAppearance, setPresentation, settings, subscribe, useCube } from './state';
export type { AppState, Mode, Player, Settings, Stage, View } from './state';

export type Animator = (move: string, duration: number) => Promise<void>;
let animate: Animator = async () => {};
let prepareTurn: (token?: string) => void = () => {};
let readSettling = () =>
  [] as {
    axis: number;
    layer: number;
    angle: number;
    velocity: number;
    target: number;
  }[];
export function setSettlingReader(read: typeof readSettling) {
  readSettling = read;
}
export const settlingTurns = () => readSettling();
let animateAlignment: (partial: PartialTurns) => Promise<void> = async () => {};
let animateTransition: (change: () => void) => Promise<void> = async (change) => change();
export function setTransitionAnimator(fn: typeof animateTransition) {
  animateTransition = fn;
}
export function setAnimator(
  fn: Animator,
  prepare: typeof prepareTurn = () => {},
) {
  animate = fn;
  prepareTurn = prepare;
}
export function setAlignmentAnimator(fn: typeof animateAlignment) {
  animateAlignment = fn;
}
export async function alignCube() {
  prepareTurn();
  const partial = state.partialTurns;
  if (!partial) return;
  const wasBusy = state.busy;
  patch({ busy: true });
  try {
    const pending = animateAlignment(partial);
    patch({ partialTurns: null });
    await pending;
  } finally {
    patch({ busy: wasBusy });
    if (!wasBusy) drainManualQueue();
  }
}
function alignmentFor(token: string) {
  const partial = state.partialTurns;
  return alignedPartialForTurn(partial, token, state.settings.turnTolerance) !==
    partial
    ? partial
    : null;
}
export function beginAlignedDrag(token: string) {
  if (state.solving || state.busy || state.dragging || !allowMoves([token]))
    return false;
  pause();
  patch({
    busy: true,
    dragging: true,
    player: null,
    currentMove: token + tx('legacy.m486'),
  });
  const partial = alignmentFor(token);
  try {
    if (partial) {
      void animateAlignment(partial).catch((error) => {
        notify(error instanceof Error ? error.message : tx('legacy.m487'));
      });
      patch({ partialTurns: null });
    }
    return true;
  } catch (error) {
    patch({ busy: false, dragging: false, currentMove: '' });
    notify(error instanceof Error ? error.message : tx('legacy.m487'));
    return false;
  }
}
export function allowMoves(moves: string[]): boolean {
  if (canTurnSequence(state.partialTurns, moves, state.settings.turnTolerance))
    return true;
  notify(tx('legacy.m488', { p0: state.settings.turnTolerance }));
  return false;
}
export function finishLayerTurn(
  axis: number,
  layer: number,
  angle: number,
  background = false,
) {
  if (
    (!background && state.solving) ||
    ![0, 1, 2].includes(axis) ||
    ![-1, 0, 1].includes(layer) ||
    !Number.isFinite(angle) ||
    (state.partialTurns && state.partialTurns.axis !== axis)
  )
    return;
  const target = Math.round(angle / QUARTER) * QUARTER;
  const token = moveForAngle(layerFace(axis, layer), target);
  const residual = angle - target;
  const angles: PartialTurns['angles'] = state.partialTurns
    ? [...state.partialTurns.angles]
    : [0, 0, 0];
  angles[layer + 1] = Math.abs(residual) < 0.00001 ? 0 : residual;
  const history = token
    ? [...state.history.slice(0, state.cursor), token]
    : state.history;
  patch({
    cube: token ? turn(state.cube, token) : state.cube,
    history,
    cursor: token ? history.length : state.cursor,
    partialTurns: angles.some(Boolean) ? { axis, angles } : null,
    ...(!background
      ? { busy: false, dragging: false, currentMove: '', player: null }
      : {}),
  });
}
let playGeneration = 0;
const manualQueue: string[] = [];
function drainManualQueue() {
  const next = manualQueue.shift();
  if (next) queueMicrotask(() => void perform(next));
}
export function pause() {
  playGeneration++;
  if (state.player) patch({ player: { ...state.player, playing: false } });
}
export async function runQuickAction(action: () => void | Promise<unknown>) {
  if (state.solving || state.dragging) return;
  pause();
  manualQueue.length = 0;
  const generation = playGeneration;
  if (state.busy)
    await new Promise<void>((resolve) => {
      const unsubscribe = subscribe(() => {
        if (state.busy && !state.solving) return;
        unsubscribe();
        resolve();
      });
    });
  if (generation !== playGeneration || state.solving || state.dragging) return;
  try {
    await action();
  } catch {
    notify(tx('common.error'));
  }
}
export async function perform(
  token: string,
  source: 'manual' | 'player' | 'undo' | 'redo' = 'manual',
  instant = false,
) {
  if (state.solving || state.dragging) return false;
  if (state.busy) {
    if (source === 'manual' && manualQueue.length < 50) {
      if (
        !allowMoves([state.currentMove, ...manualQueue, token].filter(Boolean))
      )
        return false;
      pause();
      patch({ player: null });
      manualQueue.push(token);
      return true;
    }
    return false;
  }
  prepareTurn(token);
  if (!allowMoves([token])) return false;
  if (source === 'manual') {
    pause();
    patch({ player: null });
  }
  patch({ busy: true, currentMove: token });
  try {
    const partial = alignmentFor(token);
    const alignment = partial && !instant ? animateAlignment(partial) : null;
    if (partial) patch({ partialTurns: null });
    if (!instant)
      await Promise.all([
        alignment,
        animate(
          token,
          (310 / state.settings.speed) * (token.includes('2') ? 1.25 : 1),
        ),
      ]);
    const cube = turn(state.cube, token),
      partialTurns = partialAfterMove(state.partialTurns, token);
    if (source === 'undo')
      patch({ cube, partialTurns, cursor: state.cursor - 1 });
    else if (source === 'redo')
      patch({ cube, partialTurns, cursor: state.cursor + 1 });
    else {
      const history = [...state.history.slice(0, state.cursor), token];
      patch({ cube, partialTurns, history, cursor: history.length });
    }
    return true;
  } finally {
    patch({ busy: false, currentMove: '' });
    drainManualQueue();
  }
}
export async function undo() {
  if (state.busy || state.solving) return;
  prepareTurn();
  if (state.cursor === 0) return;
  pause();
  patch({ player: null });
  await perform(inverseMove(state.history[state.cursor - 1]), 'undo');
}
export async function redo() {
  if (state.busy || state.solving) return;
  prepareTurn();
  if (state.cursor === state.history.length) return;
  pause();
  patch({ player: null });
  await perform(state.history[state.cursor], 'redo');
}
export async function resetCube() {
  if (state.busy || state.solving) return;
  prepareTurn();
  pause();
  manualQueue.length = 0;
  patch({ busy: true });
  try {
    await animateTransition(() => patch({
      cube: solved(),
      history: [],
      cursor: 0,
      player: null,
      scramble: '',
      scrambleCursor: 0,
      partialTurns: null,
    }));
  } finally {
    patch({ busy: false });
    drainManualQueue();
  }
  notify(tx('legacy.m489'));
}
export function loadPlayer(
  moves: string[],
  title: string,
  stages: Stage[] = [],
) {
  if (state.solving || state.busy) return;
  prepareTurn();
  if (!allowMoves(moves)) return;
  pause();
  patch({
    player: {
      moves,
      index: 0,
      title,
      playing: false,
      stages,
      base: state.cursor,
    },
  });
}
export async function playerNext() {
  if (state.solving) return;
  const p = state.player;
  if (!p || state.busy || p.index >= p.moves.length) return;
  const source = p.title === HISTORY_REPLAY_TITLE ? 'redo' : 'player';
  const ok = await perform(p.moves[p.index], source);
  if (ok && state.player?.moves === p.moves)
    patch({ player: { ...state.player, index: p.index + 1 } });
  else if (!ok) pause();
}
export async function playerPrevious() {
  if (state.solving) return;
  pause();
  const p = state.player;
  if (!p || state.busy || p.index === 0) return;
  if (
    await perform(inverseMove(p.moves[p.index - 1]), 'undo') &&
    state.player?.moves === p.moves
  )
    patch({ player: { ...state.player, index: p.index - 1, playing: false } });
}
export async function play() {
  if (!state.player?.moves.length || state.player.playing || state.busy || state.solving) return;
  if (state.player.index === state.player.moves.length) {
    seek(0);
    if (state.player?.index !== 0) return;
  }
  const generation = ++playGeneration;
  patch({ player: { ...state.player, playing: true } });
  while (
    generation === playGeneration &&
    !state.solving &&
    state.player &&
    state.player.index < state.player.moves.length
  ) {
    await playerNext();
  }
  if (state.player && generation === playGeneration)
    patch({ player: { ...state.player, playing: false } });
}
export function seek(index: number) {
  if (state.solving) return;
  pause();
  const p = state.player;
  if (!p || state.busy) return;
  prepareTurn();
  const target = Math.max(0, Math.min(p.moves.length, Math.round(index)));
  if (target === p.index) return;
  const moves =
    target < p.index
      ? p.moves.slice(target, p.index).reverse().map(inverseMove)
      : p.moves.slice(p.index, target);
  if (!allowMoves(moves)) return;
  const partialTurns = moves.reduce(
    (partial, token) =>
      partialAfterAllowedMove(partial, token, state.settings.turnTolerance),
    state.partialTurns,
  );
  const append = target > p.index && p.title !== HISTORY_REPLAY_TITLE;
  patch({
    cube: apply(state.cube, moves),
    partialTurns,
    history: append ? [...state.history.slice(0, state.cursor), ...moves] : state.history,
    cursor: state.cursor + target - p.index,
    player: { ...p, index: target, playing: false },
  });
}
export async function applyInstant(moves: string[], title?: string) {
  if (state.busy || state.solving) return;
  prepareTurn();
  if (!allowMoves(moves)) return;
  pause();
  const base = state.cursor,
    history = [...state.history.slice(0, state.cursor), ...moves];
  patch({ busy: true });
  try {
    await animateTransition(() => patch({
      cube: apply(state.cube, moves),
      partialTurns: moves.reduce(
        (partial, token) =>
          partialAfterAllowedMove(partial, token, state.settings.turnTolerance),
        state.partialTurns,
      ),
      history,
      cursor: history.length,
      player: title
        ? { moves, title, index: moves.length, playing: false, stages: [], base }
        : null,
    }));
  } finally {
    patch({ busy: false });
    drainManualQueue();
  }
}
export function restoreHistory(history: string[], cursor: number, cube?: CubeState) {
  if (state.busy || state.solving) return;
  prepareTurn();
  pause();
  patch({
    cube: cube ?? apply(solved(), history.slice(0, cursor)),
    history,
    cursor,
    player: null,
    partialTurns: null,
  });
}
export const HISTORY_REPLAY_TITLE = 'History replay';
export function replayHistory() {
  if (state.busy || state.solving) return;
  prepareTurn();
  const moves = state.history.slice(0, state.cursor);
  if (!moves.length) return;
  restoreHistory(state.history, 0);
  loadPlayer(moves, HISTORY_REPLAY_TITLE);
  void play();
}
export function hasScrambleCheckpoint(s: Pick<AppState, 'scramble' | 'scrambleCursor' | 'history' | 'cursor'>) {
  if (!s.scramble || s.scrambleCursor <= 0 || s.cursor < s.scrambleCursor) return false;
  const moves = s.scramble.split(' ');
  const start = s.scrambleCursor - moves.length;
  return start >= 0 && moves.every((move, index) => s.history[start + index] === move);
}
export function stopReplay() {
  if (!state.player) return;
  pause();
  patch({ player: null });
  notify(tx('legacy.m490'));
}
export function runAlgorithm(input: string) {
  if (state.busy || state.solving) return;
  try {
    const moves = parseAlgorithm(input);
    if (!moves.length) throw new Error(tx('legacy.m491'));
    if (!allowMoves(moves)) return;
    loadPlayer(moves, 'Algorithm');
    void play();
  } catch (e) {
    notify((e as Error).message);
  }
}
export const cameraActions: {
  fit: () => void;
  reset: () => void;
  face: (face: Face) => void;
  focus: () => void;
} = { fit: () => {}, reset: () => {}, face: () => {}, focus: () => {} };
