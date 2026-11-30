import * as T from 'three';

function hasSolidAlpha(material: T.Material) {
  return material instanceof T.MeshStandardMaterial &&
    !material.transparent && material.blending === T.NormalBlending &&
    material.opacity === 1 && !material.vertexColors && !material.alphaMap &&
    (!material.map || material.map.userData.opaque === true);
}

/** Fade only the mechanics; cap materials and auxiliary views are untouched. */
export class MinimalRenderer {
  /** A cached shadow map needs refreshing when mechanical parts start or stop casting. */
  changed = false;
  private weight = 1;
  private materials = new Map<
    T.Material,
    {
      opacity: number;
      lastOpacity: number;
      transparent: boolean;
      solidAlpha: boolean;
      visible: boolean;
      depthWrite: boolean;
    }
  >();
  private casters = new Set<T.Mesh>();

  constructor(roots: T.Object3D[], caps: Iterable<T.Mesh>) {
    const keep = new Set(caps);
    const capMaterials = new Set(
      [...keep].flatMap((mesh) =>
        Array.isArray(mesh.material) ? mesh.material : [mesh.material],
      ),
    );
    roots.forEach((root) =>
      root.traverse((object) => {
        // The draw batches share source materials and rebuild shadows from each source's castShadow.
        if (
          !(object instanceof T.Mesh) || object instanceof T.InstancedMesh ||
          object instanceof T.BatchedMesh || keep.has(object) || object.userData.selectionOutline
        ) return;
        if (object.castShadow) this.casters.add(object);
        for (const material of Array.isArray(object.material)
          ? object.material
          : [object.material]) {
          if (capMaterials.has(material) || this.materials.has(material))
            continue;
          // Both passes can use Three's opacity uniform. The solid pass still
          // writes depth, draws with opaque objects and has blending disabled.
          const solidAlpha = hasSolidAlpha(material);
          if (solidAlpha) material.blending = T.NoBlending;
          this.materials.set(material, {
            opacity: material.opacity,
            lastOpacity: material.opacity,
            transparent: material.transparent,
            solidAlpha,
            visible: material.visible,
            depthWrite: material.depthWrite,
          });
        }
      }),
    );
  }

  update(minimal: boolean, dt: number) {
    const goal = minimal ? 0 : 1;
    const previous = this.weight;
    this.weight = T.MathUtils.damp(this.weight, goal, 18, dt);
    if (Math.abs(this.weight - goal) < 0.002) this.weight = goal;
    this.changed = (previous === 1) !== (this.weight === 1);
    if (previous === this.weight) return false;
    for (const [material, original] of this.materials) {
      // Contact shadows can change their base opacity during an explosion.
      if (material.opacity !== original.lastOpacity)
        original.opacity = material.opacity;
      const transparent = this.weight < 1 || original.transparent;
      if (material.transparent !== transparent) {
        if (original.solidAlpha)
          material.blending = transparent ? T.NormalBlending : T.NoBlending;
        material.transparent = transparent;
        material.needsUpdate = true;
      }
      material.opacity = original.opacity * this.weight;
      original.lastOpacity = material.opacity;
      material.visible = original.visible && this.weight > 0;
      material.depthWrite = original.depthWrite && this.weight === 1;
    }
    if (this.changed)
      for (const mesh of this.casters) mesh.castShadow = this.weight === 1;
    return this.weight !== goal;
  }
}
