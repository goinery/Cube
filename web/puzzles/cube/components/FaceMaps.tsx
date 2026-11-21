import { tx,useLanguage } from '@/lib/i18n';
import { memo,useEffect,useRef } from 'react';
import {
FACE,
FACES,
facelets,
solved,
type Face,
type Facelet,
} from '@/puzzles/cube/model';
import {
paintSticker,
needsStickerTexture,
sameStickerArt,
type Appearance,
} from '@/puzzles/cube/appearance';
import { useCube,getState,selectSticker,cameraActions } from '@/puzzles/cube/store';
import { tileRadii } from '@/puzzles/cube/geometry';
import { useFaceOverlay } from '@/puzzles/cube/projection';
function StickerImage({ id, angle, appearance }: { id: string; angle: number; appearance: Appearance }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    painted = useRef<{
      id: string;
      appearance: Appearance;
    } | null>(null);
  useEffect(() => {
    if (
      painted.current?.id === id &&
      sameStickerArt(painted.current.appearance, appearance, id)
    ) {
      painted.current.appearance = appearance;
      return;
    }
    let active = true;
    const c = document.createElement('canvas');
    void paintSticker(c, id, appearance, 160).then(() => {
      if (active && canvas.current) {
        canvas.current.width = 160;
        canvas.current.height = 160;
        canvas.current.getContext('2d')!.drawImage(c, 0, 0);
        painted.current = { id, appearance };
      }
    });
    return () => {
      active = false;
    };
  }, [id, appearance]);
  return <canvas ref={canvas} style={{ transform: `rotate(${angle}deg)` }} />;
}
const StickerTile = memo(function StickerTile({ item, appearance, selected }: {
  item: Facelet;
  appearance: Appearance;
  selected: boolean;
}) {
  useLanguage();
  const id = item.sticker.id;
  const art = appearance.stickers[id];
  const radii = tileRadii(item.sticker.row, item.sticker.col);
  const quarter = ((Math.round(item.angle / 90) % 4) + 4) % 4;
  const borderRadius = radii
    .map((_, i) => `${radii[(i - quarter + 4) % 4] * 100}%`)
    .join(' ');
  return (
    <button
      className={`sticker-tile ${selected ? 'selected' : ''}`}
      style={{ borderRadius, backgroundColor: art.color }}
      aria-label={tx('legacy.m201', {
        p0: item.face,
        p1: item.row + 1,
        p2: item.col + 1,
        p3: item.sticker.id,
      })}
      aria-pressed={selected}
      onClick={() => selectSticker(id, getState().mode === 'customize')}
    >
      {needsStickerTexture(id, art) && <StickerImage id={id} angle={item.angle} appearance={appearance} />}
      <span className="tile-index">{item.sticker.id}</span>
    </button>
  );
});
const homeFaces = facelets(solved());
export const FaceGrid = memo(function FaceGrid({
  face,
  home = false,
  large = false,
}: {
  face: Face;
  home?: boolean;
  large?: boolean;
}) {
  useLanguage();
  const s = useCube('cube', 'selected', 'appearance'),
    map = home ? homeFaces : facelets(s.cube);
  return (
    <div className={`face-grid ${large ? 'large' : ''}`}>
      {map[face].map((item) => (
        <StickerTile
          key={item.row * 3 + item.col}
          item={item}
          appearance={s.appearance}
          selected={s.selected.includes(item.sticker.id)}
        />
      ))}
    </div>
  );
});
export default memo(function FaceMaps() {
  useLanguage();
  const s = useCube('view', 'presentation');
  const { visible, anchors } = useFaceOverlay();
  if (s.view === 'normal' || s.presentation) return null;
  const faces =
    s.view === 'hidden'
      ? FACES.filter((f) => !visible.includes(f))
      : FACES;
  if (s.view === 'hidden')
    return (
      <div className="projection-labels" aria-label={tx('legacy.m202')}>
        {faces.map((face) => {
          const a = anchors[face];
          return a ? (
            <button
              key={face}
              className="projection-label"
              style={{ left: `${a.x}%`, top: `${a.y}%` }}
              onClick={() => cameraActions.face(face)}
            >
              <b>{face}</b>
              <span>
                {FACE[face].name}
                {tx('legacy.m203')}
              </span>
              <span>↗</span>
            </button>
          ) : null;
        })}
      </div>
    );
  return (
    <div className={`face-maps ${s.view}`} aria-label={tx('legacy.m204')}>
      <div className="map-heading">
        <span>{s.view === 'six' ? 'SIX FACE OVERVIEW' : 'CUBE NET'}</span>
        <i />
        <span>{tx('legacy.m205')}</span>
      </div>
      <div className="maps-grid">
        {faces.map((face) => (
          <div
            key={face}
            className={`mini-face face-${face} ${visible.includes(face) ? 'visible-face' : 'hidden-face'}`}
          >
            <button
              className="face-label"
              onClick={() => cameraActions.face(face)}
              title={tx('legacy.m206', { p0: FACE[face].name })}
            >
              <b>{face}</b>
              <span>
                {FACE[face].name}
                {tx('legacy.m203')}
              </span>
              <span className="face-direction">
                {face === 'U'
                  ? '↑'
                  : face === 'D'
                    ? '↓'
                    : face === 'L'
                      ? '←'
                      : face === 'R'
                        ? '→'
                        : face === 'B'
                          ? '↗'
                          : '↙'}
              </span>
            </button>
            <FaceGrid face={face} />
          </div>
        ))}
      </div>
    </div>
  );
});
