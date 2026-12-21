import type { BotKind } from '@hex/shared';
import { LIMITS, type RoomSettings, type ServerConfig } from './config';
import type { SeatConfig } from './protocol';
import type { AccountsDb } from './accounts/db';
import { Room, type Emit, type Result } from './room';
import { newRoomCode } from './secure';

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

export function cleanName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  // eslint-disable-next-line no-control-regex
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, LIMITS.nameLength);
  return name || fallback;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();

  constructor(
    private readonly config: ServerConfig,
    private readonly emit: Emit,
    /** When set, finished games are archived and signed-in players are rated. */
    private readonly db: AccountsDb | null = null,
  ) {}

  get size(): number {
    return this.rooms.size;
  }

  /** Connects a room to the account database, if there is one. */
  wire(room: Room): void {
    if (this.db) room.hooks.finished = (g) => this.db!.finishGame(g);
  }

  get(code: unknown): Room | undefined {
    return typeof code === 'string' ? this.rooms.get(code.trim().toUpperCase()) : undefined;
  }

  /**
   * Creates a room for 3-6 seats (3-4 => standard board, 5-6 => extended with the Special
   * Building Phase) and seats the host at seat 0. `seatConfig` pre-assigns seats 2..n.
   */
  create(
    hostName: unknown,
    seats: unknown,
    seatConfig: unknown,
    settings: unknown,
    account?: { id: string; rating: number },
  ): Result<{ room: Room; seat: number; token: string }> {
    if (this.rooms.size >= this.config.maxRooms) return fail('server is full, try again later');
    if (typeof seats !== 'number' || !Number.isInteger(seats) || seats < 3 || seats > 6) return fail('seats must be an integer from 3 to 6');
    if (seatConfig !== undefined && (!Array.isArray(seatConfig) || seatConfig.length > seats - 1)) return fail('invalid seatConfig');

    let code = newRoomCode();
    for (let i = 0; this.rooms.has(code) && i < 20; i++) code = newRoomCode();
    if (this.rooms.has(code)) return fail('could not allocate a room code');

    const defaults: RoomSettings = {
      botDelayMs: this.config.botDelayMs,
      botFillOnDisconnect: this.config.botFillOnDisconnect,
      disconnectGraceMs: this.config.disconnectGraceMs,
      fillBotKind: this.config.fillBotKind as BotKind,
      specialBuildPhase: this.config.specialBuildPhase,
    };
    const room = new Room(code, seats, defaults, this.emit);
    room.limits = { ...this.config.turnLimits };
    room.randomTurnOrder = this.config.randomTurnOrder;
    this.wire(room);
    const host = room.join(cleanName(hostName, 'Host'), account);
    if (!host.ok) return host;

    const configs = (seatConfig ?? []) as unknown[];
    for (let i = 0; i < configs.length; i++) {
      const c = configs[i] as SeatConfig;
      if (!room.applySeatConfig(room.seats[i + 1], c)) {
        room.destroy();
        return fail(`invalid seatConfig[${i}]`);
      }
    }
    if (settings !== undefined) {
      const r = room.updateSettings(host.seat, settings);
      if (!r.ok) {
        room.destroy();
        return r;
      }
    }
    this.rooms.set(code, room);
    return { ok: true, room, seat: host.seat, token: host.token };
  }

  delete(code: string): void {
    this.rooms.get(code)?.destroy();
    this.rooms.delete(code);
  }

  /** Deletes rooms nobody is connected to and nothing has happened in for `roomIdleMs`. */
  sweep(now = Date.now()): number {
    let removed = 0;
    for (const [code, room] of this.rooms) {
      if (room.connectedHumans() === 0 && now - room.lastActivity > this.config.roomIdleMs) {
        this.delete(code);
        removed++;
      }
    }
    return removed;
  }

  closeAll(): void {
    for (const code of [...this.rooms.keys()]) this.delete(code);
  }
}
