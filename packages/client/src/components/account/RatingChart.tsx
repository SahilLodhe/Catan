import { useState } from 'react';
import { type RatingPoint, START_RATING } from '@hex/shared';
import { fmtDate } from './bits';

const W = 640;
const H = 220;
const PAD = { l: 44, r: 56, t: 14, b: 26 };

/**
 * Rating over time: one line (one hue, 2px), recessive grid, the latest value labelled directly,
 * a hover/focus readout per game, and a table view for anyone who cannot use the chart.
 */
export function RatingChart({ history }: { history: RatingPoint[] }) {
  const [hot, setHot] = useState<number | null>(null);
  if (history.length === 0) {
    return <p className="rounded-md border border-dashed border-hair px-4 py-8 text-center text-sm text-ink2">Your rating history starts with your first game while signed in. Everyone begins at {START_RATING}.</p>;
  }
  // The first point is where you started, so the line shows the first game's effect.
  const pts = [{ gameId: 'start', at: history[0].at, rating: history[0].rating - history[0].delta, delta: 0 }, ...history];
  const lo = Math.min(...pts.map((p) => p.rating));
  const hi = Math.max(...pts.map((p) => p.rating));
  const span = Math.max(60, hi - lo);
  const yMin = Math.floor((lo - span * 0.15) / 10) * 10;
  const yMax = Math.ceil((hi + span * 0.15) / 10) * 10;
  const x = (i: number): number => PAD.l + (pts.length === 1 ? 0 : (i / (pts.length - 1)) * (W - PAD.l - PAD.r));
  const y = (v: number): number => PAD.t + (1 - (v - yMin) / (yMax - yMin)) * (H - PAD.t - PAD.b);
  const ticks = [0, 1, 2, 3].map((k) => Math.round(yMin + ((yMax - yMin) * k) / 3));
  const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.rating).toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  const at = hot === null ? null : pts[hot];

  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Rating over your last ${history.length} rated games, now ${last.rating}`} onPointerLeave={() => setHot(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="#303030" strokeWidth={1} />
            <text x={PAD.l - 8} y={y(t)} textAnchor="end" dominantBaseline="central" fontSize={11} fill="#9c9c9c">{t}</text>
          </g>
        ))}
        <text x={PAD.l} y={H - 6} fontSize={11} fill="#9c9c9c">Start</text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" fontSize={11} fill="#9c9c9c">Game {history.length}</text>
        <path d={line} fill="none" stroke="#338ced" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {/* The 800 starting line, as context. */}
        {START_RATING > yMin && START_RATING < yMax && <line x1={PAD.l} x2={W - PAD.r} y1={y(START_RATING)} y2={y(START_RATING)} stroke="#7d7d7d" strokeWidth={1} strokeDasharray="4 4" />}
        {hot !== null && <line x1={x(hot)} x2={x(hot)} y1={PAD.t} y2={H - PAD.b} stroke="#7d7d7d" strokeWidth={1} />}
        {pts.map((p, i) => (
          <circle key={i} cx={x(i)} cy={y(p.rating)} r={i === pts.length - 1 || i === hot ? 5 : 3} fill="#338ced" stroke="#191919" strokeWidth={2} />
        ))}
        <text x={x(pts.length - 1) + 10} y={y(last.rating)} dominantBaseline="central" fontSize={13} fontWeight={700} fill="#efefef">{last.rating}</text>
        {/* Hit targets bigger than the marks. */}
        {pts.map((p, i) => (
          <rect key={`h${i}`} x={x(i) - Math.max(8, (W - PAD.l - PAD.r) / pts.length / 2)} y={PAD.t} width={Math.max(16, (W - PAD.l - PAD.r) / pts.length)} height={H - PAD.t - PAD.b} fill="transparent" tabIndex={0} aria-label={i === 0 ? `Start: ${p.rating}` : `Game ${i}: rating ${p.rating}, ${p.delta >= 0 ? '+' : ''}${p.delta}`} onPointerEnter={() => setHot(i)} onFocus={() => setHot(i)} onBlur={() => setHot(null)} />
        ))}
      </svg>
      <figcaption className="mt-1 min-h-5 text-xs text-ink2" aria-live="polite">
        {at ? (hot === 0 ? `Starting rating ${at.rating}` : `Game ${hot} · ${fmtDate(at.at)} · rating ${at.rating} (${at.delta >= 0 ? '+' : ''}${at.delta})`) : 'Hover or tab through the chart for each game. The dashed line is the 800 starting rating.'}
      </figcaption>
      <details className="mt-1 rounded-md border border-hair text-sm">
        <summary className="cursor-pointer px-3 py-1.5 text-ink2 hover:text-ink">Table view</summary>
        <table className="w-full text-left tabular-nums">
          <caption className="sr-only">Rating after each rated game</caption>
          <thead className="text-xs text-ink2"><tr><th scope="col" className="px-3 py-1">Game</th><th scope="col" className="px-3 py-1">Date</th><th scope="col" className="px-3 py-1 text-right">Change</th><th scope="col" className="px-3 py-1 text-right">Rating</th></tr></thead>
          <tbody className="divide-y divide-hair">
            {[...history].reverse().map((p, i) => (
              <tr key={p.gameId}><th scope="row" className="px-3 py-1 font-normal">{history.length - i}</th><td className="px-3 py-1">{fmtDate(p.at)}</td><td className="px-3 py-1 text-right">{p.delta >= 0 ? '+' : ''}{p.delta}</td><td className="px-3 py-1 text-right">{p.rating}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
