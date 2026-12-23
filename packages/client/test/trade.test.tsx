// @vitest-environment jsdom
// @ts-nocheck
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGame, getLegalMoves, publicViewFor } from '@hex/shared';

vi.mock('../src/store', () => ({
  store: { act: vi.fn(), leave: vi.fn() },
  useStore: vi.fn(),
}));

import { GameScreen } from '../src/components/GameScreen';
import { store, useStore } from '../src/store';

afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());

const counts = (overrides = {}) => ({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, ...overrides });

function setup(hand = counts({ ore: 4 }), port = null, currentPlayerIndex = 0) {
  const initial = createGame({ players: ['p1', 'p2', 'p3'].map((id) => ({ id, name: id })), seed: 9 });
  let state = {
    ...initial,
    phase: 'main',
    turn: 1,
    currentPlayerIndex,
    setup: null,
    players: initial.players.map((p) => p.id === 'p1' ? { ...p, resources: hand } : p),
  };
  if (port) {
    const vertexId = Object.keys(state.board.vertices)[0];
    state = {
      ...state,
      board: { ...state.board, vertices: { ...state.board.vertices, [vertexId]: { ...state.board.vertices[vertexId], port } } },
      buildings: { ...state.buildings, [vertexId]: { owner: 'p1', type: 'settlement' } },
    };
  }
  const room = {
    code: 'ABCDE',
    status: 'playing',
    mode: state.mode,
    seatCount: state.players.length,
    hostSeat: 0,
    settings: { botDelayMs: 1000, botFillOnDisconnect: false, disconnectGraceMs: 30000, fillBotKind: 'medium', specialBuildPhase: false },
    seats: state.players.map((p, index) => ({ index, playerId: p.id, name: p.name, kind: index ? 'bot' : 'human', botKind: index ? 'medium' : null, connected: true, botFilled: false, userId: null, rating: null })),
  };
  vi.mocked(useStore).mockReturnValue({
    room,
    view: publicViewFor(state, 'p1'),
    board: state.board,
    moves: getLegalMoves(state, 'p1'),
    over: null,
    busy: false,
    session: { code: 'ABCDE', seat: 0, token: 'token' },
    log: [],
    conn: 'connected',
    deadline: null,
    tradeDeadlines: [],
  });
  return state;
}

describe('trade flow', () => {
  it('opens from the first hand-card click, accumulates clicks, and enables a legal 4:1 trade', () => {
    setup();
    render(<GameScreen />);

    fireEvent.click(screen.getByRole('button', { name: 'Ore, 4 in hand' }));
    expect(screen.getByRole('region', { name: 'Trade' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Trade 4 Ore for 1 Brick' }).disabled).toBe(true);

    for (let selected = 1; selected < 4; selected++) {
      fireEvent.click(screen.getByRole('button', { name: `Ore, 4 in hand, ${selected} selected` }));
    }

    const trade = screen.getByRole('button', { name: 'Trade 4 Ore for 1 Brick' });
    expect(trade.disabled).toBe(false);
    fireEvent.click(trade);
    expect(store.act).toHaveBeenCalledWith({ type: 'BANK_TRADE', playerId: 'p1', give: 'ore', receive: 'brick' });
  });

  it('keeps maritime trades disabled below the port ratio and applies a specific 2:1 port', () => {
    setup(counts({ ore: 3 }), 'ore');
    render(<GameScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Ore, 3 in hand' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ore, 3 in hand, 1 selected' }));

    const trade = screen.getByRole('button', { name: 'Trade 2 Ore for 1 Wool' });
    expect(trade.disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Trade 4 Ore for 1 Wool' })).toBeNull();
  });

  it('uses a generic 3:1 port ratio', () => {
    setup(counts({ brick: 3 }), 'generic');
    render(<GameScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Brick, 3 in hand' }));
    fireEvent.click(screen.getByRole('button', { name: 'Brick, 3 in hand, 1 selected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Brick, 3 in hand, 2 selected' }));

    expect(screen.getByRole('button', { name: 'Trade 3 Brick for 1 Ore' }).disabled).toBe(false);
  });

  it('uses the same panel to compose a player offer', () => {
    setup(counts({ ore: 1 }));
    render(<GameScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Ore, 1 in hand' }));
    fireEvent.click(screen.getByRole('button', { name: 'requested Wool' }));

    const offer = screen.getByRole('button', { name: 'Offer to everyone' });
    expect(offer.disabled).toBe(false);
    fireEvent.click(offer);
    expect(store.act).toHaveBeenCalledWith({
      type: 'OFFER_TRADE',
      playerId: 'p1',
      give: counts({ ore: 1 }),
      get: counts({ wool: 1 }),
    });
  });

  it("explains that bank and player trades are unavailable during another player's turn", () => {
    setup(counts({ ore: 4 }), null, 1);
    render(<GameScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Ore, 4 in hand' }));
    for (let selected = 1; selected < 4; selected++) {
      fireEvent.click(screen.getByRole('button', { name: `Ore, 4 in hand, ${selected} selected` }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'requested Wool' }));

    const message = screen.getByRole('status');
    expect(message.textContent).toContain("You can't trade because it isn't your turn.");
    expect(message.textContent).toContain("p2 is taking their turn");
    expect(message.textContent).toContain('bank trades and player offers');
    expect(screen.getByRole('button', { name: 'Trade 4 Ore for 1 Brick' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Offer to everyone' }).disabled).toBe(true);
    expect(screen.queryByText(/open-offer limit/)).toBeNull();
  });
});
