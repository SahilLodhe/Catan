import { useEffect, useMemo, useState } from 'react';
import { type Board as BoardT, type GameOverPayload, type Mistake, type MistakeType, SCORE_MAX, type Scorecard, ratingTier } from '@hex/shared';
import { cx, playerColor } from '../lib/theme';
import { AwardsGrid, DiceHistogram, MistakeSnapshot } from './PostGame';
import { Delta } from './account/bits';
import { Btn, Modal } from './ui';

// ---------------------------------------------------------------- content

export const COMPONENTS = [
  { key: 'openingPlacement', label: 'Opening placement EV', blurb: 'How strong your two starting settlements were compared with the best sites still open when you picked.' },
  { key: 'resourceEfficiency', label: 'Resource efficiency', blurb: 'Cards turned into builds versus cards lost to 7-discards, theft, or left idle at the end of your turns.' },
  { key: 'boardTempo', label: 'Board & tempo control', blurb: 'Your share of board production, victory-point pace, and holding Longest Road / Largest Army.' },
  { key: 'tradingEconomy', label: 'Trading & economy', blurb: 'Bank and port ratios, player trades, income diversity, and not feeding the VP leader.' },
  { key: 'luckAdjusted', label: 'Luck-adjusted execution', blurb: 'Victory points earned versus what the dice alone should have paid for, after removing lucky or unlucky rolls.' },
] as const;

export const MISTAKE_LABEL: Record<MistakeType, string> = {
  opening_pips: 'Opening pips',
  seven_out_overholding: '7-out over-holding',
  trade_with_leader: 'Traded with leader',
  robber_misplacement: 'Robber placement',
  dead_end_road: 'Dead-end road',
  bank_trade_4to1: '4:1 bank trade',
};

const fmt = (n: number, d = 1): string => n.toFixed(d).replace(/\.0$/, '');

// ------------------------------------------------------------ chart parts
// Marks follow the dataviz spec: bars <= 24px, 4px rounded data end / square baseline,
// one hue for magnitude (sequential), gray for context, text in text tokens (never series colour).

/** Meter: a value against its own cap, in a same-hue track. */
export function Meter({ label, blurb, value, max }: { label: string; blurb: string; value: number; max: number }) {
  const [tip, setTip] = useState(false);
  const pct = Math.max(0, Math.min(1, value / max));
  return (
    <div
      className="relative grid grid-cols-[minmax(7.5rem,11rem)_1fr_3.25rem] items-center gap-x-3 rounded py-1.5 outline-offset-0 focus-visible:bg-raised"
      tabIndex={0}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${fmt(value)} out of ${max}`}
      onPointerEnter={() => setTip(true)}
      onPointerLeave={() => setTip(false)}
      onFocus={() => setTip(true)}
      onBlur={() => setTip(false)}
    >
      <span className="text-sm text-ink">
        {label} <span className="text-xs text-ink2">/ {max}</span>
      </span>
      <span className="h-3 w-full overflow-hidden rounded-r bg-track" aria-hidden>
        <span className="block h-full rounded-r bg-series" style={{ width: `${pct * 100}%` }} />
      </span>
      <span className="text-right text-base font-semibold tabular-nums text-ink">{fmt(value)}</span>
      {tip && (
        <span role="tooltip" className="pointer-events-none absolute -top-1 left-1/2 z-10 w-72 max-w-[90%] -translate-x-1/2 -translate-y-full rounded-md border border-hair bg-raised px-3 py-2 text-xs shadow-lg">
          <b className="text-sm text-ink">{fmt(value)} of {max}</b> <span className="text-ink2">({Math.round(pct * 100)}%)</span>
          <span className="mt-0.5 block text-ink2">{blurb}</span>
        </span>
      )}
    </div>
  );
}

/** Emphasis pair: expected (gray context) vs actual (accent), values at the bar tips. */
function PairChart({ title, unit, rows, caption }: { title: string; unit: string; rows: { label: string; value: number; accent: boolean }[]; caption: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value)) * 1.05;
  const [tip, setTip] = useState<number | null>(null);
  return (
    <figure className="rounded-lg border border-hair p-3">
      <figcaption className="text-sm font-semibold text-ink">{title}</figcaption>
      <div className="mt-2 flex flex-col gap-2">
        {rows.map((r, i) => {
          const p = r.value / max;
          return (
            <div
              key={r.label}
              className="relative grid grid-cols-[6.5rem_1fr] items-center gap-2 py-0.5"
              tabIndex={0}
              aria-label={`${r.label}: ${fmt(r.value)} ${unit}`}
              onPointerEnter={() => setTip(i)}
              onPointerLeave={() => setTip(null)}
              onFocus={() => setTip(i)}
              onBlur={() => setTip(null)}
            >
              <span className="text-xs text-ink2">{r.label}</span>
              <span className="relative h-4">
                <span className={cx('absolute left-0 top-0 h-4 rounded-r', r.accent ? 'bg-series' : 'bg-context')} style={{ width: `calc((100% - 3rem) * ${p})` }} />
                <span className="absolute top-0 text-sm font-semibold leading-4 tabular-nums text-ink" style={{ left: `calc((100% - 3rem) * ${p} + 6px)` }}>
                  {fmt(r.value)}
                </span>
              </span>
              {tip === i && (
                <span role="tooltip" className="pointer-events-none absolute -top-8 left-24 z-10 rounded-md border border-hair bg-raised px-2 py-1 text-xs shadow-lg">
                  <b className="text-sm text-ink">{fmt(r.value, 2)} {unit}</b> <span className="text-ink2">{r.label}</span>
                </span>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-ink2">{caption}</p>
    </figure>
  );
}

const luckCaption = (actual: number, expected: number, unit: string): string => {
  const d = actual - expected;
  if (Math.abs(d) < 0.05) return `On the dice-expected line.`;
  return `${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d))} ${unit} ${d > 0 ? 'above' : 'below'} dice expectation: ${d > 0 ? 'lucky' : 'unlucky'}.`;
};

// ---------------------------------------------------------------- mistakes

function SeverityBadge({ severity }: { severity: Mistake['severity'] }) {
  return severity === 'major' ? (
    <span className="inline-flex w-[4.5rem] items-center justify-center gap-1 rounded bg-crit px-1.5 py-0.5 text-[11px] font-semibold text-white"><span aria-hidden>▲</span> Major</span>
  ) : (
    <span className="inline-flex w-[4.5rem] items-center justify-center gap-1 rounded bg-warn px-1.5 py-0.5 text-[11px] font-semibold text-[#0b0b0b]"><span aria-hidden>●</span> Minor</span>
  );
}

function MistakeAudit({ mistakes, over, board, nameOf }: { mistakes: Mistake[]; over: GameOverPayload; board: BoardT | null; nameOf: (id: string) => string }) {
  const [filter, setFilter] = useState<MistakeType | 'all'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const counts = useMemo(() => {
    const c = new Map<MistakeType, number>();
    for (const m of mistakes) c.set(m.type, (c.get(m.type) ?? 0) + 1);
    return c;
  }, [mistakes]);
  const shown = (filter === 'all' ? mistakes : mistakes.filter((m) => m.type === filter)).slice().sort((a, b) => a.seq - b.seq);
  const major = mistakes.filter((m) => m.severity === 'major').length;

  return (
    <section aria-labelledby="audit-h">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 id="audit-h" className="text-sm font-semibold text-ink">Mistake audit</h3>
        <span className="text-xs text-ink2">{mistakes.length === 0 ? 'Nothing flagged' : `${mistakes.length} flagged · ${major} major`}</span>
      </div>
      {mistakes.length === 0 ? (
        <p className="mt-2 rounded-md border border-hair px-3 py-4 text-center text-sm text-ink2">A clean game: no over-holding, bad robber moves, dead-end roads or leader-feeding trades.</p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Filter mistakes by type">
            {(['all', ...counts.keys()] as const).map((t) => (
              <button key={t} aria-pressed={filter === t} onClick={() => setFilter(t)} className={cx('rounded-full border px-2.5 py-1 text-xs', filter === t ? 'border-series bg-track/50 text-ink' : 'border-hair text-ink2 hover:border-axis hover:text-ink')}>
                {t === 'all' ? `All ${mistakes.length}` : `${MISTAKE_LABEL[t]} ${counts.get(t)}`}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-ink2">Click a mistake to see the board as it was at that moment.</p>
          <ol className="mt-1 divide-y divide-hair rounded-md border border-hair">
            {shown.map((m) => {
              const key = `${m.seq}:${m.type}`;
              const isOpen = open === key;
              return (
                <li key={key}>
                  <button
                    aria-expanded={isOpen}
                    aria-controls={`snap-${key}`}
                    onClick={() => setOpen(isOpen ? null : key)}
                    className={cx('grid w-full grid-cols-[3.25rem_4.5rem_1fr_1rem] items-start gap-x-3 gap-y-0.5 px-3 py-2 text-left text-sm hover:bg-raised focus-visible:outline-2 focus-visible:outline-series max-sm:grid-cols-[3.25rem_1fr_1rem]', isOpen && 'bg-raised')}
                  >
                    <span className="pt-0.5 text-xs font-semibold tabular-nums text-ink2">{m.turn === 0 ? 'Setup' : `Turn ${m.turn}`}</span>
                    <SeverityBadge severity={m.severity} />
                    <span className="min-w-0 max-sm:col-span-1">
                      <span className="mr-2 text-xs font-semibold text-ink2">{MISTAKE_LABEL[m.type]}</span>
                      <span className="text-ink">{m.reason}</span>
                    </span>
                    <span aria-hidden className="pt-0.5 text-ink2">{isOpen ? '▾' : '▸'}</span>
                  </button>
                  {isOpen && (
                    <div id={`snap-${key}`}>
                      <MistakeSnapshot m={m} over={over} board={board} nameOf={nameOf} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------- modal

export function ScoreModal({ over, mePlayerId, onClose, board = null }: { over: GameOverPayload; mePlayerId: string; onClose: () => void; board?: BoardT | null }) {
  const cards = over.scorecards;
  const [pid, setPid] = useState<string>(cards.some((c) => c.playerId === mePlayerId) ? mePlayerId : (cards[0]?.playerId ?? 'summary'));

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const nameOf = (id: string): string => over.view.players.find((p) => p.id === id)?.name ?? id;
  const seatOf = (id: string): number => over.view.players.findIndex((p) => p.id === id);
  const ranked = useMemo(() => [...cards].sort((a, b) => b.total - a.total).map((c) => c.playerId), [cards]);

  if (cards.length === 0) {
    return (
      <Modal label="Scorecard" onClose={onClose}>
        <div className="p-6 text-center">
          <p className="text-ink2">Scorecards are unavailable for this game.</p>
          <Btn className="mt-4" onClick={onClose}>Close</Btn>
        </div>
      </Modal>
    );
  }
  const card: Scorecard = cards.find((c) => c.playerId === pid) ?? cards[0];
  const d = card.details;
  const earned = Math.max(0, d.finalVP - 2);
  const mistakes = over.mistakes[card.playerId] ?? [];
  const tabIds = [...cards.map((c) => c.playerId), 'summary'];
  const summary = pid === 'summary';
  const myAwards = over.awards.filter((a) => a.playerId === card.playerId);
  const onTabKey = (e: React.KeyboardEvent, i: number): void => {
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const id = tabIds[(next + tabIds.length) % tabIds.length];
    setPid(id);
    document.getElementById(`tab-${id}`)?.focus();
  };

  return (
    <Modal label="Post-game scorecard" onClose={onClose} wide>
      <div className="flex items-start justify-between gap-3 border-b border-hair px-5 py-4">
        <div>
          <h2 className="text-lg font-semibold">Post-game scorecard</h2>
          <p className="text-sm text-ink2">
            {over.winner ? `${nameOf(over.winner)} won` : 'No winner'} on turn {over.turns} · scores are 0-100 per player
          </p>
        </div>
        <Btn variant="quiet" onClick={onClose} aria-label="Close scorecard">✕</Btn>
      </div>

      <div role="tablist" aria-label="Players" className="flex gap-1 overflow-x-auto border-b border-hair px-3 pt-2">
        {cards.map((c, i) => (
          <button
            key={c.playerId}
            id={`tab-${c.playerId}`}
            role="tab"
            aria-selected={!summary && c.playerId === card.playerId}
            aria-controls="score-panel"
            tabIndex={!summary && c.playerId === card.playerId ? 0 : -1}
            onClick={() => setPid(c.playerId)}
            onKeyDown={(e) => onTabKey(e, i)}
            className={cx('flex shrink-0 items-center gap-2 rounded-t-md border-b-2 px-3 py-2 text-sm', !summary && c.playerId === card.playerId ? 'border-series bg-raised text-ink' : 'border-transparent text-ink2 hover:text-ink')}
          >
            <span className="h-3 w-3 rounded-full" style={{ background: playerColor(seatOf(c.playerId)) }} aria-hidden />
            {nameOf(c.playerId)}
            {c.details.won && <span title="Winner" aria-label="Winner">🏆</span>}
            <span className="font-semibold tabular-nums">{fmt(c.total)}</span>
          </button>
        ))}
        <button
          id="tab-summary"
          role="tab"
          aria-selected={summary}
          aria-controls="score-panel"
          tabIndex={summary ? 0 : -1}
          onClick={() => setPid('summary')}
          onKeyDown={(e) => onTabKey(e, cards.length)}
          className={cx('flex shrink-0 items-center gap-2 rounded-t-md border-b-2 px-3 py-2 text-sm', summary ? 'border-series bg-raised text-ink' : 'border-transparent text-ink2 hover:text-ink')}
        >
          <span aria-hidden>📊</span> Game summary
        </button>
      </div>

      {summary ? (
        <div id="score-panel" role="tabpanel" aria-labelledby="tab-summary" className="flex flex-col gap-6 p-5">
          <section aria-labelledby="awards-h">
            <h3 id="awards-h" className="text-sm font-semibold text-ink">Awards</h3>
            <div className="mt-2"><AwardsGrid awards={over.awards} nameOf={nameOf} seatOf={seatOf} me={mePlayerId} /></div>
          </section>
          <section aria-labelledby="dice-h">
            <h3 id="dice-h" className="text-sm font-semibold text-ink">Dice rolls</h3>
            <p className="text-xs text-ink2">How often each number came up over the whole game.</p>
            <div className="mt-2"><DiceHistogram counts={over.stats.diceCounts} expected={over.stats.diceExpected} rolls={over.stats.rolls} /></div>
          </section>
          <section aria-labelledby="table-h">
            <h3 id="table-h" className="text-sm font-semibold text-ink">Player stats</h3>
            <div className="mt-2 overflow-x-auto rounded-md border border-hair">
              <table className="w-full min-w-[34rem] text-left text-sm tabular-nums">
                <caption className="sr-only">Statistics for every player</caption>
                <thead className="text-xs text-ink2">
                  <tr>
                    {['Player', 'Dice income', 'Expected', 'Trades', 'Dev cards', 'Knights', 'Longest road', '7s rolled', 'Mistakes'].map((h, i) => (
                      <th key={h} scope="col" className={cx('px-3 py-1.5 font-medium', i > 0 && 'text-right')}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-hair">
                  {over.stats.players.map((p) => (
                    <tr key={p.playerId}>
                      <th scope="row" className="px-3 py-1.5 font-normal"><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: playerColor(seatOf(p.playerId)) }} aria-hidden />{nameOf(p.playerId)}</th>
                      <td className="px-3 py-1.5 text-right">{p.diceIncome}</td>
                      <td className="px-3 py-1.5 text-right text-ink2">{fmt(p.expectedIncome)}</td>
                      <td className="px-3 py-1.5 text-right">{p.playerTrades + p.bankTrades}</td>
                      <td className="px-3 py-1.5 text-right">{p.devCardsBought}</td>
                      <td className="px-3 py-1.5 text-right">{p.knightsPlayed}</td>
                      <td className="px-3 py-1.5 text-right">{p.longestRoad}</td>
                      <td className="px-3 py-1.5 text-right">{p.sevensRolled}</td>
                      <td className="px-3 py-1.5 text-right">{p.mistakes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
      <div id="score-panel" role="tabpanel" aria-labelledby={`tab-${card.playerId}`} className="flex flex-col gap-6 p-5">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
          <div>
            <p className="text-xs uppercase tracking-wide text-ink2">{nameOf(card.playerId)}{card.playerId === mePlayerId ? ' (you)' : ''}</p>
            <p className="leading-none">
              <span className="text-6xl font-bold tabular-nums text-ink">{fmt(card.total)}</span>
              <span className="ml-1 text-lg text-ink2">/ 100</span>
            </p>
          </div>
          <p className="pb-1 text-sm text-ink2">
            Ranked #{ranked.indexOf(card.playerId) + 1} of {cards.length} · {d.finalVP} VP{d.won ? ' · winner' : ''}
          </p>
        </div>
        {over.ratings?.[card.playerId]?.rated && (
          <div className="-mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-hair bg-raised px-3 py-2 text-sm" role="status">
            <span className="text-ink2">Rating</span>
            <span className="font-semibold tabular-nums">{over.ratings[card.playerId].before} → {over.ratings[card.playerId].after}</span>
            <Delta delta={over.ratings[card.playerId].delta} />
            <span className="text-xs text-ink2">{ratingTier(over.ratings[card.playerId].after)}</span>
          </div>
        )}
        {myAwards.length > 0 && (
          <ul className="-mt-3 flex flex-wrap gap-2" aria-label="Awards earned">
            {myAwards.map((a) => (
              <li key={a.id} className="inline-flex items-center gap-1.5 rounded-full border border-hair bg-raised px-2.5 py-1 text-xs" title={`${a.blurb} · ${a.detail}`}>
                <span aria-hidden>{a.emoji}</span> {a.title}
              </li>
            ))}
          </ul>
        )}

        <section aria-labelledby="breakdown-h">
          <h3 id="breakdown-h" className="text-sm font-semibold text-ink">Score breakdown</h3>
          <div className="mt-1 flex flex-col">
            {COMPONENTS.map((c) => (
              <Meter key={c.key} label={c.label} blurb={c.blurb} value={card.components[c.key]} max={SCORE_MAX[c.key]} />
            ))}
          </div>
        </section>

        <section aria-labelledby="luck-h">
          <h3 id="luck-h" className="text-sm font-semibold text-ink">Dice luck vs actual</h3>
          <p className="text-xs text-ink2">Each chart has its own scale. Expected = what your buildings should have produced given the rolls' odds.</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <PairChart
              title="Resource income from dice"
              unit="cards"
              rows={[
                { label: 'Dice-expected', value: d.expectedIncome, accent: false },
                { label: 'Actual', value: d.actualIncome, accent: true },
              ]}
              caption={luckCaption(d.actualIncome, d.expectedIncome, 'cards')}
            />
            <PairChart
              title="Victory points earned"
              unit="VP"
              rows={[
                { label: 'Dice-expected', value: d.expectedVP, accent: false },
                { label: 'Actual', value: earned, accent: true },
              ]}
              caption={`Luck-adjusted: ${fmt(d.luckAdjustedVP)} VP, i.e. what your play earned with the lucky or unlucky rolls taken out.`}
            />
          </div>
        </section>

        <details className="rounded-md border border-hair text-sm">
          <summary className="cursor-pointer px-3 py-2 text-ink2 hover:text-ink">Table view of every number</summary>
          <table className="w-full text-left">
            <caption className="sr-only">Score details for {nameOf(card.playerId)}</caption>
            <tbody className="divide-y divide-hair tabular-nums">
              {COMPONENTS.map((c) => (
                <tr key={c.key}><th scope="row" className="px-3 py-1.5 font-normal text-ink2">{c.label}</th><td className="px-3 py-1.5 text-right">{fmt(card.components[c.key])} / {SCORE_MAX[c.key]}</td></tr>
              ))}
              {[
                ['Final VP', String(d.finalVP)],
                ['Opening EV (share of best available)', `${fmt(d.openingEV)} (${Math.round(d.openingRelative * 100)}%)`],
                ['Cards gained / spent / wasted', `${d.resourcesGained} / ${d.resourcesSpent} / ${d.resourcesWasted}`],
                ['Average hand at end of turn', fmt(d.avgEndTurnHand)],
                ['Share of board production', `${Math.round(d.productionShare * 100)}%`],
                ['Bank trades / player trades / with VP leader', `${d.bankTrades} / ${d.playerTrades} / ${d.leaderTrades}`],
                ['Dice-expected vs actual income (cards)', `${fmt(d.expectedIncome)} vs ${d.actualIncome}`],
                ['Dice-expected vs actual VP earned', `${fmt(d.expectedVP)} vs ${earned}`],
                ['Luck-adjusted VP', fmt(d.luckAdjustedVP)],
              ].map(([k, v]) => (
                <tr key={k}><th scope="row" className="px-3 py-1.5 font-normal text-ink2">{k}</th><td className="px-3 py-1.5 text-right">{v}</td></tr>
              ))}
            </tbody>
          </table>
        </details>

        <MistakeAudit key={card.playerId} mistakes={mistakes} over={over} board={board} nameOf={nameOf} />
      </div>
      )}
    </Modal>
  );
}
