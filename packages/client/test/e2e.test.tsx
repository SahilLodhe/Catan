// @ts-nocheck
// End to end: the real client store talks to a real game server over socket.io, plays a human seat
// to the end, and the real screens render what it received.
import { renderToString } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 30_000, what = 'condition') {
  const t = Date.now();
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error(`timed out waiting for ${what}`);
    await sleep(4);
  }
}

let server: any;
let store: any;
let components: any;

beforeAll(async () => {
  const { createGameServer } = await import('@hex/server');
  server = createGameServer({ botDelayMs: 0, port: 0 });
  const port = await server.listen(0);
  vi.stubEnv('VITE_SERVER_URL', `http://127.0.0.1:${port}`);
  ({ store } = await import('../src/store'));
  components = {
    GameScreen: (await import('../src/components/GameScreen')).GameScreen,
    RoomLobby: (await import('../src/components/RoomLobby')).RoomLobby,
    ScoreModal: (await import('../src/components/ScoreModal')).ScoreModal,
  };
  store.connect();
  await waitFor(() => store.getState().conn === 'connected', 30_000, 'socket connection');
});
afterAll(async () => {
  await server?.close();
});

const PRIORITY = ['ROLL_DICE', 'DISCARD', 'MOVE_ROBBER', 'STEAL', 'PLACE_SETTLEMENT', 'PLACE_ROAD', 'BUILD_CITY', 'BUILD_SETTLEMENT', 'BUY_DEV_CARD', 'BUILD_ROAD', 'REJECT_TRADE', 'END_TURN', 'END_SPECIAL_BUILD'];

describe('client store + real server', () => {
  it('creates a room with bots, plays a human seat through a whole game, and renders every screen', async () => {
    // --- lobby: create, tweak seats like the UI does, start
    await store.createRoom('Ann', 3, ['open', 'open']);
    let s = store.getState();
    expect(s.room.seats.map((x) => x.kind)).toEqual(['human', 'open', 'open']);
    expect(s.session).toMatchObject({ seat: 0 });
    expect(JSON.parse(localStorage.getItem('hex.session')).token).toBe(s.session.token); // reconnect token persisted
    await store.configureSeat(1, 'bot-medium');
    await store.configureSeat(2, 'bot-easy');
    await waitFor(() => store.getState().room.seats[2].kind === 'bot', 5000, 'seat update');
    expect(store.getState().room.seats[2].botKind).toBe('easy');
    await store.updateSettings({ botDelayMs: 0 });

    const lobbyHtml = renderToString(<components.RoomLobby />);
    expect(lobbyHtml).toContain(store.getState().room.code);
    expect(lobbyHtml).toContain('Start game');

    await store.start();
    await waitFor(() => store.getState().view && store.getState().board, 10_000, 'first game state');
    s = store.getState();
    expect(s.board.hexes).toHaveLength(19);
    expect(s.view.board).toBeUndefined();

    // --- the human plays by the same legal-move list the UI buttons come from
    let leaks = 0;
    let rendered = false;
    const started = Date.now();
    while (!store.getState().over) {
      if (Date.now() - started > 80_000) throw new Error('game did not finish');
      s = store.getState();
      // Never see opponents' hands while the game is on.
      if (s.view && s.view.phase !== 'gameOver' && s.view.players.some((p) => p.id !== 'p1' && p.resources !== null)) leaks++;
      const move = PRIORITY.map((t) => s.moves.find((m) => m.type === t)).find(Boolean);
      if (!move || s.busy) { await sleep(4); continue; }
      // Mid-game, render the real game screen from the live store.
      const humanTurn = s.view.players[s.view.currentPlayerIndex]?.id === 'p1';
      if (!rendered && humanTurn && s.view.turn >= 3 && s.view.phase === 'main' && s.moves.some((m) => m.type === 'END_TURN')) {
        const html = renderToString(<components.GameScreen />);
        expect(html).toContain('Your move');
        expect(html).toContain('End turn');
        expect(html).toContain('Game log');
        expect(html).toContain('Ann');
        rendered = true;
      }
      await store.act(move);
    }
    expect(leaks).toBe(0);
    expect(rendered).toBe(true);

    // --- game over: results arrived and the post-game screens render them
    s = store.getState();
    expect(s.view.phase).toBe('gameOver');
    expect(s.over.scorecards).toHaveLength(3);
    expect(s.over.winner).toMatch(/^p[123]$/);
    expect(Object.keys(s.over.mistakes)).toHaveLength(3);
    expect(s.log.length).toBeGreaterThan(50);

    const screen = renderToString(<components.GameScreen />);
    expect(screen).toContain('Scorecard');
    expect(screen).toContain('Post-game scorecard');
    expect(screen).toContain('Mistake audit');
    expect(screen).toContain('Dice luck vs actual');
    expect(screen.match(/role="tab"/g)).toHaveLength(4);
    expect(s.over.awards.length).toBeGreaterThan(0);
    expect(s.over.stats.rolls).toBe(s.over.stats.diceCounts.reduce((a, b) => a + b, 0));
    expect(Object.keys(s.over.replay.moves).length).toBeGreaterThan(50);
    expect(screen).not.toContain('NaN');
  });
});
