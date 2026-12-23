import { getSymbol } from './symbols';

export const MIN_LOT = 0.01;
export const LOT_STEP = 0.01;

export function contractUnits(symbol: string): number {
  const info = getSymbol(symbol);
  if (info.category === 'Forex') return 100_000;
  if (symbol === 'XAUUSD' || symbol === 'XAUEUR') return 100;
  if (symbol === 'XAGUSD' || symbol === 'XAGEUR') return 5_000;
  if (info.category === 'Metals') return 100;
  if (info.category === 'Energy') return symbol === 'NATGAS' ? 10_000 : 1_000;
  if (info.category === 'Commodities') return 100;
  if (info.category === 'Indices') return 1;
  if (info.category === 'Stocks') return 1;
  return 1;
}

export function marketLeverage(symbol: string): number {
  const category = getSymbol(symbol).category;
  if (category === 'Forex') return 100;
  if (category === 'Metals' || category === 'Indices') return 20;
  if (category === 'Energy' || category === 'Commodities') return 10;
  if (category === 'Stocks') return 5;
  return 2;
}

export function positionMargin(symbol: string, price: number, lots: number): number {
  const units = contractUnits(symbol);
  const notional = getSymbol(symbol).category === 'Forex' ? lots * units : price * lots * units;
  return notional / marketLeverage(symbol);
}

export function positionPnl(symbol: string, direction: 'buy' | 'sell', lots: number, entry: number, current: number): number {
  const sign = direction === 'buy' ? 1 : -1;
  let quotePnl = (current - entry) * lots * contractUnits(symbol) * sign;
  if (getSymbol(symbol).category === 'Forex' && !symbol.endsWith('USD')) quotePnl /= Math.max(current, 0.000001);
  return Math.round(quotePnl * 100) / 100;
}
