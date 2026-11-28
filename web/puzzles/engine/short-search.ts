import { inverseMove, moveSpec, solved, turn } from './model';
import type { Definition, Move, PuzzleState } from './types';

const signature = (state: PuzzleState) =>
  String.fromCharCode(...state.rotations);

function searchTables(def: Definition) {
  const minx = def.id === 'megaminx';
  const suffixes = minx ? ['', "'", '2', "2'"] : ['', "'", '2'];
  const movesFor = (keys: string[]) =>
    keys.flatMap((key) =>
      suffixes.map((suffix) => moveSpec(def, key + suffix)),
    );
  const primitive = movesFor(def.primitiveMoves);
  const wide = def.faces.flatMap(({ id }) =>
    minx
      ? [id + 'w', '@' + id]
      : Array.from(
          { length: def.order - 2 },
          (_, i) => (i === 0 ? '' : String(i + 2)) + id + 'w',
        ),
  );
  const all = [
    ...primitive,
    ...movesFor(minx ? wide : [...wide, 'x', 'y', 'z']),
  ];
  const home = solved(def);
  const singles = new Map<string, string>();
  for (const move of all) {
    singles.set(signature(turn(def, home, move)), inverseMove(def, move.token));
  }
  return { primitive, all, home, singles, pairs: new Map<string, string[]>() };
}

const cache = new WeakMap<Definition, ReturnType<typeof searchTables>>();

function addPairs(def: Definition, tables: ReturnType<typeof searchTables>) {
  const { primitive, pairs, home } = tables;
  for (const first of primitive) {
    const intermediate = turn(def, home, first);
    for (const second of primitive) {
      if (first.key === second.key) continue;
      const key = signature(turn(def, intermediate, second));
      if (!pairs.has(key)) {
        pairs.set(key, [
          inverseMove(def, second.token),
          inverseMove(def, first.token),
        ]);
      }
    }
  }
}

/** Meet in the middle for one or two user moves, or up to four single-layer turns. */
export function shortSolution(
  def: Definition,
  state: PuzzleState,
): string[] | null {
  let tables = cache.get(def);
  if (!tables) {
    tables = searchTables(def);
    cache.set(def, tables);
  }
  const { home, primitive, all, singles, pairs } = tables;
  const target = signature(state);
  if (target === signature(home)) return [];
  const single = singles.get(target);
  if (single) return [single];
  const pair = pairs.get(target);
  if (pair) return [...pair];

  const firstLayer: { move: Move; state: PuzzleState; key: string }[] = [];
  for (const [i, move] of all.entries()) {
    const next = turn(def, state, move);
    const key = signature(next);
    const tail = singles.get(key);
    if (tail) return [move.token, tail];
    if (i < primitive.length) firstLayer.push({ move, state: next, key });
  }

  if (!pairs.size) addPairs(def, tables);
  for (const first of firstLayer) {
    const tail = pairs.get(first.key);
    if (tail) return [first.move.token, ...tail];
  }
  for (const first of firstLayer) {
    for (const second of primitive) {
      if (first.move.key === second.key) continue;
      const tail = pairs.get(signature(turn(def, first.state, second)));
      if (tail) return [first.move.token, second.token, ...tail];
    }
  }
  return null;
}
