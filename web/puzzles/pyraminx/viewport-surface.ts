import { tx } from '@/lib/i18n';
import * as T from 'three';
import { createSelectionOutlines } from '@/lib/rendering/selection';
import { paintPhoto } from './appearance';
import { normals,vertices,type createModel } from './geometry';
import { FACE_NAMES,FACE_VERTICES,TILES } from './model';
import { FACE_BASES } from './projection';
import { getState,notify,type Photo,type State } from './store';
export function createPyraminxSurface(
  model: ReturnType<typeof createModel>,
  maps: HTMLCanvasElement,
  invalidate: () => void,
  isDisposed: () => boolean,
  invalidateProjectionTiles: () => void,
) {
  const selection = createSelectionOutlines(model.tiles);
  let mapsDirty = true;
  const invalidateMaps = () => { mapsDirty = true; };
  const textures = new Map<
      number,
      {
        src: string;
        texture: T.CanvasTexture;
        image: HTMLImageElement;
        photo: Photo;
      }
    >(),
    pendingPhotos = new Map<number, { src: string }>();
  function updateAppearance(s: State) {
    invalidateMaps();
    invalidateProjectionTiles();
    selection.update(s.selected);
    for (const tile of TILES) {
      const mesh = model.tiles.get(tile.id)!,
        photo = s.photos[tile.face];
      mesh.material.roughness = s.settings.roughness;
      mesh.material.color.set(photo ? '#ffffff' : s.colors[tile.id]);
      const entry = textures.get(tile.face);
      const map = photo && entry?.src === photo.src ? entry.texture : null;
      if (mesh.material.map !== map) {
        mesh.material.map = map;
        mesh.material.needsUpdate = true;
      }
    }
    for (let face = 0; face < 4; face++) {
      const photo = s.photos[face],
        old = textures.get(face);
      if (pendingPhotos.get(face)?.src !== photo?.src) pendingPhotos.delete(face);
      if (!photo) {
        if (old) {
          old.texture.dispose();
          textures.delete(face);
        }
        continue;
      }
      if (old?.src === photo.src) {
        if (old.photo !== photo) {
          paintPhoto(old.texture.image, old.image, photo);
          old.texture.needsUpdate = true;
          old.photo = photo;
        }
        continue;
      }
      if (pendingPhotos.has(face)) continue;
      const request = { src: photo.src };
      pendingPhotos.set(face, request);
      const img = new Image();
      img.src = photo.src;
      void img
        .decode()
        .then(() => {
          if (isDisposed() || pendingPhotos.get(face) !== request) return;
          const currentPhoto = getState().photos[face];
          const c = document.createElement('canvas');
          paintPhoto(c, img, currentPhoto);
          const texture = new T.CanvasTexture(c);
          texture.colorSpace = T.SRGBColorSpace;
          texture.anisotropy = 4;
          textures.get(face)?.texture.dispose();
          textures.set(face, {
            src: photo.src,
            texture,
            image: img,
            photo: currentPhoto,
          });
          pendingPhotos.delete(face);
          updateAppearance(getState());
          invalidate();
        })
        .catch(() => {
          if (!isDisposed() && pendingPhotos.get(face) === request) {
            pendingPhotos.delete(face);
            notify(tx('legacy.m300'));
          }
        });
    }
  }
  const faceBases = FACE_BASES;
  const faces = [0, 1, 2, 3];
  const edgeLength = vertices[0].distanceTo(vertices[1]);
  const faceNormal = new T.Vector3(), vertex = new T.Vector3();
  const anchors = [new T.Vector2(), new T.Vector2(), new T.Vector2()];
  const uvAnchors = anchors.map(() => new T.Vector2());
  const netPlacement = faces.map((face) => {
    if (face === 0) return { x: 0, y: 0, angle: 0 };
    const shared = FACE_VERTICES[0].filter((v) => v !== face);
    const project = (f: number, v: number) => {
      const basis = faceBases[f], point = vertices[v].clone().sub(basis.center);
      return new T.Vector2(point.dot(basis.x), -point.dot(basis.y)).divideScalar(edgeLength);
    };
    const a = project(face, shared[0]), b = project(face, shared[1]);
    const toA = project(0, shared[0]), toB = project(0, shared[1]);
    const angle = Math.atan2(toB.y - toA.y, toB.x - toA.x) - Math.atan2(b.y - a.y, b.x - a.x);
    a.rotateAround(new T.Vector2(), angle);
    return { x: toA.x - a.x, y: toA.y - a.y, angle };
  });
  const ctx = maps.getContext('2d')!;
  function drawView(
    s: State,
    net: boolean,
    opacity: number,
    width: number,
    height: number,
  ) {
    if (opacity < 0.001) return;
    ctx.save();
    ctx.globalAlpha = opacity;
    const side = net
      ? Math.min(width * 0.4, height * 0.42, 280)
      : Math.min(width / Math.max(faces.length, 2) - 20, 120);
    const h = (side * Math.sqrt(3)) / 2;
    faces.forEach((face, index) => {
      let cx = 22 + side / 2 + index * (side + 14),
        cy = height - 112 - h / 2;
      let angle = 0;
      if (net) {
        const placement = netPlacement[face];
        cx = width / 2 + placement.x * side;
        cy = height / 2 - 8 + placement.y * side;
        angle = placement.angle;
      }
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      const { center, x, y } = faceBases[face],
        scale = side / edgeLength;
      ctx.beginPath();
      ctx.moveTo(0, (-h * 2) / 3);
      ctx.lineTo(-side / 2, h / 3);
      ctx.lineTo(side / 2, h / 3);
      ctx.closePath();
      ctx.fillStyle = '#161616d9';
      ctx.fill();
      ctx.strokeStyle = '#b4b4b440';
      ctx.stroke();
      for (const tile of TILES) {
        const mesh = model.tiles.get(tile.id)!;
        faceNormal.setFromMatrixColumn(mesh.matrixWorld, 2).normalize();
        if (faceNormal.dot(normals[face]) < 0.42) continue;
        const pos = mesh.geometry.getAttribute('position');
        const { start, count } = mesh.geometry.userData.mapRing;
        const perCorner = count / 3;
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          vertex.fromBufferAttribute(pos, start + i)
            .applyMatrix4(mesh.matrixWorld)
            .sub(center);
          const px = vertex.dot(x) * scale, py = -vertex.dot(y) * scale;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
          if (i % perCorner === 0) anchors[i / perCorner].set(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = s.colors[tile.id];
        ctx.fill();
        const photo = textures.get(tile.face);
        if (s.photos[tile.face] && photo && mesh.material.map) {
          const uv = mesh.geometry.getAttribute('uv'),
            map = mesh.material.map;
          map.updateMatrix();
          uvAnchors.forEach((p, i) => {
            const index = start + i * perCorner;
            p.set(uv.getX(index), uv.getY(index)).applyMatrix3(map.matrix);
            p.y = 1 - p.y;
            p.set(
              p.x * photo.texture.image.width,
              p.y * photo.texture.image.height,
            );
          });
          const [a, b, c] = uvAnchors;
          const det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y);
          if (Math.abs(det) > 0.001) {
            const [p, u, v] = anchors;
            u.sub(p);
            v.sub(p);
            const xx = (u.x * (c.y - a.y) - v.x * (b.y - a.y)) / det,
              xy = (v.x * (b.x - a.x) - u.x * (c.x - a.x)) / det;
            const yx = (u.y * (c.y - a.y) - v.y * (b.y - a.y)) / det,
              yy = (v.y * (b.x - a.x) - u.y * (c.x - a.x)) / det;
            ctx.save();
            ctx.clip();
            ctx.transform(
              xx,
              yx,
              xy,
              yy,
              p.x - xx * a.x - xy * a.y,
              p.y - yx * a.x - yy * a.y,
            );
            ctx.drawImage(photo.texture.image, 0, 0);
            ctx.restore();
          }
        }
        ctx.strokeStyle = '#181818';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
      if (!net) {
        ctx.fillStyle = '#b1b1b1';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(FACE_NAMES[face], cx, cy + h / 3 + 20);
      }
    });
    ctx.restore();
  }

  let previousSix = 0, previousNet = 0;
  function drawMaps(s: State, six: number, net: number, width: number, height: number) {
    const visible = six + net > 0;
    maps.style.display = visible ? 'block' : 'none';
    if (!visible) {
      mapsDirty = true;
      return;
    }
    const ratio = Math.min(devicePixelRatio, 2);
    const pixelsWide = Math.round(width * ratio), pixelsHigh = Math.round(height * ratio);
    if (maps.width !== pixelsWide || maps.height !== pixelsHigh) {
      maps.width = pixelsWide;
      maps.height = pixelsHigh;
      mapsDirty = true;
    }
    if (!mapsDirty && previousSix === six && previousNet === net) return;
    maps.style.width = `${width}px`;
    maps.style.height = `${height}px`;
    ctx.setTransform(maps.width / width, 0, 0, maps.height / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    drawView(s, false, six, width, height);
    drawView(s, true, net, width, height);
    previousSix = six;
    previousNet = net;
    mapsDirty = false;
  }
  return {
    updateAppearance,
    drawMaps,
    invalidateMaps,
    dispose() {
      selection.dispose();
      textures.forEach((entry) => entry.texture.dispose());
    },
  };
}
