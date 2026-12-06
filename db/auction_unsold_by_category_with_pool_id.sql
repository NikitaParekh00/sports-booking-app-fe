-- Same as auction_unsold_by_category.sql section B (id match only).
-- Run section A in auction_unsold_by_category.sql first if player_pool_id is missing.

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