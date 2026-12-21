import { useState } from 'react';
import { type Profile as ProfileData, ratingTier } from '@hex/shared';
import { ApiError, api } from '../../lib/api';
import { store, useStore } from '../../store';
import { Btn, Card } from '../ui';
import { PerformancePanel, StatTiles } from './Dashboard';
import { Avatar, ErrorBox, Loading, OnlineDot, fmtDate, useFetch } from './bits';
import { GameList } from './GameList';
import { RatingChart } from './RatingChart';
import { RequireAccount } from './SignIn';

function FriendAction({ p, reload }: { p: ProfileData; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    try {
      await fn();
      reload();
    } catch (e) {
      store.toast(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };
  const id = p.user.id;
  switch (p.relation) {
    case 'none':
      return <Btn variant="primary" disabled={busy} onClick={() => run(() => api('POST', '/api/friends', { userId: id }))}>+ Add friend</Btn>;
    case 'outgoing':
      return <Btn disabled={busy} onClick={() => run(() => api('DELETE', `/api/friends/${id}`))}>Request sent · Withdraw</Btn>;
    case 'incoming':
      return (
        <span className="flex gap-2">
          <Btn variant="primary" disabled={busy} onClick={() => run(() => api('POST', `/api/friends/${id}/accept`, {}))}>Accept request</Btn>
          <Btn disabled={busy} onClick={() => run(() => api('POST', `/api/friends/${id}/decline`, {}))}>Decline</Btn>
        </span>
      );
    case 'friend':
      return <Btn disabled={busy} onClick={() => confirm(`Remove ${p.user.displayName} from your friends?`) && run(() => api('DELETE', `/api/friends/${id}`))}>✓ Friends · Remove</Btn>;
    default:
      return null;
  }
}

/** Your own settings: display name, friend code, and deleting the account. */
function OwnSettings() {
  const { account } = useStore();
  const user = account?.user;
  const [name, setName] = useState(user?.displayName ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  if (!user) return null;
  return (
    <Card title="Your account" className="p-4">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api('PATCH', '/api/me', { displayName: name });
            await store.loadSession();
            setMsg('Saved');
          } catch (err) {
            setMsg(err instanceof ApiError ? err.message : 'Could not save');
          }
        }}
      >
        <div>
          <label htmlFor="dn" className="text-xs font-semibold uppercase tracking-wide text-ink2">Display name</label>
          <input id="dn" value={name} maxLength={24} onChange={(e) => (setName(e.target.value), setMsg(null))} className="mt-1 block w-60 rounded-md border border-hair bg-raised px-3 py-2 text-sm outline-none focus:border-series" />
        </div>
        <Btn type="submit" variant="primary" disabled={name.trim() === user.displayName || name.trim().length < 2}>Save</Btn>
        {msg && <span className="text-sm text-ink2" role="status">{msg}</span>}
      </form>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink2">Friend code</dt>
          <dd className="mt-0.5 flex items-center gap-2">
            <code className="rounded bg-raised px-2 py-1 text-base font-bold tracking-[0.2em]">{user.friendCode}</code>
            <Btn variant="quiet" onClick={() => void navigator.clipboard?.writeText(user.friendCode).then(() => setMsg('Code copied'))}>Copy</Btn>
          </dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-wide text-ink2">Signed in with</dt>
          <dd className="mt-0.5 text-ink2">{user.email} <span className="text-xs">(only visible to you)</span></dd>
        </div>
      </dl>
      <div className="mt-4 border-t border-hair pt-3">
        <Btn
          variant="danger"
          onClick={async () => {
            if (!confirm('Delete your account? Your rating, friends and game archive are removed for good.')) return;
            await api('DELETE', '/api/me');
            await store.loadSession();
            window.location.hash = '#/';
          }}
        >
          Delete my account
        </Btn>
      </div>
    </Card>
  );
}

function ProfileBody({ id }: { id: string }) {
  const { data, error, loading, reload } = useFetch(() => api<ProfileData>('GET', `/api/users/${id}`), `profile:${id}`);
  if (loading && !data) return <Loading what="profile" />;
  if (error || !data) return <ErrorBox message={error ?? 'Could not load this profile'} onRetry={reload} />;
  const { user, stats, ratingHistory, recent, relation } = data;
  const self = relation === 'self';

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Avatar user={user} size={80} />
        <div className="min-w-0">
          <h1 className="truncate text-3xl font-bold">{user.displayName}{self && <span className="ml-2 text-base font-normal text-ink2">(you)</span>}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-ink2">
            <OnlineDot online={user.online} />
            <span>Joined {fmtDate(user.joinedAt)}</span>
            <span>{user.ratedGames} rated {user.ratedGames === 1 ? 'game' : 'games'}</span>
          </p>
        </div>
        <div className="ml-auto text-right">
          <p className="leading-none"><span className="text-6xl font-bold tabular-nums">{user.rating}</span></p>
          <p className="mt-1 text-sm text-ink2">{ratingTier(user.rating)} · peak {user.peakRating}</p>
        </div>
        {!self && <div className="basis-full sm:basis-auto"><FriendAction p={data} reload={reload} /></div>}
      </header>

      {self && <OwnSettings />}
      <StatTiles stats={stats} />
      <Card title="Rating history" className="p-3"><RatingChart history={ratingHistory} /></Card>
      <PerformancePanel stats={stats} />
      <Card title={self ? 'Recent games' : 'Recent results'} className="p-3">
        {recent.length === 0 ? <p className="py-6 text-center text-sm text-ink2">No games yet.</p> : <GameList games={recent} linkable={self} />}
        {self && recent.length > 0 && <a href="#/games" className="mt-2 inline-block text-sm text-series hover:underline">See the full archive →</a>}
      </Card>
    </div>
  );
}

export function ProfilePage({ id }: { id: string | null }) {
  const { account } = useStore();
  const target = id ?? account?.user?.id ?? null;
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <RequireAccount reason="Sign in to view profiles.">{target ? <ProfileBody key={target} id={target} /> : <Loading what="profile" />}</RequireAccount>
    </div>
  );
}
