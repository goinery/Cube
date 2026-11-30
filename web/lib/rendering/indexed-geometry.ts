import { BufferAttribute, BufferGeometry } from 'three';

interface VertexAttribute {
  name: string;
  attribute: BufferAttribute;
  words: Uint32Array;
}

function sameVertex(attributes: VertexAttribute[], a: number, b: number) {
  for (const { words, attribute } of attributes) {
    const size = attribute.itemSize;
    for (let k = 0; k < size; k++)
      if (words[a * size + k] !== words[b * size + k]) return false;
  }
  return true;
}

/** Index triangle soups without welding across UV seams, hard normals or colours. */
export function indexTriangleGeometry(geometry: BufferGeometry) {
  if (geometry.index || Object.keys(geometry.morphAttributes).length)
    return geometry;
  const attributes: VertexAttribute[] = [];
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (
      !(attribute instanceof BufferAttribute) ||
      !(attribute.array instanceof Float32Array)
    )
      return geometry;
    const values = attribute.array;
    attributes.push({
      name,
      attribute,
      words: new Uint32Array(values.buffer, values.byteOffset, values.length),
    });
  }
  const count = geometry.attributes.position.count;
  const indices = count >= 65535 ? new Uint32Array(count) : new Uint16Array(count);
  // Store exact float bits so distinct attributes always survive a hash collision.
  const heads = new Map<number, number>();
  const next = new Int32Array(count);
  const vertices: number[] = [];
  for (let i = 0; i < count; i++) {
    let hash = 2166136261;
    for (const { words, attribute } of attributes) {
      const size = attribute.itemSize;
      const start = i * size;
      for (let k = 0; k < size; k++)
        hash = Math.imul(hash ^ words[start + k], 16777619);
    }
    const head = heads.get(hash) ?? -1;
    let match = head;
    while (match >= 0 && !sameVertex(attributes, i, vertices[match]))
      match = next[match];
    if (match < 0) {
      match = vertices.length;
      vertices.push(i);
      next[match] = head;
      heads.set(hash, match);
    }
    indices[i] = match;
  }
  if (vertices.length === count) return geometry;
  const result = new BufferGeometry();
  for (const { name, words, attribute } of attributes) {
    const size = attribute.itemSize;
    const packed = new Uint32Array(vertices.length * size);
    for (let i = 0; i < vertices.length; i++) {
      const start = vertices[i] * size;
      for (let k = 0; k < size; k++) packed[i * size + k] = words[start + k];
    }
    result.setAttribute(
      name,
      new BufferAttribute(new Float32Array(packed.buffer), size, attribute.normalized),
    );
  }
  result.setIndex(new BufferAttribute(indices, 1));
  for (const { start, count, materialIndex } of geometry.groups)
    result.addGroup(start, count, materialIndex);
  result.setDrawRange(geometry.drawRange.start, geometry.drawRange.count);
  result.boundingBox = geometry.boundingBox;
  result.boundingSphere = geometry.boundingSphere;
  return result;
}
