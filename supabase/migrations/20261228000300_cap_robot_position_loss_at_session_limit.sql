ALTER TABLE public.market_positions
  ADD COLUMN IF NOT EXISTS robot_loss_limit numeric(20,8) NOT NULL DEFAULT 0
    CHECK (robot_loss_limit >= 0);

CREATE OR REPLACE FUNCTION public.set_market_position_robot_loss_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.by_robot THEN
    NEW.robot_loss_limit := coalesce(nullif(current_setting('app.robot_loss_limit', true), '')::numeric, 0);
  ELSE
    NEW.robot_loss_limit := 0;
  END IF;
  IF NEW.robot_loss_limit < 0 OR NEW.robot_loss_limit > 1000000 THEN
    RAISE EXCEPTION 'Invalid robot loss limit';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS set_market_position_robot_loss_limit ON public.market_positions;
CREATE TRIGGER set_market_position_robot_loss_limit
  BEFORE INSERT ON public.market_positions
  FOR EACH ROW EXECUTE FUNCTION public.set_market_position_robot_loss_limit();

CREATE OR REPLACE FUNCTION public.open_market_position(
  p_user_id uuid,
  p_symbol text,
  p_direction text,
  p_lots numeric,
  p_contract_units numeric,
  p_leverage numeric,
  p_price numeric,
  p_by_robot boolean,
  p_robot_loss_limit numeric
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_robot_loss_limit < 0 OR p_robot_loss_limit > 1000000 OR (NOT p_by_robot AND p_robot_loss_limit <> 0) THEN
    RAISE EXCEPTION 'Invalid robot loss limit';
  END IF;
  PERFORM set_config('app.robot_loss_limit', p_robot_loss_limit::text, true);
  RETURN public.open_market_position(p_user_id, p_symbol, p_direction, p_lots, p_contract_units, p_leverage, p_price, p_by_robot);
END;
$$;
REVOKE ALL ON FUNCTION public.open_market_position(uuid, text, text, numeric, numeric, numeric, numeric, boolean, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_market_position(uuid, text, text, numeric, numeric, numeric, numeric, boolean, numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.close_market_position(p_position_id uuid, p_price numeric)
RETURNS TABLE(position_id uuid, closed_status text, closed_pnl numeric, payout numeric, returned_balance numeric, closed_price numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  pos public.market_positions%ROWTYPE;
  raw_pnl numeric;
  settle_pnl numeric;
  payout_amount numeric;
  result text;
  wallet_after numeric;
  reserve_available numeric;
  reserve_locked numeric;
  stakes_locked numeric;
  loss_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR p_price <= 0 THEN RAISE EXCEPTION 'Invalid close request'; END IF;
  SELECT * INTO pos FROM public.market_positions WHERE id = p_position_id AND user_id = auth.uid() AND status = 'open' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Open position not found'; END IF;

  IF pos.win_rate_controlled THEN
    result := CASE WHEN pos.forced_win THEN 'won' ELSE 'lost' END;
    loss_amount := CASE WHEN pos.forced_win THEN 0 ELSE least(pos.margin, CASE WHEN pos.by_robot AND pos.robot_loss_limit > 0 THEN pos.robot_loss_limit ELSE pos.margin END) END;
    settle_pnl := CASE WHEN pos.forced_win THEN round(pos.margin * (pos.payout_multiplier - 1), 8) ELSE -loss_amount END;
    payout_amount := greatest(0, pos.margin + settle_pnl);
  ELSE
    raw_pnl := (p_price - pos.entry_price) * pos.lots * pos.contract_units * CASE WHEN pos.direction = 'buy' THEN 1 ELSE -1 END;
    IF pos.symbol ~ '^[A-Z]{3}(JPY|CHF|CAD)$' THEN raw_pnl := raw_pnl / nullif(p_price, 0); END IF;
    settle_pnl := greatest(-pos.margin, raw_pnl);
    result := CASE WHEN settle_pnl > 0 THEN 'won' WHEN settle_pnl < 0 THEN 'lost' ELSE 'draw' END;
    payout_amount := greatest(0, pos.margin + settle_pnl);
  END IF;

  UPDATE public.funding_wallets SET balance = balance + payout_amount, updated_at = now()
    WHERE user_id = pos.user_id AND asset = 'USDT' RETURNING balance INTO wallet_after;

  IF pos.win_rate_controlled THEN
    IF result = 'lost' THEN
      UPDATE public.real_trading_reserves SET available = available + pos.reserved_profit + loss_amount,
        reserved_profit = reserved_profit - pos.reserved_profit, reserved_stakes = reserved_stakes - pos.margin, updated_at = now()
        WHERE asset = 'USDT' RETURNING available, reserved_profit, reserved_stakes INTO reserve_available, reserve_locked, stakes_locked;
      INSERT INTO public.real_trading_reserve_ledger(asset, amount, kind, reference_id, note, available_after, reserved_profit_after, reserved_stakes_after)
        VALUES ('USDT', loss_amount, 'trade_loss', pos.id, 'Lot-position loss settled within robot stop-loss limit', reserve_available, reserve_locked, stakes_locked);
    ELSE
      UPDATE public.real_trading_reserves SET available = available + CASE WHEN result = 'draw' THEN pos.reserved_profit ELSE 0 END,
        reserved_profit = reserved_profit - pos.reserved_profit, reserved_stakes = reserved_stakes - pos.margin, updated_at = now()
        WHERE asset = 'USDT' RETURNING available, reserved_profit, reserved_stakes INTO reserve_available, reserve_locked, stakes_locked;
      INSERT INTO public.real_trading_reserve_ledger(asset, amount, kind, reference_id, note, available_after, reserved_profit_after, reserved_stakes_after)
        VALUES ('USDT', CASE WHEN result = 'won' THEN -settle_pnl ELSE 0 END, CASE WHEN result = 'won' THEN 'profit_paid' ELSE 'reserve_released' END,
          pos.id, CASE WHEN result = 'won' THEN 'Lot-position win-rate payout sent' ELSE 'Lot-position payout reserve released' END,
          reserve_available, reserve_locked, stakes_locked);
    END IF;
  END IF;

  UPDATE public.market_positions SET status = result, close_price = p_price, pnl = settle_pnl, payout = payout_amount, closed_at = now()
    WHERE id = pos.id;
  RETURN QUERY SELECT pos.id, result, settle_pnl, payout_amount, wallet_after, p_price;
END;
$$;
REVOKE ALL ON FUNCTION public.close_market_position(uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_market_position(uuid, numeric) TO authenticated;
