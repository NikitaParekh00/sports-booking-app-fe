-- Auction session snapshot — run in Supabase SQL editor
-- Session: 9aaf865b-a146-4395-a65a-ae8016c34c24

-- 1) Session
SELECT *
FROM public.auction_sessions
WHERE id = '9aaf865b-a146-4395-a65a-ae8016c34c24';

-- 2) Settings (if table exists)
SELECT *
FROM public.auction_settings
WHERE session_id = '9aaf865b-a146-4395-a65a-ae8016c34c24';

-- 3) Teams
SELECT *
FROM public.auction_teams
WHERE session_id = '9aaf865b-a146-4395-a65a-ae8016c34c24'
ORDER BY team_number;

-- 4) Sold players + team name (+ pool id when column exists)
SELECT
    ap.id AS sale_id,
    ap.player_name,
    ap.player_category,
    ap.bid_amount,
    ap.player_pool_id,
    at.team_number,
    at.name AS team_name,
    at.budget AS team_budget_after_sale_unknown
FROM public.auction_players ap
JOIN public.auction_teams at ON at.id = ap.team_id
WHERE ap.session_id = '9aaf865b-a146-4395-a65a-ae8016c34c24'
ORDER BY ap.created_at NULLS LAST, ap.player_name;

-- 5) Full player pool (all columns)
SELECT *
FROM public.auction_player_pool
WHERE session_id = '9aaf865b-a146-4395-a65a-ae8016c34c24'
ORDER BY player_order;

-- 6) Pool + sold flag (id match when player_pool_id is set)
SELECT
    app.*,
    (ap.id IS NOT NULL) AS is_sold,
    ap.bid_amount AS sold_for,
    at.name AS sold_to_team
FROM public.auction_player_pool app
LEFT JOIN public.auction_players ap
    ON ap.session_id = app.session_id
   AND ap.player_pool_id = app.id
LEFT JOIN public.auction_teams at ON at.id = ap.team_id
WHERE app.session_id = '9aaf865b-a146-4395-a65a-ae8016c34c24'
ORDER BY app.player_order;

-- 7) Counts by category (pool vs sold by pool id)
SELECT
    trim(lower(app.category)) AS category,
    count(*) AS in_pool,
    count(ap.id) AS sold_by_pool_id
FROM public.auction_player_pool app
LEFT JOIN public.auction_players ap
    ON ap.session_id = app.session_id
   AND ap.player_pool_id = app.id
WHERE app.session_id = '9aaf865b-a146-4395-a65a-ae8016c34c24'
GROUP BY trim(lower(app.category))
ORDER BY category;

-- 8) Unsold Platinum (pool id match)
SELECT app.*
FROM public.auction_player_pool app
WHERE app.session_id = '9aaf865b-a146-4395-a65a-ae8016c34c24'
  AND trim(lower(app.category)) = 'platinum'
  AND NOT EXISTS (
      SELECT 1
      FROM public.auction_players ap
      WHERE ap.session_id = app.session_id
        AND ap.player_pool_id = app.id
  )
ORDER BY app.player_order;

-- 9) Skipped players (if table exists)
-- SELECT sp.*, app.name, app.category, app.phone
-- FROM public.auction_skipped_players sp
-- JOIN public.auction_player_pool app ON app.id = sp.player_pool_id
-- WHERE sp.session_id = '9aaf865b-a146-4395-a65a-ae8016c34c24'
-- ORDER BY sp.player_order;