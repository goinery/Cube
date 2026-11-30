import { PUZZLE_DEFAULTS } from '@/puzzles/config';
import * as T from 'three';
import { capGeometry, facePoint, shellGeometry } from './piece-geometry';
import { vec as v } from './math';
import type { Definition, TileDefinition } from './types';
export { capGeometry, facePoint } from './piece-geometry';

export function honeycombTexture(anisotropy: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 444;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#08090b';
  ctx.fillRect(0, 0, 384, 444);
  ctx.scale(1, 444 / (Math.sqrt(3) * 32 * 8));
  ctx.strokeStyle = '#f2f2ed';
  ctx.lineWidth = 1.5;
  for (let x = -2; x < 11; x++)
    for (let y = -2; y < 11; y++) {
      const cx = x * 48,
        cy = (y + (x % 2) / 2) * Math.sqrt(3) * 32;
      ctx.beginPath();
      for (let k = 0; k <= 6; k++) {
        const a = (k * Math.PI) / 3,
          px = cx + Math.cos(a) * 32,
          py = cy + Math.sin(a) * 32;
        if (k) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
      ctx.stroke();
    }
  const texture = new T.CanvasTexture(canvas);
  texture.userData.opaque = true;
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.anisotropy = Math.min(8, anisotropy);
  return texture;
}
export interface Part {
  object: T.Object3D;
  base: T.Vector3;
  direction: T.Vector3;
  spread: number;
  cap?: boolean;
  magnet?: boolean;
}
export interface PieceModel {
  root: T.Group;
  parts: Part[];
  shell: T.Mesh;
}
function retainingFoot(corner: boolean) {
  const shape = new T.Shape();
  if (corner) {
    const vertices = Array.from(
      { length: 3 },
      (_, i) =>
        new T.Vector2(
          Math.cos((i * Math.PI * 2) / 3 + Math.PI / 2) * 0.19,
          Math.sin((i * Math.PI * 2) / 3 + Math.PI / 2) * 0.19,
        ),
    );
    vertices.forEach((point, i) => {
      const previous = vertices[(i + 2) % 3],
        next = vertices[(i + 1) % 3],
        a = point.clone().lerp(previous, 0.16),
        b = point.clone().lerp(next, 0.16);
      if (i === 0) shape.moveTo(a.x, a.y);
      else shape.lineTo(a.x, a.y);
      shape.quadraticCurveTo(point.x, point.y, b.x, b.y);
    });
    shape.closePath();
  } else {
    shape.moveTo(-0.2, -0.08);
    shape.bezierCurveTo(-0.25, -0.02, -0.25, 0.07, -0.18, 0.09);
    shape.quadraticCurveTo(0, 0.02, 0.18, 0.09);
    shape.bezierCurveTo(0.25, 0.07, 0.25, -0.02, 0.2, -0.08);
    shape.quadraticCurveTo(0, -0.13, -0.2, -0.08);
    shape.closePath();
  }
  const bore = new T.Path();
  bore.absarc(0, 0, 0.055, 0, Math.PI * 2, true);
  shape.holes.push(bore);
  return new T.ExtrudeGeometry(shape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.012,
    bevelSegments: 3,
    curveSegments: 12,
    steps: 1,
  }).translate(0, 0, -0.0225);
}
function hollowNeck() {
  const shape = new T.Shape(),
    hole = new T.Path();
  shape.absarc(0, 0, 0.067, 0, Math.PI * 2, false);
  hole.absarc(0, 0, 0.037, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  return new T.ExtrudeGeometry(shape, {
    depth: 1,
    bevelEnabled: false,
    curveSegments: 16,
    steps: 1,
  })
    .translate(0, 0, -0.5)
    .rotateX(Math.PI / 2);
}
export function buildPuzzle(def: Definition, anisotropy: number) {
  const root = new T.Group(),
    models: PieceModel[] = [],
    caps = new Map<string, T.Mesh>(),
    capMaterials = new Map<string, T.MeshPhysicalMaterial>(),
    materials = new Set<T.Material>(),
    geometries = new Set<T.BufferGeometry>();
  const honeycomb = honeycombTexture(anisotropy);
  const capIndices = new Map<number, T.BufferAttribute>();
  const tilesByPiece = def.pieces.map((): TileDefinition[] => []);
  for (const tile of def.tiles) tilesByPiece[tile.piece].push(tile);
  const body = new T.MeshStandardMaterial({
    color: '#ffffff',
    map: honeycomb,
    roughness: 0.48,
    bumpMap: honeycomb,
    bumpScale: 0.0015,
  });
  const rail = new T.MeshPhysicalMaterial({
    color: '#e2e7de',
    roughness: 0.31,
    clearcoat: 0.12,
  });
  const metal = new T.MeshStandardMaterial({
    color: '#c0c6cf',
    metalness: 1,
    roughness: 0.24,
  });
  const dark = new T.MeshStandardMaterial({
    color: '#171b20',
    roughness: 0.42,
  });
  const accent = new T.MeshPhysicalMaterial({
    color: '#8fb9ce',
    roughness: 0.26,
    clearcoat: 0.3,
  });
  [body, rail, metal, dark, accent].forEach((m) => materials.add(m));
  const shared = <G extends T.BufferGeometry>(g: G) => {
    geometries.add(g);
    return g;
  };
  const shaft = shared(new T.CylinderGeometry(0.043, 0.043, 1, 16)),
    diskGeometry = shared(new T.CylinderGeometry(0.12, 0.15, 0.07, 24)),
    magnet = shared(new T.CylinderGeometry(0.073, 0.073, 0.038, 24)),
    seat = shared(new T.CylinderGeometry(0.093, 0.097, 0.046, 24)),
    foot = shared(new T.TorusGeometry(0.12, 0.035, 8, 24)),
    collar = shared(new T.TorusGeometry(0.083, 0.016, 7, 20));
  const cornerFoot = shared(retainingFoot(true)),
    edgeFoot = shared(retainingFoot(false)),
    neck = shared(hollowNeck());
  const core = new T.Group();
  root.add(core);
  core.add(new T.Mesh(shared(new T.SphereGeometry(0.29, 24, 16)), dark));
  const align = (object: T.Object3D, direction: T.Vector3) =>
    object.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), direction);
  for (const face of def.faces) {
    const axis = v(face.normal),
      rod = new T.Mesh(shaft, metal);
    rod.position.copy(axis).multiplyScalar(0.74);
    rod.scale.y = 0.91;
    align(rod, axis);
    core.add(rod);
    const disk = new T.Mesh(diskGeometry, accent);
    disk.position.copy(axis).multiplyScalar(1.16);
    align(disk, axis);
    core.add(disk);
    for (let k = 0; k < 6; k++) {
      const ring = new T.Mesh(collar, metal);
      ring.position.copy(axis).multiplyScalar(0.91 + k * 0.033);
      ring.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), axis);
      core.add(ring);
    }
  }
  for (const [index, piece] of def.pieces.entries()) {
    const group = new T.Group(),
      home = v(piece.home),
      radial = home.clone().normalize(),
      parts: Part[] = [];
    root.add(group);
    const part = (
      object: T.Object3D,
      position: T.Vector3,
      direction: T.Vector3,
      spread: number,
      extra: Partial<Part> = {},
    ) => {
      object.position.copy(position);
      group.add(object);
      parts.push({
        object,
        base: position.clone(),
        direction,
        spread,
        ...extra,
      });
      object.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
          o.userData.piece = index;
        }
      });
    };
    const tiles = tilesByPiece[index];
    const shell = new T.Mesh(shared(shellGeometry(def, index, tiles)), body);
    part(shell, new T.Vector3(), radial, 0.07);
    for (const tile of tiles) {
      const face = def.faces.find((f) => f.id === tile.face)!,
        normal = v(face.normal);
      let material = capMaterials.get(face.id);
      if (!material) {
        material = new T.MeshPhysicalMaterial({
        color: face.color,
        roughness: PUZZLE_DEFAULTS[def.id].settings.roughness,
        metalness: 0,
        clearcoat: 0.22,
        clearcoatRoughness: 0.13,
        ior: 1.48,
        vertexColors: true,
        });
        capMaterials.set(face.id, material);
        materials.add(material);
      }
      const mesh = new T.Mesh(shared(capGeometry(def, tile, capIndices)), material);
      mesh.userData.tile = tile.id;
      part(mesh, new T.Vector3(), normal, 0.31, { cap: true });
      caps.set(tile.id, mesh);
      const anchor = facePoint(face, tile.center, -0.12).sub(home);
      const housing = new T.Mesh(seat, dark);
      align(housing, normal);
      part(housing, anchor, normal, 0.12, { magnet: true });
      const magnetic = new T.Mesh(magnet, metal);
      align(magnetic, normal);
      part(
        magnetic,
        anchor.clone().addScaledVector(normal, 0.022),
        normal,
        0.16,
        { magnet: true },
      );
    }
    const inward = radial.clone().negate(),
      length = Math.max(
        0.18,
        home.length() - (def.id === 'megaminx' ? 0.83 : 0.64),
      );
    const stem = new T.Mesh(neck, rail);
    stem.scale.set(
      piece.kind === 'corner' ? 1.2 : 0.85,
      Math.min(length, 0.9),
      piece.kind === 'corner' ? 1.2 : 0.85,
    );
    align(stem, radial);
    part(stem, inward.clone().multiplyScalar(length * 0.42), inward, 0.16);
    const levels = def.order >= 4 && def.id !== 'megaminx' ? 2 : 1;
    for (let j = 0; j < levels; j++) {
      const guide = new T.Mesh(
        piece.kind === 'corner'
          ? cornerFoot
          : piece.kind === 'edge' || piece.kind === 'wing'
            ? edgeFoot
            : foot,
        rail,
      );
      guide.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), radial);
      guide.scale.set(
        piece.kind === 'corner' ? 1.25 : 1,
        piece.kind === 'wing' ? 1.2 : 1,
        1,
      );
      part(
        guide,
        inward.clone().multiplyScalar(Math.min(length, 0.9) - j * 0.16),
        inward,
        0.25 + j * 0.09,
      );
    }
    models.push({ root: group, parts, shell });
  }
  return {
    root,
    models,
    caps,
    capMaterials,
    core,
    dispose() {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      honeycomb.dispose();
    },
  };
}
