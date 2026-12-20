import { useState } from 'react';
import { type Action, type Board, COSTS, type PlayerId, type PublicGameView, RESOURCES, type Resource } from '@hex/shared';
import type { ClientState } from '../store';
import { costText, emptyCounts, hasMove, missingFor, nameOf, whoMustAct } from '../lib/game';
import { DEV_DESC, DEV_LABEL, RES, cx } from '../lib/theme';
import type { Armed } from './Board';
import { CounterOffer } from './CounterOffer';
import { Timer } from './Timer';
import { TradePanel } from './TradePanel';
import { YearOfPlentyPicker } from './YearOfPlenty';
import { Btn, Card } from './ui';

const BUILDS = [
  { key: 'road', type: 'BUILD_ROAD', label: 'Road', icon: '🛣', cost: COSTS.road },
  { key: 'settlement', type: 'BUILD_SETTLEMENT', label: 'Settlement', icon: '🏠', cost: COSTS.settlement },
  { key: 'city', type: 'BUILD_CITY', label: 'City', icon: '🏙', cost: COSTS.city },
] as const;

interface Props {
  view: PublicGameView;
  board: Board;
  me: PlayerId;
  moves: Action[];
  busy: boolean;
  armed: Armed;
  setArmed: (a: Armed) => void;
  onAct: (a: Action) => void;
  deadline?: ClientState['deadline'];
}

function ResourcePick({ value, onPick, disabled }: { value: Resource | null; onPick: (r: Resource) => void; disabled?: (r: Resource) => boolean }) {
  return (
    <span className="inline-flex gap-1">
      {RESOURCES.map((r) => (
        <button key={r} title={RES[r].label} aria-label={RES[r].label} aria-pressed={value === r} disabled={disabled?.(r)} onClick={() => onPick(r)} className={cx('h-8 w-8 rounded-md border text-lg disabled:opacity-30', value === r ? 'border-series bg-track/50' : 'border-hair bg-raised hover:border-axis')}>
          {RES[r].emoji}
        </button>
      ))}
    </span>
  );
}

function TradeStatus({ view, me, moves, busy, onAct, deadline }: Pick<Props, 'view' | 'me' | 'moves' | 'busy' | 'onAct' | 'deadline'>) {
  const [countering, setCountering] = useState(false);
  const t = view.pendingTrade;
  if (!t) return null;
  const fmt = (rc: Record<string, number>): string => RESOURCES.filter((r) => rc[r] > 0).map((r) => `${rc[r]}${RES[r].emoji}`).join(' ');
  const mine = view.players.find((x) => x.id === me);
  const hand = mine?.resources ?? emptyCounts();
  const mineToAnswer = t.to.includes(me) && t.responses[me] === 'pending';
  const isCounter = t.counterBy !== undefined;
  const canAccept = hasMove(moves, 'ACCEPT_TRADE');
  const short = missingFor(hand, t.get);
  const clock = deadline?.kind === 'trade' && deadline.playerIds.some((id) => id === me) ? deadline : null;
  return (
    <div className="rounded-md border border-series/60 bg-track/20 p-3 text-sm" role="status">
      {isCounter ? (
        <p>
          <b>{t.counterBy === me ? 'You countered' : `${nameOf(view, t.counterBy)} countered`}</b>: {t.from === me ? 'you give' : `${nameOf(view, t.from)} gives`} {fmt(t.give)} and {t.from === me ? 'get' : 'gets'} {fmt(t.get)}
        </p>
      ) : (
        <p>
          <b>{t.from === me ? 'You offer' : `${nameOf(view, t.from)} offers`}</b> {fmt(t.give)} for {fmt(t.get)}
        </p>
      )}
      {!isCounter && (
        <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-ink2">
          {t.to.map((id) => (
            <span key={id}>
              {id === me ? 'You' : nameOf(view, id)}: {t.responses[id] === 'accepted' ? '✔ accepted' : t.responses[id] === 'rejected' ? '✖ declined' : '… thinking'}
            </span>
          ))}
        </p>
      )}
      {clock && <Timer className="mt-2" endsAt={clock.endsAt} totalMs={clock.totalMs} label={isCounter ? 'to answer the counter' : 'to answer, or it is declined'} />}
      <div className="mt-2 flex flex-wrap gap-2">
        {mineToAnswer && !isCounter && (
          <>
            <Btn variant="primary" disabled={busy || !canAccept} title={canAccept ? undefined : `You need ${costText(short)} more`} onClick={() => onAct({ type: 'ACCEPT_TRADE', playerId: me, tradeId: t.id })}>Accept</Btn>
            <Btn disabled={busy || countering} onClick={() => setCountering(true)}>↔ Counter</Btn>
            <Btn disabled={busy} onClick={() => onAct({ type: 'REJECT_TRADE', playerId: me, tradeId: t.id })}>Decline</Btn>
          </>
        )}
        {t.from === me && (
          <>
            {moves.filter((m): m is Extract<Action, { type: 'CONFIRM_TRADE' }> => m.type === 'CONFIRM_TRADE').map((m) => (
              <Btn key={m.withPlayer} variant="primary" disabled={busy} onClick={() => onAct(m)}>{isCounter ? 'Accept counter' : `Trade with ${nameOf(view, m.withPlayer)}`}</Btn>
            ))}
            <Btn disabled={busy} onClick={() => onAct({ type: 'CANCEL_TRADE', playerId: me, tradeId: t.id })}>{isCounter ? 'Decline counter' : 'Cancel offer'}</Btn>
          </>
        )}
      </div>
      {mineToAnswer && !isCounter && !canAccept && <p className="mt-1.5 text-xs text-warn">▲ You can't accept: you need {costText(short)} more. You can still counter or decline.</p>}
      {t.from === me && isCounter && moves.every((m) => m.type !== 'CONFIRM_TRADE') && <p className="mt-1.5 text-xs text-warn">▲ You can't accept this counter: one of you no longer holds the cards.</p>}
      {mineToAnswer && !isCounter && countering && <CounterOffer t={t} me={me} hand={hand} busy={busy} onSend={(a) => { setCountering(false); onAct(a); }} onClose={() => setCountering(false)} />}
    </div>
  );
}

export function ActionDock(p: Props) {
  const { view, board, me, moves, busy, armed, setArmed, onAct, deadline } = p;
  const [trading, setTrading] = useState(false);
  const [picker, setPicker] = useState<null | 'yop' | 'mono'>(null);
  const [mono, setMono] = useState<Resource | null>(null);

  const mine = view.players.find((x) => x.id === me)!;
  const hand = mine.resources ?? emptyCounts();
  const has = (t: Action['type']): boolean => hasMove(moves, t);
  const acting = whoMustAct(view);
  const act = (a: Action): void => {
    setPicker(null);
    onAct(a);
  };
  const waiting = acting.length > 0 && !acting.includes(me);
  const canBuildAny = BUILDS.some((b) => has(b.type));
  const stealMoves = moves.filter((m): m is Extract<Action, { type: 'STEAL' }> => m.type === 'STEAL');

  const buildRow = (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Build">
      {BUILDS.map((b) => {
        const legal = has(b.type);
        const short = missingFor(hand, b.cost);
        const why = legal ? `Cost: ${costText(b.cost)}` : Object.keys(short).length ? `Need ${costText(short)} more` : b.key === 'city' ? 'You have no settlement to upgrade' : 'No legal spot';
        return (
          <Btn key={b.key} disabled={!legal || busy} title={why} aria-pressed={armed === b.key} onClick={() => setArmed(armed === b.key ? null : b.key)} className={cx(armed === b.key && 'border-series bg-track/50')}>
            <span aria-hidden>{b.icon}</span> {b.label} <span className="text-xs text-ink2">{costText(b.cost)}</span>
          </Btn>
        );
      })}
    </div>
  );

  let body: React.ReactNode;
  switch (view.phase) {
    case 'setup':
      body = <p className="text-sm">{waiting ? `Waiting for ${nameOf(view, acting[0])}…` : view.setup?.step === 'road' ? 'Click a highlighted edge to place your road.' : 'Click a highlighted corner to place your settlement.'}</p>;
      break;
    case 'roll':
      body = waiting ? (
        <p className="text-sm text-ink2">Waiting for {nameOf(view, acting[0])} to roll…</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="primary" className="px-5 py-2.5 text-base" disabled={busy || !has('ROLL_DICE')} onClick={() => act({ type: 'ROLL_DICE', playerId: me })}>🎲 Roll dice</Btn>
          {has('PLAY_KNIGHT') && <Btn disabled={busy} onClick={() => act({ type: 'PLAY_KNIGHT', playerId: me })}>⚔ Play Knight first</Btn>}
        </div>
      );
      break;
    case 'discard':
      body = <p className="text-sm">{view.pendingDiscards[me] ? `Discard ${view.pendingDiscards[me]} cards in the dialog.` : `Waiting for ${acting.map((id) => nameOf(view, id)).join(', ')} to discard…`}</p>;
      break;
    case 'robber':
      body = <p className="text-sm">{has('MOVE_ROBBER') ? 'Click a highlighted hex to move the robber.' : `Waiting for ${nameOf(view, acting[0])} to move the robber…`}</p>;
      break;
    case 'steal':
      body = stealMoves.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm">Steal from:</span>
          {stealMoves.map((m) => (
            <Btn key={m.victim} disabled={busy} onClick={() => act(m)}>{nameOf(view, m.victim)} <span className="text-xs text-ink2">({view.players.find((x) => x.id === m.victim)?.resourceCount} cards)</span></Btn>
          ))}
        </div>
      ) : (
        <p className="text-sm text-ink2">Waiting for {nameOf(view, acting[0])} to steal…</p>
      );
      break;
    case 'roadBuilding':
      body = <p className="text-sm">{has('BUILD_ROAD') ? `Place ${view.freeRoads} free ${view.freeRoads === 1 ? 'road' : 'roads'}: click a highlighted edge.` : `Waiting for ${nameOf(view, acting[0])}…`}</p>;
      break;
    case 'specialBuild':
      body = waiting ? (
        <p className="text-sm text-ink2">Waiting for {nameOf(view, acting[0])} to finish special building…</p>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm">{canBuildAny ? 'Build now, then press Done. Trades and development cards are not allowed.' : 'Nothing you can afford right now.'}</p>
          {buildRow}
          <div><Btn variant="primary" disabled={busy} onClick={() => act({ type: 'END_SPECIAL_BUILD', playerId: me })}>Done building</Btn></div>
        </div>
      );
      break;
    case 'main': {
      if (waiting && !view.pendingTrade) {
        body = <p className="text-sm text-ink2">{nameOf(view, acting[0])} is taking their turn…</p>;
        break;
      }
      const devTypes = [...new Set((mine.devCards ?? []).map((c) => c.type))].filter((t) => t !== 'victoryPoint');
      const myTurn = acting.includes(me) && !view.pendingTrade;
      body = (
        <div className="flex flex-col gap-3">
          <TradeStatus view={view} me={me} moves={moves} busy={busy} onAct={act} deadline={deadline} />
          {myTurn && (
            <>
              {buildRow}
              <div className="flex flex-wrap items-center gap-2">
                <Btn disabled={busy || !has('BUY_DEV_CARD')} title={`Draw one random card (Knight, Road Building, Year of Plenty, Monopoly or Victory Point). Cost: ${costText(COSTS.devCard)} · ${view.devDeckCount} left in the deck`} onClick={() => act({ type: 'BUY_DEV_CARD', playerId: me })}>
                  🃏 Buy dev card <span className="text-xs text-ink2">{costText(COSTS.devCard)}</span>
                </Btn>
                <Btn disabled={busy} onClick={() => setTrading(true)}>🤝 Trade</Btn>
                {devTypes.map((t) => {
                  const type = ({ knight: 'PLAY_KNIGHT', roadBuilding: 'PLAY_ROAD_BUILDING', yearOfPlenty: 'PLAY_YEAR_OF_PLENTY', monopoly: 'PLAY_MONOPOLY' } as Record<string, Action['type']>)[t];
                  const ok = has(type);
                  return (
                    <Btn key={t} disabled={!ok || busy} title={ok ? `${DEV_LABEL[t]}: ${DEV_DESC[t]}` : `${DEV_LABEL[t]}: not playable now (bought this turn, or one already played)`} onClick={() => (t === 'yearOfPlenty' ? setPicker(picker === 'yop' ? null : 'yop') : t === 'monopoly' ? (setMono(null), setPicker(picker === 'mono' ? null : 'mono')) : act({ type, playerId: me } as Action))}>
                      Play {DEV_LABEL[t]}
                    </Btn>
                  );
                })}
                <span className="flex-1" />
                <Btn variant="primary" disabled={busy || !has('END_TURN')} onClick={() => act({ type: 'END_TURN', playerId: me })}>End turn</Btn>
              </div>
              {devTypes.length > 0 && (
                <ul className="flex flex-col gap-0.5 text-xs text-ink2" aria-label="What your development cards do">
                  {devTypes.map((t) => (
                    <li key={t}><b className="text-ink">{DEV_LABEL[t]}:</b> {DEV_DESC[t]}</li>
                  ))}
                </ul>
              )}
              {picker === 'yop' && <YearOfPlentyPicker busy={busy} onTake={(a, b) => act({ type: 'PLAY_YEAR_OF_PLENTY', playerId: me, resources: [a, b] })} />}
              {picker === 'mono' && (
                <div className="flex flex-wrap items-center gap-2 rounded-md bg-raised p-2 text-sm">
                  Everyone gives you all their:
                  <ResourcePick value={mono} onPick={setMono} />
                  <Btn variant="primary" disabled={!mono || busy} onClick={() => act({ type: 'PLAY_MONOPOLY', playerId: me, resource: mono! })}>Monopolize</Btn>
                </div>
              )}
            </>
          )}
        </div>
      );
      break;
    }
    case 'gameOver':
      body = <p className="text-sm">The game is over.</p>;
      break;
  }

  return (
    <Card className="p-3">
      {body}
      {trading && <TradePanel view={view} board={board} me={me} moves={moves} busy={busy} onAct={(a) => { setTrading(false); act(a); }} onClose={() => setTrading(false)} />}
    </Card>
  );
}
