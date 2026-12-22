import { useEffect, useRef, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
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
}: {
  symbol: string;
  price: number;
  active: boolean;
  practice: boolean;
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

  const DirectionIcon = direction === 'up' ? ArrowUpRight : direction === 'down' ? ArrowDownRight : Minus;
  const directionLabel = direction === 'up' ? 'BULLISH' : direction === 'down' ? 'BEARISH' : 'FLAT';

  return (
    <section
      aria-label={`Binary tick digits. Current last digit ${digit}. ${directionLabel.toLowerCase()} tick.`}
      className="pointer-events-none absolute bottom-2 left-2 z-20 w-[min(340px,calc(100%-16px))] select-none rounded-xl border border-border/80 bg-background/90 p-2.5 shadow-lg backdrop-blur-md sm:bottom-3 sm:left-3 sm:p-3"
    >
      <header className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('size-1.5 shrink-0 rounded-full', active ? 'animate-pulse bg-success' : 'bg-muted-foreground/50')} />
          <span className="truncate text-[10px] font-bold uppercase tracking-[0.13em] text-muted-foreground sm:text-[11px]">
            {practice ? 'Practice ticks' : 'Live tick stream'}
          </span>
        </div>
        <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-bold tracking-wide sm:text-[10px]', directionStyles[direction])}>
          <DirectionIcon className="size-3" strokeWidth={2.5} />
          {active ? directionLabel : 'WAITING'}
        </span>
      </header>

      <div className="flex items-center justify-between gap-1" aria-label="Digits zero through nine">
        {Array.from({ length: 10 }, (_, value) => {
          const selected = active && value === digit;
          return (
            <span
              key={value}
              aria-current={selected ? 'true' : undefined}
              className={cn(
                'grid size-[22px] shrink-0 place-items-center rounded-full border font-mono text-[10px] font-semibold transition-all duration-200 sm:size-[25px] sm:text-[11px]',
                selected
                  ? cn('binary-digit-pop scale-110 border-transparent shadow-sm ring-2 ring-offset-1 ring-offset-background', direction === 'up' ? 'bg-success text-success-foreground ring-success/60' : direction === 'down' ? 'bg-destructive text-destructive-foreground ring-destructive/60' : 'bg-sky-600 text-white ring-sky-500/60')
                  : 'border-border bg-muted/50 text-muted-foreground',
              )}
            >
              {value}
            </span>
          );
        })}
      </div>

      <footer className="mt-2 flex items-center gap-2 border-t border-border/70 pt-2">
        <span className="shrink-0 text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">Recent</span>
        <div className="flex min-w-0 flex-1 items-center justify-end gap-1 overflow-hidden" aria-label="Recent tick digits">
          {ticks.length ? ticks.map((tick, index) => (
            <span
              key={tick.id}
              className={cn(
                'grid size-[18px] shrink-0 place-items-center rounded-full border font-mono text-[9px] font-bold sm:size-5 sm:text-[10px]',
                directionStyles[tick.direction],
                index === ticks.length - 1 && 'binary-digit-pop',
              )}
            >
              {tick.digit}
            </span>
          )) : <span className="text-[10px] text-muted-foreground">Waiting for the next quote</span>}
        </div>
      </footer>
    </section>
  );
}
