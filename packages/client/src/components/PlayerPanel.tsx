import type { PlayerId, PublicGameView, RoomView } from '@hex/shared';
import { whoMustAct } from '../lib/game';
import { RatingChip } from './account/bits';
import { cx, playerColor } from '../lib/theme';
import { Chip } from './ui';

export function PlayerPanel({ view, room, me }: { view: PublicGameView; room: RoomView; me: PlayerId }) {
  const acting = new Set(whoMustAct(view));
  const sbpQueue = view.specialBuild?.queue ?? [];
  return (
    <ul className="flex flex-col gap-2">
      {view.players.map((p, i) => {
        const seat = room.seats[i];
        const mine = p.id === me;
        const vp = view.vp.public[p.id];
        const own = view.vp.total[p.id];
        const hidden = own !== undefined ? own - vp : 0;
        const turn = view.players[view.currentPlayerIndex].id === p.id;
        return (
          <li key={p.id} className={cx('rounded-lg border bg-surface p-2.5', acting.has(p.id) ? 'border-white/70' : 'border-hair')} aria-current={turn ? 'true' : undefined}>
            <div className="flex items-center gap-2">
              <span className="h-3.5 w-3.5 shrink-0 rounded-full ring-2 ring-black/40" style={{ background: playerColor(i) }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{p.name}</span>
              {seat.rating != null && <RatingChip rating={seat.rating} />}
              {mine && <Chip tone="blue">You</Chip>}
              {seat.kind === 'bot' && <Chip>Bot</Chip>}
              {seat.botFilled && <Chip tone="warn" title="Disconnected: a bot is playing this seat">Bot-filled</Chip>}
              {seat.kind === 'human' && !seat.connected && !seat.botFilled && <Chip tone="crit">Away</Chip>}
              <span className="text-lg font-bold tabular-nums" title={hidden ? `${vp} public + ${hidden} hidden VP cards` : 'Victory points'}>
                {own ?? vp}
                <span className="text-xs font-normal text-ink2"> VP</span>
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink2">
              <span title="Resource cards in hand">🂠 {p.resourceCount}</span>
              <span title="Development cards">🃏 {p.devCardCount}</span>
              <span title="Knights played">⚔ {p.knightsPlayed}</span>
              <span title="Roads / settlements / cities left">
                🛣 {p.roadsLeft} · 🏠 {p.settlementsLeft} · 🏙 {p.citiesLeft}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {view.longestRoad.holder === p.id && <Chip tone="warn">🛣 Longest Road {view.longestRoad.lengths[p.id]}</Chip>}
              {view.largestArmy.holder === p.id && <Chip tone="warn">⚔ Largest Army</Chip>}
              {turn && view.phase !== 'gameOver' && <Chip tone="blue">{view.phase === 'specialBuild' ? 'Turn ended' : 'Turn'}</Chip>}
              {view.phase === 'specialBuild' && acting.has(p.id) && <Chip tone="warn">Special building</Chip>}
              {view.phase === 'specialBuild' && !acting.has(p.id) && sbpQueue.includes(p.id) && view.specialBuild && sbpQueue.indexOf(p.id) > view.specialBuild.index && <Chip>Queued</Chip>}
              {view.pendingDiscards[p.id] ? <Chip tone="crit">Must discard {view.pendingDiscards[p.id]}</Chip> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
