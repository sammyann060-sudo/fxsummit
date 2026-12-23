import { createFileRoute } from "@tanstack/react-router";
import { History } from "lucide-react";
import { format } from "date-fns";
import { PageHeader } from "@/components/app/PageHeader";
import { SymbolIcon, TradesIcon } from "@/components/app/icons";
import { pageHead } from "@/components/app/meta";
import { useStore, useTick, type Trade } from "@/lib/store";
import { getPrice, hasFreshMarketQuote } from "@/lib/feed";
import { fmtPrice } from "@/lib/format";
import { binaryLastDigit, formatDuration } from "@/lib/trading";
import { cn } from "@/lib/utils";
import { getSymbol } from "@/lib/symbols";
import { toast } from "sonner";
import { positionPnl } from "@/lib/position-trading";

export const Route = createFileRoute("/trades")({
  head: () => pageHead("Trades", "Review your demo and live trade activity."),
  component: TradesPage,
});

function TradesPage() {
  useTick();
  const { realTrades, accountMode, state } = useStore();
  const allTrades = [...(accountMode === 'real' ? realTrades : state.trades)].sort((a, b) => b.openedAt - a.openedAt);
  const active = allTrades.filter((t) => t.status === "active");
  const history = allTrades.filter((t) => t.status !== "active");
  return (
    <div>
      <PageHeader title="Trades" />
      <section className="px-[20px] pt-[32px]">
        <h2 className="border-b border-border pb-[6px] text-[16.5px] font-bold leading-[22px]">Active Trades</h2>
        {active.length === 0 ? (
          <Empty className="pb-[29px] pt-[28px]" icon={<TradesIcon className="h-[28px] w-[33px] opacity-35" />} text="No active trades at the moment" />
        ) : (
          <div className="space-y-[7px] py-[12px]">
            {active.map((t) => (
              <ActiveRow key={t.id} t={t} />
            ))}
          </div>
        )}
      </section>
      <section className="px-[20px]">
        <h2 className="border-b border-border pb-[6px] text-[16.5px] font-bold leading-[22px]">History</h2>
        {history.length === 0 ? (
          <Empty className="pt-[87px]" icon={<History className="size-[29px] opacity-35" strokeWidth={2.4} />} text="No trade history available" />
        ) : (
          <div className="space-y-[7px] py-[12px]">
            {history.map((t) => (
              <HistoryRow key={t.id} t={t} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function Empty({ icon, text, className }: { icon: React.ReactNode; text: string; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center gap-[8px] text-[14.5px] leading-[20px] text-muted-foreground", className)}>
      {icon}
      {text}
    </div>
  );
}

function DirTag({ d, label }: { d: Trade["direction"]; label?: string }) {
  return (
    <span className={cn("rounded-[5px] px-[6px] py-px text-[10px] font-bold text-trade-foreground", d === "buy" ? "bg-buy" : "bg-sell")}>
      {label ?? d.toUpperCase()}
    </span>
  );
}

function ActiveRow({ t }: { t: Trade }) {
  const { closePosition } = useStore();
  const now = Date.now();
  const left = Math.max(0, Math.ceil((t.expiresAt - now) / 1000));
  const pct = t.positionMode ? 0 : Math.min(100, ((now - t.openedAt) / (t.expiresAt - t.openedAt)) * 100);
  const price = !t.real || hasFreshMarketQuote(t.symbol) ? getPrice(t.symbol) : undefined;
  const digit = price === undefined ? undefined : binaryLastDigit(price);
  const positionChange = price === undefined || !t.positionMode ? null : positionPnl(t.symbol, t.direction, t.lots ?? 0, t.entry, price);
  const winning = price === undefined ? null : t.positionMode ? (positionChange ?? 0) >= 0 : t.binaryType === 'even_odd'
    ? digit! % 2 === (t.direction === 'buy' ? 0 : 1)
    : t.binaryType === 'matches_differs'
      ? (t.direction === 'buy' ? digit === (t.barrier ?? 5) : digit !== (t.barrier ?? 5))
    : t.binaryType === 'over_under'
      ? (t.barrier ?? 5) > 9 ? t.direction === 'buy' ? price! > (t.barrier ?? t.entry) : price! < (t.barrier ?? t.entry) : t.direction === 'buy' ? digit! > (t.barrier ?? 5) : digit! < (t.barrier ?? 5)
      : t.direction === "buy" ? price > t.entry : price < t.entry;
  return (
    <div className="rounded-[14px] border border-border px-[13px] py-[11px]">
      <div className="flex items-center gap-[10px]">
        <SymbolIcon symbol={t.symbol} className="size-[29px] text-[10px]" />
        <div className="flex-1">
          <div className="flex items-center gap-[6px] text-[13.5px] font-bold">
            {t.symbol} <DirTag d={t.direction} label={t.binaryType === 'even_odd' ? t.direction === 'buy' ? 'EVEN' : 'ODD' : t.binaryType === 'over_under' ? `${t.direction === 'buy' ? 'OVER' : 'UNDER'} ${t.barrier ?? 5}` : t.binaryType === 'matches_differs' ? `${t.direction === 'buy' ? 'MATCH' : 'DIFFER'} ${t.barrier ?? 5}` : t.binaryType ? t.direction === 'buy' ? 'UP' : 'DOWN' : undefined} />
            <span className="text-[10px] font-medium text-muted-foreground">{t.positionMode ? `${t.lots} lots | ${t.margin?.toFixed(2) ?? t.stake.toFixed(2)} USDT margin` : t.real ? getSymbol(t.symbol).category === "Crypto" ? "Live - OKX prices" : "Live - platform prices" : "Demo"}</span>
            {t.byRobot && <span className="text-[10.5px] font-normal text-muted-foreground">Robot</span>}
          </div>
          <div className="tabular text-[11.5px] text-muted-foreground">
            Entry {fmtPrice(t.symbol, t.entry)} | Now {price === undefined ? "Market price unavailable" : fmtPrice(t.symbol, price)}
          </div>
        </div>
        <div className="text-right">
          <div className="tabular text-[14.5px] font-bold">{t.positionMode ? "Open position" : formatDuration(left)}</div>
          <div className={cn("tabular text-[12px] font-medium", winning === null ? "text-muted-foreground" : winning ? "text-success" : "text-destructive")}>
            {t.positionMode ? positionChange === null ? "Price unavailable" : `${positionChange >= 0 ? "+" : "-"}USDT ${Math.abs(positionChange).toFixed(2)}` : winning === null ? "Price unavailable" : winning ? `+USDT ${(t.stake * (t.payoutMultiplier ?? 1.7) - t.stake).toFixed(2)}` : `-USDT ${t.stake.toFixed(2)}`}
          </div>
        </div>
      </div>
      {t.positionMode ? <div className="mt-2 flex justify-end"><button onClick={() => void closePosition(t.id).then((error) => error && toast.error(error))} className="rounded-lg bg-primary px-4 py-2 text-xs font-bold text-primary-foreground">Close position</button></div> : <div className="mt-[9px] h-[4px] overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width] duration-1000 ease-linear" style={{ width: `${pct}%` }} /></div>}
    </div>
  );
}

function HistoryRow({ t }: { t: Trade }) {
  const profit = (t.payout ?? 0) - (t.positionMode ? t.margin ?? t.stake : t.stake);
  return (
    <div className="flex items-center gap-[10px] rounded-[14px] border border-border px-[13px] py-[11px]">
      <SymbolIcon symbol={t.symbol} className="size-[29px] text-[10px]" />
      <div className="flex-1">
        <div className="flex items-center gap-[6px] text-[13.5px] font-bold">
          {t.symbol} <DirTag d={t.direction} label={t.binaryType === 'even_odd' ? t.direction === 'buy' ? 'EVEN' : 'ODD' : t.binaryType === 'over_under' ? `${t.direction === 'buy' ? 'OVER' : 'UNDER'} ${t.barrier ?? 5}` : t.binaryType === 'matches_differs' ? `${t.direction === 'buy' ? 'MATCH' : 'DIFFER'} ${t.barrier ?? 5}` : t.binaryType ? t.direction === 'buy' ? 'UP' : 'DOWN' : undefined} />
            <span className="text-[10px] font-medium text-muted-foreground">{t.positionMode ? `${t.lots} lots | ${t.margin?.toFixed(2) ?? t.stake.toFixed(2)} USDT margin` : t.real ? getSymbol(t.symbol).category === "Crypto" ? "Live - OKX prices" : "Live - platform prices" : "Demo"}</span>
        </div>
        <div className="tabular text-[11.5px] text-muted-foreground">
          {fmtPrice(t.symbol, t.entry)} to {fmtPrice(t.symbol, t.close ?? t.entry)} | {t.positionMode ? `Margin ${t.margin?.toFixed(2) ?? t.stake.toFixed(2)} USDT` : `${t.account} ${t.stake}`} | {t.positionMode ? "Position" : t.binaryDurationUnit === "m" ? `${t.binaryDurationValue ?? 1} min` : t.binaryDurationUnit === "t" ? `${t.binaryDurationValue ?? 1} ticks` : formatDuration(t.duration)}
        </div>
      </div>
      <div className="text-right">
        <div className={cn("tabular text-[13.5px] font-bold", t.status === "won" ? "text-success" : t.status === "lost" ? "text-destructive" : "text-muted-foreground")}>
          {t.status === "draw" ? `${t.account} 0.00` : `${profit >= 0 ? "+" : "-"}${t.account} ${Math.abs(profit).toFixed(2)}`}
        </div>
        <div className="text-[10.5px] text-muted-foreground">{format(t.openedAt, "MMM d, HH:mm:ss")}</div>
      </div>
    </div>
  );
}
