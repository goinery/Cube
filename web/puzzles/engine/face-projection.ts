import { Quaternion, Vector3 } from 'three';
import { createFrameLoop } from '@/lib/rendering/frame-loop';
import { bounds, faceArtChanged, paintFace, type Appearance } from './appearance';
import type { Session } from './session';
import type { V2 } from './types';

function polygon(points: V2[]) {
  const outline = new Path2D();
  points.forEach(([x, y], i) =>
    i ? outline.lineTo(x, y) : outline.moveTo(x, y),
  );
  outline.closePath();
  return outline;
}

export function createFaceProjection(
  session: Session,
  canvases: ReadonlyMap<string, HTMLCanvasElement>,
) {
  const { def } = session;
  const faces = def.faces.map((face) => ({
    id: face.id,
    tiles: def.tiles.filter((tile) => tile.face === face.id),
    box: bounds(face.outline),
    outline: polygon(face.outline),
    normal: new Vector3(...face.normal),
    right: new Vector3(...face.right),
    up: new Vector3(...face.up),
    center: new Vector3(...face.center),
  }));
  const facesById = new Map(faces.map((face) => [face.id, face]));
  const pieces = def.pieces.map((piece) => {
    const home = new Vector3(...piece.home);
    return {
      home,
      radial: home.clone().normalize(),
      translation: new Vector3(),
    };
  });
  const poses = pieces.map(() => new Quaternion());
  const tiles = def.tiles.map((tile) => ({
    id: tile.id,
    piece: tile.piece,
    face: facesById.get(tile.face)!,
    outline: polygon(tile.outline),
    normal: new Vector3(),
    center: new Vector3(),
    right: new Vector3(),
    up: new Vector3(),
  }));
  const views = faces.map((face) => {
    const canvas = canvases.get(face.id)!;
    canvas.width = 400;
    canvas.height = Math.round((400 * face.box.h) / face.box.w);
    return {
      face,
      canvas,
      ctx: canvas.getContext('2d')!,
      visible: [] as typeof tiles,
    };
  });
  type View = (typeof views)[number];
  type Tile = (typeof tiles)[number];

  const sources = new Map<string, HTMLCanvasElement>();
  let paintedAppearance: Appearance | undefined;
  let previous = session.state;
  let generation = 0;
  const loop = createFrameLoop(draw, { measureFps: false });
  const threshold = def.id === 'megaminx' ? 1 / Math.sqrt(5) + 0.001 : 0.16;

  async function updateSources() {
    const request = ++generation;
    const appearance = session.state.appearance;
    const changed = faces.filter((face) => faceArtChanged(face.tiles, paintedAppearance, appearance));
    const next = await Promise.all(
      changed.map(async (face) => {
        const canvas = document.createElement('canvas');
        await paintFace(canvas, def, face.id, appearance, [], 512);
        return [face.id, canvas] as const;
      }),
    );
    if (request === generation) {
      for (const [id, canvas] of next) sources.set(id, canvas);
      paintedAppearance = appearance;
      loop.invalidate();
    }
  }
  function transformTile({ face, ctx }: View, tile: Tile) {
    ctx.transform(
      tile.right.dot(face.right),
      tile.right.dot(face.up),
      tile.up.dot(face.right),
      tile.up.dot(face.up),
      tile.center.dot(face.right),
      tile.center.dot(face.up),
    );
  }
  function draw(now: number) {
    if (!sources.size) return false;
    const { settings, selected } = session.state;
    const separation = settings.explode * 0.7 + settings.gap * 1.5;
    const offset =
      Math.max(0, settings.explode - 1) * settings.internal * 0.31 +
      settings.stickerOffset;
    session.motion.writePoses(poses, now);
    pieces.forEach(({ home, radial, translation }, i) =>
      translation
        .copy(home)
        .multiplyScalar(1 - settings.size)
        .addScaledVector(radial, separation)
        .applyQuaternion(poses[i]),
    );
    for (const tile of tiles) {
      const i = tile.piece,
        pose = poses[i];
      tile.normal.copy(tile.face.normal).applyQuaternion(pose);
      tile.center
        .copy(tile.face.center)
        .multiplyScalar(settings.size)
        .applyQuaternion(pose)
        .add(pieces[i].translation)
        .addScaledVector(tile.normal, offset);
      tile.right
        .copy(tile.face.right)
        .applyQuaternion(pose)
        .multiplyScalar(settings.size);
      tile.up
        .copy(tile.face.up)
        .applyQuaternion(pose)
        .multiplyScalar(settings.size);
    }
    const factor = 1 + settings.explode * 0.48;
    for (const view of views) {
      const { face, canvas, ctx, visible } = view;
      const { box } = face;
      const scale = canvas.width / (box.w * factor);
      ctx.resetTransform();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(
        scale,
        0,
        0,
        -scale,
        -box.x * factor * scale,
        (box.y + box.h) * factor * scale,
      );
      ctx.fillStyle = '#121212';
      ctx.fill(face.outline);
      visible.length = 0;
      for (const tile of tiles)
        if (
          tile.normal.dot(face.normal) > threshold &&
          tile.center.dot(face.normal) > 0.45
        )
          visible.push(tile);
      visible.sort(
        (a, b) => a.center.dot(face.normal) - b.center.dot(face.normal),
      );
      for (const tile of visible) {
        ctx.save();
        transformTile(view, tile);
        ctx.clip(tile.outline);
        const box = tile.face.box;
        ctx.save();
        ctx.scale(1, -1);
        ctx.drawImage(
          sources.get(tile.face.id)!,
          box.x,
          -box.y - box.h,
          box.w,
          box.h,
        );
        ctx.restore();
        if (selected.includes(tile.id)) {
          ctx.lineWidth = 0.025;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke(tile.outline);
        }
        ctx.restore();
      }
    }
    if (session.motion.moving) loop.invalidate();
  }
  const unsubscribe = session.subscribe(() => {
    const state = session.state;
    const before = previous;
    previous = state;
    if (state.appearance !== before.appearance)
      void updateSources().catch(() => {});
    if (
      state.puzzle !== before.puzzle ||
      state.motionVersion !== before.motionVersion ||
      state.selected !== before.selected ||
      state.settings !== before.settings
    )
      loop.invalidate();
  });
  void updateSources().catch(() => {});
  return {
    select(faceId: string, x: number, y: number) {
      const view = views.find(({ face }) => face.id === faceId)!;
      const { ctx, visible } = view;
      for (let i = visible.length - 1; i >= 0; i--) {
        const tile = visible[i];
        ctx.save();
        transformTile(view, tile);
        const hit = ctx.isPointInPath(tile.outline, x, y);
        ctx.restore();
        if (hit) {
          session.select(tile.id);
          return;
        }
      }
    },
    dispose() {
      generation++;
      unsubscribe();
      loop.dispose();
    },
  };
}
