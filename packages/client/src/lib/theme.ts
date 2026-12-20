import type { Resource, Terrain } from '@hex/shared';

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** Seat colours: distinct under common colour-vision deficiencies and readable on the dark table. */
export const PLAYER_COLORS = ['#e4572e', '#2e86de', '#f2c14e', '#2bb673', '#a066d3', '#e8e8e8'] as const;
export const playerColor = (seat: number): string => PLAYER_COLORS[seat % PLAYER_COLORS.length];

export const RES: Record<Resource, { label: string; color: string; emoji: string }> = {
  brick: { label: 'Brick', color: '#c2603a', emoji: '🧱' },
  lumber: { label: 'Lumber', color: '#3f7d3a', emoji: '🪵' },
  wool: { label: 'Wool', color: '#9bd36b', emoji: '🐑' },
  grain: { label: 'Grain', color: '#e8c547', emoji: '🌾' },
  ore: { label: 'Ore', color: '#8a8f98', emoji: '🪨' },
};

export const TERRAIN_FILL: Record<Terrain, string> = {
  brick: '#b5573a',
  lumber: '#3b7a3a',
  wool: '#8fc65e',
  grain: '#dfb93f',
  ore: '#7c8590',
  desert: '#d9c99a',
};

export const TERRAIN_LABEL: Record<Terrain, string> = {
  brick: 'Hills',
  lumber: 'Forest',
  wool: 'Pasture',
  grain: 'Fields',
  ore: 'Mountains',
  desert: 'Desert',
};

export const DEV_LABEL: Record<string, string> = {
  knight: 'Knight',
  victoryPoint: 'Victory Point',
  roadBuilding: 'Road Building',
  yearOfPlenty: 'Year of Plenty',
  monopoly: 'Monopoly',
};

/** What each development card does, in plain words. */
export const DEV_DESC: Record<string, string> = {
  knight: 'Move the robber to any hex and steal one card from a player building next to it. Three played Knights win Largest Army (+2 VP).',
  roadBuilding: 'Build two roads for free.',
  yearOfPlenty: 'Take any two resource cards from the bank, in any combination.',
  monopoly: 'Name one resource. Every other player hands you all the cards of that type they hold.',
  victoryPoint: 'Worth 1 victory point. Stays hidden until it wins you the game.',
};
