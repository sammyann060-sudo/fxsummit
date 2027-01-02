import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { binaryLastDigit, type BinaryContractType } from '@/lib/trading';
import type { Trade } from '@/lib/store';
import { cn } from '@/lib/utils';

const WINDOW_SIZE = 1000;
type TickDirection = 'up' | 'down' | 'flat';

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
  const directionSymbolRef = useRef(symbol);
  const previousTickPrice = useRef<number | null>(null);
  const [sample, setSample] = useState<number[]>([]);
  const [direction, setDirection] = useState<TickDirection>('flat');
  const [digitTrail, setDigitTrail] = useState<{ tradeId: string; digits: number[] } | null>(null);
  const [resultFlashTradeId, setResultFlashTradeId] = useState<string | null>(null);
  const lastTrailPrice = useRef<number | null>(null);
  const currentDigit = binaryLastDigit(price);

  useEffect(() => {
    if (directionSymbolRef.current !== symbol) {
      directionSymbolRef.current = symbol;
      previousTickPrice.current = null;
      setDirection('flat');
    }
    if (!active || !Number.isFinite(price) || price <= 0) {
      previousTickPrice.current = null;
      return;
    }
    const previous = previousTickPrice.current;
    if (previous !== price) {
      setDirection(previous === null ? 'flat' : price > previous ? 'up' : 'down');
      previousTickPrice.current = price;
    }
  }, [active, price, symbol]);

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
  const activeDigitTrade = [...trades]
    .filter((trade) => trade.symbol === symbol && trade.status === 'active' && trade.binaryType && trade.binaryType !== 'up_down')
    .sort((a, b) => b.openedAt - a.openedAt)[0];
  useEffect(() => {
    if (!activeDigitTrade) { setDigitTrail(null); lastTrailPrice.current = null; return; }
    const initialDigit = binaryLastDigit(activeDigitTrade.entry);
    setDigitTrail((previous) => previous?.tradeId === activeDigitTrade.id ? previous : { tradeId: activeDigitTrade.id, digits: [initialDigit] });
    if (lastTrailPrice.current !== price && Number.isFinite(price) && price > 0) {
      lastTrailPrice.current = price;
      setDigitTrail((previous) => {
        const digits = previous?.tradeId === activeDigitTrade.id ? previous.digits : [initialDigit];
        const next = [...digits, currentDigit].slice(-12);
        return { tradeId: activeDigitTrade.id, digits: next };
      });
    }
  }, [activeDigitTrade?.id, activeDigitTrade?.entry, price, currentDigit]);
  useEffect(() => {
    if (relevantTrade?.status !== 'won' && relevantTrade?.status !== 'lost') return;
    setResultFlashTradeId(relevantTrade.id);
    const timer = setTimeout(() => setResultFlashTradeId((id) => id === relevantTrade.id ? null : id), 1800);
    return () => clearTimeout(timer);
  }, [relevantTrade?.id, relevantTrade?.status]);
  const tradeDigit = relevantTrade?.status !== 'active' && relevantTrade?.close !== undefined
    ? binaryLastDigit(relevantTrade.close)
    : currentDigit;
  const outcome = relevantTrade?.id === resultFlashTradeId && (relevantTrade.status === 'won' || relevantTrade.status === 'lost') ? relevantTrade.status : null;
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

      <div className={cn('mb-3 grid grid-cols-3 items-center', desktop ? 'mx-auto w-[min(330px,42%)] gap-3' : 'mx-auto w-full max-w-[310px] gap-1')} aria-label="Bearish, bullish, and current tick indicators">
        <SignalCircle desktop={desktop} tone="down" label="BEARISH" icon={<ArrowDownRight className="size-5" strokeWidth={2.5} />} />
        <SignalCircle desktop={desktop} tone="up" label="BULLISH" icon={<ArrowUpRight className="size-5" strokeWidth={2.5} />} />
        <SignalCircle desktop={desktop} tone={direction} label="CURRENT" current>{active ? currentDigit : '–'}</SignalCircle>
      </div>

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
                tickerSelected && 'text-orange-200',
                settledSelected && outcome === 'won' && 'text-blue-300',
                settledSelected && outcome === 'lost' && 'text-rose-300',
              )}
            >
              <span className={cn(
                'relative grid size-[56px] place-items-center rounded-full sm:size-[58px]',
                tickerSelected && 'outline outline-2 outline-orange-400 outline-offset-2 shadow-[0_0_18px_rgba(251,146,60,.6)]',
                selectedContractDigit && 'outline outline-1 outline-dashed outline-sky-400/80 outline-offset-1',
                settledSelected && outcome === 'won' && 'digit-result-win',
                settledSelected && outcome === 'lost' && 'digit-result-loss',
              )}>
                <svg className="absolute inset-0 size-full -rotate-90" viewBox="0 0 56 56" aria-hidden="true">
                  <circle cx="28" cy="28" r="24" fill="none" stroke="#282b30" strokeWidth="5" />
                  <circle cx="28" cy="28" r="24" fill="none" stroke={settledSelected && outcome ? outcome === 'won' ? '#3b82f6' : '#ed485b' : tickerSelected ? '#fb923c' : percentage >= maximum && sample.length ? '#36bfc0' : '#4a4d53'} strokeWidth="5" strokeLinecap="round" strokeDasharray={`${dash} ${circumference - dash}`} className="transition-all duration-300" />
                </svg>
                <span className="relative z-10 text-center leading-tight">
                  <span className="block font-mono text-[16px] font-bold">{value}</span>
                  <span className="block font-mono text-[9px] tabular-nums text-white/75">{sample.length ? `${percentage.toFixed(1)}%` : '--'}</span>
                </span>
              </span>
              {tickerSelected && <span aria-hidden="true" className="absolute -top-2 left-1/2 -translate-x-1/2 text-[12px] font-black leading-none text-orange-400">▼</span>}
              {settledSelected && <span className={cn('text-[9px] font-bold uppercase', outcome === 'won' ? 'text-blue-300' : 'text-rose-300')}>{outcome}</span>}
            </button>
          );
        })}
      </div>
      {standalone && activeDigitTrade && <div className="mt-3 rounded-xl border border-orange-400/30 bg-[#17191d] px-3 py-2.5"><div className="flex items-center justify-between gap-2"><span className="text-[9px] font-bold tracking-wider text-orange-300">LIVE CONTRACT TICKS</span><span className="text-[9px] text-white/55">{activeDigitTrade.binaryDurationValue ?? 1} {activeDigitTrade.binaryDurationUnit === 't' ? 'tick expiry' : 'minute expiry'}</span></div><div className="mt-2 flex flex-wrap items-center gap-1.5">{digitTrail?.digits.map((digit, index) => <span key={`${activeDigitTrade.id}-${index}`} className={cn('grid size-7 place-items-center rounded-full border font-mono text-xs font-bold', index === (digitTrail?.digits.length ?? 0) - 1 ? 'border-orange-400 bg-orange-400/15 text-orange-300 shadow-[0_0_10px_rgba(251,146,60,.35)]' : 'border-white/10 bg-white/5 text-white/75')}>{digit}</span>)}</div><p className="mt-1.5 text-[9px] text-white/50">Orange tracks the latest digit; the contract result briefly flashes on its final digit at settlement.</p></div>}
      {standalone && <p className="mt-3 text-center text-[10px] text-white/55">{hasDigitPick ? `Tap a digit to select ${contractType === 'matches_differs' ? 'match' : 'over/under'} barrier ${barrier}.` : 'The marker follows the current market tick.'}</p>}
    </section>
  );
}

function SignalCircle({ desktop, tone, label, icon, current = false, children }: { desktop: boolean; tone: TickDirection; label: string; icon?: ReactNode; current?: boolean; children?: ReactNode }) {
  return <div className="flex min-w-0 flex-col items-center gap-1">
    <span className={cn(
      'grid shrink-0 place-items-center rounded-full border font-mono font-extrabold shadow-sm',
      desktop ? 'size-10 text-sm' : 'size-8 text-xs sm:size-9',
      tone === 'up' && 'border-emerald-400/30 bg-emerald-500 text-white',
      tone === 'down' && 'border-rose-400/30 bg-rose-500 text-white',
      tone === 'flat' && 'border-sky-400/30 bg-sky-600 text-white',
      current && 'binary-digit-pop ring-2 ring-offset-2 ring-offset-[#101113]',
      current && tone === 'up' && 'ring-emerald-400/60',
      current && tone === 'down' && 'ring-rose-400/60',
      current && tone === 'flat' && 'ring-sky-400/60',
    )}>{children ?? icon}</span>
    <span className={cn('truncate text-center font-bold tracking-wide text-white/65', desktop ? 'text-[9px]' : 'text-[8px] sm:text-[9px]')}>{label}</span>
  </div>;
}
