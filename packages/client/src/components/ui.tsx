import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Resource } from '@hex/shared';
import { RES, cx } from '../lib/theme';

type Variant = 'primary' | 'ghost' | 'danger' | 'quiet';

export function Btn({ variant = 'ghost', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...p}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-40',
        variant === 'primary' && 'bg-series text-white hover:bg-[#4a9bf0] disabled:hover:bg-series',
        variant === 'ghost' && 'border border-hair bg-raised text-ink hover:border-axis hover:bg-[#2b2b2b]',
        variant === 'danger' && 'bg-crit text-white hover:bg-[#e85455]',
        variant === 'quiet' && 'text-ink2 hover:text-ink',
        className,
      )}
    />
  );
}

export function Chip({ children, tone = 'neutral', title }: { children: ReactNode; tone?: 'neutral' | 'blue' | 'warn' | 'crit'; title?: string }) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-none',
        tone === 'neutral' && 'bg-raised text-ink2',
        tone === 'blue' && 'bg-track text-[#cce3fd]',
        tone === 'warn' && 'bg-warn text-[#0b0b0b]',
        tone === 'crit' && 'bg-crit text-white',
      )}
    >
      {children}
    </span>
  );
}

export function ResChip({ r, n, className }: { r: Resource; n?: number; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1 text-sm', className)} title={RES[r].label}>
      <span aria-hidden>{RES[r].emoji}</span>
      {n !== undefined && <span className="tabular-nums">{n}</span>}
      <span className="sr-only">{RES[r].label}</span>
    </span>
  );
}

export function Card({ title, children, className }: { title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('rounded-lg border border-hair bg-surface', className)}>
      {title && <h2 className="border-b border-hair px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink2">{title}</h2>}
      {children}
    </section>
  );
}

export function Modal({ children, onClose, label, wide }: { children: ReactNode; onClose?: () => void; label: string; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-3" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div role="dialog" aria-modal="true" aria-label={label} className={cx('max-h-[94vh] w-full overflow-auto rounded-xl border border-hair bg-surface shadow-2xl', wide ? 'max-w-4xl' : 'max-w-md')}>
        {children}
      </div>
    </div>
  );
}
