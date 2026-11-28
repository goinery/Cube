import { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import ImageControls from '@/components/workspace/ImageControls';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Range, Choice } from '@/components/workspace/Controls';
import { useTranslation } from '@/lib/i18n';
import { applyPhoto, bounds, defaultTransform, paintFace, photoBounds, type Photo } from '../appearance';
import type { Session } from '../session';

export default function ImagePreview({
  session,
  draft,
  onClose,
}: {
  session: Session;
  draft: Photo;
  onClose: () => void;
}) {
  const { t } = useTranslation(),
    [photo, setPhoto] = useState(draft),
    [rendered, setRendered] = useState<Photo | null>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    drag = useRef<{
      x: number;
      y: number;
      offsetX: number;
      offsetY: number;
      width: number;
      height: number;
    } | null>(null);
  const appearance = useMemo(
    () => applyPhoto(session.state.appearance, photo),
    [session, photo],
  );
  useEffect(() => {
    let active = true;
    const next = document.createElement('canvas');
    void paintFace(
      next,
      session.def,
      photo.face,
      appearance,
      photo.members,
      800,
    )
      .then(() => {
        if (!active || !canvas.current) return;
        canvas.current.width = next.width;
        canvas.current.height = next.height;
        canvas.current.getContext('2d')!.drawImage(next, 0, 0);
        setRendered(photo);
      })
      .catch(() => session.notify('art.failed'));
    return () => {
      active = false;
    };
  }, [session, appearance, photo]);
  const change = (key: keyof Photo, value: number) =>
    setPhoto((p) => ({ ...p, [key]: value }));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="image-preview-dialog"
        onKeyDown={(e) => e.stopPropagation()}
      >
        <DialogTitle>{t('art.preview')}</DialogTitle>
        <DialogDescription>{t('art.previewHelp')}</DialogDescription>
        <div className="image-draft-layout">
          <div className="image-draft-preview">
            <canvas
              ref={canvas}
              aria-label={t('art.preview')}
              style={{ touchAction: 'none' }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                const rect = e.currentTarget.getBoundingClientRect(),
                  face = bounds(
                    session.def.faces.find((f) => f.id === photo.face)!.outline,
                  ),
                  group = photoBounds(session.def, photo);
                drag.current = {
                  x: e.clientX,
                  y: e.clientY,
                  offsetX: photo.x,
                  offsetY: photo.y,
                  width: (rect.width * group.w) / face.w,
                  height: (rect.height * group.h) / face.h,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (d)
                  setPhoto((p) => ({
                    ...p,
                    x: Math.max(
                      -2,
                      Math.min(2, d.offsetX + (e.clientX - d.x) / d.width),
                    ),
                    y: Math.max(
                      -2,
                      Math.min(2, d.offsetY + (e.clientY - d.y) / d.height),
                    ),
                  }));
              }}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              onLostPointerCapture={() => (drag.current = null)}
            />
            <details className="image-draft-original">
              <summary>{t('art.original')}</summary>
              <img src={photo.image} alt={t('art.original')} />
            </details>
          </div>
          <div className="image-draft-controls">
            <Choice
              label={t('art.fit')}
              value={photo.fit}
              options={(['fill', 'fit', 'crop'] as const).map((x) => [
                x,
                t(x === 'fit' ? 'art.contain' : `art.${x}`),
              ])}
              onChange={(fit) =>
                setPhoto((p) => ({ ...p, fit: fit as Photo['fit'] }))
              }
            />
            <ImageControls value={photo} onChange={(update) => setPhoto((p) => ({...p, ...update}))} />
            {photo.fit === 'crop' && (
              <>
                <Range
                  label={t('art.cropX')}
                  value={photo.cropX}
                  min={0}
                  max={1 - photo.cropW}
                  onChange={(v) => change('cropX', v)}
                />
                <Range
                  label={t('art.cropY')}
                  value={photo.cropY}
                  min={0}
                  max={1 - photo.cropH}
                  onChange={(v) => change('cropY', v)}
                />
                <Range
                  label={t('art.cropW')}
                  value={photo.cropW}
                  min={0.05}
                  max={1 - photo.cropX}
                  onChange={(v) => change('cropW', v)}
                />
                <Range
                  label={t('art.cropH')}
                  value={photo.cropH}
                  min={0.05}
                  max={1 - photo.cropY}
                  onChange={(v) => change('cropH', v)}
                />
              </>
            )}
            <button
              className="secondary-button"
              onClick={() => setPhoto((p) => ({ ...p, ...defaultTransform() }))}
            >
              <RotateCcw size={15} />
              {t('common.reset')}
            </button>
          </div>
        </div>
        <div className="image-draft-actions">
          <button className="secondary-button" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="primary-button"
            disabled={rendered !== photo}
            onClick={() => {
              session.setAppearance(
                applyPhoto(session.state.appearance, photo),
              );
              onClose();
            }}
          >
            {t('art.applyCount', { count: photo.members.length })}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
