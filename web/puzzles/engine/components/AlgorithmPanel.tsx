import { MathUtils } from 'three';
import { memo } from 'react';
import AlgorithmEditor from '@/components/workspace/AlgorithmEditor';
import { presetPolicy, validatePresets } from '../presets';
import { useTranslation } from '@/lib/i18n';
import { defaultPresets, type Session, type Preset } from '../session';
import { download } from '../persistence';

export default memo(function AlgorithmPanel({ session, presets, solving }: {
  session: Session; presets: Preset[]; solving: boolean;
}) {
  const { t } = useTranslation();
  return <AlgorithmEditor presets={presets} readPresets={() => session.state.presets} policy={presetPolicy(session.def)} label={(p) => p.labelKey ? t(p.labelKey) : p.name} create={(p) => ({ ...p, id: MathUtils.generateUUID() })}
    onChange={(presets) => session.patch({presets})} onPlay={(input) => {  session.run(input); }}
    onImport={async (file) => {
      if (file.size > 3 * 1024 * 1024) throw new Error('project.tooLarge');
      const data = JSON.parse(await file.text());
      if (data.puzzleId !== session.def.id) throw new Error('project.invalid');
      return validatePresets(session.def, data.presets).map((p) => ({...p, id: MathUtils.generateUUID()}));
    }}
    onExport={() => download({puzzleId: session.def.id, presets: session.state.presets}, `axis-${session.def.id}-algorithms.json`)}
    onReset={() => session.patch({presets: defaultPresets(session.def)})} onError={(error) => session.error(error)} disabled={solving}/>
});
