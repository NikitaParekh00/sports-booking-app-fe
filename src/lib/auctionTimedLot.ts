import type { SupabaseClient } from '@supabase/supabase-js';
import { insertAuctionPlayerSale } from '@/lib/auctionPlayerInsert';
import { phoneLast10, phoneMatchVariants } from '@/lib/phoneNormalize';

const DEFAULT_MINIMUM_BID = 5000;

export type AuctionMode = 'live_admin' | 'timed_owner';

export interface TimedAuctionSettings {
    minimum_bid: number;
    players_per_team: number;
    category_minimum_bids?: Record<string, number> | null;
    category_limits?: Record<string, number> | null;
}

export function minBidForPlayer(
    category: string | null | undefined,
    settings: TimedAuctionSettings | null
): number {
    if (category && settings?.category_minimum_bids) {
        const want = category.trim().toLowerCase();
        const key = Object.keys(settings.category_minimum_bids).find(
            (name) => name.trim().toLowerCase() === want
        );
        const c = key != null ? Number(settings.category_minimum_bids[key]) : NaN;
        if (Number.isFinite(c) && c > 0) return c;
    }
    const base = Number(settings?.minimum_bid);
    return Number.isFinite(base) && base > 0 ? base : DEFAULT_MINIMUM_BID;
}

export async function loadTimedSettings(
    supabase: SupabaseClient,
    sessionId: string
): Promise<TimedAuctionSettings | null> {
    const { data } = await supabase
        .from('auction_settings')
        .select('minimum_bid, players_per_team, category_minimum_bids')
        .eq('session_id', sessionId)
        .maybeSingle();
    if (!data) return null;
    const limits = await supabase
        .from('auction_settings')
        .select('category_limits')
        .eq('session_id', sessionId)
        .maybeSingle();
    return {
        minimum_bid: Number(data.minimum_bid) || DEFAULT_MINIMUM_BID,
        players_per_team: Number(data.players_per_team) || 11,
        category_minimum_bids: (data.category_minimum_bids as Record<string, number>) ?? null,
        category_limits: limits.error ? null : ((limits.data?.category_limits as Record<string, number>) ?? null),
    };
}

/** Money that must stay in the budget after buying this player, so the remaining slots can still be filled. */
export function minimumReserveAfterThisBid(opts: {
    rosterCategories: Array<string | null | undefined>;
    buyingCategory: string | null | undefined;
    playersPerTeam: number;
    categoryLimits: Record<string, number>;
    categoryMinimumBids: Record<string, number>;
    defaultMinimumBid: number;
}): number {
    const categoryCounts: Record<string, number> = {};
    let playersWithoutLimitedCategory = 0;

    const countOne = (category: string | null | undefined) => {
        const want = category?.trim().toLowerCase();
        const key = want
            ? Object.keys(opts.categoryLimits).find((name) => name.trim().toLowerCase() === want)
            : undefined;
        if (key && opts.categoryLimits[key]) {
            categoryCounts[key] = (categoryCounts[key] || 0) + 1;
        } else {
            playersWithoutLimitedCategory++;
        }
    };

    for (const category of opts.rosterCategories) countOne(category);
    countOne(opts.buyingCategory);

    let total = 0;
    for (const [category, limit] of Object.entries(opts.categoryLimits)) {
        const remainingSlots = Math.max(0, limit - (categoryCounts[category] || 0));
        const categoryMinBid = opts.categoryMinimumBids[category] || opts.defaultMinimumBid;
        total += remainingSlots * categoryMinBid;
    }

    const totalLimitedSlots = Object.values(opts.categoryLimits).reduce((sum, limit) => sum + limit, 0);
    const remainingUnlimitedSlots = Math.max(0, opts.playersPerTeam - totalLimitedSlots - playersWithoutLimitedCategory);
    total += remainingUnlimitedSlots * opts.defaultMinimumBid;
    return total;
}

export function categoryAlreadyFull(
    rosterCategories: Array<string | null | undefined>,
    buyingCategory: string | null | undefined,
    categoryLimits: Record<string, number>
): boolean {
    const want = buyingCategory?.trim().toLowerCase();
    const key = want
        ? Object.keys(categoryLimits).find((name) => name.trim().toLowerCase() === want)
        : undefined;
    if (!key || !categoryLimits[key]) return false;
    const have = rosterCategories.filter(
        (category) => category?.trim().toLowerCase() === want
    ).length;
    return have >= categoryLimits[key];
}

export async function loadRosterCategories(
    supabase: SupabaseClient,
    sessionId: string,
    teamId: string
): Promise<Array<string | null>> {
    const { data: roster } = await supabase
        .from('auction_players')
        .select('player_name, player_category, player_pool_id')
        .eq('team_id', teamId);
    if (!roster?.length) return [];

    const { data: pool } = await supabase
        .from('auction_player_pool')
        .select('id, name, category')
        .eq('session_id', sessionId);
    const poolById = new Map((pool ?? []).map((p) => [String(p.id), p]));

    return roster.map((row) => {
        const poolId = row.player_pool_id as string | null;
        if (poolId) {
            const fromPool = poolById.get(String(poolId));
            if (fromPool?.category) return String(fromPool.category);
        }
        const stored = row.player_category as string | null;
        if (stored && stored.trim()) return stored.trim();
        const name = row.player_name as string;
        const matches = (pool ?? []).filter(
            (p) => String(p.name).trim().toLowerCase() === name.trim().toLowerCase()
        );
        if (matches.length === 1 && matches[0].category) {
            return (matches[0].category as string) ?? null;
        }
        return null;
    });
}

export function maxBidForRoster(opts: {
    budget: number;
    rosterCategories: Array<string | null | undefined>;
    buyingCategory: string | null | undefined;
    settings: TimedAuctionSettings | null;
}): number {
    const defaultMinimumBid = Number(opts.settings?.minimum_bid) > 0 ? Number(opts.settings?.minimum_bid) : DEFAULT_MINIMUM_BID;
    const reserve = minimumReserveAfterThisBid({
        rosterCategories: opts.rosterCategories,
        buyingCategory: opts.buyingCategory,
        playersPerTeam: opts.settings?.players_per_team || 11,
        categoryLimits: opts.settings?.category_limits ?? {},
        categoryMinimumBids: opts.settings?.category_minimum_bids ?? {},
        defaultMinimumBid,
    });
    return opts.budget - reserve;
}

export async function findTeamForOwnerPhone(
    supabase: SupabaseClient,
    sessionId: string,
    phone: string
): Promise<{ id: string; name: string; budget: number; team_number: number } | null> {
    const variants = phoneMatchVariants(phone);
    const last10 = phoneLast10(phone);

    const { data: teams } = await supabase
        .from('auction_teams')
        .select('id, name, budget, team_number, owner_phone')
        .eq('session_id', sessionId);

    if (!teams?.length) return null;

    for (const t of teams) {
        if (!t.owner_phone) continue;
        if (variants.includes(t.owner_phone.trim())) return t;
        if (last10 && phoneLast10(t.owner_phone) === last10) return t;
    }
    return null;
}

export async function boughtPlayerPoolIds(
    supabase: SupabaseClient,
    sessionId: string
): Promise<Set<string>> {
    const [{ data: sold }, { data: pool }] = await Promise.all([
        supabase.from('auction_players').select('player_name, player_pool_id').eq('session_id', sessionId),
        supabase.from('auction_player_pool').select('id, name').eq('session_id', sessionId),
    ]);

    const poolRows = pool ?? [];
    const ids = new Set<string>();
    for (const row of sold ?? []) {
        if (row.player_pool_id) {
            ids.add(String(row.player_pool_id));
            continue;
        }
        const name = row.player_name as string;
        const matches = poolRows.filter((p) => p.name === name);
        if (matches.length === 1) {
            ids.add(String(matches[0].id));
        }
    }
    return ids;
}

/** @deprecated use boughtPlayerPoolIds — name keys break duplicate player names */
export async function boughtPlayerNames(
    supabase: SupabaseClient,
    sessionId: string
): Promise<Set<string>> {
    const { data } = await supabase
        .from('auction_players')
        .select('player_name')
        .eq('session_id', sessionId);
    return new Set((data ?? []).map((r) => r.player_name));
}

type PoolRow = { id: string; name: string; category?: string | null; player_order: number };

export async function loadOrderedPool(
    supabase: SupabaseClient,
    sessionId: string
): Promise<PoolRow[]> {
    const { data: pool } = await supabase
        .from('auction_player_pool')
        .select('id, name, category, player_order')
        .eq('session_id', sessionId)
        .order('player_order', { ascending: true });
    return pool ?? [];
}

/** Index matches live auction: position in full pool list; skips sold when resolving display. */
export function findUnsoldFromIndex(
    pool: PoolRow[],
    boughtPoolIds: Set<string>,
    startIndex: number
): { player: PoolRow; index: number } | null {
    for (let i = Math.max(0, startIndex); i < pool.length; i++) {
        if (!boughtPoolIds.has(pool[i].id)) return { player: pool[i], index: i };
    }
    return null;
}

export type TimedLotBidRow = { teamName: string; amount: number };

/** All bids for a lot (for projector reveal when the timer ends). */
export async function loadLotBidsWithTeamNames(
    supabase: SupabaseClient,
    sessionId: string,
    poolId: string
): Promise<TimedLotBidRow[]> {
    const { data: bids } = await supabase
        .from('auction_lot_bids')
        .select('team_id, amount, updated_at')
        .eq('session_id', sessionId)
        .eq('player_pool_id', poolId)
        .order('amount', { ascending: false })
        .order('updated_at', { ascending: true });

    if (!bids?.length) return [];

    const teamIds = [...new Set(bids.map((b) => b.team_id))];
    const { data: teams } = await supabase.from('auction_teams').select('id, name').in('id', teamIds);
    const nameById = new Map((teams ?? []).map((t) => [t.id, t.name as string]));

    return bids.map((b) => ({
        teamName: nameById.get(b.team_id) ?? 'Team',
        amount: Number(b.amount),
    }));
}

export async function teamRosterCount(supabase: SupabaseClient, teamId: string): Promise<number> {
    const { count } = await supabase
        .from('auction_players')
        .select('id', { count: 'exact', head: true })
        .eq('team_id', teamId);
    return count ?? 0;
}

export interface ResolveLotResult {
    ok: boolean;
    sold: boolean;
    message: string;
    playerName?: string;
    teamName?: string;
    amount?: number;
    auctionComplete?: boolean;
}

type TimedSessionRow = {
    auction_mode?: string | null;
    lot_duration_seconds?: number | null;
    is_complete?: boolean | null;
    current_player_index?: number | null;
    skipped_players_index?: number | null;
    is_skipped_players_mode?: boolean | null;
};

type LotTarget = { player: PoolRow; poolIndex: number; skippedIndex?: number };

/** Same as live auction Skip — adds player to skipped queue for later. */
export async function addPlayerToSkippedList(
    supabase: SupabaseClient,
    sessionId: string,
    poolPlayer: { id: string; name: string; player_order: number }
): Promise<void> {
    const { error } = await supabase.from('auction_skipped_players').insert({
        session_id: sessionId,
        player_pool_id: poolPlayer.id,
        player_name: poolPlayer.name,
        player_order: poolPlayer.player_order,
    });
    if (error && error.code !== '23505') {
        console.error('addPlayerToSkippedList:', error);
    }
}

export async function removePlayerFromSkippedList(
    supabase: SupabaseClient,
    sessionId: string,
    poolId: string
): Promise<void> {
    await supabase.from('auction_skipped_players').delete().eq('session_id', sessionId).eq('player_pool_id', poolId);
}

export async function findTimedLotTarget(
    supabase: SupabaseClient,
    sessionId: string,
    session: TimedSessionRow,
    startIndex: number
): Promise<LotTarget | null> {
    const bought = await boughtPlayerPoolIds(supabase, sessionId);

    if (session.is_skipped_players_mode === true) {
        const { data: skipped } = await supabase
            .from('auction_skipped_players')
            .select('player_pool_id, player_name, player_order')
            .eq('session_id', sessionId)
            .order('player_order', { ascending: true });

        if (!skipped?.length) return null;

        const pool = await loadOrderedPool(supabase, sessionId);
        const from = Math.max(0, startIndex);
        for (let i = from; i < skipped.length; i++) {
            const row = skipped[i];
            if (bought.has(row.player_pool_id)) continue;
            const player = pool.find((p) => p.id === row.player_pool_id);
            if (!player || bought.has(player.id)) continue;
            const poolIndex = pool.findIndex((p) => p.id === player.id);
            if (poolIndex < 0) continue;
            return { player, poolIndex, skippedIndex: i };
        }
        return null;
    }

    const pool = await loadOrderedPool(supabase, sessionId);
    const found = findUnsoldFromIndex(pool, bought, Math.max(0, startIndex));
    return found ? { player: found.player, poolIndex: found.index } : null;
}

async function commitOpenLot(
    supabase: SupabaseClient,
    sessionId: string,
    session: TimedSessionRow,
    target: LotTarget
): Promise<{ ok: boolean; message: string }> {
    const settings = await loadTimedSettings(supabase, sessionId);
    const minBid = minBidForPlayer(target.player.category, settings);

    const updates: Record<string, unknown> = {
        timed_lot_player_pool_id: target.player.id,
        lot_ends_at: null,
        current_bid_amount: minBid,
        current_bid_team_id: null,
    };
    if (session.is_skipped_players_mode === true && target.skippedIndex != null) {
        updates.skipped_players_index = target.skippedIndex;
        updates.is_skipped_players_mode = true;
    } else {
        updates.current_player_index = target.poolIndex;
    }

    await supabase.from('auction_sessions').update(updates).eq('id', sessionId);
    return {
        ok: true,
        message: `Lot ready for ${target.player.name} — start the timer from the live auction screen.`,
    };
}

/** Persist lot length. If a countdown is already running, shift its end by the difference. */
export async function applyLotDuration(
    supabase: SupabaseClient,
    sessionId: string,
    seconds: number
): Promise<{ ok: boolean; message?: string; lot_ends_at?: string | null }> {
    if (!Number.isFinite(seconds) || seconds < 30 || seconds > 3600) {
        return { ok: false, message: 'Lot duration must be 30–3600 seconds' };
    }
    const rounded = Math.round(seconds);
    const { data: session, error: readErr } = await supabase
        .from('auction_sessions')
        .select('lot_duration_seconds, lot_ends_at')
        .eq('id', sessionId)
        .single();
    if (readErr || !session) {
        return { ok: false, message: readErr?.message || 'Session not found' };
    }

    const updates: Record<string, unknown> = { lot_duration_seconds: rounded };
    let lotEndsAt = (session.lot_ends_at as string | null) ?? null;
    if (lotEndsAt && new Date(lotEndsAt).getTime() > Date.now()) {
        const previous = Number(session.lot_duration_seconds) || rounded;
        lotEndsAt = new Date(new Date(lotEndsAt).getTime() + (rounded - previous) * 1000).toISOString();
        updates.lot_ends_at = lotEndsAt;
    }

    const { error } = await supabase.from('auction_sessions').update(updates).eq('id', sessionId);
    if (error) return { ok: false, message: error.message };
    return { ok: true, lot_ends_at: lotEndsAt };
}

/** Main admin starts countdown; owners can bid only after this. */
export async function startLotTimer(
    supabase: SupabaseClient,
    sessionId: string
): Promise<{ ok: boolean; message: string }> {
    const { data: session } = await supabase
        .from('auction_sessions')
        .select('auction_mode, timed_lot_player_pool_id, lot_ends_at, lot_duration_seconds, is_complete')
        .eq('id', sessionId)
        .single();

    if (!session || session.auction_mode !== 'timed_owner') {
        return { ok: false, message: 'Timed mode is not active' };
    }
    if (session.is_complete) {
        return { ok: false, message: 'Auction complete' };
    }
    if (!session.timed_lot_player_pool_id) {
        return { ok: false, message: 'Open a lot first' };
    }
    if (session.lot_ends_at && new Date(session.lot_ends_at).getTime() > Date.now()) {
        return { ok: false, message: 'Timer is already running' };
    }

    const duration = Number(session.lot_duration_seconds) || 180;
    const endsAt = new Date(Date.now() + duration * 1000).toISOString();
    await supabase.from('auction_sessions').update({ lot_ends_at: endsAt }).eq('id', sessionId);
    return { ok: true, message: `Timer started (${duration}s)` };
}

function nextTimedLotStartIndex(session: TimedSessionRow, target: LotTarget): number {
    if (session.is_skipped_players_mode === true) {
        const cur = target.skippedIndex ?? Number(session.skipped_players_index) ?? 0;
        return cur + 1;
    }
    return target.poolIndex + 1;
}

async function lotContextForPoolId(
    supabase: SupabaseClient,
    sessionId: string,
    session: TimedSessionRow,
    poolId: string
): Promise<LotTarget | null> {
    const pool = await loadOrderedPool(supabase, sessionId);
    const poolIndex = pool.findIndex((p) => p.id === poolId);
    if (poolIndex < 0) return null;
    const player = pool[poolIndex];

    if (session.is_skipped_players_mode === true) {
        const { data: skipped } = await supabase
            .from('auction_skipped_players')
            .select('player_pool_id')
            .eq('session_id', sessionId)
            .order('player_order', { ascending: true });
        const skippedIndex = skipped?.findIndex((s) => s.player_pool_id === poolId) ?? -1;
        return {
            player,
            poolIndex,
            skippedIndex: skippedIndex >= 0 ? skippedIndex : Number(session.skipped_players_index) || 0,
        };
    }
    return { player, poolIndex };
}

export type ResolveTimedLotOptions = {
    /** When true (timer auto-close), refuse resolve until lot_ends_at has passed. Admin close_lot omits this. */
    requireTimerExpired?: boolean;
};

/**
 * Atomically take ownership of closing a lot so only one caller runs sell/skip logic
 * (many clients poll /timed/state when the timer ends).
 */
async function claimTimedLotForResolve(
    supabase: SupabaseClient,
    sessionId: string,
    poolId: string,
    lotEndsAt: string | null | undefined,
    options?: ResolveTimedLotOptions
): Promise<boolean> {
    if (options?.requireTimerExpired) {
        if (!lotEndsAt || new Date(lotEndsAt).getTime() > Date.now()) {
            return false;
        }
    }

    let query = supabase
        .from('auction_sessions')
        .update({
            timed_lot_player_pool_id: null,
            lot_ends_at: null,
        })
        .eq('id', sessionId)
        .eq('timed_lot_player_pool_id', poolId);

    if (options?.requireTimerExpired && lotEndsAt) {
        query = query.lte('lot_ends_at', new Date().toISOString());
    }

    const { data, error } = await query.select('id').maybeSingle();
    if (error) {
        console.error('claimTimedLotForResolve:', error);
        return false;
    }
    return Boolean(data);
}

/** Pick highest valid bid and sell, or skip lot. Advance player index; optionally open next lot. */
export async function resolveTimedLot(
    supabase: SupabaseClient,
    sessionId: string,
    autoStartNextLot: boolean,
    options?: ResolveTimedLotOptions
): Promise<ResolveLotResult> {
    const { data: session, error: sessionErr } = await supabase
        .from('auction_sessions')
        .select(
            'id, auction_mode, current_player_index, skipped_players_index, is_skipped_players_mode, lot_ends_at, timed_lot_player_pool_id, lot_duration_seconds, is_complete'
        )
        .eq('id', sessionId)
        .single();

    if (sessionErr || !session) {
        return { ok: false, sold: false, message: 'Session not found' };
    }
    if (session.auction_mode !== 'timed_owner') {
        return { ok: false, sold: false, message: 'Not in timed owner mode' };
    }
    if (session.is_complete) {
        return { ok: false, sold: false, message: 'Auction already complete' };
    }

    const poolId = session.timed_lot_player_pool_id as string | null;
    if (!poolId) {
        return { ok: false, sold: false, message: 'No open lot' };
    }

    const { data: poolPlayer } = await supabase
        .from('auction_player_pool')
        .select('id, name, category, player_order')
        .eq('id', poolId)
        .single();

    if (!poolPlayer) {
        return { ok: false, sold: false, message: 'Player not found' };
    }

    const boughtBeforeClaim = await boughtPlayerPoolIds(supabase, sessionId);
    if (boughtBeforeClaim.has(poolPlayer.id)) {
        await clearLot(supabase, sessionId);
        return { ok: true, sold: false, message: 'Player already sold' };
    }

    const claimed = await claimTimedLotForResolve(
        supabase,
        sessionId,
        poolId,
        session.lot_ends_at as string | null | undefined,
        options
    );
    if (!claimed) {
        if (options?.requireTimerExpired) {
            return { ok: true, sold: false, message: 'Lot not ready to close yet' };
        }
        const boughtNow = await boughtPlayerPoolIds(supabase, sessionId);
        if (boughtNow.has(poolPlayer.id)) {
            return { ok: true, sold: true, message: 'Lot already resolved', playerName: poolPlayer.name };
        }
        return { ok: true, sold: false, message: 'Lot already resolved' };
    }

    const settings = await loadTimedSettings(supabase, sessionId);
    const floor = minBidForPlayer(poolPlayer.category, settings);
    const playersPerTeam = settings?.players_per_team ?? 11;

    const { data: bids } = await supabase
        .from('auction_lot_bids')
        .select('team_id, amount, updated_at')
        .eq('session_id', sessionId)
        .eq('player_pool_id', poolId)
        .order('amount', { ascending: false })
        .order('updated_at', { ascending: true });

    let winner: { team_id: string; amount: number } | null = null;

    if (bids?.length) {
        for (const b of bids) {
            const amount = Number(b.amount);
            if (!Number.isFinite(amount) || amount < floor) continue;

            const { data: team } = await supabase
                .from('auction_teams')
                .select('id, name, budget')
                .eq('id', b.team_id)
                .single();
            if (!team) continue;

            const rosterCategories = await loadRosterCategories(supabase, sessionId, team.id);
            const roster = rosterCategories.length || (await teamRosterCount(supabase, team.id));
            if (roster >= playersPerTeam) continue;
            if (categoryAlreadyFull(rosterCategories, poolPlayer.category, settings?.category_limits ?? {})) continue;
            const maxBid = maxBidForRoster({
                budget: Number(team.budget),
                rosterCategories,
                buyingCategory: poolPlayer.category,
                settings,
            });
            if (amount > maxBid + 0.01) continue;

            winner = { team_id: team.id, amount };
            break;
        }
    }

    if (winner) {
        const { data: team } = await supabase
            .from('auction_teams')
            .select('id, name, budget, team_number')
            .eq('id', winner.team_id)
            .single();

        if (!team) {
            return { ok: false, sold: false, message: 'Winning team missing' };
        }

        const { data: existingSale } = await supabase
            .from('auction_players')
            .select('id, team_id')
            .eq('session_id', sessionId)
            .eq('player_pool_id', poolId)
            .maybeSingle();

        if (existingSale) {
            return {
                ok: true,
                sold: true,
                message: 'Player already sold',
                playerName: poolPlayer.name,
            };
        }

        const { error: insertErr } = await insertAuctionPlayerSale(supabase, {
            session_id: sessionId,
            team_id: team.id,
            player_name: poolPlayer.name,
            player_pool_id: poolId,
            player_category: poolPlayer.category ?? null,
            bid_amount: winner.amount,
        });
        if (insertErr) {
            if (insertErr.code === '23505') {
                return {
                    ok: true,
                    sold: true,
                    message: 'Player already sold',
                    playerName: poolPlayer.name,
                };
            }
            return { ok: false, sold: false, message: insertErr.message };
        }

        const newBudget = Number(team.budget) - winner.amount;
        await supabase.from('auction_teams').update({ budget: newBudget }).eq('id', team.id);
        await removePlayerFromSkippedList(supabase, sessionId, poolId);

        const bidSummary = await loadLotBidsWithTeamNames(supabase, sessionId, poolId);
        const soldPlayerInfo = {
            playerName: poolPlayer.name,
            teamName: team.name,
            amount: winner.amount,
            timedReveal: true,
            sold: true,
            bids: bidSummary,
        };

        const lotCtx = await lotContextForPoolId(supabase, sessionId, session, poolId);
        const nextStart = lotCtx ? nextTimedLotStartIndex(session, lotCtx) : Number(session.current_player_index) + 1;
        const nextTarget = await findTimedLotTarget(supabase, sessionId, session, nextStart);

        await supabase
            .from('auction_sessions')
            .update({
                sold_player_info: soldPlayerInfo,
                congratulations_modal_acknowledged: false,
                current_bid_amount: floor,
                current_bid_team_id: null,
                timed_lot_player_pool_id: null,
                lot_ends_at: null,
            })
            .eq('id', sessionId);

        await supabase.from('auction_lot_bids').delete().eq('session_id', sessionId).eq('player_pool_id', poolId);

        if (autoStartNextLot && nextTarget) {
            await commitOpenLot(supabase, sessionId, session, nextTarget);
        }

        return {
            ok: true,
            sold: true,
            message: `${poolPlayer.name} sold to ${team.name}`,
            playerName: poolPlayer.name,
            teamName: team.name,
            amount: winner.amount,
            auctionComplete: false,
        };
    }

    await addPlayerToSkippedList(supabase, sessionId, poolPlayer);

    const lotCtx = await lotContextForPoolId(supabase, sessionId, session, poolId);
    const nextStart = lotCtx ? nextTimedLotStartIndex(session, lotCtx) : Number(session.current_player_index) + 1;
    const nextTarget = await findTimedLotTarget(supabase, sessionId, session, nextStart);

    const bidSummary = await loadLotBidsWithTeamNames(supabase, sessionId, poolId);
    const soldPlayerInfo = {
        playerName: poolPlayer.name,
        timedReveal: true,
        sold: false,
        bids: bidSummary,
    };

    await supabase
        .from('auction_sessions')
        .update({
            sold_player_info: soldPlayerInfo,
            congratulations_modal_acknowledged: false,
            timed_lot_player_pool_id: null,
            lot_ends_at: null,
        })
        .eq('id', sessionId);

    await supabase.from('auction_lot_bids').delete().eq('session_id', sessionId).eq('player_pool_id', poolId);

    if (autoStartNextLot && nextTarget) {
        await commitOpenLot(supabase, sessionId, session, nextTarget);
    }

    return {
        ok: true,
        sold: false,
        message: 'No valid bids; player remains unsold',
        playerName: poolPlayer.name,
        auctionComplete: false,
    };
}

export async function clearLot(supabase: SupabaseClient, sessionId: string) {
    await supabase
        .from('auction_sessions')
        .update({ timed_lot_player_pool_id: null, lot_ends_at: null })
        .eq('id', sessionId);
}

export async function openLotAtIndex(
    supabase: SupabaseClient,
    sessionId: string,
    startIndex: number
): Promise<{ ok: boolean; message: string }> {
    const { data: session } = await supabase
        .from('auction_sessions')
        .select(
            'auction_mode, lot_duration_seconds, is_complete, is_skipped_players_mode, skipped_players_index, current_player_index'
        )
        .eq('id', sessionId)
        .single();

    if (!session || session.auction_mode !== 'timed_owner') {
        return { ok: false, message: 'Timed mode is not active' };
    }
    if (session.is_complete) {
        return { ok: false, message: 'Auction complete' };
    }

    const effectiveStart =
        session.is_skipped_players_mode === true
            ? Math.max(0, startIndex)
            : Math.max(0, startIndex);

    const target = await findTimedLotTarget(supabase, sessionId, session, effectiveStart);
    if (!target) {
        await supabase
            .from('auction_sessions')
            .update({ lot_ends_at: null, timed_lot_player_pool_id: null })
            .eq('id', sessionId);
        return {
            ok: false,
            message:
                session.is_skipped_players_mode === true
                    ? 'No more players in skipped list'
                    : 'No more unsold players',
        };
    }

    return commitOpenLot(supabase, sessionId, session, target);
}