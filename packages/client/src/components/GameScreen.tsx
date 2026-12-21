import { useCallback, useMemo, useState } from 'react';
import type { Action, Resource, ResourceCounts } from '@hex/shared';
import { store, useStore } from '../store';
import { emptyCounts, nameOf, phaseLabel, whoMustAct } from '../lib/game';
import { cx } from '../lib/theme';
import { ActionDock } from './ActionDock';
import { Banners } from './Banners';
import { Board, type Armed } from './Board';
import { DiscardModal } from './DiscardModal';
import { Hand } from './Hand';
import { LogFeed } from './LogFeed';
import { PlayerPanel } from './PlayerPanel';
import { ScoreModal } from './ScoreModal';
import { TradePanel } from './TradePanel';
import { Btn, Card } from './ui';

function Dice({ dice }: { dice: [number, number] | null }) {
  if (!dice) return <span className="text-ink2">no roll yet</span>;
  return (
    <span className="inline-flex items-center gap-1" aria-label={`Rolled ${dice[0] + dice[1]}`}>
      {dice.map((d, i) => <span key={i} className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-[#f3e9cf] text-base font-bold text-[#222]">{d}</span>)}
      <span className={cx('ml-1 text-lg font-bold tabular-nums', dice[0] + dice[1] === 7 && 'text-crit')}>= {dice[0] + dice[1]}</span>
    </span>
  );
}

export function GameScreen() {
  const { room, view, board, moves, over, busy, session, log, conn, deadline, tradeDeadlines } = useStore();
  const [armed, setArmed] = useState<Armed>(null);
  const [showScore, setShowScore] = useState(true);
  const [tradeOpen, setTradeOpen] = useState(false);
  const [tradeGive, setTradeGive] = useState<ResourceCounts>(emptyCounts);
  const names = useMemo(() => Object.fromEntries((view?.players ?? []).map((p) => [p.id, p.name])), [view?.players]);
  const onAct = useCallback((a: Action): void => {
    setArmed(null);
    void store.act(a);
  }, []);

  if (!room || !view || !board || !session) return <p className="p-8 text-center text-ink2">Loading the game…</p>;
  const me = room.seats[session.seat].playerId;
  const mine = view.players.find((p) => p.id === me);
  const myTurn = whoMustAct(view).includes(me) && view.phase !== 'gameOver';
  const mustDiscard = view.phase === 'discard' ? view.pendingDiscards[me] : undefined;
  const selectTradeResource = (r: Resource): void => {
    setTradeOpen(true);
    setTradeGive((selected) => ({ ...selected, [r]: Math.min(mine?.resources?.[r] ?? 0, selected[r] + 1) }));
  };
  const closeTrade = (): void => {
    setTradeOpen(false);
    setTradeGive(emptyCounts());
  };

  return (
    <div className="flex min-h-full flex-col">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-hair bg-surface px-4 py-2.5 text-sm">
        <button className="font-bold tracking-widest hover:text-series" title="Copy room code" onClick={() => void navigator.clipboard?.writeText(room.code)}>{room.code}</button>
        <span className="text-ink2">Turn <b className="text-ink">{view.turn || 'setup'}</b></span>
        <span className="text-ink2">Phase <b className="text-ink">{phaseLabel(view)}</b></span>
        <span className="text-ink2">On deck <b className="text-ink">{nameOf(view, view.players[view.currentPlayerIndex].id)}</b></span>
        <Dice dice={view.dice} />
        <span className="flex-1" />
        {myTurn && <span className="rounded bg-series px-2 py-0.5 text-xs font-semibold text-white">Your move</span>}
        {conn !== 'connected' && <span className="rounded bg-crit px-2 py-0.5 text-xs font-semibold text-white" role="alert">Reconnecting…</span>}
        {over && <Btn variant="primary" onClick={() => setShowScore(true)}>🏆 Scorecard</Btn>}
        <Btn variant="quiet" onClick={() => void store.leave()}>Leave</Btn>
      </header>

      <main className="grid min-h-0 flex-1 gap-3 p-3 lg:grid-cols-[19rem_minmax(0,1fr)_19rem]">
        <aside aria-label="Players" className="order-2 lg:order-1"><PlayerPanel view={view} room={room} me={me} /></aside>

        <section className="order-1 flex min-w-0 flex-col gap-3 lg:order-2">
          <Banners view={view} me={me} deadline={deadline} />
          <div className="h-[min(64vh,680px)] min-h-[340px] overflow-hidden rounded-lg border border-hair">
            <Board board={board} view={view} me={me} moves={moves} armed={armed} onAct={onAct} />
          </div>
          {mine?.resources && <Hand view={view} me={me} onSelectResource={selectTradeResource} selectedResources={tradeGive} />}
          {tradeOpen && <TradePanel view={view} board={board} me={me} moves={moves} busy={busy} give={tradeGive} onGiveChange={setTradeGive} onAct={(a) => { closeTrade(); onAct(a); }} onClose={closeTrade} />}
          <ActionDock view={view} me={me} moves={moves} busy={busy} armed={armed} setArmed={setArmed} onAct={onAct} deadline={deadline} tradeDeadlines={tradeDeadlines} />
        </section>

        <aside aria-label="Log" className="order-3">
          <Card title="Game log" className="max-h-[70vh] overflow-auto p-3">
            <LogFeed log={log} names={names} />
          </Card>
        </aside>
      </main>

      {mustDiscard ? <DiscardModal need={mustDiscard} hand={mine!.resources!} busy={busy} onSubmit={(rc) => onAct({ type: 'DISCARD', playerId: me, resources: rc })} /> : null}
      {over && showScore && <ScoreModal over={over} mePlayerId={me} board={board} onClose={() => setShowScore(false)} />}
    </div>
  );
}
