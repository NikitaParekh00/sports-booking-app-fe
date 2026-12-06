import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

export type AuctionPlayerSaleInsert = {
    session_id: string;
    team_id: string;
    player_name: string;
    bid_amount: number;
    player_pool_id?: string | null;
    player_category?: string | null;
    payment_status?: string | null;
    gender?: string | null;
};

function missingColumnError(error: PostgrestError | null, column: string): boolean {
    if (!error) return false;
    const msg = `${error.message ?? ''} ${error.details ?? ''}`.toLowerCase();
    return error.code === 'PGRST204' || msg.includes(column.toLowerCase());
}

/** Insert sold player; tolerates DB without player_pool_id column yet. */
export async function insertAuctionPlayerSale(
    supabase: SupabaseClient,
    row: AuctionPlayerSaleInsert
): Promise<{ error: PostgrestError | null }> {
    const base = {
        session_id: row.session_id,
        team_id: row.team_id,
        player_name: row.player_name,
        bid_amount: row.bid_amount,
        player_category: row.player_category?.trim() || 'Regular',
        payment_status: row.payment_status?.trim() || 'Y',
        gender: row.gender?.trim() || 'M',
    };

    if (row.player_pool_id) {
        const withPool = await supabase.from('auction_players').insert({
            ...base,
            player_pool_id: row.player_pool_id,
        });
        if (!withPool.error) {
            return { error: null };
        }
        if (!missingColumnError(withPool.error, 'player_pool_id')) {
            return { error: withPool.error };
        }
    }

    const { error } = await supabase.from('auction_players').insert(base);
    return { error };
}

export function formatAuctionInsertError(error: PostgrestError | null): string {
    if (!error) return 'Unknown error';
    if (error.code === '23505') {
        return 'This player is already recorded as sold for this session (duplicate name or pool row). Run db/auction_players_unique_per_session.sql in Supabase if you need two players with the same name.';
    }
    return error.message || 'Database rejected the sale';
}