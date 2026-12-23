import { RESOURCES, type PlayerId, type PublicGameView, type Resource, type ResourceCounts } from '@hex/shared';
import { DEV_DESC, DEV_LABEL, RES, cx } from '../lib/theme';

export function Hand({ view, me, onSelectResource, selectedResources, highlightResources }: { view: PublicGameView; me: PlayerId; onSelectResource?: (r: Resource) => void; selectedResources?: ResourceCounts; highlightResources?: Partial<Record<Resource, number>> }) {
  const mine = view.players.find((p) => p.id === me);
  const resources = mine?.resources;
  if (!resources) return null;
  const devs = new Map<string, { n: number; fresh: number }>();
  for (const c of mine.devCards ?? []) {
    const d = devs.get(c.type) ?? { n: 0, fresh: 0 };
    d.n++;
    if (c.boughtOnTurn >= view.turn && view.phase !== 'setup') d.fresh++;
    devs.set(c.type, d);
  }
  return (
    <div className="flex flex-wrap items-stretch gap-2" aria-label="Your hand">
      {RESOURCES.map((r) => {
        const gained = highlightResources?.[r] ?? 0;
        if (onSelectResource) {
          return (
            <button
              key={r}
              data-tutorial-gained={gained > 0 ? r : undefined}
              data-tutorial-target={gained > 0 ? `resource:${r}` : undefined}
              type="button"
              aria-label={`${RES[r].label}, ${resources[r]} in hand${selectedResources?.[r] ? `, ${selectedResources[r]} selected` : ''}`}
              title={`Click to select ${RES[r].label} for a trade`}
              disabled={!resources[r] || (selectedResources?.[r] ?? 0) >= resources[r]}
              onClick={() => onSelectResource(r)}
              className={cx('flex w-16 flex-col items-center rounded-md border px-2 py-1.5 transition-all duration-700 disabled:cursor-not-allowed', gained > 0 ? 'border-good bg-good/10 ring-2 ring-good shadow-[0_0_14px_rgba(74,222,128,0.35)]' : selectedResources?.[r] ? 'border-series bg-track/50' : resources[r] ? 'border-axis bg-raised hover:border-series' : 'border-hair bg-surface opacity-50')}
            >
              <span className="text-xl" aria-hidden>{RES[r].emoji}</span>
              <span className="text-lg font-bold leading-none tabular-nums">{resources[r]}</span>
              <span className="text-[10px] text-ink2">{RES[r].label}</span>
              {gained > 0 && <span className="mt-1 rounded bg-good/20 px-1 text-[9px] font-semibold text-good">+{gained} gained</span>}
              {(selectedResources?.[r] ?? 0) > 0 && <span className="mt-1 rounded bg-series px-1.5 text-[10px] font-semibold text-white">give {selectedResources![r]}</span>}
            </button>
          );
        }
        return (
          <div key={r} data-tutorial-gained={gained > 0 ? r : undefined} data-tutorial-target={gained > 0 ? `resource:${r}` : undefined} className={cx('flex w-16 flex-col items-center rounded-md border px-2 py-1.5 transition-all duration-700', gained > 0 ? 'border-good bg-good/10 ring-2 ring-good shadow-[0_0_14px_rgba(74,222,128,0.35)]' : resources[r] ? 'border-axis bg-raised' : 'border-hair bg-surface opacity-50')} title={RES[r].label}>
            <span className="text-xl" aria-hidden>{RES[r].emoji}</span>
            <span className="text-lg font-bold leading-none tabular-nums">{resources[r]}</span>
            <span className="text-[10px] text-ink2">{RES[r].label}</span>
            {gained > 0 && <span className="mt-1 rounded bg-good/20 px-1 text-[9px] font-semibold text-good">+{gained} gained</span>}
          </div>
        );
      })}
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
