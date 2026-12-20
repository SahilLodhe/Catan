# @hex/server

Socket.io game server wrapping the `@hex/shared` engine. The server is authoritative: clients send
*intents*, the engine validates them, and every client gets a sanitized view of the result.

```
pnpm --filter @hex/server start      # PORT, CORS_ORIGIN, BOT_DELAY_MS, BOT_FILL_ON_DISCONNECT,
                                     # DISCONNECT_GRACE_MS, FILL_BOT_KIND, MAX_ROOMS, ROOM_IDLE_MS
pnpm --filter @hex/server test
```

`GET /health` -> `{ ok, rooms }`.

## Client -> server (every event takes an ack callback; acks are `{ ok: true, ... }` or `{ ok: false, error }`)

| event | payload | notes |
|---|---|---|
| `room:create` | `{ name, seats: 3-6, seatConfig?: ('open'\|'bot-easy'\|'bot-medium')[], settings? }` | `seatConfig` pre-assigns seats 2..n. 3-4 seats = standard board, 5-6 = extended + Special Building Phase. Ack: `{ code, seat, token, room }` |
| `room:join` | `{ code, name }` | Ack: `{ code, seat, token, room }` |
| `room:resume` | `{ code, token }` | Reconnect. Takes the seat over from any other socket (which gets `session:replaced`) and from a stand-in bot. |
| `room:configureSeat` | `{ seat, config }` | host, lobby only; can't touch human seats |
| `room:settings` | `{ settings }` | host. `botDelayMs` (0-60000, default 1000), `botFillOnDisconnect`, `disconnectGraceMs`, `fillBotKind` |
| `room:start` | | host; every seat must be filled and every human connected |
| `room:leave` | | lobby: seat reopens. In game: a bot takes the seat for good and the token is revoked |
| `game:action` | `{ action }` | `action.playerId` must be your own seat's id |
| `game:legalMoves` | | your legal moves (capped at 500, `truncated` flag) |
| `game:sync` | | re-sends the full state, including the board |

**Keep the `token`.** It is shown once (in the create/join ack), is the only way back into a seat, and is
never sent to anyone else.

## Server -> client

- `room:update` `RoomView` - seats, host, settings. Never contains tokens.
- `game:state` `{ seq, view, entry }` - after every action. `view` is a `PublicGameView` for *you*; `entry` is that
  action's log entry as you may see it. The static board is included only on start/resume/sync.
- `game:over` `{ winner, turns, scorecards, mistakes, view }` - final scorecards and per-player mistake audits.
  Re-sent when a player resumes after the game ended.
- `session:replaced` - another socket took your seat.

## What a client can and cannot see

Your own exact hand and unplayed dev cards (including VP cards); for opponents only card *counts*. Hidden VP
totals are only in `view.vp.total` for yourself. The deck order and RNG state are never sent. Other players'
hands are blanked in log snapshots, and private events (which card you drew, which card was stolen from you)
are delivered only to the players involved. At game over everything except deck and RNG is revealed.

## Randomness

All randomness is server-side and unpredictable to clients. The engine's PRNG is 32-bit and could be recovered
from visible dice, so the server re-seeds it from the OS CSPRNG before every `ROLL_DICE` and `STEAL`, and shuffles
the dev deck with CSPRNG draws. Seeds are kept in `room.rngAudit` for replay. Clients cannot supply a seed.

## Bots

Bot seats are driven by `Room`'s bot runner with `botDelayMs` between actions (default 1000ms). With
`botFillOnDisconnect`, a human who drops mid-game is replaced by a bot after `disconnectGraceMs`; resuming with
their token takes the seat back.
