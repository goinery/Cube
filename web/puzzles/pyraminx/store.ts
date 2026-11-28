import type { PuzzleSettings as Settings } from '@/puzzles/config';
import { builtinLabel,i18n,tx } from '@/lib/i18n';
import {
createPuzzleSettings,
DEFAULT_PRESETS,
GENERAL_KEYS,
PUZZLE_DEFAULTS,
STUDIO_DEFAULTS,
} from '@/puzzles/config';
import { useSyncExternalStore } from 'react';
import { magneticTarget } from '@/lib/rendering/magnet';
import type { Mode,View } from '@/lib/workspace/types';
import {
heldAngle,
partialsAfterMove,
sameLayer,
turnsConflict,
visibleTurns,
type PartialTurn,
} from './interaction';
import {
AXES,
apply,
FACE_COLORS,
inverseMove,
isSolved,
moveToken,
parseAlgorithm,
parseMove,
solved,
TILES,
TURN,
turn,
type Move,
type PuzzleState
} from './model';
export type { PartialTurn } from './interaction';
export interface Photo {
  src: string;
  scale: number;
  x: number;
  y: number;
  rotation: number;
}
export interface Player {
  moves: string[];
  index: number;
  titleKey: string;
  playing: boolean;
  bodyLength?: number;
}
export const HISTORY_REPLAY = 'legacy.m393';
export interface Preset {
  name: string;
  algorithm: string;
}
export const defaultPresets = (): Preset[] =>
  DEFAULT_PRESETS.pyraminx.map(({ labelKey, algorithm }) => ({
    name: tx(labelKey),
    algorithm,
  }));
export function presetLabel(preset: Preset) {
  const index = defaultPresets().findIndex(
    (item) => item.algorithm === preset.algorithm,
  );
  return index < 0
    ? preset.name
    : builtinLabel(preset.name, DEFAULT_PRESETS.pyraminx[index].labelKey);
}
export const defaultKeys = (): Record<string, string> => ({
  ...Object.fromEntries(
    AXES.flatMap((axis) =>
      (['body', 'tip', 'base'] as const).flatMap((layer) =>
        [1, -1].map((d) => [
          moveToken(AXES.indexOf(axis), layer, d),
          `${layer === 'base' ? 'Mod+Alt+' : layer === 'tip' ? 'Alt+' : ''}${d < 0 ? 'Shift+' : ''}Key${axis}`,
        ]),
      ),
    ),
  ),
  ...GENERAL_KEYS,
});
export interface State {
  puzzle: PuzzleState;
  history: string[];
  cursor: number;
  partials: PartialTurn[];
  settings: Settings;
  mode: Mode;
  view: View;
  busy: boolean;
  dragging: boolean;
  settling: boolean;
  currentMove: string;
  player: Player | null;
  scramble: string;
  notice: string;
  selected: string[];
  colors: Record<string, string>;
  photos: Record<string, Photo>;
  editFace: number;
  presets: Preset[];
  keybindings: Record<string, string>;
  autoSave: boolean;
  presentation: boolean;
  solving: boolean;
  solveStatus: string;
  ready: boolean;
}
export const defaultColors = () =>
  Object.fromEntries(TILES.map((t) => [t.id, FACE_COLORS[t.face]]));
export const defaultPyraminxSettings = (): Settings => createPuzzleSettings('pyraminx');
let state: State = {
  puzzle: solved(),
  history: [],
  cursor: 0,
  partials: [],
  settings: defaultPyraminxSettings(),
  mode: STUDIO_DEFAULTS.mode,
  view: STUDIO_DEFAULTS.view,
  busy: false,
  dragging: false,
  settling: false,
  currentMove: '',
  player: null,
  scramble: '',
  notice: '',
  selected: [],
  colors: defaultColors(),
  photos: {},
  editFace: PUZZLE_DEFAULTS.pyraminx.editFace,
  presets: defaultPresets(),
  keybindings: defaultKeys(),
  autoSave: STUDIO_DEFAULTS.autoSave,
  presentation: STUDIO_DEFAULTS.presentation,
  solving: false,
  solveStatus: '',
  ready: false,
};
const listeners = new Set<() => void>();
export const getState = () => state;
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function patch(update: Partial<State>) {
  if (
    Object.entries(update).every(([k, v]) =>
      Object.is(state[k as keyof State], v),
    )
  )
    return;
  state = { ...state, ...update };
  listeners.forEach((fn) => fn());
}
export const usePyraminx = () =>
  useSyncExternalStore(subscribe, getState, getState);
let noticeTimer: ReturnType<typeof setTimeout>;
export function notify(notice: string) {
  patch({ notice });
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => patch({ notice: '' }), 4500);
}
export interface Animation {
  move: Move;
  from: number;
  to: number;
  magnetic?: boolean;
  velocity?: number;
  duration?: number;
  layerTurn?: boolean;
}
const finishWithoutAnimation = async (a: Animation) => {
  if (a.layerTurn) finishDrag(a.move, a.to, true);
  return a.to;
};
let animator: (a: Animation) => Promise<number> = finishWithoutAnimation;
let animateTransition: (change: () => void) => Promise<void> = async (change) => change();
export function setTransitionAnimator(fn: typeof animateTransition) {
  animateTransition = fn;
}
let alignmentAnimator: (
  partial: PartialTurn,
  duration: number,
) => Promise<void> = async () => {};
export function setAlignmentAnimator(fn: typeof alignmentAnimator) {
  alignmentAnimator = fn;
}
let interruptMagnet: (move?: Move) => void = () => {};
let readSettling = () =>
  [] as {
    axis: number;
    layer: string;
    angle: number;
    velocity: number;
    target: number;
  }[];
export function setSettlingReader(read: typeof readSettling) {
  readSettling = read;
}
export const settlingTurns = () => readSettling();
export function setAnimator(
  fn: typeof animator = finishWithoutAnimation,
  interrupt: typeof interruptMagnet = () => {},
) {
  animator = fn;
  interruptMagnet = interrupt;
}
export function interruptSettling(move?: Move) {
  interruptMagnet(move);
}
export const cameraActions = {
  reset: () => {},
  fit: () => {},
  face: (_face: number) => {},
  focus: () => {},
};
let generation = 0;
export function pause() {
  generation++;
  if (state.player) patch({ player: { ...state.player, playing: false } });
}
export async function runQuickAction(action: () => void | Promise<unknown>) {
  if (state.solving || state.dragging) return;
  pause();
  const token = generation;
  if (state.busy)
    await new Promise<void>((resolve) => {
      const unsubscribe = subscribe(() => {
        if (state.busy && !state.solving) return;
        unsubscribe();
        resolve();
      });
    });
  if (token !== generation || state.solving || state.dragging) return;
  try {
    await action();
  } catch {
    notify(tx('common.error'));
  }
}
export function canAlign(partials = state.partials) {
  return partials.every(
    (p) =>
      Math.abs(p.angle) <=
      (state.settings.turnTolerance * Math.PI) / 180 + 1e-8,
  );
}
function startAlignment(partials = state.partials) {
  if (!partials.length) return Promise.resolve();
  const animations = visibleTurns(partials).map((partial) =>
    alignmentAnimator(
      partial,
      Math.max(
        180,
        Math.min(
          420,
          (220 + (Math.abs(partial.angle) / TURN) * 160) / state.settings.speed,
        ),
      ),
    ),
  );
  patch({ partials: state.partials.filter((p) => !partials.includes(p)) });
  return Promise.all(animations).then(() => {});
}
export async function align(force = false) {
  interruptSettling();
  if (!state.partials.length) return true;
  if (!force && !canAlign()) {
    notify(tx('legacy.m510', { p0: state.settings.turnTolerance }));
    return false;
  }
  const wasBusy = state.busy,
    previousMove = state.currentMove;
  patch({ busy: true, currentMove: tx('legacy.m511') });
  try {
    await startAlignment();
    return true;
  } finally {
    patch({ busy: wasBusy, currentMove: previousMove });
  }
}
export async function perform(
  token: string,
  source: 'manual' | 'player' | 'undo' | 'redo' = 'manual',
) {
  if (state.busy || state.solving || state.dragging) return false;
  const move = parseMove(token);
  interruptSettling(move);
  const conflicts = state.partials.filter((p) => turnsConflict(p, move));
  if (!canAlign(conflicts)) {
    notify(tx('legacy.m512'));
    return false;
  }
  if (source === 'manual') {
    pause();
    patch({ player: null });
  }
  patch({ busy: true, currentMove: token });
  try {
    const alignment = startAlignment(conflicts);
    const from = heldAngle(state.partials, move);
    await animator({ move, from, to: from - TURN * move.direction });
    const puzzle = turn(state.puzzle, token);
    const partials = partialsAfterMove(state.partials, move);
    if (source === 'undo')
      patch({ puzzle, partials, cursor: state.cursor - 1 });
    else if (source === 'redo')
      patch({ puzzle, partials, cursor: state.cursor + 1 });
    else {
      const history = [...state.history.slice(0, state.cursor), token];
      patch({ puzzle, partials, history, cursor: history.length });
    }
    // Commit the new layer at its visible endpoint even if the old layer is
    // still aligning; its local visual offsets follow the committed pieces.
    await alignment;
    return true;
  } finally {
    patch({ busy: false, currentMove: '' });
  }
}
export function beginDrag(move: Move) {
  interruptSettling(move);
  if (state.busy || state.solving) return false;
  const conflicts = state.partials.filter((p) => turnsConflict(p, move));
  if (!canAlign(conflicts)) {
    notify(tx('legacy.m510', { p0: state.settings.turnTolerance }));
    return false;
  }
  pause();
  patch({
    busy: true,
    dragging: true,
    player: null,
    currentMove: moveToken(move.axis, move.layer),
  });
  if (conflicts.length)
    void startAlignment(conflicts).catch(() => notify(tx('legacy.m487')));
  return true;
}
let dragCompletion = 0;
export function finishDrag(move: Move, angle: number, background = false) {
  if (!background) dragCompletion++;
  const turns = Math.round(-angle / TURN),
    n = ((turns % 3) + 3) % 3;
  const token = n ? moveToken(move.axis, move.layer, n === 1 ? 1 : -1) : '';
  const residual = angle + turns * TURN;
  const history = token
    ? [...state.history.slice(0, state.cursor), token]
    : state.history;
  patch({
    puzzle: token ? turn(state.puzzle, token) : state.puzzle,
    settling: readSettling().length > 0,
    history,
    cursor: token ? history.length : state.cursor,
    partials: [
      ...(token
        ? partialsAfterMove(state.partials, parseMove(token))
        : state.partials
      ).filter((p) => !sameLayer(p, move)),
      ...(Math.abs(residual) > 1e-5
        ? [{ axis: move.axis, layer: move.layer, angle: residual }]
        : []),
    ],
    ...(!background
      ? {
          busy: false,
          dragging: false,
          currentMove: '',
          player: null,
        }
      : {}),
  });
}
export async function releaseDrag(
  move: Move,
  angle: number,
  velocity: number,
  targetAngle = angle,
) {
  const completion = dragCompletion;
  const magnetic = state.settings.magnetStrength > 0;
  const settling = magnetic || Math.abs(targetAngle - angle) > 1e-5;
  patch({ dragging: false, busy: false, currentMove: '' });
  if (settling) {
    const target = magnetic
      ? magneticTarget(targetAngle, velocity / 1000, TURN)
      : targetAngle;
    await animator({
      move,
      from: angle,
      to: target,
      magnetic,
      layerTurn: true,
      velocity,
      duration: magnetic
        ? undefined
        : Math.max(100, 120 / state.settings.speed),
    });
    return;
  }
  if (completion === dragCompletion) finishDrag(move, angle);
}
export function settings(update: Partial<Settings>) {
  if (state.solving) return;
  const enable =
    state.settings.magnetStrength === 0 && (update.magnetStrength ?? 0) > 0;
  patch({ settings: { ...state.settings, ...update } });
  if (enable && state.partials.length && !state.busy) {
    pause();
    interruptSettling();
    void settlePartials();
  }
}
async function settlePartials() {
  const token = generation;
  while (
    state.partials.length &&
    !state.busy &&
    state.settings.magnetStrength > 0
  ) {
    const partial = state.partials[0];
    await releaseDrag({ ...partial, direction: 1 }, partial.angle, 0);
    if (token !== generation) break;
  }
}
export async function undo() {
  if (state.busy || state.solving) return;
  interruptSettling();
  if (state.cursor) {
    pause();
    patch({ player: null });
    await perform(inverseMove(state.history[state.cursor - 1]), 'undo');
  }
}
export async function redo() {
  if (state.busy || state.solving) return;
  interruptSettling();
  if (state.cursor < state.history.length) {
    pause();
    patch({ player: null });
    await perform(state.history[state.cursor], 'redo');
  }
}
async function rewind(history: string[]) {
  patch({ busy: true });
  try {
    await animateTransition(() => patch({
      puzzle: solved(),
      history,
      cursor: 0,
      partials: [],
      player: null,
      scramble: history.length ? state.scramble : '',
      selected: [],
    }));
  } finally {
    patch({ busy: false });
  }
}
export function resetPuzzle() {
  if (state.busy || state.solving) return;
  pause();
  interruptSettling();
  return rewind([]);
}
export function loadPlayer(
  moves: string[],
  titleKey: string,
  bodyLength?: number,
) {
  if (state.busy || state.solving) return;
  pause();
  interruptSettling();
  patch({ player: { moves, titleKey, index: 0, playing: false, bodyLength } });
}
export async function next() {
  const p = state.player;
  if (!p || state.busy || state.solving || p.index >= p.moves.length)
    return false;
  const ok = await perform(p.moves[p.index], p.titleKey === HISTORY_REPLAY ? 'redo' : 'player');
  if (ok && state.player?.moves === p.moves)
    patch({ player: { ...state.player, index: p.index + 1 } });
  return ok;
}
export async function previous() {
  const p = state.player;
  if (!p || state.busy || state.solving || !p.index) return;
  pause();
  if (await perform(inverseMove(p.moves[p.index - 1]), 'undo') && state.player?.moves === p.moves)
    patch({ player: { ...state.player, index: p.index - 1 } });
}
export async function play() {
  if (!state.player || state.busy || state.solving) return;
  const token = ++generation;
  patch({ player: { ...state.player, playing: true } });
  while (
    token === generation &&
    state.player &&
    state.player.index < state.player.moves.length
  )
    if (!(await next())) break;
  if (token === generation && state.player)
    patch({ player: { ...state.player, playing: false } });
}
export function seek(target: number) {
  if (!state.player || state.busy || state.solving) return;
  pause();
  interruptSettling();
  const p = state.player!;
  target = Math.max(0, Math.min(p.moves.length, Math.round(target)));
  const backwards = target < p.index;
  const moves = backwards
    ? p.moves.slice(target, p.index).reverse().map(inverseMove)
    : p.moves.slice(p.index, target);
  if (!moves.length) return;
  const partials = sequencePartials(moves);
  if (!partials) return;
  const history = backwards || p.titleKey === HISTORY_REPLAY
    ? state.history
    : [...state.history.slice(0, state.cursor), ...moves];
  patch({
    puzzle: apply(state.puzzle, moves),
    partials,
    history,
    cursor: state.cursor + (backwards ? -moves.length : moves.length),
    player: { ...p, index: target, playing: false },
  });
}
function sequencePartials(moves: string[]) {
  let partials = state.partials;
  for (const token of moves) {
    if (!partials.length) break;
    const move = parseMove(token),
      conflicts = partials.filter((p) => turnsConflict(p, move));
    if (!canAlign(conflicts)) {
      notify(tx('legacy.m512'));
      return null;
    }
    partials = partialsAfterMove(
      partials.filter((p) => !conflicts.includes(p)),
      move,
    );
  }
  return partials;
}
export async function applyInstant(moves: string[]) {
  if (state.busy || state.solving) return;
  interruptSettling();
  pause();
  if (!sequencePartials(moves)) return;
  patch({ busy: true });
  try {
    if (state.partials.length) await startAlignment();
    await animateTransition(() => {
      const history = [...state.history.slice(0, state.cursor), ...moves];
      patch({
        puzzle: apply(state.puzzle, moves),
        partials: [],
        player: null,
        history,
        cursor: history.length,
      });
    });
  } finally {
    patch({ busy: false });
  }
}
export async function replayHistory() {
  if (state.busy || state.solving) return;
  interruptSettling();
  const moves = state.history.slice(0, state.cursor);
  if (!moves.length) return;
  pause();
  const token = generation;
  await rewind(state.history);
  if (token !== generation) return;
  loadPlayer(moves, HISTORY_REPLAY);
  void play();
}
export function runAlgorithm(input: string) {
  try {
    const moves = parseAlgorithm(input);
    if (!moves.length) throw new Error(tx('legacy.m491'));
    loadPlayer(moves, 'legacy.m513');
    void play();
  } catch (error) {
    notify((error as Error).message);
  }
}
let worker: Worker | null = null;
let solveGeneration = 0;
export function cancelSolve() {
  solveGeneration++;
  worker?.terminate();
  worker = null;
  patch({ solving: false, solveStatus: '' });
}
export async function startSolve() {
  if (state.busy || state.solving) return;
  const request = ++solveGeneration;
  pause();
  patch({ solving: true, solveStatus: tx('legacy.m256') });
  await align(true);
  if (!state.solving || request !== solveGeneration) return;
  patch({ solving: false, solveStatus: '' });
  if (isSolved(state.puzzle) && state.puzzle.frame === 0) {
    notify(tx('legacy.m514'));
    return;
  }
  patch({ solving: true, solveStatus: tx('legacy.m515'), player: null });
  try {
    worker ??= new Worker(new URL('./solver.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event) => {
      if (request !== solveGeneration) return;
      if (event.data.status) patch({ solveStatus: event.data.status });
      else if (event.data.error) {
        cancelSolve();
        notify(event.data.error);
      } else if (event.data.result) {
        patch({ solving: false, solveStatus: '' });
        loadPlayer(
          event.data.result.moves,
          'legacy.m365',
          event.data.result.bodyLength,
        );
        void play();
      }
    };
    worker.onerror = () => {
      if (request !== solveGeneration) return;
      cancelSolve();
      notify(tx('legacy.m516'));
    };
    worker.postMessage({ ...state.puzzle, locale: i18n.language });
  } catch {
    cancelSolve();
    notify(tx('legacy.m516'));
  }
}
let beforePresentation = false;
export function setPresentation(on: boolean) {
  if (on === state.presentation) return;
  if (on) beforePresentation = state.settings.autoRotate;
  patch({
    presentation: on,
    settings: { ...state.settings, autoRotate: on ? true : beforePresentation },
  });
}
export function selectTile(id: string) {
  const tile = TILES.find((t) => t.id === id);
  if (!tile || state.solving) return;
  patch({
    selected: state.selected.includes(id)
      ? state.selected.filter((s) => s !== id)
      : [...state.selected, id],
    editFace: tile.face,
  });
}
