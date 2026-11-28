import {
  Box3,
  BufferGeometry,
  Group,
  Mesh,
  Quaternion,
  Vector3,
  MathUtils,
} from 'three';
import type { buildPuzzle } from './geometry';
import type { Session } from './session';

type Model = ReturnType<typeof buildPuzzle>;

function boundsGroup(
  root: Group,
  shapes: Map<BufferGeometry, { center: Vector3; half: Vector3 }>,
) {
  const meshes: { mesh: Mesh; center: Vector3; half: Vector3 }[] = [];
  root.traverse((object) => {
    if (!(object instanceof Mesh) || object.userData.ignoreBounds) return;
    const geometry = object.geometry;
    let shape = shapes.get(geometry);
    if (!shape) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      shape = {
        center: box.getCenter(new Vector3()),
        half: box.getSize(new Vector3()).multiplyScalar(0.5),
      };
      shapes.set(geometry, shape);
    }
    meshes.push({ mesh: object, ...shape });
  });
  return { root, meshes, box: new Box3(), dirty: true };
}

function damp(value: number, goal: number, rate: number, dt: number) {
  const next = MathUtils.damp(value, goal, rate, dt);
  return Math.abs(next - goal) < 1e-6 ? goal : next;
}

export function createPuzzleLayout(
  session: Session,
  model: Model,
  onShapeChanged: () => void,
) {
  const homes = session.def.pieces.map((piece) => new Vector3(...piece.home));
  const radials = homes.map((home) => home.clone().normalize());
  const poses = homes.map(() => new Quaternion());
  const shapes = new Map<BufferGeometry, { center: Vector3; half: Vector3 }>();
  const pieces = model.models.map((piece) => boundsGroup(piece.root, shapes));
  const core = boundsGroup(model.core, shapes);
  const groups = [...pieces, core];
  const box = new Box3(),
    center = new Vector3(),
    extent = new Vector3(),
    corner = new Vector3();
  let dirty = true;
  let previous: typeof session.state | undefined,
    wasMoving = false;
  let { explode, gap, size, internal, stickerOffset } = session.state.settings;
  let magnetWeight = Number(session.state.settings.showMagnets);

  function update(now: number, dt: number) {
    const state = session.state,
      settings = state.settings;
    const oldSeparation = explode * 0.7 + gap * 1.5;
    const oldInner = Math.max(0, explode - 1) * internal;
    const oldSize = size,
      oldOffset = stickerOffset,
      oldMagnets = magnetWeight;
    explode = damp(explode, settings.explode, 10, dt);
    gap = damp(gap, settings.gap, 10, dt);
    size = damp(size, settings.size, 10, dt);
    internal = damp(internal, settings.internal, 10, dt);
    stickerOffset = damp(stickerOffset, settings.stickerOffset, 10, dt);
    magnetWeight = damp(magnetWeight, Number(settings.showMagnets), 12, dt);
    const separation = explode * 0.7 + gap * 1.5;
    const inner = Math.max(0, explode - 1) * internal;
    const rootsChanged =
      !previous || oldSeparation !== separation || oldSize !== size;
    const innerChanged = !previous || oldInner !== inner;
    const capsChanged = !previous || oldOffset !== stickerOffset;
    const magnetsChanged = !previous || oldMagnets !== magnetWeight;
    const partsChanged = innerChanged || capsChanged || magnetsChanged;
    const moving = session.motion.moving;
    const posesChanged =
      !previous ||
      state.puzzle !== previous.puzzle ||
      state.motionVersion !== previous.motionVersion ||
      moving ||
      wasMoving;
    if (posesChanged) session.motion.writePoses(poses, now);
    let changed = false;
    if (partsChanged || rootsChanged || posesChanged) {
      model.models.forEach((piece, i) => {
        const rootChanged =
          rootsChanged ||
          (posesChanged && !piece.root.quaternion.equals(poses[i]));
        if (!rootChanged && !partsChanged) return;
        pieces[i].dirty = true;
        changed = true;
        if (rootChanged) {
          piece.root.quaternion.copy(poses[i]);
          piece.root.position
            .copy(homes[i])
            .addScaledVector(radials[i], separation)
            .applyQuaternion(poses[i]);
          piece.root.scale.setScalar(size);
          piece.root.updateMatrix();
        }
        if (partsChanged) {
          for (const part of piece.parts) {
            const reposition = innerChanged || (part.cap && capsChanged);
            const rescale = part.magnet && magnetsChanged;
            if (!reposition && !rescale) continue;
            if (reposition) {
              part.object.position
                .copy(part.base)
                .addScaledVector(
                  part.direction,
                  inner * part.spread + (part.cap ? stickerOffset : 0),
                );
            }
            if (rescale) {
              part.object.scale.setScalar(magnetWeight);
              part.object.visible = magnetWeight > 0.001;
            }
            part.object.updateMatrix();
          }
        }
      });
    }
    if (innerChanged) {
      core.dirty = true;
      model.core.scale.setScalar(1 + inner * 0.18);
      model.core.updateMatrix();
    }
    if (changed) {
      dirty = true;
      onShapeChanged();
    }
    let roughness = 0;
    for (const material of model.capMaterials.values()) {
      roughness = material.roughness = damp(
        material.roughness,
        settings.roughness,
        10,
        dt,
      );
      material.clearcoatRoughness = 0.07 + roughness * 0.25;
    }
    previous = state;
    wasMoving = moving;
    return (
      Math.abs(explode - settings.explode) +
        Math.abs(gap - settings.gap) +
        Math.abs(size - settings.size) +
        Math.abs(internal - settings.internal) +
        Math.abs(stickerOffset - settings.stickerOffset) +
        Math.abs(magnetWeight - Number(settings.showMagnets)) +
        Math.abs(roughness - settings.roughness) >
      0.0001
    );
  }

  function bounds() {
    if (!dirty) return box;
    box.makeEmpty();
    for (const group of groups) {
      if (group.dirty) {
        group.root.updateMatrixWorld();
        group.box.makeEmpty();
        for (const { mesh, center: local, half } of group.meshes) {
          center.copy(local).applyMatrix4(mesh.matrixWorld);
          // The support of a transformed box on each world axis is |M| times its half-size.
          const m = mesh.matrixWorld.elements;
          extent.set(
            Math.abs(m[0]) * half.x +
              Math.abs(m[4]) * half.y +
              Math.abs(m[8]) * half.z,
            Math.abs(m[1]) * half.x +
              Math.abs(m[5]) * half.y +
              Math.abs(m[9]) * half.z,
            Math.abs(m[2]) * half.x +
              Math.abs(m[6]) * half.y +
              Math.abs(m[10]) * half.z,
          );
          group.box.expandByPoint(corner.subVectors(center, extent));
          group.box.expandByPoint(corner.addVectors(center, extent));
        }
        group.dirty = false;
      }
      box.union(group.box);
    }
    dirty = false;
    return box;
  }
  return {
    update,
    bounds,
    fitChanging: () =>
      Math.abs(explode - session.state.settings.explode) +
        Math.abs(internal - session.state.settings.internal) >
      0.001,
  };
}
