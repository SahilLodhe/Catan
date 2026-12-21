import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { type PublicUser, ratingTier } from '@hex/shared';
import { ApiError } from '../../lib/api';
import { cx } from '../../lib/theme';

// ---------------------------------------------------------------- data hook

export interface Fetched<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** Runs `load` on mount and whenever `key` changes; ignores answers that arrive after a newer request. */
export function useFetch<T>(load: () => Promise<T>, key: string): Fetched<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const latest = useRef(0);
  const run = useCallback(() => {
    const id = ++latest.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    load().then(
      (data) => id === latest.current && setState({ data, error: null, loading: false }),
      (e) => id === latest.current && setState({ data: null, error: e instanceof ApiError ? e.message : 'Something went wrong', loading: false }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(run, [run]);
  return { ...state, reload: run };
}

// ------------------------------------------------------------------ format

export const fmtDate = (ms: number): string => new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d} d ago` : fmtDate(ms);
}

export const ordinal = (n: number): string => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4]}`;
export const pct = (x: number): string => `${Math.round(x * 100)}%`;

// ------------------------------------------------------------------- pieces

const HUES = ['#e4572e', '#2e86de', '#f2c14e', '#2bb673', '#a066d3', '#e8e8e8'];
const hueFor = (s: string): string => HUES[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];

export function Avatar({ user, size = 40 }: { user: Pick<PublicUser, 'displayName' | 'avatarUrl' | 'id'>; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: size * 0.42 };
  if (user.avatarUrl && !broken) {
    return <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="shrink-0 rounded-full object-cover" style={style} />;
  }
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-[#0b0b0b]" style={{ ...style, background: hueFor(user.id) }}>
      {user.displayName.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function OnlineDot({ online }: { online: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-1 text-xs', online ? 'text-good' : 'text-ink2')}>
      <span aria-hidden className={cx('inline-block h-2 w-2 rounded-full', online ? 'bg-good' : 'bg-axis')} />
      {online ? 'Online' : 'Offline'}
    </span>
  );
}

export function RatingChip({ rating, className }: { rating: number; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded bg-track px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#cce3fd]', className)} title={`${ratingTier(rating)} · rating ${rating}`}>
      {rating}
    </span>
  );
}

/** A rating change with an arrow and a sign, so it never depends on colour alone. */
export function Delta({ delta, rated = true }: { delta: number | null; rated?: boolean }) {
  if (!rated || delta === null) return <span className="text-xs text-ink2" title="Unrated: nobody signed in, or you were not seated">Unrated</span>;
  if (delta === 0) return <span className="text-sm tabular-nums text-ink2">● ±0</span>;
  return (
    <span className={cx('text-sm font-semibold tabular-nums', delta > 0 ? 'text-good' : 'text-crit')}>
      <span aria-hidden>{delta > 0 ? '▲' : '▼'}</span> {delta > 0 ? '+' : ''}
      {delta}
      <span className="sr-only">{delta > 0 ? ' rating gained' : ' rating lost'}</span>
    </span>
  );
}

export function StatTile({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-lg border border-hair bg-surface px-4 py-3">
      <p className="text-xs uppercase tracking-wide text-ink2">{label}</p>
      <p className="mt-1 text-3xl font-bold leading-none tabular-nums">{value}</p>
      {hint && <p className="mt-1.5 text-xs text-ink2">{hint}</p>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed border-hair px-4 py-6 text-center text-sm text-ink2">{children}</p>;
}

export function Loading({ what }: { what: string }) {
  return <p className="py-10 text-center text-sm text-ink2" role="status">Loading {what}…</p>;
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-crit/70 bg-crit/10 px-4 py-3 text-sm">
      <span><span aria-hidden>▲</span> {message}</span>
      {onRetry && <button className="rounded border border-hair px-2 py-1 hover:border-axis" onClick={onRetry}>Retry</button>}
    </div>
  );
}
