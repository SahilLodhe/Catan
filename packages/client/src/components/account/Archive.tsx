import { useState } from 'react';
import type { ArchivePage, ArchivedGame } from '@hex/shared';
import { api } from '../../lib/api';
import { go } from '../../lib/route';
import { cx } from '../../lib/theme';
import { useStore } from '../../store';
import { ScoreModal } from '../ScoreModal';
import { Btn } from '../ui';
import { Empty, ErrorBox, Loading, useFetch } from './bits';
import { GameList } from './GameList';
import { RequireAccount } from './SignIn';

const PAGE = 15;

function Filter<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1.5">
      <span className="text-xs uppercase tracking-wide text-ink2">{label}</span>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={value === v} onClick={() => onChange(v)} className={cx('rounded-full border px-2.5 py-1 text-xs', value === v ? 'border-series bg-track/50 text-ink' : 'border-hair text-ink2 hover:border-axis hover:text-ink')}>
          {text}
        </button>
      ))}
    </div>
  );
}

function ArchiveBody() {
  const [mode, setMode] = useState<'all' | 'standard' | 'extended'>('all');
  const [result, setResult] = useState<'all' | 'won' | 'lost'>('all');
  const [pages, setPages] = useState(1);
  const q = `/api/me/games?limit=${pages * PAGE}${mode !== 'all' ? `&mode=${mode}` : ''}${result !== 'all' ? `&result=${result}` : ''}`;
  const { data, error, loading, reload } = useFetch(() => api<ArchivePage>('GET', q), q);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Filter label="Board" value={mode} onChange={(v) => (setMode(v), setPages(1))} options={[['all', 'All'], ['standard', '3-4p'], ['extended', '5-6p']]} />
        <Filter label="Result" value={result} onChange={(v) => (setResult(v), setPages(1))} options={[['all', 'All'], ['won', 'Wins'], ['lost', 'Losses']]} />
      </div>
      {loading && !data ? (
        <Loading what="your games" />
      ) : error || !data ? (
        <ErrorBox message={error ?? 'Could not load your games'} onRetry={reload} />
      ) : data.games.length === 0 ? (
        <Empty>{data.total === 0 && mode === 'all' && result === 'all' ? 'No games yet. Finish a game while signed in and it is saved here with its full scorecard.' : 'No games match these filters.'}</Empty>
      ) : (
        <>
          <p className="text-sm text-ink2">{data.total} {data.total === 1 ? 'game' : 'games'}. Open one to see its scorecard, mistakes and board replays.</p>
          <GameList games={data.games} linkable />
          {data.games.length < data.total && <div className="text-center"><Btn disabled={loading} onClick={() => setPages(pages + 1)}>Show more</Btn></div>}
        </>
      )}
    </div>
  );
}

export function ArchivePage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <h1 className="mb-4 text-2xl font-bold">Game archive</h1>
      <RequireAccount reason="Sign in to see your past games."><ArchiveBody /></RequireAccount>
    </div>
  );
}

function OpenGame({ id }: { id: string }) {
  const { account } = useStore();
  const { data, error, loading, reload } = useFetch(() => api<ArchivedGame>('GET', `/api/games/${id}`), `game:${id}`);
  const meId = account?.user?.id;
  if (loading && !data) return <Loading what="the game" />;
  if (error || !data) return <ErrorBox message={error ?? 'Could not open this game'} onRetry={reload} />;
  const mine = Object.entries(data.accounts).find(([, uid]) => uid === meId)?.[0] ?? data.over.scorecards[0]?.playerId ?? 'p1';
  return <ScoreModal over={data.over} board={data.board} mePlayerId={mine} onClose={() => go('games')} />;
}

/** A finished game reopened from the archive: the same scorecard modal, over the list. */
export function ArchivedGamePage({ id }: { id: string }) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <RequireAccount reason="Sign in to see your past games.">
        <a href="#/games" className="text-sm text-series hover:underline">← Back to the archive</a>
        <OpenGame id={id} />
      </RequireAccount>
    </div>
  );
}
