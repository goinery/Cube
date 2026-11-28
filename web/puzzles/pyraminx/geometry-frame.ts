import * as T from 'three';
import { TIP_CUT } from './cap-profile';
import { PIECES, ROTATIONS, VERTICES, type Tile } from './model';

export const vertices = VERTICES.map((v) => new T.Vector3(...v));
export const turnAxes = vertices.map((v) => v.clone().normalize());
export const normals = turnAxes.map((axis) => axis.clone().negate());
function basis(a: T.Vector3, b: T.Vector3) {
  const y = a.clone().normalize(),
    x = b.clone().addScaledVector(y, -b.dot(y)).normalize(),
    z = x.clone().cross(y);
  return new T.Matrix4().makeBasis(x, y, z);
}
const homeBasis = basis(vertices[0], vertices[1]).invert();
export const quaternions = ROTATIONS.map((p) =>
  new T.Quaternion().setFromRotationMatrix(
    basis(vertices[p[0]], vertices[p[1]]).multiply(homeBasis),
  ),
);
export const tileCenter = (tile: Tile) =>
  tile.points
    .reduce((c, p) => c.add(new T.Vector3(...p)), new T.Vector3())
    .divideScalar(3);

export function pieceBoundaries(piece: (typeof PIECES)[number], clearance = 0) {
  const bodyCut = 4 / 15,
    tipCut = TIP_CUT;
  return vertices.flatMap((v, axis) => {
    const n = v.clone().normalize();
    if (piece.kind === 'tip')
      return axis === piece.vertices[0]
        ? [new T.Plane(n.negate(), tipCut + clearance)]
        : [];
    if (piece.kind === 'center' && axis === piece.vertices[0])
      return [new T.Plane(n, -tipCut + clearance)];
    return piece.vertices.includes(axis)
      ? [new T.Plane(n.negate(), bodyCut + clearance)]
      : [new T.Plane(n, -bodyCut + clearance)];
  });
}
