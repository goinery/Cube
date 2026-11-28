import { MathUtils } from 'three';
import type { Definition,TileDefinition,V2 } from './types';
export interface ImageTransform {
  scale: number;
  rotation: number;
  x: number;
  y: number;
  fit: 'fill' | 'fit' | 'crop';
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
}
export interface Photo extends ImageTransform {
  id: string;
  image: string;
  members: string[];
  face: string;
  frame?: { x: number; y: number; w: number; h: number };
}
export interface TileArt {
  color: string;
  rotation: number;
  photo?: string;
}
export interface Appearance {
  tiles: Record<string, TileArt>;
  photos: Record<string, Photo>;
}
export function faceArtChanged(
  tiles: TileDefinition[],
  before: Appearance | undefined,
  after: Appearance,
) {
  if (!before) return true;
  return tiles.some(({ id }) => {
    const previous = before.tiles[id], next = after.tiles[id];
    if (previous.color !== next.color || previous.photo !== next.photo) return true;
    return next.photo && (
      previous.rotation !== next.rotation || before.photos[next.photo] !== after.photos[next.photo]
    );
  });
}
export const defaultTransform = (): ImageTransform => ({
  scale: 1,
  rotation: 0,
  x: 0,
  y: 0,
  fit: 'fill',
  cropX: 0,
  cropY: 0,
  cropW: 1,
  cropH: 1,
});
export const defaultAppearance = (def: Definition): Appearance => ({
  tiles: Object.fromEntries(
    def.tiles.map((t) => [
      t.id,
      { color: def.faces.find((f) => f.id === t.face)!.color, rotation: 0 },
    ]),
  ),
  photos: {},
});
const cache = new Map<string, Promise<HTMLImageElement>>();
export function imageFor(source: string) {
  if (!cache.has(source)) {
    const image = new Image();
    image.src = source;
    cache.set(
      source,
      image
        .decode()
        .then(() => image)
        .catch((e) => {
          cache.delete(source);
          throw e;
        }),
    );
    if (cache.size > 36) cache.delete(cache.keys().next().value!);
  }
  return cache.get(source)!;
}
export function bounds(points: V2[]) {
  let x = Infinity, y = Infinity, right = -Infinity, top = -Infinity;
  for (const [px, py] of points) {
    x = Math.min(x, px);
    y = Math.min(y, py);
    right = Math.max(right, px);
    top = Math.max(top, py);
  }
  return { x, y, w: right - x, h: top - y };
}
export function path(ctx: CanvasRenderingContext2D, points: V2[]) {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}
export function drawPhoto(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  photo: ImageTransform,
  rect: ReturnType<typeof bounds>,
) {
  const sw = photo.cropW * image.width,
    sh = photo.cropH * image.height;
  const factor =
    (photo.fit === 'fit'
      ? Math.min(rect.w / sw, rect.h / sh)
      : Math.max(rect.w / sw, rect.h / sh)) * photo.scale;
  ctx.translate(
    rect.x + rect.w / 2 + photo.x * rect.w,
    rect.y + rect.h / 2 - photo.y * rect.h,
  );
  ctx.rotate((-photo.rotation * Math.PI) / 180);
  ctx.scale(1, -1);
  ctx.drawImage(
    image,
    photo.cropX * image.width,
    photo.cropY * image.height,
    sw,
    sh,
    (-sw * factor) / 2,
    (-sh * factor) / 2,
    sw * factor,
    sh * factor,
  );
}
export async function paintFace(
  canvas: HTMLCanvasElement,
  def: Definition,
  faceId: string,
  appearance: Appearance,
  selected: string[] = [],
  resolution = 720,
) {
  const face = def.faces.find((f) => f.id === faceId)!,
    rect = bounds(face.outline),
    tiles = def.tiles.filter((t) => t.face === faceId);
  const images = new Map<string, { image: HTMLImageElement; frame: ReturnType<typeof bounds> }>();
  await Promise.all(
    Object.values(appearance.photos)
      .filter((p) => p.face === faceId)
      .map(async (p) => images.set(p.id, { image: await imageFor(p.image), frame: photoBounds(def, p) })),
  );
  canvas.width = resolution;
  canvas.height = Math.round((resolution * rect.h) / rect.w);
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(
    resolution / rect.w,
    0,
    0,
    -resolution / rect.w,
    (-rect.x * resolution) / rect.w,
    ((rect.y + rect.h) * resolution) / rect.w,
  );
  path(ctx, face.outline);
  ctx.fillStyle = '#121212';
  ctx.fill();
  for (const tile of tiles) {
    const art = appearance.tiles[tile.id];
    ctx.save();
    path(ctx, tile.outline);
    ctx.clip();
    ctx.fillStyle = art.color;
    ctx.fill();
    const photo = art.photo ? appearance.photos[art.photo] : undefined;
    const source = photo && images.get(photo.id);
    if (photo && source) {
      ctx.translate(...tile.center);
      ctx.rotate((-art.rotation * Math.PI) / 180);
      ctx.translate(-tile.center[0], -tile.center[1]);
      drawPhoto(ctx, source.image, photo, source.frame);
    }
    ctx.restore();
    if (selected.includes(tile.id)) {
      path(ctx, tile.outline);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = (rect.w / resolution) * 2;
      ctx.setLineDash([rect.w * 0.02, rect.w * 0.01]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
export function photoBounds(def: Definition, photo: Photo) {
  return (
    photo.frame ??
    bounds(
      def.tiles
        .filter((t) => photo.members.includes(t.id))
        .flatMap((t) => t.outline),
    )
  );
}
export function separatePhoto(
  def: Definition,
  appearance: Appearance,
  id: string,
) {
  const photo = appearance.photos[id];
  if (!photo) return appearance;
  const tiles = { ...appearance.tiles }, photos = { ...appearance.photos };
  const frame = photoBounds(def, photo);
  delete photos[id];
  for (const member of photo.members) {
    const key = MathUtils.generateUUID();
    photos[key] = { ...photo, id: key, members: [member], frame };
    tiles[member] = { ...tiles[member], photo: key };
  }
  return { tiles, photos };
}
function detachPhotos(appearance: Appearance, ids: readonly string[]) {
  const photos = { ...appearance.photos };
  const selected = new Set(ids);
  const affected = new Set(ids.map((id) => appearance.tiles[id].photo));
  for (const id of affected) {
    if (!id) continue;
    const photo = photos[id];
    const members = photo.members.filter((member) => !selected.has(member));
    if (members.length) photos[id] = { ...photo, members };
    else delete photos[id];
  }
  return photos;
}
export function removeTileArt(
  def: Definition,
  appearance: Appearance,
  ids: string[],
  reset: boolean,
): Appearance {
  const tiles = { ...appearance.tiles };
  const selected = new Set(ids);
  for (const { id, face } of def.tiles) {
    if (!selected.has(id)) continue;
    if (reset) {
      tiles[id] = { color: def.faces.find((f) => f.id === face)!.color, rotation: 0 };
    } else {
      tiles[id] = { ...tiles[id] };
      delete tiles[id].photo;
    }
  }
  return { tiles, photos: detachPhotos(appearance, ids) };
}
export function applyPhoto(appearance: Appearance, photo: Photo): Appearance {
  const tiles = { ...appearance.tiles }, photos = detachPhotos(appearance, photo.members);
  photos[photo.id] = photo;
  for (const id of photo.members) tiles[id] = { ...tiles[id], photo: photo.id };
  return { tiles, photos };
}
export { importImage } from '@/lib/workspace/images';
export function hitTile(
  def: Definition,
  faceId: string,
  x: number,
  y: number,
): TileDefinition | undefined {
  return def.tiles.find(
    (tile) => tile.face === faceId && inside(tile.outline, x, y),
  );
}
function inside(points: V2[], x: number, y: number) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j];
    if (
      a[1] > y !== b[1] > y &&
      x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]
    )
      hit = !hit;
  }
  return hit;
}
