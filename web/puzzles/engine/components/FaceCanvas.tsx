import { memo, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { bounds, hitTile, paintFace } from '@/puzzles/engine/appearance';
import { createFaceProjection } from '@/puzzles/engine/face-projection';
import { unfoldedNet } from '@/puzzles/engine/layout';
import {
  useSession,
  type Session,
} from '@/puzzles/engine/session';
import { useTranslation } from '@/lib/i18n';

export function FaceCanvas({
  session,
  face,
  selectable = false,
}: {
  session: Session;
  face: string;
  selectable?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { appearance, selected } = useSession(session);
  const { t } = useTranslation();
  useEffect(() => {
    const target = canvas.current!;
    const next = document.createElement('canvas');
    let disposed = false;
    void paintFace(next, session.def, face, appearance, selected, 640)
      .then(() => {
        if (disposed) return;
        target.width = next.width;
        target.height = next.height;
        target.getContext('2d')!.drawImage(next, 0, 0);
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [session, face, appearance, selected]);
  return (
    <canvas
      ref={canvas}
      className="puzzle-face-canvas"
      aria-label={t('puzzle.face', { face })}
      onClick={
        selectable
          ? (event) => {
              const faceDef = session.def.faces.find((f) => f.id === face)!;
              const box = bounds(faceDef.outline);
              const rect = event.currentTarget.getBoundingClientRect();
              const x =
                box.x + ((event.clientX - rect.left) / rect.width) * box.w;
              const y =
                box.y +
                box.h -
                ((event.clientY - rect.top) / rect.height) * box.h;
              const tile = hitTile(session.def, face, x, y);
              if (tile) session.select(tile.id);
            }
          : undefined
      }
    />
  );
}

export const FaceMaps = memo(function FaceMaps({
  session,
}: {
  session: Session;
}) {
  const view = useSyncExternalStore(session.subscribe, () =>
    session.state.presentation ? 'normal' : session.state.view,
  );
  if (view === 'normal') return null;
  if (view === 'hidden') return <HiddenFaceLabels session={session} />;
  return <ProjectedFaces session={session} view={view} />;
});

function HiddenFaceLabels({ session }: { session: Session }) {
  const { t } = useTranslation();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const faces = useSyncExternalStore(session.subscribeToFaceAnchors, () =>
    Object.keys(session.getFaceAnchors()).join(' '),
  );
  useLayoutEffect(() => {
    const position = () => {
      const anchors = session.getFaceAnchors();
      for (const [face, button] of buttons.current) {
        const anchor = anchors[face];
        if (!anchor) continue;
        button.style.left = anchor.x + '%';
        button.style.top = anchor.y + '%';
        button.style.opacity = String(anchor.opacity);
      }
    };
    position();
    return session.subscribeToFaceAnchors(position);
  }, [session, faces]);
  return (
    <div className="puzzle-hidden-labels">
      {faces && faces.split(' ').map((face) => (
        <button
          key={face}
          ref={(button) => {
            if (button) buttons.current.set(face, button);
            else buttons.current.delete(face);
          }}
          onClick={() => session.camera.face(face)}
          aria-label={t('puzzle.face', { face })}
        >
          {face}
        </button>
      ))}
    </div>
  );
}

function ProjectedFaces({
  session,
  view,
}: {
  session: Session;
  view: 'all' | 'net';
}) {
  const { t } = useTranslation();
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const projection = useRef<ReturnType<typeof createFaceProjection> | null>(
    null,
  );
  useEffect(() => {
    const active = createFaceProjection(session, canvases.current);
    projection.current = active;
    return () => {
      projection.current = null;
      active.dispose();
    };
  }, [session, view]);
  const canvasFor = (face: string) => (
    <canvas
      ref={(canvas) => {
        if (canvas) canvases.current.set(face, canvas);
        else canvases.current.delete(face);
      }}
      className="puzzle-face-canvas"
      aria-label={t('puzzle.face', { face })}
      onClick={(event) => {
        const canvas = event.currentTarget;
        const foreign = canvas.closest('foreignObject');
        const parent = foreign?.parentElement;
        const matrix =
          parent instanceof SVGGraphicsElement ? parent.getScreenCTM() : null;
        if (foreign && matrix) {
          const point = new DOMPoint(
            event.clientX,
            event.clientY,
          ).matrixTransform(matrix.inverse());
          projection.current?.select(
            face,
            ((point.x - foreign.x.baseVal.value) /
              foreign.width.baseVal.value) *
              canvas.width,
            ((point.y - foreign.y.baseVal.value) /
              foreign.height.baseVal.value) *
              canvas.height,
          );
        } else {
          const rect = canvas.getBoundingClientRect();
          projection.current?.select(
            face,
            ((event.clientX - rect.left) / rect.width) * canvas.width,
            ((event.clientY - rect.top) / rect.height) * canvas.height,
          );
        }
      }}
    />
  );
  if (view === 'net') {
    const layout = unfoldedNet(session.def),
      box = bounds(layout.flatMap((f) => f.points)),
      width = box.w + 0.15,
      height = box.h + 0.15;
    return (
      <svg
        className="puzzle-map-net"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        aria-label={t('camera.net')}
      >
        {layout.map((item) => {
          const face = session.def.faces.find((f) => f.id === item.face)!,
            b = bounds(face.outline);
          return (
            <g
              key={item.face}
              transform={`translate(${item.x - box.x + 0.075} ${box.y + box.h - item.y + 0.075}) rotate(${(-item.angle * 180) / Math.PI})`}
            >
              <foreignObject x={b.x} y={-b.y - b.h} width={b.w} height={b.h}>
                <div className="puzzle-net-face">
                  {canvasFor(item.face)}
                  <button onClick={() => session.camera.face(item.face)}>
                    {item.face}
                  </button>
                </div>
              </foreignObject>
            </g>
          );
        })}
      </svg>
    );
  }
  const faces = session.def.faces;
  return (
    <div className={`puzzle-face-maps ${view}`} aria-label={t('camera.all')}>
      {faces.map((face) => (
        <div key={face.id}>
          <button onClick={() => session.camera.face(face.id)}>
            <i style={{ background: face.color }} />
            {face.id}
          </button>
          {canvasFor(face.id)}
        </div>
      ))}
    </div>
  );
}
