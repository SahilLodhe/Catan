import { useEffect, useState } from 'react';
import { cx } from '../lib/theme';

/** Milliseconds left until `endsAt`, re-rendering about four times a second. */
export function useRemaining(endsAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (endsAt === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [endsAt]);
  return endsAt === null ? 0 : Math.max(0, endsAt - now);
}

export const fmtClock = (ms: number): string => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** A countdown with a draining bar. Under 10s it turns red and says so in words, so colour is never the only cue. */
export function Timer({ endsAt, totalMs, label, className }: { endsAt: number; totalMs: number; label?: string; className?: string }) {
  const left = useRemaining(endsAt);
  const urgent = left <= 10_000;
  return (
    <div className={cx('min-w-40', className)} role="timer" aria-label={`${label ?? 'Time left'}: ${fmtClock(left)}`}>
      <div className={cx('flex items-center gap-1.5 text-sm font-semibold tabular-nums', urgent ? 'text-crit' : 'text-ink')}>
        <span aria-hidden>{urgent ? '⏰' : '⏱'}</span>
        <span>{fmtClock(left)}</span>
        {label && <span className="text-xs font-normal text-ink2">{label}</span>}
        {urgent && <span className="text-xs">Hurry</span>}
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-track" aria-hidden>
        <div className={cx('h-full rounded-full', urgent ? 'bg-crit' : 'bg-series')} style={{ width: `${Math.min(100, (left / Math.max(1, totalMs)) * 100)}%`, transition: 'width 250ms linear' }} />
      </div>
    </div>
  );
}
