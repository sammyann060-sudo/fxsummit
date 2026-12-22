import { useEffect, useMemo, useRef, useState } from 'react';
import { binaryLastDigit } from '@/lib/trading';
import { cn } from '@/lib/utils';

const WINDOW_SIZE = 100;

export function BinaryDigitStream({
  symbol,
  price,
  historyPrices,
  active,
  practice,
  desktop,
}: {
  symbol: string;
  price: number;
  historyPrices: number[];
  active: boolean;
  practice: boolean;
  desktop: boolean;
}) {
  const pricesRef = useRef<number[]>([]);
  const symbolRef = useRef(symbol);
  const [sample, setSample] = useState<number[]>([]);
  const digit = binaryLastDigit(price);

  useEffect(() => {
    if (symbolRef.current !== symbol) {
      symbolRef.current = symbol;
      pricesRef.current = [];
      setSample([]);
    }
    const initial = historyPrices.filter((item) => Number.isFinite(item) && item > 0).slice(-WINDOW_SIZE);
    pricesRef.current = initial;
    setSample(initial);
  }, [historyPrices, symbol]);

  useEffect(() => {
    if (!active || !Number.isFinite(price) || price <= 0) return;
    const current = pricesRef.current;
    if (current[current.length - 1] === price) return;
    const next = [...current.slice(-(WINDOW_SIZE - 1)), price];
    pricesRef.current = next;
    setSample(next);
  }, [active, price, symbol]);

  const distribution = useMemo(() => {
    const counts = Array<number>(10).fill(0);
    sample.forEach((item) => { counts[binaryLastDigit(item)] += 1; });
    return counts.map((count) => sample.length ? (count / sample.length) * 100 : 0);
  }, [sample]);
  const maximum = Math.max(...distribution);
  const minimum = sample.length ? Math.min(...distribution) : 0;

  return (
    <section
      aria-label={`Binary digit distribution. Current digit ${active ? digit : 'unavailable'}. ${sample.length} observed ticks.`}
      className={cn(
        'pointer-events-none absolute bottom-2 left-2 z-20 select-none rounded-2xl border border-border/80 bg-background/95 shadow-lg backdrop-blur-md sm:bottom-3 sm:left-3',
        desktop ? 'w-[calc(100%-24px)] px-4 pb-3 pt-2.5' : 'w-[calc(100%-16px)] px-2 pb-2 pt-2',
      )}
    >
      <header className="mb-2 flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('size-1.5 shrink-0 rounded-full', active ? 'animate-pulse bg-success' : 'bg-muted-foreground/50')} />
          <span className="truncate text-[9px] font-bold uppercase tracking-[0.13em] text-muted-foreground sm:text-[10px]">
            {practice ? 'Practice digit distribution' : 'Live digit distribution'}
          </span>
        </div>
        <span className="shrink-0 text-[9px] font-medium text-muted-foreground sm:text-[10px]">
          {sample.length}/{WINDOW_SIZE} ticks
        </span>
      </header>

      <div className="grid w-full grid-cols-10 items-start" aria-label="Digit frequency percentages">
        {distribution.map((percentage, value) => {
          const selected = active && value === digit;
          const high = sample.length > 0 && percentage === maximum && maximum > 10;
          const low = sample.length > 0 && percentage === minimum && minimum < 10;
          return (
            <div key={value} className="flex min-w-0 flex-col items-center gap-1">
              <span
                aria-current={selected ? 'true' : undefined}
                aria-label={`${value}, ${sample.length ? `${percentage.toFixed(1)} percent` : 'collecting data'}${selected ? ', current digit' : ''}`}
                className={cn(
                  'relative grid shrink-0 place-items-center rounded-full border font-mono font-bold transition-all duration-200',
                  desktop ? 'size-9 text-xs' : 'size-[22px] text-[9px] sm:size-[25px] sm:text-[10px]',
                  high && 'border-success/30 bg-success-soft text-success',
                  low && 'border-destructive/30 bg-destructive/10 text-destructive',
                  !high && !low && 'border-border bg-muted/50 text-foreground',
                  selected && 'binary-digit-pop border-amber-500 bg-amber-500/15 text-amber-700 shadow-[0_0_0_2px_rgba(245,158,11,0.24)] ring-2 ring-amber-500 ring-offset-1 ring-offset-background dark:text-amber-300',
                )}
              >
                {value}
              </span>
              <span className={cn('font-mono tabular-nums leading-none', desktop ? 'text-[10px]' : 'text-[8px] sm:text-[9px]', high && 'font-semibold text-success', low && 'font-semibold text-destructive', !high && !low && 'text-muted-foreground')}>
                {sample.length ? `${percentage.toFixed(1)}%` : '—'}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
