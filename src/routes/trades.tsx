import { createFileRoute } from "@tanstack/react-router";
import { ArrowDownToLine, ArrowUpRight, Check, Clock3, FileText, X } from "lucide-react";
import { format } from "date-fns";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/app/PageHeader";
import { SymbolIcon } from "@/components/app/icons";
import { pageHead } from "@/components/app/meta";
import { useStore, useTick, type Trade } from "@/lib/store";
import { getPrice, hasFreshMarketQuote } from "@/lib/feed";
import { fmtPrice } from "@/lib/format";
import { binaryLastDigit, formatDuration } from "@/lib/trading";
import { cn } from "@/lib/utils";
import { positionPnl } from "@/lib/position-trading";
import { toast } from "sonner";

export const Route = createFileRoute("/trades")({
  head: () => pageHead("Trades", "Review your demo and live trade activity."),
  component: TradesPage,
});

type Tab = 'summary' | 'transactions' | 'journal';

function TradesPage() {
  useTick();
  const { realTrades, accountMode, state, closePosition, setRobot } = useStore();
  const [tab, setTab] = useState<Tab>('transactions');
  const [selected, setSelected] = useState<Trade | null>(null);
  const [resetAt, setResetAt] = useState(0);
  const [showRobotControls, setShowRobotControls] = useState(false);
  useEffect(() => {
    if (window.sessionStorage.getItem('trades-show-robot-controls') === '1') {
      setShowRobotControls(true);
      window.sessionStorage.removeItem('trades-show-robot-controls');
    }
  }, []);
  const allTrades = useMemo(() => [...(accountMode === 'real' ? realTrades : state.trades)].filter((trade) => trade.status === 'active' || trade.openedAt >= resetAt).sort((a, b) => b.openedAt - a.openedAt), [accountMode, realTrades, resetAt, state.trades]);
  const closed = allTrades.filter((trade) => trade.status !== 'active');
  const totalStake = allTrades.reduce((sum, trade) => sum + (trade.positionMode ? trade.margin ?? trade.stake : trade.stake), 0);
  const totalPayout = closed.reduce((sum, trade) => sum + (trade.payout ?? 0), 0);
  const profitLoss = closed.reduce((sum, trade) => sum + (trade.payout ?? 0) - (trade.positionMode ? trade.margin ?? trade.stake : trade.stake), 0)
    + allTrades.filter((trade) => trade.positionMode && trade.status === 'active' && (!trade.real || hasFreshMarketQuote(trade.symbol))).reduce((sum, trade) => sum + positionPnl(trade.symbol, trade.direction, trade.lots ?? 0, trade.entry, getPrice(trade.symbol)), 0);

  const download = () => {
    if (!allTrades.length) { toast.message('There are no transactions to download'); return; }
    const columns = ['Opened at', 'Market', 'Type', 'Direction', 'Entry', 'Exit', 'Size', 'Size unit', 'Result', 'Payout', 'Profit or loss', 'Account'];
    const rows = allTrades.map((trade) => {
      const size = trade.positionMode ? trade.lots ?? 0 : trade.stake;
      const pnl = trade.status === 'active' ? '' : ((trade.payout ?? 0) - (trade.positionMode ? trade.margin ?? trade.stake : trade.stake)).toFixed(2);
      return [new Date(trade.openedAt).toISOString(), trade.symbol, trade.binaryType ?? (trade.positionMode ? 'market position' : 'timed trade'), trade.direction, trade.entry, trade.close ?? '', size, trade.positionMode ? 'lots' : 'USDT stake', trade.status, trade.payout ?? '', pnl, trade.account];
    });
    const csv = [columns, ...rows].map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `trades-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const closeSelected = async () => {
    if (!selected || selected.status !== 'active' || !selected.positionMode) return;
    const error = await closePosition(selected.id);
    if (error) toast.error(error);
    else setSelected(null);
  };

  return <div className="min-h-full pb-52">
    <PageHeader title="Trades" />
    <div className="mx-auto max-w-6xl px-4 pt-5 sm:px-6 lg:px-8">
      <div className="flex items-center justify-between gap-3 border-b border-border">
        <div className="flex min-w-0 gap-5 overflow-x-auto" role="tablist" aria-label="Trade views">
          {(['summary', 'transactions', 'journal'] as const).map((item) => <button key={item} role="tab" aria-selected={tab === item} onClick={() => setTab(item)} className={cn('whitespace-nowrap border-b-2 px-1 pb-3 text-sm font-semibold capitalize transition-colors', tab === item ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>{item}</button>)}
        </div>
        <span className="hidden pb-3 text-xs text-muted-foreground sm:block">{accountMode === 'real' ? 'Live account' : 'Demo account'}</span>
      </div>

      <div className="flex gap-2 border-b border-border py-3">
        <button onClick={download} className="inline-flex h-9 items-center gap-2 rounded-md border border-primary/50 px-3 text-xs font-semibold text-primary hover:bg-primary/5"><ArrowDownToLine className="size-4"/>Download</button>
        <button onClick={() => allTrades[0] ? setSelected(allTrades[0]) : toast.message('No transaction details yet')} className="inline-flex h-9 items-center gap-2 rounded-md border border-primary/50 px-3 text-xs font-semibold text-primary hover:bg-primary/5"><FileText className="size-4"/>View detail</button>
        <button onClick={() => setResetAt(Date.now())} className="ml-auto inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-xs font-semibold text-muted-foreground hover:bg-muted">Reset</button>
      </div>

      {tab === 'transactions' && <TransactionTable trades={allTrades} onSelect={setSelected} />}
      {tab === 'summary' && <section className="mt-5"><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-bold">Recent activity</h2><span className="text-xs text-muted-foreground">{allTrades.length} transactions</span></div><TransactionTable trades={allTrades.slice(0, 8)} onSelect={setSelected} /></section>}
      {tab === 'journal' && <Journal trades={allTrades} onSelect={setSelected} />}
    </div>
    <Summary trades={allTrades} totalStake={totalStake} totalPayout={totalPayout} profitLoss={profitLoss} showRobotControls={showRobotControls} robotRunning={state.robot.running} robotPaused={state.robot.paused} onRun={() => setRobot({ running: true, paused: false })} onPause={() => setRobot({ paused: true })} onStop={() => setRobot({ running: false, paused: false })} />
    {selected && <TradeDetails trade={selected} onClose={() => setSelected(null)} onClosePosition={() => void closeSelected()} />}
  </div>;
}

function Summary({ trades, totalStake, totalPayout, profitLoss, showRobotControls, robotRunning, robotPaused, onRun, onPause, onStop }: { trades: Trade[]; totalStake: number; totalPayout: number; profitLoss: number; showRobotControls: boolean; robotRunning: boolean; robotPaused: boolean; onRun: () => void; onPause: () => void; onStop: () => void }) {
  const won = trades.filter((trade) => trade.status === 'won').length;
  const lost = trades.filter((trade) => trade.status === 'lost').length;
  const unit = trades.some((trade) => trade.account === 'USDT') ? 'USDT' : 'USD';
  const stats = [
    ['Total stake', `${totalStake.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unit}`],
    ['Total payout', `${totalPayout.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unit}`],
    ['No. of runs', String(trades.length)],
    ['Contracts lost', String(lost)],
    ['Contracts won', String(won)],
    ['Total profit/loss', `${profitLoss >= 0 ? '+' : ''}${profitLoss.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unit}`],
  ];
  return <section className="fixed inset-x-0 bottom-[51px] z-40 border-t border-border bg-muted/90 px-4 pb-3 pt-3 shadow-[0_-8px_28px_rgba(15,23,42,.09)] backdrop-blur sm:bottom-0 sm:pb-[max(16px,env(safe-area-inset-bottom))] sm:pt-4 sm:px-6">
    {showRobotControls && <div className="mx-auto mb-3 grid max-w-6xl grid-cols-3 gap-2 sm:hidden">
      <button onClick={onRun} className="h-10 rounded-lg bg-primary text-xs font-bold text-primary-foreground">Run</button>
      <button onClick={onPause} disabled={!robotRunning || robotPaused} className="h-10 rounded-lg border border-border text-xs font-bold disabled:opacity-40">Pause</button>
      <button onClick={onStop} disabled={!robotRunning} className="h-10 rounded-lg bg-destructive text-xs font-bold text-destructive-foreground disabled:opacity-40">Stop</button>
    </div>}
    <div className="mx-auto grid max-w-6xl grid-cols-3 gap-x-3 gap-y-5">
    {stats.map(([label, value], index) => <div key={label} className={cn(index === 5 && (profitLoss >= 0 ? 'text-success' : 'text-destructive'))}><div className="text-[11px] font-semibold text-muted-foreground">{label}</div><div className="mt-1 text-sm font-bold tabular-nums sm:text-base">{value}</div></div>)}
    </div>
  </section>;
}

function TransactionTable({ trades, onSelect }: { trades: Trade[]; onSelect: (trade: Trade) => void }) {
  if (!trades.length) return <div className="grid min-h-56 place-items-center text-sm text-muted-foreground">No transactions yet.</div>;
  return <div className="overflow-hidden bg-card">
    <div className="grid grid-cols-[.85fr_1fr_1.15fr] gap-2 border-b border-border px-3 py-3 text-[10px] font-bold text-muted-foreground sm:px-5 sm:text-xs">
      <span>Type</span><span>Entry/Exit spot</span><span className="text-right">Buy price and P/L</span>
    </div>
    {trades.map((trade) => <TransactionRow key={trade.id} trade={trade} onSelect={() => onSelect(trade)} />)}
  </div>;
}

function TransactionRow({ trade, onSelect }: { trade: Trade; onSelect: () => void }) {
  const price = !trade.real || hasFreshMarketQuote(trade.symbol) ? getPrice(trade.symbol) : undefined;
  const stake = trade.positionMode ? trade.margin ?? trade.stake : trade.stake;
  const pnl = trade.status === 'active'
    ? trade.positionMode && price !== undefined ? positionPnl(trade.symbol, trade.direction, trade.lots ?? 0, trade.entry, price) : undefined
    : (trade.payout ?? 0) - stake;
  const sizeLabel = trade.positionMode ? `${trade.lots?.toFixed(2) ?? '0.00'} lots` : `${trade.stake.toFixed(2)} USDT`;
  return <button onClick={onSelect} className="grid min-h-[62px] w-full grid-cols-[.85fr_1fr_1.15fr] items-center gap-2 border-b border-border/70 px-3 py-2.5 text-left transition-colors last:border-b-0 hover:bg-muted/20 sm:px-5">
    <span className="flex min-w-0 items-center gap-1.5"><SymbolIcon symbol={trade.symbol} className="size-7 shrink-0 text-[9px]"/><span className="min-w-0"><b className="block truncate text-[11px] sm:text-xs">{trade.symbol}</b><span className={cn('mt-1 inline-flex rounded px-1.5 py-0.5 text-[8px] font-bold', trade.direction === 'buy' ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive')}>{trade.binaryType ? binaryLabel(trade) : trade.direction.toUpperCase()}</span></span></span>
    <span className="min-w-0 font-mono text-[10px] tabular-nums sm:text-xs"><span className="block truncate text-foreground">{fmtPrice(trade.symbol, trade.entry)}</span><span className="mt-1 block truncate text-muted-foreground">{trade.close === undefined ? trade.status === 'active' ? 'Open' : '—' : fmtPrice(trade.symbol, trade.close)}</span></span>
    <span className="text-right tabular-nums"><b className="block truncate text-[11px] sm:text-xs">{sizeLabel}</b><span className={cn('mt-1 block text-[10px] font-semibold sm:text-xs', pnl === undefined ? 'text-muted-foreground' : pnl > 0 ? 'text-success' : pnl < 0 ? 'text-destructive' : 'text-muted-foreground')}>{pnl === undefined ? trade.status === 'active' ? 'Open' : '—' : `${pnl > 0 ? '+' : ''}${pnl.toFixed(2)} ${trade.account}`}</span><span className="mt-0.5 block text-[9px] text-muted-foreground">{format(trade.openedAt, 'MMM d, HH:mm')}{trade.byRobot ? ' · Robot' : ''}</span></span>
  </button>;
}

function Journal({ trades, onSelect }: { trades: Trade[]; onSelect: (trade: Trade) => void }) {
  const groups = new Map<string, Trade[]>();
  for (const trade of trades) {
    const day = format(trade.openedAt, 'EEEE, MMM d');
    groups.set(day, [...(groups.get(day) ?? []), trade]);
  }
  if (!trades.length) return <div className="grid min-h-56 place-items-center text-sm text-muted-foreground">Your journal is empty.</div>;
  return <div className="mt-5 space-y-5">{[...groups].map(([day, entries]) => <section key={day}><h2 className="mb-2 text-xs font-bold text-muted-foreground">{day}</h2><TransactionTable trades={entries} onSelect={onSelect}/></section>)}</div>;
}

function TradeDetails({ trade, onClose, onClosePosition }: { trade: Trade; onClose: () => void; onClosePosition: () => void }) {
  const stake = trade.positionMode ? trade.margin ?? trade.stake : trade.stake;
  const pnl = trade.status === 'active' ? undefined : (trade.payout ?? 0) - stake;
  const details: [string, string][] = [
    ['Market', trade.symbol], ['Contract', binaryLabel(trade)], ['Direction', trade.direction.toUpperCase()], ['Entry spot', fmtPrice(trade.symbol, trade.entry)], ['Exit spot', trade.close === undefined ? 'Still open' : fmtPrice(trade.symbol, trade.close)],
    [trade.positionMode ? 'Lot size' : 'Stake', trade.positionMode ? `${trade.lots?.toFixed(2) ?? '0.00'} lots` : `${trade.stake.toFixed(2)} ${trade.account}`], ['Margin', trade.positionMode ? `${stake.toFixed(2)} USDT` : '—'], ['Payout', trade.payout === undefined ? 'Pending' : `${trade.payout.toFixed(2)} ${trade.account}`], ['Profit / loss', pnl === undefined ? 'Pending' : `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)} ${trade.account}`], ['Opened', format(trade.openedAt, 'MMM d, yyyy HH:mm:ss')], ['Status', trade.status], ['Source', trade.byRobot ? 'Robot' : trade.real ? 'Live account' : 'Demo account'],
  ];
  return <div className="fixed inset-0 z-[100] grid place-items-center bg-black/45 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section role="dialog" aria-modal="true" aria-label="Transaction details" className="w-full max-w-lg rounded-2xl border border-border bg-card p-4 shadow-2xl sm:p-5"><header className="flex items-start justify-between gap-4 border-b border-border pb-3"><div className="flex items-center gap-3"><SymbolIcon symbol={trade.symbol} className="size-10 text-xs"/><div><h2 className="font-bold">{trade.symbol} transaction</h2><p className="mt-0.5 text-xs text-muted-foreground">{format(trade.openedAt, 'MMM d, yyyy · HH:mm:ss')}</p></div></div><button onClick={onClose} aria-label="Close details" className="grid size-8 place-items-center rounded-full hover:bg-muted"><X className="size-4"/></button></header><div className="grid grid-cols-2 gap-x-4 gap-y-4 py-4">{details.map(([label, value]) => <div key={label}><div className="text-[10px] font-medium text-muted-foreground">{label}</div><div className="mt-1 break-words text-sm font-semibold tabular-nums">{value}</div></div>)}</div>{trade.positionMode && trade.status === 'active' && <button onClick={onClosePosition} className="h-10 w-full rounded-lg bg-primary text-sm font-bold text-primary-foreground">Close position</button>}</section></div>;
}

function StatusBadge({ status }: { status: Trade['status'] }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-1 text-[9px] font-bold capitalize', status === 'active' ? 'bg-primary/10 text-primary' : status === 'won' ? 'bg-success/10 text-success' : status === 'lost' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground')}>
    {status === 'active' ? <Clock3 className="size-3"/> : status === 'won' ? <Check className="size-3"/> : status === 'lost' ? <ArrowDownToLine className="size-3"/> : <ArrowUpRight className="size-3"/>}{status}
  </span>;
}

function binaryLabel(trade: Trade) {
  if (trade.binaryType === 'even_odd') return trade.direction === 'buy' ? 'Even' : 'Odd';
  if (trade.binaryType === 'over_under') return `${trade.direction === 'buy' ? 'Over' : 'Under'} ${trade.barrier ?? 5}`;
  if (trade.binaryType === 'matches_differs') return `${trade.direction === 'buy' ? 'Match' : 'Differ'} ${trade.barrier ?? 5}`;
  return trade.binaryType ? trade.direction === 'buy' ? 'Rise' : 'Fall' : trade.positionMode ? 'Market position' : 'Timed trade';
}
