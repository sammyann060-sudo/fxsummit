CREATE TABLE public.market_positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  symbol text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('buy','sell')),
  lots numeric(12,2) NOT NULL CHECK (lots >= 0.01),
  contract_units numeric(20,4) NOT NULL CHECK (contract_units > 0),
  leverage numeric(8,2) NOT NULL CHECK (leverage >= 1),
  margin numeric(20,8) NOT NULL CHECK (margin > 0),
  entry_price numeric(30,12) NOT NULL CHECK (entry_price > 0),
  opened_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost','draw')),
  close_price numeric(30,12),
  pnl numeric(20,8),
  payout numeric(20,8) NOT NULL DEFAULT 0,
  closed_at timestamptz
);
CREATE INDEX market_positions_user_open_idx ON public.market_positions(user_id, opened_at DESC) WHERE status='open';
ALTER TABLE public.market_positions ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.market_positions TO authenticated;
GRANT ALL ON public.market_positions TO service_role;
CREATE POLICY "Users read own market positions" ON public.market_positions FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE POLICY "Staff read market positions" ON public.market_positions FOR SELECT TO authenticated USING(public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'agent'));

CREATE OR REPLACE FUNCTION public.open_market_position(p_user_id uuid,p_symbol text,p_direction text,p_lots numeric,p_contract_units numeric,p_leverage numeric,p_price numeric)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE wallet_balance numeric; margin_required numeric; position_id uuid; category text;
BEGIN
  IF auth.uid() IS DISTINCT FROM p_user_id OR p_direction NOT IN ('buy','sell') OR p_price<=0 OR p_lots<0.01 OR p_lots>100 OR round(p_lots,2)<>p_lots OR p_contract_units<=0 OR p_contract_units>100000 OR p_leverage<1 OR p_leverage>100 THEN
    RAISE EXCEPTION 'Invalid lot position';
  END IF;
  IF p_symbol NOT IN ('V10','V25','V50','V75','V100','V10S','V25S','V50S','V75S','V100S','US30','US500','USTEC','US2000','DE40','UK100','FR40','EU50','JP225','HK50','AUS200','CH20','ES35','IT40','CN50','VIX','XAUUSD','XAGUSD','XPTUSD','XPDUSD','XAUEUR','XAGEUR','EURUSD','GBPUSD','AUDUSD','USDJPY','EURGBP','EURAUD','EURNZD','EURCAD','EURCHF','EURJPY','GBPAUD','GBPNZD','GBPCAD','GBPCHF','GBPJPY','AUDNZD','AUDCAD','AUDCHF','AUDJPY','NZDUSD','NZDCAD','NZDCHF','NZDJPY','USDCAD','USDCHF','CADCHF','CADJPY','CHFJPY','USDZAR','EURZAR','USDTRY','EURTRY','USDMXN','USDSGD','USDHKD','USDNOK','EURNOK','USDSEK','EURSEK','USDDKK','USDPLN','EURPLN','USDHUF','EURHUF','USDCZK','EURCZK','USDCNH','USDTHB','USDINR','USDBRL','BTCUSD','ETHUSD','SOLUSD','XRPUSD','BNBUSD','ADAUSD','DOGEUSD','DOTUSD','LTCUSD','BCHUSD','LINKUSD','AVAXUSD','TRXUSD','TONUSD','XLMUSD','UNIUSD','ATOMUSD','NEARUSD','APTUSD','SUIUSD','SHIBUSD','ETCUSD','FILUSD','AAVEUSD','ALGOUSD','WTI','BRENT','NATGAS','GASOLINE','HEATOIL','COPPER','COFFEE','COCOA','SUGAR','COTTON','WHEAT','CORN','SOYBEAN','AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','NFLX','AMD','INTC','ORCL','ADBE','CRM','IBM','CSCO','AVGO','QCOM','PYPL','COIN','JPM','BAC','GS','V','MA','WMT','COST','KO','PEP','MCD','NKE','DIS','XOM','CVX','BA','BABA','UBER','SPOT','SONY','SAP','ASML') THEN RAISE EXCEPTION 'Choose a listed market'; END IF;
  category:=CASE WHEN p_symbol IN ('EURUSD','GBPUSD','AUDUSD','USDJPY','EURGBP','EURAUD','EURNZD','EURCAD','EURCHF','EURJPY','GBPAUD','GBPNZD','GBPCAD','GBPCHF','GBPJPY','AUDNZD','AUDCAD','AUDCHF','AUDJPY','NZDUSD','NZDCAD','NZDCHF','NZDJPY','USDCAD','USDCHF','CADCHF','CADJPY','CHFJPY','USDZAR','EURZAR','USDTRY','EURTRY','USDMXN','USDSGD','USDHKD','USDNOK','EURNOK','USDSEK','EURSEK','USDDKK','USDPLN','EURPLN','USDHUF','EURHUF','USDCZK','EURCZK','USDCNH','USDTHB','USDINR','USDBRL') THEN 'forex' ELSE 'other' END;
  IF category='forex' AND (p_contract_units<>100000 OR p_leverage<>100) THEN RAISE EXCEPTION 'Invalid forex contract settings'; END IF;
  IF p_symbol IN ('XAUUSD','XAUEUR','XPTUSD','XPDUSD') AND (p_contract_units<>100 OR p_leverage<>20) THEN RAISE EXCEPTION 'Invalid metal contract settings'; END IF;
  IF p_symbol IN ('XAGUSD','XAGEUR') AND (p_contract_units<>5000 OR p_leverage<>20) THEN RAISE EXCEPTION 'Invalid silver contract settings'; END IF;
  IF p_symbol IN ('WTI','BRENT','NATGAS','GASOLINE','HEATOIL') AND (p_contract_units<>CASE WHEN p_symbol='NATGAS' THEN 10000 ELSE 1000 END OR p_leverage<>10) THEN RAISE EXCEPTION 'Invalid energy contract settings'; END IF;
  IF p_symbol IN ('COPPER','COFFEE','COCOA','SUGAR','COTTON','WHEAT','CORN','SOYBEAN') AND (p_contract_units<>100 OR p_leverage<>10) THEN RAISE EXCEPTION 'Invalid commodity contract settings'; END IF;
  IF p_symbol IN ('V10','V25','V50','V75','V100','V10S','V25S','V50S','V75S','V100S','US30','US500','USTEC','US2000','DE40','UK100','FR40','EU50','JP225','HK50','AUS200','CH20','ES35','IT40','CN50','VIX') AND (p_contract_units<>1 OR p_leverage<>20) THEN RAISE EXCEPTION 'Invalid index contract settings'; END IF;
  IF p_symbol IN ('AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','NFLX','AMD','INTC','ORCL','ADBE','CRM','IBM','CSCO','AVGO','QCOM','PYPL','COIN','JPM','BAC','GS','V','MA','WMT','COST','KO','PEP','MCD','NKE','DIS','XOM','CVX','BA','BABA','UBER','SPOT','SONY','SAP','ASML') AND (p_contract_units<>1 OR p_leverage<>5) THEN RAISE EXCEPTION 'Invalid stock contract settings'; END IF;
  IF p_symbol IN ('BTCUSD','ETHUSD','SOLUSD','XRPUSD','BNBUSD','ADAUSD','DOGEUSD','DOTUSD','LTCUSD','BCHUSD','LINKUSD','AVAXUSD','TRXUSD','TONUSD','XLMUSD','UNIUSD','ATOMUSD','NEARUSD','APTUSD','SUIUSD','SHIBUSD','ETCUSD','FILUSD','AAVEUSD','ALGOUSD') AND (p_contract_units<>1 OR p_leverage<>2) THEN RAISE EXCEPTION 'Invalid crypto contract settings'; END IF;
  margin_required:=CASE WHEN category='forex' THEN p_lots*p_contract_units/p_leverage ELSE p_price*p_lots*p_contract_units/p_leverage END;
  IF margin_required<=0 THEN RAISE EXCEPTION 'Could not calculate position margin'; END IF;
  INSERT INTO public.funding_wallets(user_id,asset) VALUES(p_user_id,'USDT') ON CONFLICT(user_id,asset) DO NOTHING;
  SELECT balance INTO wallet_balance FROM public.funding_wallets WHERE user_id=p_user_id AND asset='USDT' FOR UPDATE;
  IF wallet_balance<margin_required THEN RAISE EXCEPTION 'Insufficient USDT balance for required margin'; END IF;
  UPDATE public.funding_wallets SET balance=balance-margin_required,updated_at=now() WHERE user_id=p_user_id AND asset='USDT';
  INSERT INTO public.market_positions(user_id,symbol,direction,lots,contract_units,leverage,margin,entry_price)
    VALUES(p_user_id,p_symbol,p_direction,p_lots,p_contract_units,p_leverage,margin_required,p_price) RETURNING id INTO position_id;
  RETURN position_id;
END $$;
REVOKE ALL ON FUNCTION public.open_market_position(uuid,text,text,numeric,numeric,numeric,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.open_market_position(uuid,text,text,numeric,numeric,numeric,numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.close_market_position(p_position_id uuid,p_price numeric)
RETURNS TABLE(position_id uuid,closed_status text,closed_pnl numeric,payout numeric,returned_balance numeric,closed_price numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE pos public.market_positions%ROWTYPE; raw_pnl numeric; settle_pnl numeric; payout_amount numeric; wallet_after numeric;
BEGIN
  IF auth.uid() IS NULL OR p_price<=0 THEN RAISE EXCEPTION 'Invalid close request'; END IF;
  SELECT * INTO pos FROM public.market_positions WHERE id=p_position_id AND user_id=auth.uid() AND status='open' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Open position not found'; END IF;
  raw_pnl:=(p_price-pos.entry_price)*pos.lots*pos.contract_units*CASE WHEN pos.direction='buy' THEN 1 ELSE -1 END;
  IF pos.symbol ~ '^[A-Z]{3}(JPY|CHF|CAD)$' THEN raw_pnl:=raw_pnl/nullif(p_price,0); END IF;
  settle_pnl:=greatest(-pos.margin,raw_pnl);
  payout_amount:=greatest(0,pos.margin+settle_pnl);
  UPDATE public.funding_wallets SET balance=balance+payout_amount,updated_at=now() WHERE user_id=pos.user_id AND asset='USDT' RETURNING balance INTO wallet_after;
  UPDATE public.market_positions SET status=CASE WHEN settle_pnl>0 THEN 'won' WHEN settle_pnl<0 THEN 'lost' ELSE 'draw' END,close_price=p_price,pnl=settle_pnl,payout=payout_amount,closed_at=now() WHERE id=pos.id;
  RETURN QUERY SELECT pos.id,CASE WHEN settle_pnl>0 THEN 'won' WHEN settle_pnl<0 THEN 'lost' ELSE 'draw' END,settle_pnl,payout_amount,wallet_after,p_price;
END $$;
REVOKE ALL ON FUNCTION public.close_market_position(uuid,numeric) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.close_market_position(uuid,numeric) TO authenticated;
