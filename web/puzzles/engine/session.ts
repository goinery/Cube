import {
createPuzzleSettings,
DEFAULT_PRESETS,
GENERAL_KEYS,
PUZZLE_DEFAULTS,
STUDIO_DEFAULTS,
type PuzzleSettings,
} from '@/puzzles/config';
import { useSyncExternalStore } from 'react';
import { i18n, type Locale } from '@/lib/i18n';
import type { SolveRequest, SolveResponse } from './solver-types';
import type { FaceAnchor } from './hidden-faces';
import { defaultAppearance,type Appearance } from './appearance';
import {
apply,
definition,
inverseMove,
moveSpec,
parseAlgorithm,
solved,
} from './model';
import { TurnCoordinator } from './motion';
import type {
Definition,
Message,
PuzzleId,
PuzzleState,
Stage,
} from './types';

export type Settings = PuzzleSettings;
export interface Preset {
  id: string;
  name: string;
  algorithm: string;
  labelKey?: string;
}
export interface Player {
  kind: 'scramble' | 'algorithm' | 'solution' | 'history';
  moves: string[];
  index: number;
  playing: boolean;
  base: PuzzleState;
  historyBase: string[];
  stages: Stage[];
}
export interface SessionState {
  puzzle: PuzzleState;
  history: string[];
  cursor: number;
  settings: Settings;
  appearance: Appearance;
  selected: string[];
  editFace: string;
  mode: 'play' | 'explode' | 'customize' | 'solver' | 'camera' | 'inspect';
  view: 'normal' | 'hidden' | 'all' | 'net';
  player: Player | null;
  notice: Message | null;
  solving: boolean;
  solveStatus: Message | null;
  solveResult: { count: number; seconds: number } | null;
  autoSave: boolean;
  presentation: boolean;
  presets: Preset[];
  keys: Record<string, string>;
  motionVersion: number;
  artVersion: number;
  scramble: string;
  scrambleState?: { puzzle: PuzzleState; history: string[]; cursor: number };
}
export function defaultSettings(def: Definition): Settings {
  return createPuzzleSettings(def.id);
}
export function defaultKeys(def: Definition) {
  return Object.fromEntries([
    ...def.faces
      .filter((f) => f.id.length === 1)
      .flatMap((f) => [
        [f.id, `Key${f.id}`],
        [f.id + "'", `Shift+Key${f.id}`],
        [f.id + '2', `Alt+Key${f.id}`],
      ]),
    ...Object.entries(GENERAL_KEYS),
  ]);
}
export function defaultPresets(def: Definition): Preset[] {
  return [
    ...DEFAULT_PRESETS.workspace.map((preset) => ({ ...preset, name: '' })),
    { id: 'pattern', name: '', ...DEFAULT_PRESETS.pattern[def.id] },
  ];
}
export class Session {
  readonly def: Definition;
  readonly motion: TurnCoordinator;
  private listeners = new Set<() => void>();
  private generation = 0;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private worker: Worker | null = null;
  private solveGeneration = 0;
  private previousAutoRotate = false;
  private actionSource: 'manual' | 'undo' | 'redo' = 'manual';
  state: SessionState;
  private faceAnchors: Record<string, FaceAnchor> = {};
  private readonly anchorListeners = new Set<() => void>();
  camera: {
    fit: () => void;
    reset: () => void;
    focus: () => void;
    face: (id: string) => void;
  } = { fit: () => {}, reset: () => {}, focus: () => {}, face: () => {} };
  setCamera(actions: Session['camera']) { this.camera = actions; }
  constructor(id: PuzzleId) {
    this.def = definition(id);
    this.state = {
      puzzle: solved(this.def),
      history: [],
      cursor: 0,
      settings: defaultSettings(this.def),
      appearance: defaultAppearance(this.def),
      selected: [],
      editFace: PUZZLE_DEFAULTS[id].editFace,
      mode: STUDIO_DEFAULTS.mode,
      view: STUDIO_DEFAULTS.view,
      player: null,
      notice: null,
      solving: false,
      solveStatus: null,
      solveResult: null,
      autoSave: STUDIO_DEFAULTS.autoSave,
      presentation: STUDIO_DEFAULTS.presentation,
      presets: defaultPresets(this.def),
      keys: defaultKeys(this.def),
      motionVersion: 0,
      artVersion: 0,
      scramble: '',
    };
    this.motion = new TurnCoordinator(
      this.def,
      () => this.state.puzzle,
      () => this.state.settings,
      (token) => this.commit(token),
      () => this.patch({ motionVersion: this.state.motionVersion + 1 }),
    );
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.state;
  getFaceAnchors = () => this.faceAnchors;
  subscribeToFaceAnchors = (listener: () => void) => {
    this.anchorListeners.add(listener);
    return () => { this.anchorListeners.delete(listener); };
  };
  setFaceAnchors(anchors: Record<string, FaceAnchor>) {
    if (anchors === this.faceAnchors) return;
    const faces = Object.keys(anchors);
    if (faces.length === Object.keys(this.faceAnchors).length && faces.every((face) => {
      const a = anchors[face], b = this.faceAnchors[face];
      return b && a.x === b.x && a.y === b.y && a.fromX === b.fromX &&
        a.fromY === b.fromY && a.opacity === b.opacity;
    })) return;
    this.faceAnchors = anchors;
    this.anchorListeners.forEach((listener) => listener());
  }
  patch(update: Partial<SessionState>) {
    this.state = { ...this.state, ...update };
    this.listeners.forEach((fn) => fn());
  }
  settings(update: Partial<Settings>) {
    if (!this.state.solving)
      this.patch({ settings: { ...this.state.settings, ...update } });
  }
  notify(key: string, params?: Message['params']) {
    this.patch({ notice: { key, params } });
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.patch({ notice: null }), 5000);
  }
  error(error: unknown) {
    const key = error instanceof Error ? error.message : 'common.error';
    this.notify(
      /^(algorithm|art|motion|project|solver)\./.test(key)
        ? key
        : 'common.error',
    );
  }
  private commit(token: string) {
    const puzzle = apply(this.def, this.state.puzzle, [token]);
    if (this.actionSource === 'undo') {
      this.patch({ puzzle, cursor: this.state.cursor - 1 });
      return;
    }
    if (this.actionSource === 'redo') {
      this.patch({ puzzle, cursor: this.state.cursor + 1 });
      return;
    }
    const history = [...this.state.history.slice(0, this.state.cursor), token];
    this.patch({
      puzzle,
      history,
      cursor: history.length,
      solveResult:
        this.state.player?.kind === 'solution' ? this.state.solveResult : null,
    });
  }
  async perform(
    token: string,
    source: 'manual' | 'player' | 'undo' | 'redo' = 'manual',
  ) {
    if (this.state.solving) return false;
    if (source === 'manual') {
      this.pause();
      this.patch({ player: null });
    }
    if (!this.motion.canStart(token)) {
      this.notify('motion.outOfTolerance', {
        degrees: this.state.settings.turnTolerance,
      });
      return false;
    }
    this.actionSource =
      source === 'undo' || source === 'redo' ? source : 'manual';
    const result = this.motion.command(token);
    this.actionSource = 'manual';
    return result;
  }
  pause() {
    this.generation++;
    if (this.state.player)
      this.patch({ player: { ...this.state.player, playing: false } });
  }
  stop() {
    this.pause();
  }
  async undo() {
    if (!this.state.cursor || this.state.solving || this.motion.moving) return;
    this.pause();
    this.patch({ player: null });
    await this.perform(
      inverseMove(this.def, this.state.history[this.state.cursor - 1]),
      'undo',
    );
  }
  async redo() {
    if (
      this.state.cursor >= this.state.history.length ||
      this.state.solving ||
      this.motion.moving
    )
      return;
    this.pause();
    this.patch({ player: null });
    await this.perform(this.state.history[this.state.cursor], 'redo');
  }
  reset() {
    this.pause();
    this.cancelSolve();
    this.motion.transition(() =>
      this.patch({
        puzzle: solved(this.def),
        history: [],
        cursor: 0,
        player: null,
        selected: [],
        scramble: '',
        scrambleState: undefined,
        solveResult: null,
      }),
    );
  }
  setAppearance(appearance: Appearance) {
    if (!this.state.solving)
      this.patch({ appearance, artVersion: this.state.artVersion + 1 });
  }
  select(id: string, multiple = true) {
    if (this.state.solving) return;
    const tile = this.def.tiles.find((t) => t.id === id);
    if (!tile) return;
    this.patch({
      selected: multiple
        ? this.state.selected.includes(id)
          ? this.state.selected.filter((x) => x !== id)
          : [...this.state.selected, id]
        : [id],
      editFace: tile.face,
    });
  }
  loadPlayer(
    moves: string[],
    kind: Player['kind'] = 'algorithm',
    stages: Stage[] = [],
  ) {
    this.pause();
    this.patch({
      player: {
        kind,
        moves,
        index: 0,
        playing: false,
        base: structuredClone(this.state.puzzle),
        historyBase: this.state.history.slice(0, this.state.cursor),
        stages,
      },
    });
  }
  async play() {
    const p = this.state.player;
    if (!p || p.playing || this.state.solving) return;
    if (p.index >= p.moves.length) {
      this.seek(0);
      await this.motion.settled();
    }
    const gen = ++this.generation;
    this.patch({ player: { ...this.state.player!, playing: true } });
    while (
      gen === this.generation &&
      this.state.player &&
      this.state.player.index < this.state.player.moves.length
    ) {
      const current = this.state.player;
      if (!this.motion.canStart(current.moves[current.index])) {
        this.notify('motion.outOfTolerance', {
          degrees: this.state.settings.turnTolerance,
        });
        break;
      }
      const pending = this.perform(current.moves[current.index], 'player');
      this.patch({ player: { ...current, index: current.index + 1 } });
      if (!(await pending)) break;
    }
    if (gen === this.generation && this.state.player)
      this.patch({ player: { ...this.state.player, playing: false } });
  }

  async next() {
    const p = this.state.player;
    if (!p || p.index >= p.moves.length || this.motion.moving) return;
    this.pause();
    if (!this.motion.canStart(p.moves[p.index])) return;
    const pending = this.perform(p.moves[p.index], 'player');
    this.patch({ player: { ...p, index: p.index + 1, playing: false } });
    await pending;
  }
  previous() {
    const p = this.state.player;
    if (p && p.index > 0 && !this.motion.moving) this.seek(p.index - 1);
  }
  seek(index: number) {
    const p = this.state.player;
    if (!p || this.state.solving) return;
    this.pause();
    index = Math.min(p.moves.length, Math.max(0, Math.round(index)));
    const moves = p.moves.slice(0, index),
      history = [...p.historyBase, ...moves];
    this.motion.transition(() =>
      this.patch({
        puzzle: apply(this.def, p.base, moves),
        history,
        cursor: history.length,
        player: { ...p, index, playing: false },
      }),
    );
  }
  async replay() {
    if (this.state.solving) return;
    const moves = this.state.history.slice(0, this.state.cursor);
    this.pause();
    const generation = this.generation;
    this.motion.transition(() =>
      this.patch({ puzzle: solved(this.def), history: [], cursor: 0 }),
    );
    await this.motion.settled();
    if (generation !== this.generation) return;
    this.loadPlayer(moves, 'history');
    void this.play();
  }
  run(input: string) {
    try {
      const moves = parseAlgorithm(this.def, input);
      if (!moves.length) {
        this.notify('algorithm.empty');
        return;
      }
      this.loadPlayer(moves);
      void this.play();
    } catch (e) {
      this.error(e);
    }
  }
  rememberScramble(moves: string[]) {
    const history = [
      ...this.state.history.slice(0, this.state.cursor),
      ...moves,
    ];
    this.patch({
      scrambleState: {
        puzzle: apply(this.def, this.state.puzzle, moves),
        history,
        cursor: history.length,
      },
    });
  }
  returnToScramble() {
    const snapshot = this.state.scrambleState;
    if (!snapshot || this.state.solving) return;
    this.pause();
    this.motion.transition(() => this.patch({ ...snapshot, player: null }));
  }
  instant(moves: string[], kind: Player['kind'] = 'scramble') {
    if (this.state.solving) return;
    this.loadPlayer(moves, kind);
    this.seek(moves.length);
  }
  presentation(on: boolean) {
    if (on === this.state.presentation) return;
    if (on) this.previousAutoRotate = this.state.settings.autoRotate;
    this.patch({
      presentation: on,
      settings: {
        ...this.state.settings,
        autoRotate: on ? true : this.previousAutoRotate,
      },
    });
  }
  cancelSolve() {
    this.solveGeneration++;
    this.worker?.terminate();
    this.worker = null;
    this.patch({ solving: false, solveStatus: null });
  }
  async solve(pictures: boolean) {
    if (this.state.solving) return;
    const request = ++this.solveGeneration;
    this.pause();
    this.patch({ solving: true, solveStatus: { key: 'motion.aligning' } });
    this.motion.align(true);
    await this.motion.settled();
    if (!this.state.solving || request !== this.solveGeneration) return;
    this.pause();
    const initial = structuredClone(this.state.puzzle),
      version = JSON.stringify(initial);
    this.patch({
      solving: true,
      solveStatus: { key: 'solver.initializing' },
      solveResult: null,
    });
    let worker: Worker;
    try {
      worker =
        this.worker ??
        new Worker(new URL('./solver.worker.ts', import.meta.url), {
          type: 'module',
        });
      this.worker = worker;
    } catch {
      this.cancelSolve();
      this.notify('solver.failed');
      return;
    }
    worker.onmessage = (event: MessageEvent<SolveResponse>) => {
      if (this.worker !== worker) return;
      const data = event.data;
      if (data.type === 'progress') {
        this.patch({ solveStatus: data.message });
        return;
      }
      this.patch({ solving: false, solveStatus: null });
      if (data.type === 'error') {
        this.notify(data.key);
        return;
      }
      if (JSON.stringify(this.state.puzzle) !== version) return;
      const result = data.result;
      this.patch({
        solveResult: { count: result.count, seconds: result.seconds },
      });
      if (!result.moves.length) {
        this.notify('solver.already');
        return;
      }
      this.loadPlayer(result.moves, 'solution', result.stages);
      void this.play();
    };
    worker.onerror = () => {
      if (this.worker === worker) {
        this.cancelSolve();
        this.notify('solver.failed');
      }
    };
    worker.postMessage({
      id: this.def.id, state: initial, pictures, mode: 'standard', locale: i18n.language as Locale,
    } satisfies SolveRequest);
  }
}
const sessions = new Map<PuzzleId, Session>();
export function getSession(id: PuzzleId) {
  if (!sessions.has(id)) sessions.set(id, new Session(id));
  return sessions.get(id)!;
}
export function useSession(session: Session) {
  return useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
}
export function useFaceAnchors(session: Session) {
  return useSyncExternalStore(
    session.subscribeToFaceAnchors,
    session.getFaceAnchors,
    session.getFaceAnchors,
  );
}
export function simplify(def: Definition, moves: string[]) {
  const result: string[] = [];
  for (const token of moves) {
    const last = result.at(-1);
    if (last && inverseMove(def, last) === token) {
      result.pop();
      continue;
    }
    if (last && moveSpec(def, last).key === moveSpec(def, token).key) {
      const a = moveSpec(def, last),
        b = moveSpec(def, token),
        cycle = Math.round((2 * Math.PI) / def.step),
        power =
          ((Math.round(-(a.angle + b.angle) / def.step) % cycle) + cycle) %
          cycle;
      result.pop();
      if (power)
        result.push(
          a.key +
            (power === 1
              ? ''
              : power === cycle - 1
                ? "'"
                : power === 2
                  ? '2'
                  : "2'"),
        );
    } else result.push(token);
  }
  return result;
}
