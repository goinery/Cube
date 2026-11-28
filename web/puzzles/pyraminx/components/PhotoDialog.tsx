import { useEffect,useRef,useState } from 'react';
import { tx,useLanguage } from '@/lib/i18n';
import { Dialog,DialogContent,DialogTitle,DialogDescription } from '@/components/ui/dialog';
import { FACE_HEIGHT_RATIO,paintPhoto } from '@/puzzles/pyraminx/appearance';
import { FACE_NAMES } from '@/puzzles/pyraminx/model';
import { notify,type Photo } from '@/puzzles/pyraminx/store';
import ImageControls from '@/components/workspace/ImageControls';
import { useImagePan } from '@/components/workspace/useImagePan';
import { loadImage } from '@/lib/workspace/images';
export default function PhotoDialog({
  photo,
  face,
  onClose,
  onApply,
}: {
  photo: Photo;
  face: number;
  onClose: () => void;
  onApply: (photo: Photo) => void;
}) {
  useLanguage();
  const [draft, setDraft] = useState(photo),
    [photoImage, setPhotoImage] = useState<HTMLImageElement | null>(null),
    preview = useRef<HTMLCanvasElement>(null);
  const pan = useImagePan(draft, setDraft);
  useEffect(() => {
    let active = true;
    void loadImage(draft.src)
      .then((image) => {
        if (active) setPhotoImage(image);
      })
      .catch(() => {
        if (active) notify(tx('legacy.m300'));
      });
    return () => {
      active = false;
    };
  }, [draft.src]);
  useEffect(() => {
    if (preview.current && photoImage?.src === draft.src)
      paintPhoto(preview.current, photoImage, draft);
  }, [draft, photoImage]);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="image-preview-dialog pyr-photo-dialog" onKeyDown={(e) => e.stopPropagation()}>
        <DialogTitle>{FACE_NAMES[face]} {tx('art.preview')}</DialogTitle>
        <DialogDescription>{tx('art.previewHelp')}</DialogDescription>
        <div className="image-draft-layout"><div className="image-draft-preview">
      <div
        className="pyr-photo-preview"
        style={{ aspectRatio: `1 / ${FACE_HEIGHT_RATIO}` }}
        aria-label={tx('legacy.m303')}
        {...pan}
      >
        <div className="pyr-photo-clip">
          <canvas ref={preview} aria-label={tx('legacy.m304')} />
        </div>
        <svg
          viewBox="0 0 300 300"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M150 0 L0 300 L300 300 Z M100 100 L200 100 M50 200 L250 200 M100 100 L200 300 M200 100 L100 300 M50 200 L100 300 M250 200 L200 300 M50 200 L100 100 M250 200 L200 100" />
        </svg>
      </div>
      </div><div className="image-draft-controls"><ImageControls value={draft} onChange={(update) => setDraft((p) => ({...p, ...update}))} /></div></div>
      <div className="pyr-button-row">
        <button
          className="secondary-button"
          onClick={() =>
            setDraft({ ...draft, scale: 1, x: 0, y: 0, rotation: 0 })
          }
        >
          {tx('legacy.m307')}
        </button>
        <button className="secondary-button" onClick={onClose}>
          {tx('legacy.m024')}
        </button>
        <button className="primary-button" onClick={() => onApply(draft)}>
          {tx('legacy.m308')}
        </button>
      </div>
    </DialogContent></Dialog>
  );
}
