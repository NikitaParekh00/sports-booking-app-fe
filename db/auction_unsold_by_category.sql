-- Unsold players by category — sold = auction_players.player_pool_id = auction_player_pool.id
--
-- 1) Run the migration + backfill once (section A).
-- 2) Set your session UUID in section B and run the SELECT.
--
-- Duplicate names: backfill only links when name is unique; fix remaining rows manually:
--   UPDATE auction_players SET player_pool_id = '<pool-row-uuid>' WHERE id = '<sale-row-uuid>';

-- ========== A) One-time: column + backfill (safe to re-run) ==========
ALTER TABLE public.auction_players
ADD COLUMN IF NOT EXISTS player_pool_id UUID REFERENCES public.auction_player_pool(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_auction_players_player_pool
    ON public.auction_players (player_pool_id);

UPDATE public.auction_players ap
SET player_pool_id = app.id
FROM public.auction_player_pool app
WHERE ap.session_id = app.session_id
  AND ap.player_pool_id IS NULL
  AND trim(lower(ap.player_name)) = trim(lower(app.name))
  AND (
      SELECT count(*)
      FROM public.auction_player_pool app2
      WHERE app2.session_id = ap.session_id
        AND trim(lower(app2.name)) = trim(lower(app.name))
  ) = 1;

-- Sales still missing player_pool_id (duplicate names — set id by hand)
-- SELECT ap.id AS sale_id, ap.player_name, ap.team_id, ap.bid_amount
-- FROM public.auction_players ap
-- WHERE ap.session_id = 'PASTE_SESSION_UUID_HERE'
--   AND ap.player_pool_id IS NULL;

-- ========== B) Unsold Platinum (all pool columns) ==========
-- Change category or session id as needed.
SELECT app.*
FROM public.auction_player_pool AS app
WHERE app.session_id = 'PASTE_SESSION_UUID_HERE'::uuid
  AND trim(lower(app.category)) = 'platinum'
  AND NOT EXISTS (
      SELECT 1
      FROM public.auction_players AS ap
      WHERE ap.session_id = app.session_id
        AND ap.player_pool_id = app.id
  )
ORDER BY app.player_order ASC;