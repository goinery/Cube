import { memo } from 'react';
import {
  AssemblyControls,
  MagneticControls,
} from '@/components/workspace/SettingsControls';
import CameraControls from '@/components/workspace/CameraControls';
import type { Session, Settings } from '../session';

interface SettingsProps {
  session: Session;
  value: Settings;
  disabled: boolean;
}

export const MagneticPanel = memo(function MagneticPanel({
  session,
  ...props
}: SettingsProps) {
  return (
    <MagneticControls
      {...props}
      onChange={(patch) => session.settings(patch)}
      maxAngle={(session.def.step * 90) / Math.PI}
    />
  );
});

export const AssemblyPanel = memo(function AssemblyPanel({
  session,
  ...props
}: SettingsProps) {
  return (
    <AssemblyControls
      {...props}
      puzzle={session.def.id}
      onChange={(patch) => session.settings(patch)}
      onExplode={() => session.camera.fit()}
      onReset={() => setTimeout(() => session.camera.fit(), 350)}
      limits={{
        internal: 3,
        gap: 0.2,
        gapStep: 0.002,
        size: 1.2,
        stickerOffset: 0.4,
      }}
    />
  );
});

export const CameraPanel = memo(function CameraPanel({
  session,
  ...props
}: SettingsProps) {
  return (
    <CameraControls
      {...props}
      onChange={(patch) => session.settings(patch)}
      actions={{
        reset: () => session.camera.reset(),
        fit: () => session.camera.fit(),
        focus: () => session.camera.focus(),
      }}
      onPresentation={() => session.presentation(true)}
      limits={{ roughness: [0.05, 0.9], elevation: [-90, 90], intensity: 6 }}
    />
  );
});
