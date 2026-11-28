import { memo, useRef } from 'react';
import { Download, FolderOpen, RotateCcw, Save, Upload } from 'lucide-react';
import { tx, useLanguage } from '@/lib/i18n';
import { defaultAppearance } from '../appearance';
import { exportProject, importProject, loadProject, readProject, saveProject } from '../persistence';
import { notify, setAppearance, useCube } from '../store';

export default memo(function ProjectPanel() {
  useLanguage();
  const { busy, solving, autoSave } = useCube('busy', 'solving', 'autoSave');
  const importRef = useRef<HTMLInputElement>(null);
  const handleError = (error: Error) => notify(error.message);
  return (
    <section className="panel-section">
      <div className="section-head">
        <h3>{tx('legacy.m186')}</h3>
        <span className={`tag${autoSave ? '' : ' off'}`}>
          {tx('legacy.m187')}
          {autoSave ? tx('legacy.m188') : tx('legacy.m189')}
        </span>
      </div>
      <div className="project-actions">
        <button
          disabled={busy || solving}
          onClick={() =>
            void saveProject().then(
              () => notify(tx('legacy.m190')),
              handleError,
            )
          }
        >
          <Save size={16} />
          {tx('legacy.m191')}
        </button>
        <button
          disabled={busy || solving}
          onClick={() =>
            void readProject()
              .then((p) => {
                if (p) {
                  loadProject(p);
                  notify(tx('legacy.m192'));
                } else notify(tx('legacy.m193'));
              })
              .catch(handleError)
          }
        >
          <FolderOpen size={16} />
          {tx('legacy.m194')}
        </button>
        <button onClick={exportProject}>
          <Download size={16} />
          {tx('legacy.m195')}
        </button>
        <button
          disabled={busy || solving}
          onClick={() => importRef.current?.click()}
        >
          <Upload size={16} />
          {tx('legacy.m196')}
        </button>
      </div>
      <input
        ref={importRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f)
            void importProject(f).then(
              () => notify(tx('legacy.m197')),
              handleError,
            );
          e.target.value = '';
        }}
      />
      <button
        className="wide-button"
        onClick={() => {
          setAppearance(defaultAppearance());
          notify(tx('legacy.m199'));
        }}
      >
        {tx('legacy.m200')}
        <RotateCcw size={15} />
      </button>
    </section>
  );
});
