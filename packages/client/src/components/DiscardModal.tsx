import { useState } from 'react';
import { RESOURCES, type ResourceCounts } from '@hex/shared';
import { emptyCounts, total } from '../lib/game';
import { RES } from '../lib/theme';
import { Btn, Modal } from './ui';

export function DiscardModal({ need, hand, busy, onSubmit }: { need: number; hand: ResourceCounts; busy: boolean; onSubmit: (rc: ResourceCounts) => void }) {
  const [pick, setPick] = useState<ResourceCounts>(emptyCounts());
  const chosen = total(pick);
  const adjust = (r: (typeof RESOURCES)[number], d: number): void => {
    const n = pick[r] + d;
    if (n < 0 || n > hand[r] || (d > 0 && chosen >= need)) return;
    setPick({ ...pick, [r]: n });
  };
  return (
    <Modal label="Discard cards">
      <div className="p-5">
        <h2 className="text-lg font-semibold">A 7 was rolled</h2>
        <p className="mt-1 text-sm text-ink2">
          You hold {total(hand)} cards. Discard exactly <b className="text-ink">{need}</b> ({chosen}/{need} chosen).
        </p>
        <ul className="mt-4 flex flex-col gap-2">
          {RESOURCES.map((r) => (
            <li key={r} className="flex items-center gap-3 rounded-md border border-hair bg-raised px-3 py-2">
              <span className="text-xl" aria-hidden>{RES[r].emoji}</span>
              <span className="flex-1 text-sm">{RES[r].label}</span>
              <span className="w-10 text-right text-xs text-ink2">have {hand[r]}</span>
              <Btn aria-label={`Discard fewer ${RES[r].label}`} onClick={() => adjust(r, -1)} disabled={pick[r] === 0} className="h-8 w-8 px-0">−</Btn>
              <span className="w-5 text-center text-lg font-bold tabular-nums">{pick[r]}</span>
              <Btn aria-label={`Discard more ${RES[r].label}`} onClick={() => adjust(r, 1)} disabled={pick[r] >= hand[r] || chosen >= need} className="h-8 w-8 px-0">+</Btn>
            </li>
          ))}
        </ul>
        <Btn variant="primary" className="mt-4 w-full py-2" disabled={chosen !== need || busy} onClick={() => onSubmit(pick)}>
          Discard {need} {need === 1 ? 'card' : 'cards'}
        </Btn>
      </div>
    </Modal>
  );
}
