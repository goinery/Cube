import { tx } from '@/lib/i18n';
import {
  apply,
  equal,
  facelets,
  FACE,
  FACES,
  identity,
  inverse,
  parseAlgorithm,
  rotate,
  simplify,
  solved,
  transform,
  type Basis,
  type CubeState,
  type Face,
} from './model';

const encode = (turns: number[]) =>
  turns.reduce((state, turn, face) => state | (turn << (2 * face)), 0);

function orientations(cube: CubeState) {
  const fs = facelets(cube);
  return FACES.map((f) => (((fs[f][4].angle / 90) % 4) + 4) % 4);
}

function centerGenerators() {
  const seeds = [
    parseAlgorithm("R L U R' L' U2 R L U R' L' U2"),
    parseAlgorithm("R' L U D F U' D' R L' U2 F B U F' B' U2"),
  ].map((moves) => {
    const result = apply(solved(), moves);
    const fs = facelets(result);
    const basis = identity();
    if (
      !FACES.every((f) => fs[f].every((x, i) => x.sticker.id === f + i)) ||
      !result.every(
        (p) =>
          p.kind === 'center' || p.basis.every((v, i) => equal(v, basis[i])),
      )
    )
      throw new Error(tx('legacy.m422'));
    return { moves, delta: orientations(result) };
  });

  const queue = [identity()];
  const seen = new Set<string>();
  const generators = new Map<number, string[]>();
  for (const basis of queue) {
    const frame = FACES.map((face) => {
      const normal = transform(FACE[face].n, basis);
      return FACES.findIndex((f) => equal(FACE[f].n, normal));
    });
    const key = frame.join('');
    if (seen.has(key)) continue;
    seen.add(key);
    for (const axis of [0, 1, 2])
      queue.push(basis.map((v) => rotate(v, axis, 1)) as Basis);

    for (const seed of seeds) {
      for (const direction of [1, -1]) {
        // Conjugating a center-only algorithm permutes the faces it affects.
        const spins = FACES.map(() => 0);
        frame.forEach((face, i) => {
          spins[face] = (4 + direction * seed.delta[i]) % 4;
        });
        const delta = encode(spins);
        if (generators.has(delta)) continue;
        const word = direction === 1 ? seed.moves : inverse(seed.moves);
        generators.set(
          delta,
          word.map(
            (token) =>
              FACES[frame[FACES.indexOf(token[0] as Face)]] + token.slice(1),
          ),
        );
      }
    }
  }
  return Array.from(generators, ([delta, moves]) => ({ delta, moves }));
}

function buildPaths() {
  const generators = centerGenerators();
  const parents = new Int16Array(4 ** 6).fill(-1);
  const incoming = new Uint8Array(parents.length);
  const queue = [0];
  parents[0] = 0;
  for (const state of queue) {
    for (let g = 0; g < generators.length; g++) {
      const { delta } = generators[g];
      // Six two-bit angles add modulo four. Only a carry within a face survives.
      const next = state ^ delta ^ ((state & delta & 0x555) << 1);
      if (parents[next] !== -1) continue;
      parents[next] = state;
      incoming[next] = g;
      queue.push(next);
    }
  }
  if (queue.length !== 2048) throw new Error(tx('legacy.m423'));
  return { parents, incoming, generators };
}

let paths: ReturnType<typeof buildPaths> | undefined;
export function correctCenters(cube: CubeState): string[] {
  let key = encode(orientations(cube).map((v) => (4 - v) % 4));
  if (key === 0) return [];
  const { parents, incoming, generators } = (paths ??= buildPaths());
  if (parents[key] < 0) throw new Error(tx('legacy.m424'));
  const words: string[][] = [];
  while (key) {
    words.push(generators[incoming[key]].moves);
    key = parents[key];
  }
  return simplify(words.reverse().flat());
}
