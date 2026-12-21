// @vitest-environment jsdom
// @ts-nocheck
// Real clicks against the real components.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CounterOffer } from '../src/components/CounterOffer';
import { Lobby } from '../src/components/Lobby';
import { YearOfPlentyPicker } from '../src/components/YearOfPlenty';

afterEach(cleanup);
const card = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}, \\d selected`) });
const take = () => screen.getByRole('button', { name: /^(Take|Choose)/ });

describe('Year of Plenty picker', () => {
  it('starts with five cards and nothing chosen', () => {
    render(<YearOfPlentyPicker busy={false} onTake={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: /selected$/ })).toHaveLength(5);
    expect(take().textContent).toBe('Choose 2 more');
    expect(take().disabled).toBe(true);
  });

  it('slides a card down when picked, and a second copy down above it when picked again', () => {
    render(<YearOfPlentyPicker busy={false} onTake={vi.fn()} />);
    const ore = card('Ore');
    const [copy, face] = ore.querySelectorAll('span[aria-hidden]');
    expect(face.style.transform).toBe('translateY(0px)'); // untouched
    expect(copy.style.opacity).toBe('');

    fireEvent.click(ore);
    expect(card('Ore').getAttribute('aria-pressed')).toBe('true');
    expect(face.style.transform).toBe('translateY(30px)'); // slid down: selected
    expect(copy.className).toContain('opacity-0'); // no second copy yet
    expect(take().textContent).toBe('Choose 1 more');

    fireEvent.click(ore);
    expect(card('Ore').getAttribute('aria-label')).toBe('Ore, 2 selected');
    expect(copy.className).toContain('opacity-100'); // second copy has slid down above the first
    expect(copy.style.transform).toMatch(/^translateY\(0(px)?\)$/);
    expect(face.style.transform).toBe('translateY(30px)'); // the first stays down
    expect(take().disabled).toBe(false);
  });

  it('takes the two chosen cards, in a mix or as a pair, and stops at two', () => {
    const onTake = vi.fn();
    render(<YearOfPlentyPicker busy={false} onTake={onTake} />);
    fireEvent.click(card('Brick'));
    fireEvent.click(card('Grain'));
    expect(card('Wool').disabled).toBe(true); // already holding two picks
    fireEvent.click(card('Brick')); // ignored: a third pick is impossible
    expect(card('Brick').getAttribute('aria-label')).toBe('Brick, 1 selected');
    fireEvent.click(take());
    expect(onTake).toHaveBeenCalledTimes(1);
    expect(onTake).toHaveBeenCalledWith('brick', 'grain');
  });

  it('lets you back out: remove one, or clear', () => {
    const onTake = vi.fn();
    render(<YearOfPlentyPicker busy={false} onTake={onTake} />);
    fireEvent.click(card('Lumber'));
    fireEvent.click(card('Lumber'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove one Lumber' }));
    expect(card('Lumber').getAttribute('aria-label')).toBe('Lumber, 1 selected');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getAllByRole('button', { name: /, 0 selected$/ })).toHaveLength(5);
    expect(take().disabled).toBe(true);
    fireEvent.click(card('Ore'));
    fireEvent.click(card('Ore'));
    fireEvent.click(take());
    expect(onTake).toHaveBeenCalledWith('ore', 'ore');
  });
});

describe('counter-offer editor', () => {
  const rc = (o) => ({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, ...o });
  const t = { id: 7, from: 'p1', to: ['p3'], give: rc({ brick: 1 }), get: rc({ ore: 1 }), responses: { p3: 'pending' } };

  it('sends the edited terms from the offerer\'s side', () => {
    const onSend = vi.fn();
    render(<CounterOffer t={t} me="p3" hand={rc({ ore: 3 })} busy={false} onSend={onSend} onClose={vi.fn()} />);
    // starts as the reverse of the offer: I give 1 ore, I get 1 brick
    // (each resource has a stepper in the "You give" column, then another in the "You get" column)
    fireEvent.click(screen.getAllByRole('button', { name: 'More Ore' })[0]); // give 2 ore
    fireEvent.click(screen.getAllByRole('button', { name: 'More Wool' })[1]); // ...and also get 1 wool
    fireEvent.click(screen.getByRole('button', { name: /Send counter/ }));
    expect(onSend).toHaveBeenCalledTimes(1);
    const a = onSend.mock.calls[0][0];
    expect(a).toMatchObject({ type: 'COUNTER_TRADE', playerId: 'p3', tradeId: 7 });
    expect(a.give).toMatchObject({ brick: 1, wool: 1 }); // what the offerer gives = what I get
    expect(a.get.ore).toBe(2); // what the offerer receives = what I give
  });

  it('will not send terms you cannot pay or that trade a resource for itself', () => {
    render(<CounterOffer t={t} me="p3" hand={rc({ ore: 1 })} busy={false} onSend={vi.fn()} onClose={vi.fn()} />);
    const send = () => screen.getByRole('button', { name: /Send counter/ });
    expect(send().disabled).toBe(false);
    // ore is capped at what I hold
    expect(screen.getAllByRole('button', { name: 'More Ore' })[0].disabled).toBe(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'More Ore' })[1]); // get ore as well: same resource both sides
    expect(screen.queryByText(/same resource/)).not.toBeNull();
    expect(send().disabled).toBe(true);
  });
});

describe('mistake audit', () => {
  it('clicking a mistake opens the board from that moment; clicking again closes it; switching tabs shows the summary', async () => {
    const { analyzeMistakes, buildAwards, buildReplay, buildStats, createBot, createGame, generateScorecards, playGame, publicViewFor } = await import('@hex/shared');
    const { ScoreModal } = await import('../src/components/ScoreModal');
    const ids = ['p1', 'p2', 'p3'];
    const bots = Object.fromEntries(ids.map((id, i) => [id, createBot(i === 0 ? 'medium' : 'easy', i + 7)]));
    const s = playGame(createGame({ players: ids.map((id) => ({ id, name: id })), seed: 31 }), bots);
    const scorecards = generateScorecards(s);
    const mistakes = Object.fromEntries(ids.map((id) => [id, analyzeMistakes(id, s.actionLog, s)]));
    const stats = buildStats(s, scorecards, mistakes);
    const over = { winner: s.winner, turns: s.turn, scorecards, mistakes, stats, awards: buildAwards(scorecards, stats), replay: buildReplay(s, Object.values(mistakes).flatMap((ms) => ms.map((m) => m.seq))), view: publicViewFor(s, 'p1', { includeBoard: false }) };
    const pid = ids.sort((a, b) => mistakes[b].length - mistakes[a].length)[0];

    render(<ScoreModal over={over} mePlayerId={pid} board={s.board} onClose={vi.fn()} />);
    const rows = screen.getAllByRole('button', { expanded: false });
    expect(rows.length).toBeGreaterThanOrEqual(mistakes[pid].length);
    const row = screen.getAllByRole('button').find((b) => b.getAttribute('aria-expanded') === 'false');
    expect(screen.queryByRole('region', { name: /^Board at/ })).toBeNull();

    fireEvent.click(row);
    const snap = screen.getByRole('region', { name: /^Board at/ });
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(snap.querySelectorAll('polygon').length).toBeGreaterThanOrEqual(19); // the board is drawn
    expect(snap.textContent).toContain('Hand at the time');

    fireEvent.click(row);
    expect(screen.queryByRole('region', { name: /^Board at/ })).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: /Game summary/ }));
    expect(screen.getByText('Dice rolls')).toBeTruthy();
    expect(screen.getByText('Awards')).toBeTruthy();
    expect(document.querySelectorAll('[aria-label$="times, expected about"], g[aria-label*="rolled"]').length).toBe(11);
  });
});

describe('lobby: Special Building Phase question', () => {
  const group = () => screen.queryByRole('radiogroup', { name: 'Special Building Phase' });

  it('only asks when 5-6 players is chosen, defaulting to Yes', () => {
    render(<Lobby />);
    expect(group()).toBeNull(); // 3-4 players: no such phase
    fireEvent.click(screen.getByRole('radio', { name: /5-6 players/ }));
    expect(group()).not.toBeNull();
    expect(screen.getByRole('radio', { name: 'Yes' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'No' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(/build-only turn/)).toBeTruthy();
  });

  it('switches to No with a plain-rules explanation, and disappears when going back to 3-4', () => {
    render(<Lobby />);
    fireEvent.click(screen.getByRole('radio', { name: /5-6 players/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    expect(screen.getByRole('radio', { name: 'No' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/Normal Catan turns/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: /3-4 players/ }));
    expect(group()).toBeNull();
  });
});
