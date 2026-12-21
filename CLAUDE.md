# Catan Real-Time + Bot Analytics App

## Structure

- `packages/shared`: Pure TypeScript engine, hex math, `getLegalMoves`, `applyAction`, `actionLog`, bots, and `generateScorecards`. Zero UI or socket imports.
- `packages/server`: Node.js + TypeScript + Socket.io authoritative server.
- `packages/client`: React + Vite + Tailwind frontend.

## Rules Contract

- Modes: 3-4 player (19 hexes, 54 intersections) and 5-6 player (30 hexes, 80 intersections, optional Special Building Phase).
- Special Building Phase (5-6p only, optional): when creating a 5-6 player room the host chooses whether to play it (`RoomSettings.specialBuildPhase`, default on; stored in game state as `specialBuildEnabled`; changeable only in the lobby, never once the game has started; always off for 3-4p). If off, turns follow the normal Catan rules with no build-only turns between players. If on: after a player's turn ends, other players may build (roads, settlements, cities) in order, with NO trades, NO dev cards, and NO robber moves.
- Player trades: the turn player may have several offers open at once (at most 4, no exact duplicates). A recipient's counter-offer is its own deal in the offer's thread (`threadId`); the offer stays open for everyone else. Every offer and every counter has its own 20 s clock (human-only), and completing a deal closes its whole thread. Building, bank trades and ending the turn wait until no deal is open.
- 7-out discard: Players with >7 cards discard floor(count / 2).
- Hidden info: Never broadcast opponent resource hands or unplayed VP dev cards to other clients.
- Longest Road: 5+ segments; splitting a road by an opponent settlement recalculates immediately.
- Fail closed in `getLegalMoves()` on ambiguous states.
