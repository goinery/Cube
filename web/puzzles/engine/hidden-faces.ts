import * as T from 'three';
import { ProjectionGeometries } from '@/lib/rendering/projection-geometry';
import type { Definition } from './types';

export interface FaceAnchor {
  x: number;
  y: number;
  fromX: number;
  fromY: number;
  opacity: number;
}
interface TileSource {
  id: string;
  mesh: T.Mesh;
  normal: T.Vector3;
  worldNormal: T.Vector3;
  matrix: T.Matrix4;
  version: number;
}
interface MappedTile {
  mesh: T.Mesh;
  hit: T.Mesh;
  source: TileSource;
  version: number;
}
interface FaceOverlay {
  id: string;
  center: T.Vector3;
  root: T.Group;
  normal: T.Vector3;
  projected: T.Vector3;
  orientation: T.Quaternion;
  transform: T.Matrix4;
  reversed: T.Matrix4;
  tiles: MappedTile[];
  materials: Map<T.MeshPhysicalMaterial, T.MeshBasicMaterial>;
  opacity: number;
  count: number;
  poseRevision: number;
  viewRevision: number;
  mirror: boolean;
  anchor: FaceAnchor;
}
export class HiddenFaces {
  readonly scene = new T.Scene();
  readonly hitMeshes: T.Mesh[] = [];
  private readonly faces: FaceOverlay[] = [];
  private anchors: Record<string, FaceAnchor> = {};
  private readonly radius: number;
  private active = false;
  private readonly sources: TileSource[] = [];
  private poseRevision = 0;
  private viewRevision = 0;
  private tilesDirty = true;
  private readonly lastView = new T.Matrix4();
  private readonly lastProjection = new T.Matrix4();
  private readonly lastTarget = new T.Vector3();
  private readonly direction = new T.Vector3();
  private readonly center = new T.Vector3();
  private readonly sides: FaceOverlay[][] = [[], []];
  private depth = 0;
  private readonly point = new T.Vector3();
  private readonly delta = new T.Vector2();
  private readonly top = new T.Vector3();
  private readonly threshold: number;
  private readonly projections = new ProjectionGeometries();
  private readonly pickMaterial = new T.MeshBasicMaterial({ side: T.DoubleSide });
  private readonly selectionColor = new T.Color('#f0f0f0');
  constructor(
    private def: Definition,
    caps: Map<string, T.Mesh>,
  ) {
    this.threshold = (def.id === 'megaminx' ? 1 / Math.sqrt(5) : 0) + 0.001;
    const facesById = new Map(def.faces.map((face) => [face.id, face]));
    for (const tile of def.tiles)
      this.sources.push({
        id: tile.id,
        mesh: caps.get(tile.id)!,
        normal: new T.Vector3(...facesById.get(tile.face)!.normal),
        worldNormal: new T.Vector3(),
        matrix: new T.Matrix4(),
        version: 0,
      });
    this.scene.matrixWorldAutoUpdate = false;
    // Canonical geometry, independent of any layer pose or transient bounding box.
    this.radius = Math.max(
      ...def.faces.flatMap((face) =>
        face.outline.flatMap(([x, y]) =>
          face.center.map((c, i) =>
            Math.abs(c + face.right[i] * x + face.up[i] * y),
          ),
        ),
      ),
    );
    for (const face of def.faces) {
      const root = new T.Group();
      const normal = new T.Vector3(...face.normal);
      const basis = new T.Matrix4().makeBasis(
        new T.Vector3(...face.right),
        new T.Vector3(...face.up),
        normal,
      );
      const orientation = new T.Quaternion().setFromRotationMatrix(basis);
      const transform = new T.Matrix4()
        .makeTranslation(0, 0, -new T.Vector3(...face.center).length())
        .multiply(basis.invert());
      root.visible = false;
      this.scene.add(root);
      this.faces.push({
        id: face.id,
        center: new T.Vector3(...face.center),
        root,
        normal,
        projected: new T.Vector3(),
        orientation,
        transform,
        reversed: new T.Matrix4().makeRotationY(Math.PI).multiply(transform),
        tiles: [],
        materials: new Map(),
        opacity: 0,
        count: 0,
        poseRevision: -1,
        viewRevision: -1,
        mirror: false,
        anchor: { x: 0, y: 0, fromX: 0, fromY: 0, opacity: 0 },
      });
    }
  }
  invalidateTiles() {
    this.tilesDirty = true;
  }
  private updateSources() {
    if (!this.tilesDirty) return;
    this.tilesDirty = false;
    this.poseRevision++;
    for (const source of this.sources) {
      if (source.version && source.matrix.equals(source.mesh.matrixWorld))
        continue;
      source.matrix.copy(source.mesh.matrixWorld);
      source.worldNormal.copy(source.normal).transformDirection(source.matrix);
      source.version++;
    }
  }

  private updateView(camera: T.PerspectiveCamera, target: T.Vector3) {
    if (
      this.viewRevision &&
      this.lastView.equals(camera.matrixWorldInverse) &&
      this.lastProjection.equals(camera.projectionMatrix) &&
      this.lastTarget.equals(target)
    )
      return;
    this.viewRevision++;
    this.lastView.copy(camera.matrixWorldInverse);
    this.lastProjection.copy(camera.projectionMatrix);
    this.lastTarget.copy(target);
    this.direction.copy(camera.position).sub(target).normalize();
    this.center.set(0, 0, 0).project(camera);
    this.depth = this.point
      .copy(target)
      .addScaledVector(this.direction, -this.radius * 2 - 2.4)
      .project(camera).z;
    if (this.def.id === 'megaminx') {
      for (const side of this.sides) side.length = 0;
      for (const group of this.faces) {
        if (group.normal.dot(this.direction) > 0.13) continue;
        group.projected.copy(group.normal).project(camera);
        this.sides[Number(group.projected.x < this.center.x)].push(group);
      }
      for (const side of this.sides)
        side.sort((a, b) => b.projected.y - a.projected.y);
    }
  }

  private place(
    group: FaceOverlay,
    camera: T.PerspectiveCamera,
    facing: number,
  ) {
    const { direction, center, radius, delta, point } = this;
    const { root, normal } = group;
    point
      .copy(normal)
      .multiplyScalar(radius + 1.8)
      .project(camera);
    delta.set(point.x - center.x, point.y - center.y);
    if (delta.length() < 0.07) delta.set(group.id === 'B' ? 0.7 : -0.7, -0.45);
    delta.normalize();
    let x = T.MathUtils.clamp(center.x + delta.x * 0.78, -0.8, 0.8);
    let y = T.MathUtils.clamp(center.y + delta.y * 0.68, -0.68, 0.64);
    if (this.def.id === 'megaminx') {
      const side = this.sides[Number(x < center.x)];
      const index = side.indexOf(group);
      if (index >= 0) {
        x = x < center.x ? -0.78 : 0.78;
        y = 0.62 - (index * 1.24) / Math.max(1, side.length - 1);
      }
    }
    root.position.set(x, y, this.depth).unproject(camera);
    const adjusted = point.copy(normal);
    if (Math.abs(facing) < 0.3) {
      const tilt = 0.3 - Math.abs(facing);
      adjusted
        .addScaledVector(direction, facing < 0 ? -tilt : tilt)
        .normalize();
    }
    root.quaternion
      .setFromUnitVectors(normal, adjusted)
      .multiply(group.orientation);
    const viewHeight =
      2 *
      camera.position.distanceTo(root.position) *
      Math.tan(T.MathUtils.degToRad(camera.fov / 2));
    const fraction = this.def.id === 'megaminx' ? 0.14 : 0.22;
    root.scale.setScalar(
      Math.min(viewHeight * fraction, viewHeight * camera.aspect * 0.23) /
        (radius * 2),
    );
    group.mirror = adjusted.dot(direction) > 0;
    root.updateWorldMatrix(false, false);
    const top = this.top
      .set(0, radius + 0.16, 0)
      .applyMatrix4(root.matrixWorld)
      .project(camera);
    const from = point.copy(group.center).project(camera);
    group.anchor = {
      x: (top.x + 1) * 50,
      y: (1 - top.y) * 50,
      fromX: (from.x + 1) * 50,
      fromY: (1 - from.y) * 50,
      opacity: group.opacity,
    };
    group.viewRevision = this.viewRevision;
  }

  private updateTiles(
    group: FaceOverlay,
    flipped: boolean,
    viewChanged: boolean,
  ) {
    const transform = group.mirror ? group.reversed : group.transform;
    if (group.poseRevision !== this.poseRevision) {
      let count = 0;
      for (const source of this.sources) {
        if (source.worldNormal.dot(group.normal) <= this.threshold) continue;
        const index = count++;
        let tile = group.tiles[index];
        if (
          index < group.count &&
          tile.source === source &&
          tile.version === source.version &&
          !flipped
        )
          continue;
        const original = source.mesh.material as T.MeshPhysicalMaterial;
        let material = group.materials.get(original);
        if (!material) {
          material = new T.MeshBasicMaterial({
            transparent: true,
          });
          group.materials.set(original, material);
        }
        const projection = this.projections.get(source.mesh.geometry);
        if (!tile) {
          const mesh = new T.Mesh(projection, material);
          mesh.matrixAutoUpdate = false;
          mesh.userData = { mapping: true, face: group.id };
          group.root.add(mesh);
          // Raycast the original triangles to preserve hit UVs and face indices.
          const hit = new T.Mesh(source.mesh.geometry, this.pickMaterial);
          hit.userData = mesh.userData;
          hit.matrixWorld = mesh.matrixWorld;
          tile = { mesh, hit, source, version: source.version };
          group.tiles.push(tile);
        }
        tile.source = source;
        tile.version = source.version;
        const mesh = tile.mesh;
        mesh.userData.tile = source.id;
        mesh.userData.piece = source.mesh.userData.piece;
        mesh.geometry = projection;
        tile.hit.geometry = source.mesh.geometry;
        mesh.material = material;
        mesh.visible = true;
        mesh.matrix.multiplyMatrices(transform, source.matrix);
        if (!viewChanged)
          mesh.matrixWorld.multiplyMatrices(
            group.root.matrixWorld,
            mesh.matrix,
          );
      }
      for (let i = count; i < group.count; i++)
        group.tiles[i].mesh.visible = false;
      group.count = count;
      group.poseRevision = this.poseRevision;
    } else if (flipped) {
      for (let i = 0; i < group.count; i++) {
        const tile = group.tiles[i];
        tile.mesh.matrix.multiplyMatrices(transform, tile.source.matrix);
      }
    }
    // During an orbit only the overlay's world transform normally changes.
    if (viewChanged) {
      for (let i = 0; i < group.count; i++) {
        const { mesh } = group.tiles[i];
        mesh.matrixWorld.multiplyMatrices(group.root.matrixWorld, mesh.matrix);
      }
    }
  }

  private updateMaterials(group: FaceOverlay) {
    for (const [original, material] of group.materials) {
      if (material.map !== original.map) {
        material.map = original.map;
        material.needsUpdate = true;
      }
      material.color.copy(original.color);
      if (original.emissive.r > 0)
        material.color.lerp(this.selectionColor, 0.45);
      material.opacity = 0.92 * group.opacity;
    }
  }

  update(
    camera: T.PerspectiveCamera,
    target: T.Vector3,
    enabled: boolean,
    dt: number,
  ) {
    if (!enabled && !this.active)
      return { anchors: this.anchors, moving: false };
    this.updateSources();
    this.updateView(camera, target);
    this.active = false;
    let moving = false;
    let hitsChanged = false;
    let anchorsChanged = false;
    for (const group of this.faces) {
      const facing = group.normal.dot(this.direction);
      const goal = enabled && facing <= 0.13 ? 1 : 0;
      group.opacity = T.MathUtils.damp(group.opacity, goal, 12, dt);
      if (Math.abs(group.opacity - goal) < 0.001) group.opacity = goal;
      else moving = true;
      const visible = group.opacity > 0.001;
      if (group.root.visible !== visible) {
        hitsChanged = anchorsChanged = true;
        group.root.visible = visible;
      }
      if (!visible) continue;
      this.active = true;
      const viewChanged = group.viewRevision !== this.viewRevision;
      const previousMirror = group.mirror;
      if (viewChanged) {
        this.place(group, camera, facing);
        anchorsChanged = true;
      } else if (group.anchor.opacity !== group.opacity) {
        group.anchor = { ...group.anchor, opacity: group.opacity };
        anchorsChanged = true;
      }
      if (group.poseRevision !== this.poseRevision) hitsChanged = true;
      this.updateTiles(group, previousMirror !== group.mirror, viewChanged);
      this.updateMaterials(group);
    }
    if (hitsChanged) {
      this.hitMeshes.length = 0;
      for (const group of this.faces)
        if (group.root.visible)
          for (let i = 0; i < group.count; i++)
            this.hitMeshes.push(group.tiles[i].hit);
    }
    if (anchorsChanged) {
      this.anchors = {};
      for (const group of this.faces)
        if (group.root.visible) this.anchors[group.id] = group.anchor;
    }
    return { anchors: this.anchors, moving };
  }
  render(renderer: T.WebGLRenderer, camera: T.Camera) {
    if (!this.active) return;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      renderer.render(this.scene, camera);
    } finally {
      renderer.autoClear = autoClear;
    }
  }
  dispose() {
    this.pickMaterial.dispose();
    this.projections.dispose();
    for (const group of this.faces)
      group.materials.forEach((material) => material.dispose());
  }
}
