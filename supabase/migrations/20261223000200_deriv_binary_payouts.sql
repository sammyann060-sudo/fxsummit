ALTER TABLE public.real_trades
  ALTER COLUMN payout_multiplier TYPE numeric(12,8),
  ADD COLUMN IF NOT EXISTS binary_duration_unit text NOT NULL DEFAULT 's'
    CHECK (binary_duration_unit IN ('s','m','t')),
  ADD COLUMN IF NOT EXISTS binary_duration_value integer;

CREATE OR REPLACE FUNCTION public.set_real_trade_binary_payout(p_trade_id uuid, p_multiplier numeric, p_duration_unit text, p_duration_value integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  tx public.real_trades%ROWTYPE;
  next_profit numeric;
  delta numeric;
  reserve_available numeric;
  reserve_locked numeric;
  stakes_locked numeric;
BEGIN
  IF auth.uid() IS NULL OR p_multiplier IS NULL OR p_multiplier < 1 OR p_multiplier > 1000 OR p_duration_unit IS NULL OR p_duration_unit NOT IN ('m','t') OR p_duration_value IS NULL OR p_duration_value NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid Deriv payout quote';
  END IF;
  SELECT * INTO tx FROM public.real_trades WHERE id=p_trade_id AND user_id=auth.uid() FOR UPDATE;
  IF NOT FOUND OR tx.status <> 'open' OR tx.contract_type NOT IN ('up_down','over_under','even_odd') THEN
    RAISE EXCEPTION 'Binary contract is no longer open';
  END IF;

  next_profit := round(tx.stake * (p_multiplier - 1), 8);
  delta := next_profit - tx.reserved_profit;
  IF delta > 0 THEN
    UPDATE public.real_trading_reserves
      SET available=available-delta, reserved_profit=reserved_profit+delta, updated_at=now()
      WHERE asset='USDT' AND available >= delta;
    IF NOT FOUND THEN
      UPDATE public.real_trading_reserves
        SET available=available+tx.reserved_profit, reserved_profit=reserved_profit-tx.reserved_profit, reserved_stakes=reserved_stakes-tx.stake, updated_at=now()
        WHERE asset='USDT' RETURNING available,reserved_profit,reserved_stakes INTO reserve_available,reserve_locked,stakes_locked;
      INSERT INTO public.real_trading_reserve_ledger(asset,amount,kind,reference_id,note,available_after,reserved_profit_after,reserved_stakes_after)
        VALUES('USDT',0,'reserve_released',tx.id,'Deriv payout exceeded available reserve; unused payout reserve released',reserve_available,reserve_locked,stakes_locked);
      UPDATE public.funding_wallets SET balance=balance+tx.stake,updated_at=now()
        WHERE user_id=tx.user_id AND asset='USDT';
      UPDATE public.real_trades SET status='draw',payout=tx.stake,reserved_profit=0,close_price=entry_price,expires_at=now()
        WHERE id=tx.id;
      RETURN;
    END IF;
  ELSE
    UPDATE public.real_trading_reserves
      SET available=available-delta, reserved_profit=reserved_profit+delta, updated_at=now()
      WHERE asset='USDT';
  END IF;
  UPDATE public.real_trades
    SET payout_multiplier=p_multiplier, reserved_profit=next_profit,
        forced_win=false, win_rate_controlled=false,
        binary_duration_unit=p_duration_unit, binary_duration_value=p_duration_value,
        expires_at=clock_timestamp()+make_interval(secs=>CASE WHEN p_duration_unit='m' THEN p_duration_value*60 ELSE p_duration_value END)
    WHERE id=tx.id;
END $$;

REVOKE ALL ON FUNCTION public.set_real_trade_binary_payout(uuid,numeric,text,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_real_trade_binary_payout(uuid,numeric,text,integer) TO authenticated;
