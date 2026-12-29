import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { clearMarketQuotes, getPracticePrice, getQuote, hasFreshMarketQuote, setDemoMaxMovePipsPerSecond, startFeed, subscribeFeed, setMarketQuote } from "./feed";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from '@/integrations/supabase/types';
import {
  robotStopReason,
  payoutFor,
  round2,
  settleTrade,
  settleBinaryTrade,
  DURATIONS,
  STARTING_BALANCE,
  validateStake,
  type AccountId,
  type Direction,
  type TradeStatus,
  type BinaryContractType,
} from "./trading";
import { DEFAULT_SETTINGS, actionAllowed, type SiteSettings } from "./admin-rules";
import { getInhouseMarketQuote, placeRealTrade, settleDueRealTrades, openMarketPosition as openRealPosition, closeMarketPosition as closeRealPosition } from "./real-trading.functions";
import { SYMBOLS } from "./symbols";
import { positionMargin, positionPnl, MIN_LOT } from './position-trading';
import { getBinaryPayoutQuote } from './binary-payout.functions';

export type Trade = {
  id: string;
  symbol: string;
  direction: Direction;
  stake: number;
  entry: number;
  close?: number;
  payout?: number;
  payoutMultiplier?: number;
  binaryDurationUnit?: 'm' | 't';
  binaryDurationValue?: number;
  account: AccountId;
  openedAt: number;
  expiresAt: number;
  duration: number;
  status: TradeStatus;
  byRobot?: boolean;
  robotLossLimit?: number;
  forcedWin?: boolean;
  real?: boolean;
  binaryType?: BinaryContractType;
  barrier?: number;
  positionMode?: boolean;
  lots?: number;
  margin?: number;
};

function notifyTradeResult(trade: Trade) {
  const description = `${trade.symbol} | ${trade.status === 'won' ? `Profit ${Number(trade.payout ?? 0).toFixed(2)} USDT` : trade.status === 'draw' ? `Stake returned: ${Number(trade.payout ?? trade.stake).toFixed(2)} USDT` : `Stake ${Number(trade.stake).toFixed(2)} USDT`}`;
  if (trade.status === 'won') toast.success('Trade won', { description });
  else if (trade.status === 'draw') toast.info('Trade closed at entry price', { description });
  else toast.error('Trade lost', { description });
}

export type RobotConfig = {
  running: boolean;
  paused: boolean;
  mode: 'market' | 'binary';
  symbol: string;
  stake: number;
  lots: number;
  duration: number;
  strategy: "trend" | "reverse" | "random";
  binaryType: BinaryContractType;
  barrier: number;
  binaryDurationUnit: 'm' | 't';
  binaryDurationValue: number;
  scannerMode: 'entry' | 'pro';
  recoveryMultiplier: number;
  stopLoss: number;
  takeProfit: number;
  /** When the current (or last) robot session started. */
  startedAt?: number;
};

export type Profile = { username: string; referral_code: string; phone: string };
export type AuthUser = { id: string; email: string | null };

export type AppState = {
  userId: string;
  name: string;
  balances: Record<AccountId, number>;
  active: AccountId;
  accountMode: 'demo' | 'real';
  trades: Trade[];
  theme: "light" | "dark";
  robot: RobotConfig;
};

const KEY = "fx-summit-app-preferences-v1";

const uid = (n = 10) =>
  Array.from({ length: n }, () => "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789"[Math.floor(Math.random() * 56)]).join("");

export function freshState(): AppState {
  return {
    userId: "GM" + uid(8),
    name: "Demo Trader",
    balances: { USD: STARTING_BALANCE, USDT: STARTING_BALANCE },
    active: 'USDT',
    accountMode: 'demo',
    trades: [],
    theme: "light",
    robot: { running: false, paused: false, mode: 'market', symbol: "BTCUSD", stake: 5, lots: 0.01, duration: 5, strategy: "trend", binaryType: 'up_down', barrier: 5, binaryDurationUnit: 't', binaryDurationValue: 1, scannerMode: 'entry', recoveryMultiplier: 2, stopLoss: 10, takeProfit: 200 },
  };
}

type Ctx = {
  state: AppState;
  accountMode: 'demo' | 'real';
  siteSettings: SiteSettings;
  hydrated: boolean;
  user: AuthUser | null;
  authReady: boolean;
  profile: Profile | null;
  /** True once the signed-in user's saved account has been loaded. */
  synced: boolean;
  signOut: () => Promise<void>;
  realBalance: number;
  realTrades: Trade[];
  realSettings: { enabled: boolean; minStake: number; maxStake: number; reserveMaxStake: number };
  placeTrade: (trade: { symbol: string; direction: Direction; stake: number; duration: number; byRobot?: boolean; binaryType?: BinaryContractType; barrier?: number; payoutMultiplier?: number; binaryDurationUnit?: 'm'|'t'; binaryDurationValue?: number }) => string | null;
  openPosition: (position: { symbol: string; direction: Direction; lots: number; byRobot?: boolean; robotLossLimit?: number }) => Promise<string | null>;
  closePosition: (id: string) => Promise<string | null>;
  setAccountMode: (mode: 'demo' | 'real') => void;
  submitRealTrade: (trade: { symbol: string; direction: Direction; stake: number; duration: number; byRobot?: boolean; marketSource?: 'okx' | 'inhouse'; binaryType?: BinaryContractType; barrier?: number; payoutMultiplier?: number; binaryDurationUnit?: 'm'|'t'; binaryDurationValue?: number }) => Promise<string | null>;
  setTheme: (t: "light" | "dark") => void;
  setName: (n: string) => void;
  setProfilePhone: (phone: string) => void;
  setRobot: (r: Partial<RobotConfig>) => void;
  reset: () => void;
};

const StoreCtx = createContext<Ctx | null>(null);

function mergeSaved(saved: Partial<AppState>): AppState {
  const base = freshState();
  const robot = { ...base.robot, ...(saved.robot ?? {}), running: false, paused: saved.robot?.paused ?? false };
  if (!SYMBOLS.some((symbol) => symbol.id === robot.symbol)) robot.symbol = 'BTCUSD';
  const trades = (saved.trades ?? base.trades).map((trade) => {
    if (!trade.positionMode || trade.status === 'active' || trade.close === undefined) return trade;
    const margin = trade.margin ?? trade.stake;
    const pnl = Math.max(-margin, positionPnl(trade.symbol, trade.direction, trade.lots ?? 0, trade.entry, trade.close));
    const payout = Math.max(0, round2(margin + pnl));
    return { ...trade, payout, status: pnl > 0 ? 'won' as const : pnl < 0 ? 'lost' as const : 'draw' as const };
  });
  const previousPayouts = new Map((saved.trades ?? []).filter((trade) => trade.positionMode && trade.status !== 'active' && trade.close !== undefined).map((trade) => [trade.id, trade.payout ?? 0]));
  const balanceAdjustments: Record<AccountId, number> = { USD: 0, USDT: 0 };
  for (const trade of trades) if (trade.positionMode && trade.status !== 'active' && trade.close !== undefined) {
    balanceAdjustments[trade.account] += (trade.payout ?? 0) - (previousPayouts.get(trade.id) ?? 0);
  }
  const balances = { ...base.balances, ...(saved.balances ?? {}) };
  for (const account of ['USD', 'USDT'] as const) balances[account] = round2(Math.max(0, balances[account] + balanceAdjustments[account]));
  return { ...base, ...saved, balances, trades, active: 'USDT', userId: saved.userId ?? base.userId, name: saved.name ?? base.name, theme: saved.theme ?? base.theme, robot };
}

/** Robot trades in the current session and their combined profit or loss. */
export function robotSession(s: AppState, trades: Trade[] = []) {
  const since = s.robot.startedAt ?? Infinity;
  const source = s.accountMode === 'real' ? trades : s.trades;
  const sessionTrades = source.filter((t) => t.byRobot && t.openedAt >= since);
  const done = sessionTrades.filter((t) => t.status !== "active");
  const wins = done.filter((t) => t.status === 'won').length;
  const profits = round2(done.filter((t) => t.status === "won").reduce((a, t) => a + (t.payout ?? 0) - t.stake, 0));
  const losses = done.filter((t) => t.status === "lost").length;
  const floating = sessionTrades.filter((t) => t.positionMode && t.status === 'active').reduce((sum, t) => sum + positionPnl(t.symbol, t.direction, t.lots ?? 0, t.entry, getQuote(t.symbol).mid), 0);
  const pl = round2(done.reduce((a, t) => a + (t.payout ?? 0) - (t.positionMode ? t.margin ?? t.stake : t.stake), 0) + floating);
  return { trades: sessionTrades.length, wins, profits, losses, pl };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const openReal = useServerFn(placeRealTrade);
  const openPositionServer = useServerFn(openRealPosition);
  const closePositionServer = useServerFn(closeRealPosition);
  const settleReal = useServerFn(settleDueRealTrades);
  const loadInhouseQuote = useServerFn(getInhouseMarketQuote);
  const requestBinaryQuote = useServerFn(getBinaryPayoutQuote);
  const [state, setState] = useState<AppState>(freshState);
  const [hydrated, setHydrated] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [synced, setSynced] = useState(false);
  const [siteSettings, setSiteSettings] = useState<SiteSettings>(DEFAULT_SETTINGS);
  const [isAgent, setIsAgent] = useState(false);
  const isAgentRef = useRef(isAgent);
  isAgentRef.current = isAgent;
  const [realBalance, setRealBalance] = useState(0);
  const [realTrades, setRealTrades] = useState<Trade[]>([]);
  const [realSettings, setRealSettings] = useState({ enabled: false, minStake: 1, maxStake: 0, reserveMaxStake: 0 });
  const realTradesRef = useRef(realTrades);
  realTradesRef.current = realTrades;
  const realSettingsRef = useRef(realSettings);
  realSettingsRef.current = realSettings;
  const robotSubmitPending = useRef(false);
  const requestBinaryQuoteRef = useRef(requestBinaryQuote);
  requestBinaryQuoteRef.current = requestBinaryQuote;
  const lastRealRefreshError = useRef<string | null>(null);
  const lastRealSettlementError = useRef<string | null>(null);
  const settingsRef = useRef(siteSettings);
  settingsRef.current = siteSettings;
  const ref = useRef(state);
  ref.current = state;
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = user?.id ?? null;

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setState(mergeSaved(JSON.parse(raw)));
    } catch {
      /* ignore bad saved data */
    }
    setHydrated(true);
    startFeed();
  }, []);

  useEffect(() => {
    if (hydrated) localStorage.setItem(KEY, JSON.stringify(state));
  }, [state, hydrated]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", state.theme === "dark");
  }, [state.theme]);

  useEffect(() => {
    setDemoMaxMovePipsPerSecond(siteSettings.demo_max_move_pips_per_second);
  }, [siteSettings.demo_max_move_pips_per_second]);

  const commit = useCallback((next: AppState) => {
    ref.current = next;
    setState(next);
  }, []);

  const submitRealTrade = useCallback(async (trade: { symbol: string; direction: Direction; stake: number; duration: number; byRobot?: boolean; marketSource?: 'okx' | 'inhouse'; binaryType?: BinaryContractType; barrier?: number; payoutMultiplier?: number; binaryDurationUnit?: 'm'|'t'; binaryDurationValue?: number }) => {
    if (!user) return 'Sign in to use a live account';
    try {
      const result = await openReal({ data: { ...trade, requestId: crypto.randomUUID() } });
      setRealBalance(result.balance);
      const row = result.trade;
      const mapped: Trade = { id: row.id, symbol: row.symbol, direction: row.direction as Direction, stake: Number(row.stake), entry: Number(row.entry_price), account: 'USDT', openedAt: Date.parse(row.created_at), expiresAt: Date.parse(row.expires_at), duration: row.duration_seconds, status: 'active', real: true, byRobot: row.by_robot, ...(trade.binaryType ? { binaryType: trade.binaryType, barrier: trade.barrier, payoutMultiplier: Number(row.payout_multiplier), binaryDurationUnit: trade.binaryDurationUnit, binaryDurationValue: trade.binaryDurationValue } : {}) };
      setRealTrades((current) => [mapped, ...current.filter((item) => item.id !== mapped.id)].slice(0, 100));
      const durationLabel = trade.binaryDurationUnit === 'm' ? `${trade.binaryDurationValue ?? 1} min` : trade.binaryDurationUnit === 't' ? `${trade.binaryDurationValue ?? 1} ${trade.binaryDurationValue === 1 ? 'tick' : 'ticks'}` : `${trade.duration}s`;
      toast.success('Trade placed', { description: `${trade.direction.toUpperCase()} ${trade.symbol} | ${Number(trade.stake).toFixed(2)} USDT | ${durationLabel}` });
      return null;
    } catch (error) { return error instanceof Error ? error.message : 'Could not open live trade'; }
  }, [openReal, user]);
  const submitRealTradeRef = useRef(submitRealTrade);
  submitRealTradeRef.current = submitRealTrade;

  const placeTrade: Ctx['placeTrade'] = useCallback(({ symbol, direction, stake, duration, byRobot, binaryType, barrier, payoutMultiplier, binaryDurationUnit, binaryDurationValue }) => {
    if (!actionAllowed(settingsRef.current, byRobot ? 'robot' : 'trade')) return 'Demo trading is currently paused by the administrator';
    const current = ref.current;
    const error = validateStake(stake, current.balances[current.active]);
    if (error) return error;
    const now = Date.now();
    const trade: Trade = {
      id: uid(12), symbol, direction, stake, entry: getPracticePrice(symbol), account: current.active,
      openedAt: now, expiresAt: now + (binaryDurationUnit === 'm' ? (binaryDurationValue ?? 1) * 60_000 : binaryDurationUnit === 't' ? (binaryDurationValue ?? 1) * 1000 : duration * 1000), duration, status: 'active',
      ...(binaryType ? { binaryType, barrier } : {}),
      ...(binaryType && payoutMultiplier ? { payoutMultiplier, binaryDurationUnit, binaryDurationValue } : {}),
      forcedWin: Math.random() * 100 < (isAgentRef.current ? settingsRef.current.agent_demo_win_rate_percent : settingsRef.current.user_demo_win_rate_percent),
      ...(byRobot ? { byRobot: true } : {}),
    };
    commit({
      ...current,
      balances: { ...current.balances, [current.active]: round2(current.balances[current.active] - stake) },
      trades: [trade, ...current.trades].slice(0, 300),
    });
    const durationLabel = binaryDurationUnit === 'm' ? `${binaryDurationValue ?? 1} min` : binaryDurationUnit === 't' ? `${binaryDurationValue ?? 1} ${binaryDurationValue === 1 ? 'tick' : 'ticks'}` : `${duration}s`;
    toast.success('Trade placed', { description: `${direction.toUpperCase()} ${symbol} | ${Number(stake).toFixed(2)} ${current.active} | ${durationLabel}` });
    return null;
  }, [commit]);

  const openPosition: Ctx['openPosition'] = useCallback(async ({ symbol, direction, lots, byRobot, robotLossLimit = 0 }) => {
    if (!actionAllowed(settingsRef.current, byRobot ? 'robot' : 'trade')) return 'Trading is currently paused';
    if (!Number.isFinite(lots) || lots < MIN_LOT || lots > 100 || Math.round(lots * 100) !== lots * 100) return 'Enter a lot size from 0.01 to 100 lots';
    if (ref.current.accountMode === 'real') {
      if (!user) return 'Sign in to open a live position';
      try {
        const result = await openPositionServer({ data: { symbol, direction, lots, real: true, byRobot: Boolean(byRobot), robotLossLimit } });
        const row = result.position;
        const position: Trade = { id: row.id, symbol: row.symbol, direction: row.direction as Direction, stake: Number(row.margin), margin: Number(row.margin), lots: Number(row.lots), positionMode: true, entry: Number(row.entry_price), account: 'USDT', openedAt: Date.parse(row.opened_at), expiresAt: Number.POSITIVE_INFINITY, duration: 0, status: 'active', real: true, ...(row.win_rate_controlled ? { forcedWin: Boolean(row.forced_win), payoutMultiplier: Number(row.payout_multiplier ?? 1) } : {}), ...(byRobot ? { byRobot: true, robotLossLimit: Number(row.robot_loss_limit ?? robotLossLimit) } : {}) };
        setRealBalance(result.balance);
        setRealTrades((trades) => [position, ...trades.filter((trade) => trade.id !== position.id)].slice(0, 200));
        toast.success('Position opened', { description: `${direction.toUpperCase()} ${symbol} | ${lots.toFixed(2)} lots | Margin ${position.margin?.toFixed(2)} USDT` });
        return null;
      } catch (error) { return error instanceof Error ? error.message : 'Could not open the position'; }
    }
    const current = ref.current;
    const entry = getPracticePrice(symbol);
    const margin = positionMargin(symbol, entry, lots);
    if (margin > current.balances[current.active]) return `Insufficient funds. Required margin: ${margin.toFixed(2)} ${current.active}`;
    const now = Date.now();
    const position: Trade = { id: uid(12), symbol, direction, stake: margin, margin, lots, positionMode: true, entry, account: current.active, openedAt: now, expiresAt: Number.POSITIVE_INFINITY, duration: 0, status: 'active', ...(byRobot ? { byRobot: true, robotLossLimit } : {}) };
    commit({ ...current, balances: { ...current.balances, [current.active]: round2(current.balances[current.active] - margin) }, trades: [position, ...current.trades].slice(0, 300) });
    toast.success('Position opened', { description: `${direction.toUpperCase()} ${symbol} | ${lots.toFixed(2)} lots | Margin ${margin.toFixed(2)} ${current.active}` });
    return null;
  }, [commit, openPositionServer, user]);

  const closePosition: Ctx['closePosition'] = useCallback(async (id) => {
    const livePosition = realTradesRef.current.find((trade) => trade.id === id && trade.positionMode && trade.status === 'active');
    if (livePosition?.real) {
      try {
        const result = await closePositionServer({ data: { id } });
        setRealTrades((trades) => trades.map((trade) => trade.id === id ? { ...trade, close: Number(result.closed_price), payout: Number(result.payout), status: result.closed_status as TradeStatus } : trade));
        setRealBalance(Number(result.returned_balance));
        const pnl = Number(result.closed_pnl);
        const description = `${livePosition.symbol} | ${pnl >= 0 ? '+' : '-'}${Math.abs(pnl).toFixed(2)} USDT`;
        if (pnl > 0) toast.success('Position closed with a profit', { description });
        else if (pnl < 0) toast.error('Position closed with a loss', { description });
        else toast.info('Position closed at entry price', { description });
        return null;
      } catch (error) { return error instanceof Error ? error.message : 'Could not close the position'; }
    }
    const current = ref.current;
    const position = current.trades.find((trade) => trade.id === id && trade.positionMode && trade.status === 'active');
    if (!position) return 'Open position not found';
    const close = getPracticePrice(position.symbol);
    const marketPnl = positionPnl(position.symbol, position.direction, position.lots ?? 0, position.entry, close);
    const margin = position.margin ?? position.stake;
    const pnl = Math.max(-margin, marketPnl);
    const returned = Math.max(0, round2(margin + pnl));
    const status: TradeStatus = pnl > 0 ? 'won' : pnl < 0 ? 'lost' : 'draw';
    const trades = current.trades.map((trade) => trade.id === id ? { ...trade, close, payout: returned, status } : trade);
    commit({ ...current, balances: { ...current.balances, [position.account]: round2(current.balances[position.account] + returned) }, trades });
    const description = `${position.symbol} | ${pnl >= 0 ? '+' : '-'}${Math.abs(pnl).toFixed(2)} ${position.account}`;
    if (pnl > 0) toast.success('Position closed with a profit', { description });
    else if (pnl < 0) toast.error('Position closed with a loss', { description });
    else toast.info('Position closed at entry price', { description });
    return null;
  }, [closePositionServer, commit]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const { data, error } = await supabase.from('site_settings').select('trading_enabled,robot_enabled,deposits_enabled,withdrawals_enabled,real_trading_enabled,real_min_stake,real_max_stake,deposit_fee_percent,withdrawal_fee_percent,kes_per_usdt,real_rtp_target_percent,real_win_rate_target_percent,user_demo_win_rate_percent,user_real_win_rate_percent,agent_demo_win_rate_percent,agent_real_win_rate_percent,real_pricing_model,real_daily_loss_cap,real_weekly_loss_cap,real_monthly_loss_cap,real_market_exposure_cap,real_user_exposure_cap,fraud_detection_enabled,fraud_max_trades_per_minute,demo_max_move_pips_per_second,announcement').maybeSingle();
      if (active && !error) {
        const next = (data ?? DEFAULT_SETTINGS) as SiteSettings;
        settingsRef.current = next;
        setSiteSettings(next);
        if (!actionAllowed(next, 'robot') && ref.current.robot.running) commit({ ...ref.current, robot: { ...ref.current.robot, running: false } });
      }
    };
    load();
    const timer = setInterval(load, 10000);
    return () => { active = false; clearInterval(timer); };
  }, [commit]);

  useEffect(() => {
    if (!user) { setIsAgent(false); return; }
    let active = true;
    const loadAgentStatus = async () => {
      const { data } = await supabase.from('client_wallet_controls').select('agent_enabled').eq('user_id', user.id).maybeSingle();
      if (active) setIsAgent(data?.agent_enabled ?? false);
    };
    void loadAgentStatus();
    const timer = setInterval(() => { void loadAgentStatus(); }, 30000);
    return () => { active = false; clearInterval(timer); };
  }, [user?.id]);

  useEffect(() => {
    if (!user || !synced) { setRealBalance(0); setRealTrades([]); return; }
    let active = true;
    const refresh = async () => {
      try {
        const result = await settleReal();
        if (!active) return;
        lastRealRefreshError.current = null;
        setRealBalance(result.balance);
        const settlementMessage = result.settlementErrors[0] ?? null;
        if (settlementMessage && lastRealSettlementError.current !== settlementMessage) {
          toast.error(`Live trade settlement delayed: ${settlementMessage}`);
        }
        lastRealSettlementError.current = settlementMessage;
        if ('settings' in result) {
          setRealSettings(result.settings);
          if (!result.settings.enabled && ref.current.robot.running) commit({ ...ref.current, robot: { ...ref.current.robot, running: false } });
        }
        const mappedTrades: Trade[] = [
          ...result.trades.map((row) => ({ id: row.id, symbol: row.symbol, direction: row.direction as Direction, stake: Number(row.stake), entry: Number(row.entry_price), ...(row.close_price === null ? {} : { close: Number(row.close_price) }), payout: Number(row.payout), payoutMultiplier: Number(row.payout_multiplier), account: 'USDT' as const, openedAt: Date.parse(row.created_at), expiresAt: Date.parse(row.expires_at), duration: row.duration_seconds, status: row.status === 'open' ? 'active' as const : row.status as TradeStatus, real: true, byRobot: row.by_robot, ...(row.contract_type === 'up_down' ? {} : { binaryType: row.contract_type as BinaryContractType }), ...(row.barrier !== null ? { barrier: Number(row.barrier) } : {}), ...('binary_duration_unit' in row && (row.binary_duration_unit === 'm' || row.binary_duration_unit === 't') ? { binaryDurationUnit: row.binary_duration_unit, binaryDurationValue: Number(row.binary_duration_value) } : {}) })),
          ...result.positions.map((row) => ({ id: row.id, symbol: row.symbol, direction: row.direction as Direction, stake: Number(row.margin), margin: Number(row.margin), lots: Number(row.lots), positionMode: true, entry: Number(row.entry_price), ...(row.close_price === null ? {} : { close: Number(row.close_price) }), payout: Number(row.payout), account: 'USDT' as const, openedAt: Date.parse(row.opened_at), expiresAt: Number.POSITIVE_INFINITY, duration: 0, status: row.status === 'open' ? 'active' as const : row.status as TradeStatus, real: true, byRobot: row.by_robot, ...(row.by_robot ? { robotLossLimit: Number(row.robot_loss_limit ?? 0) } : {}), ...(row.win_rate_controlled ? { forcedWin: Boolean(row.forced_win), payoutMultiplier: Number(row.payout_multiplier ?? 1) } : {}) })),
        ];
        const previousTrades = new Map(realTradesRef.current.map((trade) => [trade.id, trade]));
        for (const trade of mappedTrades) if (previousTrades.get(trade.id)?.status === 'active' && trade.status !== 'active') notifyTradeResult(trade);
        setRealTrades(mappedTrades);
      } catch (error) {
        if (!active) return;
        console.error('Refreshing real trading wallet failed', error);
        const message = error instanceof Error ? error.message : 'Could not refresh your live account';
        if (lastRealRefreshError.current !== message) toast.error(message);
        lastRealRefreshError.current = message;
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 2000);
    return () => { active = false; clearInterval(timer); };
  }, [user?.id, synced, settleReal]);

  useEffect(() => {
    if (!user || !synced || !state.robot.running || state.accountMode !== 'real') return;
    let active = true;
    const refresh = async () => {
      try {
        const quote = await loadInhouseQuote({ data: { symbol: ref.current.robot.symbol } });
        if (active) setMarketQuote(ref.current.robot.symbol, quote.price, quote.bid, quote.ask, quote.timestamp);
      } catch (error) { if (active) console.error('Refreshing in-house robot price failed', error); }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [user?.id, synced, state.accountMode, state.robot.running, state.robot.symbol, loadInhouseQuote]);

  // Settle demo contracts on the browser practice feed and schedule robot orders.
  useEffect(() => {
    if (!hydrated) return;
    return subscribeFeed(() => {
      const cur = ref.current;
      const now = Date.now();
      const due = cur.trades.filter((trade) => trade.status === 'active' && trade.expiresAt <= now);
      if (due.length) {
        const balances = { ...cur.balances };
        const trades = cur.trades.map((trade) => {
          if (trade.status !== 'active' || trade.expiresAt > now) return trade;
          const close = getPracticePrice(trade.symbol);
          const marketResult = trade.binaryType ? settleBinaryTrade(trade.binaryType, trade.direction, trade.entry, close, trade.stake, trade.barrier, trade.payoutMultiplier) : settleTrade(trade.direction, trade.entry, close, trade.stake);
          const result = trade.forcedWin === undefined ? marketResult : trade.forcedWin ? { status: 'won' as const, payout: trade.payoutMultiplier ? round2(trade.stake * trade.payoutMultiplier) : payoutFor(trade.stake) } : { status: 'lost' as const, payout: 0 };
          balances[trade.account] = round2(balances[trade.account] + result.payout);
          return { ...trade, close, payout: result.payout, status: result.status };
        });
        commit({ ...ref.current, balances, trades });
        for (const trade of trades) if (due.some((item) => item.id === trade.id)) notifyTradeResult(trade);
      }
      if (cur.robot.running) {
        const sourceTrades = cur.accountMode === 'real' ? realTradesRef.current : cur.trades;
        const reason = robotStopReason(robotSession(cur, sourceTrades).pl, cur.robot.stopLoss, cur.robot.takeProfit);
        if (reason) {
          commit({ ...cur, robot: { ...cur.robot, running: false } });
          for (const position of sourceTrades.filter((trade) => trade.byRobot && trade.positionMode && trade.status === 'active')) void closePosition(position.id);
          toast(reason === "stop_loss" ? "Robot stopped: stop loss reached" : "Robot stopped: take profit reached");
          return;
        }
      }
      const robotTrades = cur.accountMode === 'real' ? realTradesRef.current : cur.trades;
      if (cur.robot.running && !cur.robot.paused && !robotTrades.some((t) => t.byRobot && t.status === "active")) {
        const r = cur.robot;
        const sessionResults = robotTrades.filter((t) => t.byRobot && t.openedAt >= (r.startedAt ?? 0) && t.status !== 'active').sort((a, b) => b.openedAt - a.openedAt);
        let lossStreak = 0;
        if (r.scannerMode === 'pro') for (const result of sessionResults) { if (result.status !== 'lost') break; lossStreak += 1; }
        const recoveryFactor = r.scannerMode === 'pro' ? Math.pow(r.recoveryMultiplier, lossStreak) : 1;
        const orderStake = round2(r.stake * recoveryFactor);
        const orderLots = Math.round(r.lots * recoveryFactor * 100) / 100;
        const last = sessionResults.find((t) => t.symbol === r.symbol && t.close !== undefined);
        let dir: Direction = Math.random() > 0.5 ? 'buy' : 'sell';
        if (r.strategy === 'random') dir = Math.random() > 0.5 ? 'buy' : 'sell';
        else {
          const observedMomentum = getQuote(r.symbol).change;
          const momentum = observedMomentum !== 0 ? observedMomentum : last ? (last.close ?? last.entry) - last.entry : 0;
          if (momentum !== 0) {
            const up = momentum > 0;
            dir = r.strategy === 'trend' ? (up ? 'buy' : 'sell') : (up ? 'sell' : 'buy');
          }
        }
        if (r.mode === 'binary') {
          if (robotSubmitPending.current) return;
          robotSubmitPending.current = true;
          const contractDuration = r.binaryDurationUnit === 'm' ? r.binaryDurationValue * 60 : DURATIONS[0];
          void requestBinaryQuoteRef.current({ data: { symbol: r.symbol, type: r.binaryType, direction: dir, barrier: r.barrier, amount: orderStake, duration: r.binaryDurationValue, durationUnit: r.binaryDurationUnit } })
            .then(async (payout) => {
              const details = { binaryType: r.binaryType, barrier: r.barrier, payoutMultiplier: payout.multiplier, binaryDurationUnit: r.binaryDurationUnit, binaryDurationValue: r.binaryDurationValue };
              const error = cur.accountMode === 'real'
                ? await submitRealTradeRef.current({ symbol: r.symbol, direction: dir, stake: orderStake, duration: contractDuration, byRobot: true, marketSource: SYMBOLS.find((item) => item.id === r.symbol)?.category === 'Crypto' ? 'okx' : 'inhouse', ...details })
                : placeTrade({ symbol: r.symbol, direction: dir, stake: orderStake, duration: contractDuration, byRobot: true, ...details });
              if (error) {
                commit({ ...ref.current, robot: { ...ref.current.robot, running: false } });
                toast.error(`Robot stopped: ${error}`);
              }
            })
            .catch((error) => {
              commit({ ...ref.current, robot: { ...ref.current.robot, running: false } });
              toast.error(`Robot stopped: ${error instanceof Error ? error.message : 'Could not get a current payout quote'}`);
            })
            .finally(() => { robotSubmitPending.current = false; });
          return;
        }
        if (robotSubmitPending.current) return;
        robotSubmitPending.current = true;
        const sessionPl = robotSession(cur, robotTrades).pl;
        const openRobotRisk = robotTrades.filter((trade) => trade.byRobot && trade.status === 'active' && trade.positionMode).reduce((sum, trade) => sum + (trade.robotLossLimit ?? 0), 0);
        const robotLossLimit = r.stopLoss > 0 ? Math.max(0, r.stopLoss + sessionPl - openRobotRisk) : 0;
        void openPosition({ symbol: r.symbol, direction: dir, lots: orderLots, byRobot: true, robotLossLimit })
          .then((error) => {
            if (error) {
              commit({ ...ref.current, robot: { ...ref.current.robot, running: false } });
              toast.error(`Robot stopped: ${error}`);
            }
          })
          .catch((error) => {
            commit({ ...ref.current, robot: { ...ref.current.robot, running: false } });
            toast.error(`Robot stopped: ${error instanceof Error ? error.message : 'Could not open the market position'}`);
          })
          .finally(() => { robotSubmitPending.current = false; });
        return;

      }
    });
  }, [hydrated, commit, placeTrade, openPosition, closePosition]);

  // Load the signed-in user's profile for live account features.
  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    const load = async (u: { id: string; email?: string | null | undefined } | null) => {
      if (!active) return;
      if (!u) {
        setUser(null);
        setProfile(null);
        setSynced(false);
        setAuthReady(true);
        return;
      }
      setAuthReady(false);
      setUser({ id: u.id, email: u.email ?? null });
      const [{ data: prof }, { data: practice }] = await Promise.all([
        supabase.from("profiles").select("username, referral_code, phone").eq("id", u.id).maybeSingle(),
        supabase.from("practice_accounts").select("state").eq("user_id", u.id).maybeSingle(),
      ]);
      if (!active) return;
      if (prof) setProfile(prof);
      const saved = practice?.state && typeof practice.state === 'object' ? mergeSaved(practice.state as Partial<AppState>) : ref.current;
      const next = { ...saved, userId: u.id, name: prof?.username ?? saved.name };
      commit(next);
      if (!practice) await supabase.from('practice_accounts').insert({ user_id: u.id, state: next as unknown as Json });
      if (active) {
        setSynced(true);
        setAuthReady(true);
      }
    };
    supabase.auth.getUser().then(({ data }) => load(data.user)).catch(() => {
      if (active) {
        setUser(null);
        setProfile(null);
        setSynced(false);
        setAuthReady(true);
      }
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        setUser(null);
        setProfile(null);
        setSynced(false);
        setAuthReady(true);
        localStorage.removeItem(KEY);
        commit({ ...freshState(), theme: ref.current.theme });
        return;
      }
      if (event === "SIGNED_IN" && session?.user && session.user.id !== userIdRef.current) {
        setAuthReady(false);
        setTimeout(() => load(session.user), 0);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [hydrated, commit]);

  useEffect(() => {
    if (!user || !synced) return;
    const timer = setTimeout(() => {
      void supabase.from('practice_accounts').update({ state: state as unknown as Json, updated_at: new Date().toISOString() }).eq('user_id', user.id)
        .then(({ error }) => { if (error) console.error('Could not save demo account state', error); });
    }, 1200);
    return () => clearTimeout(timer);
  }, [state, user, synced]);

  const value = useMemo<Ctx>(
    () => ({
      state,
      accountMode: state.accountMode,
      siteSettings,
      hydrated,
      user,
      authReady,
      profile,
      synced,
      signOut: async () => {
        await supabase.auth.signOut();
      },
      realBalance,
      realTrades,
      realSettings,
      submitRealTrade,
      placeTrade,
      openPosition,
      closePosition,
      setAccountMode: (mode) => {
        if (mode === 'demo') clearMarketQuotes();
        commit({ ...ref.current, accountMode: mode, active: 'USDT', robot: { ...ref.current.robot, running: false } });
      },
      setTheme: (t) => commit({ ...ref.current, theme: t }),
      setName: (n) => {
        commit({ ...ref.current, name: n });
        if (user) {
          setProfile((p) => (p ? { ...p, username: n } : p));
          // Query builders only send when awaited or then'd.
          supabase
            .from("profiles")
            .update({ username: n })
            .eq("id", user.id)
            .then(({ error }) => error && toast.error("Couldn't save your username"));
        }
      },
      setProfilePhone: (phone) => {
        setProfile((current) => current ? { ...current, phone } : current);
      },
      setRobot: (r) => {
        if (r.running && ref.current.accountMode === 'real') {
          const config = { ...ref.current.robot, ...r };
          if (!user) { toast.error('Sign in before starting the live account robot'); return; }
          if (!realSettingsRef.current.enabled || !actionAllowed(settingsRef.current, 'trade') || !actionAllowed(settingsRef.current, 'robot')) { toast.error('Live account robot trading is currently unavailable'); return; }
          if (!hasFreshMarketQuote(config.symbol)) { toast.error('Wait for a fresh market price before starting'); return; }
          if (config.mode === 'binary') {
            if (config.stake < realSettingsRef.current.minStake || (realSettingsRef.current.maxStake > 0 && config.stake > realSettingsRef.current.maxStake) || config.stake > realSettingsRef.current.reserveMaxStake || config.stake > realBalance) { toast.error('Check your live USDT balance, payout reserve, and configured stake settings'); return; }
          } else if (config.lots < MIN_LOT || config.lots > 100 || positionMargin(config.symbol, getQuote(config.symbol).mid, config.lots) > realBalance) { toast.error('Check the lot size and available margin for this market'); return; }
        }
        if (r.running && !actionAllowed(settingsRef.current, 'robot')) { toast.error('Robot trading is currently paused'); return; }
        const cur = ref.current.robot;
        const startedAt = r.running && !cur.running ? Date.now() : cur.startedAt;
        commit({ ...ref.current, robot: { ...cur, ...r, ...(r.running && !cur.running ? { paused: false } : {}), ...(!r.running ? { paused: false } : {}), ...(startedAt ? { startedAt } : {}) } });
      },
      reset: () => commit({ ...freshState(), theme: ref.current.theme }),
    }),
    [state, siteSettings, hydrated, commit, user, authReady, profile, synced, realBalance, realTrades, realSettings, submitRealTrade, placeTrade, openPosition, closePosition],
  );

  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}

export function useStore() {
  const c = useContext(StoreCtx);
  if (!c) throw new Error("useStore must be used inside StoreProvider");
  return c;
}

/** Re-renders every feed tick. */
export function useTick() {
  const [, set] = useState(0);
  useEffect(() => subscribeFeed(() => set((n) => n + 1)), []);
}
