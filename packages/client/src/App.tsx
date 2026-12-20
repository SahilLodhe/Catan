import { useEffect } from 'react';
import { GameScreen } from './components/GameScreen';
import { Lobby } from './components/Lobby';
import { RoomLobby } from './components/RoomLobby';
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

export function App() {
  const { room } = useStore();
  useEffect(() => store.connect(), []);
  return (
    <>
      {!room ? <Lobby /> : room.status === 'lobby' ? <RoomLobby /> : <GameScreen />}
      <Toast />
    </>
  );
}
