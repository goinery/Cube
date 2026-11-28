import ShortcutEditor from '@/components/workspace/ShortcutEditor';
import { memo } from 'react';
import { defaultKeys, type Session } from '../session';

export default memo(function KeybindingsPanel({ session, keys, solving }: {
  session: Session; keys: Record<string, string>; solving: boolean;
}) {
  const actions = [
    ...new Set([
      ...session.def.faces.flatMap((f) => [f.id, f.id + "'", f.id + '2']),
      ...session.def.primitiveMoves,
      ...Object.keys(keys),
    ]),
  ];
  return <ShortcutEditor bindings={keys} actions={actions} disabled={solving}
    onChange={(keys) => session.patch({ keys })}
    onConflict={() => session.notify('keys.conflict')}
    onReset={() => session.patch({ keys: defaultKeys(session.def) })} />;
});
