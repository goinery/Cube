import { tx,useLanguage } from '@/lib/i18n';
import { useId,useRef,useState } from 'react';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';

import {
Select,
SelectContent,
SelectItem,
SelectTrigger,
SelectValue,
} from '@/components/ui/select';
export function Range({
  label,
  value,
  min,
  max,
  step = 0.01,
  onChange,
  unit = '',
  digits = 2,
  disabled = false,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  unit?: string;
  digits?: number;
  disabled?: boolean;
}) {
  useLanguage();
  const [error, setError] = useState('');
  const id = useId(),
    [draft, setDraft] = useState<string | null>(null),
    cancelBlur = useRef(false);
  const [previousValue, setPreviousValue] = useState(value);
  if (previousValue !== value) {
    setPreviousValue(value);
    setDraft(null);
  }
  function parseValue(raw: string) {
    const input = raw.trim();
    const text = unit && input.endsWith(unit) ? input.slice(0, -unit.length).trim() : input;
    return text ? Number(text) : NaN;
  }
  function boundedValue(input: number) {
    return Math.min(max, Math.max(min, Number(input.toFixed(digits))));
  }
  function commit(raw: string) {
    setDraft(null);
    if (raw === value.toFixed(digits)) return;
    const parsed = parseValue(raw);
    if (!Number.isFinite(parsed)) {
      setError(tx('legacy.m026', { p0: label }));
      return;
    }
    const next = boundedValue(parsed);
    setError(
      parsed < min || parsed > max
        ? tx('legacy.m027', { p0: label, p1: min, p2: unit, p3: max, p4: unit })
        : '',
    );
    if (next !== value) onChange(next);
  }
  return (
    <div className="range-control">
      <div className="control-label">
        <label id={id} htmlFor={id + '-input'}>{label}</label>
        <span className="value-input">
          <input
            id={id + '-input'}
            type="text"
            inputMode="decimal"
            aria-labelledby={id}
            disabled={disabled}
            value={draft ?? value.toFixed(digits)}
            onFocus={(e) => {
              setDraft(value.toFixed(digits));
              e.currentTarget.select();
            }}
            onChange={(e) => {
              setDraft(e.target.value);
              setError('');
            }}
            onBlur={(e) => {
              if (cancelBlur.current) cancelBlur.current = false;
              else commit(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelBlur.current = true;
                setDraft(null);
                setError('');
                e.currentTarget.blur();
              } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                const from = draft === null ? value : parseValue(draft);
                const base = Number.isFinite(from) ? from : value;
                const next = boundedValue(base + (e.key === 'ArrowUp' ? step : -step));
                setDraft(null);
                setError('');
                if (next !== value) onChange(next);
              }
            }}
          />
          {unit && <i>{unit}</i>}
        </span>
      </div>
      {error && (
        <output className="range-input-error">
          {error}
        </output>
      )}
      <Slider
        disabled={disabled}
        aria-labelledby={id}
        min={min}
        max={max}
        step={step}
        value={value}
        onValueChange={(v) => {
          setError('');
          onChange(Array.isArray(v) ? v[0] : v);
        }}
      />
    </div>
  );
}
export function Toggle({
  label,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  useLanguage();
  const id = useId();
  return (
    <div className="toggle-control">
      <label htmlFor={id}>{label}</label>
      <Switch
        id={id}
        checked={value}
        onCheckedChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}
export function Choice({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  useLanguage();
  const id = useId();
  return (
    <div className="choice-control">
      <label id={id}>{label}</label>
      <Select
        disabled={disabled}
        value={value}
        onValueChange={(v) => v && onChange(v)}
      >
        <SelectTrigger aria-labelledby={id}>
          <SelectValue>{options.find((o) => o[0] === value)?.[1]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map(([v, label]) => (
            <SelectItem key={v} value={v}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
