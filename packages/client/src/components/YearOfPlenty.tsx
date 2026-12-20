import { useState } from 'react';
import { RESOURCES, type Resource } from '@hex/shared';
import { RES, cx } from '../lib/theme';
import { Btn } from './ui';

const CARD_H = 92;
const SLIDE = 30;

/**
 * One card per resource. Click a card and it slides down to show it is chosen; click the same
 * card again and a second copy slides down above it. Two picks in total.
 */
export function YearOfPlentyPicker({ busy, onTake }: { busy: boolean; onTake: (a: Resource, b: Resource) => void }) {
  const [n, setN] = useState<Record<Resource, number>>({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 });
  const chosen = RESOURCES.reduce((t, r) => t + n[r], 0);
  const pick = (r: Resource): void => {
    if (chosen < 2) setN({ ...n, [r]: n[r] + 1 });
  };
  const drop = (r: Resource): void => {
    if (n[r] > 0) setN({ ...n, [r]: n[r] - 1 });
  };
  const list = RESOURCES.flatMap((r) => Array<Resource>(n[r]).fill(r));

  return (
    <div className="rounded-md bg-raised p-3" role="group" aria-label="Year of Plenty">
      <p className="text-sm">
        Pick <b>2</b> cards from the bank. Click a card to choose it; click it again to take a second one of the same kind.
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        {RESOURCES.map((r) => {
          const count = n[r];
          const face = 'absolute inset-x-0 flex flex-col items-center rounded-lg border-2 border-black/40 shadow-md transition-transform duration-300 ease-out motion-reduce:transition-none';
          return (
            <div key={r} className="flex flex-col items-center gap-1">
              <button
                aria-label={`${RES[r].label}, ${count} selected`}
                aria-pressed={count > 0}
                disabled={busy || (chosen >= 2 && count === 0)}
                onClick={() => pick(r)}
                className="relative w-20 cursor-pointer outline-offset-2 focus-visible:outline-2 focus-visible:outline-series disabled:cursor-not-allowed disabled:opacity-40"
                style={{ height: CARD_H + SLIDE }}
              >
                {/* The second copy waits above and slides down behind the first. */}
                <span
                  aria-hidden
                  className={cx(face, count >= 2 ? 'opacity-100' : 'opacity-0')}
                  style={{ top: 0, height: CARD_H, background: RES[r].color, transform: count >= 2 ? 'translateY(0)' : `translateY(-${SLIDE}px)`, zIndex: 1 }}
                >
                  <span className="mt-1 text-base leading-none">{RES[r].emoji}</span>
                </span>
                {/* The card itself: slides down once chosen. */}
                <span
                  aria-hidden
                  className={cx(face, count > 0 && 'ring-2 ring-white')}
                  style={{ top: 0, height: CARD_H, background: RES[r].color, transform: count > 0 ? `translateY(${SLIDE}px)` : 'translateY(0)', zIndex: 2 }}
                >
                  <span className="mt-2 text-3xl leading-none">{RES[r].emoji}</span>
                  <span className="mt-1 text-xs font-bold text-black/80">{RES[r].label}</span>
                  <span className="mt-auto mb-1 rounded bg-black/30 px-1.5 text-[11px] font-semibold text-white">{count > 0 ? `×${count}` : 'tap'}</span>
                </span>
              </button>
              {count > 0 && (
                <button className="text-[11px] text-ink2 underline hover:text-ink" onClick={() => drop(r)} aria-label={`Remove one ${RES[r].label}`}>
                  remove one
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Btn variant="primary" disabled={busy || chosen !== 2} onClick={() => onTake(list[0], list[1])}>
          {chosen === 2 ? `Take ${RES[list[0]].emoji} ${RES[list[1]].emoji}` : `Choose ${2 - chosen} more`}
        </Btn>
        {chosen > 0 && <Btn variant="quiet" onClick={() => setN({ brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 })}>Clear</Btn>}
      </div>
    </div>
  );
}
