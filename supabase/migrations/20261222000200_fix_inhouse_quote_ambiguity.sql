-- The RETURNS TABLE output variable tick_at can conflict with the column name
-- in an inferred ON CONFLICT target in PL/pgSQL. Name the primary key constraint
-- directly so live in-house quote advancement works in live trading.
CREATE OR REPLACE FUNCTION public.advance_inhouse_market(
  p_symbol text,p_base_price numeric,p_volatility numeric,p_until timestamptz DEFAULT clock_timestamp()
) RETURNS TABLE(tick_at timestamptz,price numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE last_at timestamptz; last_price numeric; target_at timestamptz; step_at timestamptz; step_return numeric;
BEGIN
  IF p_symbol !~ '^[A-Z0-9]{3,16}$' OR p_base_price<=0 OR p_volatility<=0 OR p_volatility>0.01 THEN
    RAISE EXCEPTION 'Invalid in-house market configuration';
  END IF;
  target_at:=to_timestamp(floor(extract(epoch FROM p_until)));
  PERFORM pg_advisory_xact_lock(hashtextextended('inhouse-market:'||p_symbol,0));
  SELECT t.tick_at,t.price INTO last_at,last_price FROM public.inhouse_market_ticks t
    WHERE t.symbol=p_symbol ORDER BY t.tick_at DESC LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.inhouse_market_ticks(symbol,tick_at,price) VALUES(p_symbol,target_at,p_base_price)
      ON CONFLICT DO NOTHING;
    RETURN QUERY SELECT t.tick_at,t.price FROM public.inhouse_market_ticks t WHERE t.symbol=p_symbol AND t.tick_at=target_at;
    RETURN;
  END IF;
  IF last_at>target_at THEN
    RETURN QUERY SELECT t.tick_at,t.price FROM public.inhouse_market_ticks t WHERE t.symbol=p_symbol AND t.tick_at<=target_at ORDER BY t.tick_at DESC LIMIT 1;
    RETURN;
  END IF;
  IF target_at-last_at>interval '1 hour' THEN
    last_at:=target_at-interval '1 hour';
    INSERT INTO public.inhouse_market_ticks(symbol,tick_at,price) VALUES(p_symbol,last_at,last_price)
      ON CONFLICT ON CONSTRAINT inhouse_market_ticks_pkey DO UPDATE SET price=EXCLUDED.price;
  END IF;
  step_at:=last_at+interval '1 second';
  WHILE step_at<=target_at LOOP
    step_return:=((random()*2)-1)*p_volatility;
    last_price:=greatest(0.000000000001,last_price*(1+step_return));
    INSERT INTO public.inhouse_market_ticks(symbol,tick_at,price) VALUES(p_symbol,step_at,last_price)
      ON CONFLICT ON CONSTRAINT inhouse_market_ticks_pkey DO NOTHING;
    SELECT t.price INTO last_price FROM public.inhouse_market_ticks t WHERE t.symbol=p_symbol AND t.tick_at=step_at;
    step_at:=step_at+interval '1 second';
  END LOOP;
  DELETE FROM public.inhouse_market_ticks t WHERE t.symbol=p_symbol
    AND t.tick_at<target_at-interval '1 day'
    AND NOT EXISTS (SELECT 1 FROM public.real_trades r WHERE r.symbol=t.symbol AND r.status='open'
      AND t.tick_at BETWEEN date_trunc('second',r.created_at) AND date_trunc('second',r.expires_at));
  RETURN QUERY SELECT t.tick_at,t.price FROM public.inhouse_market_ticks t WHERE t.symbol=p_symbol AND t.tick_at=target_at;
END $$;
REVOKE ALL ON FUNCTION public.advance_inhouse_market(text,numeric,numeric,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.advance_inhouse_market(text,numeric,numeric,timestamptz) TO service_role;
