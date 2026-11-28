import { validatePresets } from './presets';
import { tx } from '@/lib/i18n';
import type { PuzzleSettings as Settings } from '@/puzzles/config';
import { watchAutosave as watch,sameFields } from '@/lib/workspace/autosave';
import { validateBindings } from '@/lib/workspace/keybindings';
import { createProjectStorage } from '@/lib/workspace/project-storage';
import { getState,subscribe,patch,notify,pause,interruptSettling,defaultColors,defaultKeys,defaultPresets,defaultPyraminxSettings,type State,type Preset,type PartialTurn } from './store';
import { apply,solved,parseAlgorithm,parseMove,TURN } from './model';
import { sameLayer,turnsConflict } from './interaction';
export interface Project {
  version: 1;
  puzzle: 'pyraminx';
  history: string[];
  cursor: number;
  scramble: string;
  partials: PartialTurn[];
  colors: State['colors'];
  photos: State['photos'];
  settings: Settings;
  presets: Preset[];
  keybindings: Record<string, string>;
}
export function captureProject(): Project {
  const {
    history,
    cursor,
    scramble,
    partials,
    colors,
    photos,
    settings,
    presets,
    keybindings,
  } = getState();
  return {
    version: 1,
    puzzle: 'pyraminx',
    history,
    cursor,
    scramble,
    partials,
    colors,
    photos,
    settings,
    presets,
    keybindings,
  };
}
const finite = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
export function validateProject(value: unknown): Project {
  const p = value as Project;
  if (!p || p.version !== 1 || p.puzzle !== 'pyraminx')
    throw new Error(tx('legacy.m517'));
  if (
    !Array.isArray(p.history) ||
    p.history.length > 20000 ||
    !Number.isInteger(p.cursor) ||
    p.cursor < 0 ||
    p.cursor > p.history.length
  )
    throw new Error(tx('legacy.m518'));
  p.history.forEach((m) => {
    if (typeof m !== 'string') throw new Error(tx('legacy.m519'));
    parseMove(m);
  });
  // Read older saved projects that had room for only one unfinished layer.
  const legacy = (
    p as Project & {
      partial?: PartialTurn | null;
    }
  ).partial;
  const partials = p.partials ?? (legacy ? [legacy] : []);
  if (
    !Array.isArray(partials) ||
    partials.length > 7 ||
    partials.some(
      (partial, index) =>
        !partial ||
        !Number.isInteger(partial.axis) ||
        !finite(partial.axis, 0, 3) ||
        !['tip', 'body', 'base'].includes(partial.layer) ||
        !finite(partial.angle, -TURN / 2, TURN / 2) ||
        partials
          .slice(0, index)
          .some(
            (other) =>
              sameLayer(other, partial) || turnsConflict(other, partial),
          ),
    )
  )
    throw new Error(tx('legacy.m520'));
  const colors = defaultColors();
  for (const id of Object.keys(colors)) {
    if (typeof p.colors?.[id] !== 'string' || !/^#[0-9a-f]{6}$/i.test(p.colors[id]))
      throw new Error(tx('legacy.m521'));
    colors[id] = p.colors[id];
  }
  const photos: State['photos'] = {};
  if (p.photos != null && (typeof p.photos !== 'object' || Array.isArray(p.photos)))
    throw new Error(tx('legacy.m522'));
  for (const [face, photo] of Object.entries(p.photos ?? {})) {
    if (
      !/^[0-3]$/.test(face) ||
      typeof photo?.src !== 'string' ||
      photo.src.length > 12000000 ||
      !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(photo.src) ||
      !finite(photo.scale, 0.1, 8) ||
      !finite(photo.x, -2, 2) ||
      !finite(photo.y, -2, 2) ||
      !finite(photo.rotation, -360, 360)
    )
      throw new Error(tx('legacy.m522'));
    const { src, scale, x, y, rotation } = photo;
    photos[face] = { src, scale, x, y, rotation };
  }
  const settings = defaultPyraminxSettings();
  const ranges: Partial<Record<keyof Settings, [number, number]>> = {
    explode: [0, 3],
    gap: [0, 0.3],
    size: [0.65, 1.08],
    internal: [0, 1.5],
    stickerOffset: [0, 0.2],
    speed: [0.2, 3],
    roughness: [0.05, 1],
    magnetStrength: [0, 2],
    magnetDamping: [0.05, 2],
    turnTolerance: [0, 120],
    lightAzimuth: [-180, 180],
    lightElevation: [-10, 90],
    lightIntensity: [0, 6],
  };
  for (const [key, [min, max]] of Object.entries(ranges)) {
    const v = p.settings?.[key as keyof Settings];
    if (v === undefined) continue;
    if (!finite(v, min, max)) throw new Error(tx('legacy.m523', { p0: key }));
    Object.assign(settings, { [key]: v });
  }
  settings.turnTolerance = Math.min(60, settings.turnTolerance);
  for (const key of [
    'minimal',
    'autoRotate',
    'lightFollowCamera',
    'showMagnets',
  ] as const)
    if (typeof p.settings?.[key] === 'boolean') settings[key] = p.settings[key];
  if (['auto', 'high', 'low'].includes(p.settings?.quality))
    settings.quality = p.settings.quality;
  if (['smooth', 'magnetic', 'linear'].includes(p.settings?.easing))
    settings.easing = p.settings.easing;
  const presets = validatePresets(p.presets ?? defaultPresets());
  const keybindings = validateBindings(p.keybindings, defaultKeys());
  return {
    version: 1,
    puzzle: 'pyraminx',
    history: [...p.history],
    cursor: p.cursor,
    scramble: typeof p.scramble === 'string' ? parseAlgorithm(p.scramble).join(' ') : '',
    partials: partials.map((p) => ({ ...p })),
    colors,
    photos,
    settings,
    presets,
    keybindings,
  };
}
function loadProject(p: Project) {
  if (getState().busy || getState().solving) throw new Error(tx('legacy.m456'));
  interruptSettling();
  pause();
  patch({
    history: p.history,
    cursor: p.cursor,
    partials: p.partials,
    colors: p.colors,
    photos: p.photos,
    settings: p.settings,
    presets: p.presets,
    keybindings: p.keybindings,
    puzzle: apply(solved(), p.history.slice(0, p.cursor)),
    player: null,
    selected: [],
    scramble: p.scramble,
  });
}
export function importProject(value: unknown) {
  loadProject(validateProject(value));
}
const KEY = 'axis-pyraminx-v1';
const storage = createProjectStorage<Project>('axis-puzzle-studio', 2);
const projectKey = (auto: boolean) => `pyraminx:${auto ? 'auto' : 'saved'}`;
const legacyKey = (auto: boolean) => `${KEY}-${auto ? 'autosave' : 'saved'}`;
const projectFields = ['history', 'cursor', 'scramble', 'partials', 'colors', 'photos', 'settings', 'presets', 'keybindings'] as const;
function localValue(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}
async function writeProject(auto: boolean, project: Project) {
  const key = projectKey(auto);
  await storage.write(key, project);
  try {
    localStorage.removeItem(`${key}:fallback`);
    localStorage.removeItem(legacyKey(auto));
  } catch {}
}
let restored = false;
let saveRevision = 0;
export async function restoreLocal() {
  if (restored) return;
  restored = true;
  const autoSave = localValue(`${KEY}-auto`) === 'true';
  patch({ autoSave });
  const initial = getState(), revision = saveRevision;
  const key = projectKey(autoSave);
  try {
    let stored: Project | undefined;
    let databaseAvailable = true;
    try { stored = await storage.read(key); } catch { databaseAvailable = false; }
    if (
      revision !== saveRevision ||
      !sameFields(initial, getState(), [...projectFields, 'player', 'busy', 'solving', 'settling', 'selected'])
    ) return;
    const raw = localValue(`${key}:fallback`) ?? (stored ? null : localValue(legacyKey(autoSave)));
    if (!raw && !stored) {
      if (!databaseAvailable) notify(tx('legacy.m527'));
      return;
    }
    const project = validateProject(raw ? JSON.parse(raw) : stored);
    loadProject(project);
    // The original local copy stays available if migration exceeds the quota.
    if (raw && databaseAvailable) await writeProject(autoSave, project).catch(() => {});
  } catch {
    notify(tx('legacy.m527'));
  }
}
export async function saveLocal(auto = false) {
  saveRevision++;
  const project = captureProject();
  try {
    try {
      await writeProject(auto, project);
    } catch {
      localStorage.setItem(`${projectKey(auto)}:fallback`, JSON.stringify(project));
    }
    if (!auto) notify(tx('legacy.m528'));
    return true;
  } catch {
    notify(tx('legacy.m529'));
    return false;
  }
}
export function setAutoSave(on: boolean) {
  saveRevision++;
  patch({ autoSave: on });
  try {
    localStorage.setItem(`${KEY}-auto`, String(on));
  } catch {
    notify(tx('legacy.m530'));
  }
  if (on) void saveLocal(true);
}
export function watchAutosave() {
  return watch({
    read: getState, subscribe,
    equal: (a, b) => sameFields(a, b, projectFields),
    enabled: () => getState().autoSave,
    ready: () => !getState().busy && !getState().solving && !getState().settling,
    save: () => saveLocal(true),
    onError: () => notify(tx('legacy.m529')),
  });
}
