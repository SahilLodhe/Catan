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

export interface ServerConfig extends RoomSettings {
  turnLimits: TurnLimits;
  port: number;
  /** Allowed browser origins for CORS. */
  corsOrigin: string | string[];
  maxRooms: number;
  /** Rooms with no connected human and no activity for this long are deleted. */
  roomIdleMs: number;
}

export const DEFAULT_CONFIG: ServerConfig = {
  port: 3001,
  corsOrigin: 'http://localhost:5173',
  maxRooms: 500,
  turnLimits: DEFAULT_TURN_LIMITS,
  roomIdleMs: 30 * 60_000,
  botDelayMs: 1000,
  botFillOnDisconnect: false,
  disconnectGraceMs: 30_000,
  fillBotKind: 'medium',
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
  return {
    ...d,
    port: int(env.PORT, d.port),
    corsOrigin: env.CORS_ORIGIN ? env.CORS_ORIGIN.split(',').map((s) => s.trim()) : d.corsOrigin,
    maxRooms: int(env.MAX_ROOMS, d.maxRooms),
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
  };
}
