// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyAction,
  getLegalMoves,
  totalResources,
  tradeRatio,
  validateAction,
  vertexPips,
} from '@hex/shared';
import { TutorialPage } from '../src/components/Tutorial';
import { store } from '../src/store';
import { parseRoute } from '../src/lib/route';
import {
  TUTORIAL_BOT,
  TUTORIAL_PLAYER,
  TUTORIAL_STORAGE_KEY,
  DEVELOPMENT_LESSON_VERSION,
  STRATEGY_LESSON_VERSION,
  createTutorialGame,
  deterministicBotDiscard,
  bestSetupVertex,
  readTutorialProgress,
  resetTutorialProgress,
  tutorialResetResources,
  tutorialSetPort,
  tutorialSetRoll,
  tutorialProductionTarget,
  tutorialAdvanceTurn,
  writeTutorialProgress,
} from '../src/lib/tutorial';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('isolated tutorial sandbox', () => {
  it('uses the shared rules for legal setup, distance, and a deterministic high-pip choice', () => {
    let game = createTutorialGame('setup');
    const legal = getLegalMoves(game, TUTORIAL_PLAYER).filter((move) => move.type === 'PLACE_SETTLEMENT');
    const best = legal.sort((a, b) => (b.type === 'PLACE_SETTLEMENT' ? vertexPips(game.board, b.vertex) : 0) - (a.type === 'PLACE_SETTLEMENT' ? vertexPips(game.board, a.vertex) : 0))[0];
    expect(best?.type).toBe('PLACE_SETTLEMENT');
    if (!best || best.type !== 'PLACE_SETTLEMENT') throw new Error('Expected a legal setup settlement');
    expect(game.board.vertices[best.vertex].hexes.some((id) => game.board.hexById[id].token === 6 || game.board.hexById[id].token === 8)).toBe(true);
    game = applyAction(game, best);
    expect(game.setup?.step).toBe('road');
    const adjacent = game.board.vertices[best.vertex].neighbors[0];
    const setupAgain = { ...game, setup: { ...game.setup!, step: 'settlement' as const, lastSettlement: null } };
    expect(validateAction(setupAgain, { type: 'PLACE_SETTLEMENT', playerId: TUTORIAL_PLAYER, vertex: adjacent })).toContain('distance');
  });

  it('applies deterministic production and a 7-card discard in local game state', () => {
    const resources = createTutorialGame('resources');
    const target = tutorialProductionTarget(resources);
    const roll = { type: 'ROLL_DICE', playerId: TUTORIAL_PLAYER } as const;
    const first = applyAction(resources, roll);
    const second = applyAction(resources, roll);
    expect(first.dice).toEqual(second.dice);
    expect(first.dice?.[0] + first.dice?.[1]).toBe(target.total);
    expect(resources.board.vertices[target.vertex].hexes).toContain(target.hexId);
    expect(first.players[0].resources[target.resource]).toBe(1);
    expect(first.actionLog.at(-1)?.events.some((event) => event.type === 'PRODUCTION')).toBe(true);

    let robber = createTutorialGame('robber');
    robber = applyAction(robber, roll);
    expect(robber.dice?.[0] + robber.dice?.[1]).toBe(7);
    expect(robber.pendingDiscards[TUTORIAL_PLAYER]).toBe(4);
    expect(robber.pendingDiscards[TUTORIAL_BOT]).toBe(4);
    const discard = { brick: 2, lumber: 2, wool: 0, grain: 0, ore: 0 };
    robber = applyAction(robber, { type: 'DISCARD', playerId: TUTORIAL_PLAYER, resources: discard });
    robber = deterministicBotDiscard(robber, TUTORIAL_BOT);
    expect(robber.phase).toBe('robber');
  });

  it('uses real costs and awards the Longest Road bonus only after five connected segments', () => {
    let game = createTutorialGame('building');
    expect(game.longestRoad.lengths[TUTORIAL_PLAYER]).toBe(4);
    const settlement = getLegalMoves(game, TUTORIAL_PLAYER).find((move) => move.type === 'BUILD_SETTLEMENT');
    expect(settlement?.type).toBe('BUILD_SETTLEMENT');
    if (!settlement || settlement.type !== 'BUILD_SETTLEMENT') throw new Error('Expected a legal settlement');
    game = applyAction(game, settlement);
    const city = getLegalMoves(game, TUTORIAL_PLAYER).find((move) => move.type === 'BUILD_CITY' && move.vertex === settlement.vertex);
    expect(city?.type).toBe('BUILD_CITY');
    if (!city || city.type !== 'BUILD_CITY') throw new Error('Expected a legal city upgrade');
    game = applyAction(game, city);
    const road = getLegalMoves(game, TUTORIAL_PLAYER).find((move) => move.type === 'BUILD_ROAD' && game.board.edges[move.edge].vertices.some((vertex) => game.board.vertices[vertex].edges.some((edge) => game.roads[edge] === TUTORIAL_PLAYER)));
    expect(road?.type).toBe('BUILD_ROAD');
    if (!road || road.type !== 'BUILD_ROAD') throw new Error('Expected a legal road');
    game = applyAction(game, road);
    expect(game.longestRoad.lengths[TUTORIAL_PLAYER]).toBe(5);
    expect(game.longestRoad.holder).toBe(TUTORIAL_PLAYER);
  });

  it('demonstrates 4:1, 3:1, and matching 2:1 port rates using the engine', () => {
    let game = createTutorialGame('trading');
    expect(tradeRatio(game, TUTORIAL_PLAYER, 'brick')).toBe(4);
    game = tutorialSetPort(game, 'generic');
    expect(tradeRatio(game, TUTORIAL_PLAYER, 'wool')).toBe(3);
    game = tutorialSetPort(game, 'grain');
    expect(tradeRatio(game, TUTORIAL_PLAYER, 'grain')).toBe(2);
  });

  it('highlights the port and its settlement during the 3:1 and 2:1 trading steps', () => {
    let game = createTutorialGame('trading');
    game = tutorialSetPort(game, 'generic');
    game = tutorialResetResources(game, TUTORIAL_PLAYER, { wool: 3 });
    const genericPort = game.board.ports.find((port) => port.type === 'generic');
    expect(genericPort).toBeTruthy();
    if (!genericPort) throw new Error('Expected a generic port');
    const genericVertex = genericPort.vertices.find((vertex) => game.buildings[vertex]?.owner === TUTORIAL_PLAYER);
    expect(genericVertex).toBeTruthy();
    if (!genericVertex) throw new Error('Expected a settlement on the generic port');

    writeTutorialProgress({ version: 1, completed: [], runs: { trading: { game, step: 1 } } });
    const first = render(<TutorialPage lessonId="trading" />);
    expect(first.container.querySelector(`[data-tutorial-target="port:${genericPort.edge}"]`)).not.toBeNull();
    expect(first.container.querySelector(`[data-tutorial-port-house="${genericVertex}"]`)).not.toBeNull();
    cleanup();

    game = tutorialSetPort(game, 'grain');
    game = tutorialResetResources(game, TUTORIAL_PLAYER, { grain: 2 });
    const grainPort = game.board.ports.find((port) => port.type === 'grain');
    expect(grainPort).toBeTruthy();
    if (!grainPort) throw new Error('Expected a grain port');
    const grainVertex = grainPort.vertices.find((vertex) => game.buildings[vertex]?.owner === TUTORIAL_PLAYER);
    expect(grainVertex).toBeTruthy();
    if (!grainVertex) throw new Error('Expected a settlement on the grain port');

    writeTutorialProgress({ version: 1, completed: [], runs: { trading: { game, step: 2 } } });
    const second = render(<TutorialPage lessonId="trading" />);
    expect(second.container.querySelector(`[data-tutorial-target="port:${grainPort.edge}"]`)).not.toBeNull();
    expect(second.container.querySelector(`[data-tutorial-port-house="${grainVertex}"]`)).not.toBeNull();
  });

  it('enforces one action development card per turn and allows both Road Building placements', () => {
    let game = createTutorialGame('development');
    game = applyAction(game, { type: 'BUY_DEV_CARD', playerId: TUTORIAL_PLAYER });
    const knight = { type: 'PLAY_KNIGHT', playerId: TUTORIAL_PLAYER } as const;
    expect(validateAction(game, knight)).toContain('no playable knight');
    game = tutorialAdvanceTurn(game);
    expect(validateAction(game, knight)).toBeNull();
    game = applyAction(game, knight);
    const robberHex = game.board.hexes.find((hex) => hex.id !== game.robberHex && Object.entries(game.buildings).some(([vertex, building]) => building.owner !== TUTORIAL_PLAYER && hex.vertices.includes(vertex)));
    if (!robberHex) throw new Error('Expected a hex beside the practice bot');
    game = applyAction(game, { type: 'MOVE_ROBBER', playerId: TUTORIAL_PLAYER, hex: robberHex.id });
    if (game.phase === 'steal') {
      game = applyAction(game, { type: 'STEAL', playerId: TUTORIAL_PLAYER, victim: game.stealCandidates[0] });
    }

    expect(validateAction(game, { type: 'PLAY_ROAD_BUILDING', playerId: TUTORIAL_PLAYER })).toContain('already played');
    game = tutorialAdvanceTurn(game);
    game = applyAction(game, { type: 'PLAY_ROAD_BUILDING', playerId: TUTORIAL_PLAYER });
    for (let placement = 0; placement < 2; placement++) {
      const road = getLegalMoves(game, TUTORIAL_PLAYER).find((move) => move.type === 'BUILD_ROAD');
      expect(road?.type).toBe('BUILD_ROAD');
      if (!road || road.type !== 'BUILD_ROAD') throw new Error(`Expected free Road Building placement ${placement + 1}`);
      game = applyAction(game, road);
    }
    expect(game.phase).toBe('main');
    expect(game.freeRoads).toBe(0);
    expect(validateAction(game, { type: 'PLAY_YEAR_OF_PLENTY', playerId: TUTORIAL_PLAYER, resources: ['grain', 'wool'] })).toContain('already played');

    game = tutorialAdvanceTurn(game);
    expect(validateAction(game, { type: 'PLAY_YEAR_OF_PLENTY', playerId: TUTORIAL_PLAYER, resources: ['grain', 'wool'] })).toBeNull();
  });

  it('guides the first and second Road Building roads as separate tutorial steps', async () => {
    const game = createTutorialGame('development');
    writeTutorialProgress({
      version: 1,
      completed: [],
      runs: {
        development: { game, step: 4, lessonVersion: DEVELOPMENT_LESSON_VERSION },
      },
    });
    const { container } = render(<TutorialPage lessonId="development" />);

    fireEvent.click(screen.getByRole('button', { name: 'Play Road Building' }));
    await screen.findByRole('heading', { name: 'Place free road 1 of 2' });
    for (const [stepTitle, nextTitle] of [
      ['Place free road 1 of 2', 'Place free road 2 of 2'],
      ['Place free road 2 of 2', 'Next turn: Year of Plenty'],
    ]) {
      expect(screen.getByRole('heading', { name: stepTitle })).toBeTruthy();
      const currentGame = readTutorialProgress().runs.development.game;
      const road = getLegalMoves(currentGame, TUTORIAL_PLAYER).find((move) => move.type === 'BUILD_ROAD');
      expect(road?.type).toBe('BUILD_ROAD');
      if (!road || road.type !== 'BUILD_ROAD') throw new Error('Expected a highlighted free road');
      const target = container.querySelector(`[aria-label="Build a road here"][data-tutorial-target="edge:${road.edge}"]`);
      expect(target).toBeTruthy();
      fireEvent.click(target!);
      await screen.findByRole('heading', { name: nextTitle });
    }
    expect(readTutorialProgress().runs.development.game.phase).toBe('main');
  });

  it('resets saved progress from the previous development-card lesson sequence', async () => {
    const oldGame = createTutorialGame('development');
    writeTutorialProgress({
      version: 1,
      completed: ['development'],
      runs: { development: { game: oldGame, step: 6 } },
    });
    render(<TutorialPage lessonId="development" />);
    await waitFor(() => {
      expect(readTutorialProgress().runs.development.step).toBe(0);
      expect(readTutorialProgress().runs.development.lessonVersion).toBe(DEVELOPMENT_LESSON_VERSION);
      expect(readTutorialProgress().completed).not.toContain('development');
    });
    expect(screen.getByRole('heading', { name: 'Buy a Knight' })).toBeTruthy();
  });

  it('walks through a clear 10 VP plan and ends with a recap', async () => {
    const { container } = render(<TutorialPage lessonId="strategy" />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose expansion and Longest Road' }));
    await screen.findByRole('heading', { name: 'Protect your hand before a 7' });

    fireEvent.click(screen.getByRole('button', { name: /Trade 4 lumber/ }));
    await screen.findByRole('heading', { name: 'Choose one 2-VP bonus to target' });
    expect(totalResources(readTutorialProgress().runs.strategy.game.players[0].resources)).toBe(5);

    fireEvent.click(screen.getByRole('button', { name: /Target Longest Road/ }));
    await screen.findByRole('heading', { name: 'Your plan to reach 10 VP' });
    expect(container.textContent).toContain('Your route: Expansion. Your bonus target: Longest Road (+2 VP).');
    expect(readTutorialProgress().runs.strategy.choice).toBe('expansion');
    expect(readTutorialProgress().runs.strategy.strategyBonus).toBe('longest-road');
    fireEvent.click(screen.getByRole('button', { name: 'Finish the 10 VP lesson' }));
    await screen.findByRole('heading', { name: 'Lesson complete' });
    expect(readTutorialProgress().completed).toContain('strategy');
  });

  it('resets progress from the previous 10 VP lesson sequence', async () => {
    writeTutorialProgress({
      version: 1,
      completed: ['strategy'],
      runs: { strategy: { game: createTutorialGame('strategy'), step: 3, choice: 'longest-road' } },
    });
    render(<TutorialPage lessonId="strategy" />);
    await waitFor(() => {
      expect(readTutorialProgress().runs.strategy.step).toBe(0);
      expect(readTutorialProgress().runs.strategy.lessonVersion).toBe(STRATEGY_LESSON_VERSION);
      expect(readTutorialProgress().completed).not.toContain('strategy');
    });
    expect(screen.getByRole('heading', { name: 'Choose a scoring route' })).toBeTruthy();
  });

  it('persists and resets only tutorial progress in local storage', () => {
    const progress = { version: 1 as const, completed: ['setup'], runs: {} };
    writeTutorialProgress(progress);
    expect(localStorage.getItem(TUTORIAL_STORAGE_KEY)).toContain('"setup"');
    expect(readTutorialProgress()).toEqual(progress);
    resetTutorialProgress();
    expect(readTutorialProgress()).toEqual({ version: 1, completed: [], runs: {} });
  });

  it('renders the tutorial without making an HTTP request to the live server', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const liveState = store.getState();
    render(<TutorialPage lessonId="setup" />);
    expect(screen.getByRole('heading', { name: 'Choose a productive settlement spot' })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    expect(store.getState()).toBe(liveState);
  });

  it('completes setup with real local board actions and saves completion only in tutorial progress', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const liveState = store.getState();
    const game = createTutorialGame('setup');
    const best = bestSetupVertex(game);
    if (!best) throw new Error('Expected a legal tutorial setup spot');
    const { container } = render(<TutorialPage lessonId="setup" />);

    expect(container.querySelector('[aria-label^="Move the robber to"]')).toBeNull();
    await waitFor(() => expect(container.querySelector(`[data-tutorial-target="vertex:${best}"][role="button"]`)).toBeTruthy());
    fireEvent.click(container.querySelector(`[data-tutorial-target="vertex:${best}"][role="button"]`)!);
    await screen.findByText('Connect your road');
    const road = container.querySelector('[aria-label="Build a road here"]');
    expect(road).toBeTruthy();
    fireEvent.click(road!);

    await screen.findByRole('heading', { name: 'Lesson complete' });
    expect(readTutorialProgress().completed).toContain('setup');
    expect(fetch).not.toHaveBeenCalled();
    expect(store.getState()).toBe(liveState);
  });

  it('carries the lesson 1 settlement into resources and highlights guaranteed production', async () => {
    let setup = createTutorialGame('setup');
    const oldResourcesGame = createTutorialGame('resources');
    const oldVertex = tutorialProductionTarget(oldResourcesGame).vertex;
    const settlement = getLegalMoves(setup, TUTORIAL_PLAYER).find((move) => move.type === 'PLACE_SETTLEMENT' && move.vertex !== oldVertex);
    expect(settlement?.type).toBe('PLACE_SETTLEMENT');
    if (!settlement || settlement.type !== 'PLACE_SETTLEMENT') throw new Error('Expected a different legal setup settlement');
    setup = applyAction(setup, settlement);
    const road = getLegalMoves(setup, TUTORIAL_PLAYER).find((move) => move.type === 'PLACE_ROAD');
    expect(road?.type).toBe('PLACE_ROAD');
    if (!road || road.type !== 'PLACE_ROAD') throw new Error('Expected a legal setup road');
    setup = applyAction(setup, road);

    writeTutorialProgress({
      version: 1,
      completed: [],
      runs: {
        setup: { game: setup, step: 2 },
        resources: { game: oldResourcesGame, step: 0 },
      },
    });
    const { container } = render(<TutorialPage lessonId="resources" />);
    await waitFor(() => expect(readTutorialProgress().runs.resources.game.buildings[settlement.vertex]).toEqual(setup.buildings[settlement.vertex]));

    const game = readTutorialProgress().runs.resources.game;
    const target = tutorialProductionTarget(game);
    fireEvent.click(screen.getByRole('button', { name: /Roll fixed dice/ }));
    await screen.findByText('Bank shortage');

    expect(screen.getByText('Dice result')).toBeTruthy();
    expect(screen.getByText(new RegExp(`= ${target.total}$`))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Skip →' }).hasAttribute('disabled')).toBe(true);
    expect(container.querySelector(`[data-tutorial-gained="${target.resource}"]`)).not.toBeNull();
    expect(screen.getByText('+1 gained')).toBeTruthy();
    expect(screen.getByText(/You collected 1/)).toBeTruthy();
    expect(screen.getByText(new RegExp(`Your settlement touches a ${target.total} ${target.resource === 'ore' ? 'Ore' : target.resource[0].toUpperCase() + target.resource.slice(1)} hex`))).toBeTruthy();
  });

  it('routes tutorial landing and lesson URLs separately from live play', () => {
    expect(parseRoute('#/tutorial')).toEqual({ name: 'tutorial' });
    expect(parseRoute('#/tutorial/robber')).toEqual({ name: 'tutorial', lessonId: 'robber' });
  });
});
