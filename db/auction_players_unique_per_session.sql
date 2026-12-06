-- Sold players: unique per pool row (allows duplicate names in one session).
DROP INDEX IF EXISTS public.idx_auction_players_session_player_name;

CREATE UNIQUE INDEX IF NOT EXISTS idx_auction_players_session_player_pool
    ON public.auction_players (session_id, player_pool_id)
    WHERE player_pool_id IS NOT NULL;

-- Legacy rows without player_pool_id: still one sale per name per session
CREATE UNIQUE INDEX IF NOT EXISTS idx_auction_players_session_player_name_no_pool
    ON public.auction_players (session_id, player_name)
    WHERE player_pool_id IS NULL;