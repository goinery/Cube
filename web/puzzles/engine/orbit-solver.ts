import { apply, inverseMove, rotatePoint, solved } from './model';
import type { Definition, PuzzleState } from './types';
const near = (a: number[], b: number[]) =>
  a.every((v, i) => Math.abs(v - b[i]) < 1e-5);
export function piecePermutation(
  def: Definition,
  state: PuzzleState,
  pieces: number[],
) {
  return pieces.map((i) => {
    const position = rotatePoint(def, state.rotations[i], def.pieces[i].anchor);
    return pieces.findIndex((j) => near(position, def.pieces[j].anchor));
  });
}
const seeds: Record<string, string> = {
  wing: "R U 2R U' R' U 2R' U'",
  center: "R 2U 2R 2U' R' 2U 2R' 2U'",
  'x-center': "R 2U 2R 2U' R' 2U 2R' 2U'",
  't-center': "R 2U 3R 2U' R' 2U 3R' 2U'",
};
type Cycle = { a: number; b: number; c: number; word: string[] };
type CycleTable = { cycles: Cycle[]; transfers: number[][] };
const tables = new Map<string, CycleTable>();
const cycleKey = (a: number, b: number, c: number) =>
  a < b && a < c
    ? (a * 24 + b) * 24 + c
    : b < c
      ? (b * 24 + c) * 24 + a
      : (c * 24 + a) * 24 + b;
function cycleTable(def: Definition, kind: string, pieces: number[]) {
  const key = def.id + kind,
    cached = tables.get(key);
  if (cached) return cached;
  const seed = seeds[kind].split(' '),
    result = apply(def, solved(def), seed);
  if (result.rotations.some((r, i) => r && !pieces.includes(i)))
    throw new Error('solver.invalid');
  const perm = piecePermutation(def, result, pieces),
    a = perm.findIndex((p, i) => p !== i),
    b = perm[a],
    c = perm[b];
  if (perm[c] !== a || perm.filter((p, i) => p !== i).length !== 3)
    throw new Error('solver.invalid');
  const generators = def.primitiveMoves.flatMap((m) => [m, m + "'", m + '2']);
  const permutations = generators.map((m) =>
    piecePermutation(def, apply(def, solved(def), [m]), pieces),
  );
  const cycles: Cycle[] = [];
  const seen = new Uint8Array(24 ** 3);
  const enqueue = (a: number, b: number, c: number, word: string[]) => {
    seen[cycleKey(a, b, c)] = 1;
    cycles.push({ a, b, c, word });
  };
  enqueue(a, b, c, seed);
  const undo = generators.map((token) => inverseMove(def, token));
  for (let i = 0; i < cycles.length; i++) {
    const cycle = cycles[i];
    for (let g = 0; g < generators.length; g++) {
      const permutation = permutations[g];
      const a = permutation[cycle.a],
        b = permutation[cycle.b],
        c = permutation[cycle.c];
      if (!seen[cycleKey(a, b, c)])
        enqueue(a, b, c, [undo[g], ...cycle.word, generators[g]]);
    }
  }
  if (cycles.length !== 4048) throw new Error('solver.invalid');
  const transfers = Array.from({ length: 24 * 24 }, () => [] as number[]);
  cycles.forEach((cycle, i) => {
    const { a, b, c } = cycle;
    transfers[a * 24 + b].push(i);
    transfers[b * 24 + c].push(i);
    transfers[c * 24 + a].push(i);
    cycle.word = simplifyMoves(def, cycle.word);
  });
  const table = { cycles, transfers };
  tables.set(key, table);
  return table;
}
type Turn = { token: string; base: string; axis: string; power: number };
const turnTables = new WeakMap<Definition, Map<string, Turn>>();
const opposite: Record<string, string> = {
  R: 'L',
  L: 'R',
  U: 'D',
  D: 'U',
  F: 'B',
  B: 'F',
};

function parseTurn(def: Definition, token: string): Turn {
  if (def.id !== 'megaminx') {
    const layer = /^(\d+)([URFDLB])(2'?|')?$/.exec(token);
    if (layer && Number(layer[1]) > Math.ceil(def.order / 2)) {
      const depth = def.order + 1 - Number(layer[1]);
      const suffix = layer[3]?.startsWith('2')
        ? '2'
        : layer[3] === "'"
          ? ''
          : "'";
      token = (depth === 1 ? '' : depth) + opposite[layer[2]] + suffix;
    }
  }
  const [, base, suffix] = /^(.*?)(2'?|')?$/.exec(token)!;
  const power =
    suffix === "2'" ? -2 : suffix === '2' ? 2 : suffix === "'" ? -1 : 1;
  const axis = base
    .replace(/[0-9w']/g, '')
    .replace(/[RLxM]/, 'x')
    .replace(/[UDyE]/, 'y')
    .replace(/[FBzS]/, 'z');
  return { token, base, axis, power };
}

export function simplifyMoves(def: Definition, moves: string[]) {
  let table = turnTables.get(def);
  if (!table) {
    table = new Map();
    turnTables.set(def, table);
  }
  const turnFor = (token: string) => {
    let turn = table.get(token);
    if (!turn) {
      turn = parseTurn(def, token);
      table.set(token, turn);
    }
    return turn;
  };
  const result: Turn[] = [];
  const order = def.id === 'megaminx' ? 5 : 4;
  for (const token of moves) {
    const turn = turnFor(token);
    let i = result.length - 1;
    while (
      order === 4 &&
      i >= 0 &&
      result[i].axis === turn.axis &&
      result[i].base !== turn.base
    )
      i--;
    if (i < 0 || result[i].base !== turn.base) {
      result.push(turn);
      continue;
    }
    const power = (result[i].power + turn.power + order) % order;
    if (power === 0) result.splice(i, 1);
    else {
      const suffix =
        power === 1 ? '' : power === 2 ? '2' : power === order - 1 ? "'" : "2'";
      result[i] = turnFor(turn.base + suffix);
    }
  }
  return result.map((turn) => turn.token);
}

function bestCycle(
  { cycles, transfers }: CycleTable,
  home: number[],
  at: Uint8Array,
) {
  let best = -1;
  let score = 0;
  // A positive gain must put at least one correct piece or color into a wrong slot.
  for (let to = 0; to < 24; to++) {
    if (home[to] === at[to]) continue;
    for (let from = 0; from < 24; from++) {
      if (at[from] !== home[to]) continue;
      for (const i of transfers[from * 24 + to]) {
        const { a, b, c, word } = cycles[i];
        const gain =
          Number(home[b] === at[a]) +
          Number(home[c] === at[b]) +
          Number(home[a] === at[c]) -
          Number(home[a] === at[a]) -
          Number(home[b] === at[b]) -
          Number(home[c] === at[c]);
        const value = gain / word.length;
        if (value > score || (value === score && i < best)) {
          best = i;
          score = value;
        }
      }
    }
  }
  if (best < 0) throw new Error('solver.invalid');
  return cycles[best];
}

/** Choose short three-cycles by how many correct pieces/colors they restore. */
export function solveOrbit(
  def: Definition,
  state: PuzzleState,
  kind: string,
  pictures: boolean,
) {
  const pieces = def.pieces.flatMap((piece, i) =>
    piece.kind === kind ? [i] : [],
  );
  if (pieces.every((i) => state.rotations[i] === 0)) return [];
  const p = piecePermutation(def, state, pieces);
  const home =
    pictures || !kind.includes('center')
      ? pieces
      : pieces.map((piece) => {
          const face = def.tiles.find((t) => t.piece === piece)!.face;
          return def.faces.findIndex((f) => f.id === face);
        });
  const at = new Uint8Array(24);
  p.forEach((slot, i) => (at[slot] = home[i]));
  const aligned = () => at.every((value, slot) => value === home[slot]);
  if (aligned()) return [];
  const table = cycleTable(def, kind, pieces);
  const result: string[] = [];
  for (let n = 0; n < 24 && !aligned(); n++) {
    const { a, b, c, word } = bestCycle(table, home, at);
    [at[a], at[b], at[c]] = [at[c], at[a], at[b]];
    result.push(...word);
  }
  if (!aligned()) throw new Error('solver.failed');
  return result;
}
