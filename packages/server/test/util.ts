import { type GameState, applyAction, nextActor } from '@hex/shared';
import { DEFAULT_CONFIG, type ServerConfig } from '../src/config';
import { RoomManager } from '../src/manager';
import type { Room } from '../src/room';

export interface Sent {
  t: number;
  socketId: string;
  event: string;
  payload: any;
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function waitFor(cond: () => boolean, timeoutMs = 20_000, what = 'condition'): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await sleep(3);
  }
}

/** A RoomManager whose transport just records every emission. */
export function harness(overrides: Partial<ServerConfig> = {}) {
  const sent: Sent[] = [];
  const manager = new RoomManager({ ...DEFAULT_CONFIG, botDelayMs: 0, randomTurnOrder: false, ...overrides }, (socketId, event, payload) => {
    // Round-trip through JSON: tests then see exactly what a client would receive.
    sent.push({ t: Date.now(), socketId, event, payload: JSON.parse(JSON.stringify(payload ?? null)) });
  });
  return { manager, sent, to: (socketId: string, event?: string) => sent.filter((s) => s.socketId === socketId && (!event || s.event === event)) };
}

/** Creates a room with the host attached as socket "s0". */
export function newRoom(
  h: ReturnType<typeof harness>,
  seats: number,
  seatConfig: string[] = [],
  settings?: Record<string, unknown>,
): { room: Room; token: string } {
  const r = h.manager.create('Host', seats, seatConfig, settings);
  if (!r.ok) throw new Error(r.error);
  r.room.attach(r.seat, 's0');
  return { room: r.room, token: r.token };
}

/** Plays the human seat's setup moves (first legal move each time) while bots play theirs. */
export async function humanSetup(room: Room, seat: number): Promise<void> {
  const me = room.seats[seat].playerId;
  await waitFor(() => {
    const s = room.state as GameState;
    if (s.phase !== 'setup') return true;
    if (nextActor(s) === me) {
      const m = room.legalMovesFor(seat);
      if (!m.ok) throw new Error(m.error);
      const r = room.handleAction(seat, m.moves[0]);
      if (!r.ok) throw new Error(r.error);
    }
    return false;
  }, 20_000, 'setup to finish');
}

export { applyAction };
