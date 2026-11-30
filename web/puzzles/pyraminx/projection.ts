import { tx } from '@/lib/i18n';
import { ProjectionGeometries } from '@/lib/rendering/projection-geometry';
import * as T from 'three';
import { FACE_NAMES,FACE_VERTICES } from './model';
import { normals,vertices } from './geometry';
import type { State } from './store';
export const FACE_BASES = FACE_VERTICES.map((ids, face) => {
  const normal = normals[face];
  const center = normal.clone().multiplyScalar(0.8);
  const y = vertices[ids[0]].clone().sub(center).normalize();
  const x = y.clone().cross(normal);
  const basis = new T.Matrix4().makeBasis(x, y, normal);
  return { center, x, y, basis, inverse: basis.clone().invert() };
});
export function projectionTransform(face: number, reverse = false) {
  return new T.Matrix4()
    .makeRotationY(reverse ? Math.PI : 0)
    .multiply(new T.Matrix4().makeTranslation(0, 0, -0.8))
    .multiply(FACE_BASES[face].inverse);
}
export function facesProjection(world: T.Matrix4, face: number) {
  return tileNormal.setFromMatrixColumn(world, 2).normalize().dot(normals[face]) > 0.001;
}
const tileNormal = new T.Vector3();
type SourceTiles = Map<
  string,
  T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>
>;
type ProjectedTile = ReturnType<ProjectionGeometries['createMesh']>;
export function createHiddenProjections(
  sources: SourceTiles,
  onFace: (face: number) => void,
) {
  const scene = new T.Scene(),
    hits: T.Mesh[] = [];
  scene.matrixWorldAutoUpdate = false;
  const placeholder = new T.MeshBasicMaterial({
    transparent: true, opacity: 0, depthWrite: false,
  });
  const materials = [placeholder];
  const projections = new ProjectionGeometries();
  const labels = document.createElement('div');
  labels.className = 'projection-labels';
  const faces = normals.map((_, face) => {
    const group = new T.Group();
    group.visible = false;
    scene.add(group);
    const label = document.createElement('button');
    label.className = 'projection-label';
    label.addEventListener('click', () => onFace(face));
    labels.append(label);
    // Stable object IDs preserve Three's transparent sort order for equal depths.
    const tiles = Array.from(sources.values(), (source) => {
      const tile = projections.createMesh(source.geometry, placeholder);
      tile.matrixAutoUpdate = false;
      tile.visible = false;
      tile.userData = { ...source.userData, mapping: true };
      group.add(tile);
      hits.push(tile);
      return { source, tile };
    });
    return {
      group, tiles, label, transform: projectionTransform(face), face,
      visibleTiles: [] as ProjectedTile[],
      opacity: 0, tileOpacity: -1, tilesDirty: true, initialized: false,
    };
  });
  function invalidateTiles() {
    for (const face of faces) face.tilesDirty = true;
  }
  function localize() {
    labels.setAttribute('aria-label', tx('legacy.m498'));
    faces.forEach(({ label }, index) => {
      label.textContent = `${FACE_NAMES[index]} ↗`;
      label.setAttribute('aria-label', tx('legacy.m499', { p0: FACE_NAMES[index] }));
    });
  }
  const emission = new T.Color();
  function syncTiles(entry: (typeof faces)[number], opacity: number, groupMoved: boolean) {
    const dirty = entry.tilesDirty;
    if (dirty) {
      entry.visibleTiles.length = 0;
      for (const { source, tile } of entry.tiles) {
        tile.visible = facesProjection(source.matrixWorld, entry.face);
        if (!tile.visible) {
          if (tile.parent) entry.group.remove(tile);
          continue;
        }
        if (!tile.parent) entry.group.add(tile);
        if (tile.material === placeholder) {
          tile.material = placeholder.clone();
          materials.push(tile.material);
        }
        const material = tile.material;
        if (material.map !== source.material.map) {
          material.map = source.material.map;
          material.needsUpdate = true;
        }
        material.color.copy(source.material.color).add(
          emission.copy(source.material.emissive).multiplyScalar(source.material.emissiveIntensity),
        );
        tile.matrix.multiplyMatrices(entry.transform, source.matrixWorld);
        entry.visibleTiles.push(tile);
      }
      entry.tilesDirty = false;
    }
    if (dirty || groupMoved || opacity !== entry.tileOpacity) {
      for (const tile of entry.visibleTiles) {
        tile.material.opacity = opacity;
        if (dirty || groupMoved)
          tile.matrixWorld.multiplyMatrices(entry.group.matrixWorld, tile.matrix);
      }
      entry.tileOpacity = opacity;
    }
  }
  const direction = new T.Vector3(), center = new T.Vector3(), point = new T.Vector3();
  const adjusted = new T.Vector3(), position = new T.Vector3();
  const orientation = new T.Quaternion(), adjustment = new T.Quaternion();
  const previousView = new T.Matrix4(), previousProjection = new T.Matrix4(), previousTarget = new T.Vector3();
  let settled = false, lastVisibility = -1, lastRadius = -1, lastInteractive = false;
  function update(
    s: State,
    camera: T.PerspectiveCamera,
    target: T.Vector3,
    visibility = s.view === 'hidden' && !s.presentation ? 1 : 0,
    dt = 1 / 60,
  ) {
    const hidden = visibility <= 0;
    if (labels.hidden !== hidden) {
      labels.hidden = hidden;
      labels.style.display = hidden ? 'none' : '';
    }
    if (hidden) {
      settled = false;
      faces.forEach(({ group }) => {
        group.visible = false;
      });
      return false;
    }
    let moving = false;
    const radius =
      2.4 +
      s.settings.explode * 1.18 +
      Math.max(0, s.settings.explode - 1) *
        (0.35 + s.settings.internal * 0.51) +
      s.settings.stickerOffset;
    const interactive = s.view === 'hidden' && !s.presentation;
    if (settled && visibility === lastVisibility && radius === lastRadius &&
      interactive === lastInteractive && previousTarget.equals(target) &&
      previousView.equals(camera.matrixWorld) && previousProjection.equals(camera.projectionMatrix)) {
      for (const entry of faces)
        if (entry.group.visible && entry.tilesDirty) syncTiles(entry, entry.tileOpacity, false);
      return false;
    }
    previousTarget.copy(target);
    previousView.copy(camera.matrixWorld);
    previousProjection.copy(camera.projectionMatrix);
    lastRadius = radius;
    lastVisibility = visibility;
    lastInteractive = interactive;
    direction.copy(camera.position).sub(target).normalize();
    center.set(0, 0, 0).project(camera);
    const behind = point.copy(target)
      .addScaledVector(direction, -(radius * 2 + 2.4))
      .project(camera).z;
    for (let face = 0; face < faces.length; face++) {
      const entry = faces[face],
        { group, label } = entry,
        normal = normals[face];
      const facing = normal.dot(direction);
      const opacity = 1 - T.MathUtils.smoothstep(facing, -0.08, 0.16);
      entry.opacity = T.MathUtils.damp(entry.opacity, opacity, 12, dt);
      if (Math.abs(entry.opacity - opacity) < 0.001) entry.opacity = opacity;
      moving ||= entry.opacity !== opacity;
      group.visible = entry.opacity * visibility > 0.001;
      label.hidden = !group.visible;
      label.style.display = group.visible ? '' : 'none';
      label.style.opacity = String(entry.opacity * visibility);
      label.style.pointerEvents =
        interactive &&
        entry.opacity * visibility > 0.5
          ? 'auto'
          : 'none';
      if (!group.visible) continue;
      const raw = point.copy(normal)
        .multiplyScalar(radius + 1.8)
        .project(camera);
      let dx = raw.x - center.x,
        dy = raw.y - center.y;
      if (Math.hypot(dx, dy) < 0.07) {
        const angle = -Math.PI / 2 + (face * Math.PI * 2) / 3;
        dx = Math.cos(angle);
        dy = Math.sin(angle);
      }
      const length = Math.hypot(dx, dy);
      position.set(
        T.MathUtils.clamp(center.x + (dx / length) * 0.76, -0.8, 0.8),
        T.MathUtils.clamp(center.y + (dy / length) * 0.64, -0.68, 0.62),
        behind,
      ).unproject(camera);
      const blend = entry.initialized ? 1 - Math.exp(-dt * 12) : 1;
      group.position.lerp(position, blend);
      if (group.position.distanceTo(position) < 0.001)
        group.position.copy(position);
      else moving = true;
      adjusted.copy(normal);
      // Keep the auxiliary face on the same side throughout its fade, avoiding
      // a mirrored jump as the physical face crosses the camera's horizon.
      if (facing > -0.3)
        adjusted.addScaledVector(direction, -0.3 - facing).normalize();
      orientation
        .setFromRotationMatrix(FACE_BASES[face].basis)
        .premultiply(adjustment.setFromUnitVectors(normal, adjusted));
      group.quaternion.slerp(orientation, blend);
      if (group.quaternion.angleTo(orientation) < 0.001)
        group.quaternion.copy(orientation);
      else moving = true;
      const viewHeight =
        2 *
        camera.position.distanceTo(position) *
        Math.tan(T.MathUtils.degToRad(camera.fov / 2));
      const scale =
        Math.min(viewHeight * 0.21, viewHeight * camera.aspect * 0.23) /
        (radius * 2);
      const currentScale = T.MathUtils.lerp(group.scale.x, scale, blend);
      group.scale.setScalar(
        Math.abs(currentScale - scale) < 0.00001 ? scale : currentScale,
      );
      moving ||= group.scale.x !== scale;
      entry.initialized = true;
      group.updateMatrix();
      // The overlay scene has an identity transform. Update only the tiles it draws or picks.
      const groupMoved = !group.matrix.equals(group.matrixWorld);
      if (groupMoved) group.matrixWorld.copy(group.matrix);
      syncTiles(entry, 0.92 * entry.opacity * visibility, groupMoved);
      const top = point.set(0, radius + 0.2, 0)
        .applyMatrix4(group.matrixWorld)
        .project(camera);
      label.style.left = `${T.MathUtils.clamp((top.x + 1) * 50, 7, 93)}%`;
      label.style.top = `${T.MathUtils.clamp((1 - top.y) * 50, 9, 91)}%`;
    }
    settled = !moving;
    return moving;
  }
  function dispose() {
    labels.remove();
    materials.forEach((material) => material.dispose());
    projections.dispose();
    // Geometry and image textures are shared with the physical model.
    scene.clear();
  }
  return { scene, hits, labels, update, localize, invalidateTiles, dispose };
}
