import { RESOURCES, type PlayerId, type PublicGameView } from '@hex/shared';
import { DEV_DESC, DEV_LABEL, RES, cx } from '../lib/theme';

export function Hand({ view, me }: { view: PublicGameView; me: PlayerId }) {
  const mine = view.players.find((p) => p.id === me);
  if (!mine?.resources) return null;
  const devs = new Map<string, { n: number; fresh: number }>();
  for (const c of mine.devCards ?? []) {
    const d = devs.get(c.type) ?? { n: 0, fresh: 0 };
    d.n++;
    if (c.boughtOnTurn >= view.turn && view.phase !== 'setup') d.fresh++;
    devs.set(c.type, d);
  }
  return (
    <div className="flex flex-wrap items-stretch gap-2" aria-label="Your hand">
      {RESOURCES.map((r) => (
        <div key={r} className={cx('flex w-16 flex-col items-center rounded-md border px-2 py-1.5', mine.resources![r] ? 'border-axis bg-raised' : 'border-hair bg-surface opacity-50')} title={RES[r].label}>
          <span className="text-xl" aria-hidden>{RES[r].emoji}</span>
          <span className="text-lg font-bold leading-none tabular-nums">{mine.resources![r]}</span>
          <span className="text-[10px] text-ink2">{RES[r].label}</span>
        </div>
      ))}
      {[...devs.entries()].map(([type, d]) => (
        <div key={type} className="flex w-44 flex-col justify-center rounded-md border border-axis bg-raised px-2 py-1.5" title={DEV_DESC[type]}>
          <span className="text-xs font-semibold">{DEV_LABEL[type]}</span>
          <span className="text-[11px] text-ink2">
            ×{d.n}
            {d.fresh > 0 && type !== 'victoryPoint' ? ` · ${d.fresh} new` : ''}
          </span>
          <span className="mt-0.5 text-[10px] leading-snug text-ink2">{DEV_DESC[type]}</span>
        </div>
      ))}
    </div>
  );
}
