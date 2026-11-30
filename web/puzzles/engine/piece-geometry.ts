import * as T from 'three';
import { ConvexHull, type HalfEdge } from 'three/addons/math/ConvexHull.js';
import { CAP_MITER_CLEARANCE, trimCapVertex } from '@/lib/rendering/cap-seams';
import { bounds } from './appearance';
import type { Definition, FaceDefinition, TileDefinition, V2 } from './types';

const v = (p: number[]) => new T.Vector3(...p);
export function facePoint(face: FaceDefinition, p: V2, depth = 0) {
  return v(face.center)
    .addScaledVector(v(face.right), p[0])
    .addScaledVector(v(face.up), p[1])
    .addScaledVector(v(face.normal), depth);
}
function capIndex(count: number, layers: number) {
  const indices: number[] = [];
  for (let ring = 0; ring < layers - 1; ring++)
    for (let i = 0; i < count; i++) {
      const a = ring * count + i,
        b = ring * count + ((i + 1) % count);
      indices.push(a, b, a + count, b, b + count, a + count);
    }
  const center = count * layers;
  for (let i = 0; i < count; i++)
    indices.push(
      (layers - 1) * count + i,
      (layers - 1) * count + ((i + 1) % count),
      center,
    );
  const back = center + 1;
  for (let i = 0; i < count; i++) indices.push((i + 1) % count, i, back);
  const Index =
    back >= 65535 ? T.Uint32BufferAttribute : T.Uint16BufferAttribute;
  return new Index(indices, 1);
}
export function capGeometry(
  def: Definition,
  tile: TileDefinition,
  indices = new Map<number, T.BufferAttribute>(),
) {
  const face = def.faces.find((f) => f.id === tile.face)!,
    home = v(def.pieces[tile.piece].home),
    rect = bounds(face.outline),
    extent = bounds(tile.outline),
    origin = facePoint(face, tile.center),
    right = v(face.right),
    up = v(face.up),
    faceNormal = v(face.normal);
  const seams = def.faces
    .filter((other) => other.id !== face.id)
    .map((other) => {
      const normal = v(other.normal).sub(faceNormal),
        constant =
          faceNormal.dot(v(face.center)) -
          v(other.normal).dot(v(other.center)) +
          CAP_MITER_CLEARANCE;
      return new T.Plane(
        new T.Vector3(
          normal.dot(right),
          normal.dot(up),
          normal.dot(faceNormal),
        ),
        normal.dot(origin) + constant,
      );
    });
  const count = tile.outline.length;
  // The exposed lip and shallow crown follow the three-by-three profile.
  // Keep the original back depth so the cap still seats on its chassis.
  const rings = [
    [0.968, -0.045],
    [0.99, -0.041],
    [1, -0.034],
    [1, -0.026],
    [0.997, -0.015],
    [0.989, -0.005],
    [0.976, 0.002],
    [0.958, 0.005],
    [0.82, 0.009],
    [0.52, 0.013],
  ];
  const vertexCount = rings.length * count + 2;
  const positions = new Float32Array(vertexCount * 3);
  const uv = new Float32Array(vertexCount * 2);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);

  const point = new T.Vector3(),
    world = new T.Vector3();
  const faceCenter = v(face.center);
  const tangent = new T.Vector3(),
    profile = new T.Vector3();
  const hx2 =
    Math.max(tile.center[0] - extent.x, extent.x + extent.w - tile.center[0]) **
    2;
  const hy2 =
    Math.max(tile.center[1] - extent.y, extent.y + extent.h - tile.center[1]) **
    2;
  let cursor = 0;
  const vertex = (x: number, y: number, z: number, normal: T.Vector3) => {
    point.set(x, y, z);
    trimCapVertex(point, seams, normal);
    x = tile.center[0] + point.x;
    y = tile.center[1] + point.y;
    world
      .copy(faceCenter)
      .addScaledVector(right, x)
      .addScaledVector(up, y)
      .addScaledVector(faceNormal, z)
      .sub(home);
    const offset = cursor * 3;
    positions[offset] = world.x;
    positions[offset + 1] = world.y;
    positions[offset + 2] = world.z;
    uv[cursor * 2] = (x - rect.x) / rect.w;
    uv[cursor * 2 + 1] = (y - rect.y) / rect.h;
    world
      .copy(right)
      .multiplyScalar(normal.x)
      .addScaledVector(up, normal.y)
      .addScaledVector(faceNormal, normal.z)
      .normalize();
    normals[offset] = world.x;
    normals[offset + 1] = world.y;
    normals[offset + 2] = world.z;
    const shade = z < -0.026 ? 0.82 + ((z + 0.045) / 0.019) * 0.18 : 1;
    colors.fill(shade, cursor * 3, cursor * 3 + 3);
    cursor++;
  };
  for (const [ring, [scale, z]] of rings.entries())
    for (const [index, p] of tile.outline.entries()) {
      const x = (p[0] - tile.center[0]) * scale,
        y = (p[1] - tile.center[1]) * scale;
      const previous = tile.outline[(index + count - 1) % count],
        next = tile.outline[(index + 1) % count],
        lower = rings[Math.max(0, ring - 1)],
        upper = rings[Math.min(rings.length - 1, ring + 1)];
      tangent.set(next[0] - previous[0], next[1] - previous[1], 0);
      profile.set(
        (p[0] - tile.center[0]) * (upper[0] - lower[0]),
        (p[1] - tile.center[1]) * (upper[0] - lower[0]),
        upper[1] - lower[1],
      );
      const local = tangent.cross(profile).normalize();
      let depth = z;
      if (ring >= 7) {
        depth = 0.005 + 0.01 * (1 - (x * x) / hx2) * (1 - (y * y) / hy2);
        local
          .set(
            ((0.02 * x) / hx2) * (1 - (y * y) / hy2),
            ((0.02 * y) / hy2) * (1 - (x * x) / hx2),
            1,
          )
          .normalize();
      }
      vertex(x, y, depth, local);
    }
  vertex(0, 0, 0.015, new T.Vector3(0, 0, 1));
  vertex(0, 0, -0.045, new T.Vector3(0, 0, -1));
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.BufferAttribute(uv, 2));
  let index = indices.get(count);
  if (!index) {
    index = capIndex(count, rings.length);
    indices.set(count, index);
  }
  geo.setIndex(index);
  geo.setAttribute('normal', new T.BufferAttribute(normals, 3));
  geo.setAttribute('color', new T.BufferAttribute(colors, 3));
  // Stay inside the raised cap so rounded edges and seams remain uncovered.
  const occluderCenter = facePoint(face, tile.center, -0.026).sub(home);
  geo.userData.occluder = tile.outline.map((_, i) =>
    new T.Vector3()
      .fromArray(positions, (3 * count + i) * 3)
      .sub(occluderCenter)
      .multiplyScalar(0.995)
      .add(occluderCenter)
      .toArray(),
  );
  geo.userData.occluderNormal = face.normal;
  return geo;
}
export function shellGeometry(
  def: Definition,
  pieceIndex: number,
  tiles: TileDefinition[],
) {
  const piece = def.pieces[pieceIndex],
    home = v(piece.home),
    points: T.Vector3[] = [],
    normals: T.Vector3[] = [];
  for (const tile of tiles) {
    const face = def.faces.find((f) => f.id === tile.face)!,
      origin = facePoint(face, tile.center),
      right = v(face.right),
      up = v(face.up),
      faceNormal = v(face.normal);
    const backingPlanes = def.faces
      .filter((other) => other.id !== face.id)
      .map((other) => {
        const normal = v(other.normal);
        return new T.Plane(
          new T.Vector3(
            normal.dot(right),
            normal.dot(up),
            normal.dot(faceNormal),
          ),
          normal.dot(origin) - normal.dot(v(other.center)) + 0.046,
        );
      });
    normals.push(v(face.normal));
    for (const p of tile.outline) {
      const point = new T.Vector3(
        p[0] - tile.center[0],
        p[1] - tile.center[1],
        -0.046,
      );
      trimCapVertex(point, backingPlanes, new T.Vector3());
      const surface = facePoint(
        face,
        [tile.center[0] + point.x, tile.center[1] + point.y],
        point.z,
      );
      points.push(
        surface.clone().sub(home),
        surface
          .clone()
          .multiplyScalar(piece.kind === 'corner' ? 0.76 : 0.83)
          .sub(home),
      );
    }
  }
  const hull = new ConvexHull().setFromPoints(points);
  const axis = home.clone().normalize(),
    right = new T.Vector3(0, 1, 0).cross(axis);
  if (right.lengthSq() < 0.01) right.set(1, 0, 0);
  right.normalize();
  const up = axis.clone().cross(right);
  const seats = def.faces.map((face) => ({
    normal: v(face.normal),
    distance: v(face.normal).dot(v(face.center)) - 0.046,
  }));
  const world = new T.Vector3();
  const vertex = (p: T.Vector3) => {
    world.copy(p).add(home);
    let scale = 1;
    for (const { normal, distance } of seats) {
      const projection = normal.dot(world);
      if (projection > distance) scale = Math.min(scale, distance / projection);
    }
    // Inward wall thickness can cross a neighbouring cap seat at an edge.
    const point = world.multiplyScalar(scale).sub(home).clone();
    return {
      index: -1,
      wrappedIndex: -1,
      point,
      u: (Math.atan2(point.dot(up), point.dot(right)) / Math.PI / 2) * 2,
      v: world.copy(point).add(home).dot(axis) * 0.8,
    };
  };
  type Vertex = ReturnType<typeof vertex>;
  const positions: number[] = [],
    uv: number[] = [],
    triangles: number[] = [];
  const welded = new Map<string, number>();
  // Weld at the stored float32 precision and the original 1e-5 tolerance.
  const quantize = (value: number) => Math.trunc(Math.fround(value) * 1e5 + 0.5);
  const append = (vertex: Vertex, wrap: boolean) => {
    const { point, u, v } = vertex;
    const wrapped = wrap && u < 0;
    const slot = wrapped ? 'wrappedIndex' : 'index';
    if (vertex[slot] === -1) {
      const textureU = wrapped ? u + 2 : u;
      const key = `${quantize(point.x)},${quantize(point.y)},${quantize(point.z)},${quantize(textureU)},${quantize(v)}`;
      let index = welded.get(key);
      if (index === undefined) {
        index = positions.length / 3;
        welded.set(key, index);
        positions.push(point.x, point.y, point.z);
        uv.push(textureU, v);
      }
      vertex[slot] = index;
    }
    triangles.push(vertex[slot]);
  };
  const triangle = (a: Vertex, b: Vertex, c: Vertex) => {
    const wrap = Math.max(a.u, b.u, c.u) - Math.min(a.u, b.u, c.u) > 1;
    append(a, wrap);
    append(b, wrap);
    append(c, wrap);
  };
  // Coincident hull vertices share an edge at the cap seats, including
  // coplanar triangles produced separately by the convex hull.
  const verticesByPoint = new Map<
    T.Vector3,
    { id: number; outside: Vertex; position: T.Vector3 }
  >();
  const pointIds = new Map<string, number>();
  const boundary = new Map<number, [Vertex, Vertex, Vertex, Vertex] | null>();
  // Build the inner wall and texture seams at the precision of the mesh attributes.
  const rounded = (p: T.Vector3) =>
    new T.Vector3(Math.fround(p.x), Math.fround(p.y), Math.fround(p.z));
  const rim = (edge: HalfEdge, normal: T.Vector3) => {
    const point = edge.head().point;
    let corner = verticesByPoint.get(point);
    if (!corner) {
      const position = rounded(point);
      const key = [position.x, position.y, position.z]
        .map((x) => Math.round(x * 1e6))
        .join(',');
      const id = pointIds.get(key) ?? pointIds.size;
      pointIds.set(key, id);
      corner = { id, position, outside: vertex(position) };
      verticesByPoint.set(point, corner);
    }
    const inside = vertex(
      world.copy(corner.position).addScaledVector(normal, -0.025),
    );
    return { id: corner.id, outside: corner.outside, inside };
  };
  for (const face of hull.faces) {
    const normal = rounded(face.normal);
    if (normals.some((side) => side.dot(normal) > 0.999)) continue;
    const corners = [face.edge, face.edge.next, face.edge.prev].map((edge) =>
      rim(edge, normal),
    );
    const [a, b, c] = corners;
    triangle(a.outside, b.outside, c.outside);
    triangle(c.inside, b.inside, a.inside);
    for (let i = 0; i < 3; i++) {
      const from = corners[i],
        to = corners[(i + 1) % 3];
      const edgeId =
        Math.min(from.id, to.id) * points.length + Math.max(from.id, to.id);
      boundary.set(
        edgeId,
        boundary.has(edgeId)
          ? null
          : [from.outside, to.outside, from.inside, to.inside],
      );
    }
  }
  for (const edge of boundary.values()) {
    if (!edge) continue;
    const [a, b, ai, bi] = edge;
    triangle(a, ai, b);
    triangle(b, ai, bi);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  return geometry;
}
