import { useState } from 'react';
import { type Action, type PendingTrade, RESOURCES, type ResourceCounts } from '@hex/shared';
import { emptyCounts, total } from '../lib/game';
import { Btn } from './ui';
import { Stepper } from './TradePanel';

/**
 * Edit the terms of someone else's offer and send them back. Starts from the offer reversed
 * (what they wanted from you becomes what you give). The action is expressed from the offerer's
 * side, like every trade: `give` is what THEY give, `get` is what THEY receive.
 */
export function CounterOffer({ t, me, hand, busy, onSend, onClose }: { t: PendingTrade; me: string; hand: ResourceCounts; busy: boolean; onSend: (a: Action) => void; onClose: () => void }) {
  const [iGive, setIGive] = useState<ResourceCounts>({ ...t.get });
  const [iGet, setIGet] = useState<ResourceCounts>({ ...t.give });
  const overlap = RESOURCES.some((r) => iGive[r] > 0 && iGet[r] > 0);
  const lacking = RESOURCES.some((r) => iGive[r] > hand[r]);
  const ok = total(iGive) > 0 && total(iGet) > 0 && !overlap && !lacking;
  const why = overlap ? "You can't give and get the same resource" : lacking ? "You don't hold enough to give that" : total(iGive) === 0 || total(iGet) === 0 ? 'Both sides need at least one card' : '';
  return (
    <div className="mt-3 rounded-md border border-hair bg-surface p-3" role="group" aria-label="Counter offer">
      <p className="text-sm font-semibold">Your counter-offer</p>
      <div className="mt-2 grid gap-4 sm:grid-cols-2">
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink2">You give</h4>
          <ul className="mt-1 flex flex-col gap-1.5">
            {RESOURCES.map((r) => (
              <Stepper key={r} r={r} value={iGive[r]} max={hand[r]} onChange={(n) => setIGive({ ...iGive, [r]: n })} />
            ))}
          </ul>
        </div>
        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink2">You get</h4>
          <ul className="mt-1 flex flex-col gap-1.5">
            {RESOURCES.map((r) => (
              <Stepper key={r} r={r} value={iGet[r]} max={9} onChange={(n) => setIGet({ ...iGet, [r]: n })} />
            ))}
          </ul>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Btn variant="primary" disabled={busy || !ok} onClick={() => onSend({ type: 'COUNTER_TRADE', playerId: me, tradeId: t.id, give: iGet, get: iGive })}>
          Send counter
        </Btn>
        <Btn variant="quiet" onClick={onClose}>Back</Btn>
        {why && <span className="text-xs text-warn" role="status">▲ {why}</span>}
      </div>
    </div>
  );
}
