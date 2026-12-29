import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';

const quoteInput = z.object({ symbol: z.string().max(16), type: z.enum(['up_down', 'over_under', 'even_odd', 'matches_differs']), direction: z.enum(['buy', 'sell']), barrier: z.number().int().min(0).max(9).optional(), amount: z.number().positive().max(100000), duration: z.number().int().positive().max(1000), durationUnit: z.enum(['m', 't']).optional() }).refine((value) => !['over_under', 'matches_differs'].includes(value.type) || value.barrier !== undefined, { message: 'Select a last digit for this contract' });
export type DerivQuoteInput = z.infer<typeof quoteInput>;

const derivSymbol = (symbol: string) => {
  const match = /^V(10|25|50|75|100)(S?)$/.exec(symbol);
  return match ? match[2] ? `1HZ${match[1]}V` : `R_${match[1]}` : null;
};

export async function requestDerivBinaryQuote(data: DerivQuoteInput) {
  const underlying_symbol = derivSymbol(data.symbol);
  if (!underlying_symbol) throw new Error('Deriv quotes are unavailable for this binary market.');
  const contract_type = data.type === 'over_under' ? data.direction === 'buy' ? 'DIGITOVER' : 'DIGITUNDER'
    : data.type === 'even_odd' ? data.direction === 'buy' ? 'DIGITEVEN' : 'DIGITODD'
      : data.type === 'matches_differs' ? data.direction === 'buy' ? 'DIGITMATCH' : 'DIGITDIFF'
      : data.direction === 'buy' ? 'CALL' : 'PUT';
  const request: Record<string, unknown> = { req_id: 1, proposal: 1, amount: data.amount, basis: 'stake', contract_type, currency: 'USD', duration: data.duration, duration_unit: data.durationUnit ?? (data.type === 'up_down' ? 'm' : 't'), underlying_symbol };
  if (data.type === 'over_under' || data.type === 'matches_differs') request['barrier'] = String(data.barrier ?? 5);

  return await new Promise<{ payout: number; multiplier: number; quoteAt: number }>((resolve, reject) => {
    const socket = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
    const timer = setTimeout(() => { socket.close(); reject(new Error('Deriv payout quote timed out. Try again.')); }, 8000);
    const finish = (error?: Error, result?: { payout: number; multiplier: number; quoteAt: number }) => {
      clearTimeout(timer);
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
      if (error) reject(error); else if (result) resolve(result);
    };
    socket.addEventListener('open', () => socket.send(JSON.stringify(request)), { once: true });
    socket.addEventListener('message', (event) => {
      try {
        const response = JSON.parse(String(event.data)) as { req_id?: number; error?: { message?: string }; proposal?: { payout?: number; ask_price?: number } };
        if (response.req_id !== 1) return;
        if (response.error) return finish(new Error(response.error.message || 'Deriv could not quote this contract.'));
        const payout = Number(response.proposal?.payout);
        const askPrice = Number(response.proposal?.ask_price ?? data.amount);
        if (!Number.isFinite(payout) || !Number.isFinite(askPrice) || askPrice <= 0) return finish(new Error('Deriv returned an invalid payout quote.'));
        finish(undefined, { payout, multiplier: payout / askPrice, quoteAt: Date.now() });
      } catch { finish(new Error('Could not read the Deriv payout quote.')); }
    });
    socket.addEventListener('error', () => finish(new Error('Could not connect to Deriv for a payout quote.')), { once: true });
  });
}

export const getBinaryPayoutQuote = createServerFn({ method: 'GET' }).inputValidator((value: unknown) => quoteInput.parse(value)).handler(async ({ data }) => requestDerivBinaryQuote(data));
