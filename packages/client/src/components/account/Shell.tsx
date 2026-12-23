import type { ReactNode } from 'react';
import { type Route, profileLink, useRoute } from '../../lib/route';
import { cx } from '../../lib/theme';
import { store, useStore } from '../../store';
import { Btn } from '../ui';
import { Avatar, RatingChip } from './bits';

const NAV: { name: Route['name']; href: string; label: string; needsAccount?: boolean }[] = [
  { name: 'play', href: '#/', label: 'Play' },
  { name: 'dashboard', href: '#/dashboard', label: 'Dashboard', needsAccount: true },
  { name: 'friends', href: '#/friends', label: 'Friends', needsAccount: true },
  { name: 'games', href: '#/games', label: 'Game archive', needsAccount: true },
  { name: 'tutorial', href: '#/tutorial', label: 'Tutorial' },
];

/** Top bar for everything outside a game: navigation, and who you are signed in as. */
export function Shell({ children }: { children: ReactNode }) {
  const route = useRoute();
  const { account } = useStore();
  const user = account?.user ?? null;
  const active = route.name === 'game' ? 'games' : route.name;

  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b border-hair bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5">
          <a href="#/" className="text-lg font-bold tracking-tight">Hex Settlers</a>
          <nav aria-label="Main" className="flex flex-1 flex-wrap gap-1">
            {NAV.filter((n) => !n.needsAccount || user).map((n) => (
              <a key={n.name} href={n.href} aria-current={active === n.name ? 'page' : undefined} className={cx('rounded-md px-3 py-1.5 text-sm', active === n.name ? 'bg-raised text-ink' : 'text-ink2 hover:text-ink')}>
                {n.label}
              </a>
            ))}
          </nav>
          {user ? (
            <div className="flex items-center gap-3">
              <a href={profileLink(user.id)} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-raised" title="Your profile">
                <Avatar user={user} size={28} />
                <span className="text-sm font-medium">{user.displayName}</span>
                <RatingChip rating={user.rating} />
              </a>
              <Btn variant="quiet" onClick={() => void store.signOut()}>Sign out</Btn>
            </div>
          ) : (
            account && <a href="#/signin" className="rounded-md bg-series px-3 py-1.5 text-sm font-medium text-white hover:bg-[#4a9bf0]">Sign in</a>
          )}
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="mx-auto w-full max-w-5xl px-4 py-4 text-xs text-ink2">
        <a href="/privacy.html" className="hover:text-ink">Privacy</a>
      </footer>
    </div>
  );
}
