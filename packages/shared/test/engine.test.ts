import { describe, expect, it } from 'vitest';
import {
  type Action,
  type GameState,
  RESOURCES,
  activePlayerId,
  applyAction,
  getLegalMoves,
  redactStateFor,
  totalResources,
  validateAction,
} from '../src';
import { autoSetup, newGame, rollTotal, setHand, tweak } from './helpers';

const giveCards = (s: GameState, pid: string, cards: string[], boughtOnTurn = 0) =>
  tweak(s, (d) => {
    d.players.find((p) => p.id === pid)!.devCards.push(...cards.map((type) => ({ type: type as 'knight', boughtOnTurn })));
  });

describe('development cards', () => {
  it('cannot be played on the turn bought; one per turn; knight before roll returns to roll', () => {
    let s = rollTotal(autoSetup(newGame(3)), 6);
    s = setHand(s, 'p1', { ore: 1, wool: 1, grain: 1 });
    s = tweak(s, (d) => d.devDeck.push('knight'));
    s = applyAction(s, { type: 'BUY_DEV_CARD', playerId: 'p1' });
    expect(s.players[0].devCards).toEqual([{ type: 'knight', boughtOnTurn: 1 }]);
    expect(validateAction(s, { type: 'PLAY_KNIGHT', playerId: 'p1' })).toMatch(/no playable/);

    // Advance to p1's next turn.
    s = applyAction(s, { type: 'END_TURN', playerId: 'p1' });
    for (const pid of ['p2', 'p3']) {
      s = rollTotal(s, 6);
      s = applyAction(s, { type: 'END_TURN', playerId: pid });
    }
    s = giveCards(s, 'p1', ['knight']);
    expect(s.phase).toBe('roll');
    s = applyAction(s, { type: 'PLAY_KNIGHT', playerId: 'p1' });
    expect(s.phase).toBe('robber');
    expect(s.returnPhase).toBe('roll');
    const hex = s.board.hexes.find((h) => h.id !== s.robberHex && h.vertices.every((v) => !s.buildings[v]))!;
    s = applyAction(s, { type: 'MOVE_ROBBER', playerId: 'p1', hex: hex.id });
    expect(s.phase).toBe('roll');
    expect(validateAction(s, { type: 'PLAY_KNIGHT', playerId: 'p1' })).toMatch(/already played/);
  });

  it('largest army needs 3 knights and must be strictly exceeded', () => {
    let s = rollTotal(autoSetup(newGame(3)), 6);
    s = tweak(s, (d) => {
      d.players[1].knightsPlayed = 3;
      d.largestArmy.holder = 'p2';
      d.players[0].knightsPlayed = 3;
    });
    s = giveCards(s, 'p1', ['knight']);
    s = applyAction(s, { type: 'PLAY_KNIGHT', playerId: 'p1' });
    expect(s.largestArmy.holder).toBe('p1');
    expect(s.actionLog.at(-1)!.events).toContainEqual({ type: 'LARGEST_ARMY_CHANGED', from: 'p2', to: 'p1' });
  });

  it('road building, year of plenty, and monopoly', () => {
    let s = rollTotal(autoSetup(newGame(3)), 6);
    s = giveCards(s, 'p1', ['roadBuilding']);
    const roadsBefore = s.players[0].roadsLeft;
    s = applyAction(s, { type: 'PLAY_ROAD_BUILDING', playerId: 'p1' });
    expect(s.phase).toBe('roadBuilding');
    for (let i = 0; i < 2; i++) s = applyAction(s, getLegalMoves(s, 'p1')[0]);
    expect(s.phase).toBe('main');
    expect(s.players[0].roadsLeft).toBe(roadsBefore - 2);

    // Next turn: year of plenty, then (following turn) monopoly.
    s = tweak(s, (d) => (d.devCardPlayedThisTurn = false));
    s = setHand(s, 'p1', {});
    s = giveCards(s, 'p1', ['yearOfPlenty']);
    s = applyAction(s, { type: 'PLAY_YEAR_OF_PLENTY', playerId: 'p1', resources: ['ore', 'ore'] });
    expect(s.players[0].resources.ore).toBe(2);

    s = tweak(s, (d) => (d.devCardPlayedThisTurn = false));
    s = setHand(s, 'p2', { wool: 3 });
    s = setHand(s, 'p3', { wool: 2, ore: 1 });
    s = giveCards(s, 'p1', ['monopoly']);
    s = applyAction(s, { type: 'PLAY_MONOPOLY', playerId: 'p1', resource: 'wool' });
    expect(s.players[0].resources.wool).toBe(5);
    expect(s.players[1].resources.wool).toBe(0);
    expect(s.players[2].resources).toMatchObject({ wool: 0, ore: 1 });
  });
});

describe('trading', () => {
  it('maritime trade uses 4:1 by default and port ratios when available', () => {
    let s = rollTotal(autoSetup(newGame(3)), 6);
    s = setHand(s, 'p1', { brick: 4 });
    expect(validateAction(s, { type: 'BANK_TRADE', playerId: 'p1', give: 'brick', receive: 'ore' })).toBeNull();
    // Hand p1 a 2:1 brick port.
    const port = s.board.ports.find((p) => p.type === 'brick')!;
    s = tweak(s, (d) => {
      for (const v of port.vertices) delete d.buildings[v];
      d.buildings[port.vertices[0]] = { owner: 'p1', type: 'settlement' };
    });
    s = setHand(s, 'p1', { brick: 2 });
    s = applyAction(s, { type: 'BANK_TRADE', playerId: 'p1', give: 'brick', receive: 'ore' });
    expect(s.players[0].resources).toMatchObject({ brick: 0, ore: 1 });
  });

  it('player trade: offer, accept, confirm; rejection by all closes it', () => {
    let s = rollTotal(autoSetup(newGame(3)), 6);
    s = setHand(s, 'p1', { brick: 2 });
    s = setHand(s, 'p2', { ore: 1 });
    s = setHand(s, 'p3', {});
    s = applyAction(s, { type: 'OFFER_TRADE', playerId: 'p1', give: { ...{ brick: 2 } } as never, get: { ore: 1 } as never });
    const id = s.trades[0].id;
    // Nobody has accepted yet: the proposer can cancel or add another offer, but not confirm, build or end the turn.
    const types = new Set(getLegalMoves(s, 'p1').map((a) => a.type));
    expect([...types].sort()).toEqual(['CANCEL_TRADE', 'OFFER_TRADE']);
    expect(validateAction(s, { type: 'END_TURN', playerId: 'p1' })).toMatch(/open trades/);
    expect(validateAction(s, { type: 'ACCEPT_TRADE', playerId: 'p3', tradeId: id })).toMatch(/insufficient/);
    expect(validateAction(s, { type: 'CONFIRM_TRADE', playerId: 'p1', tradeId: id, withPlayer: 'p2' })).toMatch(/not accepted/);
    s = applyAction(s, { type: 'ACCEPT_TRADE', playerId: 'p2', tradeId: id });
    expect(getLegalMoves(s, 'p1')).toContainEqual({ type: 'CONFIRM_TRADE', playerId: 'p1', tradeId: id, withPlayer: 'p2' });
    expect(getLegalMoves(s, 'p1').filter((a) => a.type === 'CONFIRM_TRADE')).toHaveLength(1);
    s = applyAction(s, { type: 'CONFIRM_TRADE', playerId: 'p1', tradeId: id, withPlayer: 'p2' });
    expect(s.players[0].resources).toMatchObject({ brick: 0, ore: 1 });
    expect(s.players[1].resources).toMatchObject({ brick: 2, ore: 0 });
    expect(s.trades).toHaveLength(0);

    s = applyAction(s, { type: 'OFFER_TRADE', playerId: 'p1', give: { ore: 1 } as never, get: { wool: 1 } as never });
    s = applyAction(s, { type: 'REJECT_TRADE', playerId: 'p2', tradeId: s.trades[0].id });
    s = applyAction(s, { type: 'REJECT_TRADE', playerId: 'p3', tradeId: s.trades[0].id });
    expect(s.trades).toHaveLength(0);
    expect(validateAction(s, { type: 'OFFER_TRADE', playerId: 'p1', give: { ore: 1 } as never, get: { ore: 1 } as never })).toMatch(/itself/);
  });
});

describe('victory and logging', () => {
  it('ends the game when the current player reaches 10 VP', () => {
    let s = rollTotal(autoSetup(newGame(3)), 6);
    s = giveCards(s, 'p1', Array(7).fill('victoryPoint'));
    s = setHand(s, 'p1', { grain: 2, ore: 3 });
    const v = Object.keys(s.buildings).find((x) => s.buildings[x].owner === 'p1')!;
    s = applyAction(s, { type: 'BUILD_CITY', playerId: 'p1', vertex: v });
    expect(s.winner).toBe('p1');
    expect(s.phase).toBe('gameOver');
    expect(s.actionLog.at(-1)!.events).toContainEqual({ type: 'GAME_WON', playerId: 'p1', victoryPoints: 10 });
    for (const p of s.players) expect(getLegalMoves(s, p.id)).toEqual([]);
  });

  it('log entries carry turn numbers, player ids and pre/post context', () => {
    let s = rollTotal(autoSetup(newGame(3)), 8);
    s = applyAction(s, { type: 'END_TURN', playerId: 'p1' });
    const log = s.actionLog;
    expect(log.map((e) => e.seq)).toEqual(log.map((_, i) => i));
    const roll = log.at(-2)!;
    expect(roll).toMatchObject({ turn: 1, playerId: 'p1', action: { type: 'ROLL_DICE' } });
    expect(roll.pre.phase).toBe('roll');
    expect(roll.post.phase).toBe('main');
    expect(roll.events[0]).toMatchObject({ type: 'DICE_ROLLED', total: 8 });
    expect(log.at(-1)!.post.turn).toBe(2);
    expect(Object.isFrozen(log[0])).toBe(true);
  });

  it('redacts hidden information per viewer', () => {
    let s = rollTotal(autoSetup(newGame(3)), 6);
    s = giveCards(s, 'p2', ['victoryPoint']);
    const view = redactStateFor(s, 'p1');
    expect(view.players[0].resources).not.toBeNull();
    expect(view.players[1].resources).toBeNull();
    expect(view.players[1].devCards).toBeNull();
    expect(view.players[1].devCardCount).toBe(1);
    expect('rng' in view).toBe(false);
    expect('devDeck' in view).toBe(false);
    const post = view.actionLog.at(-1)!.post;
    expect(post.hands.p2).toEqual({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 });
  });
});

describe('random playouts (invariants)', () => {
  const cases = [
    [3, 11], [4, 22], [5, 33], [6, 44], [4, 55], [6, 66],
  ] as const;
  const finished: boolean[] = [];
  it.each(cases)('%i players, seed %i', (n, seed) => {
    let s = newGame(n, seed);
    let r = seed;
    const rand = (k: number) => {
      r = (r * 1103515245 + 12345) % 2147483648;
      return r % k;
    };
    const perResource = n <= 4 ? 19 : 24;
    for (let step = 0; step < 2500 && s.phase !== 'gameOver'; step++) {
      const options: Action[] = [];
      for (const p of s.players) options.push(...getLegalMoves(s, p.id));
      expect(options.length, `stuck in ${s.phase}`).toBeGreaterThan(0);
      // Prefer progress-making moves so games actually advance.
      const builds = options.filter((a) => /^(BUILD|PLACE|BUY|PLAY)/.test(a.type));
      const pool = builds.length && rand(3) > 0 ? builds : options.filter((a) => a.type !== 'OFFER_TRADE' || rand(10) === 0);
      const a = (pool.length ? pool : options)[rand(pool.length || options.length)];
      s = applyAction(s, a);
      for (const res of RESOURCES) {
        const held = s.players.reduce((t, p) => t + p.resources[res], 0);
        expect(held + s.bank[res]).toBe(perResource);
        expect(s.bank[res]).toBeGreaterThanOrEqual(0);
      }
      for (const p of s.players) {
        expect(p.roadsLeft).toBeGreaterThanOrEqual(0);
        expect(p.settlementsLeft).toBeGreaterThanOrEqual(0);
        expect(p.citiesLeft).toBeGreaterThanOrEqual(0);
      }
      if (s.phase !== 'gameOver') expect(activePlayerId(s)).not.toBeNull();
    }
    expect(s.actionLog.length).toBeGreaterThan(50);
    finished.push(s.phase === 'gameOver');
    expect(totalResources(s.bank)).toBeLessThanOrEqual(perResource * 5);
  });

  it('at least some random playouts reach a winner', () => {
    expect(finished.some(Boolean)).toBe(true);
  });
});
