/**
 * Bot simulator: plays 10 games (5 at 3-4 players, 5 at 5-6 players) with a mix of
 * EasyBot and MediumBot seats, then prints per-game results, aggregate stats by bot
 * type, and sample scorecards + flagged mistakes.
 *
 *   pnpm --filter @hex/shared simulate [-- <baseSeed>]
 */
import {
  type BotAgent,
  type BotKind,
  type GameState,
  type Mistake,
  type Scorecard,
  SCORE_MAX,
  analyzeMistakes,
  createBot,
  createGame,
  generateScorecards,
  playGame,
} from '../src';

const baseSeed = Number(process.argv[2] ?? 2024);
const PLAYER_COUNTS = [3, 4, 4, 3, 4, 5, 6, 5, 6, 6];

interface GameResult {
  index: number;
  state: GameState;
  kinds: Record<string, BotKind>;
  cards: Scorecard[];
  mistakes: Record<string, Mistake[]>;
}

const pad = (s: string | number, n: number): string => String(s).padEnd(n);
const num = (s: string | number, n: number): string => String(s).padStart(n);
const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const fmt = (x: number, d = 1): string => x.toFixed(d);

function runGame(index: number): GameResult {
  const n = PLAYER_COUNTS[index];
  const ids = Array.from({ length: n }, (_, i) => `p${i + 1}`);
  // Alternate seats so every game has both bot types and seat order is rotated.
  const kinds: Record<string, BotKind> = Object.fromEntries(ids.map((id, i) => [id, (i + index) % 2 === 0 ? 'medium' : 'easy']));
  const bots: Record<string, BotAgent> = Object.fromEntries(ids.map((id, i) => [id, createBot(kinds[id], baseSeed * 100 + index * 10 + i)]));
  const start = createGame({ players: ids.map((id) => ({ id, name: `${id}:${bots[id].name}` })), seed: baseSeed + index });
  const state = playGame(start, bots);
  const cards = generateScorecards(state, state.actionLog);
  const mistakes = Object.fromEntries(ids.map((id) => [id, analyzeMistakes(id, state.actionLog, state)]));
  return { index, state, kinds, cards, mistakes };
}

function verify(r: GameResult): void {
  const { state, cards } = r;
  if (state.phase !== 'gameOver') throw new Error(`game ${r.index} did not finish (turn ${state.turn})`);
  if (cards.length !== state.players.length) throw new Error('scorecard count mismatch');
  for (const c of cards) {
    if (!(c.total >= 0 && c.total <= 100)) throw new Error(`game ${r.index} ${c.playerId}: total ${c.total} out of range`);
    let sum = 0;
    for (const k of Object.keys(SCORE_MAX) as (keyof typeof SCORE_MAX)[]) {
      const v = c.components[k];
      if (!(v >= 0 && v <= SCORE_MAX[k])) throw new Error(`game ${r.index} ${c.playerId}: ${k}=${v} outside 0..${SCORE_MAX[k]}`);
      sum += v;
    }
    if (Math.abs(sum - c.total) > 0.11) throw new Error(`game ${r.index} ${c.playerId}: components sum ${sum} != total ${c.total}`);
  }
  state.actionLog.forEach((e, i) => {
    if (e.seq !== i) throw new Error('actionLog seq gap');
  });
}

function printScorecards(r: GameResult): void {
  const { state, cards, kinds } = r;
  console.log(`\n  Scorecards, game ${r.index + 1} (${state.players.length} players, ${state.mode}, ${state.turn} turns)`);
  console.log(
    '  ' + pad('player', 12) + pad('bot', 8) + num('VP', 3) + num('TOTAL', 7) + num('Open/25', 9) + num('Effic/20', 10) + num('Tempo/20', 10) + num('Trade/15', 10) + num('Luck/20', 9) + num('#mist', 7),
  );
  for (const c of cards) {
    const k = c.components;
    console.log(
      '  ' + pad(c.playerId + (c.details.won ? ' *' : ''), 12) + pad(kinds[c.playerId], 8) + num(c.details.finalVP, 3) + num(fmt(c.total), 7) +
        num(fmt(k.openingPlacement), 9) + num(fmt(k.resourceEfficiency), 10) + num(fmt(k.boardTempo), 10) + num(fmt(k.tradingEconomy), 10) + num(fmt(k.luckAdjusted), 9) +
        num(r.mistakes[c.playerId].length, 7),
    );
  }
  const top = cards.reduce((a, b) => (b.total > a.total ? b : a));
  const d = top.details;
  console.log(
    `  best: ${top.playerId} -> opening EV ${d.openingEV} (${Math.round(d.openingRelative * 100)}% of best available), gained ${d.resourcesGained}/spent ${d.resourcesSpent}/wasted ${d.resourcesWasted}, ` +
      `income ${d.actualIncome} vs ${d.expectedIncome} expected, VP ${d.finalVP} vs ${d.expectedVP} dice-expected (luck-adjusted ${d.luckAdjustedVP})`,
  );
}

function printMistakes(r: GameResult, playerId: string): void {
  const ms = r.mistakes[playerId];
  console.log(`\n  Mistakes for ${playerId} (${r.kinds[playerId]}), game ${r.index + 1}: ${ms.length}`);
  for (const m of ms.slice(0, 8)) console.log(`    turn ${num(m.turn, 3)}  [${m.severity === 'major' ? 'MAJOR' : 'minor'}] ${pad(m.type, 22)} ${m.reason}`);
  if (ms.length > 8) console.log(`    ... and ${ms.length - 8} more`);
}

const t0 = Date.now();
const results: GameResult[] = [];
console.log(`Simulating ${PLAYER_COUNTS.length} bot games (base seed ${baseSeed})\n`);
console.log(pad('#', 3) + pad('mode', 10) + pad('plrs', 5) + num('turns', 6) + num('actions', 8) + '  winner            final VP');
for (let i = 0; i < PLAYER_COUNTS.length; i++) {
  const r = runGame(i);
  verify(r);
  results.push(r);
  const w = r.state.winner!;
  console.log(
    pad(i + 1, 3) + pad(r.state.mode, 10) + pad(r.state.players.length, 5) + num(r.state.turn, 6) + num(r.state.actionLog.length, 8) +
      `  ${pad(`${w} (${r.kinds[w]})`, 17)} ${r.cards.map((c) => c.details.finalVP).join(', ')}`,
  );
}

// ---- aggregates by bot kind
const byKind = (kind: BotKind): { cards: Scorecard[]; mistakes: Mistake[]; wins: number; seats: number } => {
  const cards: Scorecard[] = [];
  const mistakes: Mistake[] = [];
  let wins = 0;
  for (const r of results) {
    for (const c of r.cards) {
      if (r.kinds[c.playerId] !== kind) continue;
      cards.push(c);
      mistakes.push(...r.mistakes[c.playerId]);
      if (c.details.won) wins++;
    }
  }
  return { cards, mistakes, wins, seats: cards.length };
};

console.log('\nAverages by bot type');
console.log('  ' + pad('bot', 8) + num('seats', 6) + num('wins', 6) + num('avg VP', 8) + num('TOTAL', 8) + num('Open', 7) + num('Effic', 7) + num('Tempo', 7) + num('Trade', 7) + num('Luck', 7) + num('mist/g', 8));
for (const kind of ['medium', 'easy'] as const) {
  const g = byKind(kind);
  const k = (key: keyof typeof SCORE_MAX): string => fmt(avg(g.cards.map((c) => c.components[key])));
  console.log(
    '  ' + pad(kind, 8) + num(g.seats, 6) + num(g.wins, 6) + num(fmt(avg(g.cards.map((c) => c.details.finalVP))), 8) + num(fmt(avg(g.cards.map((c) => c.total))), 8) +
      num(k('openingPlacement'), 7) + num(k('resourceEfficiency'), 7) + num(k('boardTempo'), 7) + num(k('tradingEconomy'), 7) + num(k('luckAdjusted'), 7) + num(fmt(g.mistakes.length / g.seats, 2), 8),
  );
}

console.log('\nMistakes flagged per seat, by type');
const types = ['opening_pips', 'seven_out_overholding', 'robber_misplacement', 'dead_end_road', 'bank_trade_4to1', 'trade_with_leader'] as const;
console.log('  ' + pad('type', 24) + num('medium', 8) + num('easy', 8));
for (const t of types) {
  const m = byKind('medium');
  const e = byKind('easy');
  console.log('  ' + pad(t, 24) + num(fmt(m.mistakes.filter((x) => x.type === t).length / m.seats, 2), 8) + num(fmt(e.mistakes.filter((x) => x.type === t).length / e.seats, 2), 8));
}

// ---- samples: one standard and one extended game
const sampleStd = results[1];
const sampleExt = results[6];
printScorecards(sampleStd);
printScorecards(sampleExt);
const worstMistakes = (r: GameResult): string =>
  Object.keys(r.mistakes).reduce((a, b) => (r.mistakes[b].length > r.mistakes[a].length ? b : a));
printMistakes(sampleStd, worstMistakes(sampleStd));
printMistakes(sampleExt, worstMistakes(sampleExt));

console.log(`\nAll ${results.length} games finished, every scorecard within bounds. (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
