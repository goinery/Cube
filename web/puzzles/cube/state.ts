import { useMemo, useSyncExternalStore } from 'react';
import {
  createPuzzleSettings,
  PUZZLE_DEFAULTS,
  STUDIO_DEFAULTS,
  type PuzzleSettings,
} from '@/puzzles/config';
import type { Mode, View } from '@/lib/workspace/types';
import { defaultAlgorithmPresets, type AlgorithmPreset } from './algorithms';
import { defaultAppearance, type Appearance } from './appearance';
import type { PartialTurns } from './interaction';
import { defaultKeybindings, type Keybindings } from './keybindings';
import { solved, type CubeState, type Face } from './model';

export type { Mode, View } from '@/lib/workspace/types';
export interface Settings extends PuzzleSettings {
  algorithmPresets: AlgorithmPreset[];
  keybindings: Keybindings;
}
export const defaultSettings = (): Settings => ({
  ...createPuzzleSettings('cube'),
  algorithmPresets: defaultAlgorithmPresets(),
  keybindings: defaultKeybindings(),
});
export interface Stage {
  name: string;
  label: string;
  description: string;
  start: number;
  end: number;
}
export interface Player {
  title: string;
  moves: string[];
  index: number;
  playing: boolean;
  stages: Stage[];
  base: number;
}
export interface AppState {
  cube: CubeState;
  history: string[];
  cursor: number;
  busy: boolean;
  dragging: boolean;
  partialTurns: PartialTurns | null;
  mode: Mode;
  view: View;
  settings: Settings;
  appearance: Appearance;
  artVersion: number;
  selected: string[];
  editFace: Face;
  player: Player | null;
  currentMove: string;
  scramble: string;
  scrambleCursor: number;
  notice: string;
  solving: boolean;
  solveStatus: string;
  presentation: boolean;
  autoSave: boolean;
  ready: boolean;
}
export let state: AppState = {
  cube: solved(),
  history: [],
  cursor: 0,
  busy: false,
  dragging: false,
  partialTurns: null,
  mode: STUDIO_DEFAULTS.mode,
  view: STUDIO_DEFAULTS.view,
  settings: defaultSettings(),
  appearance: defaultAppearance(),
  artVersion: 0,
  selected: [],
  editFace: PUZZLE_DEFAULTS.cube.editFace,
  player: null,
  currentMove: '',
  scramble: '',
  scrambleCursor: 0,
  notice: '',
  solving: false,
  solveStatus: '',
  presentation: STUDIO_DEFAULTS.presentation,
  autoSave: STUDIO_DEFAULTS.autoSave,
  ready: false,
};
const initial = state,
  listeners = new Set<() => void>();
export const getState = () => state;
export function patch(update: Partial<AppState>) {
  if (
    (Object.keys(update) as (keyof AppState)[]).every((key) =>
      Object.is(state[key], update[key]),
    )
  )
    return;
  state = { ...state, ...update };
  listeners.forEach((fn) => fn());
}
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
function createSnapshots(signature: string) {
  const selected = signature.split('|') as (keyof AppState)[];
  let previous: AppState | undefined;
  let snapshot: Partial<AppState>;
  const pick = (s: AppState) =>
    Object.fromEntries(selected.map((key) => [key, s[key]]));
  const server = signature ? pick(initial) : initial;
  return {
    get: signature
      ? () => {
          if (
            !previous ||
            selected.some((key) => !Object.is(previous![key], state[key]))
          )
            snapshot = pick(state);
          previous = state;
          return snapshot;
        }
      : getState,
    server: () => server,
  };
}
export function useCube(): AppState;
export function useCube<K extends keyof AppState>(
  ...keys: K[]
): Pick<AppState, K>;
export function useCube(...keys: (keyof AppState)[]) {
  // Keep snapshots stable when only fields outside this component change.
  const signature = keys.join('|');
  const snapshots = useMemo(() => createSnapshots(signature), [signature]);
  return useSyncExternalStore(subscribe, snapshots.get, snapshots.server);
}
let noticeTimer: ReturnType<typeof setTimeout>;
export function notify(notice: string) {
  patch({ notice });
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => patch({ notice: '' }), 4500);
}
export function settings(update: Partial<Settings>) {
  if (state.solving) return;
  patch({ settings: { ...state.settings, ...update } });
}
let autoRotateBeforePresentation = false;
export function setPresentation(on: boolean) {
  if (on === state.presentation) return;
  if (on) autoRotateBeforePresentation = state.settings.autoRotate;
  patch({
    presentation: on,
    settings: {
      ...state.settings,
      autoRotate: on ? true : autoRotateBeforePresentation,
    },
  });
}
export function setAppearance(appearance: Appearance) {
  if (state.solving) return;
  patch({ appearance, artVersion: state.artVersion + 1 });
}
export function selectSticker(id: string, multiple = true) {
  if (state.solving) return;
  patch({
    selected: multiple
      ? state.selected.includes(id)
        ? state.selected.filter((x) => x !== id)
        : [...state.selected, id]
      : [id],
    editFace: id[0] as Face,
  });
}
