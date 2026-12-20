import { useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  Ack,
  Action,
  ActionLogEntry,
  Board,
  DeadlineView,
  GameOverPayload,
  GameStatePayload,
  PublicGameView,
  RoomSettings,
  RoomView,
  SeatConfig,
} from '@hex/shared';

const SERVER_URL: string = import.meta.env.VITE_SERVER_URL ?? 'http://localhost:3001';
const SESSION_KEY = 'hex.session';
const NAME_KEY = 'hex.name';

export interface Session {
  code: string;
  seat: number;
  token: string;
}
export interface Toast {
  id: number;
  text: string;
  kind: 'error' | 'info';
}
export interface ClientState {
  conn: 'connecting' | 'connected' | 'disconnected';
  resuming: boolean;
  session: Session | null;
  room: RoomView | null;
  /** The static board; the server sends it once (start/resume/sync). */
  board: Board | null;
  view: PublicGameView | null;
  /** Action-log entries received this session, redacted for us. */
  log: ActionLogEntry[];
  /** Our legal moves for the current state. */
  moves: Action[];
  over: GameOverPayload | null;
  /** Who the server is waiting on, with the local time it runs out. Null when nobody is on the clock. */
  deadline: (DeadlineView & { endsAt: number }) | null;
  toast: Toast | null;
  /** An action is in flight. */
  busy: boolean;
}

const initial: ClientState = {
  conn: 'connecting',
  resuming: false,
  session: null,
  room: null,
  board: null,
  view: null,
  log: [],
  moves: [],
  over: null,
  deadline: null,
  toast: null,
  busy: false,
};

const loadSession = (): Session | null => {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    const s = raw ? (JSON.parse(raw) as Partial<Session>) : null;
    return s && typeof s.code === 'string' && typeof s.token === 'string' && typeof s.seat === 'number' ? (s as Session) : null;
  } catch {
    return null;
  }
};

export const savedName = (): string => localStorage.getItem(NAME_KEY) ?? '';

class GameStore {
  private state: ClientState = { ...initial, session: loadSession() };
  private readonly listeners = new Set<() => void>();
  private readonly socket: Socket;
  private movesReq = 0;
  private toastSeq = 0;

  constructor() {
    this.socket = io(SERVER_URL, { autoConnect: false });
    const s = this.socket;
    s.on('connect', () => {
      this.set({ conn: 'connected' });
      const session = this.state.session;
      if (session) void this.resume(session);
    });
    s.on('disconnect', () => this.set({ conn: 'disconnected' }));
    s.on('connect_error', () => this.set({ conn: 'disconnected' }));
    s.on('room:update', (room: RoomView) => this.set({ room }));
    s.on('game:state', (p: GameStatePayload) => {
      const { board, ...view } = p.view;
      const log = p.entry && !this.state.log.some((e) => e.seq === p.entry!.seq) ? [...this.state.log, p.entry] : this.state.log;
      this.set({
        board: board ?? this.state.board,
        view: { ...view, board: undefined } as PublicGameView,
        log,
        // The server sends time remaining (not a clock time), so our clock never needs to match theirs.
        deadline: p.deadline ? { ...p.deadline, endsAt: Date.now() + p.deadline.remainingMs } : null,
      });
      void this.refreshMoves();
    });
    s.on('game:over', (over: GameOverPayload) => this.set({ over }));
    s.on('session:replaced', () => {
      this.clearSession();
      this.toast('This seat was taken over by another tab or device.', 'info');
    });
  }

  connect(): void {
    if (!this.socket.connected) this.socket.connect();
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getState = (): ClientState => this.state;

  private set(patch: Partial<ClientState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private call<T extends object = object>(event: string, payload?: unknown): Promise<Ack<T>> {
    return new Promise((resolve) => {
      if (!this.socket.connected) return resolve({ ok: false, error: 'Not connected to the server' });
      this.socket.timeout(10_000).emit(event, payload, (err: Error | null, res: Ack<T>) => resolve(err ? { ok: false, error: 'Server did not respond' } : res));
    });
  }

  toast(text: string, kind: Toast['kind'] = 'error'): void {
    const id = ++this.toastSeq;
    this.set({ toast: { id, text, kind } });
    setTimeout(() => {
      if (this.state.toast?.id === id) this.set({ toast: null });
    }, 5000);
  }
  dismissToast = (): void => this.set({ toast: null });

  private saveSession(session: Session): void {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    this.set({ session });
  }
  private clearSession(): void {
    localStorage.removeItem(SESSION_KEY);
    this.set({ ...initial, conn: this.state.conn, session: null });
  }

  private async resume(session: Session): Promise<void> {
    this.set({ resuming: true });
    const r = await this.call<{ room: RoomView }>('room:resume', { code: session.code, token: session.token });
    if (r.ok) this.set({ room: r.room, resuming: false });
    else {
      this.clearSession();
      this.toast('Your previous game is no longer available.', 'info');
    }
  }

  async createRoom(name: string, seats: number, seatConfig: SeatConfig[] = []): Promise<void> {
    localStorage.setItem(NAME_KEY, name);
    const r = await this.call<{ code: string; seat: number; token: string; room: RoomView }>('room:create', { name, seats, seatConfig });
    if (!r.ok) return this.toast(r.error);
    this.saveSession({ code: r.code, seat: r.seat, token: r.token });
    this.set({ room: r.room });
  }

  async joinRoom(code: string, name: string): Promise<void> {
    localStorage.setItem(NAME_KEY, name);
    const r = await this.call<{ code: string; seat: number; token: string; room: RoomView }>('room:join', { code, name });
    if (!r.ok) return this.toast(r.error);
    this.saveSession({ code: r.code, seat: r.seat, token: r.token });
    this.set({ room: r.room });
  }

  async configureSeat(seat: number, config: SeatConfig): Promise<void> {
    const r = await this.call('room:configureSeat', { seat, config });
    if (!r.ok) this.toast(r.error);
  }
  async updateSettings(settings: Partial<RoomSettings>): Promise<void> {
    const r = await this.call('room:settings', { settings });
    if (!r.ok) this.toast(r.error);
  }
  async start(): Promise<void> {
    const r = await this.call('room:start');
    if (!r.ok) this.toast(r.error);
  }
  async leave(): Promise<void> {
    await this.call('room:leave');
    this.clearSession();
  }

  async act(action: Action): Promise<void> {
    if (this.state.busy) return;
    this.set({ busy: true });
    const r = await this.call('game:action', { action });
    this.set({ busy: false });
    if (!r.ok) this.toast(r.error);
  }

  async refreshMoves(): Promise<void> {
    const req = ++this.movesReq;
    const r = await this.call<{ moves: Action[] }>('game:legalMoves');
    if (req === this.movesReq) this.set({ moves: r.ok ? r.moves : [] });
  }
}

export const store = new GameStore();
export const useStore = (): ClientState => useSyncExternalStore(store.subscribe, store.getState, store.getState);
