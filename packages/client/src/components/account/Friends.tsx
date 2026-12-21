import { useState } from 'react';
import type { FriendEntry } from '@hex/shared';
import { ApiError, api } from '../../lib/api';
import { profileLink } from '../../lib/route';
import { store, useStore } from '../../store';
import { Btn, Card } from '../ui';
import { Avatar, Empty, ErrorBox, Loading, OnlineDot, RatingChip, useFetch } from './bits';
import { RequireAccount } from './SignIn';

function Row({ f, children }: { f: FriendEntry; children: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      <a href={profileLink(f.user.id)} className="flex min-w-0 flex-1 items-center gap-3 hover:underline">
        <Avatar user={f.user} size={36} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{f.user.displayName}</span>
          <OnlineDot online={f.user.online} />
        </span>
      </a>
      <RatingChip rating={f.user.rating} />
      <span className="flex gap-2">{children}</span>
    </li>
  );
}

function FriendsBody() {
  const { account } = useStore();
  const { data, error, loading, reload } = useFetch(() => api<FriendEntry[]>('GET', '/api/friends'), 'friends');
  const [code, setCode] = useState('');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const me = account?.user;

  const act = async (fn: () => Promise<unknown>, done?: string): Promise<void> => {
    setBusy(true);
    try {
      await fn();
      if (done) setNote({ ok: true, text: done });
      reload();
    } catch (e) {
      setNote({ ok: false, text: e instanceof ApiError ? e.message : 'Something went wrong' });
    } finally {
      setBusy(false);
    }
  };

  const friends = data?.filter((f) => f.status === 'friend') ?? [];
  const incoming = data?.filter((f) => f.status === 'incoming') ?? [];
  const outgoing = data?.filter((f) => f.status === 'outgoing') ?? [];
  const online = friends.filter((f) => f.user.online).length;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Add a friend" className="p-4">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const r = await api<{ status: string; user: { displayName: string } }>('POST', '/api/friends', { code });
                setCode('');
                setNote({ ok: true, text: r.status === 'friend' ? `You and ${r.user.displayName} are now friends` : `Request sent to ${r.user.displayName}` });
              });
            }}
          >
            <label htmlFor="fc" className="sr-only">Friend code</label>
            <input id="fc" value={code} onChange={(e) => (setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')), setNote(null))} maxLength={8} placeholder="FRIEND CODE" className="min-w-0 flex-1 rounded-md border border-hair bg-raised px-3 py-2 text-sm font-semibold tracking-[0.2em] outline-none placeholder:font-normal placeholder:tracking-normal focus:border-series" />
            <Btn type="submit" variant="primary" disabled={busy || code.length !== 8}>Send request</Btn>
          </form>
          {note && <p role="status" className={`mt-2 text-sm ${note.ok ? 'text-good' : 'text-crit'}`}><span aria-hidden>{note.ok ? '✔' : '▲'}</span> {note.text}</p>}
        </Card>
        <Card title="Your friend code" className="p-4">
          <p className="text-sm text-ink2">Share this so friends can find you.</p>
          <p className="mt-2 flex items-center gap-3">
            <code className="rounded bg-raised px-3 py-1.5 text-2xl font-bold tracking-[0.25em]">{me?.friendCode}</code>
            <Btn variant="quiet" onClick={() => void navigator.clipboard?.writeText(me?.friendCode ?? '').then(() => store.toast('Friend code copied', 'info'))}>Copy</Btn>
          </p>
        </Card>
      </div>

      {loading && !data ? (
        <Loading what="friends" />
      ) : error || !data ? (
        <ErrorBox message={error ?? 'Could not load friends'} onRetry={reload} />
      ) : (
        <>
          {incoming.length > 0 && (
            <Card title={`Requests (${incoming.length})`}>
              <ul className="divide-y divide-hair">
                {incoming.map((f) => (
                  <Row key={f.user.id} f={f}>
                    <Btn variant="primary" disabled={busy} onClick={() => act(() => api('POST', `/api/friends/${f.user.id}/accept`, {}), `You and ${f.user.displayName} are now friends`)}>Accept</Btn>
                    <Btn disabled={busy} onClick={() => act(() => api('POST', `/api/friends/${f.user.id}/decline`, {}))}>Decline</Btn>
                  </Row>
                ))}
              </ul>
            </Card>
          )}
          <Card title={`Friends (${friends.length}${online ? ` · ${online} online` : ''})`}>
            {friends.length === 0 ? (
              <div className="p-3"><Empty>No friends yet. Add someone with their friend code.</Empty></div>
            ) : (
              <ul className="divide-y divide-hair">
                {friends.map((f) => (
                  <Row key={f.user.id} f={f}>
                    <Btn variant="quiet" disabled={busy} onClick={() => confirm(`Remove ${f.user.displayName}?`) && act(() => api('DELETE', `/api/friends/${f.user.id}`))}>Remove</Btn>
                  </Row>
                ))}
              </ul>
            )}
          </Card>
          {outgoing.length > 0 && (
            <Card title={`Waiting for a reply (${outgoing.length})`}>
              <ul className="divide-y divide-hair">
                {outgoing.map((f) => (
                  <Row key={f.user.id} f={f}>
                    <Btn variant="quiet" disabled={busy} onClick={() => act(() => api('DELETE', `/api/friends/${f.user.id}`))}>Withdraw</Btn>
                  </Row>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

export function FriendsPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <h1 className="mb-4 text-2xl font-bold">Friends</h1>
      <RequireAccount reason="Sign in to add friends."><FriendsBody /></RequireAccount>
    </div>
  );
}
