import type { BoardMode, DevCardType, PortType, Resource, ResourceCounts, Terrain } from './types';

export const RESOURCES: readonly Resource[] = ['brick', 'lumber', 'wool', 'grain', 'ore'];

export const VICTORY_POINTS_TO_WIN = 10;
export const LONGEST_ROAD_MIN = 5;
export const LARGEST_ARMY_MIN = 3;
export const DISCARD_THRESHOLD = 7;

export const PIECES = { roads: 15, settlements: 5, cities: 4 } as const;

export const COSTS: Record<'road' | 'settlement' | 'city' | 'devCard', Partial<ResourceCounts>> = {
  road: { brick: 1, lumber: 1 },
  settlement: { brick: 1, lumber: 1, wool: 1, grain: 1 },
  city: { grain: 2, ore: 3 },
  devCard: { ore: 1, wool: 1, grain: 1 },
};

export interface ModeConfig {
  minPlayers: number;
  maxPlayers: number;
  terrain: Record<Terrain, number>;
  tokens: number[];
  ports: Record<PortType, number>;
  bankPerResource: number;
  devCards: Record<DevCardType, number>;
  specialBuildPhase: boolean;
}

export const MODE_CONFIG: Record<BoardMode, ModeConfig> = {
  standard: {
    minPlayers: 3,
    maxPlayers: 4,
    terrain: { lumber: 4, wool: 4, grain: 4, brick: 3, ore: 3, desert: 1 },
    tokens: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
    ports: { generic: 4, brick: 1, lumber: 1, wool: 1, grain: 1, ore: 1 },
    bankPerResource: 19,
    devCards: { knight: 14, victoryPoint: 5, roadBuilding: 2, yearOfPlenty: 2, monopoly: 2 },
    specialBuildPhase: false,
  },
  extended: {
    minPlayers: 5,
    maxPlayers: 6,
    terrain: { lumber: 6, wool: 6, grain: 6, brick: 5, ore: 5, desert: 2 },
    tokens: [2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12],
    ports: { generic: 5, brick: 1, lumber: 1, wool: 2, grain: 1, ore: 1 },
    bankPerResource: 24,
    devCards: { knight: 20, victoryPoint: 5, roadBuilding: 3, yearOfPlenty: 3, monopoly: 3 },
    specialBuildPhase: true,
  },
};

export function modeForPlayerCount(n: number): BoardMode | null {
  if (n >= 3 && n <= 4) return 'standard';
  if (n >= 5 && n <= 6) return 'extended';
  return null;
}
