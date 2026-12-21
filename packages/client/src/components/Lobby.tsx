import { useState } from 'react';
import type { SeatConfig } from '@hex/shared';
import { savedName, store, useStore } from '../store';
import { cx } from '../lib/theme';
import { Avatar, RatingChip } from './account/bits';
import { Btn, Card } from './ui';

type Mode = 'standard' | 'extended';
type Fill = 'open' | 'bot-easy' | 'bot-medium';

const MODES: Record<Mode, { title: string; blurb: string; counts: number[]; hexes: string }> = {
  standard: { title: '3-4 players', blurb: 'Classic board: 19 hexes, 54 intersections.', counts: [3, 4], hexes: '19 hexes' },
  extended: { title: '5-6 players', blurb: 'Extended board: 30 hexes, 80 intersections. The Special Building Phase is optional.', counts: [5, 6], hexes: '30 hexes' },
};

export function Lobby() {
  const { conn, resuming, account } = useStore();
  const me = account?.user ?? null;
  const [name, setName] = useState(savedName());
  const [mode, setMode] = useState<Mode>('standard');
  const [seats, setSeats] = useState(4);
  const [fill, setFill] = useState<Fill>('bot-medium');
  const [sbp, setSbp] = useState(true);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const offline = conn !== 'connected';
  const cleanName = name.trim() || 'Player';
  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const pickMode = (m: Mode): void => {
    setMode(m);
    setSeats(MODES[m].counts.includes(seats) ? seats : MODES[m].counts[m === 'standard' ? 1 : 1]);
  };

  return (
    <div className="mx-auto flex min-h-full max-w-3xl flex-col justify-center gap-6 px-4 py-10">
      <header className="text-center">
        <h1 className="text-4xl font-bold tracking-tight">Hex Settlers</h1>
        <p className="mt-2 text-ink2">Real-time hex-board strategy with bots, post-game scorecards and a mistake audit.</p>
      </header>

      {resuming && <p className="text-center text-sm text-ink2">Rejoining your game…</p>}

      {me ? (
        <Card className="flex items-center gap-3 p-4">
          <Avatar user={me} size={40} />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink2">Playing as</p>
            <p className="truncate font-semibold">{me.displayName} <RatingChip rating={me.rating} className="ml-1 align-middle" /></p>
          </div>
          <a href="#/dashboard" className="text-sm text-series hover:underline">Dashboard</a>
        </Card>
      ) : (
        <Card className="p-4">
          <label htmlFor="name" className="text-xs font-semibold uppercase tracking-wide text-ink2">Your name</label>
          <input id="name" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} placeholder="Player" className="mt-1.5 w-full rounded-md border border-hair bg-raised px-3 py-2 text-ink outline-none placeholder:text-ink2 focus:border-series" />
          {account && (account.providers.google || account.providers.dev) && (
            <p className="mt-2 text-xs text-ink2">Playing as a guest: no rating or archive. <a href="#/signin" className="text-series hover:underline">Sign in</a> to keep both.</p>
          )}
        </Card>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Card title="Create a room" className="flex flex-col gap-4 p-4">
          <div role="radiogroup" aria-label="Board size" className="flex flex-col gap-2">
            {(Object.keys(MODES) as Mode[]).map((m) => (
              <button key={m} role="radio" aria-checked={mode === m} onClick={() => pickMode(m)} className={cx('rounded-lg border p-3 text-left', mode === m ? 'border-series bg-track/30' : 'border-hair bg-raised hover:border-axis')}>
                <span className="block font-semibold">{MODES[m].title}</span>
                <span className="block text-xs text-ink2">{MODES[m].blurb}</span>
              </button>
            ))}
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-ink2">Seats</p>
            <div className="mt-1.5 flex gap-2" role="radiogroup" aria-label="Number of seats">
              {MODES[mode].counts.map((n) => (
                <button key={n} role="radio" aria-checked={seats === n} onClick={() => setSeats(n)} className={cx('h-10 w-14 rounded-md border text-lg font-semibold', seats === n ? 'border-series bg-track/40' : 'border-hair bg-raised hover:border-axis')}>{n}</button>
              ))}
            </div>
          </div>
          {mode === 'extended' && (
            <div role="radiogroup" aria-label="Special Building Phase">
              <p className="text-xs font-semibold uppercase tracking-wide text-ink2">Special Building Phase?</p>
              <div className="mt-1.5 flex gap-2">
                {([[true, 'Yes'], [false, 'No']] as const).map(([v, label]) => (
                  <button key={label} role="radio" aria-checked={sbp === v} onClick={() => setSbp(v)} className={cx('h-10 w-20 rounded-md border font-semibold', sbp === v ? 'border-series bg-track/40' : 'border-hair bg-raised hover:border-axis')}>{label}</button>
                ))}
              </div>
              <p className="mt-1 text-xs text-ink2">{sbp ? 'After each turn, every other player gets a build-only turn (roads, settlements, cities; no trades or dev cards).' : 'Normal Catan turns: no build-only turns between players.'}</p>
            </div>
          )}
          <div>
            <label htmlFor="fill" className="text-xs font-semibold uppercase tracking-wide text-ink2">Other seats</label>
            <select id="fill" value={fill} onChange={(e) => setFill(e.target.value as Fill)} className="mt-1.5 w-full rounded-md border border-hair bg-raised px-3 py-2 text-sm">
              <option value="open">Open: invite friends with the room code</option>
              <option value="bot-easy">Easy bots</option>
              <option value="bot-medium">Medium bots</option>
            </select>
            <p className="mt-1 text-xs text-ink2">You can add or remove bots seat by seat in the next screen.</p>
          </div>
          <Btn variant="primary" className="py-2.5" disabled={offline || busy} onClick={() => run(() => store.createRoom(cleanName, seats, Array<SeatConfig>(seats - 1).fill(fill), mode === 'extended' ? { specialBuildPhase: sbp } : {}))}>
            Create room
          </Btn>
        </Card>

        <Card title="Join with a room code" className="flex flex-col gap-4 p-4">
          <div>
            <label htmlFor="code" className="text-xs font-semibold uppercase tracking-wide text-ink2">Room code</label>
            <input id="code" value={code} maxLength={5} autoCapitalize="characters" spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} placeholder="ABCDE" className="mt-1.5 w-full rounded-md border border-hair bg-raised px-3 py-2 text-center text-2xl font-bold tracking-[0.4em] text-ink outline-none placeholder:text-axis focus:border-series" />
          </div>
          <Btn variant="primary" className="py-2.5" disabled={offline || busy || code.length !== 5} onClick={() => run(() => store.joinRoom(code, cleanName))}>
            Join room
          </Btn>
          <p className="text-sm text-ink2">Ask the host for their 5-character code. If you get disconnected, reopening this page puts you straight back in your seat.</p>
        </Card>
      </div>

      {offline && <p className="text-center text-sm text-warn" role="alert">{conn === 'connecting' ? 'Connecting to the game server…' : 'Cannot reach the game server. Retrying…'}</p>}
    </div>
  );
}
