import { useEffect } from 'react';
import { ArchivePage, ArchivedGamePage } from './components/account/Archive';
import { DashboardPage } from './components/account/Dashboard';
import { FriendsPage } from './components/account/Friends';
import { ProfilePage } from './components/account/Profile';
import { Shell } from './components/account/Shell';
import { SignInCard } from './components/account/SignIn';
import { GameScreen } from './components/GameScreen';
import { Lobby } from './components/Lobby';
import { RoomLobby } from './components/RoomLobby';
import { TutorialPage } from './components/Tutorial';
import { useRoute } from './lib/route';
import { cx } from './lib/theme';
import { store, useStore } from './store';

function Toast() {
  const { toast } = useStore();
  if (!toast) return null;
  return (
    <div role="alert" className={cx('fixed bottom-4 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-lg border px-4 py-2.5 text-sm shadow-xl', toast.kind === 'error' ? 'border-crit bg-[#2a1112]' : 'border-hair bg-raised')}>
      <span aria-hidden>{toast.kind === 'error' ? '⚠' : 'ℹ'}</span>
      <span>{toast.text}</span>
      <button className="text-ink2 hover:text-ink" aria-label="Dismiss" onClick={store.dismissToast}>✕</button>
    </div>
  );
}

function Pages() {
  const route = useRoute();
  switch (route.name) {
    case 'signin': return <div className="px-4 py-10"><SignInCard /></div>;
    case 'dashboard': return <DashboardPage />;
    case 'friends': return <FriendsPage />;
    case 'games': return <ArchivePage />;
    case 'tutorial': return <TutorialPage lessonId={route.lessonId} />;
    case 'game': return <ArchivedGamePage id={route.id} />;
    case 'profile': return <ProfilePage id={route.id} />;
    default: return <Lobby />;
  }
}

export function App() {
  const { room } = useStore();
  useEffect(() => store.connect(), []);

  // Google sends the browser back with ?authError=... when sign-in fails; show it once and tidy the URL.
  useEffect(() => {
    const url = new URL(window.location.href);
    const err = url.searchParams.get('authError');
    if (err) {
      store.toast(err, 'error');
      url.searchParams.delete('authError');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  }, []);

  return (
    <>
      {room ? room.status === 'lobby' ? <RoomLobby /> : <GameScreen /> : <Shell><Pages /></Shell>}
      <Toast />
    </>
  );
}
