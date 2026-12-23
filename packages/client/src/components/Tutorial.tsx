import { useEffect, useMemo, useState } from 'react';
import {
  type Action,
  type GameState,
  type PublicGameView,
  type Resource,
  RESOURCES,
  getLegalMoves,
  publicViewFor,
  totalResources,
  tradeRatio,
  validateAction,
  vertexPips,
} from '@hex/shared';
import { Board, type BoardSpot } from './Board';
import { DiscardModal } from './DiscardModal';
import { Hand } from './Hand';
import { Btn, Card } from './ui';
import { cx, RES } from '../lib/theme';
import {
  TUTORIAL_BOT,
  TUTORIAL_BOT_TWO,
  DEVELOPMENT_LESSON_VERSION,
  STRATEGY_LESSON_VERSION,
  TUTORIAL_LESSONS,
  TUTORIAL_PLAYER,
  type TutorialLesson,
  type TutorialProgress,
  type TutorialRun,
  createTutorialGame,
  deterministicBotDiscard,
  emptyTutorialProgress,
  readTutorialProgress,
  resetTutorialProgress,
  tutorialAction,
  tutorialAdvanceTurn,
  tutorialProductionTarget,
  tutorialResetResources,
  tutorialSetPort,
  tutorialSetRoll,
  writeTutorialProgress,
  bestSetupVertex,
} from '../lib/tutorial';

type Feedback = { message: string; bestAction?: Action; bestMove?: () => void };
type SpotTarget = { kind: 'vertex' | 'edge' | 'hex' | 'port'; id: string };
type ResourceRevealStage = 'idle' | 'dice' | 'board' | 'hand' | 'done';

const ruleMessage = (reason: string): string => {
  if (reason.includes('distance')) return 'Settlements must have at least one empty vertex between them. Choose a corner that is not beside another settlement.';
  if (reason.includes('afford') || reason.includes('insufficient')) return 'You do not have the required cards for that move. Check the cost and try a different legal action.';
  if (reason.includes('same turn')) return 'A development card cannot be played on the turn you bought it. Victory Point cards are passive and do not need to be played.';
  if (reason.includes('connected') || reason.includes('road')) return 'Roads must connect to your own road or building, and cannot use an occupied edge.';
  if (reason.includes('settlement')) return 'A city can only upgrade one of your existing settlements.';
  if (reason.includes('robber')) return 'The robber must move to a different hex.';
  if (reason.includes('discard')) return 'Discard exactly the number shown. When you have more than 7 cards, discard floor(hand size ÷ 2).';
  return `That move is not legal here: ${reason}. The rule checker has kept the sandbox state unchanged.`;
};

function initialLoad(): { progress: TutorialProgress; error: string | null } {
  try {
    return { progress: readTutorialProgress(), error: null };
  } catch (e) {
    return { progress: emptyTutorialProgress(), error: e instanceof Error ? e.message : 'Could not read saved tutorial progress.' };
  }
}

function createLessonGame(lessonId: string, progress: TutorialProgress): GameState {
  const setupGame = lessonId === 'resources' ? progress.runs.setup?.game : undefined;
  return createTutorialGame(lessonId, setupGame);
}

function lessonVersionFor(lessonId: string): number | undefined {
  if (lessonId === 'development') return DEVELOPMENT_LESSON_VERSION;
  if (lessonId === 'strategy') return STRATEGY_LESSON_VERSION;
  return undefined;
}

function TutorialSpotlight({ target }: { target: string | null }) {
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!target) {
      setRect(null);
      return;
    }
    const update = (): void => {
      const candidates = [...document.querySelectorAll<HTMLElement | SVGElement>('[data-tutorial-target]')];
      const element = candidates.find((candidate) => candidate.getAttribute('data-tutorial-target') === target && candidate.getAttribute('role') === 'button')
        ?? candidates.find((candidate) => candidate.getAttribute('data-tutorial-target') === target);
      setRect(element?.getBoundingClientRect() ?? null);
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [target]);

  const mask = rect
    ? `radial-gradient(ellipse ${Math.max(46, rect.width / 2 + 20)}px ${Math.max(46, rect.height / 2 + 20)}px at ${rect.left + rect.width / 2}px ${rect.top + rect.height / 2}px, transparent 96%, black 100%)`
    : undefined;
  return (
    <div
      className="pointer-events-none fixed inset-0 z-30 bg-black/65"
      aria-hidden
      style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
    />
  );
}

function LessonsList({
  progress,
  error,
  onStart,
  onReset,
}: {
  progress: TutorialProgress;
  error: string | null;
  onStart: (lesson: TutorialLesson, restart?: boolean) => void;
  onReset: () => void;
}) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <header className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-widest text-series">Practice mode · local sandbox</p>
        <h1 className="mt-2 text-3xl font-bold">Catan Tutorial</h1>
        <p className="mt-2 max-w-2xl text-sm text-ink2">
          Learn the rules with a fixed board and scripted practice bots. Tutorial moves stay in this browser; they never create a room,
          affect a live match, or change ratings and game records.
        </p>
      </header>

      {error && <p role="alert" className="mb-4 rounded-md border border-warn/50 bg-warn/10 p-3 text-sm text-warn">{error}</p>}

      <div className="grid gap-3">
        {TUTORIAL_LESSONS.map((lesson, i) => {
          const done = progress.completed.includes(lesson.id);
          const run = progress.runs[lesson.id];
          return (
            <Card key={lesson.id} className="flex flex-wrap items-center gap-3 p-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-raised text-sm font-bold text-ink2">{done ? '✓' : i + 1}</span>
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold">{lesson.title}</h2>
                <p className="mt-1 text-sm text-ink2">{lesson.summary}</p>
                <p className={cx('mt-1 text-xs font-medium', done ? 'text-good' : 'text-ink2')}>{done ? 'Completed' : run ? `In progress · step ${Math.min(run.step + 1, lesson.steps.length)} of ${lesson.steps.length}` : 'Not started'}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Btn variant="primary" onClick={() => onStart(lesson)}>{run ? 'Resume' : 'Start lesson'}</Btn>
                <Btn onClick={() => onStart(lesson, true)}>Restart</Btn>
              </div>
            </Card>
          );
        })}
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <a href="#/" className="text-sm text-series hover:underline">← Back to Play</a>
        <Btn variant="danger" onClick={onReset}>Reset tutorial progress</Btn>
      </div>
    </div>
  );
}

function resourceCount(game: GameState, playerId: string): number {
  const player = game.players.find((p) => p.id === playerId);
  return player ? totalResources(player.resources) : 0;
}

function boardSpotFor(game: GameState, lessonId: string, step: number): SpotTarget | null {
  if (lessonId === 'setup') {
    if (step === 0) {
      const vertex = bestSetupVertex(game);
      return vertex ? { kind: 'vertex', id: vertex } : null;
    }
    if (step === 1) {
      const edge = game.setup?.lastSettlement
        ? game.board.vertices[game.setup.lastSettlement].edges.find((id) => !game.roads[id])
        : undefined;
      return edge ? { kind: 'edge', id: edge } : null;
    }
  }
  if (lessonId === 'building') {
    if (step === 0) {
      const move = getLegalMoves(game, TUTORIAL_PLAYER).find((candidate) => candidate.type === 'BUILD_SETTLEMENT');
      return move?.type === 'BUILD_SETTLEMENT' ? { kind: 'vertex', id: move.vertex } : null;
    }
    if (step === 1) {
      const vertex = Object.keys(game.buildings).find((id) => game.buildings[id].owner === TUTORIAL_PLAYER && game.buildings[id].type === 'settlement' && game.board.vertices[id].edges.some((edge) => game.roads[edge] === TUTORIAL_PLAYER));
      return vertex ? { kind: 'vertex', id: vertex } : null;
    }
    if (step === 2) {
      const path = Object.keys(game.board.edges).find((id) => !game.roads[id] && game.board.edges[id].vertices.some((vertex) => Object.values(game.roads).includes(TUTORIAL_PLAYER) && game.board.vertices[vertex].edges.some((near) => game.roads[near] === TUTORIAL_PLAYER)));
      return path ? { kind: 'edge', id: path } : null;
    }
  }
  if (lessonId === 'trading' && (step === 1 || step === 2)) {
    const type = step === 1 ? 'generic' : 'grain';
    const port = game.board.ports.find((candidate) => candidate.type === type);
    return port ? { kind: 'port', id: port.edge } : null;
  }
  if (lessonId === 'robber' && step === 2 || lessonId === 'development' && step === 2 && game.phase === 'robber') {
    const hex = game.board.hexes.find((candidate) => candidate.id !== game.robberHex && Object.entries(game.buildings).some(([vertex, building]) => building.owner !== TUTORIAL_PLAYER && candidate.vertices.includes(vertex)));
    return hex ? { kind: 'hex', id: hex.id } : null;
  }
  if (lessonId === 'development' && (step === 5 || step === 6) && game.phase === 'roadBuilding') {
    const edge = getLegalMoves(game, TUTORIAL_PLAYER).find((action) => action.type === 'BUILD_ROAD');
    return edge?.type === 'BUILD_ROAD' ? { kind: 'edge', id: edge.edge } : null;
  }
  return null;
}

function renderRecentEvents(game: GameState): string[] {
  const events = game.actionLog.slice(-8).flatMap((entry) => entry.events);
  return events.flatMap((event) => {
    if (event.type === 'DICE_ROLLED') return [`Fixed dice roll: ${event.total}.`];
    if (event.type === 'PRODUCTION') {
      const received = event.received as Record<string, Record<Resource, number>> | undefined;
      const ours = received?.[TUTORIAL_PLAYER];
      const gained = ours ? RESOURCES.filter((r) => ours[r] > 0).map((r) => `${ours[r]} ${RES[r].label}`).join(', ') : '';
      return [gained ? `You collected ${gained}.` : `The bank could not supply production for ${event.total}.`];
    }
    if (event.type === 'DISCARDED' && event.playerId === TUTORIAL_PLAYER) return [`You discarded ${event.count} resource cards.`];
    if (event.type === 'ROBBER_MOVED') return ['The robber is now blocking that hex.'];
    if (event.type === 'STOLE' && event.thief === TUTORIAL_PLAYER) return ['You stole one random resource from the bot.'];
    if (event.type === 'BANK_TRADED') return [`Bank trade completed at ${event.ratio}:1.`];
    if (event.type === 'TRADE_COMPLETED') return ['The player trade was completed in the sandbox.'];
    if (event.type === 'LONGEST_ROAD_CHANGED' && event.to === TUTORIAL_PLAYER) return ['You now hold Longest Road for 2 VP.'];
    if (event.type === 'LARGEST_ARMY_CHANGED' && event.to === TUTORIAL_PLAYER) return ['You now hold Largest Army for 2 VP.'];
    return [];
  });
}

function recentProductionGains(game: GameState): Partial<Record<Resource, number>> {
  const event = game.actionLog.slice().reverse().flatMap((entry) => entry.events).find((candidate) => candidate.type === 'PRODUCTION');
  if (!event) return {};
  const received = event.received as Record<string, Partial<Record<Resource, number>>> | undefined;
  return received?.[TUTORIAL_PLAYER] ?? {};
}

function latestDiceRoll(game: GameState): { dice: [number, number]; total: number } | null {
  const event = game.actionLog.slice().reverse().flatMap((entry) => entry.events).find((candidate) => candidate.type === 'DICE_ROLLED');
  if (!event || !Array.isArray(event.dice) || event.dice.length !== 2 || typeof event.dice[0] !== 'number' || typeof event.dice[1] !== 'number') return null;
  const dice: [number, number] = [event.dice[0], event.dice[1]];
  return { dice, total: typeof event.total === 'number' ? event.total : dice[0] + dice[1] };
}

function HandAndStatus({ game, view, highlightResources }: { game: GameState; view: PublicGameView; highlightResources?: Partial<Record<Resource, number>> }) {
  const me = game.players.find((player) => player.id === TUTORIAL_PLAYER)!;
  return (
    <div className="flex flex-col gap-3">
      <Card title="Practice hand" className="p-3"><Hand view={view} me={TUTORIAL_PLAYER} highlightResources={highlightResources} /></Card>
      <Card title="Bank supply" className="p-3">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink2">
          {RESOURCES.map((resource) => <span key={resource}>{RES[resource].emoji} {game.bank[resource]}</span>)}
        </div>
      </Card>
      <Card title="Practice table" className="p-3">
        <ul className="flex flex-col gap-1 text-sm">
          {game.players.map((player) => (
            <li key={player.id} className="flex justify-between gap-2">
              <span>{player.name}</span>
              <span className="text-ink2">{player.id === TUTORIAL_PLAYER ? `${me.knightsPlayed} Knights · ` : ''}{resourceCount(game, player.id)} cards · {view.vp.total[player.id] ?? view.vp.public[player.id]} VP</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function ActiveLesson({
  lesson,
  run,
  progress,
  onRun,
  onFinish,
  onRestart,
  onBackToLessons,
  storageError,
}: {
  lesson: TutorialLesson;
  run: TutorialRun;
  progress: TutorialProgress;
  onRun: (next: TutorialRun, completed?: boolean) => void;
  onFinish: (run: TutorialRun) => void;
  onRestart: () => void;
  onBackToLessons: () => void;
  storageError: string | null;
}) {
  const [hint, setHint] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const { game, step } = run;
  const [resourceRevealStage, setResourceRevealStage] = useState<ResourceRevealStage>('idle');
  const currentStep = lesson.steps[step];
  const view = useMemo(() => publicViewFor(game, TUTORIAL_PLAYER), [game]);
  const moves = useMemo(() => getLegalMoves(game, TUTORIAL_PLAYER), [game]);
  const target = boardSpotFor(game, lesson.id, step);
  const controlTarget = target ? `${target.kind}:${target.id}` : tutorialControlTarget(lesson.id, step, game);
  const productionTarget = lesson.id === 'resources' ? tutorialProductionTarget(game) : null;
  const diceResult = lesson.id === 'resources' && step === 1 ? latestDiceRoll(game) : null;

  useEffect(() => {
    if (lesson.id !== 'resources' || step !== 1) {
      setResourceRevealStage('idle');
      return;
    }
    setResourceRevealStage('dice');
    const boardTimer = window.setTimeout(() => setResourceRevealStage('board'), 1400);
    const handTimer = window.setTimeout(() => setResourceRevealStage('hand'), 3000);
    const doneTimer = window.setTimeout(() => setResourceRevealStage('done'), 4700);
    return () => {
      window.clearTimeout(boardTimer);
      window.clearTimeout(handTimer);
      window.clearTimeout(doneTimer);
    };
  }, [lesson.id, step]);
  const isComplete = step >= lesson.steps.length || progress.completed.includes(lesson.id);

  function save(nextGame: GameState, nextStep = step, choice = run.choice, completed = false): void {
    const history = [...(run.history ?? []), { game, step, choice, strategyBonus: run.strategyBonus }].slice(-30);
    const lessonVersion = lessonVersionFor(lesson.id);
    const nextRun = {
      game: nextGame,
      step: nextStep,
      choice,
      strategyBonus: run.strategyBonus,
      history,
      ...(lessonVersion === undefined ? {} : { lessonVersion }),
    };
    setFeedback(null);
    onRun(nextRun, completed || nextStep >= lesson.steps.length);
  }

  function friendlyAttempt(action: Action, reason?: string): void {
    const explanation = reason
      ? ruleMessage(reason)
      : 'That legal move does not match this exercise yet. Follow the highlighted target, or ask to see the best move.';
    let bestAction: Action | undefined;
    const expectedType = lesson.id === 'setup'
      ? step === 0 ? 'PLACE_SETTLEMENT' : 'PLACE_ROAD'
      : lesson.id === 'building'
        ? step === 0 ? 'BUILD_SETTLEMENT' : step === 1 ? 'BUILD_CITY' : 'BUILD_ROAD'
        : lesson.id === 'resources' || lesson.id === 'robber' && step === 0
          ? 'ROLL_DICE'
          : lesson.id === 'robber'
            ? step === 1 ? 'DISCARD' : step === 2 ? 'MOVE_ROBBER' : 'STEAL'
            : lesson.id === 'development'
                    ? step === 0 ? 'BUY_DEV_CARD' : step === 1 || step === 2 ? game.phase === 'roll' || game.phase === 'main' ? 'PLAY_KNIGHT' : game.phase === 'robber' ? 'MOVE_ROBBER' : 'STEAL' : step === 4 ? 'PLAY_ROAD_BUILDING' : step === 5 || step === 6 ? 'BUILD_ROAD' : step === 8 ? 'PLAY_YEAR_OF_PLENTY' : step === 10 ? 'PLAY_MONOPOLY' : 'BUY_DEV_CARD'
              : lesson.id === 'trading'
                ? step < 3 ? 'BANK_TRADE' : step === 3 ? 'OFFER_TRADE' : 'CONFIRM_TRADE'
                : 'BANK_TRADE';
    if (lesson.id === 'setup' && step === 0) {
      const bestVertex = bestSetupVertex(game);
      bestAction = moves.find((move) => move.type === 'PLACE_SETTLEMENT' && move.vertex === bestVertex);
    } else {
      bestAction = moves.find((move) => move.type === expectedType);
    }
    setFeedback({ message: explanation, bestAction });
  }

  function onBoardAttempt(spot: BoardSpot): void {
    let action: Action | null = null;
    if (spot.kind === 'vertex' && lesson.id === 'setup' && step === 0) action = { type: 'PLACE_SETTLEMENT', playerId: TUTORIAL_PLAYER, vertex: spot.id };
    else if (spot.kind === 'edge' && lesson.id === 'setup' && step === 1) action = { type: 'PLACE_ROAD', playerId: TUTORIAL_PLAYER, edge: spot.id };
    else if (spot.kind === 'vertex' && lesson.id === 'building' && step === 0) action = { type: 'BUILD_SETTLEMENT', playerId: TUTORIAL_PLAYER, vertex: spot.id };
    else if (spot.kind === 'vertex' && lesson.id === 'building' && step === 1) action = { type: 'BUILD_CITY', playerId: TUTORIAL_PLAYER, vertex: spot.id };
    else if (spot.kind === 'edge' && lesson.id === 'building' && step === 2) action = { type: 'BUILD_ROAD', playerId: TUTORIAL_PLAYER, edge: spot.id };
    else if (spot.kind === 'hex' && (lesson.id === 'robber' && step === 2 || lesson.id === 'development' && step === 2)) action = { type: 'MOVE_ROBBER', playerId: TUTORIAL_PLAYER, hex: spot.id };
    else if (spot.kind === 'edge' && lesson.id === 'development' && (step === 5 || step === 6)) action = { type: 'BUILD_ROAD', playerId: TUTORIAL_PLAYER, edge: spot.id };
    if (!action) return;
    friendlyAttempt(action, validateAction(game, action) ?? undefined);
  }

  function dispatch(action: Action): void {
    const reason = validateAction(game, action);
    if (reason) {
      if (lesson.id === 'development' && step === 1) {
        setFeedback({
          message: 'That Knight was bought this turn, so the rules correctly reject playing it now. Victory Point cards are the exception: they count immediately and are never played.',
          bestMove: () => {
            save(tutorialAdvanceTurn(game), 2);
          },
        });
      } else {
        friendlyAttempt(action, reason);
      }
      return;
    }

    let next = tutorialAction(game, action);
    if (lesson.id === 'setup') {
      if (action.type === 'PLACE_SETTLEMENT') {
        const pips = vertexPips(game.board, action.vertex);
        const highToken = game.board.vertices[action.vertex].hexes.some((id) => {
          const token = game.board.hexById[id].token;
          return token === 6 || token === 8;
        });
        if (!highToken || pips < 4) {
          setFeedback({
            message: 'That spot is legal, but it has lower production odds. A 6 or 8 has five pips and rolls much more often than a 2 or 12. Try a stronger opening spot.',
            bestAction: moves.find((move) => move.type === 'PLACE_SETTLEMENT' && move.vertex === bestSetupVertex(game)),
          });
          return;
        }
        save(next, 1);
        return;
      }
      if (action.type === 'PLACE_ROAD') save(next, 2, run.choice, true);
      return;
    }
    if (lesson.id === 'resources' && action.type === 'ROLL_DICE') {
      if (step === 0) {
        const total = next.dice![0] + next.dice![1];
        const target = tutorialProductionTarget(next);
        if (target.total !== total) throw new Error(`The fixed resources roll was ${total}, expected ${target.total}`);
        next.bank[target.resource] = 0;
        next = tutorialSetRoll(next, total);
        save(next, 1);
      } else {
        save(next, 2, run.choice, true);
      }
      return;
    }
    if (lesson.id === 'building') {
      const expected = step === 0 ? 'BUILD_SETTLEMENT' : step === 1 ? 'BUILD_CITY' : 'BUILD_ROAD';
      if (action.type !== expected) {
        friendlyAttempt(action);
        return;
      }
      save(next, step + 1, run.choice, step === 2);
      return;
    }
    if (lesson.id === 'trading') {
      if (step < 3 && action.type === 'BANK_TRADE') {
        if (step === 0) {
          next = tutorialSetPort(next, 'generic');
          next = tutorialResetResources(next, TUTORIAL_PLAYER, { wool: 3 });
        } else if (step === 1) {
          next = tutorialSetPort(next, 'grain');
          next = tutorialResetResources(next, TUTORIAL_PLAYER, { grain: 2 });
        } else {
          next = tutorialResetResources(next, TUTORIAL_PLAYER, { brick: 1 });
        }
        save(next, step + 1);
        return;
      }
      if (step === 3 && action.type === 'OFFER_TRADE') {
        const botMove: Action = { type: 'ACCEPT_TRADE', playerId: TUTORIAL_BOT, tradeId: next.trades.at(-1)!.id };
        const botReason = validateAction(next, botMove);
        if (botReason) throw new Error(`The fixed practice bot could not accept its scripted offer: ${botReason}`);
        next = tutorialAction(next, botMove);
        save(next, 4);
        return;
      }
      if (step === 4 && action.type === 'CONFIRM_TRADE') {
        save(next, 5, run.choice, true);
        return;
      }
      friendlyAttempt(action);
      return;
    }
    if (lesson.id === 'development') {
      if (step === 0 && action.type === 'BUY_DEV_CARD') save(next, 1);
      else if (step === 2 && action.type === 'PLAY_KNIGHT') save(next, 2);
      else if (step === 2 && action.type === 'MOVE_ROBBER') save(next, next.phase === 'steal' ? 2 : 3);
      else if (step === 2 && action.type === 'STEAL') save(next, 3);
      else if (step === 4 && action.type === 'PLAY_ROAD_BUILDING') save(next, 5);
      else if (step === 5 && action.type === 'BUILD_ROAD') save(next, 6);
      else if (step === 6 && action.type === 'BUILD_ROAD') save(next, 7);
      else if (step === 8 && action.type === 'PLAY_YEAR_OF_PLENTY') save(next, 9);
      else if (step === 10 && action.type === 'PLAY_MONOPOLY') save(next, 11);
      else friendlyAttempt(action);
      return;
    }
    if (lesson.id === 'robber') {
      if (step === 0 && action.type === 'ROLL_DICE') save(next, 1);
      else if (step === 1 && action.type === 'DISCARD') {
        for (const botId of [TUTORIAL_BOT, TUTORIAL_BOT_TWO]) {
          if (next.pendingDiscards[botId]) next = deterministicBotDiscard(next, botId);
        }
        save(next, 2);
      } else if (step === 2 && action.type === 'MOVE_ROBBER') save(next, 3);
      else if (step === 3 && action.type === 'STEAL') save(next, 4, run.choice, true);
      else friendlyAttempt(action);
      return;
    }
    if (lesson.id === 'strategy' && step === 1 && action.type === 'BANK_TRADE') {
      save(next, 2);
      return;
    }
    friendlyAttempt(action);
  }

  function attempt(action: Action): void {
    if (lesson.id === 'setup' && step === 0 && action.type === 'PLACE_SETTLEMENT') {
      const tokenAtSpot = game.board.vertices[action.vertex].hexes.map((id) => game.board.hexById[id].token);
      if (tokenAtSpot.includes(2) || tokenAtSpot.includes(12)) {
        setFeedback({
          message: 'That 2/12 corner is legal, but those numbers roll only one way each. A 6 or 8 has five pips, so it is a much stronger production spot.',
          bestAction: moves.find((move) => move.type === 'PLACE_SETTLEMENT' && move.vertex === bestSetupVertex(game)),
        });
        return;
      }
    }
    dispatch(action);
  }

  function selectStep(stepIndex: number): void {
    if (stepIndex < 0 || stepIndex > lesson.steps.length) return;
    const nextRun = { ...run, step: stepIndex, history: [...(run.history ?? []), { game, step, choice: run.choice, strategyBonus: run.strategyBonus }].slice(-30) };
    onRun(nextRun, stepIndex >= lesson.steps.length);
    setFeedback(null);
    setHint(false);
  }

  function setChoice(choice: string, nextStep = step + 1): void {
    const history = [...(run.history ?? []), { game, step, choice: run.choice, strategyBonus: run.strategyBonus }].slice(-30);
    if (lesson.id === 'strategy' && step === 2) {
      if (choice !== 'longest-road' && choice !== 'largest-army') return;
      onRun({ ...run, strategyBonus: choice, step: nextStep, history }, nextStep >= lesson.steps.length);
      setFeedback(null);
      return;
    }
    const nextRun = { ...run, choice, step: nextStep, history };
    onRun(nextRun, nextStep >= lesson.steps.length);
    setFeedback(null);
  }

  function bestMove(): void {
    if (!feedback) return;
    if (feedback.bestMove) {
      const action = feedback.bestMove;
      setFeedback(null);
      action();
    } else if (feedback.bestAction) {
      const action = feedback.bestAction;
      setFeedback(null);
      dispatch(action);
    } else {
      setFeedback(null);
    }
  }

  function undo(): void {
    const previous = run.history?.at(-1);
    if (previous) {
      onRun({ ...previous, lessonVersion: run.lessonVersion, history: run.history!.slice(0, -1) });
      setFeedback(null);
      setHint(false);
    } else {
      selectStep(Math.max(0, step - 1));
    }
  }

  function skip(): void {
    if (lesson.id === 'setup') {
      const type = step === 0 ? 'PLACE_SETTLEMENT' : 'PLACE_ROAD';
      const move = moves.find((candidate) => candidate.type === type && (step !== 0 || candidate.type === 'PLACE_SETTLEMENT' && candidate.vertex === bestSetupVertex(game)));
      if (move) attempt(move);
      return;
    }
    if (lesson.id === 'resources' || lesson.id === 'robber' && step === 0) {
      const roll = moves.find((candidate) => candidate.type === 'ROLL_DICE');
      if (roll) attempt(roll);
      return;
    }
    if (lesson.id === 'building') {
      const type = step === 0 ? 'BUILD_SETTLEMENT' : step === 1 ? 'BUILD_CITY' : 'BUILD_ROAD';
      const move = moves.find((candidate) => candidate.type === type);
      if (move) attempt(move);
      return;
    }
    if (lesson.id === 'trading') {
      if (step === 0) attempt({ type: 'BANK_TRADE', playerId: TUTORIAL_PLAYER, give: 'brick', receive: 'grain' });
      else if (step === 1) attempt({ type: 'BANK_TRADE', playerId: TUTORIAL_PLAYER, give: 'wool', receive: 'ore' });
      else if (step === 2) attempt({ type: 'BANK_TRADE', playerId: TUTORIAL_PLAYER, give: 'grain', receive: 'brick' });
      else if (step === 3) attempt({ type: 'OFFER_TRADE', playerId: TUTORIAL_PLAYER, give: { brick: 1, lumber: 0, wool: 0, grain: 0, ore: 0 }, get: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 1 }, to: [TUTORIAL_BOT] });
      else {
        const confirm = moves.find((candidate) => candidate.type === 'CONFIRM_TRADE');
        if (confirm) attempt(confirm);
      }
      return;
    }
    if (lesson.id === 'development') {
      if (step === 0) attempt({ type: 'BUY_DEV_CARD', playerId: TUTORIAL_PLAYER });
      else if (step === 1) save(tutorialAdvanceTurn(game), 2);
      else if (step === 2) {
        let next = game;
        if (next.phase === 'roll' || next.phase === 'main') next = tutorialAction(next, { type: 'PLAY_KNIGHT', playerId: TUTORIAL_PLAYER });
        if (next.phase === 'robber') {
          const hex = next.board.hexes.find((candidate) => candidate.id !== next.robberHex && Object.entries(next.buildings).some(([vertex, building]) => building.owner !== TUTORIAL_PLAYER && candidate.vertices.includes(vertex)));
          if (hex) next = tutorialAction(next, { type: 'MOVE_ROBBER', playerId: TUTORIAL_PLAYER, hex: hex.id });
        }
        if (next.phase === 'steal' && next.stealCandidates[0]) next = tutorialAction(next, { type: 'STEAL', playerId: TUTORIAL_PLAYER, victim: next.stealCandidates[0] });
        save(next, 3);
      } else if (step === 3 || step === 7 || step === 9) advanceTurn();
      else if (step === 4) attempt({ type: 'PLAY_ROAD_BUILDING', playerId: TUTORIAL_PLAYER });
      else if (step === 5 || step === 6) {
        const road = moves.find((candidate) => candidate.type === 'BUILD_ROAD');
        if (road) attempt(road);
      } else if (step === 8) attempt({ type: 'PLAY_YEAR_OF_PLENTY', playerId: TUTORIAL_PLAYER, resources: ['grain', 'wool'] });
      else if (step === 10) attempt({ type: 'PLAY_MONOPOLY', playerId: TUTORIAL_PLAYER, resource: 'wool' });
      else finishInstruction();
      return;
    }
    if (lesson.id === 'robber') {
      if (step === 1) {
        const discard = moves.find((candidate) => candidate.type === 'DISCARD');
        if (discard) {
          let next = tutorialAction(game, discard);
          for (const botId of [TUTORIAL_BOT, TUTORIAL_BOT_TWO]) if (next.pendingDiscards[botId]) next = deterministicBotDiscard(next, botId);
          save(next, 2);
        }
      } else if (step === 2) {
        const move = moves.find((candidate) => candidate.type === 'MOVE_ROBBER');
        if (move) attempt(move);
      } else if (step === 3) {
        const steal = moves.find((candidate) => candidate.type === 'STEAL');
        if (steal) attempt(steal);
      }
      return;
    }
    if (lesson.id === 'strategy') {
      if (step === 0) setChoice('expansion');
      else if (step === 1) attempt({ type: 'BANK_TRADE', playerId: TUTORIAL_PLAYER, give: 'lumber', receive: 'ore' });
      else if (step === 2) setChoice('longest-road');
      else finishInstruction();
    }
  }

  function advanceTurn(): void {
    save(tutorialAdvanceTurn(game), step + 1);
  }

  function finishInstruction(): void {
    onFinish({ ...run, step: lesson.steps.length });
  }

  const lastEvents = renderRecentEvents(game);
  const isDiscarding = lesson.id === 'robber' && game.phase === 'discard' && Boolean(game.pendingDiscards[TUTORIAL_PLAYER]);
  const currentPlayer = game.players.find((player) => player.id === TUTORIAL_PLAYER)!;
  const spotlightTarget = lesson.id === 'resources' && step === 1
    ? resourceRevealStage === 'board' && productionTarget
      ? `hex:${productionTarget.hexId}`
      : resourceRevealStage === 'hand' && productionTarget
        ? `resource:${productionTarget.resource}`
        : resourceRevealStage === 'done'
          ? null
          : 'resources-result'
    : lesson.id === 'trading' && target?.kind === 'port'
      ? null
      : target ? controlTarget : controlTarget ? `button:${controlTarget}` : null;
  const highlightedResources = lesson.id === 'resources' && step === 1 ? recentProductionGains(game) : undefined;
  const boardSpotlight = lesson.id === 'resources' && step === 1 && resourceRevealStage === 'board' && productionTarget
    ? { kind: 'hex' as const, id: productionTarget.hexId }
    : target;

  if (isComplete) {
    return (
      <>
        <div className="mx-auto max-w-3xl px-4 py-10">
          <Card className="p-6 text-center">
            <p className="text-4xl" aria-hidden>✓</p>
            <h1 className="mt-3 text-2xl font-bold">Lesson complete</h1>
            <p className="mt-2 text-sm text-ink2">{lesson.title} is marked complete on this device.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Btn variant="primary" onClick={onBackToLessons}>All lessons</Btn>
              <Btn onClick={onRestart}>Review lesson</Btn>
              <Btn onClick={() => window.location.hash = '#/'}>Back to Play</Btn>
            </div>
          </Card>
        </div>
      </>
    );
  }

  if (!currentStep) return null;
  return (
    <>
      <TutorialSpotlight target={spotlightTarget} />
      <div className="mx-auto grid max-w-7xl gap-4 px-3 py-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a href="#/tutorial" onClick={(event) => { event.preventDefault(); onBackToLessons(); }} className="text-sm text-series hover:underline">← All lessons</a>
            <span className="text-xs text-ink2">Sandbox only · no live room, rating, or archive changes</span>
          </div>
          {storageError && <p role="alert" className="rounded-md border border-warn/50 bg-warn/10 p-3 text-sm text-warn">{storageError}</p>}
          <section className="h-[min(68vh,720px)] min-h-[360px] overflow-hidden rounded-lg border border-hair bg-surface" aria-label="Tutorial practice board">
            <Board
              board={game.board}
              view={view}
              me={TUTORIAL_PLAYER}
              moves={moves}
              armed={null}
              onAct={attempt}
              onAttempt={onBoardAttempt}
              spotlight={boardSpotlight}
            />
          </section>
          <HandAndStatus game={game} view={view} highlightResources={highlightedResources} />
          {lastEvents.length > 0 && <p role="status" className="rounded-md border border-good/40 bg-good/10 px-3 py-2 text-sm text-good">{lastEvents.at(-1)}</p>}
        </div>

        <aside className="relative z-40 flex flex-col gap-3 self-start lg:sticky lg:top-3">
          <Card title={`${lesson.title} · Step ${step + 1} of ${lesson.steps.length}`} className="p-4">
            <h1 className="text-lg font-bold">{currentStep.title}</h1>
            <p className="mt-2 text-sm leading-relaxed text-ink2">{currentStep.body}</p>
            {hint && <p className="mt-3 rounded-md border border-series/40 bg-track/20 p-3 text-sm text-ink">{currentStep.hint}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <Btn onClick={undo} disabled={step === 0 && !(run.history?.length)}>← Back</Btn>
              <Btn onClick={skip} disabled={lesson.id === 'resources' && step === 1 && resourceRevealStage !== 'done'}>Skip →</Btn>
              <Btn onClick={onRestart}>Restart</Btn>
              <Btn variant="primary" onClick={() => setHint(!hint)}>{hint ? 'Hide hint' : 'Hint'}</Btn>
            </div>
          </Card>

          {diceResult && (
            <Card title="Dice result" className="p-3">
              <div data-tutorial-target="resources-result" className="flex items-center justify-between gap-3 rounded-md border border-series/50 bg-track/20 px-3 py-2">
                <span className="text-sm text-ink2">Dice rolled</span>
                <strong className="text-2xl tabular-nums text-ink">{diceResult.dice[0]} + {diceResult.dice[1]} = {diceResult.total}</strong>
              </div>
              <p className="mt-2 text-xs text-ink2">
                {resourceRevealStage === 'board' && productionTarget
                  ? `The ${diceResult.total} matches the highlighted hex next to your settlement.`
                  : resourceRevealStage === 'hand'
                    ? 'Your settlement produced the highlighted resource card.'
                    : `The dice total ${diceResult.total}. Watch the matching hex, then your resource card.`}
              </p>
            </Card>
          )}

          {feedback && (
            <Card title="Let’s fix that" className="border-warn/60 p-4">
              <p role="alert" className="text-sm">{feedback.message}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn onClick={() => setFeedback(null)}>Try Again</Btn>
                <Btn variant="primary" disabled={!feedback.bestAction && !feedback.bestMove} onClick={bestMove}>Show Best Move</Btn>
              </div>
            </Card>
          )}

          <Card title="Practice action" className="flex flex-col gap-2 p-3">
            <PracticeControls
              lesson={lesson}
              step={step}
              game={game}
              view={view}
              moves={moves}
              choice={run.choice}
              strategyBonus={run.strategyBonus}
              onAction={attempt}
              onChoice={setChoice}
              onFinish={finishInstruction}
              onAdvanceTurn={advanceTurn}
              resourceRevealComplete={resourceRevealStage === 'done'}
            />
          </Card>

          {isDiscarding && <DiscardModal need={game.pendingDiscards[TUTORIAL_PLAYER]} hand={currentPlayer.resources} busy={false} onSubmit={(resources) => attempt({ type: 'DISCARD', playerId: TUTORIAL_PLAYER, resources })} />}
          {game.phase === 'steal' && (lesson.id === 'robber' || lesson.id === 'development') && (
            <Card title="Choose a bot to steal from" className="flex flex-wrap gap-2 p-3">
              {game.stealCandidates.map((victim) => <Btn key={victim} variant="primary" data-tutorial-target="button:steal-bot" onClick={() => attempt({ type: 'STEAL', playerId: TUTORIAL_PLAYER, victim })}>{game.players.find((player) => player.id === victim)?.name}</Btn>)}
            </Card>
          )}

          <div className="flex items-center justify-between text-xs text-ink2">
            <span>{progress.completed.includes(lesson.id) ? 'Completed' : 'Progress saves automatically on this device.'}</span>
            <span>Resources: {resourceCount(game, TUTORIAL_PLAYER)}</span>
          </div>
        </aside>
      </div>
    </>
  );
}

function tutorialControlTarget(lessonId: string, step: number, game: GameState): string | null {
  if (lessonId === 'resources') return 'roll';
  if (lessonId === 'trading') return ['trade-4', 'trade-3', 'trade-2', 'offer', 'confirm'][step] ?? null;
  if (lessonId === 'robber' && step === 0) return 'roll';
  if (lessonId === 'robber' && step === 3) return 'steal-bot';
  if (lessonId === 'development' && step === 2 && game.phase === 'steal') return 'steal-bot';
  if (lessonId === 'development') return ['buy', 'try-knight', 'play-knight', 'advance-turn', 'road-building', null, null, 'advance-turn', 'year-plenty', 'advance-turn', 'monopoly', 'finish'][step] ?? null;
  if (lessonId === 'strategy') return ['plan', 'hoard', 'bonus-road', 'finish-strategy'][step] ?? null;
  if (lessonId === 'setup' && step === 0) return null;
  if (lessonId === 'building' || lessonId === 'robber') return null;
  if (game.phase === 'roll') return 'roll';
  return null;
}

function PracticeControls({
  lesson,
  step,
  game,
  view,
  moves,
  choice,
  strategyBonus,
  onAction,
  onChoice,
  onFinish,
  onAdvanceTurn,
  resourceRevealComplete,
}: {
  lesson: TutorialLesson;
  step: number;
  game: GameState;
  view: PublicGameView;
  moves: Action[];
  choice?: string;
  strategyBonus?: TutorialRun['strategyBonus'];
  onAction: (action: Action) => void;
  onChoice: (choice: string, nextStep?: number) => void;
  onFinish: () => void;
  onAdvanceTurn: () => void;
  resourceRevealComplete: boolean;
}) {
  const me = TUTORIAL_PLAYER;
  const action = <T extends Action['type']>(type: T): Extract<Action, { type: T }> | undefined => moves.find((move): move is Extract<Action, { type: T }> => move.type === type);
  const play = (type: 'PLAY_KNIGHT' | 'PLAY_ROAD_BUILDING'): void => onAction({ type, playerId: me });
  const targetButton = (id: string, label: string, onClick: () => void, variant: 'primary' | 'ghost' = 'ghost', disabled = false): JSX.Element => (
    <Btn key={id} variant={variant} data-tutorial-target={`button:${id}`} onClick={onClick} disabled={disabled}>{label}</Btn>
  );

  if (lesson.id === 'setup') {
    if (step < 2) return <p className="text-sm text-ink2">Use the highlighted legal spot on the board. The rule engine rejects invalid setup placements before they change the sandbox.</p>;
    return <p className="text-sm text-good">Great opening: settlement plus a connected road. The rest of the table’s setup remains isolated in this tutorial.</p>;
  }
  if (lesson.id === 'resources') {
    const target = tutorialProductionTarget(game);
    const gained = recentProductionGains(game)[target.resource] ?? 0;
    return (
      <>
        <p className="text-xs text-ink2">Your settlement touches a {target.total} {RES[target.resource].label} hex. The fixed roll is {target.total}.</p>
        <p className="text-xs text-ink2">{step === 0
          ? `The bank will give you 1 ${RES[target.resource].label}. Roll now to watch it enter your hand.`
          : `The first roll gave you ${gained} ${RES[target.resource].label}, shown highlighted in your hand. The bank is now out of ${RES[target.resource].label}.`}</p>
        {targetButton('roll', '🎲 Roll fixed dice', () => onAction({ type: 'ROLL_DICE', playerId: me }), 'primary', step === 1 && !resourceRevealComplete)}
        {step === 1 && <p className="text-xs text-ink2">Roll again to see the shortage: the dice match, but the empty bank cannot pay.</p>}
      </>
    );
  }
  if (lesson.id === 'building') {
    const instruction = step === 0 ? 'Click the highlighted legal settlement spot.' : step === 1 ? 'Click the highlighted settlement to upgrade it.' : 'Click the highlighted edge to complete a 5-road path.';
    return <><p className="text-sm text-ink">{instruction}</p><p className="text-xs text-ink2">Settlement: 1 brick + 1 lumber + 1 wool + 1 grain. City: 2 grain + 3 ore.</p></>;
  }
  if (lesson.id === 'trading') {
    if (step === 0) return <>{targetButton('trade-4', 'Trade 4 brick → 1 grain (4:1)', () => onAction({ type: 'BANK_TRADE', playerId: me, give: 'brick', receive: 'grain' }), 'primary')}<p className="text-xs text-ink2">Current brick rate: {tradeRatio(game, me, 'brick')}:1.</p></>;
    if (step === 1) return <>{targetButton('trade-3', 'Trade 3 wool → 1 ore (3:1)', () => onAction({ type: 'BANK_TRADE', playerId: me, give: 'wool', receive: 'ore' }), 'primary')}<p className="text-xs text-ink2">Generic port improves any resource to 3:1.</p></>;
    if (step === 2) return <>{targetButton('trade-2', 'Trade 2 grain → 1 brick (2:1)', () => onAction({ type: 'BANK_TRADE', playerId: me, give: 'grain', receive: 'brick' }), 'primary')}<p className="text-xs text-ink2">Matching grain port improves this resource to 2:1.</p></>;
    if (step === 3) return <>{targetButton('offer', 'Offer 1 brick for 1 ore', () => onAction({ type: 'OFFER_TRADE', playerId: me, give: { brick: 1, lumber: 0, wool: 0, grain: 0, ore: 0 }, get: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 1 }, to: [TUTORIAL_BOT] }), 'primary')}<p className="text-xs text-ink2">The bot is scripted to accept; you still confirm the deal.</p></>;
    const confirm = action('CONFIRM_TRADE');
    return <>{targetButton('confirm', 'Confirm bot trade', () => confirm && onAction(confirm), 'primary')}<p className="text-xs text-ink2">Give 1 brick, receive 1 ore. This is a local practice deal.</p></>;
  }
  if (lesson.id === 'development') {
    if (step === 0) return <>{targetButton('buy', `Buy a dev card · cost 1 ore, 1 wool, 1 grain`, () => onAction({ type: 'BUY_DEV_CARD', playerId: me }), 'primary')}<p className="text-xs text-ink2">The sandbox deck is fixed: Knight first.</p></>;
    if (step === 1) return targetButton('try-knight', 'Try to play the new Knight', () => play('PLAY_KNIGHT'));
    if (step === 2) {
      if (game.phase === 'main' || game.phase === 'roll') return targetButton('play-knight', 'Play Knight', () => play('PLAY_KNIGHT'), 'primary');
      return <p className="text-sm text-ink2">{game.phase === 'robber' ? 'Click the highlighted bot hex, then steal from it.' : 'Choose the bot from the steal prompt.'}</p>;
    }
    if (step === 3 || step === 7 || step === 9) {
      return <>{targetButton('advance-turn', 'Start next turn', onAdvanceTurn, 'primary')}<p className="text-xs text-ink2">The sandbox skips straight to the post-roll action phase. Only one action development card can be played per turn; Victory Point cards are passive.</p></>;
    }
    if (step === 4) return targetButton('road-building', 'Play Road Building', () => play('PLAY_ROAD_BUILDING'), 'primary');
    if (step === 5 || step === 6) return <p className="text-sm text-ink2">Place road {step === 5 ? '1' : '2'} of 2 on a highlighted edge. {game.freeRoads} free {game.freeRoads === 1 ? 'road remains' : 'roads remain'}; each must connect to your network.</p>;
    if (step === 8) {
      const yop = action('PLAY_YEAR_OF_PLENTY');
      return <>{targetButton('year-plenty', 'Play Year of Plenty · take 1 grain + 1 wool', () => yop && onAction({ type: 'PLAY_YEAR_OF_PLENTY', playerId: me, resources: ['grain', 'wool'] }), 'primary')}<p className="text-xs text-ink2">This uses your action development card for the turn. The bank supplies both cards.</p></>;
    }
    if (step === 10) return <>{targetButton('monopoly', 'Play Monopoly · take all bot wool', () => onAction({ type: 'PLAY_MONOPOLY', playerId: me, resource: 'wool' }), 'primary')}<p className="text-xs text-ink2">This uses your action development card for the turn. Both practice bots hold wool.</p></>;
    return <>{targetButton('finish', 'Finish development-card lesson', onFinish, 'primary')}<p className="text-xs text-ink2">Victory Point cards count immediately; never play them.</p></>;
  }
  if (lesson.id === 'robber') {
    if (step === 0) return targetButton('roll', '🎲 Roll the fixed 7', () => onAction({ type: 'ROLL_DICE', playerId: me }), 'primary');
    if (step === 1) return <p className="text-sm text-ink2">Discard in the dialog. The bot discards automatically using a fixed resource order.</p>;
    if (step === 2) return <p className="text-sm text-ink2">Move the robber to the highlighted bot hex.</p>;
    return <p className="text-sm text-ink2">Choose a bot with cards beside the hex.</p>;
  }
  if (lesson.id === 'strategy') {
    if (step === 0) return (
      <div className="flex flex-col gap-2">
        {targetButton('plan', 'Choose Ore–Wheat–Sheep', () => onChoice('ore-wheat-sheep'), 'primary')}
        {targetButton('plan-expansion', 'Choose expansion and Longest Road', () => onChoice('expansion'))}
        <p className="text-xs text-ink2">Cities are 2 VP; settlements are 1 VP. Both Largest Army and Longest Road add 2 VP.</p>
      </div>
    );
    if (step === 1) {
      const lumberRatio = tradeRatio(game, me, 'lumber');
      const handSize = totalResources(game.players.find((player) => player.id === me)!.resources);
      return <>{targetButton('hoard', `Trade ${lumberRatio} lumber → 1 ore (${lumberRatio}:1)`, () => onAction({ type: 'BANK_TRADE', playerId: me, give: 'lumber', receive: 'ore' }), 'primary')}<p className="text-xs text-ink2">You hold {handSize} cards. This trade reduces your hand to {handSize - lumberRatio + 1}, below the 7-card discard threshold.</p></>;
    }
    if (step === 2) {
      const ownRoads = game.longestRoad.lengths[me] ?? 0;
      const botRoads = game.longestRoad.lengths[TUTORIAL_BOT] ?? 0;
      const ownKnights = game.players.find((player) => player.id === me)!.knightsPlayed;
      const botKnights = game.players.find((player) => player.id === TUTORIAL_BOT)!.knightsPlayed;
      const roadsNeeded = Math.max(1, Math.max(5, botRoads + 1) - ownRoads);
      const knightsNeeded = Math.max(1, Math.max(3, botKnights + 1) - ownKnights);
      return (
        <div className="flex flex-col gap-2 text-sm">
          <p>Longest Road: you {ownRoads}, bot {botRoads}; you need {roadsNeeded} more connected {roadsNeeded === 1 ? 'road' : 'roads'} to reach the lead and 5-road minimum.</p>
          <p>Largest Army: you {ownKnights}, bot {botKnights}; you need {knightsNeeded} more {knightsNeeded === 1 ? 'Knight' : 'Knights'} to reach the lead and 3-Knight minimum.</p>
          <p>Choose one bonus to focus on; both are worth 2 VP.</p>
          {targetButton('bonus-road', `Target Longest Road · ${roadsNeeded} more`, () => onChoice('longest-road'), 'primary')}
          {targetButton('bonus-army', `Target Largest Army · ${knightsNeeded} more`, () => onChoice('largest-army'))}
        </div>
      );
    }
    const selectedPlan = choice === 'ore-wheat-sheep' ? 'Ore–Wheat–Sheep' : choice === 'expansion' ? 'Expansion' : 'no route selected';
    const selectedBonus = strategyBonus === 'longest-road' ? 'Longest Road' : strategyBonus === 'largest-army' ? 'Largest Army' : 'no bonus selected';
    return (
      <div className="flex flex-col gap-2 text-sm">
        <p>Goal: 10 VP. {runChoicePlaceholder(view, me)}.</p>
        <p>Your route: <b>{selectedPlan}</b>. Your bonus target: <b>{selectedBonus}</b> (+2 VP).</p>
        <p>Focus on the chosen scoring route, keep your hand manageable before a 7, and use your opponents’ progress to adjust your bonus race.</p>
        {targetButton('finish-strategy', 'Finish the 10 VP lesson', onFinish, 'primary')}
      </div>
    );
  }
  return null;
}

function runChoicePlaceholder(view: PublicGameView, me: string): string {
  const vp = view.vp.total[me] ?? view.vp.public[me];
  return `current score ${vp} VP`;
}

export function TutorialPage({ lessonId }: { lessonId?: string }) {
  const [loaded] = useState(initialLoad);
  const [progress, setProgress] = useState(loaded.progress);
  const [storageError, setStorageError] = useState(loaded.error);
  const lesson = TUTORIAL_LESSONS.find((candidate) => candidate.id === lessonId);
  const savedRun = lesson ? progress.runs[lesson.id] : undefined;
  const lessonVersion = lesson ? lessonVersionFor(lesson.id) : undefined;
  const resetVersionedRun = lessonVersion !== undefined && savedRun?.lessonVersion !== lessonVersion;
  const run = lesson
    ? resetVersionedRun
      ? { game: createLessonGame(lesson.id, progress), step: 0, lessonVersion }
      : savedRun ?? {
          game: createLessonGame(lesson.id, progress),
          step: 0,
          ...(lessonVersion === undefined ? {} : { lessonVersion }),
        }
    : null;

  function persist(next: TutorialProgress): void {
    setProgress(next);
    try {
      writeTutorialProgress(next);
      setStorageError(null);
    } catch (e) {
      setStorageError(e instanceof Error ? `Tutorial is running, but progress could not be saved: ${e.message}` : 'Tutorial progress could not be saved.');
    }
  }

  useEffect(() => {
    if (!lesson) return;
    const saved = progress.runs[lesson.id];
    const version = lessonVersionFor(lesson.id);
    if (version !== undefined && saved && saved.lessonVersion !== version) {
      persist({
        ...progress,
        completed: progress.completed.filter((id) => id !== lesson.id),
        runs: {
          ...progress.runs,
          [lesson.id]: {
            game: createLessonGame(lesson.id, progress),
            step: 0,
            lessonVersion: version,
          },
        },
      });
      return;
    }
    if (saved) return;
    persist({
      ...progress,
      runs: {
        ...progress.runs,
        [lesson.id]: {
          game: createLessonGame(lesson.id, progress),
          step: 0,
          ...(version === undefined ? {} : { lessonVersion: version }),
        },
      },
    });
  }, [lesson, progress]);

  useEffect(() => {
    if (lesson?.id !== 'resources') return;
    const savedRun = progress.runs.resources;
    const setupGame = progress.runs.setup?.game;
    if (!savedRun || savedRun.step !== 0 || !setupGame) return;
    const setupVertex = Object.entries(setupGame.buildings).find(([, building]) => building.owner === TUTORIAL_PLAYER && building.type === 'settlement')?.[0];
    if (!setupVertex || savedRun.game.buildings[setupVertex]?.owner === TUTORIAL_PLAYER && savedRun.game.buildings[setupVertex]?.type === 'settlement') return;
    persist({
      ...progress,
      runs: {
        ...progress.runs,
        resources: { ...savedRun, game: createTutorialGame('resources', setupGame) },
      },
    });
  }, [lesson, progress]);

  function start(lessonToStart: TutorialLesson, restart = false): void {
    const saved = progress.runs[lessonToStart.id];
    const version = lessonVersionFor(lessonToStart.id);
    const resetVersionedLesson = version !== undefined && saved?.lessonVersion !== version;
    const activeRun = restart || resetVersionedLesson || !saved
      ? {
          game: createLessonGame(lessonToStart.id, progress),
          step: 0,
          ...(version === undefined ? {} : { lessonVersion: version }),
        }
      : saved;
    const completed = restart || resetVersionedLesson ? progress.completed.filter((id) => id !== lessonToStart.id) : progress.completed;
    persist({ ...progress, completed, runs: { ...progress.runs, [lessonToStart.id]: activeRun } });
    window.location.hash = `#/tutorial/${lessonToStart.id}`;
  }

  function updateRun(id: string, nextRun: TutorialRun, completed = false): void {
    const next = { ...progress, runs: { ...progress.runs, [id]: nextRun } };
    if (completed && !next.completed.includes(id)) next.completed = [...next.completed, id];
    persist(next);
  }

  function finishRun(id: string, finalRun: TutorialRun): void {
    updateRun(id, finalRun, true);
  }

  function reset(): void {
    if (!window.confirm('Reset all tutorial lesson progress on this device?')) return;
    resetTutorialProgress();
    setProgress(emptyTutorialProgress());
    setStorageError(null);
  }

  if (!lesson || !run) return <LessonsList progress={progress} error={storageError} onStart={start} onReset={reset} />;
  return (
    <ActiveLesson
      key={lesson.id}
      lesson={lesson}
      run={run}
      progress={progress}
      onRun={(nextRun, completed) => updateRun(lesson.id, nextRun, completed)}
      onFinish={(finalRun) => finishRun(lesson.id, finalRun)}
      onRestart={() => start(lesson, true)}
      onBackToLessons={() => { window.location.hash = '#/tutorial'; }}
      storageError={storageError}
    />
  );
}
