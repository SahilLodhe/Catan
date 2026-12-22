import type { RoomSettings } from '@hex/shared';

export type { RoomSettings };

/** How long a human has before the server acts for them. 0 disables a limit. */
export interface TurnLimits {
  /** Placing a starting settlement. */
  setupSettlementMs: number;
  /** Placing the road that goes with it. */
  setupRoadMs: number;
  /** Responding to a trade offer (or deciding on a counter-offer). */
  tradeMs: number;
}

export const DEFAULT_TURN_LIMITS: TurnLimits = { setupSettlementMs: 120_000, setupRoadMs: 20_000, tradeMs: 20_000 };

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

export interface ServerConfig extends RoomSettings {
  turnLimits: TurnLimits;
  /** Local SQLite-compatible database path, used when no hosted URL is configured. */
  databasePath: string | null;
  /** Hosted SQLite-compatible database URL. Null uses databasePath. */
  databaseUrl: string | null;
  /** Authentication token for the hosted database. */
  databaseAuthToken: string | null;
  /** Where the browser goes after signing in. */
  clientUrl: string;
  /** This server's own public URL; Google redirects back to `${publicUrl}/auth/google/callback`. */
  publicUrl: string;
  /** Null until GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set. */
  google: GoogleConfig | null;
  /** A no-password sign-in for local development. Never on in production. */
  devLogin: boolean;
  secureCookies: boolean;
  port: number;
  /** Allowed browser origins for CORS. */
  corsOrigin: string | string[];
  maxRooms: number;
  /** Rooms with no connected human and no activity for this long are deleted. */
  roomIdleMs: number;
  /** Shuffle who goes first, and the order around the table, when a game starts. Only tests turn this off. */
  randomTurnOrder: boolean;
}

export const DEFAULT_CONFIG: ServerConfig = {
  port: 3001,
  corsOrigin: 'http://localhost:5173',
  maxRooms: 500,
  turnLimits: DEFAULT_TURN_LIMITS,
  databasePath: null,
  databaseUrl: null,
  databaseAuthToken: null,
  clientUrl: 'http://localhost:5173',
  publicUrl: 'http://localhost:3001',
  google: null,
  devLogin: false,
  secureCookies: false,
  roomIdleMs: 30 * 60_000,
  randomTurnOrder: true,
  botDelayMs: 1000,
  botFillOnDisconnect: false,
  disconnectGraceMs: 30_000,
  fillBotKind: 'medium',
  specialBuildPhase: true,
};

export const LIMITS = {
  botDelayMs: { min: 0, max: 60_000 },
  disconnectGraceMs: { min: 0, max: 600_000 },
  nameLength: 24,
} as const;

const int = (v: string | undefined, fallback: number): number => {
  const n = v === undefined ? NaN : Number(v);
  return Number.isInteger(n) ? n : fallback;
};

/** Build a config from environment variables (PORT, CORS_ORIGIN, BOT_DELAY_MS, ...), falling back to defaults. */
export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const d = DEFAULT_CONFIG;
  const port = int(env.PORT, d.port);
  const databaseUrl = env.TURSO_DATABASE_URL?.trim() || null;
  const databaseAuthToken = env.TURSO_AUTH_TOKEN?.trim() || null;
  if (Boolean(databaseUrl) !== Boolean(databaseAuthToken)) {
    throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must both be set');
  }
  const google = env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } : null;
  const publicUrl = (env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, '');
  return {
    ...d,
    port,
    databasePath: env.DATABASE_PATH === undefined ? 'data/hex.db' : env.DATABASE_PATH === '' ? null : env.DATABASE_PATH,
    databaseUrl,
    databaseAuthToken,
    clientUrl: (env.CLIENT_URL ?? d.clientUrl).replace(/\/$/, ''),
    publicUrl,
    google,
    // Handy locally, off by default in production and whenever real Google sign-in is configured.
    devLogin: env.DEV_LOGIN === undefined ? !google && env.NODE_ENV !== 'production' : env.DEV_LOGIN === 'true',
    secureCookies: publicUrl.startsWith('https://'),
    corsOrigin: env.CORS_ORIGIN ? env.CORS_ORIGIN.split(',').map((s) => s.trim()) : d.corsOrigin,
    maxRooms: int(env.MAX_ROOMS, d.maxRooms),
    randomTurnOrder: env.RANDOM_TURN_ORDER === undefined ? d.randomTurnOrder : env.RANDOM_TURN_ORDER !== 'false',
    roomIdleMs: int(env.ROOM_IDLE_MS, d.roomIdleMs),
    turnLimits: {
      setupSettlementMs: int(env.SETUP_SETTLEMENT_MS, d.turnLimits.setupSettlementMs),
      setupRoadMs: int(env.SETUP_ROAD_MS, d.turnLimits.setupRoadMs),
      tradeMs: int(env.TRADE_RESPONSE_MS, d.turnLimits.tradeMs),
    },
    botDelayMs: int(env.BOT_DELAY_MS, d.botDelayMs),
    botFillOnDisconnect: env.BOT_FILL_ON_DISCONNECT === undefined ? d.botFillOnDisconnect : env.BOT_FILL_ON_DISCONNECT === 'true',
    disconnectGraceMs: int(env.DISCONNECT_GRACE_MS, d.disconnectGraceMs),
    fillBotKind: env.FILL_BOT_KIND === 'easy' ? 'easy' : d.fillBotKind,
    specialBuildPhase: env.SPECIAL_BUILD_PHASE === undefined ? d.specialBuildPhase : env.SPECIAL_BUILD_PHASE === 'true',
  };
}
