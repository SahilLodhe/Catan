import { describe, expect, it } from 'vitest';
import { type GameState, MAX_OPEN_OFFERS, applyAction, createBot, getLegalMoves, pendingActors, playGame, validateAction } from '../src';
import { autoSetup, newGame, rollTotal, setHand } from './helpers';

const rc = (p: Record<string, number>) => p as never;

/** p1 holds brick+lumber, p2 holds ore+wool, p3 holds grain; p1 is on turn in the main phase. */
function table(): GameState {
  let s = rollTotal(autoSetup(newGame(3)), 6);
  s = setHand(s, 'p1', { brick: 3, lumber: 3 });
  s = setHand(s, 'p2', { ore: 2, wool: 2 });
  s = setHand(s, 'p3', { grain: 2, ore: 1 });
  return s;
}

const offer = (s: GameState, give: Record<string, number>, get: Record<string, number>, to?: string[]) =>
  applyAction(s, { type: 'OFFER_TRADE', playerId: 'p1', give: rc(give), get: rc(get), ...(to ? { to } : {}) });

describe('simultaneous trades', () => {
  it('lets the turn player keep several different offers open at once', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 });
    s = offer(s, { lumber: 1 }, { wool: 1 }, ['p2']);
    s = offer(s, { brick: 1 }, { grain: 1 }, ['p3']);
    expect(s.trades.map((t) => t.id)).toEqual([1, 2, 3]);
    expect(s.trades.every((t) => t.threadId === t.id)).toBe(true);
    // Each deal is answered on its own.
    s = applyAction(s, { type: 'ACCEPT_TRADE', playerId: 'p2', tradeId: 2 });
    expect(s.trades.find((t) => t.id === 1)!.responses.p2).toBe('pending');
    expect(s.trades.find((t) => t.id === 2)!.responses.p2).toBe('accepted');
  });

  it('refuses a duplicate offer and more than the cap, but not different ones', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 });
    expect(validateAction(s, { type: 'OFFER_TRADE', playerId: 'p1', give: rc({ brick: 1 }), get: rc({ ore: 1 }) })).toMatch(/exact offer/);
    expect(validateAction(s, { type: 'OFFER_TRADE', playerId: 'p1', give: rc({ brick: 1 }), get: rc({ ore: 1 }), to: ['p2'] })).toBeNull();
    s = offer(s, { brick: 2 }, { ore: 1 });
    s = offer(s, { brick: 3 }, { ore: 1 });
    s = offer(s, { lumber: 1 }, { ore: 1 });
    expect(s.trades.filter((t) => !t.counterBy)).toHaveLength(MAX_OPEN_OFFERS);
    expect(validateAction(s, { type: 'OFFER_TRADE', playerId: 'p1', give: rc({ lumber: 2 }), get: rc({ ore: 1 }) })).toMatch(/at most/);
  });

  it('keeps building, bank trades and ending the turn blocked while any deal is open', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 });
    expect(validateAction(s, { type: 'END_TURN', playerId: 'p1' })).toMatch(/open trades/);
    expect(validateAction(s, { type: 'BANK_TRADE', playerId: 'p1', give: 'brick', receive: 'ore' })).toMatch(/open trades/);
    s = applyAction(s, { type: 'CANCEL_TRADE', playerId: 'p1', tradeId: 1 });
    expect(validateAction(s, { type: 'END_TURN', playerId: 'p1' })).toBeNull();
  });

  it('only the proposer can confirm or cancel; only the addressed player can answer', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { wool: 1 }, ['p2']);
    expect(validateAction(s, { type: 'ACCEPT_TRADE', playerId: 'p3', tradeId: 1 })).toMatch(/not offered/);
    expect(validateAction(s, { type: 'CANCEL_TRADE', playerId: 'p2', tradeId: 1 })).toMatch(/no such trade/);
    expect(validateAction(s, { type: 'ACCEPT_TRADE', playerId: 'p2', tradeId: 99 })).toMatch(/no such trade/);
  });

  it('answering one deal does not close the others, and a rejected offer closes by itself', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 }, ['p2']);
    s = offer(s, { lumber: 1 }, { wool: 1 }, ['p2']);
    s = applyAction(s, { type: 'REJECT_TRADE', playerId: 'p2', tradeId: 1 });
    expect(s.trades.map((t) => t.id)).toEqual([2]);
  });

  it('completing a deal leaves unrelated offers open and takes the right cards', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 }, ['p2']);
    s = offer(s, { lumber: 1 }, { grain: 1 }, ['p3']);
    s = applyAction(s, { type: 'ACCEPT_TRADE', playerId: 'p2', tradeId: 1 });
    s = applyAction(s, { type: 'CONFIRM_TRADE', playerId: 'p1', tradeId: 1, withPlayer: 'p2' });
    expect(s.players[0].resources).toMatchObject({ brick: 2, ore: 1, lumber: 3 });
    expect(s.players[1].resources).toMatchObject({ brick: 1, ore: 1 });
    expect(s.trades.map((t) => t.id)).toEqual([2]);
  });

  it('a deal that has become unaffordable cannot be confirmed', () => {
    let s = table();
    s = offer(s, { brick: 3 }, { ore: 1 }, ['p2']);
    s = offer(s, { brick: 3 }, { grain: 1 }, ['p3']);
    s = applyAction(s, { type: 'ACCEPT_TRADE', playerId: 'p2', tradeId: 1 });
    s = applyAction(s, { type: 'ACCEPT_TRADE', playerId: 'p3', tradeId: 2 });
    s = applyAction(s, { type: 'CONFIRM_TRADE', playerId: 'p1', tradeId: 1, withPlayer: 'p2' });
    expect(s.trades).toHaveLength(1);
    expect(validateAction(s, { type: 'CONFIRM_TRADE', playerId: 'p1', tradeId: 2, withPlayer: 'p3' })).toMatch(/no such trade|no longer afford/);
  });
});

describe('counter-offers are threaded to their offer', () => {
  const counter = (s: GameState, by: string, tradeId: number, give: Record<string, number>, get: Record<string, number>) =>
    applyAction(s, { type: 'COUNTER_TRADE', playerId: by, tradeId, give: rc(give), get: rc(get) });

  it('a counter is its own deal in the offer\'s thread; the offer stays open for the others', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 });
    s = counter(s, 'p2', 1, { brick: 1 }, { ore: 2 });
    const original = s.trades.find((t) => t.id === 1)!;
    const reply = s.trades.find((t) => t.counterBy === 'p2')!;
    expect(original.responses).toMatchObject({ p2: 'countered', p3: 'pending' });
    expect(reply).toMatchObject({ id: 2, threadId: 1, from: 'p1', to: ['p2'], counterBy: 'p2' });
    // p2 cannot answer the offer again, and the counter cannot be countered.
    expect(validateAction(s, { type: 'ACCEPT_TRADE', playerId: 'p2', tradeId: 1 })).toMatch(/countered/);
    expect(validateAction(s, { type: 'COUNTER_TRADE', playerId: 'p2', tradeId: 2, give: rc({ brick: 1 }), get: rc({ ore: 1 }) })).toMatch(/cannot counter/);
  });

  it('two players can counter the same offer, each in their own deal', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 });
    s = counter(s, 'p2', 1, { brick: 1 }, { ore: 2 });
    s = counter(s, 'p3', 1, { brick: 2 }, { ore: 1 });
    expect(s.trades.filter((t) => t.threadId === 1).map((t) => t.id)).toEqual([2, 3]); // the offer itself has closed: all answered
    expect(s.trades.find((t) => t.id === 1)).toBeUndefined();
    expect(s.trades.map((t) => t.counterBy)).toEqual(['p2', 'p3']);
  });

  it('confirming a counter closes the whole thread but not other threads', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 }, ['p2', 'p3']);
    s = offer(s, { lumber: 1 }, { wool: 1 }, ['p2']);
    s = counter(s, 'p2', 1, { brick: 1 }, { ore: 2 });
    s = applyAction(s, { type: 'CONFIRM_TRADE', playerId: 'p1', tradeId: 3, withPlayer: 'p2' });
    expect(s.players[0].resources).toMatchObject({ brick: 2, ore: 2 });
    expect(s.trades.map((t) => t.id)).toEqual([2]); // thread 1 (offer + counter) closed; the lumber offer lives on
  });

  it('declining or cancelling a counter leaves its offer and the other counters alone', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 });
    s = counter(s, 'p2', 1, { brick: 1 }, { ore: 2 });
    s = applyAction(s, { type: 'CANCEL_TRADE', playerId: 'p1', tradeId: 2 });
    expect(s.trades.map((t) => t.id)).toEqual([1]);
    expect(s.trades[0].responses.p2).toBe('countered');
  });
});

describe('who owes an action', () => {
  it('lists every undecided recipient across deals, and the proposer once a deal needs a decision', () => {
    let s = table();
    s = offer(s, { brick: 1 }, { ore: 1 }, ['p2']);
    s = offer(s, { lumber: 1 }, { grain: 1 }, ['p3']);
    expect(pendingActors(s)).toEqual(['p2', 'p3']);
    s = applyAction(s, { type: 'ACCEPT_TRADE', playerId: 'p2', tradeId: 1 });
    expect(pendingActors(s)).toEqual(['p3', 'p1']);
    expect(getLegalMoves(s, 'p3').map((a) => a.type)).toEqual(expect.arrayContaining(['ACCEPT_TRADE', 'REJECT_TRADE']));
  });
});

describe('bots with multiple deals', () => {
  it('whole bot games still finish with the new trade model', () => {
    for (const seed of [3, 11, 29]) {
      const s = newGame(4, seed);
      const bots = Object.fromEntries(s.players.map((p, i) => [p.id, createBot(i % 2 ? 'easy' : 'medium', seed + i)]));
      const end = playGame(s, bots);
      expect(end.phase).toBe('gameOver');
      expect(end.trades).toHaveLength(0);
    }
  });
});
