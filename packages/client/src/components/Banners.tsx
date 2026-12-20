import type { PlayerId, PublicGameView } from '@hex/shared';
import { nameOf, whoMustAct } from '../lib/game';
import type { ClientState } from '../store';
import { cx } from '../lib/theme';
import { Timer } from './Timer';
import type { ReactNode } from 'react';

function Banner({ tone, icon, title, children }: { tone: 'info' | 'warn' | 'crit' | 'good'; icon: string; title: string; children?: ReactNode }) {
  return (
    <div
      role="status"
      className={cx(
        'flex items-start gap-3 rounded-lg border px-3 py-2',
        tone === 'info' && 'border-hair bg-surface',
        tone === 'warn' && 'border-warn/60 bg-warn/10',
        tone === 'crit' && 'border-crit/70 bg-crit/10',
        tone === 'good' && 'border-good/70 bg-good/10',
      )}
    >
      <span className="text-xl leading-none" aria-hidden>{icon}</span>
      <div className="min-w-0 text-sm">
        <p className="font-semibold">{title}</p>
        {children && <div className="mt-0.5 text-ink2">{children}</div>}
      </div>
    </div>
  );
}

/** Phase banners: setup, 7-out, robber, the 5-6p Special Building Phase, and the winner. */
export function Banners({ view, me, deadline = null }: { view: PublicGameView; me: PlayerId; deadline?: ClientState['deadline'] }) {
  const name = (id: PlayerId | null | undefined): string => (id === me ? 'You' : nameOf(view, id));
  const current = view.players[view.currentPlayerIndex].id;
  const acting = whoMustAct(view);

  switch (view.phase) {
    case 'setup': {
      const step = view.setup?.step === 'road' ? 'a road' : 'a settlement';
      return (
        <Banner tone="info" icon="🏁" title={`Setup: ${name(acting[0])} ${acting[0] === me ? 'place' : 'places'} ${step}`}>
          Snake draft: the second settlement collects one card from each adjacent hex.
          {deadline && (deadline.kind === 'setupSettlement' || deadline.kind === 'setupRoad') && (
            <Timer
              className="mt-2"
              endsAt={deadline.endsAt}
              totalMs={deadline.totalMs}
              label={deadline.playerIds.includes(me) ? `to place your ${deadline.kind === 'setupRoad' ? 'road' : 'settlement'}, or one is placed for you` : `for ${name(deadline.playerIds[0])}`}
            />
          )}
        </Banner>
      );
    }
    case 'discard': {
      const pending = Object.entries(view.pendingDiscards);
      return (
        <Banner tone="crit" icon="🎲" title="A 7 was rolled: discard half">
          {pending.map(([id, n]) => `${name(id)} ${n === 1 ? 'discards' : 'discard'} ${n}`).join(' · ')}. The robber moves after everyone has discarded.
        </Banner>
      );
    }
    case 'robber':
      return <Banner tone="warn" icon="🦹" title={`${name(current)} ${current === me ? 'must' : 'must'} move the robber`}>The robber blocks one hex's production and may let them steal a card.</Banner>;
    case 'steal':
      return <Banner tone="warn" icon="🫳" title={`${name(current)} ${current === me ? 'choose' : 'chooses'} who to steal from`} />;
    case 'roadBuilding':
      return <Banner tone="info" icon="🛣" title={`${name(current)}: Road Building`}>{view.freeRoads} free {view.freeRoads === 1 ? 'road' : 'roads'} left to place.</Banner>;
    case 'specialBuild': {
      const sb = view.specialBuild;
      const who = sb?.queue[sb.index];
      return (
        <Banner tone="warn" icon="🏗" title={who === me ? 'Special Building Phase: your turn to build' : `Special Building Phase: ${name(who)} may build`}>
          Roads, settlements and cities only. No trades, development cards or robber.
          {sb && (
            <span className="mt-1 flex flex-wrap items-center gap-1">
              {sb.queue.map((id, i) => (
                <span key={id} className={cx('rounded px-1.5 py-0.5 text-[11px]', i === sb.index ? 'bg-warn font-semibold text-[#0b0b0b]' : i < sb.index ? 'bg-raised line-through' : 'bg-raised')}>
                  {name(id)}
                </span>
              ))}
            </span>
          )}
        </Banner>
      );
    }
    case 'gameOver':
      return <Banner tone="good" icon="🏆" title={`${name(view.winner)} ${view.winner === me ? 'win' : 'wins'}!`}>Open the scorecard for the full breakdown.</Banner>;
    default:
      return null;
  }
}
