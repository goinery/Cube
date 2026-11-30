import {
  BatchedMesh,
  BufferGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  type Material,
  type Mesh,
} from 'three';
import type { RenderSource } from './render-optimizer';
import { indexTriangleGeometry } from './indexed-geometry';

export interface BatchOptions {
  shadows?: boolean;
  batchCaps?: boolean;
  paintedCaps?: boolean;
  multiDraw?: boolean;
}

export interface InstanceBatch {
  sources: RenderSource[];
  draw: InstancedMesh;
  previous: RenderSource[];
  versions: number[];
}

export interface GeometryBatch {
  draw: BatchedMesh;
  sources: RenderSource[];
  versions: number[];
}

type VisibilityTest = (source: RenderSource) => boolean;
// Large runs benefit from native instancing. Small runs share a multi-draw
// command with other geometry of the same material and vertex layout.
const multiDrawGroupLimit = 8;

function createInstanceBatch(
  geometry: BufferGeometry,
  material: Material | Material[],
  sources: RenderSource[],
): InstanceBatch {
  const draw = new InstancedMesh(geometry, material, sources.length);
  draw.instanceMatrix.setUsage(DynamicDrawUsage);
  draw.frustumCulled = false;
  return { sources, draw, previous: [], versions: [] };
}

export function createGeometryBatch(
  sources: RenderSource[],
  material: Material,
  geometryFor: (source: RenderSource) => BufferGeometry,
): GeometryBatch {
  const slots = new Map<BufferGeometry, number>();
  let vertices = 0;
  let indices = 0;
  for (const source of sources) {
    const geometry = geometryFor(source);
    if (slots.has(geometry)) continue;
    slots.set(geometry, -1);
    vertices += geometry.attributes.position.count;
    indices += geometry.index?.count ?? 0;
  }
  const draw = new BatchedMesh(sources.length, vertices, indices, material);
  draw.frustumCulled = false;
  draw.perObjectFrustumCulled = false;
  draw.sortObjects = false;
  for (const geometry of slots.keys()) slots.set(geometry, draw.addGeometry(geometry));
  for (const source of sources) draw.addInstance(slots.get(geometryFor(source))!);
  return { draw, sources, versions: [] };
}

function groupSource<Key>(
  groups: Map<Key, RenderSource[]>,
  key: Key,
  source: RenderSource,
) {
  const group = groups.get(key);
  if (group) group.push(source);
  else groups.set(key, [source]);
}

function buildSurfaceBatches(
  mechanics: Mesh[],
  caps: Mesh[],
  byMesh: ReadonlyMap<Mesh, RenderSource>,
  geometryFor: (source: RenderSource) => BufferGeometry,
  options: BatchOptions,
) {
  const batches: InstanceBatch[] = [];
  const surfaceBatches: GeometryBatch[] = [];
  const instance = (sources: RenderSource[], geometry: BufferGeometry) => {
    const mesh = sources[0].mesh;
    const batch = createInstanceBatch(geometry, mesh.material, sources);
    batch.draw.receiveShadow = mesh.receiveShadow;
    batches.push(batch);
  };
  const grouped = new Map<string, RenderSource[]>();
  for (const mesh of mechanics) {
    const source = byMesh.get(mesh);
    if (!source) continue;
    // Keep original nodes and transforms for picking and exploded assembly.
    mesh.layers.set(1);
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    const key = [
      geometryFor(source).uuid,
      ...materials.map((m) => m.uuid),
      mesh.castShadow,
      mesh.receiveShadow,
    ].join(':');
    groupSource(grouped, key, source);
  }

  const smallGroups = new Map<string, RenderSource[]>();
  for (const sources of grouped.values()) {
    const mesh = sources[0].mesh;
    const geometry = geometryFor(sources[0]);
    if (
      options.multiDraw &&
      sources.length <= multiDrawGroupLimit &&
      !Array.isArray(mesh.material)
    ) {
      const layout = Object.entries(geometry.attributes)
        .map(([name, attribute]) =>
          [
            name,
            attribute.itemSize,
            attribute.normalized,
            attribute.array.constructor.name,
          ].join('/'),
        )
        .sort()
        .join(',');
      const key = [
        mesh.material.uuid,
        mesh.receiveShadow,
        Boolean(geometry.index),
        layout,
      ].join(':');
      for (const source of sources) groupSource(smallGroups, key, source);
      continue;
    }
    instance(sources, geometry);
  }
  for (const sources of smallGroups.values()) {
    const mesh = sources[0].mesh;
    const geometry = geometryFor(sources[0]);
    if (sources.every((source) => geometryFor(source) === geometry)) {
      instance(sources, geometry);
      continue;
    }
    const batch = createGeometryBatch(sources, mesh.material as Material, geometryFor);
    batch.draw.receiveShadow = mesh.receiveShadow;
    surfaceBatches.push(batch);
  }

  if (options.batchCaps) {
    const capGroups = new Map<Material, RenderSource[]>();
    for (const cap of caps) {
      const source = byMesh.get(cap);
      if (source && !Array.isArray(cap.material))
        groupSource(capGroups, cap.material, source);
    }
    for (const [material, sources] of capGroups) {
      const batch = createGeometryBatch(sources, material, geometryFor);
      batch.draw.receiveShadow = sources[0].mesh.receiveShadow;
      batch.draw.renderOrder = -1;
      for (const { mesh } of sources) mesh.layers.set(1);
      surfaceBatches.push(batch);
    }
  }
  return { batches, surfaceBatches };
}

function buildShadowBatches(
  groups: Map<BufferGeometry, RenderSource[]>,
  material: Material,
  geometryFor: (source: RenderSource) => BufferGeometry,
  multiDraw = false,
) {
  const shadowBatches: InstanceBatch[] = [];
  const depthBatches: GeometryBatch[] = [];
  const indexed: RenderSource[] = [];
  const nonIndexed: RenderSource[] = [];

  // Opaque parts share one shadow material regardless of their colour or photo.
  for (const [geometry, sources] of groups) {
    if (multiDraw && sources.length <= multiDrawGroupLimit) {
      (geometry.index ? indexed : nonIndexed).push(...sources);
      continue;
    }
    const batch = createInstanceBatch(geometry, material, sources);
    batch.draw.castShadow = true;
    shadowBatches.push(batch);
  }
  for (const sources of [indexed, nonIndexed]) {
    if (!sources.length) continue;
    const batch = createGeometryBatch(sources, material, geometryFor);
    batch.draw.castShadow = true;
    depthBatches.push(batch);
  }
  return { shadowBatches, depthBatches };
}

export function buildRenderBatches(
  mechanics: Mesh[],
  caps: Mesh[],
  sources: RenderSource[],
  byMesh: ReadonlyMap<Mesh, RenderSource>,
  shadowMaterial: Material,
  options: BatchOptions,
) {
  const geometryCache = new GeometryCache();
  const surface = new Map<BufferGeometry, BufferGeometry>();
  const drawGeometries = new Set<BufferGeometry>();
  const surfaceFor = (source: RenderSource) => {
    const geometry = geometryCache.get(source.mesh.geometry);
    let draw = surface.get(geometry);
    if (!draw) {
      draw = indexTriangleGeometry(geometry);
      surface.set(geometry, draw);
      if (draw !== geometry) drawGeometries.add(draw);
    }
    return draw;
  };
  const depth = new Map<BufferGeometry, BufferGeometry>();
  const depthCache = new GeometryCache();
  const depthFor = (source: RenderSource) => depth.get(source.mesh.geometry)!;
  const shadowGroups = new Map<BufferGeometry, RenderSource[]>();
  if (options.shadows !== false) {
    for (const source of sources) {
      if (source.mesh.castShadow) {
        const original = source.mesh.geometry;
        let draw = depth.get(original);
        if (!draw) {
          const positions = new BufferGeometry()
            .setAttribute('position', original.attributes.position)
            .setIndex(original.index);
          draw = depthCache.get(indexTriangleGeometry(positions));
          drawGeometries.add(draw);
          depth.set(original, draw);
        }
        groupSource(shadowGroups, draw, source);
      }
    }
  }
  return {
    ...buildSurfaceBatches(mechanics, caps, byMesh, surfaceFor, options),
    ...buildShadowBatches(shadowGroups, shadowMaterial, depthFor, options.multiDraw),
    drawGeometries,
  };
}

/** Pack visible instances into consecutive slots and upload the changed range. */
export function updateInstances(batch: InstanceBatch, include: VisibilityTest) {
  let count = 0;
  let firstChanged = -1;
  let lastChanged = -1;
  for (const source of batch.sources) {
    if (!include(source)) continue;
    if (
      batch.previous[count] !== source ||
      batch.versions[count] !== source.version
    ) {
      batch.draw.setMatrixAt(count, source.matrix);
      batch.previous[count] = source;
      batch.versions[count] = source.version;
      if (firstChanged < 0) firstChanged = count;
      lastChanged = count;
    }
    count++;
  }
  if (firstChanged >= 0) {
    batch.draw.instanceMatrix.addUpdateRange(
      firstChanged * 16,
      (lastChanged - firstChanged + 1) * 16,
    );
    batch.draw.instanceMatrix.needsUpdate = true;
  }
  batch.draw.count = count;
  batch.draw.visible = count > 0;
}

/** BatchedMesh keeps a fixed slot per source, even while the source is hidden. */
export function updateGeometryBatch(
  batch: GeometryBatch,
  include: VisibilityTest,
) {
  let anyVisible = false;
  for (let i = 0; i < batch.sources.length; i++) {
    const source = batch.sources[i];
    const visible = include(source);
    batch.draw.setVisibleAt(i, visible);
    if (!visible) continue;
    anyVisible = true;
    if (batch.versions[i] !== source.version) {
      batch.draw.setMatrixAt(i, source.matrix);
      batch.versions[i] = source.version;
    }
  }
  batch.draw.visible = anyVisible;
}

/** Deduplicate separately constructed but byte-identical centre/core geometry. */
class GeometryCache {
  private readonly known = new Map<BufferGeometry, BufferGeometry>();
  private readonly buckets = new Map<string, BufferGeometry[]>();
  private arrays(geometry: BufferGeometry) {
    return [
      ...Object.keys(geometry.attributes)
        .sort()
        .map((key) => geometry.attributes[key]),
      geometry.index,
    ].filter((a) => a !== null);
  }
  get(geometry: BufferGeometry) {
    const cached = this.known.get(geometry);
    if (cached) return cached;
    const attributes = this.arrays(geometry);
    let hash = 2166136261;
    for (const attribute of attributes) {
      const array = attribute.array;
      const bytes = new Uint8Array(
        array.buffer,
        array.byteOffset,
        array.byteLength,
      );
      // Sampling only selects a bucket. A complete comparison below decides equality.
      const stride = Math.max(4, Math.floor(bytes.length / 128) * 4);
      for (let i = 0; i < bytes.length; i += stride) {
        const end = Math.min(i + 4, bytes.length);
        for (let j = i; j < end; j++)
          hash = Math.imul(hash ^ bytes[j], 16777619);
      }
    }
    const layout = attributes.map(({ itemSize, normalized, array }) =>
      [itemSize, normalized, array.constructor.name, array.length].join('/'),
    );
    const key = [
      JSON.stringify(geometry.groups),
      Object.keys(geometry.attributes).sort().join(','),
      layout.join(','),
      hash,
    ].join(':');
    const bucket = this.buckets.get(key) || [];
    const equal = bucket.find((candidate) =>
      this.arrays(candidate).every((attribute, i) => {
        const a = attribute.array,
          b = attributes[i].array;
        for (let j = 0; j < a.length; j++) if (a[j] !== b[j]) return false;
        return true;
      }),
    );
    if (!equal) {
      bucket.push(geometry);
      this.buckets.set(key, bucket);
    }
    this.known.set(geometry, equal || geometry);
    return equal || geometry;
  }
}
