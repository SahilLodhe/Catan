import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server, type Socket } from 'socket.io';
import { AccountsDb } from './accounts/db';
import { Presence, createApi } from './accounts/api';
import { SESSION_COOKIE, parseCookies } from './accounts/auth';
import { DEFAULT_CONFIG, type ServerConfig } from './config';
import { cleanName, RoomManager } from './manager';
import type { Ack } from './protocol';
import type { Room } from './room';

export interface GameServer {
  io: Server;
  http: HttpServer;
  manager: RoomManager;
  config: ServerConfig;
  /** Accounts and the game archive; null when no database is configured. */
  db: AccountsDb | null;
  /** Starts listening; resolves with the bound port (pass 0 for an ephemeral port). */
  listen(port?: number): Promise<number>;
  close(): Promise<void>;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const err = (error: string): Ack => ({ ok: false, error });

interface SocketData {
  roomCode?: string;
  seat?: number;
  /** Signed-in account for this connection, from the session cookie. */
  userId?: string;
}

export function createGameServer(overrides: Partial<ServerConfig> = {}): GameServer {
  const config: ServerConfig = { ...DEFAULT_CONFIG, ...overrides };
  const dbLocation = config.databaseUrl ?? config.databasePath;
  const db = dbLocation ? new AccountsDb(dbLocation, config.databaseAuthToken ?? undefined) : null;
  const presence = new Presence();
  const api = db ? createApi({ db, config, presence }) : null;

  const http = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: manager.size, accounts: db !== null }));
      return;
    }
    if (api) {
      api(req, res).then(
        (handled) => {
          if (!handled && !res.headersSent) res.writeHead(404).end();
        },
        (e) => {
          console.error('[http]', e);
          if (!res.headersSent) res.writeHead(500).end();
        },
      );
      return;
    }
    res.writeHead(404).end();
  });

  const io = new Server(http, {
    cors: { origin: config.corsOrigin, credentials: true },
    maxHttpBufferSize: 64 * 1024,
  });
  const manager = new RoomManager(config, (socketId, event, payload) => {
    io.to(socketId).emit(event, payload);
  }, db);

  const sweeper = setInterval(() => {
    manager.sweep();
    if (db) void db.purgeExpiredSessions().catch((e) => console.error('[sessions]', e));
  }, 60_000);
  sweeper.unref();

  // Identify the signed-in account (if any) from the session cookie. Guests connect without one.
  io.use((socket, next) => {
    if (!db) return next();
    void db.userForSession(parseCookies(socket.handshake.headers.cookie)[SESSION_COOKIE]).then(
      (user) => {
        if (user) (socket.data as SocketData).userId = user.id;
        next();
      },
      (e: unknown) => {
        console.error('[socket session]', e);
        next(new Error('Could not validate session'));
      },
    );
  });

  io.on('connection', (socket: Socket) => {
    const data = socket.data as SocketData;
    if (data.userId) presence.add(data.userId);
    const account = async (): Promise<{ id: string; rating: number; name: string } | undefined> => {
      const u = data.userId && db ? await db.userById(data.userId) : null;
      return u ? { id: u.id, rating: u.rating, name: u.displayName } : undefined;
    };

    const current = (): { room: Room; seat: number } | null => {
      const room = data.roomCode ? manager.get(data.roomCode) : undefined;
      return room && data.seat !== undefined ? { room, seat: data.seat } : null;
    };

    /** Binds this socket to a seat and boots any previous holder of it. */
    const bind = (room: Room, seat: number): void => {
      data.roomCode = room.code;
      data.seat = seat;
      const previous = room.attach(seat, socket.id);
      if (previous) {
        const old = io.sockets.sockets.get(previous);
        if (old) {
          old.emit('session:replaced');
          // Mutate in place: the old socket's handlers closed over this exact object, so
          // replacing `old.data` would leave them with a live session.
          const stale = old.data as SocketData;
          stale.roomCode = undefined;
          stale.seat = undefined;
        }
      }
    };

    const handle = (event: string, fn: (payload: unknown) => unknown | Promise<unknown>): void => {
      socket.on(event, (payload: unknown, ack?: unknown) => {
        void Promise.resolve()
          .then(() => fn(payload))
          .then(
            (result) => {
              if (typeof ack === 'function') ack(result);
            },
            (e: unknown) => {
              console.error(`[${event}]`, e);
              if (typeof ack === 'function') ack(err('internal error'));
            },
          );
      });
    };

    handle('room:create', async (p) => {
      if (data.roomCode) return err('already in a room');
      if (!isObj(p)) return err('invalid request');
      const acct = await account();
      const r = manager.create(acct?.name ?? p.name, p.seats, p.seatConfig, p.settings, acct);
      if (!r.ok) return r;
      bind(r.room, r.seat);
      return { ok: true, code: r.room.code, seat: r.seat, token: r.token, room: r.room.roomView() };
    });

    handle('room:join', async (p) => {
      if (data.roomCode) return err('already in a room');
      if (!isObj(p)) return err('invalid request');
      const room = manager.get(p.code);
      if (!room) return err('no such room');
      const acct = await account();
      const r = room.join(acct?.name ?? cleanName(p.name, 'Player'), acct);
      if (!r.ok) return r;
      bind(room, r.seat);
      return { ok: true, code: room.code, seat: r.seat, token: r.token, room: room.roomView() };
    });

    handle('room:resume', (p) => {
      if (!isObj(p)) return err('invalid request');
      const room = manager.get(p.code);
      // Same message for a bad code and a bad token, so codes can't be probed for validity.
      const seat = room?.resume(p.token) ?? null;
      if (!room || seat === null) return err('invalid room or session token');
      if (data.roomCode && (data.roomCode !== room.code || data.seat !== seat)) return err('already in a room');
      bind(room, seat);
      return { ok: true, code: room.code, seat, status: room.status, room: room.roomView() };
    });

    handle('room:configureSeat', (p) => {
      const c = current();
      if (!c) return err('not in a room');
      if (!isObj(p)) return err('invalid request');
      return c.room.configureSeat(c.seat, p.seat, p.config);
    });

    handle('room:settings', (p) => {
      const c = current();
      if (!c) return err('not in a room');
      if (!isObj(p)) return err('invalid request');
      return c.room.updateSettings(c.seat, p.settings);
    });

    handle('room:start', () => {
      const c = current();
      return c ? c.room.start(c.seat) : err('not in a room');
    });

    handle('room:leave', () => {
      const c = current();
      if (!c) return err('not in a room');
      const empty = c.room.leave(c.seat);
      data.roomCode = undefined;
      data.seat = undefined;
      if (empty) manager.delete(c.room.code);
      return { ok: true };
    });

    handle('game:action', (p) => {
      const c = current();
      if (!c) return err('not in a room');
      if (!isObj(p)) return err('invalid request');
      return c.room.handleAction(c.seat, p.action);
    });

    handle('game:legalMoves', () => {
      const c = current();
      return c ? c.room.legalMovesFor(c.seat) : err('not in a room');
    });

    handle('game:sync', () => {
      const c = current();
      if (!c) return err('not in a room');
      c.room.sendFullState(c.room.seats[c.seat]);
      return { ok: true };
    });

    socket.on('disconnect', () => {
      if (data.userId) presence.remove(data.userId);
      const room = data.roomCode ? manager.get(data.roomCode) : undefined;
      room?.detach(socket.id);
    });
  });

  return {
    io,
    http,
    manager,
    config,
    db,
    listen: async (port = config.port) => {
      await db?.ready;
      return new Promise<number>((resolve, reject) => {
        http.once('error', reject);
        http.listen(port, () => resolve((http.address() as AddressInfo).port));
      });
    },
    close: async () => {
      clearInterval(sweeper);
      manager.closeAll();
      await io.close();
      await db?.close();
    },
  };
}
