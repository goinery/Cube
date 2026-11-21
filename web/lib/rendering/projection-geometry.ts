import * as T from 'three';

export class ProjectionGeometries {
  private readonly geometries = new Map<T.BufferGeometry, T.BufferGeometry>();
  private readonly indices = new Map<number, T.BufferAttribute>();
  private readonly picker = new T.Mesh(undefined, new T.MeshBasicMaterial({ side: T.DoubleSide }));

  private indexFor(cap: T.BufferGeometry) {
    const source = cap.getIndex()!.array;
    const shared = this.indices.get(source.length);
    // Many caps have identical topology. Check the original winding before sharing.
    if (
      shared &&
      source.every((value, i) => value === shared.array[source.length + i])
    ) return shared;

    const IndexArray = source instanceof Uint32Array ? Uint32Array : Uint16Array;
    const indices = new IndexArray(source.length * 2);
    // Match the transparent material's back-face pass followed by its front-face pass.
    for (let i = 0; i < source.length; i += 3) {
      indices[i] = source[i + 1];
      indices[i + 1] = source[i];
      indices[i + 2] = source[i + 2];
    }
    indices.set(source, source.length);
    const index = new T.BufferAttribute(indices, 1);
    this.indices.set(source.length, index);
    return index;
  }

  get(cap: T.BufferGeometry) {
    const cached = this.geometries.get(cap);
    if (cached) return cached;
    const geometry = new T.BufferGeometry();
    geometry.setIndex(this.indexFor(cap));
    geometry.setAttribute('position', cap.getAttribute('position'));
    geometry.setAttribute('uv', cap.getAttribute('uv'));
    if (!cap.boundingSphere) cap.computeBoundingSphere();
    geometry.boundingSphere = cap.boundingSphere;
    geometry.boundingBox = cap.boundingBox;
    this.geometries.set(cap, geometry);
    return geometry;
  }

  createMesh(cap: T.BufferGeometry, material: T.MeshBasicMaterial) {
    const mesh = new T.Mesh(this.get(cap), material);
    // Intersect the original winding and normals, including back faces. Return the
    // displayed object so picking still sees its hierarchy and world orientation.
    mesh.raycast = (raycaster, hits) => {
      this.picker.geometry = cap;
      this.picker.matrixWorld = mesh.matrixWorld;
      const start = hits.length;
      this.picker.raycast(raycaster, hits);
      for (let i = start; i < hits.length; i++) hits[i].object = mesh;
    };
    return mesh;
  }

  dispose() {
    // Three deletes attached attribute buffers on disposal. The caps own their vertex buffers.
    for (const geometry of this.geometries.values()) {
      geometry.deleteAttribute('position');
      geometry.deleteAttribute('uv');
      geometry.dispose();
    }
    this.geometries.clear();
    this.indices.clear();
    this.picker.material.dispose();
  }
}
