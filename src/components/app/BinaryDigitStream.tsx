import { useEffect, useMemo, useRef, useState } from 'react';
import { binaryLastDigit, type BinaryContractType } from '@/lib/trading';
import type { Trade } from '@/lib/store';
import { cn } from '@/lib/utils';

const WINDOW_SIZE = 1000;

export function BinaryDigitStream({
  symbol, price, historyPrices, active, practice, desktop, standalone = false,
  contractType = 'over_under', barrier = 5, trades = [], onSelectDigit,
}: {
  symbol: string;
  price: number;
  historyPrices: number[];
  active: boolean;
  practice: boolean;
  desktop: boolean;
  standalone?: boolean;
  contractType?: BinaryContractType;
  barrier?: number;
  trades?: Trade[];
  onSelectDigit?: (digit: number) => void;
}) {
  const pricesRef = useRef<number[]>([]);
  const symbolRef = useRef(symbol);
  const [sample, setSample] = useState<number[]>([]);
  const currentDigit = binaryLastDigit(price);

  useEffect(() => {
    if (symbolRef.current !== symbol) {
      symbolRef.current = symbol;
      pricesRef.current = [];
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
  const relevantTrade = [...trades]
    .filter((trade) => trade.symbol === symbol && trade.binaryType && trade.binaryType !== 'up_down')
    .sort((a, b) => b.openedAt - a.openedAt)[0];
  const tradeDigit = relevantTrade?.status !== 'active' && relevantTrade?.close !== undefined
    ? binaryLastDigit(relevantTrade.close)
    : currentDigit;
  const outcome = relevantTrade?.status === 'won' || relevantTrade?.status === 'lost' ? relevantTrade.status : null;
  const hasDigitPick = contractType === 'over_under' || contractType === 'matches_differs';

  return (
    <section
      aria-label={`Last digit statistics for latest ${sample.length} ticks on ${symbol}`}
      className={cn(
        'select-none rounded-2xl border border-[#2a2d32] bg-[#101113] text-white shadow-xl',
        standalone ? 'relative mx-auto w-full max-w-[540px] px-3 pb-4 pt-3 sm:px-5' : 'pointer-events-auto absolute bottom-2 left-2 z-20 w-[calc(100%-16px)] px-2 pb-2 pt-2 sm:bottom-3 sm:left-3',
        !standalone && (desktop ? 'w-[calc(100%-24px)] px-4 pb-3 pt-2.5' : ''),
      )}
    >
      <header className={cn('mb-3 flex items-center justify-between gap-2 rounded-md bg-[#367cf5] px-3 py-2', !standalone && 'mb-2 bg-transparent px-1 py-0')}>
        <div className="flex min-w-0 items-center gap-2">
          <span className={cn('size-2 shrink-0 rounded-full', active ? 'animate-pulse bg-emerald-400' : 'bg-white/40')} />
          <span className="truncate text-[10px] font-semibold tracking-wide sm:text-xs">Last digit stats for latest {sample.length} ticks</span>
        </div>
        <span className="shrink-0 text-[9px] text-white/75">{practice ? 'DEMO' : 'LIVE'}</span>
      </header>

      <div className={cn('grid w-full grid-cols-5 gap-x-1 gap-y-2 sm:grid-cols-10', desktop && 'grid-cols-10')} aria-label="Digit frequency percentages">
        {distribution.map((percentage, value) => {
          const tickerSelected = active && value === currentDigit;
          const settledSelected = outcome !== null && value === tradeDigit;
          const selectedContractDigit = hasDigitPick && value === barrier;
          const circumference = 2 * Math.PI * 24;
          const dash = circumference * Math.min(100, percentage) / 100;
          return (
            <button
              key={value}
              type="button"
              onClick={() => onSelectDigit?.(value)}
              disabled={!onSelectDigit}
              aria-current={tickerSelected ? 'true' : undefined}
              aria-label={`Digit ${value}, ${sample.length ? `${percentage.toFixed(1)} percent` : 'collecting data'}${tickerSelected ? ', current ticker digit' : ''}${settledSelected ? `, trade ${outcome}` : ''}${selectedContractDigit ? ', selected contract digit' : ''}`}
              className={cn(
                'group relative flex min-w-0 flex-col items-center gap-1.5 rounded-xl px-0.5 pb-1 pt-1 transition-colors',
                onSelectDigit && 'hover:bg-white/5',
                tickerSelected && outcome === null && 'text-cyan-200',
                settledSelected && outcome === 'won' && 'text-emerald-300',
                settledSelected && outcome === 'lost' && 'text-rose-300',
              )}
            >
              <span className={cn(
                'relative grid size-[56px] place-items-center rounded-full sm:size-[58px]',
                tickerSelected && outcome === null && 'ring-1 ring-white/10',
                selectedContractDigit && 'outline outline-1 outline-dashed outline-sky-400/80 outline-offset-1',
                settledSelected && outcome === 'won' && 'digit-result-win',
                settledSelected && outcome === 'lost' && 'digit-result-loss',
              )}>
                <svg className="absolute inset-0 size-full -rotate-90" viewBox="0 0 56 56" aria-hidden="true">
                  <circle cx="28" cy="28" r="24" fill="none" stroke="#282b30" strokeWidth="5" />
                  <circle cx="28" cy="28" r="24" fill="none" stroke={settledSelected ? outcome === 'won' ? '#26c281' : '#ed485b' : tickerSelected ? '#58a8ff' : percentage >= maximum && sample.length ? '#36bfc0' : '#4a4d53'} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${dash} ${circumference - dash}`} className="transition-all duration-300" />
                </svg>
                <span className="relative z-10 text-center leading-tight">
                  <span className="block font-mono text-[16px] font-bold">{value}</span>
                  <span className="block font-mono text-[9px] tabular-nums text-white/75">{sample.length ? `${percentage.toFixed(1)}%` : '--'}</span>
                </span>
              </span>
              {tickerSelected && outcome === null && <span aria-hidden="true" className="absolute -bottom-0.5 left-1/2 -translate-x-1/2 text-[11px] font-black text-cyan-300">?</span>}
              {settledSelected && <span className={cn('text-[9px] font-bold uppercase', outcome === 'won' ? 'text-emerald-300' : 'text-rose-300')}>{outcome}</span>}
            </button>
          );
        })}
      </div>
      {standalone && <p className="mt-3 text-center text-[10px] text-white/55">{hasDigitPick ? `Tap a digit to select ${contractType === 'matches_differs' ? 'match' : 'over/under'} barrier ${barrier}.` : 'The marker follows the current market tick.'}</p>}
    </section>
  );
}
