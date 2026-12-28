-- Apply the existing live trading and risk settings to the newer lot-position flow.
ALTER TABLE public.market_positions
  ADD COLUMN IF NOT EXISTS forced_win boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS win_rate_controlled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payout_multiplier numeric(12,8) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS reserved_profit numeric(20,8) NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.enforce_market_position_admin_controls()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cfg public.site_settings%ROWTYPE;
  open_market numeric;
  open_user numeric;
  daily_loss numeric;
  weekly_loss numeric;
  monthly_loss numeric;
  recent_orders integer;
  agent_account boolean;
  win_rate numeric;
  payout_multiplier numeric;
  profit_to_reserve numeric;
  reserve_available numeric;
BEGIN
  SELECT * INTO cfg FROM public.site_settings WHERE id = true;
  IF NOT FOUND OR NOT cfg.trading_enabled OR NOT cfg.real_trading_enabled OR (NEW.by_robot AND NOT cfg.robot_enabled) THEN
    RAISE EXCEPTION 'Live trading is currently unavailable';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('real-user:' || NEW.user_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('real-market-position:' || NEW.symbol, 0));

  SELECT
    coalesce((SELECT sum(margin) FROM public.market_positions WHERE status = 'open' AND symbol = NEW.symbol), 0)
    + coalesce((SELECT sum(stake) FROM public.real_trades WHERE status = 'open' AND symbol = NEW.symbol), 0)
  INTO open_market;
  SELECT
    coalesce((SELECT sum(margin) FROM public.market_positions WHERE status = 'open' AND user_id = NEW.user_id), 0)
    + coalesce((SELECT sum(stake) FROM public.real_trades WHERE status = 'open' AND user_id = NEW.user_id), 0)
  INTO open_user;

  IF cfg.real_market_exposure_cap > 0 AND open_market + NEW.margin > cfg.real_market_exposure_cap THEN
    RAISE EXCEPTION 'Market exposure limit reached';
  END IF;
  IF cfg.real_user_exposure_cap > 0 AND open_user + NEW.margin > cfg.real_user_exposure_cap THEN
    RAISE EXCEPTION 'Your open trade exposure limit has been reached';
  END IF;

  SELECT coalesce(sum(loss_amount), 0) INTO daily_loss FROM (
    SELECT -pnl AS loss_amount FROM public.market_positions
      WHERE user_id = NEW.user_id AND status <> 'open' AND closed_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL
    SELECT stake - coalesce(payout, 0) FROM public.real_trades
      WHERE user_id = NEW.user_id AND status <> 'open' AND settled_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  ) settled;
  SELECT coalesce(sum(loss_amount), 0) INTO weekly_loss FROM (
    SELECT -pnl AS loss_amount FROM public.market_positions
      WHERE user_id = NEW.user_id AND status <> 'open' AND closed_at >= date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL
    SELECT stake - coalesce(payout, 0) FROM public.real_trades
      WHERE user_id = NEW.user_id AND status <> 'open' AND settled_at >= date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  ) settled;
  SELECT coalesce(sum(loss_amount), 0) INTO monthly_loss FROM (
    SELECT -pnl AS loss_amount FROM public.market_positions
      WHERE user_id = NEW.user_id AND status <> 'open' AND closed_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL
    SELECT stake - coalesce(payout, 0) FROM public.real_trades
      WHERE user_id = NEW.user_id AND status <> 'open' AND settled_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  ) settled;

  IF cfg.real_daily_loss_cap > 0 AND greatest(0, daily_loss) + open_user + NEW.margin > cfg.real_daily_loss_cap THEN
    RAISE EXCEPTION 'Daily loss limit reached';
  END IF;
  IF cfg.real_weekly_loss_cap > 0 AND greatest(0, weekly_loss) + open_user + NEW.margin > cfg.real_weekly_loss_cap THEN
    RAISE EXCEPTION 'Weekly loss limit reached';
  END IF;
  IF cfg.real_monthly_loss_cap > 0 AND greatest(0, monthly_loss) + open_user + NEW.margin > cfg.real_monthly_loss_cap THEN
    RAISE EXCEPTION 'Monthly loss limit reached';
  END IF;

  IF cfg.fraud_detection_enabled THEN
    SELECT count(*) INTO recent_orders FROM (
      SELECT id FROM public.market_positions WHERE user_id = NEW.user_id AND opened_at >= now() - interval '1 minute'
      UNION ALL
      SELECT id FROM public.real_trades WHERE user_id = NEW.user_id AND created_at >= now() - interval '1 minute'
    ) recent;
    IF recent_orders >= cfg.fraud_max_trades_per_minute THEN
      RAISE EXCEPTION 'Automated risk check: too many trades in a short period';
    END IF;
  END IF;

  SELECT coalesce(agent_enabled, false) INTO agent_account
    FROM public.client_wallet_controls WHERE user_id = NEW.user_id;
  agent_account := coalesce(agent_account, false);
  win_rate := CASE WHEN agent_account THEN cfg.agent_real_win_rate_percent ELSE cfg.user_real_win_rate_percent END;
  payout_multiplier := CASE WHEN win_rate <= 0 THEN 1 ELSE greatest(1, round(cfg.real_rtp_target_percent / win_rate, 8)) END;
  profit_to_reserve := round(NEW.margin * (payout_multiplier - 1), 8);
  NEW.win_rate_controlled := true;
  NEW.forced_win := win_rate >= 100 OR (win_rate > 0 AND random() * 100 < win_rate);
  NEW.payout_multiplier := payout_multiplier;
  NEW.reserved_profit := profit_to_reserve;

  UPDATE public.real_trading_reserves
    SET available = available - profit_to_reserve,
        reserved_profit = real_trading_reserves.reserved_profit + profit_to_reserve,
        reserved_stakes = real_trading_reserves.reserved_stakes + NEW.margin,
        updated_at = now()
    WHERE asset = 'USDT' AND available >= profit_to_reserve
    RETURNING available INTO reserve_available;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trading is paused because the payout reserve is insufficient'; END IF;
  INSERT INTO public.real_trading_reserve_ledger(asset, amount, kind, reference_id, note, available_after, reserved_profit_after, reserved_stakes_after)
    SELECT 'USDT', 0, 'profit_reserved', NEW.id, 'Payout reserve held for lot-position win-rate settlement', reserve_available, reserved_profit, reserved_stakes
    FROM public.real_trading_reserves WHERE asset = 'USDT';

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_real_trade_risk_limits() FROM PUBLIC, anon, authenticated;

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
BEGIN
  IF auth.uid() IS NULL OR p_price <= 0 THEN RAISE EXCEPTION 'Invalid close request'; END IF;
  SELECT * INTO pos FROM public.market_positions WHERE id = p_position_id AND user_id = auth.uid() AND status = 'open' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Open position not found'; END IF;

  IF pos.win_rate_controlled THEN
    result := CASE WHEN pos.forced_win THEN 'won' ELSE 'lost' END;
    settle_pnl := CASE WHEN pos.forced_win THEN round(pos.margin * (pos.payout_multiplier - 1), 8) ELSE -pos.margin END;
    payout_amount := CASE WHEN pos.forced_win THEN pos.margin + settle_pnl ELSE 0 END;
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
      UPDATE public.real_trading_reserves SET available = available + pos.reserved_profit + pos.margin,
        reserved_profit = reserved_profit - pos.reserved_profit, reserved_stakes = reserved_stakes - pos.margin, updated_at = now()
        WHERE asset = 'USDT' RETURNING available, reserved_profit, reserved_stakes INTO reserve_available, reserve_locked, stakes_locked;
      INSERT INTO public.real_trading_reserve_ledger(asset, amount, kind, reference_id, note, available_after, reserved_profit_after, reserved_stakes_after)
        VALUES ('USDT', pos.margin, 'trade_loss', pos.id, 'Lot-position margin settled as a loss', reserve_available, reserve_locked, stakes_locked);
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

CREATE TRIGGER enforce_market_position_admin_controls
  BEFORE INSERT ON public.market_positions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_market_position_admin_controls();

REVOKE ALL ON FUNCTION public.enforce_market_position_admin_controls() FROM PUBLIC, anon, authenticated;

-- Keep contract orders and lot positions under the same combined exposure/risk caps.
CREATE OR REPLACE FUNCTION public.enforce_real_trade_risk_limits()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cfg public.site_settings%ROWTYPE;
  open_market numeric;
  open_user numeric;
  daily_loss numeric;
  weekly_loss numeric;
  monthly_loss numeric;
  recent_orders integer;
BEGIN
  SELECT * INTO cfg FROM public.site_settings WHERE id = true;
  IF NOT FOUND OR NOT cfg.trading_enabled OR NOT cfg.real_trading_enabled OR (NEW.by_robot AND NOT cfg.robot_enabled) THEN
    RAISE EXCEPTION 'Live trading is currently unavailable';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('real-user:' || NEW.user_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('real-market-position:' || NEW.symbol, 0));

  SELECT
    coalesce((SELECT sum(stake) FROM public.real_trades WHERE status = 'open' AND symbol = NEW.symbol), 0)
    + coalesce((SELECT sum(margin) FROM public.market_positions WHERE status = 'open' AND symbol = NEW.symbol), 0)
  INTO open_market;
  SELECT
    coalesce((SELECT sum(stake) FROM public.real_trades WHERE status = 'open' AND user_id = NEW.user_id), 0)
    + coalesce((SELECT sum(margin) FROM public.market_positions WHERE status = 'open' AND user_id = NEW.user_id), 0)
  INTO open_user;

  IF cfg.real_market_exposure_cap > 0 AND open_market + NEW.stake > cfg.real_market_exposure_cap THEN
    RAISE EXCEPTION 'Market exposure limit reached';
  END IF;
  IF cfg.real_user_exposure_cap > 0 AND open_user + NEW.stake > cfg.real_user_exposure_cap THEN
    RAISE EXCEPTION 'Your open trade exposure limit has been reached';
  END IF;

  SELECT coalesce(sum(loss_amount), 0) INTO daily_loss FROM (
    SELECT -pnl AS loss_amount FROM public.market_positions
      WHERE user_id = NEW.user_id AND status <> 'open' AND closed_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL
    SELECT stake - coalesce(payout, 0) FROM public.real_trades
      WHERE user_id = NEW.user_id AND status <> 'open' AND settled_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  ) settled;
  SELECT coalesce(sum(loss_amount), 0) INTO weekly_loss FROM (
    SELECT -pnl AS loss_amount FROM public.market_positions
      WHERE user_id = NEW.user_id AND status <> 'open' AND closed_at >= date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL
    SELECT stake - coalesce(payout, 0) FROM public.real_trades
      WHERE user_id = NEW.user_id AND status <> 'open' AND settled_at >= date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  ) settled;
  SELECT coalesce(sum(loss_amount), 0) INTO monthly_loss FROM (
    SELECT -pnl AS loss_amount FROM public.market_positions
      WHERE user_id = NEW.user_id AND status <> 'open' AND closed_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
    UNION ALL
    SELECT stake - coalesce(payout, 0) FROM public.real_trades
      WHERE user_id = NEW.user_id AND status <> 'open' AND settled_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  ) settled;

  IF cfg.real_daily_loss_cap > 0 AND greatest(0, daily_loss) + open_user + NEW.stake > cfg.real_daily_loss_cap THEN
    RAISE EXCEPTION 'Daily loss limit reached';
  END IF;
  IF cfg.real_weekly_loss_cap > 0 AND greatest(0, weekly_loss) + open_user + NEW.stake > cfg.real_weekly_loss_cap THEN
    RAISE EXCEPTION 'Weekly loss limit reached';
  END IF;
  IF cfg.real_monthly_loss_cap > 0 AND greatest(0, monthly_loss) + open_user + NEW.stake > cfg.real_monthly_loss_cap THEN
    RAISE EXCEPTION 'Monthly loss limit reached';
  END IF;

  IF cfg.fraud_detection_enabled THEN
    SELECT count(*) INTO recent_orders FROM (
      SELECT id FROM public.real_trades WHERE user_id = NEW.user_id AND created_at >= now() - interval '1 minute'
      UNION ALL
      SELECT id FROM public.market_positions WHERE user_id = NEW.user_id AND opened_at >= now() - interval '1 minute'
    ) recent;
    IF recent_orders >= cfg.fraud_max_trades_per_minute THEN
      RAISE EXCEPTION 'Automated risk check: too many trades in a short period';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
