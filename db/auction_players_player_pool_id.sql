-- Link sold players to auction_player_pool row (fixes duplicate names / max bid reserve)
ALTER TABLE public.auction_players
ADD COLUMN IF NOT EXISTS player_pool_id UUID REFERENCES public.auction_player_pool(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_auction_players_player_pool
    ON public.auction_players (player_pool_id);

-- Backfill when name is unique within the session
UPDATE public.auction_players ap
SET player_pool_id = app.id,
    player_category = COALESCE(NULLIF(TRIM(ap.player_category), ''), app.category, ap.player_category)
FROM public.auction_player_pool app
WHERE ap.session_id = app.session_id
  AND trim(lower(ap.player_name)) = trim(lower(app.name))
  AND ap.player_pool_id IS NULL
  AND (
      SELECT COUNT(*)
      FROM public.auction_player_pool app2
      WHERE app2.session_id = ap.session_id AND app2.name = ap.name
  ) = 1;

-- Sync category from pool (fixes Platinum showing 0/1 when row had default "Regular")
UPDATE public.auction_players ap
SET player_category = app.category
FROM public.auction_player_pool app
WHERE ap.player_pool_id = app.id
  AND app.category IS NOT NULL
  AND trim(app.category) <> ''
  AND (
      ap.player_category IS NULL
      OR trim(ap.player_category) = ''
      OR lower(trim(ap.player_category)) = 'regular'
  );

UPDATE public.auction_players ap
SET player_category = app.category,
    player_pool_id = COALESCE(ap.player_pool_id, app.id)
FROM public.auction_player_pool app
WHERE ap.session_id = app.session_id
  AND trim(lower(ap.player_name)) = trim(lower(app.name))
  AND ap.player_pool_id IS NULL
  AND app.category IS NOT NULL
  AND trim(app.category) <> ''
  AND (
      SELECT COUNT(*)
      FROM public.auction_player_pool app2
      WHERE app2.session_id = ap.session_id AND app2.name = ap.name
  ) = 1
  AND (
      ap.player_category IS NULL
      OR trim(ap.player_category) = ''
      OR lower(trim(ap.player_category)) = 'regular'
  );