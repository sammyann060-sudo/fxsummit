import { ClientOnly, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Check, ChevronDown, Clock3, Globe2, Pause, Play, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PriceChart, type ChartApi, type ChartKind, type Indicators } from "@/components/app/PriceChart";
import { ChartDrawings, type Drawing, type Tool } from "@/components/app/ChartDrawings";
import { AccountIcon, ChartTypeIcons, SymbolIcon, TVMark, ToolIcons, ToolbarIcons } from "@/components/app/icons";
import { robotSession, useStore, useTick, type RobotConfig, type Trade } from "@/lib/store";
import { buildPracticeHistory, clearMarketQuotes, getQuote, hasFreshMarketQuote, setMarketQuote } from "@/lib/feed";
import { getInhouseMarketHistory, getInhouseMarketQuote } from "@/lib/real-trading.functions";
import { getSymbol } from "@/lib/symbols";
import { InstrumentPicker } from "@/components/app/InstrumentPicker";
import { fmtPrice } from "@/lib/format";
import { binaryLastDigit, DURATIONS, STAKE_STEPS, formatDuration, formatMoney, stepValue, type BinaryContractType } from "@/lib/trading";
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
  const navigate = useNavigate();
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
    if (accountMode !== 'real' || !user) { clearMarketQuotes(); setQuoteStatus('idle'); setQuoteError(''); return; }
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
      void navigate({ to: '/trades' });
    }}
    onPause={() => setRobot({ paused: true })}
    onResume={() => setRobot({ running: true, paused: false })}
    onStop={() => { setRobot({ running: false, paused: false }); setScannerPage(false); }}
  />;

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1">
    {desktop && <DesktopPositionsPanel binary={binary} trades={accountMode === 'demo' ? state.trades : realTrades} />}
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
              {!desktop && !binary && <TradeActivityDock trades={accountMode === 'demo' ? state.trades : realTrades} desktop={desktop} />}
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
        {binary && !desktop && <div className={cn('min-h-0 overflow-y-auto bg-background p-2', digitMode ? 'flex-1' : 'h-[42%] shrink-0')}>
          {digitMode && <BinaryDigitStream standalone symbol={symbol} price={quote.mid} historyPrices={binaryPriceHistory} active={accountMode === 'demo' || quoteStatus === 'connected'} practice={accountMode === 'demo'} desktop={false} contractType={binaryType} barrier={barrier} trades={accountMode === 'demo' ? state.trades : realTrades} onSelectDigit={setBarrier} />}
          <BinaryMobileTransactions trades={accountMode === 'demo' ? state.trades : realTrades} />
        </div>}
      </div>

      {!desktop && (
        <>
          <TradePanel symbol={symbol} marketSource={marketSource} binary={binary} binaryType={binaryType} setBinaryType={setBinaryType} barrier={barrier} setBarrier={setBarrier} robot={state.robot} sessionPl={robotSession(state, accountMode === 'real' ? realTrades : state.trades).pl} onPause={() => setRobot({ paused: true })} onResume={() => setRobot({ running: true, paused: false })} onStop={() => setRobot({ running: false, paused: false })} onOpenScanner={() => setScannerPage(true)} />
          <div className="h-[7px] shrink-0 bg-muted" />
        </>
      )}
      {overlay}
    </div>
    {desktop && <ManualTrade symbol={symbol} marketSource={marketSource} binary={binary} binaryType={binaryType} setBinaryType={setBinaryType} barrier={barrier} setBarrier={setBarrier} robot={state.robot} sessionPl={robotSession(state, accountMode === 'real' ? realTrades : state.trades).pl} onPause={() => setRobot({ paused: true })} onResume={() => setRobot({ running: true, paused: false })} onStop={() => setRobot({ running: false, paused: false })} onOpenScanner={() => setScannerPage(true)} />}
    {binary && (!state.robot.running || state.robot.mode !== 'binary') && <DraggableAiButton onClick={() => setScannerPage(true)} />}
    </div>
  );
}

const AI_BUTTON_POSITION_KEY = 'fx-summit-ai-button-position-v1';

function DraggableAiButton({ onClick }: { onClick: () => void }) {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ pointerId: number; offsetX: number; offsetY: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => {
    const fallback = { x: Math.max(12, window.innerWidth - 76), y: Math.max(12, window.innerHeight - 148) };
    try {
      const saved = localStorage.getItem(AI_BUTTON_POSITION_KEY);
      const parsed = saved ? JSON.parse(saved) as { x?: number; y?: number } : null;
      setPosition({
        x: Math.min(Math.max(8, parsed?.x ?? fallback.x), window.innerWidth - 64),
        y: Math.min(Math.max(8, parsed?.y ?? fallback.y), window.innerHeight - 64),
      });
    } catch { setPosition(fallback); }
    const resize = () => setPosition((current) => current ? { x: Math.min(current.x, window.innerWidth - 64), y: Math.min(current.y, window.innerHeight - 64) } : current);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  return <button
    onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } onClick(); }}
    onPointerDown={(event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      drag.current = { pointerId: event.pointerId, offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, moved: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      const active = drag.current;
      if (!active || active.pointerId !== event.pointerId) return;
      const x = Math.min(Math.max(8, event.clientX - active.offsetX), window.innerWidth - 64);
      const y = Math.min(Math.max(8, event.clientY - active.offsetY), window.innerHeight - 64);
      if (Math.abs(event.movementX) + Math.abs(event.movementY) > 2) active.moved = true;
      if (active.moved) { suppressClick.current = true; setPosition({ x, y }); }
    }}
    onPointerUp={(event) => {
      if (drag.current?.pointerId !== event.pointerId) return;
      if (drag.current.moved) {
        const rect = event.currentTarget.getBoundingClientRect();
        const finalPosition = { x: rect.left, y: rect.top };
        setPosition(finalPosition);
        try { localStorage.setItem(AI_BUTTON_POSITION_KEY, JSON.stringify(finalPosition)); } catch { /* Keep the dragged position for this session. */ }
      }
      drag.current = null;
    }}
    onPointerCancel={() => { drag.current = null; }}
    aria-label="Open AI scanner"
    style={position ? { left: position.x, top: position.y } : undefined}
    className={cn('fixed z-40 grid size-14 touch-none place-items-center rounded-full border-2 border-white/80 bg-gradient-to-br from-violet-500 to-blue-600 text-sm font-black text-white shadow-[0_5px_20px_rgba(72,70,220,.45)] ring-1 ring-violet-300/60 cursor-grab active:cursor-grabbing', !position && 'bottom-[88px] right-3 sm:right-5 md:bottom-5')}
  >AI</button>;
}

function Sep() {
  return <span className="mx-[6px] h-[20px] w-px shrink-0 bg-tv-frame" />;
}

function BinaryMobileTransactions({ trades }: { trades: Trade[] }) {
  useTick();
  const [resetAt, setResetAt] = useState(0);
  const binaryTrades = [...trades].filter((trade) => Boolean(trade.binaryType) && (trade.status === 'active' || trade.openedAt >= resetAt)).sort((a, b) => b.openedAt - a.openedAt);
  const settled = binaryTrades.filter((trade) => trade.status !== 'active');
  const totalStake = binaryTrades.reduce((sum, trade) => sum + trade.stake, 0);
  const totalPayout = settled.reduce((sum, trade) => sum + (trade.payout ?? 0), 0);
  const wins = settled.filter((trade) => trade.status === 'won').length;
  const losses = settled.filter((trade) => trade.status === 'lost').length;
  const profit = settled.reduce((sum, trade) => sum + (trade.payout ?? 0) - trade.stake, 0);
  const money = (value: number) => `${value >= 0 ? '+' : ''}${value.toFixed(2)} USDT`;
  const outcome = (trade: Trade) => trade.status === 'active' ? `Active · closes in ${Math.max(0, Math.ceil((trade.expiresAt - Date.now()) / 1000))}s` : trade.status === 'won' ? `Won · ${money((trade.payout ?? 0) - trade.stake)}` : trade.status === 'draw' ? `Stake returned · ${(trade.payout ?? trade.stake).toFixed(2)} USDT` : `Lost · -${trade.stake.toFixed(2)} USDT`;
  const contract = (trade: Trade) => trade.binaryType === 'even_odd' ? trade.direction === 'buy' ? 'Even' : 'Odd' : trade.binaryType === 'over_under' ? `${trade.direction === 'buy' ? 'Over' : 'Under'} ${trade.barrier ?? 5}` : trade.binaryType === 'matches_differs' ? `${trade.direction === 'buy' ? 'Match' : 'Differ'} ${trade.barrier ?? 5}` : trade.direction === 'buy' ? 'Rise' : 'Fall';
  const detail = (label: string, value: string, tone?: string) => <div className="min-w-0"><p className="text-[11px] leading-4 text-muted-foreground">{label}</p><p className={cn('mt-0.5 truncate text-sm font-semibold tabular-nums', tone)}>{value}</p></div>;
  return <section className="w-full overflow-hidden rounded-xl border border-border bg-background shadow-sm"><header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5"><div><h2 className="text-sm font-bold">Binary transactions</h2><p className="text-[11px] text-muted-foreground">Live contracts and recent results</p></div><div className="flex shrink-0 items-center gap-2"><button type="button" onClick={() => setResetAt(Date.now())} className="rounded-md px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-muted">Reset</button><Link to="/trades" className="rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10">View all</Link></div></header>
    <div className="space-y-2 p-2">{binaryTrades.length ? binaryTrades.map((trade) => {
      const payout = trade.status === 'active' ? trade.stake * (trade.payoutMultiplier ?? 1) : trade.payout ?? 0;
      const pnl = trade.status === 'active' ? undefined : (trade.payout ?? 0) - trade.stake;
      const expiry = trade.binaryDurationValue ? `${trade.binaryDurationValue} ${trade.binaryDurationUnit === 'm' ? trade.binaryDurationValue === 1 ? 'minute' : 'minutes' : trade.binaryDurationValue === 1 ? 'tick' : 'ticks'}` : `${trade.duration}s`;
      const type = trade.binaryType?.replace('_', ' / ') ?? 'Binary';
      return <article key={trade.id} className="overflow-hidden rounded-xl border border-border bg-card">
        <header className="flex items-center justify-between gap-2 bg-teal-50/80 px-3 py-2.5 dark:bg-teal-950/30"><div className="flex min-w-0 items-center gap-2"><span className={cn('grid size-8 shrink-0 place-items-center rounded-full text-[9px] font-black text-white', trade.status === 'active' ? 'bg-destructive' : trade.status === 'won' ? 'bg-blue-500' : 'bg-muted-foreground')}>{trade.symbol}</span><div className="min-w-0"><p className="truncate text-sm font-bold">{trade.symbol} · {type}</p><p className="truncate text-xs font-semibold text-foreground">{contract(trade)}</p></div></div><time className="shrink-0 text-[11px] text-muted-foreground">{new Date(trade.openedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></header>
        <div className="px-3 py-3"><div className="flex items-center justify-between gap-2 border-b border-border pb-2"><span className="rounded-md bg-muted px-2 py-1 text-xs font-bold">USDT</span><span className={cn('text-xs font-bold', trade.status === 'active' ? 'text-primary' : trade.status === 'won' ? 'text-success' : trade.status === 'lost' ? 'text-destructive' : 'text-muted-foreground')}>{outcome(trade)}</span></div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-3 pt-3 sm:grid-cols-3">
            {detail('Total profit/loss', pnl === undefined ? 'Pending' : money(pnl), pnl === undefined ? 'text-muted-foreground' : pnl > 0 ? 'text-success' : pnl < 0 ? 'text-destructive' : undefined)}
            {detail('Contract value', `${payout.toFixed(2)} USDT`)}
            {detail('Stake', `${trade.stake.toFixed(2)} USDT`)}
            {detail('Potential payout', `${payout.toFixed(2)} USDT`)}
            {detail('Expiry', expiry)}
            {detail('Direction', trade.direction.toUpperCase())}
            {detail('Entry price', fmtPrice(trade.symbol, trade.entry))}
            {detail('Exit price', trade.close === undefined ? 'Pending' : fmtPrice(trade.symbol, trade.close))}
            {trade.barrier !== undefined && detail('Barrier digit', String(trade.barrier))}
          </div>
        </div>
      </article>;
    }) : <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">Your binary transactions will appear here after you place a trade.</p>}</div>
    <footer className="border-t border-border bg-muted/30 p-3"><h3 className="mb-2 text-sm font-bold">Session summary</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{[['Total stake', `${totalStake.toFixed(2)} USDT`], ['Total payout', `${totalPayout.toFixed(2)} USDT`], ['No. of runs', String(binaryTrades.length)], ['Contracts lost', String(losses)], ['Contracts won', String(wins)], ['Total profit/loss', money(profit)]].map(([label, value], index) => <div key={label} className="rounded-lg bg-background px-2.5 py-2"><p className="text-[11px] leading-4 text-muted-foreground">{label}</p><p className={cn('mt-0.5 text-sm font-bold tabular-nums', index === 5 ? profit > 0 ? 'text-success' : profit < 0 ? 'text-destructive' : '' : '')}>{value}</p></div>)}</div></footer>
  </section>;
}

function DesktopPositionsPanel({ binary = false, trades }: { binary?: boolean; trades: Trade[] }) {
  const { closePosition } = useStore();
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const [visible, setVisible] = useState(true);
  const [resetAt, setResetAt] = useState(0);
  const open = trades.filter((trade) => trade.status === 'active').sort((a, b) => b.openedAt - a.openedAt);
  const closed = [...trades].filter((trade) => trade.status !== 'active' && trade.openedAt >= resetAt).sort((a, b) => b.openedAt - a.openedAt);
  const total = trades.reduce((sum, trade) => {
    const stake = trade.positionMode ? trade.margin ?? trade.stake : trade.stake;
    if (trade.status !== 'active') return sum + (trade.payout ?? 0) - stake;
    if (trade.positionMode && (!trade.real || hasFreshMarketQuote(trade.symbol))) return sum + positionPnl(trade.symbol, trade.direction, trade.lots ?? 0, trade.entry, getQuote(trade.symbol).mid);
    return sum;
  }, 0);
  if (binary) return <aside className="flex h-full min-h-0 w-[min(340px,30vw)] min-w-[270px] shrink-0 flex-col border-r border-border bg-background"><div className="min-h-0 flex-1 overflow-y-auto p-2"><BinaryMobileTransactions trades={trades} /></div></aside>;
  if (!visible) return <button type="button" onClick={() => setVisible(true)} className="flex h-full w-8 shrink-0 items-center justify-center border-r border-border bg-background text-xs font-bold text-muted-foreground hover:bg-muted"><span className="[writing-mode:vertical-rl]">{binary ? 'Trades' : 'Positions'}</span></button>;
  const list = tab === 'open' ? open : closed;
  return <aside className="flex h-full min-h-0 w-[min(300px,24vw)] min-w-[250px] shrink-0 flex-col border-r border-border bg-background">
    <header className="flex h-[60px] shrink-0 items-center justify-between border-b border-border px-4"><h2 className="text-base font-bold">{binary ? 'Trades' : 'Positions'}</h2><div className="flex items-center gap-2"><button type="button" onClick={() => setResetAt(Date.now())} className="text-xs font-semibold text-muted-foreground">Reset</button><Link to="/trades" className="text-xs font-semibold text-primary">All trades</Link><button type="button" aria-label="Hide positions panel" onClick={() => setVisible(false)} className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted"><X className="size-4"/></button></div></header>
    <div className="grid h-12 shrink-0 grid-cols-2 border-b border-border"><button onClick={() => setTab('open')} className={cn('border-b-2 text-sm font-semibold', tab === 'open' ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground')}>Open <span className="ml-1 text-xs">{open.length}</span></button><button onClick={() => setTab('closed')} className={cn('border-b-2 text-sm font-semibold', tab === 'closed' ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground')}>Closed <span className="ml-1 text-xs">{closed.length}</span></button></div>
    <div className="min-h-0 flex-1 overflow-y-auto p-2">
      {!list.length ? <p className="px-3 py-8 text-center text-xs text-muted-foreground">{tab === 'open' ? (binary ? 'No open trades' : 'No open positions') : 'No closed trades yet'}</p> : <div className="space-y-2">{list.slice(0, 100).map((trade) => {
        const stake = trade.positionMode ? trade.margin ?? trade.stake : trade.stake;
        const price = !trade.real || hasFreshMarketQuote(trade.symbol) ? getQuote(trade.symbol).mid : undefined;
        const pnl = trade.status === 'active' ? trade.positionMode && price !== undefined ? positionPnl(trade.symbol, trade.direction, trade.lots ?? 0, trade.entry, price) : undefined : (trade.payout ?? 0) - stake;
        const remaining = Math.max(0, Math.ceil((trade.expiresAt - Date.now()) / 1000));
        return <article key={trade.id} className="rounded-xl border border-border bg-card px-3 py-3">
          <div className="flex items-start gap-2"><SymbolIcon symbol={trade.symbol} className="mt-0.5 size-8 shrink-0 text-[9px]"/><div className="min-w-0 flex-1"><div className="flex items-center justify-between gap-2"><b className="truncate text-xs">{trade.symbol}</b><span className="shrink-0 text-[10px] text-muted-foreground">{trade.positionMode ? `${trade.lots?.toFixed(2) ?? '0.00'} lots` : `${trade.stake.toFixed(2)} USDT`}</span></div><div className="mt-1 flex items-center justify-between gap-2"><span className={cn('text-[10px] font-semibold', trade.direction === 'buy' ? 'text-success' : 'text-destructive')}>{trade.direction.toUpperCase()}</span><span className={cn('text-xs font-bold tabular-nums', pnl === undefined ? 'text-muted-foreground' : pnl > 0 ? 'text-success' : pnl < 0 ? 'text-destructive' : 'text-muted-foreground')}>{pnl === undefined ? trade.status === 'active' ? trade.positionMode ? 'Price unavailable' : `Closes in ${remaining}s` : '—' : `${pnl > 0 ? '+' : ''}${pnl.toFixed(2)} USDT`}</span></div><div className="mt-1 text-[10px] text-muted-foreground">Entry {fmtPrice(trade.symbol, trade.entry)}{trade.close === undefined ? '' : ` · Exit ${fmtPrice(trade.symbol, trade.close)}`}</div></div></div>
          {trade.positionMode && trade.status === 'active' && <button type="button" onClick={() => void closePosition(trade.id).then((error) => error && toast.error(error))} className="mt-2 w-full rounded-lg border border-border py-1.5 text-[10px] font-bold hover:bg-muted">Close position</button>}
        </article>;
      })}</div>}
    </div>
    <footer className="shrink-0 border-t border-border px-4 py-3"><div className="text-[10px] font-semibold text-muted-foreground">{open.length} open {binary ? 'trade' : 'position'}{open.length === 1 ? '' : 's'}</div><div className="mt-1 flex items-center justify-between text-xs font-bold"><span>Total P/L</span><span className={cn('tabular-nums', total > 0 ? 'text-success' : total < 0 ? 'text-destructive' : 'text-muted-foreground')}>{total >= 0 ? '+' : ''}{total.toFixed(2)} USDT</span></div></footer>
  </aside>;
}

function RobotTradeControls({ robot, sessionPl, onPause, onResume, onStop, compact = false }: { robot: RobotConfig; sessionPl: number; onPause: () => void; onResume: () => void; onStop: () => void; compact?: boolean }) {
  return <div className={cn('rounded-xl border border-primary/30 bg-background', compact ? 'px-3 py-2.5' : 'p-4')}>
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0"><div className="flex items-center gap-2 text-xs font-bold"><span className={cn('size-2 rounded-full', robot.paused ? 'bg-amber-400' : 'animate-pulse bg-emerald-500')} />{robot.paused ? 'Auto trading paused' : 'Auto trading active'}</div><p className="mt-1 truncate text-[10px] text-muted-foreground">{robot.symbol} · {robot.mode === 'binary' ? robot.binaryType.replace('_', ' / ') : `${robot.lots.toFixed(2)} lots`} · {robot.strategy} strategy</p></div>
      <div className="flex shrink-0 gap-2">{robot.paused ? <button onClick={onResume} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-bold text-primary-foreground"><Play className="size-3.5" /> Resume</button> : <button onClick={onPause} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold"><Pause className="size-3.5" /> Pause</button>}<button onClick={onStop} className="h-9 rounded-lg bg-destructive px-3 text-xs font-bold text-destructive-foreground">Stop</button></div>
    </div>
    <p className="mt-2 text-[10px] text-muted-foreground">Session P/L: <span className={sessionPl < 0 ? 'text-destructive' : 'text-success'}>{sessionPl >= 0 ? '+' : ''}{sessionPl.toFixed(2)} USDT</span> · Stop loss {robot.stopLoss} · Take profit {robot.takeProfit} USDT</p>
    {!compact && <p className="mt-2 text-[10px] leading-4 text-muted-foreground">Pausing or stopping prevents new orders. An open binary contract settles at expiry; an open market position remains available to close from Trade Activity.</p>}
  </div>;
}

type ScannerConfig = Pick<RobotConfig, 'symbol' | 'strategy' | 'stake' | 'lots' | 'binaryType' | 'barrier' | 'binaryDurationUnit' | 'binaryDurationValue' | 'stopLoss' | 'takeProfit' | 'scannerMode' | 'recoveryMultiplier'>;

function ScannerChooser({ onClose, onChoose }: { onClose: () => void; onChoose: (view: 'entry' | 'pro') => void }) {
  return <main className="fixed inset-0 z-[70] grid place-items-center bg-slate-950/75 p-4 backdrop-blur-[2px]"><section className="w-full max-w-[560px] overflow-hidden rounded-[24px] border border-sky-300/30 bg-[#eef2f5] shadow-[0_20px_70px_rgba(0,0,0,.55)]"><header className="flex items-center justify-between bg-gradient-to-r from-[#101d3d] to-[#153d7f] px-5 py-4 text-white"><h1 className="text-xl font-black">AI Scanner</h1><button onClick={onClose} aria-label="Close AI scanner" className="grid size-9 place-items-center rounded-full hover:bg-white/10"><X className="size-5" /></button></header><div className="p-3 sm:p-4"><p className="py-2 text-center font-serif text-sm italic text-[#6d6357]">Choose how you want to scan and trade.</p><button onClick={() => onChoose('entry')} className="flex w-full items-center gap-3 border border-[#e5ddd0] bg-[#fbf8f2] px-4 py-4 text-left hover:bg-white sm:py-5"><span className="grid size-10 shrink-0 place-items-center rounded-full border border-[#d5c8b2] font-serif font-bold text-[#88744f]">1</span><span className="min-w-0 flex-1"><span className="block font-serif text-xl font-bold text-[#1c2434]">Entry Scanner</span><span className="mt-0.5 block text-xs text-[#766f65]">Review one market and configure its scanner before trading.</span></span><span className="text-xl text-[#a58d61]">→</span></button><button onClick={() => onChoose('pro')} className="flex w-full items-center gap-3 border-x border-b border-[#e5ddd0] bg-[#fbf8f2] px-4 py-4 text-left hover:bg-white sm:py-5"><span className="grid size-10 shrink-0 place-items-center rounded-full border border-[#d5c8b2] font-serif font-bold text-[#88744f]">2</span><span className="min-w-0 flex-1"><span className="block font-serif text-xl font-bold text-[#1c2434]">Pro AI</span><span className="mt-0.5 block text-xs leading-5 text-[#766f65]">Scan the selected market and apply your session and recovery settings.</span></span><span className="text-xl text-[#a58d61]">→</span></button></div></section></main>;
}

function ProScannerSetup({ binary, binaryType, onContractChange, barrier, onBarrierChange, expiry, setExpiry, symbol, prices, practice, stake, setStake, lots, setLots, stopLoss, setStopLoss, takeProfit, setTakeProfit, recoveryMultiplier, setRecoveryMultiplier, strategyPreference, setStrategyPreference, minSamples, onBack, onStart }: { binary: boolean; binaryType: BinaryContractType; onContractChange: (type: BinaryContractType) => void; barrier: number; onBarrierChange: (digit: number) => void; expiry: number; setExpiry: (value: number) => void; symbol: string; prices: number[]; practice: boolean; stake: number; setStake: (value: number) => void; lots: number; setLots: (value: number) => void; stopLoss: number; setStopLoss: (value: number) => void; takeProfit: number; setTakeProfit: (value: number) => void; recoveryMultiplier: number; setRecoveryMultiplier: (value: number) => void; strategyPreference: 'auto' | RobotConfig['strategy']; setStrategyPreference: (value: 'auto' | RobotConfig['strategy']) => void; minSamples: boolean; onBack: () => void; onStart: () => void }) {
  return <main className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-slate-950/75 p-3 backdrop-blur-[2px] sm:p-5"><section className="w-full max-w-[560px] rounded-[22px] border border-cyan-300/50 bg-[#061326] p-3 text-slate-100 shadow-[0_0_22px_rgba(34,211,238,.4)] sm:p-4"><header className="flex items-center justify-between"><h1 className="text-2xl font-black">Pro <span className="text-cyan-300">AI</span></h1><button onClick={onBack} className="rounded-lg border border-cyan-400/70 px-3 py-2 text-[10px] font-bold tracking-[.18em] text-cyan-300">BACK</button></header><div className="flex justify-center py-3"><div className="relative grid size-32 place-items-center rounded-full border-2 border-dashed border-cyan-400/70 shadow-[0_0_20px_rgba(34,211,238,.25)]"><div className="absolute inset-2 rounded-full border border-cyan-300/80 bg-[radial-gradient(circle_at_35%_35%,rgba(34,211,238,.28),rgba(4,18,38,.15)_62%)]"/><Globe2 className="relative size-14 text-cyan-300" strokeWidth={1.2}/><span className="absolute -bottom-1 rounded-full bg-[#061326] px-2 text-[9px] font-bold tracking-[.2em] text-cyan-200">PRO AI</span></div></div><p className="mb-3 text-center text-[11px] text-cyan-100/70">{binary ? 'Volatility & digit indices' : 'Market positions'} · {prices.length.toLocaleString()} price samples · {practice ? 'Demo' : 'Live'}</p><fieldset className="rounded-xl border border-cyan-700/60 bg-[#0b1a2c] p-3"><legend className="px-2 text-[10px] font-black tracking-[.16em] text-cyan-300">SESSION SETTINGS</legend><div className="grid grid-cols-2 gap-2.5">{binary ? <ProNumberField label="BASE STAKE (USDT)" value={stake} min={1} step={1} onChange={setStake}/> : <ProNumberField label="BASE LOT SIZE" value={lots} min={0.01} step={0.01} onChange={setLots}/>} {binary && <><label className="min-w-0 text-[9px] font-bold tracking-wide text-slate-400">CONTRACT<select value={binaryType} onChange={(event) => { const next = event.target.value as BinaryContractType; onContractChange(next); setExpiry(1); }} className="mt-1 h-11 w-full rounded-lg border border-cyan-900 bg-[#07111f] px-3 text-sm text-white"><option value="up_down">Rise / Fall</option><option value="over_under">Over / Under</option><option value="even_odd">Even / Odd</option><option value="matches_differs">Matches / Differs</option></select></label>{['over_under', 'matches_differs'].includes(binaryType) && <label className="min-w-0 text-[9px] font-bold tracking-wide text-slate-400">BARRIER DIGIT<select value={barrier} onChange={(event) => onBarrierChange(Number(event.target.value))} className="mt-1 h-11 w-full rounded-lg border border-cyan-900 bg-[#07111f] px-3 font-mono text-sm text-white">{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}</select></label>}<label className="min-w-0 text-[9px] font-bold tracking-wide text-slate-400">EXPIRY (TICKS)<select value={expiry} onChange={(event) => setExpiry(Number(event.target.value))} className="mt-1 h-11 w-full rounded-lg border border-cyan-900 bg-[#07111f] px-3 text-sm text-white">{[1, 2, 3, 4, 5, 10, 20, 50, 100].map((value) => <option key={value} value={value}>{value} {value === 1 ? 'tick' : 'ticks'}</option>)}</select></label></>}<ProNumberField label="RECOVERY MULTIPLIER" value={recoveryMultiplier} min={1} max={5} step={0.1} onChange={setRecoveryMultiplier}/><ProNumberField label="TAKE PROFIT (USDT)" value={takeProfit} min={0} step={1} onChange={setTakeProfit}/><ProNumberField label="STOP LOSS (USDT)" value={stopLoss} min={0} step={1} onChange={setStopLoss}/></div><label className="mt-2.5 block text-[9px] font-bold tracking-wider text-slate-400">SCAN STRATEGY<select value={strategyPreference} onChange={(event) => setStrategyPreference(event.target.value as typeof strategyPreference)} className="mt-1 h-10 w-full rounded-lg border border-cyan-900 bg-[#07111f] px-3 text-xs text-white"><option value="auto">Auto select from scan results</option><option value="trend">Trend following</option><option value="reverse">Reversal strategy</option><option value="random">Random direction</option></select></label></fieldset><div className="mt-3 rounded-lg bg-[#0c2032] px-3 py-2 text-center text-[11px] text-cyan-100">{binary ? `${symbol} · ${symbol ? 'Binary' : ''} · Base stake ${stake.toFixed(2)} USDT` : `${symbol} · ${lots.toFixed(2)} lots · estimated margin ${positionMargin(symbol, getQuote(symbol).mid, lots).toFixed(2)} USDT`}</div><button onClick={onStart} disabled={!minSamples} className="mt-3 h-12 w-full rounded-xl bg-gradient-to-r from-cyan-400 to-teal-300 text-sm font-black text-[#041426] shadow-[0_0_16px_rgba(34,211,238,.28)] disabled:opacity-45">Scan &amp; start</button><p className="mt-2 text-center text-[9px] text-slate-400">Pro AI uses configured market rules and recovery sizing; no external AI model is connected.</p></section></main>;
}

function ProNumberField({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max?: number; step: number; onChange: (value: number) => void }) {
  return <label className="min-w-0 text-[9px] font-bold tracking-wide text-slate-400">{label}<EditableNumberInput value={value} min={min} max={max} step={step} onValueChange={onChange} className="mt-1 h-11 w-full rounded-lg border border-cyan-900 bg-[#07111f] px-3 font-mono text-sm text-white outline-none focus:border-cyan-400"/></label>;
}

function EditableNumberInput({ value, min, max, step, onValueChange, onEditing, className }: { value: number; min: number; max?: number; step: number; onValueChange: (value: number) => void; onEditing?: () => void; className: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const parsed = draft.trim() === '' ? min : Number(draft);
    const bounded = Math.min(max ?? Number.MAX_SAFE_INTEGER, Math.max(min, Number.isFinite(parsed) ? parsed : min));
    const precision = step.toString().split('.')[1]?.length ?? 0;
    const scale = 10 ** precision;
    const normalized = Number((Math.round(bounded * scale) / scale).toFixed(precision));
    setDraft(String(normalized));
    onValueChange(normalized);
  };
  return <input type="text" inputMode={step < 1 ? 'decimal' : 'numeric'} value={draft} onChange={(event) => { setDraft(event.target.value.replace(/[^0-9.]/g, '')); onEditing?.(); }} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} className={className} />;
}

function ProScannerDashboard({ binary, symbol, robot, running, paused, session, trades, onBack, onPause, onResume, onStop }: { binary: boolean; symbol: string; robot: RobotConfig; running: boolean; paused: boolean; session: ReturnType<typeof robotSession>; trades: Trade[]; onBack: () => void; onPause: () => void; onResume: () => void; onStop: () => void }) {
  useTick();
  const tpProgress = robot.takeProfit > 0 ? Math.min(100, Math.max(0, session.pl / robot.takeProfit * 100)) : 0;
  const slProgress = robot.stopLoss > 0 ? Math.min(100, Math.max(0, -session.pl / robot.stopLoss * 100)) : 0;
  const contracts = [...trades].filter((trade) => trade.byRobot && trade.binaryType && trade.openedAt >= (robot.startedAt ?? 0)).sort((a, b) => b.openedAt - a.openedAt);
  const active = contracts.find((trade) => trade.status === 'active');
  const landed = contracts.find((trade) => trade.status !== 'active');
  const ticks = robot.binaryDurationUnit === 't' ? Math.max(1, robot.binaryDurationValue) : 0;
  const ticksLeft = active && ticks ? Math.max(0, Math.ceil((active.expiresAt - Date.now()) / 1000)) : 0;
  const ticksDone = active && ticks ? Math.min(ticks, Math.max(0, ticks - ticksLeft)) : 0;
  const currentQuote = active && (!active.real || hasFreshMarketQuote(active.symbol)) ? getQuote(active.symbol).mid : undefined;
  const contractLabel = binary ? robot.binaryType === 'over_under' ? `Over ${robot.barrier} / Under ${robot.barrier}` : robot.binaryType === 'even_odd' ? 'Even / Odd' : robot.binaryType === 'matches_differs' ? `Match ${robot.barrier} / Differ` : 'Rise / Fall' : `${symbol} · ${robot.lots.toFixed(2)} lots`;
  return <main className="fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-slate-950/75 p-3 backdrop-blur-[2px] sm:p-5"><section className="w-full max-w-[560px] rounded-[22px] border border-cyan-300/60 bg-[#061326] p-3 text-slate-100 shadow-[0_0_22px_rgba(34,211,238,.45)] sm:p-4">
    <header className="flex items-center justify-between"><h1 className="text-2xl font-black">Pro <span className="text-cyan-300">AI</span></h1><button onClick={onBack} className="rounded-lg border border-cyan-400/70 px-3 py-2 text-[10px] font-bold tracking-[.18em] text-cyan-300">BACK</button></header>
    <div className="flex flex-col items-center py-3"><div className="relative grid size-32 place-items-center rounded-full border-2 border-dashed border-cyan-400/70 shadow-[0_0_20px_rgba(34,211,238,.25)]"><div className={cn('absolute inset-2 rounded-full border border-cyan-300/80 bg-[radial-gradient(circle_at_35%_35%,rgba(34,211,238,.28),rgba(4,18,38,.15)_62%)]', running && !paused && 'animate-pulse')}/><Globe2 className="relative size-14 text-cyan-300" strokeWidth={1.2}/><span className="absolute rounded-full bg-[#061326] px-2 text-[9px] font-black tracking-[.18em] text-cyan-200">{!running ? 'STOPPED' : paused ? 'PAUSED' : 'SCANNING'}</span></div><p className="mt-2 text-center text-[10px] text-cyan-100/75">{!running ? 'The scanner has stopped. Review results or return to manual trading.' : paused ? 'Automatic orders are paused.' : 'Watching live markets for a qualifying entry…'}</p></div>
    <p className="mb-2 text-center text-xs font-bold text-cyan-100">{contractLabel}</p>
    {binary && robot.binaryDurationUnit === 't' && <section className="mb-3 rounded-xl border border-cyan-500/50 bg-[#071626] p-3"><div className="flex items-center justify-between"><div><div className="text-[9px] font-black tracking-[.16em] text-cyan-300">LIVE TICK TRACKER</div><div className="mt-1 text-sm font-bold">{active ? `Tick ${ticksDone} of ${ticks}` : running ? `Waiting for next ${ticks}-tick contract` : 'No active contract'}</div></div><div className="text-right"><div className="text-[9px] text-slate-400">{active ? `${ticksLeft} ticks remaining` : 'Expiry'}</div><div className="font-mono text-sm font-bold text-white">{active && currentQuote !== undefined ? fmtPrice(active.symbol, currentQuote) : '—'}</div></div></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-teal-300 transition-[width]" style={{ width: `${active && ticks ? ticksDone / ticks * 100 : 0}%` }}/></div><div className="mt-2 flex flex-wrap justify-between gap-1 text-[9px] text-slate-400"><span>{currentQuote !== undefined ? `Current last digit: ${binaryLastDigit(currentQuote)}` : 'Current last digit: —'}</span><span>{landed ? `Last landed ${fmtPrice(landed.symbol, landed.close ?? landed.entry)} · digit ${binaryLastDigit(landed.close ?? landed.entry)} · ${landed.status.toUpperCase()}` : 'Final landing appears when contract settles'}</span></div></section>}
    <div className="rounded-xl border border-cyan-900 bg-[#071626] p-3"><div className="grid grid-cols-3 text-center"><div><div className="text-[10px] text-slate-400">Wins</div><div className="mt-1 text-lg font-black text-cyan-300">{session.wins}</div></div><div><div className="text-[10px] text-slate-400">Losses</div><div className="mt-1 text-lg font-black text-pink-400">{session.losses}</div></div><div><div className="text-[10px] text-slate-400">Profit / Loss</div><div className={cn('mt-1 text-base font-black', session.pl >= 0 ? 'text-teal-300' : 'text-pink-400')}>{session.pl.toFixed(2)} USDT</div></div></div><div className="mt-3 flex justify-between text-[9px] text-slate-400"><span>TP {robot.takeProfit} USDT</span><b>{tpProgress.toFixed(0)}%</b><span>SL {robot.stopLoss} USDT</span><b>{slProgress.toFixed(0)}%</b></div><div className="mt-1 grid grid-cols-2 gap-2"><div className="h-1.5 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-teal-400" style={{ width: `${tpProgress}%` }}/></div><div className="h-1.5 overflow-hidden rounded-full bg-slate-800"><div className="h-full rounded-full bg-pink-500" style={{ width: `${slProgress}%` }}/></div></div></div>
    <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]"><div className="rounded-lg bg-[#0b1a2c] px-3 py-2 text-slate-400">Base {binary ? `${robot.stake.toFixed(2)} USDT` : `${robot.lots.toFixed(2)} lots`}</div><div className="rounded-lg bg-[#0b1a2c] px-3 py-2 text-slate-400">Recovery ×{robot.recoveryMultiplier.toFixed(1)}</div></div><div className="mt-3 flex gap-2">{running && (paused ? <button onClick={onResume} className="h-11 flex-1 rounded-xl border border-cyan-500/60 text-xs font-bold text-cyan-200">Resume Pro AI</button> : <button onClick={onPause} className="h-11 flex-1 rounded-xl border border-cyan-500/60 text-xs font-bold text-cyan-200">Pause Pro AI</button>)}{running && <button onClick={onStop} className="h-11 flex-[1.4] rounded-xl border border-pink-500 bg-pink-950/60 text-xs font-black tracking-[.12em] text-pink-100 shadow-[0_0_12px_rgba(236,72,153,.35)]">■ &nbsp; STOP PRO AI</button>}{!running && <button onClick={onBack} className="h-11 w-full rounded-xl bg-gradient-to-r from-cyan-400 to-teal-300 text-xs font-black text-[#041426]">Return to trading</button>}</div>
  </section></main>;
}
function MarketScannerPage({ binary, symbol, prices, price, binaryType, barrier, practice, running, paused, robot, trades, onSelectDigit, onSymbolChange, onContractChange, onBarrierChange, onBack, onStart, onPause, onResume, onStop }: { binary: boolean; symbol: string; prices: number[]; price: number; binaryType: BinaryContractType; barrier: number; practice: boolean; running: boolean; paused: boolean; robot: RobotConfig; trades: Trade[]; onSelectDigit: (digit: number) => void; onSymbolChange: (symbol: string) => void; onContractChange: (type: BinaryContractType) => void; onBarrierChange: (digit: number) => void; onBack: () => void; onStart: (config: ScannerConfig) => void; onPause: () => void; onResume: () => void; onStop: () => void }) {
  const { state } = useStore();
  useTick();
  const [view, setView] = useState<'choose' | 'entry' | 'pro' | 'pro_running'>('choose');
  const [scanResult, setScanResult] = useState<{ trend: number; reverse: number; strategy: RobotConfig['strategy']; direction: 'bullish' | 'bearish' } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [stake, setStake] = useState(robot.stake);
  const [lots, setLots] = useState(robot.lots);
  const [stopLoss, setStopLoss] = useState(robot.stopLoss);
  const [takeProfit, setTakeProfit] = useState(robot.takeProfit);
  const [recoveryMultiplier, setRecoveryMultiplier] = useState(robot.recoveryMultiplier);
  const [expiry, setExpiry] = useState(1);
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
  const proScanAndStart = () => {
    if (prices.length < 10) { toast.error('The scanner needs at least 10 recent ticks'); return; }
    const trend = backtestWinRate(prices, 'trend');
    const reverse = backtestWinRate(prices, 'reverse');
    const strategy = strategyPreference === 'auto' ? trend >= reverse ? 'trend' : 'reverse' : strategyPreference;
    setView('pro_running');
    onStart({ symbol, strategy, stake, lots, binaryType, barrier, binaryDurationUnit: 't', binaryDurationValue: expiry, stopLoss, takeProfit, scannerMode: 'pro', recoveryMultiplier });
  };
  if (view === 'choose') return <ScannerChooser onClose={onBack} onChoose={setView} />;
  if (view === 'pro') return <ProScannerSetup binary={binary} binaryType={binaryType} onContractChange={onContractChange} barrier={barrier} onBarrierChange={onBarrierChange} expiry={expiry} setExpiry={setExpiry} symbol={symbol} prices={prices} practice={practice} stake={stake} setStake={setStake} lots={lots} setLots={setLots} stopLoss={stopLoss} setStopLoss={setStopLoss} takeProfit={takeProfit} setTakeProfit={setTakeProfit} recoveryMultiplier={recoveryMultiplier} setRecoveryMultiplier={setRecoveryMultiplier} strategyPreference={strategyPreference} setStrategyPreference={setStrategyPreference} minSamples={prices.length >= 10} onBack={() => setView('choose')} onStart={proScanAndStart} />;
  if (view === 'pro_running' || running && robot.scannerMode === 'pro') return <ProScannerDashboard binary={binary} symbol={robot.symbol} robot={robot} running={running} paused={paused} session={robotSession(state, trades)} trades={trades} onBack={onBack} onPause={onPause} onResume={onResume} onStop={onStop} />;
  const details: [string, string][] = [
    ['Market mode', binary ? 'Binary contract' : 'Market position'],
    ...(binary ? [['Contract', binaryType === 'up_down' ? 'Rise / Fall' : binaryType.replace('_', ' / ')], ['Digit barrier', ['over_under', 'matches_differs'].includes(binaryType) ? String(barrier) : 'Not used'], ['Expiry', `${expiry} ${binaryType === 'up_down' ? expiry === 1 ? 'minute' : 'minutes' : expiry === 1 ? 'tick' : 'ticks'}`], ['Stake per trade', `${stake.toFixed(2)} USDT`]] as [string, string][] : [['Lot size', `${lots.toFixed(2)} lots`], ['Est. margin', `${positionMargin(symbol, price, lots).toFixed(2)} USDT`], ['Position', 'Open until closed']] as [string, string][]),
    ['Strategy', strategyPreference === 'auto' ? 'Select best scan score' : strategyPreference], ['Current quote', price.toFixed(3)], ['Price history', `${prices.length.toLocaleString()} samples`], ['Account', practice ? 'Demo' : 'Live'], ['Risk limits', `-${stopLoss} / +${takeProfit} USDT`],
  ];
  return <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4"><button onClick={() => setView('choose')} aria-label="Back to scanner choices" className="grid size-9 place-items-center rounded-full hover:bg-muted"><ArrowLeft className="size-5" /></button><div className="min-w-0 flex-1"><h1 className="text-base font-bold">Entry Scanner</h1><p className="truncate text-[10px] text-muted-foreground">Rules based analysis · {practice ? 'Demo prices' : 'Live prices'}</p></div><span className="rounded-full bg-violet-500/10 px-2.5 py-1 text-[10px] font-bold text-violet-600">ENTRY</span></header>
    <div className="min-h-0 flex-1 overflow-y-auto"><div className="mx-auto max-w-3xl space-y-4 px-4 py-4 sm:px-6">
      <section className="rounded-2xl border border-border bg-card p-4"><div className="flex items-start justify-between gap-3"><div><h2 className="text-sm font-bold">Scanner configuration</h2><p className="mt-1 text-[11px] text-muted-foreground">Edit these settings before scanning. The scan uses the selected instrument.</p></div><span className="rounded-full bg-success-soft px-2 py-1 text-[9px] font-bold text-success">{symbol}</span></div>
        <label className="mt-4 block text-[10px] font-medium text-muted-foreground">Instrument<InstrumentPicker robot binaryOnly={binary} symbol={symbol} onChange={(next) => { onSymbolChange(next); invalidate(); }} /></label>
        {binary ? <div className="mt-3 grid grid-cols-2 gap-2"><label className="text-[10px] font-medium text-muted-foreground">Contract<select value={binaryType} onChange={(event) => { const next = event.target.value as BinaryContractType; onContractChange(next); setExpiry(1); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs"><option value="up_down">Rise / Fall</option><option value="over_under">Over / Under</option><option value="even_odd">Even / Odd</option><option value="matches_differs">Matches / Differs</option></select></label>{['over_under', 'matches_differs'].includes(binaryType) && <label className="text-[10px] font-medium text-muted-foreground">Barrier digit<select value={barrier} onChange={(event) => { onBarrierChange(Number(event.target.value)); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 font-mono text-xs">{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}</select></label>}<label className="text-[10px] font-medium text-muted-foreground">Expiry (ticks)<select aria-label="Expiry in ticks" value={expiry} onChange={(event) => { setExpiry(Number(event.target.value)); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs">{[1, 2, 3, 4, 5, 10, 20, 50, 100].map((value) => <option key={value} value={value}>{value} {value === 1 ? 'tick' : 'ticks'}</option>)}</select></label><label className="text-[10px] font-medium text-muted-foreground">Stake per trade (USDT)<EditableNumberInput value={stake} min={1} step={1} onValueChange={setStake} onEditing={invalidate} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs" /></label></div> : <div className="mt-3"><label className="text-[10px] font-medium text-muted-foreground">Lot size<EditableNumberInput value={lots} min={0.01} max={100} step={0.01} onValueChange={setLots} onEditing={invalidate} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-xs" /></label><p className="mt-1 text-[10px] text-muted-foreground">Estimated margin: {positionMargin(symbol, price, lots).toFixed(2)} USDT</p></div>}
        <div className="mt-3 grid grid-cols-2 gap-2"><label className="text-[10px] font-medium text-muted-foreground">Stop loss (USDT)<EditableNumberInput value={stopLoss} min={0} step={1} onValueChange={setStopLoss} onEditing={invalidate} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs" /></label><label className="text-[10px] font-medium text-muted-foreground">Take profit (USDT)<EditableNumberInput value={takeProfit} min={0} step={1} onValueChange={setTakeProfit} onEditing={invalidate} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-2 text-xs" /></label></div>
        <label className="mt-3 block text-[10px] font-medium text-muted-foreground">Strategy preference<select value={strategyPreference} onChange={(event) => { setStrategyPreference(event.target.value as typeof strategyPreference); invalidate(); }} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-xs"><option value="auto">Choose the higher scan score</option><option value="trend">Trend following</option><option value="reverse">Reversal strategy</option><option value="random">Random direction</option></select></label>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">{details.map(([label, value]) => <div key={label} className="rounded-xl bg-muted/50 px-3 py-2"><div className="text-[9px] uppercase tracking-wide text-muted-foreground">{label}</div><div className="mt-1 truncate text-xs font-semibold">{value}</div></div>)}</div>
      </section>
      {binary && <BinaryDigitStream standalone symbol={symbol} price={price} historyPrices={prices} active={prices.length > 0} practice={practice} desktop={false} contractType={binaryType} barrier={barrier} trades={trades} onSelectDigit={onSelectDigit} />}
      {scanResult && <section className="rounded-2xl border border-border p-4"><h2 className="text-sm font-bold">Scan results</h2><p className="mt-1 text-[11px] text-muted-foreground">Compared trend-following and reversal rules against {prices.length.toLocaleString()} samples for {symbol}.</p><div className="mt-3 grid grid-cols-2 gap-2"><div className="rounded-xl bg-muted/50 p-3"><div className="text-[10px] text-muted-foreground">Trend rule score</div><div className="mt-1 text-lg font-bold">{scanResult.trend}%</div></div><div className="rounded-xl bg-muted/50 p-3"><div className="text-[10px] text-muted-foreground">Reversal rule score</div><div className="mt-1 text-lg font-bold">{scanResult.reverse}%</div></div></div><div className="mt-3 flex items-center justify-between rounded-xl border border-border px-3 py-2 text-xs"><span>Current direction</span><b className={scanResult.direction === 'bullish' ? 'text-blue-500' : 'text-red-500'}>{scanResult.direction.toUpperCase()}</b></div><div className="mt-2 flex items-center justify-between rounded-xl border border-border px-3 py-2 text-xs"><span>Selected strategy</span><b>{scanResult.strategy === 'trend' ? 'Trend following' : scanResult.strategy === 'reverse' ? 'Reversal strategy' : 'Random direction'}</b></div></section>}
      <p className="rounded-xl bg-muted/50 p-3 text-[10px] leading-4 text-muted-foreground">This scanner compares configured rules with recent prices. It is not connected to an external AI service, and past results do not predict future outcomes.</p>
    </div></div>
    <footer className="shrink-0 border-t border-border bg-background p-3 sm:px-6"><div className="mx-auto max-w-3xl">{running ? <RobotTradeControls robot={{ ...robot, paused }} sessionPl={robotSession(state, trades).pl} onPause={onPause} onResume={onResume} onStop={onStop} /> : scanResult ? <div className="flex gap-2"><button onClick={scan} disabled={scanning} className="h-11 flex-1 rounded-xl border border-border text-xs font-semibold">Scan again</button><button onClick={() => onStart({ symbol, strategy: scanResult.strategy, stake, lots, binaryType, barrier, binaryDurationUnit: 't', binaryDurationValue: expiry, stopLoss, takeProfit, scannerMode: 'entry', recoveryMultiplier })} className="h-11 flex-[1.4] rounded-xl bg-primary text-xs font-bold text-primary-foreground">Start auto trading</button></div> : <button onClick={scan} disabled={scanning || prices.length < 10} className="h-11 w-full rounded-xl bg-primary text-xs font-bold text-primary-foreground disabled:opacity-50">{scanning ? 'Scanning recent prices…' : 'Scan market'}</button>}</div></footer>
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
  const [resetAt, setResetAt] = useState(0);
  const active = trades.filter((trade) => trade.status === 'active').sort((a, b) => Number(b.positionMode) - Number(a.positionMode) || a.expiresAt - b.expiresAt);
  const recent = [...trades].filter((trade) => trade.status !== 'active' && trade.openedAt >= resetAt).sort((a, b) => b.openedAt - a.openedAt).slice(0, 5);
  const visible = [...active, ...recent].slice(0, 8);
  const location = desktop ? 'left-0 top-1/2 -translate-y-1/2' : 'bottom-[74px] left-2';
  return <div className={cn('pointer-events-auto absolute z-30', location)}>
    {open && <section className={cn('absolute overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-2xl', desktop ? 'left-0 top-1/2 mb-0 w-[min(285px,calc(100vw-120px))] -translate-y-1/2' : 'bottom-12 left-0 w-[min(320px,calc(100vw-16px))]')} aria-label="Trade activity">
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5"><div><h2 className="text-sm font-bold">Trade activity</h2><p className="text-[10px] text-muted-foreground">{active.length ? `${active.length} open` : 'Recent results'}</p></div><div className="flex items-center gap-1"><button type="button" onClick={() => setResetAt(Date.now())} className="rounded-md px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-muted">Reset</button><Link to="/trades" className="rounded-md px-2 py-1 text-xs font-semibold text-primary hover:bg-primary/10">All trades</Link><button type="button" aria-label="Close trade activity" onClick={() => setOpen(false)} className="grid size-7 place-items-center rounded-md hover:bg-muted"><X className="size-4"/></button></div></header>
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
    <div className="flex items-center gap-1">
      {!desktop && <button type="button" onClick={() => setResetAt(Date.now())} className="rounded-full border border-border bg-popover/95 px-2.5 py-2 text-xs font-bold text-muted-foreground shadow-lg backdrop-blur hover:bg-muted">Reset</button>}
      <button type="button" aria-expanded={open} aria-label={open ? 'Hide trade activity' : `Show trade activity${active.length ? `, ${active.length} active` : ''}`} onClick={() => setOpen((value) => !value)} className={cn('flex items-center gap-1.5 border border-border bg-popover/95 px-2.5 py-2 text-xs font-bold text-foreground shadow-lg backdrop-blur hover:bg-muted', desktop ? 'rounded-r-lg' : 'rounded-full')}>
        <Clock3 className="size-4 text-primary"/><span>{desktop ? 'Trades' : 'Activity'}</span>{active.length > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[10px] leading-5 text-primary-foreground">{active.length}</span>}
      </button>
    </div>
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

function TradePanel({ symbol, marketSource, binary = false, binaryType, setBinaryType, barrier, setBarrier, robot, sessionPl, onPause, onResume, onStop, onOpenScanner }: { symbol: string; marketSource: 'okx' | 'inhouse'; binary?: boolean; binaryType: BinaryContractType; setBinaryType: (type: BinaryContractType) => void; barrier: number; setBarrier: (digit: number) => void; robot: RobotConfig; sessionPl: number; onPause: () => void; onResume: () => void; onStop: () => void; onOpenScanner: () => void }) {
  useTick();
  const t = useTicket(symbol, marketSource, binary);
  const q = getQuote(symbol);
  const d = getSymbol(symbol).decimals;
  const buyQuote = useBinaryPayout(symbol, binaryType, 'buy', barrier, t.stake, t.duration, binary);
  const sellQuote = useBinaryPayout(symbol, binaryType, 'sell', barrier, t.stake, t.duration, binary);
  const labels = binary ? binaryType === 'even_odd' ? ['EVEN', 'ODD'] : binaryType === 'over_under' ? [`OVER ${barrier}`, `UNDER ${barrier}`] : binaryType === 'matches_differs' ? [`MATCH ${barrier}`, `DIFFER ${barrier}`] : ['UP', 'DOWN'] : ['SELL', 'BUY'];
  const settlementType = binary ? binaryType : undefined;
  const binaryReady = !binary || Boolean(buyQuote.quote && sellQuote.quote);
  if (robot.running && robot.mode === (binary ? 'binary' : 'market')) return <div className="shrink-0 border-t border-border bg-background px-[13px] py-2"><RobotTradeControls robot={robot} sessionPl={sessionPl} onPause={onPause} onResume={onResume} onStop={onStop} compact /></div>;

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
      {binary && <button onClick={onOpenScanner} className="mt-2 h-8 w-full rounded-lg border border-violet-500/30 text-[10px] font-semibold text-violet-600">Open full-page AI scanner</button>}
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

function ManualTrade({ symbol, marketSource, binary = false, binaryType, setBinaryType, barrier, setBarrier, robot, sessionPl, onPause, onResume, onStop, onOpenScanner }: { symbol: string; marketSource: 'okx' | 'inhouse'; binary?: boolean; binaryType: BinaryContractType; setBinaryType: (type: BinaryContractType) => void; barrier: number; setBarrier: (digit: number) => void; robot: RobotConfig; sessionPl: number; onPause: () => void; onResume: () => void; onStop: () => void; onOpenScanner: () => void }) {
  useTick();
  const t = useTicket(symbol, marketSource, binary);
  const q = getQuote(symbol);
  const d = getSymbol(symbol).decimals;
  const buyQuote = useBinaryPayout(symbol, binaryType, 'buy', barrier, t.stake, t.duration, binary);
  const sellQuote = useBinaryPayout(symbol, binaryType, 'sell', barrier, t.stake, t.duration, binary);
  const binaryReady = !binary || Boolean(buyQuote.quote && sellQuote.quote);
  const labels = binary ? binaryType === 'even_odd' ? ['EVEN', 'ODD'] : binaryType === 'over_under' ? [`OVER ${barrier}`, `UNDER ${barrier}`] : binaryType === 'matches_differs' ? [`MATCH ${barrier}`, `DIFFER ${barrier}`] : ['UP', 'DOWN'] : ['SELL', 'BUY'];
  const settlementType = binary ? binaryType : undefined;
  if (robot.running && robot.mode === (binary ? 'binary' : 'market')) return <aside aria-label="Automated trade controls" className="flex w-[262px] shrink-0 flex-col border-l border-border bg-background px-[13px] pt-[11px]"><h2 className="text-[17px] font-bold">Auto trading</h2><div className="mt-3"><RobotTradeControls robot={robot} sessionPl={sessionPl} onPause={onPause} onResume={onResume} onStop={onStop} /></div></aside>;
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
      {binary && <button onClick={onOpenScanner} className="mt-3 h-10 w-full rounded-lg border border-violet-500/30 text-xs font-semibold text-violet-600">Open full-page AI scanner</button>}
      <p className="mt-[14px] px-[4px] text-[11px] leading-[16px] text-muted-foreground">Crypto contracts use OKX prices. Other listed markets use platform generated prices. These are platform contracts, not exchange orders.</p>
    </aside>
  );
}

