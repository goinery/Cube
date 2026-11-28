import { validatePresets } from './presets';
import { validateBindings } from '@/lib/workspace/keybindings';
import { watchAutosave,sameFields } from '@/lib/workspace/autosave';
import { createProjectStorage } from '@/lib/workspace/project-storage';
import { apply,moveSpec,solved } from './model';
import { defaultAppearance, photoBounds, type Appearance } from './appearance';
import {
defaultKeys,
defaultSettings,
type Preset,
type Session,
} from './session';
import type { PuzzleId,PuzzleState } from './types';
import type { TurnCoordinator } from './motion';

export interface Project {
  schemaVersion: 2;
  puzzleId: PuzzleId;
  definitionVersion: 1;
  savedAt: string;
  state: PuzzleState;
  history: string[];
  cursor: number;
  appearance: Appearance;
  settings: Session['state']['settings'];
  keys: Record<string, string>;
  presets: Preset[];
  residuals: ReturnType<TurnCoordinator['capture']>;
  scramble: string;
  scrambleState?: Session['state']['scrambleState'];
}
export function capture(session: Session): Project {
  const s = session.state;
  return {
    schemaVersion: 2,
    puzzleId: session.def.id,
    definitionVersion: 1,
    savedAt: new Date().toISOString(),
    state: structuredClone(s.puzzle),
    history: s.history,
    cursor: s.cursor,
    appearance: s.appearance,
    settings: s.settings,
    keys: s.keys,
    presets: s.presets,
    residuals: session.motion.capture('project'),
    scramble: s.scramble,
    scrambleState: s.scrambleState,
  };
}
const storage = createProjectStorage<Project>('axis-puzzle-studio', 2);
export async function save(session: Session, auto = false) {
  await storage.write(`${session.def.id}:${auto ? 'auto' : 'saved'}`, capture(session));
  if (!auto) session.notify('project.saved');
}
export function read(session: Session, auto = false) {
  return storage.read(`${session.def.id}:${auto ? 'auto' : 'saved'}`);
}
const finite = (x: unknown, min: number, max: number) =>
  typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max;
const image = (s: unknown) =>
  typeof s === 'string' &&
  /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s) &&
  s.length < 12_000_000;
export function validate(session: Session, value: unknown): Project {
  const fail = (): never => {
    throw new Error('project.invalid');
  };
  if (!value || typeof value !== 'object') return fail();
  const p = value as Project,
    def = session.def;
  function validMove(token: unknown): boolean {
    if (typeof token !== 'string') return false;
    try {
      moveSpec(def, token);
      return true;
    } catch {
      return false;
    }
  }
  if (
    p.schemaVersion !== 2 ||
    p.definitionVersion !== 1 ||
    p.puzzleId !== def.id ||
    !Array.isArray(p.history) ||
    p.history.length > 200000 ||
    !Number.isInteger(p.cursor) ||
    p.cursor < 0 ||
    p.cursor > p.history.length ||
    (p.scramble !== undefined && typeof p.scramble !== 'string')
  )
    return fail();
  if (!p.history.every(validMove)) return fail();
  const expected = apply(def, solved(def), p.history.slice(0, p.cursor));
  if (
    !p.state ||
    !Array.isArray(p.state.rotations) ||
    JSON.stringify(expected.rotations) !== JSON.stringify(p.state.rotations)
  )
    return fail();
  if (p.scrambleState) {
    const snapshot = p.scrambleState;
    if (
      !Array.isArray(snapshot.history) ||
      snapshot.history.length > 200000 ||
      !Number.isInteger(snapshot.cursor) ||
      snapshot.cursor < 0 ||
      snapshot.cursor > snapshot.history.length ||
      !snapshot.history.every(validMove) ||
      JSON.stringify(
        apply(def, solved(def), snapshot.history.slice(0, snapshot.cursor))
          .rotations,
      ) !== JSON.stringify(snapshot.puzzle?.rotations)
    )
      return fail();
  }
  const appearance = defaultAppearance(def);
  if (
    !p.appearance?.tiles ||
    !p.appearance.photos ||
    typeof p.appearance.photos !== 'object' ||
    Array.isArray(p.appearance.photos)
  )
    return fail();
  for (const tile of def.tiles) {
    const a = p.appearance.tiles[tile.id];
    if (
      !a ||
      !/^#[a-f\d]{6}$/i.test(a.color) ||
      !finite(a.rotation, -3600, 3600)
    )
      return fail();
    appearance.tiles[tile.id] = {
      color: a.color,
      rotation: a.rotation,
      ...(typeof a.photo === 'string' ? { photo: a.photo } : {}),
    };
  }
  if (Object.keys(p.appearance.photos).length > def.tiles.length) return fail();
  for (const [id, g] of Object.entries(p.appearance.photos)) {
    if (
      !/^[\w-]{1,80}$/.test(id) ||
      id !== g?.id ||
      !image(g.image) ||
      !Array.isArray(g.members) ||
      !g.members.length ||
      new Set(g.members).size !== g.members.length ||
      g.members.some(
        (tile) => !def.tiles.some((t) => t.id === tile && t.face === g.face),
      ) ||
      !['fill', 'fit', 'crop'].includes(g.fit)
    )
      return fail();
    if (
      !finite(g.scale, 0.1, 8) ||
      !finite(g.rotation, -3600, 3600) ||
      !finite(g.x, -2, 2) ||
      !finite(g.y, -2, 2) ||
      !finite(g.cropX, 0, 1) ||
      !finite(g.cropY, 0, 1) ||
      !finite(g.cropW, 0.01, 1) ||
      !finite(g.cropH, 0.01, 1) ||
      g.cropX + g.cropW > 1.00001 ||
      g.cropY + g.cropH > 1.00001
    )
      return fail();
    if (
      g.frame &&
      (!finite(g.frame.x, -20, 20) ||
        !finite(g.frame.y, -20, 20) ||
        !finite(g.frame.w, 0.001, 40) ||
        !finite(g.frame.h, 0.001, 40))
    )
      return fail();
    const members = g.members.filter((tile) => appearance.tiles[tile].photo === id);
    if (members.length) {
      const photo = structuredClone(g);
      if (members.length !== photo.members.length) {
        photo.frame = photoBounds(def, photo);
        photo.members = members;
      }
      appearance.photos[id] = photo;
    }
  }
  for (const [id, art] of Object.entries(appearance.tiles))
    if (art.photo && !appearance.photos[art.photo]?.members.includes(id))
      return fail();
  const settings = defaultSettings(def),
    ranges: Record<string, [number, number]> = {
      magnetStrength: [0, 2],
      magnetDamping: [0.05, 2],
      turnTolerance: [0, (def.step * 90) / Math.PI],
      speed: [0.2, 4],
      explode: [0, 3],
      internal: [0, 3],
      gap: [0, 0.2],
      size: [0.65, 1.2],
      stickerOffset: [0, 0.4],
      roughness: [0.05, 0.9],
      lightAzimuth: [-180, 180],
      lightElevation: [-90, 90],
      lightIntensity: [0, 6],
    };
  if (!p.settings || typeof p.settings !== 'object') return fail();
  for (const [key, range] of Object.entries(ranges)) {
    const value = p.settings[key as keyof typeof settings];
    if (!finite(value, ...range)) return fail();
    Object.assign(settings, { [key]: value });
  }
  if (
    p.settings.minimal !== undefined &&
    typeof p.settings.minimal !== 'boolean'
  )
    return fail();
  settings.minimal = p.settings.minimal === true;
  for (const key of ['autoRotate', 'lightFollowCamera', 'showMagnets'] as const)
    if (typeof p.settings[key] === 'boolean') settings[key] = p.settings[key];
    else return fail();
  if (
    !['auto', 'high', 'low'].includes(p.settings.quality) ||
    !['smooth', 'magnetic', 'linear'].includes(p.settings.easing)
  )
    return fail();
  settings.quality = p.settings.quality;
  settings.easing = p.settings.easing;
  const keys = validateBindings(p.keys, defaultKeys(def), (action) =>
    ['undo', 'redo', 'playPause', 'exitPresentation'].includes(action) || validMove(action));
  const presets = validatePresets(def, p.presets);
  if (!Array.isArray(p.residuals) || p.residuals.length > 100) return fail();
  for (const r of p.residuals) {
    if (
      !validMove(r?.key) ||
      !Array.isArray(r.axis) ||
      r.axis.length !== 3 ||
      r.axis.some((x) => !finite(x, -1, 1)) ||
      Math.abs(Math.hypot(...r.axis) - 1) > 1e-5 ||
      !finite(r.angle, -Math.PI * 2, Math.PI * 2) ||
      (r.target !== undefined && !finite(r.target, -Math.PI * 2, Math.PI * 2)) ||
      !Array.isArray(r.pieces) ||
      new Set(r.pieces).size !== r.pieces.length ||
      r.pieces.some(
        (i) => !Number.isInteger(i) || i < 0 || i >= def.pieces.length,
      )
    )
      return fail();
    const move = moveSpec(def, r.key);
    const pieces = expected.rotations.flatMap((rotation, index) =>
      move.affects(index, rotation) ? [index] : [],
    );
    if (
      r.axis.some(
        (component, i) => Math.abs(component - move.axis[i]) > 1e-5,
      ) ||
      r.pieces.length !== pieces.length ||
      r.pieces.some((index) => !pieces.includes(index))
    )
      return fail();
  }
  return { ...p, state: expected, appearance, settings, keys, presets };
}
export function load(session: Session, project: unknown) {
  const p = validate(session, project);
  session.pause();
  session.cancelSolve();
  session.motion.transition(() => {
    session.patch({
      puzzle: p.state,
      history: p.history,
      cursor: p.cursor,
      appearance: p.appearance,
      settings: p.settings,
      keys: p.keys,
      presets: p.presets,
      selected: [],
      player: null,
      scramble: p.scramble || '',
      scrambleState: p.scrambleState,
      solveResult: null,
      artVersion: session.state.artVersion + 1,
    });
    session.motion.restore(p.residuals);
  });
}
export { download } from '@/lib/workspace/files';
const restored = new Set<string>();
const projectFields = ['puzzle', 'history', 'cursor', 'appearance', 'settings', 'keys', 'presets', 'motionVersion', 'scramble', 'scrambleState'] as const;
export async function restore(session: Session) {
  if (restored.has(session.def.id)) return;
  restored.add(session.def.id);
  try {
    const auto = localStorage.getItem(`axis-${session.def.id}-auto`) === 'true';
    session.patch({ autoSave: auto });
    const initial = session.state;
    const p = await read(session, auto);
    if (
      p &&
      sameFields(initial, session.state, projectFields) &&
      initial.autoSave === session.state.autoSave &&
      initial.player === session.state.player &&
      !session.state.solving
    )
      load(session, p);
  } catch {
    session.notify('common.storage');
  }
}
export function watch(session: Session) {
  return watchAutosave({
    read: () => session.state,
    subscribe: session.subscribe,
    equal: (a, b) => sameFields(a, b, projectFields),
    enabled: () => session.state.autoSave,
    ready: () => !session.motion.moving && !session.state.solving,
    save: () => save(session, true),
    onError: () => session.notify('common.storage'),
  });
}
export function setAutoSave(session: Session, on: boolean) {
  session.patch({ autoSave: on });
  try {
    localStorage.setItem(`axis-${session.def.id}-auto`, String(on));
  } catch {}
  if (on)
    void save(session, true).catch(() => session.notify('common.storage'));
}
