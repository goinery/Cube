import { useSyncExternalStore } from 'react';
import { builtinLabel, tx } from '@/lib/i18n';
import type { Mode, View } from '@/lib/workspace/types';
import {
  createPuzzleSettings,
  DEFAULT_PRESETS,
  GENERAL_KEYS,
  PUZZLE_DEFAULTS,
  STUDIO_DEFAULTS,
  type PuzzleSettings as Settings,
} from '@/puzzles/config';
import type { PartialTurn } from './interaction';
import {
  AXES,
  FACE_COLORS,
  moveToken,
  solved,
  TILES,
  type PuzzleState,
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
export const defaultPyraminxSettings = (): Settings =>
  createPuzzleSettings('pyraminx');
export let state: State = {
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
