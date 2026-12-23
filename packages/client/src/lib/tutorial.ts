import {
  type GameState,
  type Resource,
  applyAction,
  createGame,
  nextRandom,
  tokenPips,
  updateLongestRoad,
  vertexPips,
} from '@hex/shared';

export const TUTORIAL_STORAGE_KEY = 'hex.tutorial.v1';
export const DEVELOPMENT_LESSON_VERSION = 2;
export const STRATEGY_LESSON_VERSION = 2;
export const TUTORIAL_PLAYER = 'tutorial-player';
export const TUTORIAL_BOT = 'tutorial-bot';
export const TUTORIAL_BOT_TWO = 'tutorial-bot-two';

export interface TutorialStep {
  title: string;
  body: string;
  hint: string;
}

export interface TutorialLesson {
  id: string;
  title: string;
  summary: string;
  steps: TutorialStep[];
}

export const TUTORIAL_LESSONS: TutorialLesson[] = [
  {
    id: 'setup',
    title: 'Setup: settlements and roads',
    summary: 'Place your opening settlement and its road; compare high-probability numbers.',
    steps: [
      { title: 'Choose a productive settlement spot', body: 'Click a legal corner. The number of pips shows how often its adjacent number tokens roll. Prefer 6s and 8s; 2s and 12s are rare.', hint: 'The best legal opening spot is ringed. Hover a corner to see its pips and resources.' },
      { title: 'Connect your road', body: 'Your opening road must touch the settlement you just placed. Later roads must connect to your network.', hint: 'Only legal edges glow. Choose one next to your new settlement.' },
    ],
  },
  {
    id: 'resources',
    title: 'Resources, dice, and the bank',
    summary: 'Roll a fixed number, collect production, then see what happens when the bank runs out.',
    steps: [
      { title: 'Roll the fixed dice', body: 'Settlements collect one matching resource when an adjacent hex number rolls; cities collect two. The sandbox uses a fixed roll.', hint: 'Roll now and compare the resource hand before and after.' },
      { title: 'Bank shortage', body: 'The bank cannot give cards it does not have. This setup empties the producing resource before the same roll.', hint: 'The bank count is shown beside your hand. Roll again to see the shortage.' },
    ],
  },
  {
    id: 'building',
    title: 'Building and the Longest Road',
    summary: 'Use real building costs to add a settlement, upgrade it to a city, and earn the road bonus.',
    steps: [
      { title: 'Build a settlement', body: 'A settlement costs 1 brick, 1 lumber, 1 wool, and 1 grain. It must be at least one empty vertex away from every other settlement.', hint: 'The suggested vertex is legal and connected to your road.' },
      { title: 'Upgrade to a city', body: 'A city costs 2 grain and 3 ore. It replaces one of your settlements, scores 2 VP instead of 1, and produces twice as much.', hint: 'Click your highlighted settlement to upgrade it.' },
      { title: 'Claim Longest Road', body: 'A continuous road of at least 5 segments earns 2 VP when you uniquely hold the longest road. Opponent settlements can break a route.', hint: 'One more connected road reaches five segments in this sandbox.' },
    ],
  },
  {
    id: 'trading',
    title: 'Trading and ports',
    summary: 'Compare 4:1 bank trades, a 3:1 port, a matching 2:1 port, and a bot trade.',
    steps: [
      { title: 'No port: 4:1', body: 'Without a port, trade four identical resources to the bank for one resource of your choice.', hint: 'Make the highlighted 4:1 bank trade.' },
      { title: 'Generic port: 3:1', body: 'A settlement on a generic port improves any resource to 3:1.', hint: 'Three wool now buy one ore.' },
      { title: 'Matching port: 2:1', body: 'A matching specialized port trades that resource at 2:1. It beats the ordinary 4:1 rate by two cards.', hint: 'Use the grain port to trade two grain for one brick.' },
      { title: 'Offer a player trade', body: 'Player trades are negotiated deals. The bot uses a fixed response in this lesson.', hint: 'Offer one brick for one ore.' },
      { title: 'Confirm the deal', body: 'The bot accepted. Confirming completes the exchange; nothing is sent to a live room.', hint: 'Confirm the accepted counterparty to finish the lesson.' },
    ],
  },
  {
    id: 'development',
    title: 'Development cards',
    summary: 'Learn when action cards can be played, how Road Building places two roads, and why Victory Point cards are passive.',
    steps: [
      { title: 'Buy a Knight', body: 'A development card costs 1 ore, 1 wool, and 1 grain. This fixed deck gives you a Knight.', hint: 'Buy the card from the local sandbox deck.' },
      { title: 'A new card must wait', body: 'You cannot play an action card on the same turn you buy it. Try the Knight; the rules will block it. Then advance to your next action phase; this lesson skips the dice roll.', hint: 'Victory Point cards are passive and do not need to be played.' },
      { title: 'Play the Knight', body: 'On your next turn, play the Knight. Then move the robber and choose the bot to steal from. This uses your one action development card for the turn.', hint: 'Follow the highlighted bot hex and steal prompt.' },
      { title: 'One action card per turn', body: 'You already played the Knight this turn. Advance to a new action phase before playing another action card; the practice skips the roll.', hint: 'Start the next practice turn.' },
      { title: 'Play Road Building', body: 'This action card gives you up to two free roads. We will place them one at a time using the normal connection rules.', hint: 'Play the highlighted card button.' },
      { title: 'Place free road 1 of 2', body: 'Place the first free road on a highlighted connected edge. One free road will remain.', hint: 'Click the highlighted edge.' },
      { title: 'Place free road 2 of 2', body: 'Place the second free road on another highlighted connected edge. Road Building then ends.', hint: 'Click the next highlighted edge.' },
      { title: 'Next turn: Year of Plenty', body: 'Road Building was one action card this turn. Advance to the next post-roll action phase before playing Year of Plenty.', hint: 'Start the next practice turn.' },
      { title: 'Play Year of Plenty', body: 'Take any two resource cards the bank can supply. This is one action development card for this turn.', hint: 'Take one grain and one wool.' },
      { title: 'Next turn: Monopoly', body: 'You have already played an action card this turn. Advance to the next post-roll action phase before playing Monopoly.', hint: 'Start the next practice turn.' },
      { title: 'Play Monopoly', body: 'Choose one resource. Each opponent gives you all cards of that type. This is one action development card for this turn.', hint: 'Choose wool; the bots have a predictable amount.' },
      { title: 'Victory Point cards are passive', body: 'A Victory Point card counts immediately and is never played. It stays hidden from opponents in a real game.', hint: 'Check the VP card in your hand, then finish the lesson.' },
    ],
  },
  {
    id: 'robber',
    title: 'Rolling a 7 and the robber',
    summary: 'Discard half when holding more than seven cards, block a productive hex, and steal.',
    steps: [
      { title: 'Roll a 7', body: 'A player holding more than 7 resource cards discards floor(hand size ÷ 2). With 8 cards, discard 4. Bots discard by a fixed rule here.', hint: 'Roll the fixed 7 to start the robber sequence.' },
      { title: 'Discard exactly half', body: 'Choose exactly the required number of cards. The rule is floor(n ÷ 2), not half rounded up.', hint: 'Discard the amount shown in the dialog.' },
      { title: 'Block a productive hex', body: 'Move the robber to a different hex. That hex produces nothing while the robber remains there.', hint: 'Target the marked bot hex; in a real game you could block an opponent’s valuable 6 or 8.' },
      { title: 'Steal', body: 'If an opponent has a settlement or city beside the robber’s destination and has cards, choose an eligible player to steal one random resource from.', hint: 'Choose the bot. Its hand and the steal are deterministic in this lesson.' },
    ],
  },
  {
    id: 'strategy',
    title: 'Race to 10 victory points',
    summary: 'Choose a scoring route, protect your hand, and target one achievable 2-VP bonus.',
    steps: [
      { title: 'Choose a scoring route', body: 'The goal is 10 victory points. An Ore–Wheat–Sheep route builds cities (2 VP each) and can use Knights to compete for Largest Army (+2 VP). An expansion route adds settlements (1 VP each) and roads toward Longest Road (+2 VP). Pick one route that fits the resources your settlements produce.', hint: 'Choose the route you would focus on; you can change your mind in a real game.' },
      { title: 'Protect your hand before a 7', body: 'You have 8 lumber. If a 7 rolls now, you discard floor(8 ÷ 2) = 4 cards. A 4:1 bank trade changes 4 lumber into 1 ore, leaving 5 cards and avoiding the discard.', hint: 'Trade exactly 4 lumber for 1 ore, then compare your hand size.' },
      { title: 'Choose one 2-VP bonus to target', body: 'Both Longest Road and Largest Army are worth 2 VP. Here, you have 4 roads and need 5; the bot has 0. You have 2 Knights while the bot has 3, so you need 2 more Knights to take the lead. Choose the closer target instead of racing both.', hint: 'Compare the live road and Knight counts, then choose one bonus.' },
      { title: 'Your plan to reach 10 VP', body: 'A focused scoring route plus one achievable bonus is a clearer plan than chasing everything. Review your choices and current score, then finish the tutorial.', hint: 'Your selected route and bonus appear below.' },
    ],
  },
];

export interface TutorialRun {
  game: GameState;
  step: number;
  choice?: string;
  strategyBonus?: 'longest-road' | 'largest-army';
  lessonVersion?: number;
  history?: { game: GameState; step: number; choice?: string; strategyBonus?: 'longest-road' | 'largest-army' }[];
}

export interface TutorialProgress {
  version: 1;
  completed: string[];
  runs: Record<string, TutorialRun>;
}

export function hasCompletedAllTutorials(progress: TutorialProgress): boolean {
  return TUTORIAL_LESSONS.every((lesson) => progress.completed.includes(lesson.id));
}

export const emptyTutorialProgress = (): TutorialProgress => ({ version: 1, completed: [], runs: {} });

export function readTutorialProgress(storage: Pick<Storage, 'getItem'> = localStorage): TutorialProgress {
  const raw = storage.getItem(TUTORIAL_STORAGE_KEY);
  if (!raw) return emptyTutorialProgress();
  const parsed = JSON.parse(raw) as Partial<TutorialProgress>;
  if (parsed.version !== 1 || !Array.isArray(parsed.completed) || typeof parsed.runs !== 'object' || parsed.runs === null) {
    throw new Error('Saved tutorial progress is invalid. Reset tutorial progress to start fresh.');
  }
  return parsed as TutorialProgress;
}

export function writeTutorialProgress(progress: TutorialProgress, storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(TUTORIAL_STORAGE_KEY, JSON.stringify(progress));
}

export function resetTutorialProgress(storage: Pick<Storage, 'removeItem'> = localStorage): void {
  storage.removeItem(TUTORIAL_STORAGE_KEY);
}

function seedForRoll(total: number): number {
  for (let seed = 0; seed < 100_000; seed++) {
    const first = nextRandom(seed);
    const second = nextRandom(first.seed);
    if (Math.floor(first.value * 6) + Math.floor(second.value * 6) + 2 === total) return seed;
  }
  throw new Error(`Could not find a deterministic seed for dice total ${total}`);
}

function baseGame(seed: number): GameState {
  return createGame({
    players: [
      { id: TUTORIAL_PLAYER, name: 'You' },
      { id: TUTORIAL_BOT, name: 'Practice Bot' },
      { id: TUTORIAL_BOT_TWO, name: 'Practice Bot 2' },
    ],
    seed,
  });
}

function mainGame(seed: number): GameState {
  const state = baseGame(seed);
  return { ...state, phase: 'main', setup: null, turn: 5, currentPlayerIndex: 0, dice: [3, 4], specialBuildEnabled: false };
}

function give(state: GameState, playerId: string, counts: Partial<Record<Resource, number>>): void {
  const player = state.players.find((p) => p.id === playerId)!;
  for (const resource of Object.keys(player.resources) as Resource[]) player.resources[resource] = counts[resource] ?? 0;
}

function findRoadPath(state: GameState, length: number, validStart: (vertex: string) => boolean = () => true): { vertices: string[]; edges: string[] } {
  for (const start of Object.keys(state.board.vertices)) {
    if (!validStart(start)) continue;
    const vertices = [start];
    const edges: string[] = [];
    const visit = (vertex: string): boolean => {
      if (edges.length === length) return true;
      for (const edgeId of state.board.vertices[vertex].edges) {
        const edge = state.board.edges[edgeId];
        const next = edge.vertices[0] === vertex ? edge.vertices[1] : edge.vertices[0];
        if (vertices.includes(next)) continue;
        vertices.push(next);
        edges.push(edgeId);
        if (visit(next)) return true;
        edges.pop();
        vertices.pop();
      }
      return false;
    };
    if (visit(start)) return { vertices, edges };
  }
  throw new Error(`No road path of length ${length} exists on this board`);
}

function seedRoadNetwork(state: GameState, roadCount: number, validStart?: (vertex: string) => boolean): { vertices: string[]; edges: string[] } {
  const path = findRoadPath(state, roadCount + 1, validStart);
  state.buildings[path.vertices[0]] = { owner: TUTORIAL_PLAYER, type: 'settlement' };
  state.players[0].settlementsLeft--;
  for (const edge of path.edges.slice(0, roadCount)) {
    state.roads[edge] = TUTORIAL_PLAYER;
    state.players[0].roadsLeft--;
  }
  updateLongestRoad(state);
  return path;
}

function portVertex(state: GameState, type: 'generic' | Resource): string {
  const port = state.board.ports.find((candidate) => candidate.type === type);
  if (!port) throw new Error(`The fixed tutorial board has no ${type} port`);
  const vertex = port.vertices.find((candidate) => !state.buildings[candidate]);
  if (!vertex) throw new Error(`The fixed tutorial board has no open vertex on the ${type} port`);
  return vertex;
}

function setPortSettlement(state: GameState, type: 'generic' | Resource): void {
  const vertex = portVertex(state, type);
  state.buildings[vertex] = { owner: TUTORIAL_PLAYER, type: 'settlement' };
  state.players[0].settlementsLeft--;
}

export function tutorialProductionTarget(state: GameState): { vertex: string; hexId: string; total: number; resource: Resource } {
  const entry = Object.entries(state.buildings).find(([, building]) => building.owner === TUTORIAL_PLAYER && building.type === 'settlement');
  if (!entry) throw new Error('The resources lesson needs your settlement on the board');
  const [vertex] = entry;
  const hex = state.board.vertices[vertex].hexes
    .map((id) => state.board.hexById[id])
    .filter((candidate) => candidate.token !== null && candidate.terrain !== 'desert')
    .sort((a, b) => tokenPips(b.token!) - tokenPips(a.token!) || a.id.localeCompare(b.id))[0];
  if (!hex || hex.token === null || hex.terrain === 'desert') {
    throw new Error('Your settlement must touch a numbered resource hex for the resources lesson');
  }
  return { vertex, hexId: hex.id, total: hex.token, resource: hex.terrain };
}

export function createTutorialGame(lessonId: string, setupGame?: GameState): GameState {
  const state = baseGame(7319);
  if (lessonId === 'setup') return state;

  if (lessonId === 'resources') {
    const game = setupGame ? structuredClone(setupGame) : state;
    const hasSettlement = Object.values(game.buildings).some((building) => building.owner === TUTORIAL_PLAYER && building.type === 'settlement');
    if (!hasSettlement) {
      const target = game.board.hexes.find((hex) => hex.token === 6 || hex.token === 8);
      if (!target) throw new Error('The fixed resources board has no productive 6 or 8 hex');
      const vertex = target.vertices[0];
      game.buildings[vertex] = { owner: TUTORIAL_PLAYER, type: 'settlement' };
      game.players[0].settlementsLeft--;
    }
    const target = tutorialProductionTarget(game);
    game.phase = 'roll';
    game.setup = null;
    game.turn = 1;
    game.currentPlayerIndex = 0;
    game.dice = null;
    game.pendingDiscards = {};
    game.returnPhase = null;
    game.rng = seedForRoll(target.total);
    return game;
  }

  if (lessonId === 'robber') {
    const target = state.board.hexes.find((hex) => hex.token === 6 || hex.token === 8)!;
    state.buildings[target.vertices[0]] = { owner: TUTORIAL_BOT, type: 'settlement' };
    state.players[1].settlementsLeft--;
    give(state, TUTORIAL_PLAYER, { brick: 2, lumber: 2, wool: 2, grain: 1, ore: 1 });
    give(state, TUTORIAL_BOT, { brick: 2, lumber: 2, wool: 2, grain: 1, ore: 1 });
    state.phase = 'roll';
    state.setup = null;
    state.turn = 1;
    state.rng = seedForRoll(7);
    return state;
  }

  const main = mainGame(7319);
  if (lessonId === 'building') {
    seedRoadNetwork(main, 4);
    give(main, TUTORIAL_PLAYER, { brick: 3, lumber: 3, wool: 1, grain: 3, ore: 3 });
    return main;
  }
  if (lessonId === 'trading') {
    give(main, TUTORIAL_PLAYER, { brick: 4 });
    give(main, TUTORIAL_BOT, { ore: 1, wool: 2 });
    return main;
  }
  if (lessonId === 'development') {
    seedRoadNetwork(main, 0);
    const target = main.board.hexes.find((hex) => (hex.token === 6 || hex.token === 8) && hex.vertices.some((vertex) => !main.buildings[vertex]))!;
    const targetVertex = target.vertices.find((vertex) => !main.buildings[vertex])!;
    main.buildings[targetVertex] = { owner: TUTORIAL_BOT, type: 'settlement' };
    main.players[1].settlementsLeft--;
    main.players[0].devCards = [
      { type: 'roadBuilding', boughtOnTurn: 2 },
      { type: 'yearOfPlenty', boughtOnTurn: 2 },
      { type: 'monopoly', boughtOnTurn: 2 },
      { type: 'victoryPoint', boughtOnTurn: 2 },
    ];
    main.devDeck = ['knight'];
    main.players[0].knightsPlayed = 2;
    main.players[1].resources.wool = 3;
    main.players[1].resources.ore = 1;
    main.players[2].resources.wool = 2;
    main.players[2].resources.ore = 1;
    give(main, TUTORIAL_PLAYER, { ore: 2, wool: 2, grain: 2, brick: 2, lumber: 2 });
    main.rng = seedForRoll(8);
    return main;
  }
  if (lessonId === 'strategy') {
    seedRoadNetwork(main, 4, (vertex) => !main.board.ports.some((port) => port.vertices.includes(vertex)));
    main.players[0].knightsPlayed = 2;
    main.players[1].knightsPlayed = 3;
    main.players[0].devCards = [{ type: 'knight', boughtOnTurn: 2 }];
    give(main, TUTORIAL_PLAYER, { lumber: 8 });
    updateLongestRoad(main);
    return main;
  }

  throw new Error(`Unknown tutorial lesson: ${lessonId}`);
}

export function tutorialAction(state: GameState, action: Parameters<typeof applyAction>[1]): GameState {
  return applyAction(state, action);
}

export function tutorialAdvanceTurn(state: GameState): GameState {
  const next = structuredClone(state);
  next.turn += 1;
  next.currentPlayerIndex = 0;
  next.phase = 'main';
  next.dice = [3, 4];
  next.devCardPlayedThisTurn = false;
  next.pendingDiscards = {};
  next.returnPhase = null;
  next.freeRoads = 0;
  next.trades = [];
  next.specialBuild = null;
  next.stealCandidates = [];
  return next;
}

export function bestSetupVertex(state: GameState): string | null {
  const legal = state.board.vertices;
  const candidates = Object.keys(legal).filter((vertex) => {
    const adjacent = legal[vertex].neighbors.some((neighbor) => state.buildings[neighbor]);
    return !state.buildings[vertex] && !adjacent;
  });
  return candidates.sort((a, b) => vertexPips(state.board, b) - vertexPips(state.board, a) || a.localeCompare(b))[0] ?? null;
}

export function tutorialSetPort(state: GameState, type: 'generic' | Resource): GameState {
  const next = structuredClone(state);
  setPortSettlement(next, type);
  return next;
}

export function tutorialResetResources(state: GameState, playerId: string, counts: Partial<Record<Resource, number>>): GameState {
  const next = structuredClone(state);
  give(next, playerId, counts);
  next.trades = [];
  return next;
}

export function tutorialSetRoll(state: GameState, total: number): GameState {
  const next = structuredClone(state);
  next.phase = 'roll';
  next.turn += 1;
  next.dice = null;
  next.rng = seedForRoll(total);
  next.pendingDiscards = {};
  next.returnPhase = null;
  return next;
}

export function deterministicBotDiscard(state: GameState, playerId: string): GameState {
  const legal = state.players.find((p) => p.id === playerId);
  if (!legal) throw new Error(`Unknown tutorial player: ${playerId}`);
  const need = state.pendingDiscards[playerId];
  const resources: Record<Resource, number> = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
  let left = need;
  for (const resource of ['brick', 'lumber', 'wool', 'grain', 'ore'] as const) {
    const take = Math.min(legal.resources[resource], left);
    resources[resource] = take;
    left -= take;
    if (left === 0) break;
  }
  return applyAction(state, { type: 'DISCARD', playerId, resources });
}
