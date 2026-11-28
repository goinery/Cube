import cfop from 'rubiks-cube-solver/lib/index.common.js';
import { facelets, parseAlgorithm, type CubeState, type Face } from './model';
import type { Stage } from '../engine/types';

export function solveCfop(cube: CubeState, moves: string[], stages: Stage[]) {
  const fs = facelets(cube);
  const input = (['F', 'R', 'U', 'D', 'L', 'B'] as Face[])
    .map((f) => fs[f].map((x) => x.sticker.face.toLowerCase()).join(''))
    .join('');
  const parts = cfop(input, { partitioned: true }) as Record<
    'cross' | 'f2l' | 'oll' | 'pll',
    string | string[]
  >;
  const descriptions: Record<string, [string, string]> = {
    cross: ['legacy.m467', 'legacy.m468'],
    f2l: ['legacy.m469', 'legacy.m470'],
    oll: ['legacy.m471', 'legacy.m472'],
    pll: ['legacy.m473', 'legacy.m474'],
  };
  const x2: Record<string, string> = {
    U: 'D',
    D: 'U',
    F: 'B',
    B: 'F',
    R: 'R',
    L: 'L',
    u: 'd',
    d: 'u',
    f: 'b',
    b: 'f',
    r: 'r',
    l: 'l',
    M: 'M',
    E: 'E',
    S: 'S',
  };
  const conjugate = (m: string) => {
    const f = m[0],
      flip = f === 'E' || f === 'S';
    return (
      x2[f] + (m.includes('2') ? '2' : m.endsWith("'") !== flip ? "'" : '')
    );
  };
  for (const key of ['cross', 'f2l', 'oll', 'pll'] as const) {
    const start = moves.length;
    const part = parseAlgorithm([parts[key]].flat().join(' '));
    moves.push(...(key === 'cross' ? part : part.map(conjugate)));
    if (key === 'cross') moves.push('x2');
    if (key === 'pll') moves.push('x2');
    const [label, description] = descriptions[key];
    stages.push({
      name: key === 'cross' ? 'Cross' : key.toUpperCase(),
      key: label,
      descriptionKey: description,
      start: key === 'cross' ? 0 : start,
      end: moves.length,
    });
  }
}
