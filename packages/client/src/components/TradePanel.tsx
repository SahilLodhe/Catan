import { useState } from 'react';
import { type Action, type Board, type PlayerId, type PublicGameView, RESOURCES, type Resource, type ResourceCounts } from '@hex/shared';
import { emptyCounts, hasMove, ratioFor, total } from '../lib/game';
import { RES, cx } from '../lib/theme';
import { Btn } from './ui';

export function Stepper({ r, value, max, onChange }: { r: Resource; value: number; max: number; onChange: (n: number) => void }) {
  return (
    <li className="flex items-center gap-2">
      <span className="w-6 text-center text-lg" aria-hidden>{RES[r].emoji}</span>
      <span className="w-16 text-sm">{RES[r].label}</span>
      <Btn aria-label={`Fewer ${RES[r].label}`} className="h-7 w-7 px-0" disabled={value === 0} onClick={() => onChange(value - 1)}>−</Btn>
      <span className="w-5 text-center font-bold tabular-nums">{value}</span>
      <Btn aria-label={`More ${RES[r].label}`} className="h-7 w-7 px-0" disabled={value >= max} onClick={() => onChange(value + 1)}>+</Btn>
    </li>
  );
}

function ResourceCard({ r, count, label, disabled, onClick }: { r: Resource; count: number; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`${label} ${RES[r].label}${count ? `, ${count} selected` : ''}`}
      aria-pressed={count > 0}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'relative flex min-w-16 flex-col items-center rounded-md border px-2 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40',
        count ? 'border-series bg-track/50' : 'border-hair bg-raised hover:border-axis',
      )}
    >
      <span className="text-xl" aria-hidden>{RES[r].emoji}</span>
      <span className="text-xs font-semibold">{RES[r].label}</span>
      <span className="text-[10px] text-ink2">{label}{count ? ` · ${count}` : ''}</span>
    </button>
  );
}

function SelectedCards({ counts, onRemove }: { counts: ResourceCounts; onRemove: (r: Resource) => void }) {
  const selected = RESOURCES.filter((r) => counts[r] > 0);
  if (selected.length === 0) return <p className="text-xs text-ink2">Click resource cards in your hand to select what you give.</p>;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Selected cards to give">
      {selected.map((r) => (
        <li key={r} className="inline-flex items-center gap-1 rounded-md border border-series/60 bg-track/30 px-2 py-1 text-sm">
          <span aria-hidden>{RES[r].emoji}</span>
          <span className="tabular-nums">×{counts[r]}</span>
          <button type="button" className="ml-1 rounded px-1 text-ink2 hover:bg-raised hover:text-ink" aria-label={`Remove one ${RES[r].label}`} onClick={() => onRemove(r)}>−</button>
        </li>
      ))}
    </ul>
  );
}

export function TradePanel({
  view,
  board,
  me,
  moves,
  busy,
  give,
  onGiveChange,
  onAct,
  onClose,
}: {
  view: PublicGameView;
  board: Board;
  me: PlayerId;
  moves: Action[];
  busy: boolean;
  give: ResourceCounts;
  onGiveChange: (counts: ResourceCounts) => void;
  onAct: (a: Action) => void;
  onClose: () => void;
}) {
  const [get, setGet] = useState<ResourceCounts>(emptyCounts());
  const hand = view.players.find((p) => p.id === me)?.resources ?? emptyCounts();
  const activePlayer = view.players[view.currentPlayerIndex];
  const isAnotherPlayersTurn = activePlayer !== undefined && activePlayer.id !== me;
  const bankLegal = (g: Resource, r: Resource): boolean => moves.some((m) => m.type === 'BANK_TRADE' && m.give === g && m.receive === r);
  const overlap = RESOURCES.some((r) => give[r] > 0 && get[r] > 0);
  const canOffer = total(give) > 0 && total(get) > 0 && !overlap && hasMove(moves, 'OFFER_TRADE');

  const adjustGive = (r: Resource, delta: number): void => {
    onGiveChange({ ...give, [r]: Math.max(0, Math.min(hand[r], give[r] + delta)) });
  };
  const adjustGet = (r: Resource, delta: number): void => {
    setGet({ ...get, [r]: Math.max(0, Math.min(9, get[r] + delta)) });
  };

  return (
    <section className="rounded-lg border border-series/50 bg-surface p-4 shadow-lg" aria-label="Trade" role="region">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Trade</h2>
          <p className="mt-0.5 text-sm text-ink2">Select cards in your hand, then trade with the bank or make an offer to players.</p>
        </div>
        <Btn variant="quiet" onClick={onClose} aria-label="Close trade panel">✕</Btn>
      </div>

      {isAnotherPlayersTurn && (
        <p role="status" className="mt-3 rounded-md border border-warn/50 bg-warn/10 px-3 py-2 text-sm text-warn">
          You can't trade because it isn't your turn. {activePlayer.name} is taking their turn; bank trades and player offers are only available during your own turn.
        </p>
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <section className="rounded-md border border-hair bg-raised/40 p-3" aria-labelledby="maritime-heading">
          <h3 id="maritime-heading" className="font-semibold">Maritime trade</h3>
          <p className="mt-1 text-xs text-ink2">Use the best port ratio you own. Select enough of one resource to exchange it for one card.</p>
          <div className="mt-3 flex flex-col gap-3">
            {RESOURCES.filter((r) => give[r] > 0).map((giveResource) => {
              const ratio = ratioFor(board, view, me, giveResource);
              const enoughSelected = give[giveResource] >= ratio;
              return (
                <div key={giveResource} className="rounded-md border border-hair bg-surface p-2.5">
                  <p className="mb-2 text-sm">
                    Giving <b className="tabular-nums">{give[giveResource]}</b> {RES[giveResource].label}
                    <span className="ml-1 text-xs text-ink2">· {ratio}:1 ratio</span>
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {RESOURCES.filter((r) => r !== giveResource).map((receive) => {
                      const legal = bankLegal(giveResource, receive);
                      const disabled = busy || !enoughSelected || !legal;
                      const title = isAnotherPlayersTurn
                        ? 'You can only trade with the bank during your turn'
                        : !enoughSelected
                        ? `Select ${ratio} ${RES[giveResource].label} to trade`
                        : legal
                          ? undefined
                          : 'This bank trade is not available now';
                      return (
                        <button
                          key={receive}
                          type="button"
                          disabled={disabled}
                          title={title}
                          aria-label={`Trade ${ratio} ${RES[giveResource].label} for 1 ${RES[receive].label}`}
                          onClick={() => onAct({ type: 'BANK_TRADE', playerId: me, give: giveResource, receive })}
                          className="inline-flex items-center gap-1 rounded-md border border-hair bg-raised px-2 py-1.5 text-sm hover:border-series disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <span aria-hidden>{RES[giveResource].emoji}</span><span className="text-xs">{ratio}:1</span>
                          <span aria-hidden>→</span><span aria-hidden>{RES[receive].emoji}</span>
                        </button>
                      );
                    })}
                  </div>
                  {!enoughSelected && <p className="mt-2 text-xs text-warn">Select {ratio - give[giveResource]} more {RES[giveResource].label} to unlock this ratio.</p>}
                </div>
              );
            })}
            {total(give) === 0 && <p className="rounded border border-dashed border-hair px-3 py-4 text-center text-sm text-ink2">Select a resource card to see available bank trades.</p>}
          </div>
        </section>

        <section className="rounded-md border border-hair bg-raised/40 p-3" aria-labelledby="players-heading">
          <h3 id="players-heading" className="font-semibold">Offer to players</h3>
          <p className="mt-1 text-xs text-ink2">Your selected hand cards are what you give. Click the cards below to choose what you want.</p>

          <div className="mt-3">
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink2">You give</p>
            <SelectedCards counts={give} onRemove={(r) => adjustGive(r, -1)} />
          </div>

          <div className="mt-3">
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink2">You get</p>
            <div className="flex flex-wrap gap-1.5">
              {RESOURCES.map((r) => (
                <ResourceCard key={r} r={r} count={get[r]} label="requested" disabled={get[r] >= 9} onClick={() => adjustGet(r, 1)} />
              ))}
            </div>
            {total(get) > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Requested cards">
                {RESOURCES.filter((r) => get[r] > 0).map((r) => (
                  <li key={r} className="inline-flex items-center gap-1 rounded-md border border-hair bg-surface px-2 py-1 text-sm">
                    <span aria-hidden>{RES[r].emoji}</span>
                    <span className="tabular-nums">×{get[r]}</span>
                    <button type="button" className="ml-1 rounded px-1 text-ink2 hover:bg-raised hover:text-ink" aria-label={`Remove one requested ${RES[r].label}`} onClick={() => adjustGet(r, -1)}>−</button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {overlap && <p className="mt-2 text-sm text-warn">You can't ask for a resource you're also giving.</p>}
          {!isAnotherPlayersTurn && !hasMove(moves, 'OFFER_TRADE') && <p className="mt-2 text-xs text-ink2">Player offers are unavailable right now or the open-offer limit has been reached.</p>}
          <Btn
            variant="primary"
            className="mt-3 w-full py-2"
            disabled={busy || !canOffer}
            onClick={() => onAct({ type: 'OFFER_TRADE', playerId: me, give, get })}
          >
            Offer to everyone
          </Btn>
        </section>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-hair pt-3">
        <button type="button" className="text-xs text-ink2 underline decoration-dotted hover:text-ink" onClick={() => { onGiveChange(emptyCounts()); setGet(emptyCounts()); }}>Clear selection</button>
      </div>
    </section>
  );
}
