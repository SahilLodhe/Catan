import { useMemo, useState } from 'react';
import { type Action, type Award, type Board as BoardT, type GameOverPayload, type Mistake, RESOURCES, boardBefore } from '@hex/shared';
import { RES, cx, playerColor } from '../lib/theme';
import { Board } from './Board';

const noop = (): void => {};

// ------------------------------------------------------------------- dice

/** How often each total was rolled, against how often fair dice would roll it. */
export function DiceHistogram({ counts, expected, rolls }: { counts: number[]; expected: number[]; rolls: number }) {
  const [hot, setHot] = useState<number | null>(null);
  const totals = Array.from({ length: 11 }, (_, i) => i + 2);
  const max = Math.max(1, ...totals.map((t) => Math.max(counts[t] ?? 0, expected[t] ?? 0)));
  const W = 440;
  const H = 170;
  const top = 18;
  const base = H - 24;
  const slot = W / 11;
  const bw = Math.min(24, slot - 10);
  const y = (v: number): number => base - (v / max) * (base - top);
  const tip = hot === null ? null : `${hot}: rolled ${counts[hot]}×, expected about ${expected[hot]}×`;
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-xl" role="img" aria-label={`Dice rolls over ${rolls} rolls, by total`}>
        <line x1={0} x2={W} y1={base} y2={base} stroke="#474747" strokeWidth={1} />
        {totals.map((t, i) => {
          const cx0 = slot * i + slot / 2;
          const c = counts[t] ?? 0;
          const e = expected[t] ?? 0;
          const h = base - y(c);
          return (
            <g key={t} onPointerEnter={() => setHot(t)} onPointerLeave={() => setHot(null)} onFocus={() => setHot(t)} onBlur={() => setHot(null)} tabIndex={0} aria-label={`${t}: rolled ${c} times, expected about ${e}`}>
              <rect x={cx0 - slot / 2} y={top - 10} width={slot} height={base - top + 34} fill="transparent" />
              {h > 0 && <path d={`M${cx0 - bw / 2},${base} V${y(c) + 4} a4,4 0 0 1 4,-4 h${bw - 8} a4,4 0 0 1 4,4 V${base} Z`} fill={t === hot ? '#4a9bf0' : '#338ced'} />}
              <line x1={cx0 - bw / 2 - 3} x2={cx0 + bw / 2 + 3} y1={y(e)} y2={y(e)} stroke="#7d7d7d" strokeWidth={2} strokeDasharray="3 2" />
              <text x={cx0} y={Math.min(y(c), y(e)) - 5} textAnchor="middle" fontSize={11} fontWeight={600} fill="#efefef">{c}</text>
              <text x={cx0} y={H - 8} textAnchor="middle" fontSize={12} fill={t === 7 ? '#fbb315' : '#9c9c9c'} fontWeight={t === 7 ? 700 : 400}>{t}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink2">
        <span className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-sm bg-series" aria-hidden /> Rolled</span>
        <span className="flex items-center gap-1.5"><span className="inline-block h-0 w-4 border-t-2 border-dashed border-context" aria-hidden /> Expected from fair dice</span>
        <span aria-live="polite">{tip ?? `${rolls} rolls in total. Hover a bar for details.`}</span>
      </figcaption>
      <details className="mt-2 rounded-md border border-hair text-sm">
        <summary className="cursor-pointer px-3 py-1.5 text-ink2 hover:text-ink">Table view of the dice</summary>
        <table className="w-full text-left tabular-nums">
          <caption className="sr-only">Dice totals rolled</caption>
          <thead className="text-xs text-ink2"><tr><th scope="col" className="px-3 py-1">Total</th><th scope="col" className="px-3 py-1 text-right">Rolled</th><th scope="col" className="px-3 py-1 text-right">Expected</th></tr></thead>
          <tbody className="divide-y divide-hair">
            {totals.map((t) => (
              <tr key={t}><th scope="row" className="px-3 py-1 font-normal">{t}</th><td className="px-3 py-1 text-right">{counts[t] ?? 0}</td><td className="px-3 py-1 text-right">{expected[t] ?? 0}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

// ----------------------------------------------------------------- awards

export function AwardsGrid({ awards, nameOf, seatOf, me }: { awards: Award[]; nameOf: (id: string) => string; seatOf: (id: string) => number; me: string }) {
  if (awards.length === 0) return <p className="text-sm text-ink2">No awards this game.</p>;
  return (
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {awards.map((a) => (
        <li key={a.id} className={cx('flex items-start gap-3 rounded-lg border px-3 py-2.5', a.playerId === me ? 'border-series/70 bg-track/20' : 'border-hair bg-raised')}>
          <span className="text-2xl leading-none" aria-hidden>{a.emoji}</span>
          <div className="min-w-0 text-sm">
            <p className="font-semibold">{a.title}</p>
            <p className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: playerColor(seatOf(a.playerId)) }} aria-hidden />
              <span className="truncate">{nameOf(a.playerId)}{a.playerId === me ? ' (you)' : ''}</span>
            </p>
            <p className="text-xs text-ink2">{a.blurb} · {a.detail}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

// -------------------------------------------------- mistake board snapshot

const MOVE_TEXT: Partial<Record<Action['type'], string>> = {
  PLACE_SETTLEMENT: 'Placed a starting settlement at the ringed corner',
  PLACE_ROAD: 'Placed a starting road on the ringed edge',
  BUILD_SETTLEMENT: 'Built a settlement at the ringed corner',
  BUILD_CITY: 'Upgraded the ringed settlement to a city',
  BUILD_ROAD: 'Built a road on the ringed edge',
  MOVE_ROBBER: 'Moved the robber to the ringed hex',
  BANK_TRADE: 'Made a bank trade',
  OFFER_TRADE: 'Offered a trade',
  CONFIRM_TRADE: 'Completed a trade',
  END_TURN: 'Ended the turn',
  ROLL_DICE: 'Rolled the dice',
};

function markFor(a: Action | undefined): { kind: 'vertex' | 'edge' | 'hex'; id: string } | null {
  if (!a) return null;
  if (a.type === 'PLACE_SETTLEMENT' || a.type === 'BUILD_SETTLEMENT' || a.type === 'BUILD_CITY') return { kind: 'vertex', id: a.vertex };
  if (a.type === 'PLACE_ROAD' || a.type === 'BUILD_ROAD') return { kind: 'edge', id: a.edge };
  if (a.type === 'MOVE_ROBBER') return { kind: 'hex', id: a.hex };
  return null;
}

/** The table as it stood when a flagged move was made, with that move ringed. */
export function MistakeSnapshot({ m, over, board, nameOf }: { m: Mistake; over: GameOverPayload; board: BoardT | null; nameOf: (id: string) => string }) {
  const { replay } = over;
  const at = useMemo(() => boardBefore(replay, m.seq), [replay, m.seq]);
  const move = replay.moves.find((x) => x.seq === m.seq);
  const ctx = replay.contexts[m.seq];
  const view = useMemo(() => ({ ...over.view, buildings: at.buildings, roads: at.roads, robberHex: at.robberHex }), [over.view, at]);
  const hand = ctx?.hands[m.playerId];
  const mark = markFor(move?.action);
  return (
    <div className="grid gap-3 bg-plane/60 p-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" role="region" aria-label={`Board at ${m.turn === 0 ? 'setup' : `turn ${m.turn}`}`}>
      <div className="flex h-[22rem] min-h-0 flex-col overflow-hidden rounded-md border border-hair">
        {board ? <Board board={board} view={view} me={m.playerId} moves={[]} armed={null} onAct={noop} mark={mark} legend={false} /> : <p className="p-4 text-sm text-ink2">Board unavailable.</p>}
      </div>
      <div className="flex flex-col gap-2 text-sm">
        <p className="text-xs uppercase tracking-wide text-ink2">{m.turn === 0 ? 'During setup' : `Turn ${m.turn}`} · {nameOf(m.playerId)}</p>
        <p className="text-ink">{m.reason}</p>
        <p className="text-ink2">
          {move ? `${MOVE_TEXT[move.action.type] ?? move.action.type.replaceAll('_', ' ').toLowerCase()}.` : ''}
          {mark ? ' The red ring marks it; the board shows the position just before the move.' : ' The board shows the position just before the move.'}
        </p>
        {hand && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-ink2">Hand at the time:</span>
            {RESOURCES.filter((r) => hand[r] > 0).map((r) => (
              <span key={r} className="rounded bg-raised px-1.5 py-0.5 tabular-nums">{hand[r]} {RES[r].emoji}</span>
            ))}
            {RESOURCES.every((r) => hand[r] === 0) && <span>empty</span>}
          </p>
        )}
        {ctx && (
          <p className="text-ink2">
            Victory points then: {Object.entries(ctx.victoryPoints).map(([id, v]) => `${nameOf(id)} ${v.public}`).join(' · ')}
          </p>
        )}
      </div>
    </div>
  );
}
