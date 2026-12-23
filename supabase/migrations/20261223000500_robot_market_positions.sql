ALTER TABLE public.market_positions ADD COLUMN IF NOT EXISTS by_robot boolean NOT NULL DEFAULT false;
DROP FUNCTION IF EXISTS public.open_market_position(uuid,text,text,numeric,numeric,numeric,numeric);

CREATE OR REPLACE FUNCTION public.open_market_position(p_user_id uuid,p_symbol text,p_direction text,p_lots numeric,p_contract_units numeric,p_leverage numeric,p_price numeric,p_by_robot boolean DEFAULT false)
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
  INSERT INTO public.market_positions(user_id,symbol,direction,lots,contract_units,leverage,margin,entry_price,by_robot)
    VALUES(p_user_id,p_symbol,p_direction,p_lots,p_contract_units,p_leverage,margin_required,p_price,COALESCE(p_by_robot,false)) RETURNING id INTO position_id;
  RETURN position_id;
END $$;
REVOKE ALL ON FUNCTION public.open_market_position(uuid,text,text,numeric,numeric,numeric,numeric,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.open_market_position(uuid,text,text,numeric,numeric,numeric,numeric,boolean) TO authenticated;
