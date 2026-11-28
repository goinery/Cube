import { MathUtils } from 'three';
import { memo, useRef, useState } from 'react';
import { ImagePlus, RotateCcw, Trash2, Type, Upload, Download, Save, FolderOpen } from 'lucide-react';
import PalettePresets from '@/components/workspace/PalettePresets';
import { Range } from '@/components/workspace/Controls';
import { useTranslation } from '@/lib/i18n';
import type { Session, SessionState } from '../session';
import {
  bounds, defaultAppearance, removeTileArt, separatePhoto, defaultTransform, importImage, type Photo,
} from '../appearance';
import { capture, download, load, read, save } from '../persistence';
import { FaceCanvas } from './FaceCanvas';
import ImagePreview from './ImagePreview';

type Props = Pick<SessionState, 'appearance' | 'editFace' | 'selected' | 'solving'> & { session: Session };
export default memo(function CustomizePanel({ session, editFace, appearance, selected, solving }: Props) {
  const { t } = useTranslation(),
    upload = useRef<HTMLInputElement>(null),
    project = useRef<HTMLInputElement>(null),
    [draft, setDraft] = useState<Photo | null>(null),
    [text, setText] = useState(''),
    [loading, setLoading] = useState(false);
  const ids = session.def.tiles
      .filter((tile) => tile.face === editFace)
      .map((tile) => tile.id),
    first = appearance.tiles[selected[0]],
    photo = first?.photo ? appearance.photos[first.photo] : undefined;
  async function addImage(file: File) {
    if (!selected.length) {
      session.notify('art.select');
      return;
    }
    const faces = new Set(
      selected.map(
        (id) => session.def.tiles.find((tile) => tile.id === id)!.face,
      ),
    );
    if (faces.size !== 1) {
      session.notify('art.sameFace');
      return;
    }
    setLoading(true);
    try {
      const image = await importImage(file);
      setDraft({
        id: MathUtils.generateUUID(),
        face: [...faces][0],
        image,
        members: [...selected],
        frame: bounds(
          session.def.tiles
            .filter((tile) => selected.includes(tile.id))
            .flatMap((tile) => tile.outline),
        ),
        ...defaultTransform(),
      });
    } catch (e) {
      session.error(e);
    } finally {
      setLoading(false);
    }
  }
  function patchSelected(patch: Partial<typeof first>) {
    const tiles = { ...appearance.tiles };
    for (const id of selected) tiles[id] = { ...tiles[id], ...patch };
    session.setAppearance({ ...appearance, tiles });
  }
  function remove(reset = false) {
    session.setAppearance(removeTileArt(session.def, appearance, selected, reset));
  }
  function addText() {
    if (!text.trim() || !selected.length) return;
    const c = document.createElement('canvas');
    c.width = c.height = 900;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = first?.color || '#dddddd';
    ctx.fillRect(0, 0, 900, 900);
    ctx.fillStyle = '#292929';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.min(170, 700 / Math.max(1, text.length))}px sans-serif`;
    ctx.fillText(text, 450, 450);
    c.toBlob((blob) => {
      if (blob)
        void addImage(new File([blob], 'text.png', { type: 'image/png' }));
    });
  }
  return (
    <>
      <div className="face-selector">
        {session.def.faces.map((f) => (
          <button
            key={f.id}
            aria-pressed={editFace === f.id}
            className={editFace === f.id ? 'active' : ''}
            disabled={solving}
            onClick={() => {
              session.patch({
                editFace: f.id,
                selected: session.def.tiles
                  .filter((tile) => tile.face === f.id)
                  .map((tile) => tile.id),
              });
              session.camera.face(f.id);
            }}
          >
            <i style={{ background: f.color }} />
            {f.id}
          </button>
        ))}
      </div>
      <div className="edit-grid-heading">
        <span>
          {t('puzzle.face', { face: editFace })} · {t('art.face')}
        </span>
        <button onClick={() => session.patch({ selected: ids })}>
          {t('art.selectFace')}
        </button>
      </div>
      <div className="puzzle-face-editor">
        <FaceCanvas session={session} face={editFace} selectable />
      </div>
      <div className="selection-actions">
        <span>
          {t('art.selected', {
            count: selected.length,
            total: session.def.tiles.length,
          })}
        </span>
        <button onClick={() => session.patch({ selected: [] })}>
          {t('common.clear')}
        </button>
        <button
          onClick={() =>
            session.patch({
              selected: ids.filter((id) => !selected.includes(id)),
            })
          }
        >
          {t('art.invert')}
        </button>
      </div>
      <input
        type="file"
        hidden
        ref={upload}
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void addImage(file);
          e.target.value = '';
        }}
      />
      <button
        className="upload-zone"
        disabled={loading || !selected.length}
        onClick={() => upload.current?.click()}
      >
        <ImagePlus size={24} />
        <strong>
          {t(
            selected.length === ids.length ? 'art.uploadFace' : 'art.upload',
          )}
        </strong>
        <span>PNG / JPEG / WebP · 25 MB</span>
      </button>
      {selected.length > 0 && (
        <>
          <label className="puzzle-color-control">
            <span>{t('art.color')}</span>
            <input
              type="color"
              aria-label={t('art.color')}
              value={first?.color || '#ffffff'}
              onChange={(e) => patchSelected({ color: e.target.value })}
            />
          </label>
          {photo && (
            <>
              <button
                className="wide-button"
                onClick={() => setDraft(structuredClone(photo))}
              >
                {t('art.edit')}
              </button>
              {photo.members.length > 1 && (
                <button
                  className="wide-button"
                  onClick={() =>
                    session.setAppearance(
                      separatePhoto(session.def, appearance, photo.id),
                    )
                  }
                >
                  {t('art.separate')}
                </button>
              )}
            </>
          )}
          <Range
            label={t('art.orientation')}
            value={first?.rotation || 0}
            min={-180}
            max={180}
            step={1}
            digits={0}
            unit="°"
            onChange={(rotation) => patchSelected({ rotation })}
          />
          <div className="image-actions">
            <button onClick={() => remove()}>
              <Trash2 size={14} />
              {t('art.remove')}
            </button>
            <button onClick={() => remove(true)}>
              <RotateCcw size={14} />
              {t('art.reset')}
            </button>
          </div>
        </>
      )}
      <section className="panel-section">
        <h3>{t('art.palettes')}</h3>
        <div className="text-design">
          <input
            aria-label={t('art.text')}
            maxLength={50}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button aria-label={t('art.addText')} onClick={addText}>
            <Type size={18} />
          </button>
        </div>
        <PalettePresets
          disabled={solving}
          palettes={['factory', 'neon', 'contrast'].map((name) => ({
            name: t(`art.${name}`),
            colors: Object.fromEntries(
              session.def.faces.map((face, index) => [
                face.id,
                name === 'factory'
                  ? face.color
                  : name === 'neon'
                    ? `hsl(${(index * 360) / session.def.faces.length}, 95%, 60%)`
                    : `hsl(${(index * 137.508) % 360}, ${index % 2 ? 65 : 90}%, ${index % 2 ? 40 : 65}%)`,
              ]),
            ),
          }))}
          onSelect={({ colors }) => {
            const tiles = { ...appearance.tiles };
            const ctx = document.createElement('canvas').getContext('2d')!;
            session.def.faces.forEach((face) => {
              ctx.fillStyle = colors[face.id];
              const hex = ctx.fillStyle;
              for (const tile of session.def.tiles)
                if (tile.face === face.id && tiles[tile.id].color !== hex)
                  tiles[tile.id] = { ...tiles[tile.id], color: hex };
            });
            session.setAppearance({ ...appearance, tiles });
          }}
        />
      </section>
      <button
        className="wide-button"
        onClick={() => session.setAppearance(defaultAppearance(session.def))}
      >
        {t('art.resetAll')}
        <RotateCcw size={15} />
      </button>
      <section className="panel-section">
        <h3>{t('project.title')}</h3>
        <div className="project-actions">
          <button
            onClick={() =>
              void save(session).catch(() => session.notify('common.storage'))
            }
          >
            <Save size={16} />
            {t('project.save')}
          </button>
          <button
            onClick={() =>
              void read(session)
                .then((p) => {
                  if (p) {
                    load(session, p);
                    session.notify('project.loaded');
                  } else session.notify('project.missing');
                })
                .catch((e) => session.error(e))
            }
          >
            <FolderOpen size={16} />
            {t('project.load')}
          </button>
          <button
            onClick={() =>
              download(capture(session), `axis-${session.def.id}.json`)
            }
          >
            <Download size={16} />
            {t('project.export')}
          </button>
          <button onClick={() => project.current?.click()}>
            <Upload size={16} />
            {t('project.import')}
          </button>
        </div>
        <input
          hidden
          type="file"
          ref={project}
          accept="application/json,.json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            if (file.size > 80_000_000) {
              session.notify('project.limit');
              return;
            }
            void file
              .text()
              .then((raw) => {
                load(session, JSON.parse(raw));
                session.notify('project.imported');
              })
              .catch((e) => session.error(e));
          }}
        />
      </section>
      {draft && (
        <ImagePreview
          session={session}
          draft={draft}
          onClose={() => setDraft(null)}
        />
      )}
    </>
  );
});
