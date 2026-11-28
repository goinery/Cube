import * as T from 'three';

interface ClipVertex {
  position: T.Vector3;
  normal: T.Vector3;
  uv: T.Vector2;
  outputIndex: number;
}

// Trim mouldings in their assembled coordinate system. A triangular seat moved
// inward along one face otherwise sticks out through the two adjoining faces.
// Preserve UVs, normals and material groups when cutting the actual triangles.
export function clipGeometry(
  source: T.BufferGeometry,
  planes: T.Plane[],
  transform = new T.Matrix4(),
) {
  if (!source.boundingBox) source.computeBoundingBox();
  const bounds = source.boundingBox!.clone().applyMatrix4(transform);
  const corner = new T.Vector3();
  const cutPlanes = planes.filter((plane) => {
    const { x, y, z } = plane.normal;
    corner.set(
      x >= 0 ? bounds.max.x : bounds.min.x,
      y >= 0 ? bounds.max.y : bounds.min.y,
      z >= 0 ? bounds.max.z : bounds.min.z,
    );
    return plane.distanceToPoint(corner) > 0;
  });
  // Parts entirely behind the cap planes can share the original mould.
  if (!cutPlanes.length) return source;
  const positions = source.getAttribute('position'),
    normals = source.getAttribute('normal'),
    uvs = source.getAttribute('uv'),
    normalMatrix = new T.Matrix3().getNormalMatrix(transform),
    inverse = transform.clone().invert(),
    inverseNormal = new T.Matrix3().getNormalMatrix(inverse);
  const vertices: number[] = [],
    normalValues: number[] = [],
    uvValues: number[] = [],
    indices: number[] = [];
  const geometry = new T.BufferGeometry();
  const sourceVertices: ClipVertex[] = [];
  const read = (index: number): ClipVertex => {
    const i = source.index ? source.index.getX(index) : index;
    return sourceVertices[i] ??= {
      position: new T.Vector3()
        .fromBufferAttribute(positions, i)
        .applyMatrix4(transform),
      normal: new T.Vector3()
        .fromBufferAttribute(normals, i)
        .applyNormalMatrix(normalMatrix),
      uv: uvs ? new T.Vector2(uvs.getX(i), uvs.getY(i)) : new T.Vector2(),
      outputIndex: -1,
    };
  };
  const point = new T.Vector3();
  const emit = (vertex: ClipVertex) => {
    if (vertex.outputIndex < 0) {
      vertex.outputIndex = vertices.length / 3;
      point.copy(vertex.position).applyMatrix4(inverse);
      vertices.push(point.x, point.y, point.z);
      point.copy(vertex.normal).applyNormalMatrix(inverseNormal);
      normalValues.push(point.x, point.y, point.z);
      uvValues.push(vertex.uv.x, vertex.uv.y);
    }
    indices.push(vertex.outputIndex);
  };
  const count = source.index?.count ?? positions.count;
  const groups = source.groups.length
    ? source.groups
    : [{ start: 0, count, materialIndex: 0 }];
  for (const group of groups) {
    const start = indices.length;
    for (
      let i = group.start;
      i < Math.min(count, group.start + group.count);
      i += 3
    ) {
      let polygon = [read(i), read(i + 1), read(i + 2)];
      for (const plane of cutPlanes) {
        if (polygon.every((vertex) => plane.distanceToPoint(vertex.position) <= 0)) continue;
        const next: ClipVertex[] = [];
        for (let j = 0; j < polygon.length; j++) {
          const a = polygon[j],
            b = polygon[(j + 1) % polygon.length],
            da = plane.distanceToPoint(a.position),
            db = plane.distanceToPoint(b.position);
          if (da <= 0) next.push(a);
          if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
            const t = da / (da - db);
            next.push({
              position: a.position.clone().lerp(b.position, t),
              normal: a.normal.clone().lerp(b.normal, t).normalize(),
              uv: a.uv.clone().lerp(b.uv, t),
              outputIndex: -1,
            });
          }
        }
        polygon = next;
        if (polygon.length < 3) break;
      }
      for (let j = 1; j + 1 < polygon.length; j++) {
        emit(polygon[0]);
        emit(polygon[j]);
        emit(polygon[j + 1]);
      }
    }
    geometry.addGroup(start, indices.length - start, group.materialIndex);
  }
  geometry.setIndex(indices);
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute(
    'normal',
    new T.Float32BufferAttribute(normalValues, 3),
  );
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvValues, 2));
  return geometry;
}
