import { useState } from 'react';
import { googleSignInUrl } from '../../lib/api';
import { store, useStore } from '../../store';
import { Btn, Card } from '../ui';

/** Sign-in options the server actually offers: Google, plus a name-only dev sign-in when it is switched on. */
export function SignInCard({ reason }: { reason?: string }) {
  const { account } = useStore();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const providers = account?.providers;

  return (
    <Card className="mx-auto max-w-md p-6">
      <h2 className="text-xl font-semibold">Sign in</h2>
      <p className="mt-1 text-sm text-ink2">{reason ?? 'Keep a rating, a profile, your friends and an archive of every game you play.'}</p>

      {!providers ? (
        <p className="mt-4 text-sm text-ink2" role="status">Checking the server…</p>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          {providers.google && (
            <a href={googleSignInUrl()} className="inline-flex items-center justify-center gap-3 rounded-md border border-hair bg-[#f5f5f5] px-4 py-2.5 text-sm font-semibold text-[#1f1f1f] hover:bg-white">
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
                <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.1 5.3-4.5 7l7.3 5.7c4.3-4 6.9-9.9 6.9-17.2z" />
                <path fill="#FBBC05" d="M10.5 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.8l7.9-6.1z" />
                <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.3-5.7c-2 1.4-4.7 2.3-8.6 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
              </svg>
              Continue with Google
            </a>
          )}

          {providers.dev && (
            <form
              className="flex flex-col gap-2 rounded-md border border-dashed border-warn/60 p-3"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                const ok = await store.signInDev(name);
                setBusy(false);
                if (ok) window.location.hash = '#/dashboard';
              }}
            >
              <label htmlFor="dev-name" className="text-xs font-semibold uppercase tracking-wide text-warn">▲ Development sign-in</label>
              <p className="text-xs text-ink2">No password: anyone can claim any name. This is only offered while Google sign-in is not configured.</p>
              <div className="flex gap-2">
                <input id="dev-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} placeholder="Pick a name" className="min-w-0 flex-1 rounded-md border border-hair bg-raised px-3 py-2 text-sm outline-none focus:border-series" />
                <Btn type="submit" variant="primary" disabled={busy || name.trim().length < 2}>Sign in</Btn>
              </div>
            </form>
          )}

          {!providers.google && !providers.dev && (
            <p className="rounded-md border border-hair px-3 py-3 text-sm text-ink2">
              Sign-in is not set up on this server yet. The host needs to set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code>. You can still play as a guest.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

/** Wraps a page that needs an account: shows the sign-in card instead when there is none. */
export function RequireAccount({ children, reason }: { children: React.ReactNode; reason?: string }) {
  const { account } = useStore();
  if (!account) return <p className="py-10 text-center text-sm text-ink2" role="status">Loading…</p>;
  if (!account.user) return <SignInCard reason={reason} />;
  return <>{children}</>;
}
