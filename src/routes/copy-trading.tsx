import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PageHeader, InfoNote } from "@/components/app/PageHeader";
import { SymbolIcon } from "@/components/app/icons";
import { pageHead } from "@/components/app/meta";
import { useStore, type RobotConfig } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/copy-trading")({
  head: () => pageHead("Strategy presets", "Choose an automated trading strategy for your account."),
  component: CopyTradingPage,
});

const STYLES: { id: string; name: string; symbol: string; strategy: RobotConfig["strategy"]; duration: number; mode: "market" | "binary"; binaryType?: RobotConfig["binaryType"]; barrier?: number; binaryDurationUnit?: "m" | "t"; binaryDurationValue?: number; about: string }[] = [
  { id: "btc-momentum", name: "Bitcoin momentum", symbol: "BTCUSD", strategy: "trend", duration: 10, mode: "market", about: "Follows short term BTC price direction using market positions." },
  { id: "fx-reversal", name: "FX reversal", symbol: "EURUSD", strategy: "reverse", duration: 15, mode: "market", about: "Takes the opposite side when recent EUR/USD momentum turns." },
  { id: "gold-trend", name: "Gold trend", symbol: "XAUUSD", strategy: "trend", duration: 30, mode: "market", about: "Uses recent gold price direction for its market position bias." },
  { id: "volatility-rise", name: "Volatility Rise/Fall", symbol: "V100S", strategy: "trend", duration: 60, mode: "binary", binaryType: "up_down", binaryDurationUnit: "m", binaryDurationValue: 1, about: "Scans current index momentum and places one minute Rise/Fall contracts." },
  { id: "digit-over", name: "Digit Over/Under", symbol: "V50S", strategy: "trend", duration: 5, mode: "binary", binaryType: "over_under", barrier: 5, binaryDurationUnit: "t", binaryDurationValue: 5, about: "Trades Over 5 or Under 5 from the current index momentum." },
  { id: "even-odd", name: "Even/Odd watcher", symbol: "V25S", strategy: "trend", duration: 5, mode: "binary", binaryType: "even_odd", binaryDurationUnit: "t", binaryDurationValue: 1, about: "Uses the trend direction to select Even or Odd contracts." },
  { id: "digit-match", name: "Digit match scanner", symbol: "V100", strategy: "trend", duration: 5, mode: "binary", binaryType: "matches_differs", barrier: 7, binaryDurationUnit: "t", binaryDurationValue: 1, about: "Places Matches or Differs contracts on digit 7." },
  { id: "digit-reversal", name: "Digit reversal", symbol: "V10", strategy: "reverse", duration: 5, mode: "binary", binaryType: "over_under", barrier: 3, binaryDurationUnit: "t", binaryDurationValue: 3, about: "Uses the inverse of recent volatility index movement with Over 3/Under 3." },
];

function CopyTradingPage() {
  const { state, setRobot } = useStore();
  const navigate = useNavigate();
  const r = state.robot;
  return (
    <div className="pb-6">
      <PageHeader title="Robot strategies" compact />
      <div className="space-y-[7px] px-[16.5px] pt-[14px]">
        {STYLES.map((s) => {
          const copying = r.running && r.symbol === s.symbol && r.strategy === s.strategy && r.duration === s.duration && r.mode === s.mode;
          return (
            <div key={s.id} className="flex items-center rounded-[14px] border border-border px-[14px] py-[11px]">
              <SymbolIcon symbol={s.symbol} className="size-[29px] text-[10px]" />
              <div className="ml-[11px] flex-1">
                <div className="text-[14px] font-medium">{s.name}</div>
                <div className="text-[11.5px] leading-[15px] text-muted-foreground">{s.about}</div>
              </div>
              <button
                onClick={() => {
                  if (copying) setRobot({ running: false });
                  else {
                    setRobot({ symbol: s.symbol, strategy: s.strategy, duration: s.duration, mode: s.mode, binaryType: s.binaryType ?? "up_down", barrier: s.barrier ?? 5, binaryDurationUnit: s.binaryDurationUnit ?? "t", binaryDurationValue: s.binaryDurationValue ?? 1, running: true });
                    navigate({ to: "/robot" });
                  }
                }}
                className={cn("ml-2 h-[30px] rounded-full px-[14px] text-[12.5px] font-bold", copying ? "bg-sell text-trade-foreground" : "bg-primary text-primary-foreground")}
              >
                {copying ? "Stop" : "Use"}
              </button>
            </div>
          );
        })}
        <InfoNote className="pt-[10px]">Loading a preset starts the configured rule based Robot with your stake. It can place market positions or binary contracts on your selected demo or live account. It is not connected to an external AI model and past prices do not predict future results.</InfoNote>
      </div>
    </div>
  );
}
