import type { GameSummary } from '@hex/shared';
import { cx } from '../../lib/theme';
import { Delta, fmtDate, ordinal, timeAgo } from './bits';

/** Rows for a list of finished games. With `linkable`, each opens its archived scorecard. */
export function GameList({ games, linkable }: { games: GameSummary[]; linkable: boolean }) {
  return (
    <ol className="divide-y divide-hair rounded-md border border-hair">
      {games.map((g) => {
        const body = (
          <>
            <span className="w-14 shrink-0">
              <span className={cx('inline-flex rounded px-1.5 py-0.5 text-[11px] font-semibold', g.won ? 'bg-good text-[#06210b]' : 'bg-raised text-ink2')}>
                <span aria-hidden>{g.won ? '🏆 ' : ''}</span>{g.won ? 'Won' : ordinal(g.place)}
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm">
                {g.players} players · {g.mode === 'extended' ? '5-6p board' : '3-4p board'} · {g.finalVP} VP
              </span>
              <span className="block text-xs text-ink2" title={fmtDate(g.playedAt)}>
                {timeAgo(g.playedAt)}{g.winnerName && !g.won ? ` · won by ${g.winnerName}` : ''} · {g.mistakes} {g.mistakes === 1 ? 'mistake' : 'mistakes'}
              </span>
            </span>
            <span className="w-16 shrink-0 text-right">
              <span className="block text-lg font-bold leading-none tabular-nums">{Math.round(g.score)}</span>
              <span className="text-[11px] text-ink2">score</span>
            </span>
            <span className="w-20 shrink-0 text-right"><Delta delta={g.ratingDelta} rated={g.rated} /></span>
            {linkable && <span aria-hidden className="shrink-0 text-ink2">›</span>}
          </>
        );
        return (
          <li key={g.id}>
            {linkable ? (
              <a href={`#/games/${g.id}`} className="flex items-center gap-3 px-3 py-2.5 hover:bg-raised focus-visible:outline-2 focus-visible:outline-series" aria-label={`Open game from ${fmtDate(g.playedAt)}`}>{body}</a>
            ) : (
              <div className="flex items-center gap-3 px-3 py-2.5">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
