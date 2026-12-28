ALTER TABLE public.site_settings
  ADD COLUMN demo_max_move_pips_per_second integer NOT NULL DEFAULT 50
  CHECK (demo_max_move_pips_per_second BETWEEN 1 AND 10000);
