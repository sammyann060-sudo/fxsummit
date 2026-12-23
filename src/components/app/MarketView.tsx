import { ClientOnly, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, Clock3, Pause, Play, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PriceChart, type ChartApi, type ChartKind, type Indicators } from "@/components/app/PriceChart";
import { ChartDrawings, type Drawing, type Tool } from "@/components/app/ChartDrawings";
import { AccountIcon, ChartTypeIcons, SymbolIcon, TVMark, ToolIcons, ToolbarIcons } from "@/components/app/icons";
import { useStore, useTick, type RobotConfig, type Trade } from "@/lib/store";
import { buildPracticeHistory, clearMarketQuote, getQuote, hasFreshMarketQuote, setMarketQuote } from "@/lib/feed";
import { getInhouseMarketHistory, getInhouseMarketQuote } from "@/lib/real-trading.functions";
import { getSymbol } from "@/lib/symbols";
import { InstrumentPicker } from "@/components/app/InstrumentPicker";
import { fmtPrice } from "@/lib/format";
import { DURATIONS, STAKE_STEPS, formatDuration, formatMoney, stepValue, type BinaryContractType } from "@/lib/trading";
import { cn } from "@/lib/utils";
import { AdminEntry } from "@/components/admin/AdminEntry";
import { BinaryDigitStream } from "@/components/app/BinaryDigitStream";
import { getBinaryPayoutQuote } from '@/lib/binary-payout.functions';
import { positionMargin, positionPnl } from '@/lib/position-trading';
import { backtestWinRate } from '@/lib/trading';

const INTERVALS = [
  { label: "15s", s: 15 },
  { label: "1m", s: 60 },
  { label: "5m", s: 300 },
  { label: "15m", s: 900 },
  { label: "30m", s: 1800 },
  { label: "1h", s: 3600 },
  { label: "4h", s: 14400 },
  { label: "1D", s: 86400 },
];
const FAV_INTERVALS = [60, 1800, 3600];
const CHART_TYPES: { k: ChartKind; label: string }[] = [
  { k: "bars", label: "Bars" },
  { k: "candles", label: "Candles" },
  { k: "hollow", label: "Hollow candles" },
  { k: "line", label: "Line" },
  { k: "area", label: "Area" },
  { k: "baseline", label: "Baseline" },
];
const FAV_TYPES: ChartKind[] = ["bars", "candles", "area"];
const LOT_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10] as const;
const EMOJIS = ["😀", "😎", "🚀", "🔥", "💰", "📈", "📉", "⚠️", "✅", "❌", "⭐", "🎯"];

export function MarketView({ desktop = false, overlay, binary = false }: { desktop?: boolean; overlay?: ReactNode; binary?: boolean }) {
  useTick();
  const { state, accountMode, realTrades, user, setRobot } = useStore();
  const [symbol, setSymbol] = useState(binary ? "V10" : "BTCUSD");
  const [binaryType, setBinaryType] = useState<BinaryContractType>('up_down');
  const [barrier, setBarrier] = useState(5);
  const [tf, setTf] = useState(900);
  const [kind, setKind] = useState<ChartKind>("candles");
  const [indicators, setIndicators] = useState<Indicators>({ ma: false, ema: false });
  const [api, setApi] = useState<ChartApi | null>(null);
  const [tool, setTool] = useState<Tool>("cross");
  const [drawings, setDrawingsMap] = useState<Record<string, Drawing[]>>({});
  const [magnet, setMagnet] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [emoji, setEmoji] = useState("😀");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [quoteStatus, setQuoteStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle');
  const [quoteError, setQuoteError] = useState('');
  const [binaryPriceHistory, setBinaryPriceHistory] = useState<number[]>([]);
  const [scannerPage, setScannerPage] = useState(false);
  const digitMode = binary && binaryType !== 'up_down';
  const marketSource: 'okx' | 'inhouse' = getSymbol(symbol).category === 'Crypto' ? 'okx' : 'inhouse';
  const quote = getQuote(symbol);
  const key = `${symbol}:${tf}`;
  const list = drawings[key] ?? [];
  const setDrawings = useCallback((fn: (d: Drawing[]) => Drawing[]) => setDrawingsMap((m) => ({ ...m, [key]: fn(m[key] ?? []) })), [key]);
  const onApi = useCallback((a: ChartApi | null) => setApi(a), []);
  const tfLabel = INTERVALS.find((i) => i.s === tf)?.label ?? "";
  const loadMarketQuote = useServerFn(getInhouseMarketQuote);
  const loadMarketHistory = useServerFn(getInhouseMarketHistory);

  useEffect(() => {
    if (accountMode !== 'real' || !user) { clearMarketQuote(symbol); setQuoteStatus('idle'); setQuoteError(''); return; }
    let active = true;
    setQuoteStatus('connecting');
    setQuoteError('');
    const refresh = async () => {
      try {
        const quote = await loadMarketQuote({ data: { symbol, source: marketSource } });
        if (active) {
          setMarketQuote(symbol, quote.price, quote.bid, quote.ask, quote.timestamp);
          setQuoteStatus('connected');
          setQuoteError('');
        }
      } catch (error) {
        if (active) {
          setQuoteStatus('error');
          setQuoteError(error instanceof Error ? error.message : 'Could not load the market price');
        }
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2000);
    return () => { active = false; clearInterval(timer); };
  }, [accountMode, symbol, user?.id, marketSource, loadMarketQuote]);

  useEffect(() => {
    if ((!binary || !digitMode) && !scannerPage) return;
    let active = true;
    const refresh = async () => {
      try {
        if (accountMode === 'demo') {
          const prices = buildPracticeHistory(symbol, 1, 1000).map((candle) => candle.close);
          if (active) setBinaryPriceHistory(prices);
        } else if (user) {
          const rows = await loadMarketHistory({ data: { symbol, limit: 1000, source: binary ? 'inhouse' : marketSource } });
          if (active) setBinaryPriceHistory(rows.map((row) => 'price' in row ? row.price : row.close).filter((price) => Number.isFinite(price) && price > 0));
        }
      } catch { if (active && accountMode === 'real') setQuoteError('Could not load recent binary tick history'); }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, accountMode === 'demo' ? 5000 : 2000);
    return () => { active = false; clearInterval(timer); };
  }, [binary, digitMode, scannerPage, symbol, accountMode, marketSource, user?.id, loadMarketHistory]);

  const snapshot = () => {
    if (!api) return;
    api.chart.takeScreenshot().toBlob((b) => {
      if (!b) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = `fx-summit-${symbol}-${tfLabel}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
  };

  const pickTool = (t: Tool) => {
    setEmojiOpen(t === "emoji" && tool !== "emoji");
    setTool(tool === t && t !== "cross" ? "cross" : t);
  };

  if (scannerPage) return <MarketScannerPage
    binary={binary}
    symbol={symbol}
    prices={binaryPriceHistory}
    price={quote.mid}
    binaryType={binaryType}
    barrier={barrier}
    practice={accountMode === 'demo'}
    running={state.robot.running && state.robot.mode === (binary ? 'binary' : 'market')}
    paused={state.robot.paused}
    robot={state.robot}
    trades={accountMode === 'demo' ? state.trades : realTrades}
    onSelectDigit={setBarrier}
    onSymbolChange={(nextSymbol) => { setSymbol(nextSymbol); setBinaryPriceHistory([]); }}
    onContractChange={setBinaryType}
    onBarrierChange={setBarrier}
    onBack={() => setScannerPage(false)}
    onStart={(config) => {
      setRobot({ running: true, paused: false, mode: binary ? 'binary' : 'market', ...config });
      setScannerPage(false);
    }}
    onPause={() => setRobot({ paused: true })}
    onResume={() => setRobot({ running: true, paused: false })}
    onStop={() => setRobot({ running: false, paused: false })}
  />;

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1">
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-[45px] shrink-0 items-center justify-between px-[8.5px] md:h-[60px] md:px-[20px]">
        <div className="flex min-w-0 items-center gap-3">{!desktop && <div className="scale-75"><AdminEntry /></div>}<InstrumentPicker symbol={symbol} onChange={setSymbol} binaryOnly={binary} /></div>
        <div className="flex items-center gap-2">
          <span title={quoteStatus === 'error' ? quoteError : undefined} role={accountMode === 'real' && quoteStatus === 'error' ? 'status' : undefined} className={`rounded-full px-2 py-1 text-[10px] font-bold ${accountMode === 'demo' || quoteStatus === 'connected' ? 'bg-success-soft text-success' : quoteStatus === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-muted-foreground'}`}>{accountMode === 'demo' ? 'DEMO MARKET' : quoteStatus === 'connected' ? (marketSource === 'okx' ? 'OKX LIVE' : 'LIVE MARKET') : quoteStatus === 'error' ? 'MARKET UNAVAILABLE' : 'CONNECTING'}</span>
        </div>
        <AccountPicker />
      </div>

      <div className={cn("flex min-h-0 flex-1 flex-col bg-tv-frame py-px", full && "fixed inset-0 z-50 py-0")}>
        {/* TradingView-style top toolbar */}
        <div className={cn("no-scrollbar flex h-[39px] shrink-0 items-center overflow-x-auto bg-background pl-px text-[14.5px] text-tv-foreground md:h-[50px] md:pl-[6px] md:text-[16.5px]", digitMode && !desktop && "hidden")}>
          {INTERVALS.filter((i) => FAV_INTERVALS.includes(i.s)).map((i) => (
            <TbButton key={i.s} active={tf === i.s} onClick={() => setTf(i.s)} className="px-[6.5px]">
              {i.label}
            </TbButton>
          ))}
          {!FAV_INTERVALS.includes(tf) && (
            <TbButton active className="px-[4.5px]">
              {tfLabel}
            </TbButton>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button aria-label="All intervals" className="grid h-[33px] w-[29px] shrink-0 place-items-center rounded-[4px] hover:bg-tv-frame">
                <ChevronDown className="size-[17px]" strokeWidth={1.4} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-36">
              <DropdownMenuLabel className="text-xs text-muted-foreground">Interval</DropdownMenuLabel>
              {INTERVALS.map((i) => (
                <DropdownMenuItem key={i.s} onClick={() => setTf(i.s)} className="justify-between">
                  {i.label} {tf === i.s && <Check className="size-4 text-primary" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Sep />
          {FAV_TYPES.map((k) => {
            const Icon = ChartTypeIcons[k];
            return (
              <TbButton key={k} active={kind === k} onClick={() => setKind(k)} className="mx-[2px] w-[35px]" label={CHART_TYPES.find((c) => c.k === k)?.label}>
                <Icon />
              </TbButton>
            );
          })}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button aria-label="Chart type" className="grid h-[33px] w-[22px] shrink-0 place-items-center rounded-[4px] hover:bg-tv-frame">
                <ChevronDown className="size-[17px]" strokeWidth={1.4} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-44">
              {CHART_TYPES.map(({ k, label }) => {
                const Icon = ChartTypeIcons[k];
                return (
                  <DropdownMenuItem key={k} onClick={() => setKind(k)} className="gap-2">
                    <Icon />
                    <span className="flex-1">{label}</span>
                    {kind === k && <Check className="size-4 text-primary" />}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
          <Sep />
          <InstrumentPicker symbol={symbol} onChange={setSymbol} compare />
          <Sep />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button aria-label="Indicators" className="flex h-[33px] w-[35px] shrink-0 items-center justify-center gap-[8px] rounded-[4px] hover:bg-tv-frame md:h-[38px] md:w-auto md:px-[8px]">
                <ToolbarIcons.indicators />
                <span className="hidden md:inline">Indicators</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuLabel className="text-xs text-muted-foreground">Indicators</DropdownMenuLabel>
              {(
                [
                  ["ma", "Moving Average (20)"],
                  ["ema", "EMA (50)"],
                ] as const
              ).map(([k, label]) => (
                <DropdownMenuItem key={k} onSelect={(e) => e.preventDefault()} onClick={() => setIndicators((s) => ({ ...s, [k]: !s[k] }))} className="justify-between">
                  {label} {indicators[k] && <Check className="size-4 text-primary" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <TbButton onClick={snapshot} className="w-[35px] md:ml-auto md:mr-[14px]" label="Take a snapshot">
            <ToolbarIcons.camera />
          </TbButton>
          <TbButton onClick={() => setFull((f) => !f)} active={full} className="mr-1 w-[35px] md:hidden" label={full ? "Exit full screen" : "Full screen"}>
            <ToolbarIcons.fullscreen />
          </TbButton>
        </div>

        <div className={cn("flex min-h-0 flex-1 gap-[5px] pl-px pt-[4px]", digitMode && !desktop && "hidden")}>
          {/* Drawing tools */}
          <div className="no-scrollbar relative flex w-[52px] shrink-0 flex-col items-center overflow-y-auto rounded-[5px] bg-background pt-[9px] text-tv-foreground md:w-[64px] md:pt-[12px]">
            <ToolBtn label="Cross" active={tool === "cross"} onClick={() => pickTool("cross")} icon={<ToolIcons.cross />} />
            <ToolBtn label="Trend line" active={tool === "trend"} onClick={() => pickTool("trend")} icon={<ToolIcons.trend />} />
            <ToolBtn label="Fib retracement" active={tool === "fib"} onClick={() => pickTool("fib")} icon={<ToolIcons.fib />} />
            <ToolBtn label="XABCD pattern" active={tool === "pattern"} onClick={() => pickTool("pattern")} icon={<ToolIcons.pattern />} />
            <ToolBtn label="Long position" active={tool === "position"} onClick={() => pickTool("position")} icon={<ToolIcons.position />} />
            <ToolBtn label="Brush" active={tool === "brush"} onClick={() => pickTool("brush")} icon={<ToolIcons.brush />} />
            <ToolBtn label="Text" active={tool === "text"} onClick={() => pickTool("text")} icon={<ToolIcons.text />} />
            <ToolBtn label="Emoji" active={tool === "emoji"} onClick={() => pickTool("emoji")} icon={<ToolIcons.emoji />} />
            <ToolSep />
            <ToolBtn label="Measure" active={tool === "ruler"} onClick={() => pickTool("ruler")} icon={<ToolIcons.ruler />} />
            <ToolBtn label="Zoom in" active={tool === "zoom"} onClick={() => pickTool("zoom")} icon={<ToolIcons.zoom />} />
            <ToolSep />
            <ToolBtn label="Magnet mode" active={magnet} onClick={() => setMagnet((m) => !m)} icon={<ToolIcons.magnet />} />
            <ToolBtn label={hidden ? "Show drawings" : "Hide drawings"} active={hidden} onClick={() => setHidden((h) => !h)} icon={<ToolIcons.eye />} />
            <ToolBtn
              label="Remove drawings"
              onClick={() => {
                if (!list.length) return;
                setDrawings(() => []);
                toast("Drawings removed");
              }}
              icon={<ToolIcons.trash />}
            />
          </div>

          {/* Chart pane */}
          <div className="relative min-w-0 flex-1 overflow-hidden rounded-l-[5px] bg-background">
            <ClientOnly fallback={<div className="absolute inset-0 animate-pulse bg-muted" />}>
              <PriceChart desktop={desktop} symbol={symbol} timeframe={tf} kind={kind} theme={state.theme} trades={accountMode === 'demo' ? state.trades : realTrades} indicators={indicators} onApi={onApi} onPriceHistory={setBinaryPriceHistory} practice={accountMode === 'demo'} marketSource={marketSource} />
              {binary && binaryType !== 'up_down' && <BinaryDigitStream symbol={symbol} price={quote.mid} historyPrices={binaryPriceHistory} active={accountMode === 'demo' || quoteStatus === 'connected'} practice={accountMode === 'demo'} desktop={desktop} contractType={binaryType} barrier={barrier} trades={accountMode === 'demo' ? state.trades : realTrades} onSelectDigit={setBarrier} />}
              <TradeActivityDock trades={accountMode === 'demo' ? state.trades : realTrades} desktop={desktop} />
              <ChartDrawings
                api={api}
                tool={tool}
                onToolDone={() => setTool("cross")}
                drawings={list}
                setDrawings={setDrawings}
                magnet={magnet}
                hidden={hidden}
                emoji={emoji}
                decimals={getSymbol(symbol).decimals + 1}
              />
            </ClientOnly>
            <ChartLegend symbol={symbol} marketSource={marketSource} />
            {emojiOpen && tool === "emoji" && (
              <div className="absolute left-1 top-[250px] z-20 grid grid-cols-4 gap-1 rounded-lg border border-border bg-popover p-1.5 shadow-lg">
                {EMOJIS.map((e) => (
                  <button
                    key={e}
                    onClick={() => {
                      setEmoji(e);
                      setEmojiOpen(false);
                    }}
                    className={cn("grid size-8 place-items-center rounded-md text-lg hover:bg-muted", emoji === e && "bg-muted")}
                  >
                    {e}
                  </button>
                ))}
              </div>
            )}
            <ActiveChip />
            <a
              href="https://www.tradingview.com/"
              target="_blank"
              rel="noreferrer"
              aria-label="Charting by TradingView"
              className="absolute bottom-[44px] left-[13px] z-10 grid size-[34px] place-items-center rounded-full border border-border bg-background text-tv-foreground"
            >
              <TVMark className="w-[23px]" />
            </a>
          </div>
        </div>
        {digitMode && !desktop && <div className="min-h-0 flex-1 overflow-y-auto bg-background p-3"><BinaryDigitStream standalone symbol={symbol} price={quote.mid} historyPrices={binaryPriceHistory} active={accountMode === 'demo' || quoteStatus === 'connected'} practice={accountMode === 'demo'} desktop={false} contractType={binaryType} barrier={barrier} trades={accountMode === 'demo' ? state.trades : realTrades} onSelectDigit={setBarrier} /><BinaryMobileTransactions trades={accountMode === 'demo' ? state.trades : realTrades} /></div>}
      </div>

      {!desktop && (
        <>
          <TradePanel symbol={symbol} marketSource={marketSource} binary={binary} binaryType={binaryType} setBinaryType={setBinaryType} barrier={barrier} setBarrier={setBarrier} robot={state.robot} onPause={() => setRobot({ paused: true })} onResume={() => setRobot({ running: true, paused: false })} onStop={() => setRobot({ running: false, paused: false })} onOpenScanner={() => setScannerPage(true)} />
          <div className="h-[7px] shrink-0 bg-muted" />
        </>
      )}
      {overlay}
    </div>
    {desktop && <ManualTrade symbol={symbol} marketSource={marketSource} binary={binary} binaryType={binaryType} setBinaryType={setBinaryType} barrier={barrier} setBarrier={setBarrier} robot={state.robot} onPause={() => setRobot({ paused: true })} onResume={() => setRobot({ running: true, paused: false })} onStop={() => setRobot({ running: false, paused: false })} onOpenScanner={() => setScannerPage(true)} />}
    {(!state.robot.running || state.robot.mode !== (binary ? 'binary' : 'market')) && <button onClick={() => setScannerPage(true)} aria-label="Open AI scanner" className="fixed bottom-[88px] right-3 z-40 grid size-14 place-items-center rounded-full border-2 border-white/80 bg-gradient-to-br from-violet-500 to-blue-600 text-sm font-black text-white shadow-[0_5px_20px_rgba(72,70,220,.45)] ring-1 ring-violet-300/60 sm:right-5 md:absolute md:bottom-5 md:right-5">AI</button>}
    </div>
  );
}

function Sep() {
  return <span className="mx-[6px] h-[20px] w-px shrink-0 bg-tv-frame" />;
}

function BinaryMobileTransactions({ trades }: { trades: Trade[] }) {
  useTick();
  const binaryTrades = [...trades].filter((trade) => trade.binaryType && trade.binaryType !== 'up_down').sort((a, b) => b.openedAt - a.openedAt).slice(0, 5);
  return <section className="mx-auto mt-3 w-full max-w-[540px] overflow-hidden rounded-2xl border border-border bg-background shadow-sm"><header className="flex items-center justify-between border-b border-border px-3 py-2.5"><div><h2 className="text-xs font-bold">Binary transactions</h2><p className="text-[9px] text-muted-foreground">Live contracts and recent results</p></div><Link to="/trades" className="text-[10px] font-semibold text-primary">View all</Link></header>{binaryTrades.length ? <div className="divide-y divide-border">{binaryTrades.map((trade) => { const remaining = Math.max(0, Math.ceil((trade.expiresAt - Date.now()) / 1000)); const label = trade.binaryType === 'even_odd' ? trade.direction === 'buy' ? 'EVEN' : 'ODD' : trade.binaryType === 'over_under' ? `${trade.direction === 'buy' ? 'OVER' : 'UNDER'} ${trade.barrier ?? 5}` : trade.binaryType === 'matches_differs' ? `${trade.direction === 'buy' ? 'MATCH' : 'DIFFER'} ${trade.barrier ?? 5}` : trade.direction === 'buy' ? 'RISE' : 'FALL'; const stateLabel = trade.status === 'active' ? `Active · closes in ${remaining}s` : trade.status === 'won' ? `Won · +${Math.max(0, (trade.payout ?? 0) - trade.stake).toFixed(2)} USDT` : trade.status === 'draw' ? `Stake returned · ${(trade.payout ?? trade.stake).toFixed(2)} USDT` : `Lost · ${trade.stake.toFixed(2)} USDT`; return <div key={trade.id} className="flex items-center gap-2.5 px-3 py-2.5"><span className={cn('grid size-8 shrink-0 place-items-center rounded-full text-[8px] font-black text-white', trade.status === 'active' ? 'bg-primary' : trade.status === 'won' ? 'bg-blue-500' : trade.status === 'lost' ? 'bg-destructive' : 'bg-muted-foreground')}>{trade.symbol}</span><div className="min-w-0 flex-1"><div className="truncate text-[11px] font-bold">{label} · {trade.stake.toFixed(2)} USDT</div><div className={cn('mt-0.5 text-[9px] font-semibold', trade.status === 'active' ? 'text-primary' : trade.status === 'won' ? 'text-blue-500' : trade.status === 'lost' ? 'text-destructive' : 'text-muted-foreground')}>{stateLabel}</div></div><span className="shrink-0 text-[9px] text-muted-foreground">{new Date(trade.openedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div>; })}</div> : <p className="px-3 py-5 text-center text-[10px] text-muted-foreground">Your binary transactions will appear here after you place a trade.</p>}</section>;
}

function RobotTradeControls({ robot, onPause, onResume, onStop, compact = false }: { robot: RobotConfig; onPause: () => void; onResume: () => void; onStop: () => void; compact?: boolean }) {
  return <div className={cn('rounded-xl border border-primary/30 bg-background', compact ? 'px-3 py-2.5' : 'p-4')}>
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0"><div className="flex items-center gap-2 text-xs font-bold"><span className={cn('size-2 rounded-full', robot.paused ? 'bg-amber-400' : 'animate-pulse bg-emerald-500')} />{robot.paused ? 'Auto trading paused' : 'Auto trading active'}</div><p className="mt-1 truncate text-[10px] text-muted-foreground">{robot.symbol} · {robot.mode === 'binary' ? robot.binaryType.replace('_', ' / ') : `${robot.lots.toFixed(2)} lots`} · {robot.strategy} strategy</p></div>
      <div className="flex shrink-0 gap-2">{robot.paused ? <button onClick={onResume} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground"><Play className="size-3.5" /> Resume</button> : <button onClick={onPause} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold"><Pause className="size-3.5" /> Pause</button>}<button onClick={onStop} className="h-9 rounded-lg bg-destructive px-3 text-xs font-bold text-destructive-foreground">Stop</button></div>
    </div>
    {!compact && <p className="mt-2 text-[10px] leading-4 text-muted-foreground">Pausing or stopping prevents new orders. An open binary contract settles at expiry; an open market position remains available to close from Trade Activity.</p>}
  </div>;
}

type ScannerConfig = Pick<RobotConfig, 'symbol' | 'strategy' | 'stake' | 'lots' | 'binaryType' | 'barrier' | 'binaryDurationUnit' | 'binaryDurationValue' | 'stopLoss' | 'takeProfit'>;

function MarketScannerPage({ binary, symbol, prices, price, binaryType, barrier, practice, running, paused, robot, trades, onSelectDigit, onSymbolChange, onContractChange, onBarrierChange, onBack, onStart, onPause, onResume, onStop }: { binary: boolean; symbol: string; prices: number[]; price: number; binaryType: BinaryContractType; barrier: number; practice: boolean; running: boolean; paused: boolean; robot: RobotConfig; trades: Trade[]; onSelectDigit: (digit: number) => void; onSymbolChange: (symbol: string) => void; onContractChange: (type: BinaryContractType) => void; onBarrierChange: (digit: number) => void; onBack: () => void; onStart: (config: ScannerConfig) => void; onPause: () => void; onResume: () => void; onStop: () => void }) {
  const [scanResult, setScanResult] = useState<{ trend: number; reverse: number; strategy: RobotConfig['strategy']; direction: 'bullish' | 'bearish' } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [stake, setStake] = useState(robot.stake);
  const [lots, setLots] = useState(robot.lots);
  const [stopLoss, setStopLoss] = useState(robot.stopLoss);
  const [takeProfit, setTakeProfit] = useState(robot.takeProfit);
  const [expiry, setExpiry] = useState(binaryType === 'up_down' ? 1 : 5);
  const [strategyPreference, setStrategyPreference] = useState<'auto' | RobotConfig['strategy']>('auto');
  const invalidate = () => setScanResult(null);
  const scan = () => {
    if (prices.length < 10) { toast.error('The scanner needs at least 10 recent ticks'); return; }
    setScanning(true);
    const trend = backtestWinRate(prices, 'trend');
    const reverse = backtestWinRate(prices, 'reverse');
    const direction = prices.at(-1)! >= prices.at(-2)! ? 'bullish' : 'bearish';
    const strategy = strategyPreference === 'auto' ? trend >= reverse ? 'trend' : 'reverse' : strategyPreference;
    setScanResult({ trend, reverse, strategy, direction });
    setScanning(false);
  };
  const details: [string, string][] = [
    ['Market mode', binary ? 'Binary contract' : 'Market position'],
    ...(binary ? [['Contract', binaryType === 'up_down' ? 'Rise / Fall' : binaryType.replace('_', ' / ')], ['Digit barrier', ['over_under', 'matches_differs'].includes(binaryType) ? String(barrier) : 'Not used'], ['Expiry', `${expiry} ${binaryType === 'up_down' ? expiry === 1 ? 'minute' : 'minutes' : expiry === 1 ? 'tick' : 'ticks'}`], ['Stake per trade', `${stake.toFixed(2)} USDT`]] as [string, string][] : [['Lot size', `${lots.toFixed(2)} lots`], ['Est. margin', `${positionMargin(symbol, price, lots).toFixed(2)} USDT`], ['Position', 'Open until closed']] as [string, string][]),
    ['Strategy', strategyPreference === 'auto' ? 'Select best scan score' : strategyPreference], ['Current quote', price.toFixed(3)], ['Price history', `${prices.length.toLocaleString()} samples`], ['Account', practice ? 'Demo' : 'Live'], ['Risk limits', `-${stopLoss} / +${takeProfit} USDT`],
  ];
  return <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4"><button onClick={onBack} aria-label={`Back to ${binary ? 'Binary' : 'Markets'}`} className="grid size-9 place-items-center rounded-full hover:bg-muted"><ArrowLeft className="size-5" /></button><div className="min-w-0 flex-1"><h1 className="text-base font-bold">{binary ? 'Binary' : 'Markets'} AI Scanner</h1><p className="truncate text-[10px] text-muted-foreground">Rules based analysis · {practice ? 'Demo prices' : 'Live prices'}</p></div><span className="rounded-full bg-violet-500/10 px-2.5 py-1 text-[10px] font-bold text-violet-600">SCANNER</span></header>
    <div className="min-h-0 flex-1 overflow-y-auto"><div className="mx-auto max-w-3xl space-y-4 px-4 py-4 sm:px-6">
      <section className="rounded-2xl border border-border bg-card p-4"><div className="flex items-start justify-between gap-3"><div><h2 className="text-sm font-bold">Scanner configuration</h2><p className="mt-1 text-[11px] text-muted-foreground">Edit these settings before scanning. The scan uses the selected instrument.</p></div><span className="rounded-full bg-success-soft px-2 py-1 text-[9px] font-bold text-success">{symbol}</span></div>
        <label className="mt-4 block text-[10px] font-medium text-muted-foreground">Instrument<InstrumentPicker robot binaryOnly={binary} symbol={symbol} onChange={(next) => { onSymbolChange(next); invalidate(); }} /></label>
        {binary ? <div className="mt-3 grid grid-cols-2 gap-2"><label className="text-[10px] font-medium text-muted-foreground">Contract<select value={binaryType} onChange={(event) => { const next = event.target.value as BinaryContractType; onContractChange(next); setExpiry(next === 'up_down' ? 1 : 5); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs"><option value="up_down">Rise / Fall</option><option value="over_under">Over / Under</option><option value="even_odd">Even / Odd</option><option value="matches_differs">Matches / Differs</option></select></label>{['over_under', 'matches_differs'].includes(binaryType) && <label className="text-[10px] font-medium text-muted-foreground">Barrier digit<select value={barrier} onChange={(event) => { onBarrierChange(Number(event.target.value)); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 font-mono text-xs">{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}</select></label>}<label className="text-[10px] font-medium text-muted-foreground">Expiry ({binaryType === 'up_down' ? 'minutes' : 'ticks'})<select value={expiry} onChange={(event) => { setExpiry(Number(event.target.value)); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs">{(binaryType === 'up_down' ? [1, 2, 5] : [1, 2, 3, 4, 5, 10, 20, 50, 100]).map((value) => <option key={value} value={value}>{value}</option>)}</select></label><label className="text-[10px] font-medium text-muted-foreground">Stake per trade (USDT)<input type="number" min="1" step="1" value={stake} onChange={(event) => { setStake(Math.max(1, Number(event.target.value) || 1)); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs" /></label></div> : <div className="mt-3"><label className="text-[10px] font-medium text-muted-foreground">Lot size<input type="number" min="0.01" max="100" step="0.01" value={lots} onChange={(event) => { setLots(Math.max(0.01, Math.min(100, Number(event.target.value) || 0.01))); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-xs" /></label><p className="mt-1 text-[10px] text-muted-foreground">Estimated margin: {positionMargin(symbol, price, lots).toFixed(2)} USDT</p></div>}
        <div className="mt-3 grid grid-cols-2 gap-2"><label className="text-[10px] font-medium text-muted-foreground">Stop loss (USDT)<input type="number" min="0" step="1" value={stopLoss} onChange={(event) => { setStopLoss(Math.max(0, Number(event.target.value) || 0)); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs" /></label><label className="text-[10px] font-medium text-muted-foreground">Take profit (USDT)<input type="number" min="0" step="1" value={takeProfit} onChange={(event) => { setTakeProfit(Math.max(0, Number(event.target.value) || 0)); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs" /></label></div>
        <label className="mt-3 block text-[10px] font-medium text-muted-foreground">Strategy preference<select value={strategyPreference} onChange={(event) => { setStrategyPreference(event.target.value as typeof strategyPreference); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-xs"><option value="auto">Choose the higher scan score</option><option value="trend">Trend following</option><option value="reverse">Reversal strategy</option><option value="random">Random direction</option></select></label>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">{details.map(([label, value]) => <div key={label} className="rounded-xl bg-muted/50 px-3 py-2"><div className="text-[9px] uppercase tracking-wide text-muted-foreground">{label}</div><div className="mt-1 truncate text-xs font-semibold">{value}</div></div>)}</div>
      </section>
      {binary && <BinaryDigitStream standalone symbol={symbol} price={price} historyPrices={prices} active={prices.length > 0} practice={practice} desktop={false} contractType={binaryType} barrier={barrier} trades={trades} onSelectDigit={onSelectDigit} />}
      {scanResult && <section className="rounded-2xl border border-border p-4"><h2 className="text-sm font-bold">Scan results</h2><p className="mt-1 text-[11px] text-muted-foreground">Compared trend-following and reversal rules against {prices.length.toLocaleString()} samples for {symbol}.</p><div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-xl bg-muted/50 p-3"><div className="text-[10px] text-muted-foreground">Trend rule score</div><div className="mt-1 text-lg font-bold">{scanResult.trend}%</div></div><div className="rounded-xl bg-muted/50 p-3"><div className="text-[10px] text-muted-foreground">Reversal rule score</div><div className="mt-1 text-lg font-bold">{scanResult.reverse}%</div></div></div><div className="mt-3 flex items-center justify-between rounded-xl border border-border px-3 py-2 text-xs"><span>Current direction</span><b className={scanResult.direction === 'bullish' ? 'text-blue-500' : 'text-red-500'}>{scanResult.direction.toUpperCase()}</b></div><div className="mt-2 flex items-center justify-between rounded-xl border border-border px-3 py-2 text-xs"><span>Selected strategy</span><b>{scanResult.strategy === 'trend' ? 'Trend following' : scanResult.strategy === 'reverse' ? 'Reversal strategy' : 'Random direction'}</b></div></section>}
      <p className="rounded-xl bg-muted/50 p-3 text-[10px] leading-4 text-muted-foreground">This scanner compares configured rules with recent prices. It is not connected to an external AI service, and past results do not predict future outcomes.</p>
    </div></div>
    <footer className="shrink-0 border-t border-border bg-background p-3 sm:px-6"><div className="mx-auto max-w-3xl">{running ? <RobotTradeControls robot={{ ...robot, paused }} onPause={onPause} onResume={onResume} onStop={onStop} /> : scanResult ? <div className="flex gap-2"><button onClick={scan} disabled={scanning} className="h-11 flex-1 rounded-xl border border-border text-xs font-semibold">Scan again</button><button onClick={() => onStart({ symbol, strategy: scanResult.strategy, stake, lots, binaryType, barrier, binaryDurationUnit: binaryType === 'up_down' ? 'm' : 't', binaryDurationValue: expiry, stopLoss, takeProfit })} className="h-11 flex-[1.4] rounded-xl bg-primary text-xs font-bold text-primary-foreground">Start auto trading</button></div> : <button onClick={scan} disabled={scanning || prices.length < 10} className="h-11 w-full rounded-xl bg-primary text-xs font-bold text-primary-foreground disabled:opacity-50">{scanning ? 'Scanning recent prices…' : 'Scan market'}</button>}</div></footer>
  </main>;
}

function TbButton({ active, children, onClick, className, label }: { active?: boolean | undefined; children: ReactNode; onClick?: () => void; className?: string | undefined; label?: string | undefined }) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn("grid h-[33px] shrink-0 place-items-center rounded-[4px] md:h-[38px] md:min-w-[34px]", active ? "bg-tv-frame" : "hover:bg-tv-frame", className)}
    >
      {children}
    </button>
  );
}

function ToolBtn({ label, active, onClick, icon }: { label: string; active?: boolean; onClick: () => void; icon: ReactNode }) {
  return (
    <button
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn("mb-[6px] grid h-[33px] w-[35px] shrink-0 place-items-center rounded-[6px] md:mb-[8px] md:h-[40px] md:w-[42px] md:[&_svg]:scale-[1.15]", active ? "bg-tv-frame" : "hover:bg-tv-frame")}
    >
      {icon}
    </button>
  );
}

function ToolSep() {
  return <span className="mb-[11px] mt-[5px] h-px w-[37px] shrink-0 bg-tv-frame md:w-[44px]" />;
}

function ActiveChip() {
  useTick();
  const { realTrades } = useStore();
  const active = realTrades.filter((t) => t.status === "active");
  if (!active.length) return null;
  const next = Math.max(0, Math.ceil((Math.min(...active.map((t) => t.expiresAt)) - Date.now()) / 1000));
  return (
    <Link
      to="/trades"
      className="absolute bottom-[34px] left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-primary px-3 py-1 text-[11px] font-medium text-primary-foreground shadow"
    >
      {active.length} active · {formatDuration(next)}
    </Link>
  );
}

function TradeActivityDock({ trades, desktop }: { trades: Trade[]; desktop: boolean }) {
  const { closePosition } = useStore();
  const [open, setOpen] = useState(false);
  const active = trades.filter((trade) => trade.status === 'active').sort((a, b) => Number(b.positionMode) - Number(a.positionMode) || a.expiresAt - b.expiresAt);
  const recent = [...trades].filter((trade) => trade.status !== 'active').sort((a, b) => b.openedAt - a.openedAt).slice(0, 5);
  const visible = [...active, ...recent].slice(0, 8);
  const location = desktop ? 'left-0 top-1/2 -translate-y-1/2' : 'bottom-[74px] left-2';
  return <div className={cn('pointer-events-auto absolute z-30', location)}>
    {open && <section className={cn('absolute overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl', desktop ? 'left-0 top-1/2 mb-0 w-[min(285px,calc(100vw-120px))] -translate-y-1/2' : 'bottom-12 left-0 w-[min(320px,calc(100vw-16px))]')} aria-label="Trade activity">
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5"><div><h2 className="text-sm font-bold">Trade activity</h2><p className="text-[10px] text-muted-foreground">{active.length ? `${active.length} open` : 'Recent results'}</p></div><div className="flex items-center gap-1"><Link to="/trades" className="rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10">All trades</Link><button type="button" aria-label="Close trade activity" onClick={() => setOpen(false)} className="grid size-7 place-items-center rounded-md hover:bg-muted"><X className="size-4"/></button></div></header>
      <div className="max-h-[min(60vh,400px)] divide-y divide-border overflow-y-auto">
        {!visible.length ? <p className="px-3 py-6 text-center text-xs text-muted-foreground">Your placed trades will appear here.</p> : visible.map((trade) => {
          const remaining = Math.max(0, Math.ceil((trade.expiresAt - Date.now()) / 1000));
          const current = getQuote(trade.symbol).mid;
          const openPnl = trade.positionMode ? positionPnl(trade.symbol, trade.direction, trade.lots ?? 0, trade.entry, current) : 0;
          const resultText = trade.status === 'active' ? trade.positionMode ? `Open | ${openPnl >= 0 ? '+' : '-'}${Math.abs(openPnl).toFixed(2)} USDT` : `Closes in ${remaining}s` : trade.status === 'won' ? `Won | +${Number(trade.positionMode ? (trade.payout ?? 0) - (trade.margin ?? trade.stake) : trade.payout ?? 0).toFixed(2)} USDT` : trade.status === 'draw' ? `Returned | ${Number(trade.payout ?? trade.stake).toFixed(2)} USDT` : `Lost | ${Number(trade.positionMode ? trade.margin ?? trade.stake : trade.stake).toFixed(2)} USDT`;
          const tone = trade.status === 'active' ? 'text-primary' : trade.status === 'won' ? 'text-success' : trade.status === 'draw' ? 'text-muted-foreground' : 'text-destructive';
          return <article key={trade.id} className="flex items-center gap-2.5 px-3 py-2.5"><span className={cn('grid size-8 shrink-0 place-items-center rounded-full text-[10px] font-extrabold text-white', trade.direction === 'buy' ? 'bg-success' : 'bg-destructive')}>{trade.direction === 'buy' ? 'BUY' : 'SELL'}</span><div className="min-w-0 flex-1"><p className="truncate text-xs font-bold">{trade.symbol} · {trade.positionMode ? `${trade.lots} lots` : `${Number(trade.stake).toFixed(2)} USDT`}</p><p className={cn('mt-0.5 text-[10px] font-semibold', trade.positionMode && trade.status === 'active' ? openPnl >= 0 ? 'text-success' : 'text-destructive' : tone)}>{resultText}</p></div>{trade.positionMode && trade.status === 'active' ? <button className="rounded-md border border-border px-2 py-1 text-[10px] font-bold hover:bg-muted" onClick={() => void closePosition(trade.id).then((error) => error && toast.error(error))}>Close</button> : trade.status === 'active' && <Clock3 className="size-3.5 shrink-0 text-muted-foreground"/>}</article>;
        })}
      </div>
    </section>}
    <button type="button" aria-expanded={open} aria-label={open ? 'Hide trade activity' : `Show trade activity${active.length ? `, ${active.length} active` : ''}`} onClick={() => setOpen((value) => !value)} className={cn('flex items-center gap-1.5 border border-border bg-popover/95 px-2.5 py-2 text-xs font-bold text-foreground shadow-lg backdrop-blur hover:bg-muted', desktop ? 'rounded-r-lg' : 'rounded-full')}>
      <Clock3 className="size-4 text-primary"/><span>{desktop ? 'Trades' : 'Activity'}</span>{active.length > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] leading-5 text-primary-foreground">{active.length}</span>}
    </button>
  </div>;
}

function ChartLegend({ symbol, marketSource }: { symbol: string; marketSource: 'okx' | 'inhouse' }) {
  useTick();
  const q = getQuote(symbol);
  const s = getSymbol(symbol);
  const up = q.change >= 0;
  return (
    <div className="pointer-events-none absolute left-[8px] right-[8px] top-[8px] z-10 md:left-[12px] md:top-[10px] md:flex md:flex-wrap md:items-center md:gap-x-[14px] md:gap-y-1">
      <div className="flex h-[20px] min-w-0 max-w-full items-center text-[16.5px] leading-none text-tv-foreground md:text-[18px]">
        <SymbolIcon symbol={symbol} />
        <span className="ml-[5px] truncate">{marketSource === 'okx' ? s.name.replace('U.S. Dollar', 'Tether (USDT)') : s.name}</span>
        <span className="ml-[8px] flex h-[19px] shrink-0 overflow-hidden rounded-full">
          <span className="grid w-[24px] place-items-center bg-status-open">
            <span className="size-[8.5px] rounded-full bg-status-open-dot" />
          </span>
          <span className="grid w-[24px] place-items-center bg-status-delay text-[15px] font-bold leading-none text-status-delay-fg">≈</span>
        </span>
      </div>
      <div className={cn("tabular mt-[4px] whitespace-nowrap text-[13.5px] leading-[18px] md:mt-0 md:text-[14.5px]", up ? "text-candle-up" : "text-candle-down")}>
        {Number.isFinite(q.mid) ? <>{fmtPrice(symbol, q.mid, 1)}&nbsp; {up ? "+" : "−"}{fmtPrice(symbol, Math.abs(q.change), 1)} ({up ? "+" : "−"}{Math.abs(q.changePct).toFixed(2)}%)</> : 'Waiting for live price'}
      </div>
    </div>
  );
}

function AccountPicker() {
  const { accountMode, realBalance, state, setAccountMode } = useStore();
  const real = accountMode === 'real';
  const balance = real ? realBalance : state.balances.USDT;
  const currency = 'USDT';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex h-[41.5px] items-center rounded-full border border-border pl-[9.5px] pr-[14px] text-left hover:bg-muted md:h-[50px] md:pl-[14px] md:pr-[18px]">
          <AccountIcon account={real ? 'USD' : currency} className="md:size-[34px]" />
          <span className="ml-[11px] mr-[10px] block md:ml-[14px] md:mr-[14px]">
            <span className="block text-[10px] leading-[13px] text-muted-foreground md:text-[12px] md:leading-[16px]">{real ? 'Real Account' : 'Demo Account'}</span>
            <span className="tabular block text-[14.5px] font-bold leading-[18px] md:text-[15.5px] md:leading-[20px]">{formatMoney(balance, currency)}</span>
          </span>
          <ChevronDown className="size-[18px] text-muted-foreground" strokeWidth={1.8} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuItem onClick={() => setAccountMode('demo')} className={`gap-2.5 py-2 ${!real ? 'bg-primary-soft' : ''}`}>
          <AccountIcon account="USDT" />
          <div className="flex-1"><div className="text-[13px] font-medium">Demo Account</div><div className="tabular text-[11px] text-muted-foreground">{formatMoney(state.balances.USDT, 'USDT')}</div></div>
          {!real && <Check className="size-4 text-primary" />}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setAccountMode('real')} className={`gap-2.5 py-2 ${real ? 'bg-primary-soft' : ''}`}>
          <AccountIcon account="USD" />
          <div className="flex-1"><div className="text-[13px] font-medium">Real Account</div><div className="tabular text-[11px] text-muted-foreground">{formatMoney(realBalance, 'USDT')}</div></div>
          {real && <Check className="size-4 text-primary" />}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MinusGlyph() {
  return <span className="block h-[2.6px] w-[8px] rounded-full bg-foreground" />;
}

function Stepper({ label, value, onMinus, onPlus, children }: { label: string; value?: string; onMinus: () => void; onPlus: () => void; children?: ReactNode }) {
  return (
    <div>
      <div className="mb-[2.5px] text-[11.5px] leading-[16px] text-muted-foreground">{label}</div>
      <div className="flex h-[34px] items-center rounded-[6px] border border-input">
        <button aria-label={`Decrease ${label}`} onClick={onMinus} className="grid h-full w-[36px] place-items-center rounded-l-[6px] hover:bg-muted">
          <MinusGlyph />
        </button>
        <div className="tabular flex-1 text-center text-[13.5px] font-medium">{children ?? value}</div>
        <button aria-label={`Increase ${label}`} onClick={onPlus} className="grid h-full w-[36px] place-items-center rounded-r-[6px] hover:bg-muted">
          <Plus className="size-[15px]" strokeWidth={3.2} />
        </button>
      </div>
    </div>
  );
}

/** Shared duration/stake state and order placement for both trade panels. */
function useTicket(symbol: string, marketSource: 'okx' | 'inhouse', binary = false) {
  const { submitRealTrade, placeTrade, openPosition, accountMode, realBalance, realSettings, siteSettings, state } = useStore();
  const requestBinaryQuote = useServerFn(getBinaryPayoutQuote);
  const real = accountMode === 'real';
  const [duration, setDuration] = useState(binary ? 1 : 5);
  const [stake, setStake] = useState(binary ? 5 : 0.01);
  const [stakeText, setStakeText] = useState(binary ? '5' : '0.01');
  const updateStake = (v: number) => {
    setStake(v);
    setStakeText(String(v));
  };
  const typeStake = (raw: string) => {
    const t = raw.replace(/[^0-9.]/g, "");
    setStakeText(t);
    const n = Number(t);
    if (Number.isFinite(n) && n > 0) setStake(Math.round(n * 100) / 100);
  };
  const trade = async (direction: "buy" | "sell", binaryType?: BinaryContractType, barrier?: number, payoutMultiplier?: number, binaryDurationValue?: number) => {
    if (!binary) {
      const error = await openPosition({ symbol, direction, lots: stake });
      if (error) toast.error(error);
      return;
    }
    if (!binaryType) return;
    try {
      const freshQuote = await requestBinaryQuote({ data: { symbol, type: binaryType, direction, barrier, amount: stake, duration } });
      payoutMultiplier = freshQuote.multiplier;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not refresh the Deriv payout quote');
      return;
    }
    const storedDuration = binary ? binaryType === 'up_down' ? duration * 60 : DURATIONS.reduce((best, value) => Math.abs(value - duration * 2) < Math.abs(best - duration * 2) ? value : best, 5) : duration;
    const payoutDetails = binaryType && payoutMultiplier ? { payoutMultiplier, binaryDurationUnit: binaryType === 'up_down' ? 'm' as const : 't' as const, binaryDurationValue: binaryDurationValue ?? duration } : {};
    if (!real) {
      const error = placeTrade({ symbol, direction, stake, duration: storedDuration, ...(binaryType ? { binaryType, barrier, ...payoutDetails } : {}) });
      if (error) toast.error(error);
      return;
    }
    if (!realSettings.enabled) { toast.error('Live account trading is currently paused by the administrator'); return; }
    if (stake < realSettings.minStake || (realSettings.maxStake > 0 && stake > realSettings.maxStake)) { toast.error(`Minimum stake is ${realSettings.minStake} USDT${realSettings.maxStake > 0 ? `; maximum is ${realSettings.maxStake} USDT` : ''}`); return; }
    if (stake > realSettings.reserveMaxStake) { toast.error(realSettings.reserveMaxStake < realSettings.minStake ? 'Trading is temporarily paused while payout liquidity is replenished' : `Current payout reserve supports stakes up to ${realSettings.reserveMaxStake.toFixed(2)} USDT`); return; }
    if (stake > realBalance) { toast.error('Insufficient available USDT balance'); return; }
    const error = await submitRealTrade({ symbol, direction, stake, duration: storedDuration, marketSource, ...(binaryType ? { binaryType, barrier, ...payoutDetails } : {}) });
    if (error) toast.error(error);
  };
  const disabledReason = !binary && stake > 100 ? 'Maximum position size is 100 lots.' : !real ? null
    : !siteSettings.trading_enabled ? 'Trading is paused by the administrator.'
    : binary && !realSettings.enabled ? 'Real-account trading is paused by the administrator.'
    : !binary && positionMargin(symbol, getQuote(symbol).mid, stake) > (real ? realBalance : state.balances[state.active]) ? `Required margin is ${positionMargin(symbol, getQuote(symbol).mid, stake).toFixed(2)} ${real ? 'USDT' : state.active}.`
    : binary && stake < realSettings.minStake ? `Minimum stake is ${realSettings.minStake} USDT.`
    : binary && realSettings.maxStake > 0 && stake > realSettings.maxStake ? `Maximum real-account stake is ${realSettings.maxStake} USDT.`
    : binary && stake > realSettings.reserveMaxStake && realSettings.reserveMaxStake < realSettings.minStake ? 'Trading is temporarily paused while payout liquidity is replenished.'
    : binary && stake > realSettings.reserveMaxStake ? `Payout reserve currently supports stakes up to ${realSettings.reserveMaxStake.toFixed(2)} USDT.`
    : binary && stake > realBalance ? `Available real-account balance is ${realBalance.toFixed(2)} USDT.`
    : null;
  return {
    duration,
    setDuration,
    stake,
    binary,
    stakeText,
    currency: real ? 'USDT' : state.active,
    real,
    disabledReason,
    insufficientBalance: real && stake > realBalance,
    canTrade: real
      ? siteSettings.trading_enabled && (!binary || realSettings.enabled && stake >= realSettings.minStake && (realSettings.maxStake <= 0 || stake <= realSettings.maxStake) && stake <= realSettings.reserveMaxStake) && (binary ? stake <= realBalance : stake <= 100 && positionMargin(symbol, getQuote(symbol).mid, stake) <= realBalance)
      : siteSettings.trading_enabled && stake >= (binary ? 1 : 0.01) && (binary ? stake <= state.balances[state.active] : stake <= 100 && positionMargin(symbol, getQuote(symbol).mid, stake) <= state.balances[state.active]),
    durationDown: () => setDuration(stepValue(DURATIONS, duration, -1)),
    durationUp: () => setDuration(stepValue(DURATIONS, duration, 1)),
    stakeDown: () => updateStake(stepValue(binary ? STAKE_STEPS : LOT_STEPS, stake, -1)),
    stakeUp: () => updateStake(stepValue(binary ? STAKE_STEPS : LOT_STEPS, stake, 1)),
    typeStake,
    resetStakeText: () => setStakeText(String(stake)),
    trade,
  };
}

function useBinaryPayout(symbol: string, type: BinaryContractType, direction: 'buy' | 'sell', barrier: number, stake: number, duration: number, enabled: boolean) {
  const requestQuote = useServerFn(getBinaryPayoutQuote);
  const [quote, setQuote] = useState<{ payout: number; multiplier: number; quoteAt: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled || !(stake > 0) || !(duration > 0)) { setQuote(null); setError(''); return; }
    let active = true;
    const refresh = async () => {
      setLoading(true);
      try {
        const result = await requestQuote({ data: { symbol, type, direction, barrier, amount: stake, duration } });
        if (active) { setQuote(result); setError(''); }
      } catch (cause) {
        if (active) { setQuote(null); setError(cause instanceof Error ? cause.message : 'Deriv payout is unavailable.'); }
      } finally { if (active) setLoading(false); }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [symbol, type, direction, barrier, stake, duration, enabled, requestQuote]);
  return { quote, loading, error };
}

function StakeInput({ t, className }: { t: ReturnType<typeof useTicket>; className?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <span className={cn("inline-flex items-center", className)} onClick={() => inputRef.current?.focus()}>
      {t.binary ? '' : t.real ? <span className="mr-1">USDT</span> : '$'}
      <input
        ref={inputRef}
        aria-label={t.binary ? 'Stake amount' : 'Lot size'}
        inputMode="decimal"
        value={t.stakeText}
        onChange={(e) => t.typeStake(e.target.value)}
        onBlur={t.resetStakeText}
        className="bg-transparent outline-none"
        style={{ width: `${Math.max(1, t.stakeText.length) * 0.58 + 0.1}em` }}
      />
    </span>
  );
}

function TradePanel({ symbol, marketSource, binary = false, binaryType, setBinaryType, barrier, setBarrier, robot, onPause, onResume, onStop, onOpenScanner }: { symbol: string; marketSource: 'okx' | 'inhouse'; binary?: boolean; binaryType: BinaryContractType; setBinaryType: (type: BinaryContractType) => void; barrier: number; setBarrier: (digit: number) => void; robot: RobotConfig; onPause: () => void; onResume: () => void; onStop: () => void; onOpenScanner: () => void }) {
  useTick();
  const t = useTicket(symbol, marketSource, binary);
  const q = getQuote(symbol);
  const d = getSymbol(symbol).decimals;
  const buyQuote = useBinaryPayout(symbol, binaryType, 'buy', barrier, t.stake, t.duration, binary);
  const sellQuote = useBinaryPayout(symbol, binaryType, 'sell', barrier, t.stake, t.duration, binary);
  const labels = binary ? binaryType === 'even_odd' ? ['EVEN', 'ODD'] : binaryType === 'over_under' ? [`OVER ${barrier}`, `UNDER ${barrier}`] : binaryType === 'matches_differs' ? [`MATCH ${barrier}`, `DIFFER ${barrier}`] : ['UP', 'DOWN'] : ['SELL', 'BUY'];
  const settlementType = binary ? binaryType : undefined;
  const binaryReady = !binary || Boolean(buyQuote.quote && sellQuote.quote);
  if (robot.running && robot.mode === (binary ? 'binary' : 'market')) return <div className="shrink-0 border-t border-border bg-background px-[13px] py-2"><RobotTradeControls robot={robot} onPause={onPause} onResume={onResume} onStop={onStop} compact /></div>;

  return (
    <div className="shrink-0 border-t border-border px-[13px] pb-[8.5px] pt-[8px]">
      <div className="grid grid-cols-2 gap-[7px]">
        {binary ? <label className="text-[9px] text-muted-foreground">Expiry ({binaryType === 'up_down' ? 'minutes' : 'ticks'})<select aria-label={binaryType === 'up_down' ? 'Expiry in minutes' : 'Expiry in ticks'} value={t.duration} onChange={(event) => t.setDuration(Number(event.target.value))} className="h-[34px] w-full rounded-[6px] border border-input bg-background px-2 text-[10px] text-foreground">{(binaryType === 'up_down' ? [1,2,5] : [1,2,3,4,5,10,20,30,50,100]).map(value=><option key={value} value={value}>{value} {binaryType === 'up_down' ? value===1?'minute':'minutes' : value===1?'tick':'ticks'}</option>)}</select></label> : <Stepper label="Duration" value={formatDuration(t.duration)} onMinus={t.durationDown} onPlus={t.durationUp} />}
        <Stepper label={binary ? 'Stake' : 'Lot size'} onMinus={t.stakeDown} onPlus={t.stakeUp}>
          <StakeInput t={t} className="justify-center text-center" />
        </Stepper>
      </div>
      {binary && <div className="mt-2 grid grid-cols-3 gap-1.5"><select aria-label="Binary contract type" value={binaryType} onChange={(event) => { setBinaryType(event.target.value as BinaryContractType); t.setDuration(1); }} className="h-8 rounded-md border border-input bg-background px-2 text-[10px]"><option value="up_down">Rise / Fall</option><option value="over_under">Over / Under</option><option value="even_odd">Even / Odd</option><option value="matches_differs">Matches / Differs</option></select>{['over_under','matches_differs'].includes(binaryType) && <label className="col-span-2 flex items-center gap-1.5 text-[10px] text-muted-foreground">Digit<select aria-label="Select last digit" value={barrier} onChange={(event) => setBarrier(Number(event.target.value))} className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-xs text-foreground">{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}</select></label>}</div>}
      <div className="mt-[4px] flex min-h-[18px] items-center justify-between gap-2">
        <span className="text-[11.5px] text-muted-foreground">{binary ? 'Deriv payout quote' : 'Required margin'}</span>
        <span className="tabular text-right text-[12px] font-bold text-success">{binary ? buyQuote.quote && sellQuote.quote ? `${buyQuote.quote.payout.toFixed(2)} / ${sellQuote.quote.payout.toFixed(2)} USDT` : buyQuote.loading || sellQuote.loading ? 'Updating quote...' : 'Quote unavailable' : `${positionMargin(symbol, q.mid, t.stake).toFixed(2)} ${t.real ? 'USDT' : t.currency}`}</span>
      </div>
      <div className="mt-[3.5px] grid grid-cols-2 gap-[9px]">
        <TradeButton variant="sell" label={labels[1]!} price={binary ? sellQuote.quote ? `${sellQuote.quote.payout.toFixed(2)}` : '...' : t.real && !hasFreshMarketQuote(symbol) ? "?" : q.bid.toFixed(d)} disabled={!t.canTrade || !binaryReady} onClick={() => void t.trade("sell", settlementType, barrier, binary ? sellQuote.quote?.multiplier : undefined, t.duration)} />
        <TradeButton variant="buy" label={labels[0]!} price={binary ? buyQuote.quote ? `${buyQuote.quote.payout.toFixed(2)}` : '...' : t.real && !hasFreshMarketQuote(symbol) ? "?" : q.ask.toFixed(d)} disabled={!t.canTrade || !binaryReady} onClick={() => void t.trade("buy", settlementType, barrier, binary ? buyQuote.quote?.multiplier : undefined, t.duration)} />
      </div>
      {t.disabledReason && <TradeGateNotice message={t.disabledReason} fundingRequired={t.insufficientBalance} compact />}
      <button onClick={onOpenScanner} className="mt-2 h-8 w-full rounded-lg border border-violet-500/30 text-[10px] font-semibold text-violet-600">Open full-page AI scanner</button>
    </div>
  );
}

function TradeGateNotice({ message, fundingRequired, compact = false }: { message: string; fundingRequired: boolean; compact?: boolean }) {
  return <p role="status" className={cn("text-muted-foreground", compact ? "mt-2 text-[10px] leading-[14px]" : "mt-3 px-1 text-[11px] leading-[16px]")}>{message}{fundingRequired && <> <Link to="/deposit" className="font-semibold text-primary underline underline-offset-2">Deposit USDT</Link> and wait for approval to enable real trades.</>}</p>;
}

function TradeButton({ variant, label, price, onClick, disabled = false }: { variant: "buy" | "sell"; label: string; price: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-[31px] items-center justify-between rounded-[9px] px-[10.5px] text-trade-foreground transition-transform active:scale-[0.97]",
        variant === "sell" ? "bg-sell" : "bg-buy",
        disabled && "cursor-not-allowed opacity-45",
      )}
    >
      <span className="text-[14.5px] font-bold leading-none">{label}</span>
      <span className={cn("tabular grid h-[17px] min-w-[61px] place-items-center rounded-full px-[6px] text-[12.5px] font-medium leading-none", variant === "sell" ? "bg-sell-deep" : "bg-buy-deep")}>
        {price}
      </span>
    </button>
  );
}

/* ---------- Desktop "Manual trade" column ---------- */

function RoundStep({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      aria-label={label}
      onClick={onClick}
      className="grid size-[44px] shrink-0 place-items-center rounded-full border border-border bg-background shadow-[0_1px_3px_rgba(0,0,0,0.12)] hover:bg-muted"
    >
      {children}
    </button>
  );
}

function TicketCard({ label, value, onMinus, onPlus }: { label: string; value: ReactNode; onMinus: () => void; onPlus: () => void }) {
  return (
    <div className="rounded-[14px] border border-border px-[13px] pb-[12px] pt-[12px]">
      <div className="text-[13px] leading-[18px] text-muted-foreground">{label}</div>
      <div className="mt-[2px] flex items-center">
        <div className="tabular min-w-0 flex-1 text-[16.5px] font-bold">{value}</div>
        <div className="flex gap-[6px]">
          <RoundStep label={`Decrease ${label}`} onClick={onMinus}>
            <MinusGlyph />
          </RoundStep>
          <RoundStep label={`Increase ${label}`} onClick={onPlus}>
            <Plus className="size-[16px]" strokeWidth={2.6} />
          </RoundStep>
        </div>
      </div>
    </div>
  );
}

function BigTradeButton({ variant, label, price, onClick, disabled = false }: { variant: "buy" | "sell"; label?: string; price: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex h-[60px] w-full items-center justify-between rounded-full pl-[20px] pr-[20px] text-trade-foreground transition-transform active:scale-[0.98]",
        variant === "sell" ? "bg-sell" : "bg-buy",
        disabled && "cursor-not-allowed opacity-45",
      )}
    >
      <span className="text-[17px] font-black leading-none">{label ?? variant.toUpperCase()}</span>
      <span className={cn("tabular grid h-[30px] min-w-[84px] place-items-center rounded-full px-[10px] text-[15px] font-bold leading-none", variant === "sell" ? "bg-sell-deep" : "bg-buy-deep")}>
        {price}
      </span>
    </button>
  );
}

function ManualTrade({ symbol, marketSource, binary = false, binaryType, setBinaryType, barrier, setBarrier, robot, onPause, onResume, onStop, onOpenScanner }: { symbol: string; marketSource: 'okx' | 'inhouse'; binary?: boolean; binaryType: BinaryContractType; setBinaryType: (type: BinaryContractType) => void; barrier: number; setBarrier: (digit: number) => void; robot: RobotConfig; onPause: () => void; onResume: () => void; onStop: () => void; onOpenScanner: () => void }) {
  useTick();
  const t = useTicket(symbol, marketSource, binary);
  const q = getQuote(symbol);
  const d = getSymbol(symbol).decimals;
  const buyQuote = useBinaryPayout(symbol, binaryType, 'buy', barrier, t.stake, t.duration, binary);
  const sellQuote = useBinaryPayout(symbol, binaryType, 'sell', barrier, t.stake, t.duration, binary);
  const binaryReady = !binary || Boolean(buyQuote.quote && sellQuote.quote);
  const labels = binary ? binaryType === 'even_odd' ? ['EVEN', 'ODD'] : binaryType === 'over_under' ? [`OVER ${barrier}`, `UNDER ${barrier}`] : binaryType === 'matches_differs' ? [`MATCH ${barrier}`, `DIFFER ${barrier}`] : ['UP', 'DOWN'] : ['SELL', 'BUY'];
  const settlementType = binary ? binaryType : undefined;
  if (robot.running && robot.mode === (binary ? 'binary' : 'market')) return <aside aria-label="Automated trade controls" className="flex w-[262px] shrink-0 flex-col border-l border-border bg-background px-[13px] pt-[11px]"><h2 className="text-[17px] font-bold">Auto trading</h2><div className="mt-3"><RobotTradeControls robot={robot} onPause={onPause} onResume={onResume} onStop={onStop} /></div></aside>;
  return (
    <aside aria-label="Manual trade" className="flex w-[262px] shrink-0 flex-col overflow-y-auto border-l border-border bg-background px-[15px] pt-[11px]">
      <h2 className="text-[17px] font-bold leading-[22px]">Manual trade</h2>
      <div className="mt-[5px] space-y-[13px]">
        {binary && <div><label className="text-[11px] text-muted-foreground">Contract type<select aria-label="Binary contract type" value={binaryType} onChange={(event) => { const next=event.target.value as BinaryContractType; setBinaryType(next); t.setDuration(1); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-xs"><option value="up_down">Rise / Fall</option><option value="over_under">Over / Under</option><option value="even_odd">Even / Odd</option><option value="matches_differs">Matches / Differs</option></select></label>{['over_under','matches_differs'].includes(binaryType) && <label className="mt-2 flex h-10 items-center justify-between rounded-lg border border-input px-3 text-xs text-muted-foreground">Last digit<select aria-label="Select last digit" value={barrier} onChange={(event) => setBarrier(Number(event.target.value))} className="h-8 rounded-md bg-background px-2 font-mono text-sm text-foreground">{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}</select></label>}</div>}
        {binary ? <label className="block text-[11px] text-muted-foreground">Expiry ({binaryType === 'up_down' ? 'minutes' : 'ticks'})<select aria-label={binaryType === 'up_down' ? 'Expiry in minutes' : 'Expiry in ticks'} value={t.duration} onChange={(event) => t.setDuration(Number(event.target.value))} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-xs">{(binaryType === 'up_down' ? [1,2,5] : [1,2,3,4,5,10,20,30,50,100]).map(value=><option key={value} value={value}>{value} {binaryType==='up_down'?(value===1?'minute':'minutes'):(value===1?'tick':'ticks')}</option>)}</select></label> : <TicketCard label="Duration" value={formatDuration(t.duration)} onMinus={t.durationDown} onPlus={t.durationUp} />}
        <TicketCard label={binary ? 'Stake' : 'Lot size'} value={<StakeInput t={t} />} onMinus={t.stakeDown} onPlus={t.stakeUp} />
      </div>
      <div className="mt-[16px] flex items-center justify-between px-[5px]">
        <span className="text-[13px] text-muted-foreground">{binary ? 'Payout' : 'Required margin'}</span>
        <span className="tabular text-[15px] font-bold text-success">{binary ? buyQuote.quote && sellQuote.quote ? `${buyQuote.quote.payout.toFixed(2)} / ${sellQuote.quote.payout.toFixed(2)} USDT` : buyQuote.loading || sellQuote.loading ? 'Updating...' : 'Unavailable' : `${positionMargin(symbol, q.mid, t.stake).toFixed(2)} ${t.real ? 'USDT' : t.currency}`}</span>
      </div>
      <div className="mt-[10px] space-y-[12px]">
        <BigTradeButton variant="sell" label={labels[1]} price={binary ? sellQuote.quote ? `${sellQuote.quote.payout.toFixed(2)} USDT` : 'Quote...' : t.real && !hasFreshMarketQuote(symbol) ? "?" : q.bid.toFixed(d)} disabled={!t.canTrade || !binaryReady} onClick={() => void t.trade("sell", settlementType, barrier, sellQuote.quote?.multiplier, t.duration)} />
        <BigTradeButton variant="buy" label={labels[0]} price={binary ? buyQuote.quote ? `${buyQuote.quote.payout.toFixed(2)} USDT` : 'Quote...' : t.real && !hasFreshMarketQuote(symbol) ? "?" : q.ask.toFixed(d)} disabled={!t.canTrade || !binaryReady} onClick={() => void t.trade("buy", settlementType, barrier, buyQuote.quote?.multiplier, t.duration)} />
      </div>
      {t.disabledReason && <TradeGateNotice message={t.disabledReason} fundingRequired={t.insufficientBalance} />}
      <button onClick={onOpenScanner} className="mt-3 h-10 w-full rounded-lg border border-violet-500/30 text-xs font-semibold text-violet-600">Open full-page AI scanner</button>
      <p className="mt-[14px] px-[4px] text-[11px] leading-[16px] text-muted-foreground">Crypto contracts use OKX prices. Other listed markets use platform generated prices. These are platform contracts, not exchange orders.</p>
    </aside>
  );
}

