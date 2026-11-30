import {
  BatchedMesh, type BufferGeometry, Color, DynamicDrawUsage, Group, InstancedMesh,
  type Mesh, type MeshPhysicalMaterial,
} from 'three';
import type { RenderSource } from './render-optimizer';
import { createGeometryBatch } from './render-batches';

type PaintedMesh = Mesh<BufferGeometry, MeshPhysicalMaterial>;
type PaintedDraw = BatchedMesh | InstancedMesh;

// Stickers have the same finish but independently editable colours and images.
// Keep the source mesh available for raycasts, outlines and photographic art.
class PaintedBatch {
  readonly draw: PaintedDraw;
  private readonly material: MeshPhysicalMaterial;
  private readonly versions: number[] = [];
  private readonly occupants: RenderSource[] = [];
  private readonly colors: Color[] = [];

  constructor(private readonly sources: RenderSource[], combined: boolean) {
    const first = sources[0].mesh as PaintedMesh;
    this.material = first.material.clone();
    this.material.color.setRGB(1, 1, 1);
    this.material.map = null;
    if (combined) {
      this.draw = createGeometryBatch(sources, this.material, ({ mesh }) => mesh.geometry).draw;
    } else {
      const draw = new InstancedMesh(first.geometry, this.material, sources.length);
      draw.instanceMatrix.setUsage(DynamicDrawUsage);
      this.draw = draw;
    }
    this.draw.setColorAt(0, this.material.color);
    this.draw.receiveShadow = first.receiveShadow;
    this.draw.frustumCulled = false;
    for (const { mesh } of sources) mesh.layers.set(1);
  }

  update() {
    const draw = this.draw;
    const combined = draw instanceof BatchedMesh;
    const finish = (this.sources[0].mesh as PaintedMesh).material;
    this.material.roughness = finish.roughness;
    this.material.clearcoatRoughness = finish.clearcoatRoughness;
    let count = 0, matrixChanged = false, colorChanged = false;
    for (let i = 0; i < this.sources.length; i++) {
      const source = this.sources[i];
      const { mesh } = source;
      const paint = (mesh as PaintedMesh).material;
      // Textures need their own sampler. Draw translucent clips individually
      // during the minimal-view fade so Three can sort them by camera depth.
      const individual = !!paint.map || paint.transparent;
      mesh.layers.set(individual && source.visible ? 0 : 1);
      const batched = !individual && source.visible && paint.visible;
      if (combined) draw.setVisibleAt(i, batched);
      if (!batched) continue;
      const slot = combined ? i : count;
      if (this.occupants[slot] !== source || this.versions[slot] !== source.version) {
        this.occupants[slot] = source;
        this.versions[slot] = source.version;
        draw.setMatrixAt(slot, source.matrix);
        matrixChanged = true;
      }
      const color = this.colors[slot];
      if (!color || !color.equals(paint.color)) {
        this.colors[slot] = color ? color.copy(paint.color) : paint.color.clone();
        draw.setColorAt(slot, paint.color);
        colorChanged = true;
      }
      count++;
    }
    if (draw instanceof InstancedMesh) {
      draw.count = count;
      if (matrixChanged) draw.instanceMatrix.needsUpdate = true;
      if (colorChanged) draw.instanceColor!.needsUpdate = true;
    }
    draw.visible = count > 0;
  }

  dispose() {
    this.material.dispose();
    this.draw.dispose();
  }
}

export class PaintedBatches {
  readonly group = new Group();
  private readonly batches: PaintedBatch[] = [];

  constructor(caps: Mesh[], clips: Mesh[], byMesh: ReadonlyMap<Mesh, RenderSource>, multiDraw: boolean) {
    const add = (meshes: Mesh[], combined: boolean, order: number) => {
      if (!meshes.length) return;
      const batch = new PaintedBatch(meshes.map((m) => byMesh.get(m)!), combined);
      batch.draw.renderOrder = order;
      this.batches.push(batch);
      this.group.add(batch.draw);
    };
    const groups = new Map<BufferGeometry, Mesh[]>();
    for (const cap of caps) {
      const group = groups.get(cap.geometry);
      if (group) group.push(cap);
      else groups.set(cap.geometry, [cap]);
    }
    const unique: Mesh[] = [];
    for (const group of groups.values()) {
      if (group.length > 1) add(group, false, -1);
      else unique.push(group[0]);
    }
    if (multiDraw && unique.length > 1) add(unique, true, -1);
    add(clips, false, 0);
  }

  update() {
    for (const batch of this.batches) batch.update();
  }

  dispose() {
    for (const batch of this.batches) batch.dispose();
  }
}
