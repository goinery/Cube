import {
  Box2,
  type BufferGeometry,
  type Camera,
  Frustum,
  Group,
  Matrix4,
  type Mesh,
  MeshBasicMaterial,
  type Object3D,
  Plane,
  Sphere,
  Vector3,
} from 'three';
import { OcclusionCoverage } from './occlusion';
import { PaintedBatches } from './painted-batches';
import {
  type BatchOptions,
  type GeometryBatch,
  type InstanceBatch,
  buildRenderBatches,
  updateGeometryBatch,
  updateInstances,
} from './render-batches';

export interface RenderSource {
  mesh: Mesh;
  matrix: Matrix4;
  version: number;
  sphere: Sphere;
  active: boolean;
  visible: boolean;
  localSize: Vector3;
  worldBounds: Vector3[];
  center: Vector3;
  halfAxes: Vector3[];
  renderable: boolean;
  visibleChildren: boolean;
}
const visibleToCamera = (source: RenderSource) => source.visible;
const volumeGridSize = 12;

interface Occluder {
  mesh: Mesh;
  local: Vector3[];
  world: Vector3[];
  planes: Plane[];
  center: Vector3;
  normal: Vector3;
  localCenter: Vector3;
  localNormal: Vector3;
  version: number;
}

/** Include every ancestor: a hidden magnet group must not remain pickable. */
export function isHierarchyVisible(object: Object3D) {
  for (let node: Object3D | null = object; node; node = node.parent)
    if (!node.visible) return false;
  return true;
}

/** Exact-geometry instancing plus conservative, whole-bounds occlusion. */
export class RenderOptimizer {
  readonly group = new Group();
  private readonly main = new Group();
  private readonly shadows = new Group();
  private readonly sources: RenderSource[] = [];
  private readonly byMesh = new Map<Mesh, RenderSource>();
  private readonly batches: InstanceBatch[];
  private readonly surfaceBatches: GeometryBatch[];
  private readonly depthBatches: GeometryBatch[];
  private readonly shadowBatches: InstanceBatch[];
  private readonly painted: PaintedBatches;
  private readonly drawGeometries: Set<BufferGeometry>;
  private readonly shadowMaterial = new MeshBasicMaterial();
  private readonly occluders: Occluder[] = [];
  private readonly frustum = new Frustum();
  private readonly projection = new Matrix4();
  private readonly eye = new Vector3();
  private readonly behind = new Vector3();
  private readonly volumes: Occluder[] = [];
  private readonly volumeBins: Occluder[][];
  private readonly viewportBounds = new Box2();
  private readonly projectedCenter = new Vector3();
  private readonly coverage = new OcclusionCoverage();
  private readonly edge = new Vector3();
  private perspective = true;
  private readonly volumeCulling: boolean;
  private cameraDirty = true;
  private readonly lastView = new Matrix4();
  private readonly lastProjection = new Matrix4();

  constructor(
    mechanics: Mesh[],
    private readonly caps: Mesh[],
    options: BatchOptions & { occlusion?: 'coverage' } = {},
  ) {
    this.volumeCulling = options.occlusion !== 'coverage';
    this.volumeBins = this.volumeCulling
      ? Array.from({ length: volumeGridSize ** 2 }, () => [])
      : [];
    this.group.name = 'Visible mechanical instances';
    this.group.add(this.main, this.shadows);
    // Let opaque caps populate the depth buffer before shading the mechanisms behind them.
    for (const cap of caps) cap.renderOrder = -1;
    const sizes = new Map<BufferGeometry, Vector3>();
    for (const mesh of [...mechanics, ...caps]) {
      if (!mesh.geometry.getAttribute('position').count) {
        mesh.visible = false;
        mesh.layers.set(1);
        continue;
      }
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      const bounds = mesh.geometry.boundingBox!;
      let localSize = sizes.get(mesh.geometry);
      if (!localSize) {
        localSize = bounds.getSize(new Vector3());
        sizes.set(mesh.geometry, localSize);
      }
      const source: RenderSource = {
        mesh,
        matrix: new Matrix4(),
        version: 0,
        sphere: new Sphere(),
        active: true,
        visible: true,
        localSize,
        worldBounds: Array.from({ length: 8 }, () => new Vector3()),
        center: new Vector3(),
        halfAxes: this.volumeCulling
          ? [new Vector3(), new Vector3(), new Vector3()]
          : [],
        renderable: true,
        visibleChildren: false,
      };
      this.sources.push(source);
      this.byMesh.set(mesh, source);
    }

    const clips = mechanics.filter((mesh) => mesh.userData.clip);
    this.painted = new PaintedBatches(
      options.paintedCaps ? caps : [], clips, this.byMesh, !!options.multiDraw,
    );
    this.main.add(this.painted.group);
    const draws = buildRenderBatches(
      clips.length ? mechanics.filter((mesh) => !mesh.userData.clip) : mechanics,
      caps,
      this.sources,
      this.byMesh,
      this.shadowMaterial,
      options,
    );
    this.batches = draws.batches;
    this.surfaceBatches = draws.surfaceBatches;
    this.shadowBatches = draws.shadowBatches;
    this.depthBatches = draws.depthBatches;
    this.drawGeometries = draws.drawGeometries;
    for (const { draw } of [...this.batches, ...this.surfaceBatches])
      this.main.add(draw);
    for (const { draw } of [...this.shadowBatches, ...this.depthBatches])
      this.shadows.add(draw);

    for (const mesh of caps) {
      const polygon = mesh.geometry.userData.occluder as number[][] | undefined;
      // Mitred corners can collapse consecutive outline vertices onto one
      // point. Such zero-length edges cannot define a coverage halfspace.
      const points = polygon?.filter((p, i) => {
        const next = polygon[(i + 1) % polygon.length];
        return (
          Math.hypot(p[0] - next[0], p[1] - next[1], p[2] - next[2]) > 1e-8
        );
      });
      if (!points || points.length < 3) continue;
      const local = points.map(
        (p) => new Vector3(...(p as [number, number, number])),
      );
      this.occluders.push({
        mesh,
        local,
        world: points.map(() => new Vector3()),
        planes: Array.from({ length: points.length + 1 }, () => new Plane()),
        center: new Vector3(),
        normal: new Vector3(),
        localCenter: local
          .reduce((center, p) => center.add(p), new Vector3())
          .multiplyScalar(1 / local.length),
        localNormal: new Vector3(
          ...((mesh.geometry.userData.occluderNormal ?? [0, 0, 1]) as [
            number,
            number,
            number,
          ]),
        ),
        version: -1,
      });
    }
  }

  updateBounds() {
    this.cameraDirty = true;
    // Caps may still carry the preceding view's visibility flag.
    for (const cap of this.caps) cap.visible = true;
    for (const source of this.sources) {
      const { mesh } = source;
      source.active = isHierarchyVisible(mesh);
      if (source.version > 0 && source.matrix.equals(mesh.matrixWorld))
        continue;
      source.matrix.copy(mesh.matrixWorld);
      source.version++;
      source.sphere
        .copy(mesh.geometry.boundingSphere!)
        .applyMatrix4(mesh.matrixWorld);
      const corners = source.worldBounds;
      corners[0].copy(mesh.geometry.boundingBox!.min).applyMatrix4(source.matrix);
      // Each column spans one edge of the transformed box, including under shear.
      for (let axis = 0; axis < 3; axis++) {
        const edge = this.edge.setFromMatrixColumn(source.matrix, axis)
          .multiplyScalar(source.localSize.getComponent(axis));
        const stride = 1 << axis;
        for (let i = 0; i < stride; i++)
          corners[stride + i].addVectors(corners[i], edge);
        if (this.volumeCulling) source.halfAxes[axis].copy(edge).multiplyScalar(0.5);
      }
      if (this.volumeCulling)
        source.center.addVectors(corners[0], corners[7]).multiplyScalar(0.5);
    }
    for (const occluder of this.occluders) {
      const version = this.byMesh.get(occluder.mesh)!.version;
      if (version === occluder.version) continue;
      occluder.version = version;
      occluder.center
        .copy(occluder.localCenter)
        .applyMatrix4(occluder.mesh.matrixWorld);
      occluder.normal
        .copy(occluder.localNormal)
        .transformDirection(occluder.mesh.matrixWorld);
      occluder.world.forEach((p, i) =>
        p.copy(occluder.local[i]).applyMatrix4(occluder.mesh.matrixWorld),
      );
    }
  }

  prepareShadow(camera?: Camera) {
    // Camera-hidden parts can still cast visible shadows. Use a separate full
    // instance buffer for the light pass; view culling never truncates it.
    this.main.visible = false;
    this.shadows.visible = true;
    for (const cap of this.caps) cap.visible = false;
    if (camera) this.prepareOcclusion(camera);
    const castsShadow = (source: RenderSource) =>
      source.active &&
      source.mesh.castShadow &&
      (!camera ||
        (this.frustum.intersectsSphere(source.sphere) &&
          !this.occluded(source)));
    for (const batch of this.shadowBatches) updateInstances(batch, castsShadow);
    for (const batch of this.depthBatches)
      updateGeometryBatch(batch, castsShadow);
  }

  restoreCamera() {
    this.main.visible = true;
    this.shadows.visible = false;
    for (const cap of this.caps)
      cap.visible = this.byMesh.get(cap)?.visible ?? false;
  }

  private prepareOcclusion(camera: Camera) {
    this.perspective = camera.projectionMatrix.elements[15] === 0;
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.frustum.setFromProjectionMatrix(
      this.projection.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
    );
    this.volumes.length = 0;
    const useVolumes = this.perspective && this.volumeCulling;
    if (useVolumes) {
      for (const bin of this.volumeBins) bin.length = 0;
    }
    this.coverage.reset(this.projection);
    for (const volume of this.occluders) {
      if (!this.byMesh.get(volume.mesh)?.active) continue;
      if (
        volume.normal.dot(this.behind.copy(this.eye).sub(volume.center)) <=
        0.0001
      )
        continue;
      this.coverage.add(
        volume.world,
        useVolumes ? this.viewportBounds : undefined,
      );
      if (!useVolumes) continue;
      // Halfspaces enclose only the solid cap's shadow cone. Gaps, rounded
      // cutouts, grazing views and partially exposed pieces are never culled.
      const front = volume.planes[0];
      front
        .setFromNormalAndCoplanarPoint(volume.normal, volume.center)
        .negate();
      this.behind.copy(volume.center).sub(this.eye).add(volume.center);
      for (let i = 0; i < volume.world.length; i++) {
        const plane = volume.planes[i + 1];
        plane.setFromCoplanarPoints(
          this.eye,
          volume.world[i],
          volume.world[(i + 1) % volume.world.length],
        );
        if (plane.distanceToPoint(this.behind) < 0) plane.negate();
      }
      this.volumes.push(volume);
      // A cone containing the whole part must also cover its projected centre.
      const { min, max } = this.viewportBounds;
      const left = Math.max(0, Math.floor(min.x * volumeGridSize));
      const right = Math.min(
        volumeGridSize - 1,
        Math.floor(max.x * volumeGridSize),
      );
      const bottom = Math.max(0, Math.floor(min.y * volumeGridSize));
      const top = Math.min(
        volumeGridSize - 1,
        Math.floor(max.y * volumeGridSize),
      );
      for (let y = bottom; y <= top; y++) {
        for (let x = left; x <= right; x++)
          this.volumeBins[y * volumeGridSize + x].push(volume);
      }
    }
  }

  prepareCamera(camera: Camera) {
    // Only the transparent phase of the minimal-view transition needs depth sorting.
    for (const { draw } of this.surfaceBatches) draw.sortObjects = draw.material.transparent;
    // Material visibility can change without a pose or camera update (minimal
    // mode). Avoid culling hidden mechanics, but preserve visible children.
    for (const source of this.sources) {
      const material = source.mesh.material;
      const visibleChildren = source.mesh.children.some(
        (child) => child.visible,
      );
      const renderable =
        (Array.isArray(material)
          ? material.some((m) => m.visible)
          : material.visible) || visibleChildren;
      if (
        renderable !== source.renderable ||
        visibleChildren !== source.visibleChildren
      ) {
        source.renderable = renderable;
        source.visibleChildren = visibleChildren;
        this.cameraDirty = true;
      }
    }
    if (
      !this.cameraDirty &&
      this.lastView.equals(camera.matrixWorldInverse) &&
      this.lastProjection.equals(camera.projectionMatrix)
    ) {
      if (this.shadows.visible) this.restoreCamera();
      this.painted.update();
      return;
    }
    this.cameraDirty = false;
    this.lastView.copy(camera.matrixWorldInverse);
    this.lastProjection.copy(camera.projectionMatrix);
    this.prepareOcclusion(camera);
    for (const source of this.sources) {
      source.visible =
        source.active &&
        source.renderable &&
        (source.visibleChildren ||
          (this.frustum.intersectsSphere(source.sphere) &&
            !this.occluded(source)));
    }
    this.restoreCamera();
    for (const batch of this.batches) updateInstances(batch, visibleToCamera);
    for (const batch of this.surfaceBatches)
      updateGeometryBatch(batch, visibleToCamera);
    this.painted.update();
  }

  private occluded(source: RenderSource) {
    let candidates = this.volumes;
    if (candidates.length) {
      const point = this.projectedCenter
        .copy(source.center)
        .applyMatrix4(this.projection);
      const x = Math.floor((point.x + 1) * 0.5 * volumeGridSize);
      const y = Math.floor((point.y + 1) * 0.5 * volumeGridSize);
      if (
        point.z > -1 &&
        point.z < 1 &&
        x >= 0 &&
        x < volumeGridSize &&
        y >= 0 &&
        y < volumeGridSize
      )
        candidates = this.volumeBins[y * volumeGridSize + x];
    }
    for (const volume of candidates) {
      if (volume.mesh === source.mesh) continue;
      let contained = true;
      for (const plane of volume.planes) {
        const distance = plane.distanceToPoint(source.center);
        // Exact minimum over the transformed box, including nonuniform scale
        // and shear. Four dot products replace up to eight corner tests.
        if (
          distance <= 0.0001 ||
          distance -
            Math.abs(plane.normal.dot(source.halfAxes[0])) -
            Math.abs(plane.normal.dot(source.halfAxes[1])) -
            Math.abs(plane.normal.dot(source.halfAxes[2])) <=
            0.0001
        ) {
          contained = false;
          break;
        }
      }
      if (contained) return true;
    }
    return this.coverage.occludes(source.worldBounds);
  }

  isVisible(mesh: Mesh) {
    return this.byMesh.get(mesh)?.visible ?? isHierarchyVisible(mesh);
  }

  invalidateVisibility() {
    this.cameraDirty = true;
  }

  get stats() {
    return {
      components: this.sources.length,
      visible: this.sources.filter((s) => s.visible).length,
      batches:
        this.painted.group.children.filter((draw) => draw.visible).length +
        this.batches.filter((b) => b.draw.visible).length +
        this.surfaceBatches.filter((b) => b.draw.visible).length,
    };
  }

  dispose() {
    for (const batch of this.batches) batch.draw.dispose();
    for (const batch of this.surfaceBatches) batch.draw.dispose();
    for (const batch of this.shadowBatches) batch.draw.dispose();
    for (const batch of this.depthBatches) batch.draw.dispose();
    for (const geometry of this.drawGeometries) geometry.dispose();
    this.painted.dispose();
    this.shadowMaterial.dispose();
  }
}
