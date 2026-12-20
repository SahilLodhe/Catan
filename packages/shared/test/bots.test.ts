import { beforeAll, describe, expect, it } from 'vitest';
import {
  type BotKind,
  type GameState,
  EasyBot,
  MediumBot,
  applyAction,
  createBot,
  createGame,
  getLegalMoves,
  nextActor,
  playGame,
  settlementEV,
  validateAction,
} from '../src';
import { autoSetup, ids, newGame } from './helpers';

function botGame(n: number, seed: number, kinds: (i: number) => BotKind, opts?: Parameters<typeof playGame>[2]): GameState {
  const pids = ids(n);
  const bots = Object.fromEntries(pids.map((id, i) => [id, createBot(kinds(i), seed * 10 + i)]));
  return playGame(createGame({ players: pids.map((id) => ({ id })), seed }), bots, opts);
}

describe('bot agents', () => {
  it.each([3, 4, 5, 6])('mixed Medium/Easy %i-player game plays legally to a winner', (n) => {
    const s = botGame(n, 100 + n, (i) => (i % 2 === 0 ? 'medium' : 'easy'));
    expect(s.phase).toBe('gameOver'); // the engine throws on any illegal action, so reaching here means all were legal
    expect(s.winner).not.toBeNull();
  });

  it('EasyBot alone plays a long legal game without stalling or throwing', () => {
    const s = botGame(4, 7, () => 'easy', { maxTurns: 150 });
    expect(s.actionLog.length).toBeGreaterThan(100);
  });

  it('is deterministic for fixed seeds', () => {
    const a = botGame(4, 21, (i) => (i < 2 ? 'medium' : 'easy'));
    const b = botGame(4, 21, (i) => (i < 2 ? 'medium' : 'easy'));
    expect(b.actionLog.length).toBe(a.actionLog.length);
    expect(b.actionLog.at(-1)!.post).toEqual(a.actionLog.at(-1)!.post);
  });

  it('every returned action validates, for every seat that must act', () => {
    let s = newGame(5, 3);
    const bots = Object.fromEntries(ids(5).map((id, i) => [id, i % 2 ? new EasyBot(i) : new MediumBot(i)]));
    for (let i = 0; i < 400 && s.phase !== 'gameOver'; i++) {
      const actor = nextActor(s)!;
      const a = bots[actor].chooseAction(s, actor);
      expect(validateAction(s, a)).toBeNull();
      s = applyAction(s, a);
    }
  });

  it('MediumBot opens on a top-EV site and its robber avoids its own hexes', () => {
    const s0 = newGame(3, 9);
    const first = new MediumBot(1).chooseAction(s0, 'p1');
    if (first.type !== 'PLACE_SETTLEMENT') throw new Error('expected settlement');
    const best = Math.max(...Object.keys(s0.board.vertices).map((v) => settlementEV(s0.board, v)));
    expect(settlementEV(s0.board, first.vertex)).toBeGreaterThan(best - 0.11);

    // Force a 7 with nobody over 7 cards and let the Medium bot place the robber.
    let s = autoSetup(newGame(3, 9));
    for (let seed = 1; ; seed++) {
      const r = applyAction({ ...s, rng: seed }, { type: 'ROLL_DICE', playerId: 'p1' });
      if (r.dice![0] + r.dice![1] === 7) {
        s = r;
        break;
      }
    }
    expect(s.phase).toBe('robber');
    const move = new MediumBot(1).chooseAction(s, 'p1');
    if (move.type !== 'MOVE_ROBBER') throw new Error('expected robber move');
    const onOwn = s.board.hexById[move.hex].vertices.some((v) => s.buildings[v]?.owner === 'p1');
    expect(onOwn).toBe(false);
    expect(getLegalMoves(s, 'p1').some((a) => a.type === 'MOVE_ROBBER' && a.hex === move.hex)).toBe(true);
  });
});
