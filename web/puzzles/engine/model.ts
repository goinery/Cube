import { Quaternion } from 'three';
import { cubeDefinition } from '../nxn/definition';
import { megaminxDefinition } from '../megaminx/definition';
import { vec } from './math';
import type { Definition, Move, PuzzleId, PuzzleState, V3 } from './types';
export { rotatePoint } from './math';

const definitions = new Map<PuzzleId, Definition>();
export function definition(id: PuzzleId): Definition {
  if (!definitions.has(id))
    definitions.set(
      id,
      id === 'megaminx'
        ? megaminxDefinition()
        : cubeDefinition(Number(id.slice(-1))),
    );
  return definitions.get(id)!;
}
export const solved = (def: Definition): PuzzleState => ({
  rotations: def.pieces.map(() => 0),
});
const moveCache = new WeakMap<Definition, Map<string, Move>>();
function buildFaceTables(def: Definition) {
  const normals = def.faces.map((face) => vec(face.normal));
  const destinations = def.group.quaternions.map((rotation) =>
    normals.map((normal) => {
      const rotated = normal.clone().applyQuaternion(rotation);
      return normals.findIndex((candidate) => candidate.dot(rotated) > 0.99999);
    }),
  );
  const faceIndices = new Map(def.faces.map((face, i) => [face.id, i]));
  const tileFaces = def.tiles.map((tile) => faceIndices.get(tile.face)!);
  const layers = normals.map(() => new Uint8Array(def.pieces.length));
  if (def.id === 'megaminx') {
    def.tiles.forEach((tile, i) => { layers[tileFaces[i]][tile.piece] = 1; });
  } else {
    def.pieces.forEach((piece, i) => {
      const anchor = vec(piece.anchor);
      normals.forEach((normal, face) => {
        layers[face][i] = Math.round((def.order - 1 - normal.dot(anchor)) / 2) + 1;
      });
    });
  }
  return { destinations, tileFaces, layers };
}
const faceTables = new WeakMap<Definition, ReturnType<typeof buildFaceTables>>();
function tablesFor(def: Definition) {
  let tables = faceTables.get(def);
  if (!tables) {
    tables = buildFaceTables(def);
    faceTables.set(def, tables);
  }
  return tables;
}
function layerPredicate(
  def: Definition,
  face: number,
  matches: (layer: number) => boolean,
): Move['affects'] {
  const { destinations, layers } = tablesFor(def);
  // Look up the home face that points along the turn axis in each orientation.
  const byRotation = def.group.inverse.map((inverse) => layers[destinations[inverse][face]]);
  return (piece, orientation) => matches(byRotation[orientation][piece]);
}
export function moveSpec(def: Definition, token: string): Move {
  let cache = moveCache.get(def);
  if (!cache) {
    cache = new Map();
    moveCache.set(def, cache);
  }
  if (cache.has(token)) return cache.get(token)!;
  let axis: V3,
    angle: number,
    key: string,
    whole = false,
    affects: Move['affects'];
  if (def.id === 'megaminx') {
    const match = /^(@?)(U|R|F|L|BR|BL|FR|FL|DR|DL|B|D)(w)?(2'?|')?$/.exec(
      token,
    );
    const wca = /^([RD])(\+\+|--)$/.exec(token);
    if (!match && !wca) throw new Error('algorithm.invalid');
    const name = match?.[2] || wca![1],
      face = def.faces.find((f) => f.id === name)!;
    const wide = Boolean(match?.[3] || wca);
    whole = Boolean(match?.[1]);
    if (whole && wide) throw new Error('algorithm.invalid');
    const power = match ? (match[4]?.startsWith('2') ? 2 : 1) : 2,
      sign = token.endsWith("'") || token.endsWith('--') ? -1 : 1;
    axis = face.normal;
    key = whole ? `@${name}` : wide ? `${name}w` : name;
    angle = -def.step * power * sign;
    const normal = vec(axis);
    const faceIndex = wide
      ? def.faces.findIndex((f) => normal.dot(vec(f.normal)) < -0.99999)
      : def.faces.indexOf(face);
    affects = whole ? () => true : layerPredicate(def, faceIndex, (onFace) => onFace === (wide ? 0 : 1));
  } else {
    const match = /^(?:(\d+))?([URFDLBxyzMESurfdlb])(w)?(2'?|')?$/.exec(token);
    if (!match) throw new Error('algorithm.invalid');
    const [, prefix, letter, w, suffix] = match,
      upper = letter.toUpperCase();
    const rotation = 'xyz'.includes(letter),
      middle = 'MES'.includes(letter);
    if (middle && def.order % 2 === 0) throw new Error('algorithm.noMiddle');
    const face = def.faces.find(
      (f) =>
        f.id ===
        ({ X: 'R', Y: 'U', Z: 'F', M: 'L', E: 'D', S: 'F' }[upper] || upper),
    )!;
    if (!face) throw new Error('algorithm.invalid');
    axis = face.normal;
    whole = rotation;
    const wide = Boolean(w) || 'urfdlb'.includes(letter),
      count = rotation ? def.order : wide ? Number(prefix || 2) : 1,
      depth = middle ? (def.order + 1) / 2 : Number(prefix || 1);
    whole = rotation || (wide && count === def.order);
    if (
      count > def.order ||
      depth > def.order ||
      depth < 1 ||
      (prefix && (middle || rotation)) ||
      (w && (middle || rotation))
    )
      throw new Error('algorithm.layerRange');
    angle =
      -def.step *
      (suffix?.startsWith('2') ? 2 : 1) *
      (suffix?.endsWith("'") ? -1 : 1);
    key = rotation
      ? letter
      : middle
        ? letter
        : wide
          ? `${count === 2 ? '' : count}${upper}w`
          : `${depth === 1 ? '' : depth}${upper}`;
    affects = whole
      ? () => true
      : layerPredicate(def, def.faces.indexOf(face), (layer) => wide ? layer <= count : layer === depth);
  }
  const q = new Quaternion().setFromAxisAngle(vec(axis), angle);
  const rotation = def.group.quaternions.findIndex(
    (p) => Math.abs(q.dot(p)) > 1 - 1e-7,
  );
  if (rotation < 0) throw new Error('algorithm.invalid');
  const result = { token, key, axis, angle, rotation, whole, affects };
  cache.set(token, result);
  return result;
}
export function parseAlgorithm(def: Definition, input: string): string[] {
  const tokens = input
    .replace(/[’′]/g, "'")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length > 20000) throw new Error('algorithm.tooLong');
  tokens.forEach((token) => moveSpec(def, token));
  return tokens;
}
function applyMove(def: Definition, rotations: number[], move: Move) {
  const rotated = def.group.multiply[move.rotation];
  for (let i = 0; i < rotations.length; i++) {
    const r = rotations[i];
    if (move.affects(i, r)) rotations[i] = rotated[r];
  }
}
export function turn(def: Definition, state: PuzzleState, token: string | Move): PuzzleState {
  const rotations = state.rotations.slice();
  applyMove(def, rotations, typeof token === 'string' ? moveSpec(def, token) : token);
  return { rotations };
}
export function apply(
  def: Definition, state: PuzzleState, tokens: string[], start = 0, end = tokens.length,
): PuzzleState {
  if (start === end) return state;
  const rotations = state.rotations.slice();
  for (let i = start; i < end; i++) applyMove(def, rotations, moveSpec(def, tokens[i]));
  return { rotations };
}
export function inverseMove(def: Definition, token: string): string {
  if (token.endsWith('++')) return token.replace('++', '--');
  if (token.endsWith('--')) return token.replace('--', '++');
  if (def.id !== 'megaminx' && token.endsWith('2')) return token;
  return token.endsWith("'") ? token.slice(0, -1) : token + "'";
}
export const inverse = (def: Definition, moves: string[]) =>
  [...moves].reverse().map((t) => inverseMove(def, t));
export function pictureSolved(def: Definition, state: PuzzleState): boolean {
  return state.rotations.every((r) => r === 0);
}
export function colorSolved(def: Definition, state: PuzzleState): boolean {
  const { destinations, tileFaces } = tablesFor(def);
  const colors: number[] = [];
  return def.tiles.every((tile, i) => {
    const color = tileFaces[i];
    const face = destinations[state.rotations[tile.piece]][color];
    if (colors[face] === undefined) colors[face] = color;
    return colors[face] === color;
  });
}
export function scramble(
  def: Definition,
  length = def.id === 'megaminx' ? 70 : def.order * 12,
): string[] {
  const result: string[] = [];
  let previous = '';
  for (let i = 0; i < length; i++) {
    let key: string;
    do {
      key =
        def.primitiveMoves[
          Math.floor(Math.random() * def.primitiveMoves.length)
        ];
    } while (key === previous);
    previous = key;
    result.push(key + ['', "'", '2'][Math.floor(Math.random() * 3)]);
  }
  return result;
}
