import { type Dashboard as DashboardData, type StatsSummary, ratingTier } from '@hex/shared';
import { api } from '../../lib/api';
import { profileLink } from '../../lib/route';
import { COMPONENTS, MISTAKE_LABEL, Meter } from '../ScoreModal';
import { SCORE_MAX } from '@hex/shared';
import { Card } from '../ui';
import { Avatar, Delta, ErrorBox, Loading, StatTile, pct, useFetch } from './bits';
import { GameList } from './GameList';
import { RatingChart } from './RatingChart';
import { RequireAccount } from './SignIn';

/** Average of each score component, and the mistakes made most often. */
export function PerformancePanel({ stats }: { stats: StatsSummary }) {
  const worst = Object.entries(stats.mistakeTypes).sort((a, b) => b[1] - a[1]).slice(0, 4);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Average score breakdown" className="p-3">
        {stats.games === 0 ? (
          <p className="py-4 text-center text-sm text-ink2">Play a game to see your averages.</p>
        ) : (
          <div className="flex flex-col">
            {COMPONENTS.map((c) => (
              <Meter key={c.key} label={c.label} blurb={c.blurb} value={stats.components[c.key]} max={SCORE_MAX[c.key]} />
            ))}
          </div>
        )}
      </Card>
      <Card title="Where you lose points" className="p-3">
        {worst.length === 0 ? (
          <p className="py-4 text-center text-sm text-ink2">{stats.games === 0 ? 'No games yet.' : 'No mistakes flagged. Nicely played.'}</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {worst.map(([type, n]) => (
              <li key={type} className="flex items-center justify-between gap-3">
                <span>{MISTAKE_LABEL[type as keyof typeof MISTAKE_LABEL] ?? type}</span>
                <span className="tabular-nums text-ink2">{n} total · {(n / stats.games).toFixed(1)} per game</span>
              </li>
            ))}
          </ul>
        )}
        {stats.games > 0 && (
          <p className="mt-3 border-t border-hair pt-2 text-xs text-ink2">
            Dice have been {Math.abs(stats.diceLuck) < 0.5 ? 'about average' : stats.diceLuck > 0 ? `kind: ${stats.diceLuck} cards per game above expectation` : `unkind: ${Math.abs(stats.diceLuck)} cards per game below expectation`}.
          </p>
        )}
      </Card>
    </div>
  );
}

export function StatTiles({ stats }: { stats: StatsSummary }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <StatTile label="Games" value={stats.games} />
      <StatTile label="Wins" value={stats.wins} hint={stats.games ? `${pct(stats.winRate)} win rate` : undefined} />
      <StatTile label="Avg. place" value={stats.games ? stats.avgPlace : '–'} />
      <StatTile label="Avg. score" value={stats.games ? stats.avgScore : '–'} hint="out of 100" />
      <StatTile label="Best score" value={stats.games ? Math.round(stats.bestScore) : '–'} />
      <StatTile label="Avg. VP" value={stats.games ? stats.avgVP : '–'} />
    </div>
  );
}

function DashboardBody() {
  const { data, error, loading, reload } = useFetch(() => api<DashboardData>('GET', '/api/me/dashboard'), 'dashboard');
  if (loading && !data) return <Loading what="your dashboard" />;
  if (error || !data) return <ErrorBox message={error ?? 'Could not load your dashboard'} onRetry={reload} />;
  const { user, stats, ratingHistory, recent, friends } = data;
  const last = ratingHistory[ratingHistory.length - 1];

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-end gap-x-8 gap-y-3" aria-label="Your rating">
        <div className="flex items-center gap-4">
          <Avatar user={user} size={64} />
          <div>
            <p className="text-sm text-ink2">Welcome back, {user.displayName}</p>
            <p className="leading-none">
              <span className="text-6xl font-bold tabular-nums">{user.rating}</span>
              <span className="ml-2 text-lg text-ink2">{ratingTier(user.rating)}</span>
            </p>
          </div>
        </div>
        <dl className="flex gap-6 pb-1 text-sm">
          <div><dt className="text-xs uppercase tracking-wide text-ink2">Peak</dt><dd className="font-semibold tabular-nums">{user.peakRating}</dd></div>
          <div><dt className="text-xs uppercase tracking-wide text-ink2">Rated games</dt><dd className="font-semibold tabular-nums">{user.ratedGames}</dd></div>
          <div><dt className="text-xs uppercase tracking-wide text-ink2">Last game</dt><dd>{last ? <Delta delta={last.delta} /> : <span className="text-ink2">–</span>}</dd></div>
        </dl>
        <a href="#/" className="ml-auto rounded-md bg-series px-4 py-2 text-sm font-semibold text-white hover:bg-[#4a9bf0]">Play a game</a>
      </section>

      <StatTiles stats={stats} />

      <Card title="Rating history" className="p-3"><RatingChart history={ratingHistory} /></Card>

      <PerformancePanel stats={stats} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card title="Recent games" className="p-3">
          {recent.length === 0 ? <p className="py-6 text-center text-sm text-ink2">No games yet. Sign-in games are saved here automatically.</p> : <GameList games={recent} linkable />}
          {recent.length > 0 && <a href="#/games" className="mt-2 inline-block text-sm text-series hover:underline">See the full archive →</a>}
        </Card>
        <Card title="Friends" className="p-3">
          <p className="text-sm">
            <b className="tabular-nums">{friends.friends}</b> {friends.friends === 1 ? 'friend' : 'friends'}
            {friends.incoming > 0 && <a href="#/friends" className="ml-2 rounded bg-warn px-1.5 py-0.5 text-xs font-semibold text-[#0b0b0b]">● {friends.incoming} request{friends.incoming > 1 ? 's' : ''}</a>}
          </p>
          {friends.onlineNow.length > 0 ? (
            <ul className="mt-3 flex flex-col gap-2">
              {friends.onlineNow.map((f) => (
                <li key={f.id}><a href={profileLink(f.id)} className="flex items-center gap-2 text-sm hover:underline"><Avatar user={f} size={24} />{f.displayName}<span className="text-xs text-good">● online</span></a></li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-ink2">No friends online right now.</p>
          )}
          <a href="#/friends" className="mt-3 inline-block text-sm text-series hover:underline">Manage friends →</a>
        </Card>
      </div>
    </div>
  );
}

export function DashboardPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <RequireAccount reason="Sign in to see your dashboard.">
        <DashboardBody />
      </RequireAccount>
    </div>
  );
}
