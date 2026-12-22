import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { binaryLastDigit } from '@/lib/trading';
import { cn } from '@/lib/utils';

type TickDirection = 'up' | 'down' | 'flat';
type DigitTick = { id: number; digit: number; direction: TickDirection };

const directionStyles: Record<TickDirection, string> = {
  up: 'border-success/35 bg-success-soft text-success',
  down: 'border-destructive/35 bg-destructive/10 text-destructive',
  flat: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
};

export function BinaryDigitStream({
  symbol,
  price,
  active,
  practice,
  desktop,
}: {
  symbol: string;
  price: number;
  active: boolean;
  practice: boolean;
  desktop: boolean;
}) {
  const previous = useRef<number | null>(null);
  const currentSymbol = useRef(symbol);
  const [direction, setDirection] = useState<TickDirection>('flat');
  const [ticks, setTicks] = useState<DigitTick[]>([]);
  const [sequence, setSequence] = useState(0);
  const digit = binaryLastDigit(price);

  useEffect(() => {
    if (currentSymbol.current !== symbol) {
      currentSymbol.current = symbol;
      previous.current = null;
      setDirection('flat');
      setTicks([]);
    }
    if (!active || !Number.isFinite(price) || price <= 0) {
      previous.current = null;
      return;
    }

    const lastPrice = previous.current;
    if (lastPrice === null || lastPrice !== price) {
      const nextDirection: TickDirection = lastPrice === null ? 'flat' : price > lastPrice ? 'up' : price < lastPrice ? 'down' : 'flat';
      setDirection(nextDirection);
      setTicks((current) => [...current.slice(-7), { id: Date.now() + sequence, digit, direction: nextDirection }]);
      setSequence((value) => value + 1);
      previous.current = price;
    }
  }, [active, digit, price, sequence, symbol]);

  const currentStyle = direction === 'up'
    ? 'bg-success text-success-foreground ring-success/60'
    : direction === 'down'
      ? 'bg-destructive text-destructive-foreground ring-destructive/60'
      : 'bg-sky-600 text-white ring-sky-500/60';

  return (
    <section
      aria-label={`Binary tick digits. Current last digit ${active ? digit : 'unavailable'}.`}
      className={cn(
        'pointer-events-none absolute bottom-2 left-2 z-20 select-none rounded-xl border border-border/80 bg-background/90 shadow-lg backdrop-blur-md sm:bottom-3 sm:left-3',
        desktop ? 'w-[calc(100%-24px)] p-4' : 'w-[calc(100%-16px)] p-2.5 sm:p-3',
      )}
    >
      <header className={cn('mb-3 flex gap-3', desktop ? 'flex-row items-center justify-between' : 'flex-col items-stretch')}>
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('size-1.5 shrink-0 rounded-full', active ? 'animate-pulse bg-success' : 'bg-muted-foreground/50')} />
          <span className="truncate text-[10px] font-bold uppercase tracking-[0.13em] text-muted-foreground sm:text-[11px]">
            {practice ? 'Practice ticks' : 'Live tick stream'}
          </span>
        </div>

        <div className={cn('grid grid-cols-3 items-center', desktop ? 'w-[min(330px,42%)] gap-3' : 'w-full max-w-[310px] self-center gap-1')} aria-label="Bearish, bullish, and selected digit indicators">
          <SignalCircle desktop={desktop} tone="down" label="BEARISH" icon={<ArrowDownRight className="size-5" strokeWidth={2.5} />} />
          <SignalCircle desktop={desktop} tone="up" label="BULLISH" icon={<ArrowUpRight className="size-5" strokeWidth={2.5} />} />
          <SignalCircle desktop={desktop} tone={direction} label="CURRENT" current>
            {active ? digit : '–'}
          </SignalCircle>
        </div>
      </header>

      <div className={cn('grid w-full grid-cols-10 items-center', desktop ? 'gap-2 px-1' : 'gap-1')} aria-label="Digits zero through nine">
        {Array.from({ length: 10 }, (_, value) => {
          const selected = active && value === digit;
          return (
            <span
              key={value}
              aria-current={selected ? 'true' : undefined}
              className={cn(
                'relative grid justify-self-center place-items-center rounded-full border font-mono font-semibold transition-all duration-200',
                desktop ? 'size-8 text-sm' : 'size-[22px] text-[10px] sm:size-[25px] sm:text-[11px]',
                selected
                  ? cn('binary-digit-pop scale-110 border-transparent shadow-sm ring-2 ring-offset-1 ring-offset-background', currentStyle)
                  : 'border-border bg-muted/50 text-muted-foreground',
              )}
            >
              {selected && <span className="absolute -top-[9px] left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-current shadow-[0_0_0_2px_var(--background)]" />}
              {value}
            </span>
          );
        })}
      </div>

      <footer className={cn('mt-3 flex items-center justify-between gap-2 border-t border-border/70', desktop ? 'pt-3' : 'mt-2 pt-2')}>
        <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">Recent ticks</span>
        <div className="flex min-w-0 items-center justify-end gap-1 overflow-hidden" aria-label="Recent tick digits">
          {ticks.length ? ticks.map((tick, index) => (
            <span
              key={tick.id}
              className={cn(
                'grid shrink-0 place-items-center rounded-full border font-mono font-bold',
                desktop ? 'size-6 text-[11px]' : 'size-[18px] text-[9px] sm:size-5 sm:text-[10px]',
                directionStyles[tick.direction],
                index === ticks.length - 1 && 'binary-digit-pop',
              )}
            >
              {tick.digit}
            </span>
          )) : <span className="text-[10px] text-muted-foreground">Waiting for a quote</span>}
        </div>
      </footer>
    </section>
  );
}

function SignalCircle({
  desktop,
  tone,
  label,
  icon,
  current = false,
  children,
}: {
  desktop: boolean;
  tone: TickDirection;
  label: string;
  icon?: ReactNode;
  current?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1">
      <span
        className={cn(
          'grid shrink-0 place-items-center rounded-full border font-mono font-extrabold shadow-sm',
          desktop ? 'size-10 text-sm' : 'size-8 text-xs sm:size-9',
          tone === 'up' && 'border-success/30 bg-success text-success-foreground',
          tone === 'down' && 'border-destructive/30 bg-destructive text-destructive-foreground',
          tone === 'flat' && 'border-sky-500/30 bg-sky-600 text-white',
          current && 'binary-digit-pop ring-2 ring-offset-2 ring-offset-background',
          current && tone === 'up' && 'ring-success/60',
          current && tone === 'down' && 'ring-destructive/60',
          current && tone === 'flat' && 'ring-sky-500/60',
        )}
      >
        {children ?? icon}
      </span>
      <span className={cn('truncate text-center font-bold tracking-wide text-muted-foreground', desktop ? 'text-[9px]' : 'text-[8px] sm:text-[9px]')}>
        {label}
      </span>
    </div>
  );
}
