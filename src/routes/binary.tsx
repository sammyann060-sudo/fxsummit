import { useServerFn } from "@tanstack/react-start";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/app/PageHeader";
import { useStore, useTick } from "@/lib/store";
import { clearMarketQuote, getQuote, hasFreshMarketQuote, setMarketQuote } from "@/lib/feed";
import { getInhouseMarketQuote } from "@/lib/real-trading.functions";
import { SYMBOLS } from "@/lib/symbols";
import { DURATIONS, formatDuration, payoutFor, stepValue, STAKE_STEPS, type BinaryContractType, type Direction } from "@/lib/trading";
import { fmtPrice } from "@/lib/format";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/binary")({
  head: () => ({ meta: [{ title: "Binary Trading · FX SUMMIT" }, { name: "description", content: "Trade platform generated binary contracts in demo or live mode." }] }),
  component: BinaryPage,
});

const BINARY_SYMBOLS = SYMBOLS.filter((symbol) => symbol.binaryOnly);
const CONTRACTS: { id: BinaryContractType; title: string; help: string; sides: [string, string] }[] = [
  { id: "up_down", title: "Up / Down", help: "Choose whether the index will rise or fall by expiry.", sides: ["UP", "DOWN"] },
  { id: "over_under", title: "Over / Under", help: "Choose a price level and predict whether expiry is above or below it.", sides: ["OVER", "UNDER"] },
  { id: "even_odd", title: "Even / Odd", help: "Predict whether the final whole-number index value is even or odd.", sides: ["EVEN", "ODD"] },
];

function BinaryPage() {
  useTick();
  const { accountMode, user, placeTrade, submitRealTrade, realBalance, realSettings, siteSettings, state } = useStore();
  const [symbol, setSymbol] = useState("V10");
  const [contractType, setContractType] = useState<BinaryContractType>("up_down");
  const [direction, setDirection] = useState<Direction>("buy");
  const [duration, setDuration] = useState(15);
  const [stake, setStake] = useState(5);
  const [barrier, setBarrier] = useState(0);
  const [quoteError, setQuoteError] = useState("");
  const live = accountMode === "real";
  const contract = CONTRACTS.find((item) => item.id === contractType)!;
  const quote = getQuote(symbol);
  const loadQuote = useServerFn(getInhouseMarketQuote);

  useEffect(() => {
    if (!live || !user) { clearMarketQuote(symbol); setQuoteError(""); return; }
    let active = true;
    const refresh = async () => {
      try {
        const result = await loadQuote({ data: { symbol, source: "inhouse" } });
        if (!active) return;
        setMarketQuote(symbol, result.price, result.bid, result.ask, result.timestamp);
        setBarrier((current) => current || result.price);
        setQuoteError("");
      } catch (error) { if (active) setQuoteError(error instanceof Error ? error.message : "Binary index unavailable"); }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => { active = false; clearInterval(timer); };
  }, [live, symbol, user?.id, loadQuote]);

  useEffect(() => { setBarrier(live ? 0 : getQuote(symbol).mid); }, [symbol, live]);

  const directionLabel = contract.sides[direction === "buy" ? 0 : 1];
  const validContract = contractType !== "over_under" || Number.isFinite(barrier) && barrier > 0;
  const canTrade = validContract && (live
    ? Boolean(user && siteSettings.trading_enabled && realSettings.enabled && hasFreshMarketQuote(symbol) && stake >= realSettings.minStake && (realSettings.maxStake <= 0 || stake <= realSettings.maxStake) && stake <= realSettings.reserveMaxStake && stake <= realBalance)
    : siteSettings.trading_enabled && stake >= 1 && stake <= state.balances[state.active]);

  const openContract = async () => {
    if (!canTrade) { toast.error(quoteError || "Trading is unavailable or the stake exceeds your limits"); return; }
    const details = { symbol, direction, stake, duration, binaryType: contractType, ...(contractType === "over_under" ? { barrier } : {}) };
    const error = live ? await submitRealTrade({ ...details, marketSource: "inhouse" }) : placeTrade(details);
    if (error) toast.error(error);
    else toast.success(`${directionLabel} ${symbol} · ${formatDuration(duration)} · ${live ? "live" : "demo"}`);
  };

  return <section className="min-h-full bg-background px-3 pb-5 md:px-5">
    <PageHeader title="Binary" />
    <div className="mx-auto max-w-[760px] space-y-4 pb-5">
      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h2 className="text-lg font-bold">Binary markets</h2><p className="mt-1 text-xs leading-5 text-muted-foreground">Independent contracts with platform generated index prices.</p></div>
          <span className={cn("rounded-full px-2.5 py-1 text-[10px] font-bold", !live || hasFreshMarketQuote(symbol) ? "bg-success-soft text-success" : "bg-destructive/10 text-destructive")}>{live ? hasFreshMarketQuote(symbol) ? "LIVE INDEX" : "CONNECTING" : "DEMO INDEX"}</span>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {BINARY_SYMBOLS.map((item) => <button key={item.id} onClick={() => { setSymbol(item.id); setBarrier(0); }} className={cn("rounded-xl border px-3 py-3 text-left", symbol === item.id ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50")}><span className="block text-sm font-bold">{item.id}</span><span className="mt-1 block text-[10px] text-muted-foreground">{item.name}</span></button>)}
        </div>
        <div className="mt-4 flex items-center justify-between rounded-xl bg-muted/50 px-3 py-3"><div><div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{symbol} index</div><div className="mt-1 font-mono text-xl font-bold tabular-nums">{live && !hasFreshMarketQuote(symbol) ? "Waiting for live quote" : fmtPrice(symbol, quote.mid)}</div></div><div className="text-right text-[10px] text-muted-foreground">Platform generated<br/>index quote</div></div>
        {quoteError && live && <p role="status" className="mt-2 text-xs text-destructive">{quoteError}</p>}
      </div>

      <div className="rounded-2xl border border-border bg-card p-4">
        <h2 className="text-sm font-bold">Contract type</h2>
        <div className="mt-2 grid grid-cols-3 gap-2">{CONTRACTS.map((item) => <button key={item.id} onClick={() => setContractType(item.id)} className={cn("rounded-xl border px-2 py-3 text-xs font-bold", contractType === item.id ? "border-primary bg-primary/5 text-primary" : "border-border hover:bg-muted/50")}>{item.title}</button>)}</div>
        <p className="mt-2 text-[11px] text-muted-foreground">{contract.help}</p>
        {contractType === "over_under" && <label className="mt-3 block text-xs font-medium">Barrier price<input inputMode="decimal" type="number" value={barrier} onChange={(event) => setBarrier(Number(event.target.value))} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 font-mono" /></label>}
        <div className="mt-3 grid grid-cols-2 gap-2">{contract.sides.map((side, index) => <button key={side} onClick={() => setDirection(index === 0 ? "buy" : "sell")} aria-pressed={direction === (index === 0 ? "buy" : "sell")} className={cn("h-12 rounded-xl text-sm font-black text-white", index === 0 ? "bg-buy" : "bg-sell", direction === (index === 0 ? "buy" : "sell") ? "ring-2 ring-offset-2 ring-primary" : "opacity-75")}>{side}</button>)}</div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-4">
        <div className="grid grid-cols-2 gap-3"><label className="text-xs font-medium">Duration<select value={duration} onChange={(event) => setDuration(Number(event.target.value))} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3">{DURATIONS.map((value) => <option key={value} value={value}>{formatDuration(value)}</option>)}</select></label><label className="text-xs font-medium">Stake ({live ? "USDT" : state.active})<div className="mt-1 flex h-10 items-center rounded-lg border border-input px-2"><button aria-label="Decrease stake" onClick={() => setStake(stepValue(STAKE_STEPS, stake, -1))} className="px-2 text-lg">−</button><input inputMode="decimal" type="number" min="1" value={stake} onChange={(event) => setStake(Number(event.target.value))} className="w-full bg-transparent text-center font-semibold outline-none"/><button aria-label="Increase stake" onClick={() => setStake(stepValue(STAKE_STEPS, stake, 1))} className="px-2 text-lg">+</button></div></label></div>
        <div className="mt-3 flex items-center justify-between text-xs"><span className="text-muted-foreground">Potential payout</span><strong className="text-success">{payoutFor(stake).toFixed(2)} {live ? "USDT" : state.active}</strong></div>
        <button disabled={!canTrade} onClick={() => void openContract()} className="mt-4 h-12 w-full rounded-xl bg-primary text-sm font-bold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-45">Place {directionLabel} contract</button>
      </div>
      <p className="px-2 text-center text-[10px] leading-4 text-muted-foreground">Binary prices are generated by FX SUMMIT and contracts settle at expiry. They are separate from Forex and exchange markets.</p>
    </div>
  </section>;
}
