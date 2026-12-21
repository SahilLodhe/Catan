import { useState } from 'react';
import type { RoomView, SeatConfig, SeatView } from '@hex/shared';
import { store, useStore } from '../store';
import { cx, playerColor } from '../lib/theme';
import { RatingChip } from './account/bits';
import { Btn, Card, Chip } from './ui';

const seatCurrent = (s: SeatView): SeatConfig => (s.kind === 'bot' ? (s.botKind === 'easy' ? 'bot-easy' : 'bot-medium') : 'open');

function SeatRow({ seat, room, isHost, mine }: { seat: SeatView; room: RoomView; isHost: boolean; mine: boolean }) {
  const cur = seatCurrent(seat);
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-lg border border-hair bg-raised px-3 py-2.5">
      <span className="h-4 w-4 rounded-full ring-2 ring-black/40" style={{ background: playerColor(seat.index) }} aria-hidden />
      <span className="w-6 text-xs tabular-nums text-ink2">#{seat.index + 1}</span>
      <span className="min-w-0 flex-1">
        <span className={cx('flex items-center gap-2 truncate font-medium', seat.kind === 'open' && 'text-ink2')}>
          {seat.userId ? <a href={`#/profile/${seat.userId}`} className="truncate hover:underline" onClick={(e) => e.stopPropagation()}>{seat.name}</a> : <span className="truncate">{seat.name}</span>}
          {seat.rating != null && <RatingChip rating={seat.rating} />}
        </span>
        <span className="mt-0.5 flex gap-1">
          {seat.index === room.hostSeat && <Chip tone="blue">Host</Chip>}
          {mine && <Chip tone="blue">You</Chip>}
          {seat.kind === 'human' && (seat.connected ? <Chip>Connected</Chip> : <Chip tone="crit">Disconnected</Chip>)}
          {seat.kind === 'bot' && <Chip>Bot</Chip>}
          {seat.kind === 'human' && seat.userId == null && <Chip title="Not signed in: this game will not be rated">Guest</Chip>}
        </span>
      </span>
      {isHost && seat.kind !== 'human' && (
        <div role="radiogroup" aria-label={`Seat ${seat.index + 1}`} className="flex overflow-hidden rounded-md border border-hair">
          {([['open', 'Open'], ['bot-easy', 'Easy bot'], ['bot-medium', 'Medium bot']] as const).map(([v, label]) => (
            <button key={v} role="radio" aria-checked={cur === v} onClick={() => cur !== v && store.configureSeat(seat.index, v)} className={cx('px-2.5 py-1.5 text-xs font-medium', cur === v ? 'bg-series text-white' : 'bg-surface text-ink2 hover:text-ink')}>
              {label}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

export function RoomLobby() {
  const { room, session } = useStore();
  const [copied, setCopied] = useState(false);
  if (!room || !session) return null;
  const isHost = session.seat === room.hostSeat;
  const open = room.seats.filter((s) => s.kind === 'open').length;
  const away = room.seats.find((s) => s.kind === 'human' && !s.connected);
  const bots = room.seats.filter((s) => s.kind === 'bot').length;
  const reason = open ? `${open} seat${open > 1 ? 's' : ''} still open: invite someone or add a bot` : away ? `Waiting for ${away.name} to reconnect` : '';
  const st = room.settings;

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      store.toast('Copy failed. Select the code manually.');
    }
  };

  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-5 px-4 py-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-ink2">Room code</p>
          <button onClick={copy} className="text-5xl font-bold tracking-[0.25em] hover:text-series" title="Click to copy">{room.code}</button>
          <span className="ml-3 text-xs text-ink2" role="status">{copied ? 'Copied!' : ''}</span>
        </div>
        <div className="text-right text-sm text-ink2">
          <p>{room.mode === 'standard' ? '3-4 player board · 19 hexes' : '5-6 player board · 30 hexes + Special Building Phase'}</p>
          <p>{room.seatCount} seats · {bots} bot{bots === 1 ? '' : 's'}</p>
        </div>
      </header>

      <Card title="Seats" className="p-3">
        <ul className="flex flex-col gap-2">
          {room.seats.map((s) => <SeatRow key={s.index} seat={s} room={room} isHost={isHost} mine={s.index === session.seat} />)}
        </ul>
        {isHost && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Btn disabled={!open} onClick={() => room.seats.filter((s) => s.kind === 'open').forEach((s) => store.configureSeat(s.index, 'bot-medium'))}>+ Fill open seats with bots</Btn>
            <Btn disabled={!bots} onClick={() => room.seats.filter((s) => s.kind === 'bot').forEach((s) => store.configureSeat(s.index, 'open'))}>Remove all bots</Btn>
          </div>
        )}
      </Card>

      <Card title="Game settings" className="p-3">
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-ink2">Bot move delay</span>
            <select disabled={!isHost} value={st.botDelayMs} onChange={(e) => store.updateSettings({ botDelayMs: Number(e.target.value) })} className="rounded-md border border-hair bg-raised px-2 py-1.5 disabled:opacity-60">
              {[0, 250, 500, 1000, 2000, 3000].map((ms) => <option key={ms} value={ms}>{ms === 0 ? 'Instant' : `${ms / 1000}s`}{ms === 1000 ? ' (default)' : ''}</option>)}
            </select>
          </label>
          {room.mode === 'extended' && (
            <label className="flex flex-col gap-1">
              <span className="text-ink2">Special Building Phase</span>
              <select disabled={!isHost} value={st.specialBuildPhase ? 'yes' : 'no'} onChange={(e) => store.updateSettings({ specialBuildPhase: e.target.value === 'yes' })} className="rounded-md border border-hair bg-raised px-2 py-1.5 disabled:opacity-60">
                <option value="yes">Yes: build-only turns after each turn</option>
                <option value="no">No: normal Catan turns</option>
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-ink2">If a player disconnects mid-game</span>
            <select disabled={!isHost} value={st.botFillOnDisconnect ? 'fill' : 'wait'} onChange={(e) => store.updateSettings({ botFillOnDisconnect: e.target.value === 'fill' })} className="rounded-md border border-hair bg-raised px-2 py-1.5 disabled:opacity-60">
              <option value="wait">Wait for them to come back</option>
              <option value="fill">A bot takes over their seat</option>
            </select>
          </label>
          {st.botFillOnDisconnect && (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-ink2">Grace period before the bot steps in</span>
                <select disabled={!isHost} value={st.disconnectGraceMs} onChange={(e) => store.updateSettings({ disconnectGraceMs: Number(e.target.value) })} className="rounded-md border border-hair bg-raised px-2 py-1.5 disabled:opacity-60">
                  {[0, 10_000, 30_000, 60_000, 120_000].map((ms) => <option key={ms} value={ms}>{ms === 0 ? 'Immediately' : `${ms / 1000}s`}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-ink2">Stand-in bot</span>
                <select disabled={!isHost} value={st.fillBotKind} onChange={(e) => store.updateSettings({ fillBotKind: e.target.value as 'easy' | 'medium' })} className="rounded-md border border-hair bg-raised px-2 py-1.5 disabled:opacity-60">
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                </select>
              </label>
            </>
          )}
        </div>
        {!isHost && <p className="mt-2 text-xs text-ink2">Only the host can change settings.</p>}
      </Card>

      <div className="flex flex-wrap items-center gap-3">
        <Btn variant="quiet" onClick={() => store.leave()}>Leave room</Btn>
        <span className="flex-1" />
        {isHost ? (
          <>
            {reason && <span className="text-sm text-ink2" role="status">{reason}</span>}
            <Btn variant="primary" className="px-6 py-2.5 text-base" disabled={!!reason} onClick={() => store.start()}>Start game</Btn>
          </>
        ) : (
          <span className="text-sm text-ink2" role="status">Waiting for the host to start…</span>
        )}
      </div>
    </div>
  );
}
