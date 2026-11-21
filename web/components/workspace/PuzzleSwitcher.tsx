import { Select } from '@base-ui/react/select';
import { ArrowLeftRight, Box, Check, Pyramid } from 'lucide-react';
import { useTranslation } from '@/lib/i18n';
import type { StudioPuzzleId } from '@/puzzles/config';

export type PuzzleType = StudioPuzzleId;
const options = [
  ['cube-2', Box, '2 × 2 × 2'],
  ['cube', Box, '3 × 3 × 3'],
  ['cube-4', Box, '4 × 4 × 4'],
  ['cube-5', Box, '5 × 5 × 5'],
  ['megaminx', Box, 'MEGAMINX'],
  ['pyraminx', Pyramid, 'PYRAMINX'],
] as const;

export default function PuzzleSwitcher({
  value,
  onChange,
  disabled = false,
}: {
  value: PuzzleType;
  onChange: (value: PuzzleType) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Select.Root<PuzzleType> value={value} disabled={disabled}
      onValueChange={(next) => { if (next && next !== value) onChange(next); }}>
      <div className="puzzle-switcher">
        <Select.Trigger className="puzzle-switch-trigger" aria-label={t('app.switch')}>
          <ArrowLeftRight size={17} />
          <Select.Value>{t(`puzzle.${value}`)}</Select.Value>
        </Select.Trigger>
      </div>
      <Select.Portal>
        <Select.Positioner className="puzzle-switch-positioner" align="start" sideOffset={10}
          alignItemWithTrigger={false}>
          <Select.Popup className="puzzle-switch-menu" aria-label={t('app.type')}>
            <Select.List>
              {options.map(([id, Icon, subtitle]) => (
                <Select.Item key={id} value={id} label={t(`puzzle.${id}`)} className="puzzle-switch-option">
                  <Icon size={22} />
                  <Select.ItemText>
                    <strong>{t(`puzzle.${id}`)}</strong>
                    <small>{subtitle}</small>
                  </Select.ItemText>
                  <Select.ItemIndicator render={<Check size={16} />} />
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
