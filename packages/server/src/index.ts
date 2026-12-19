// Placeholder authoritative server entry. Socket.io wiring comes next; the engine
// in @hex/shared is the single source of truth for rules.
import { createGame, getLegalMoves } from '@hex/shared';

const game = createGame({
  players: [
    { id: 'p1', name: 'P1' },
    { id: 'p2', name: 'P2' },
    { id: 'p3', name: 'P3' },
  ],
  seed: 1,
});
console.log(`engine ready: ${game.board.hexes.length} hexes, ${getLegalMoves(game, 'p1').length} opening moves`);
