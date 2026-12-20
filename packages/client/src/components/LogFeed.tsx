import { useMemo } from 'react';
import type { ActionLogEntry } from '@hex/shared';
import { describeEntry } from '../lib/describe';

export function LogFeed({ log, names }: { log: ActionLogEntry[]; names: Record<string, string> }) {
  const rows = useMemo(
    () =>
      log
        .slice(-80)
        .reverse()
        .map((e) => ({ seq: e.seq, turn: e.turn, lines: describeEntry(e, (id) => names[id] ?? id) })),
    [log, names],
  );
  return (
    <ol className="flex flex-col gap-1.5 text-sm" aria-label="Game log" aria-live="polite">
      {rows.length === 0 && <li className="text-ink2">Nothing has happened yet.</li>}
      {rows.map((r) => (
        <li key={r.seq} className="flex gap-2">
          <span className="w-8 shrink-0 text-right text-[11px] tabular-nums text-ink2">{r.turn === 0 ? 'setup' : `T${r.turn}`}</span>
          <span className="min-w-0">
            {r.lines.map((l, i) => (
              <span key={i} className={i === 0 ? 'block' : 'block text-xs text-ink2'}>
                {l}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ol>
  );
}
