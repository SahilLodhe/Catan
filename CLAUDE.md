# Catan Real-Time + Bot Analytics App

## Structure

- `packages/shared`: Pure TypeScript engine, hex math, `getLegalMoves`, `applyAction`, `actionLog`, bots, and `generateScorecards`. Zero UI or socket imports.
- `packages/server`: Node.js + TypeScript + Socket.io authoritative server.
- `packages/client`: React + Vite + Tailwind frontend.

## Rules Contract

- Modes: 3-4 player (19 hexes, 54 intersections) and 5-6 player (30 hexes, 80 intersections, Special Building Phase).
- Special Building Phase (5-6p only): After a player's turn ends, other players may build (roads, settlements, cities) in order, with NO trades, NO dev cards, and NO robber moves.
- 7-out discard: Players with >7 cards discard floor(count / 2).
- Hidden info: Never broadcast opponent resource hands or unplayed VP dev cards to other clients.
- Longest Road: 5+ segments; splitting a road by an opponent settlement recalculates immediately.
- Fail closed in `getLegalMoves()` on ambiguous states.
