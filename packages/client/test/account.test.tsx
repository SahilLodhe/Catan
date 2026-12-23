// @vitest-environment jsdom
// @ts-nocheck
// The real account screens talking to a real server (with a real SQLite database).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { analyzeMistakes, buildAwards, buildReplay, buildStats, createBot, createGame, generateScorecards, playGame, publicViewFor } from '@hex/shared';
import { TUTORIAL_LESSONS, TUTORIAL_STORAGE_KEY } from '../src/lib/tutorial';

// The pages read the server address from this module; point it at the test server once it is listening.
vi.mock('../src/lib/config', () => ({
  get SERVER_URL() {
    return (globalThis as any).__TEST_SERVER_URL__ ?? 'http://127.0.0.1:1';
  },
}));

import { store } from '../src/store';
import * as dashboard from '../src/components/account/Dashboard';
import * as archive from '../src/components/account/Archive';
import * as friends from '../src/components/account/Friends';
import * as profile from '../src/components/account/Profile';
import * as signin from '../src/components/account/SignIn';
import * as shell from '../src/components/account/Shell';
import * as chart from '../src/components/account/RatingChart';

const pages: any = { ...dashboard, ...archive, ...friends, ...profile, ...signin, ...shell, ...chart };
let server: any;
const jar = new Map<string, string>();

/** Node's fetch has no cookie jar; this one keeps the session cookie the way a browser would. */
function installBrowserFetch(): void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const headers = new Headers(init.headers);
    headers.set('origin', 'http://localhost:5173');
    if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const res = await real(input, { ...init, headers, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i);
      const v = pair.slice(i + 1);
      if (v === '') jar.delete(k);
      else jar.set(k, v);
    }
    return res;
  }) as typeof fetch;
}

/** Saves a real finished bot game for a user, like a room does when a game ends. */
async function playedGame(db: any, userId: string, seed: number, otherUser: string | null = null) {
  const ids = ['p1', 'p2', 'p3'];
  const bots = Object.fromEntries(ids.map((id, i) => [id, createBot(i === 0 ? 'medium' : 'easy', i + 7)]));
  const s = playGame(createGame({ players: ids.map((id) => ({ id, name: id })), seed }), bots);
  const scorecards = generateScorecards(s);
  const mistakes = Object.fromEntries(ids.map((id) => [id, analyzeMistakes(id, s.actionLog, s)]));
  const stats = buildStats(s, scorecards, mistakes);
  const results = { winner: s.winner, turns: s.turn, scorecards, mistakes, stats, awards: buildAwards(scorecards, stats), replay: buildReplay(s, Object.values(mistakes).flatMap((ms) => ms.map((m) => m.seq))) };
  const seats = [
    { playerId: 'p1', seat: 0, userId, name: 'Me', botKind: null },
    { playerId: 'p2', seat: 1, userId: otherUser, name: otherUser ? 'Rival' : 'Bot M', botKind: otherUser ? null : 'medium' },
    { playerId: 'p3', seat: 2, userId: null, name: 'Bot E', botKind: 'easy' },
  ];
  return db.finishGame({
    roomCode: 'QWERT', mode: s.mode, startedAt: Date.now() - 1000, endedAt: Date.now(), turns: s.turn, winner: s.winner, seats, scorecards, mistakes, stats,
    archive: (ratings, gameId) => ({ id: gameId, roomCode: 'QWERT', mode: s.mode, playedAt: Date.now(), over: { ...results, view: publicViewFor(s, null, { includeBoard: false }), ratings, gameId }, board: s.board, accounts: { p1: userId, p2: otherUser, p3: null } }),
  });
}

beforeAll(async () => {
  const { createGameServer } = await import('@hex/server');
  server = createGameServer({ botDelayMs: 0, port: 0, databasePath: ':memory:', devLogin: true });
  const port = await server.listen(0);
  (globalThis as any).__TEST_SERVER_URL__ = `http://127.0.0.1:${port}`;
  installBrowserFetch();
  await store.loadSession();
});
afterEach(cleanup);
afterAll(async () => {
  await server?.close();
});

describe('account screens', () => {
  it('offers the sign-in methods the server has, and signs in through the form', async () => {
    expect(store.getState().account.providers).toEqual({ google: false, dev: true });
    render(<pages.DashboardPage />);
    // Signed out: the dashboard asks you to sign in instead of showing anything.
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByText(/Welcome back/)).toBeNull();
    expect(screen.queryByText(/Continue with Google/)).toBeNull(); // not configured, so not offered
    expect(screen.getByText(/Development sign-in/)).toBeTruthy();

    const submit = screen.getByRole('button', { name: 'Sign in' });
    expect(submit.disabled).toBe(true); // needs a name first
    fireEvent.change(screen.getByLabelText(/Development sign-in/), { target: { value: 'Tester One' } });
    fireEvent.click(submit);
    await waitFor(() => expect(store.getState().account.user?.displayName).toBe('Tester One'));
    expect(jar.get('hex_session')).toBeTruthy();
  });

  it('shows an empty dashboard to a new player: 800, no games, nothing invented', async () => {
    render(<pages.DashboardPage />);
    await screen.findByText(/Welcome back, Tester One/);
    expect(screen.getAllByText('800')).toHaveLength(2); // current rating and peak
    expect(screen.getByText('Apprentice')).toBeTruthy();
    expect(screen.getByText(/Your rating history starts with your first game/)).toBeTruthy();
    expect(screen.getAllByText(/No games yet/).length).toBeGreaterThan(0);
    expect(screen.getByText(/No friends online right now/)).toBeTruthy();
  });

  it('after a game: shows the new rating, the chart, stats and the game in the list', async () => {
    const me = store.getState().account.user;
    const { gameId, ratings } = await playedGame(server.db, me.id, 31);
    render(<pages.DashboardPage />);
    await screen.findByText(/Welcome back/);
    const now = 800 + ratings.p1.delta;
    await waitFor(() => expect(screen.getAllByText(String(now)).length).toBeGreaterThan(0));
    expect(screen.getByRole('img', { name: new RegExp(`now ${now}`) })).toBeTruthy(); // the rating chart
    const tile = screen.getAllByText('Games')[0].closest('div');
    expect(within(tile).getByText('1')).toBeTruthy();
    expect(screen.getByText('Average score breakdown')).toBeTruthy();
    const link = screen.getByRole('link', { name: /Open game from/ });
    expect(link.getAttribute('href')).toBe(`#/games/${gameId}`);
    expect(screen.getAllByText(/rating (gained|lost)/).length).toBeGreaterThan(0);
  });

  it('lists the archive, filters it, and reopens a game with its scorecard, mistakes and rating change', async () => {
    const me = store.getState().account.user;
    await playedGame(server.db, me.id, 32);
    render(<pages.ArchivePage />);
    await screen.findByText(/2 games/);
    expect(screen.getAllByRole('link', { name: /Open game from/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '5-6p' }));
    await screen.findByText(/No games match these filters/);
    cleanup();

    const { games } = await server.db.gamesFor(me.id);
    render(<pages.ArchivedGamePage id={games[0].id} />);
    await screen.findByText('Post-game scorecard');
    expect(screen.getAllByRole('tab')).toHaveLength(4); // 3 players + summary
    expect(screen.getByText('Score breakdown')).toBeTruthy();
    expect(screen.getByText('Mistake audit')).toBeTruthy();
    expect(screen.getByText('Rating')).toBeTruthy(); // the rating banner from the archived result
    expect(screen.getByText(/Dice luck vs actual/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Game summary/ }));
    expect(screen.getByText('Dice rolls')).toBeTruthy();
    expect(screen.getByText('Awards')).toBeTruthy();
  });

  it('adds a friend by code, accepts a request, lists friends and removes one', async () => {
    const me = store.getState().account.user;
    const db = server.db;
    const zed = await db.upsertUser('dev:zed', { email: 'zed@dev.local', name: 'Zed' });
    const amy = await db.upsertUser('dev:amy', { email: 'amy@dev.local', name: 'Amy' });
    await db.requestFriend(amy.id, me.id); // Amy asks me

    render(<pages.FriendsPage />);
    await screen.findByText(/Requests \(1\)/);
    expect(screen.getByText('Amy')).toBeTruthy();
    expect(screen.getByText(me.friendCode)).toBeTruthy(); // my own code to share

    // Add Zed by code.
    const input = screen.getByLabelText('Friend code');
    fireEvent.change(input, { target: { value: zed.friendCode.toLowerCase() } });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await screen.findByText(/Request sent to Zed/);
    await screen.findByText(/Waiting for a reply \(1\)/);

    // A wrong code is explained, not swallowed.
    fireEvent.change(input, { target: { value: 'AAAAAAAA' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    await screen.findByText(/No player has that friend code/);

    // Accept Amy.
    fireEvent.click(within(screen.getByText('Amy').closest('li')).getByRole('button', { name: 'Accept' }));
    await screen.findByText(/You and Amy are now friends/);
    await screen.findByText(/Friends \(1\)/);
    expect(await db.friendStatus(me.id, amy.id)).toBe('friend');
    expect(await db.friendStatus(me.id, zed.id)).toBe('outgoing');
    // Friends show a rating and link to their profile.
    expect(screen.getAllByRole('link', { name: /Amy/ })[0].getAttribute('href')).toBe(`#/profile/${amy.id}`);
  });

  it("shows another player's profile with the right friend button, and never their email", async () => {
    const db = server.db;
    const me = store.getState().account.user;
    const stranger = await db.upsertUser('dev:stranger', { email: 'stranger@dev.local', name: 'Stranger' });
    await playedGame(db, stranger.id, 33, null);
    render(<pages.ProfilePage id={stranger.id} />);
    await screen.findByRole('heading', { name: 'Stranger' });
    expect(screen.getByRole('button', { name: '+ Add friend' })).toBeTruthy();
    expect(screen.queryByText(/stranger@dev\.local/)).toBeNull();
    expect(screen.queryByText(/Delete my account/)).toBeNull(); // settings are only for your own profile
    // Their archive is private: summaries only, no links.
    expect(screen.queryByRole('link', { name: /Open game from/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ Add friend' }));
    await screen.findByRole('button', { name: /Request sent/ });
    expect(await db.friendStatus(me.id, stranger.id)).toBe('outgoing');
  });

  it('lets you rename yourself on your own profile and validates the name', async () => {
    render(<pages.ProfilePage id={null} />);
    await screen.findByRole('heading', { name: /Tester One/ });
    expect(screen.getByText('Your account')).toBeTruthy();
    expect(screen.getByText(/only visible to you/)).toBeTruthy();
    const name = screen.getByLabelText('Display name');
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save.disabled).toBe(true); // unchanged
    fireEvent.change(name, { target: { value: 'T' } });
    expect(save.disabled).toBe(true); // too short
    fireEvent.change(name, { target: { value: 'Tester Prime' } });
    fireEvent.click(save);
    await screen.findByText('Saved');
    await waitFor(() => expect(store.getState().account.user.displayName).toBe('Tester Prime'));
  });

  it('shows the nav only to signed-in players, then signs out', async () => {
    render(<pages.Shell><p>page</p></pages.Shell>);
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Friends' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Game archive' })).toBeTruthy();
    expect(screen.getByText('Tester Prime')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(store.getState().account.user).toBeNull());
    expect(jar.get('hex_session')).toBeUndefined();
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Dashboard' })).toBeNull());
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy();
    // And the protected pages ask again.
    cleanup();
    render(<pages.ArchivePage />);
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
  });

  it('shows the Rookie welcome modal on each tutorial click until every lesson is complete', () => {
    localStorage.removeItem(TUTORIAL_STORAGE_KEY);
    window.location.hash = '#/dashboard';
    const renderShell = () => render(<pages.Shell><p>page</p></pages.Shell>);
    renderShell();

    fireEvent.click(screen.getByRole('link', { name: 'Tutorial' }));
    expect(screen.getByRole('dialog', { name: 'Catan tutorial welcome' })).toBeTruthy();
    expect(screen.getByText('Hey, fatty, ready to learn how to win?')).toBeTruthy();
    expect(window.location.hash).toBe('#/dashboard');

    fireEvent.click(screen.getByRole('button', { name: 'Maybe later' }));
    expect(screen.queryByRole('dialog', { name: 'Catan tutorial welcome' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Tutorial' }));
    expect(screen.getByRole('dialog', { name: 'Catan tutorial welcome' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Let’s learn' }));
    expect(window.location.hash).toBe('#/tutorial');
    cleanup();

    window.location.hash = '#/dashboard';
    renderShell();
    fireEvent.click(screen.getByRole('link', { name: 'Tutorial' }));
    expect(screen.getByRole('dialog', { name: 'Catan tutorial welcome' })).toBeTruthy();
    cleanup();

    localStorage.setItem(TUTORIAL_STORAGE_KEY, JSON.stringify({
      version: 1,
      completed: TUTORIAL_LESSONS.slice(0, -1).map((lesson) => lesson.id),
      runs: {},
    }));
    window.location.hash = '#/dashboard';
    renderShell();
    fireEvent.click(screen.getByRole('link', { name: 'Tutorial' }));
    expect(screen.getByRole('dialog', { name: 'Catan tutorial welcome' })).toBeTruthy();
    cleanup();

    localStorage.setItem(TUTORIAL_STORAGE_KEY, JSON.stringify({
      version: 1,
      completed: TUTORIAL_LESSONS.map((lesson) => lesson.id),
      runs: {},
    }));
    window.location.hash = '#/dashboard';
    renderShell();
    fireEvent.click(screen.getByRole('link', { name: 'Tutorial' }));
    expect(screen.queryByRole('dialog', { name: 'Catan tutorial welcome' })).toBeNull();
    localStorage.removeItem(TUTORIAL_STORAGE_KEY);
    cleanup();
  });

});

describe('rating chart', () => {
  it('draws one point per game plus the start, labels the latest rating, and offers a table', () => {
    const history = [
      { gameId: 'a', at: 1_700_000_000_000, rating: 820, delta: 20 },
      { gameId: 'b', at: 1_700_100_000_000, rating: 804, delta: -16 },
      { gameId: 'c', at: 1_700_200_000_000, rating: 831, delta: 27 },
    ];
    const { container } = render(<pages.RatingChart history={history} />);
    expect(container.querySelectorAll('circle')).toHaveLength(4);
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('Rating over your last 3 rated games, now 831');
    expect(screen.getByText('Table view')).toBeTruthy();
    expect(container.textContent).not.toContain('NaN');
    // The hover/focus readout names the game.
    fireEvent.focus(screen.getByLabelText('Game 2: rating 804, -16'));
    expect(screen.getByText(/Game 2 · .* · rating 804 \(-16\)/)).toBeTruthy();
  });

  it('says what will appear when there is no history yet', () => {
    render(<pages.RatingChart history={[]} />);
    expect(screen.getByText(/starts with your first game/)).toBeTruthy();
  });
});
