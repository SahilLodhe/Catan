import { useState } from 'react';
import { type Action, type Board, type PlayerId, type PublicGameView, RESOURCES, type Resource, type ResourceCounts } from '@hex/shared';
import { emptyCounts, hasMove, ratioFor, total } from '../lib/game';
import { RES, cx } from '../lib/theme';
import { Btn, Modal } from './ui';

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

export function TradePanel({ view, board, me, moves, busy, onAct, onClose }: { view: PublicGameView; board: Board; me: PlayerId; moves: Action[]; busy: boolean; onAct: (a: Action) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'bank' | 'players'>('bank');
  const [give, setGive] = useState<Resource | null>(null);
  const [recv, setRecv] = useState<Resource | null>(null);
  const [offerGive, setOfferGive] = useState<ResourceCounts>(emptyCounts());
  const [offerGet, setOfferGet] = useState<ResourceCounts>(emptyCounts());
  const hand = view.players.find((p) => p.id === me)?.resources ?? emptyCounts();

  const bankLegal = (g: Resource, r: Resource): boolean => moves.some((m) => m.type === 'BANK_TRADE' && m.give === g && m.receive === r);
  const overlap = RESOURCES.some((r) => offerGive[r] > 0 && offerGet[r] > 0);
  const canOffer = total(offerGive) > 0 && total(offerGet) > 0 && !overlap && hasMove(moves, 'OFFER_TRADE');

  return (
    <Modal label="Trade" onClose={onClose}>
      <div className="p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Trade</h2>
          <Btn variant="quiet" onClick={onClose} aria-label="Close trade panel">✕</Btn>
        </div>
        <div role="tablist" className="mt-3 flex gap-1 rounded-md bg-raised p-1">
          {(['bank', 'players'] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('flex-1 rounded px-3 py-1.5 text-sm font-medium', tab === t ? 'bg-surface text-ink' : 'text-ink2 hover:text-ink')}>
              {t === 'bank' ? 'Maritime (bank & ports)' : 'Players'}
            </button>
          ))}
        </div>

        {tab === 'bank' ? (
          <div className="mt-4">
            <p className="text-sm text-ink2">Pay your best ratio of one resource for 1 card of another. Ports lower the ratio.</p>
            <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink2">You give</h3>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {RESOURCES.map((r) => {
                const ratio = ratioFor(board, view, me, r);
                const ok = hand[r] >= ratio;
                return (
                  <button key={r} disabled={!ok} aria-pressed={give === r} onClick={() => { setGive(r); if (recv === r) setRecv(null); }} className={cx('flex w-[4.5rem] flex-col items-center rounded-md border px-2 py-1.5 disabled:opacity-40', give === r ? 'border-series bg-track/50' : 'border-hair bg-raised hover:border-axis')}>
                    <span className="text-xl" aria-hidden>{RES[r].emoji}</span>
                    <span className="text-xs font-semibold">{ratio}:1</span>
                    <span className="text-[10px] text-ink2">have {hand[r]}</span>
                  </button>
                );
              })}
            </div>
            <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink2">You receive 1</h3>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {RESOURCES.map((r) => (
                <button key={r} disabled={!give || !bankLegal(give, r)} aria-pressed={recv === r} onClick={() => setRecv(r)} className={cx('flex w-[4.5rem] flex-col items-center rounded-md border px-2 py-1.5 disabled:opacity-40', recv === r ? 'border-series bg-track/50' : 'border-hair bg-raised hover:border-axis')}>
                  <span className="text-xl" aria-hidden>{RES[r].emoji}</span>
                  <span className="text-[10px] text-ink2">{RES[r].label}</span>
                </button>
              ))}
            </div>
            <Btn variant="primary" className="mt-4 w-full py-2" disabled={busy || !give || !recv || !bankLegal(give, recv)} onClick={() => give && recv && onAct({ type: 'BANK_TRADE', playerId: me, give, receive: recv })}>
              {give && recv ? `Trade ${ratioFor(board, view, me, give)} ${RES[give].emoji} for 1 ${RES[recv].emoji}` : 'Pick what to give and receive'}
            </Btn>
          </div>
        ) : (
          <div className="mt-4">
            <p className="text-sm text-ink2">Offer a trade to every other player. Whoever accepts, you confirm.</p>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink2">You give</h3>
                <ul className="mt-2 flex flex-col gap-1.5">
                  {RESOURCES.map((r) => <Stepper key={r} r={r} value={offerGive[r]} max={hand[r]} onChange={(n) => setOfferGive({ ...offerGive, [r]: n })} />)}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink2">You want</h3>
                <ul className="mt-2 flex flex-col gap-1.5">
                  {RESOURCES.map((r) => <Stepper key={r} r={r} value={offerGet[r]} max={9} onChange={(n) => setOfferGet({ ...offerGet, [r]: n })} />)}
                </ul>
              </div>
            </div>
            {overlap && <p className="mt-2 text-sm text-warn">You can't ask for a resource you're also giving.</p>}
            <Btn variant="primary" className="mt-4 w-full py-2" disabled={busy || !canOffer} onClick={() => onAct({ type: 'OFFER_TRADE', playerId: me, give: offerGive, get: offerGet })}>
              Offer to everyone
            </Btn>
          </div>
        )}
      </div>
    </Modal>
  );
}
