import { phoneLast10 } from '@/lib/phoneNormalize';

export type PoolPlayerLike = {
    poolId?: string;
    name: string;
    phone?: string;
    player_order?: number;
};

/** Index in original pool list — prefer pool id, then phone; never ambiguous name-only for duplicates. */
export function indexInOriginalPool(
    player: PoolPlayerLike | null | undefined,
    originalPlayerPool: PoolPlayerLike[]
): number {
    if (!player || originalPlayerPool.length === 0) return -1;

    if (player.poolId) {
        const byId = originalPlayerPool.findIndex((p) => p.poolId === player.poolId);
        if (byId >= 0) return byId;
    }

    const last10 = player.phone ? phoneLast10(player.phone) : null;
    if (last10) {
        const byPhone = originalPlayerPool.findIndex(
            (p) => p.phone && phoneLast10(p.phone) === last10
        );
        if (byPhone >= 0) return byPhone;
    }

    const sameName = originalPlayerPool.filter((p) => p.name === player.name);
    if (sameName.length === 1) {
        return originalPlayerPool.findIndex((p) => p.name === player.name);
    }

    return -1;
}

/** Order number for the player on screen. Uses that row's own player_order, then the same pool id or phone. Duplicate names are ignored. */
export function displayPlayerOrder(
    player: PoolPlayerLike | null | undefined,
    originalPlayerPool: PoolPlayerLike[],
    fallbackOneBasedIndex: number
): number {
    if (!player) return fallbackOneBasedIndex;
    if (player.player_order != null && player.player_order > 0) {
        return player.player_order;
    }
    const idx = indexInOriginalPool(player, originalPlayerPool);
    if (idx >= 0) {
        const fromPool = originalPlayerPool[idx];
        if (fromPool?.player_order != null && fromPool.player_order > 0) {
            return fromPool.player_order;
        }
        return idx + 1;
    }
    return fallbackOneBasedIndex;
}

export type SoldPlayerRow = {
    player_name: string;
    player_pool_id?: string | null;
};

export function poolPlayerNamesMatch(a: string, b: string): boolean {
    return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function poolRowsForSaleName(
    saleName: string,
    pool: Array<{ poolId?: string; id?: string; name: string }>
): Array<{ poolId?: string; id?: string; name: string }> {
    return pool.filter((p) => poolPlayerNamesMatch(p.name, saleName));
}

/** Sold players: player_pool_id + infer missing ids (duplicate names, case variants). */
export function boughtPoolIdsFromSoldRows(
    sold: SoldPlayerRow[],
    pool: Array<{ id: string; name: string; phone?: string | null; poolId?: string; category?: string | null }>
): Set<string> {
    const poolWithIds = pool.map((p) => ({
        ...p,
        poolId: p.poolId ?? p.id,
    }));
    const inferred = inferPoolIdForSales(sold, poolWithIds);
    const ids = new Set<string>();
    for (const row of inferred) {
        const poolId = row.player_pool_id ? String(row.player_pool_id) : '';
        const idStillInPool =
            poolId &&
            poolWithIds.some((p) => String(p.poolId ?? p.id) === poolId);
        if (idStillInPool) {
            ids.add(poolId);
            continue;
        }
        const matches = poolRowsForSaleName(row.player_name, poolWithIds);
        if (matches.length === 1) {
            const id = matches[0].poolId ?? matches[0].id;
            if (id) ids.add(String(id));
        }
    }
    return ids;
}

/** @deprecated use boughtPoolIdsFromSoldRows */
export function boughtPoolIdsFromSoldNames(
    soldNames: string[],
    pool: Array<{ id: string; name: string; phone?: string | null }>
): Set<string> {
    return boughtPoolIdsFromSoldRows(
        soldNames.map((player_name) => ({ player_name })),
        pool
    );
}

function isGenericRosterCategory(category: string | null | undefined): boolean {
    if (category == null) return true;
    const normalized = String(category).trim().toLowerCase();
    return normalized === '' || normalized === 'regular';
}

/** Category for a team roster entry (max bid + slot counts). */
export function categoryForRosterEntry(
    entry: { poolId?: string; name: string; phone?: string; category?: string | null },
    originalPlayerPool: Array<{ poolId?: string; name: string; phone?: string; category?: string }>
): string | undefined {
    if (entry.poolId) {
        const fromPool = originalPlayerPool.find((p) => p.poolId === entry.poolId);
        if (fromPool?.category) return fromPool.category;
    }
    const idx = indexInOriginalPool(entry, originalPlayerPool);
    if (idx >= 0 && originalPlayerPool[idx]?.category) {
        return originalPlayerPool[idx].category;
    }
    const stored = entry.category != null ? String(entry.category).trim() : '';
    if (stored && !isGenericRosterCategory(stored)) return stored;
    return undefined;
}

export function categoryMatchesLimitName(
    resolvedCategory: string | undefined,
    limitCategory: string
): boolean {
    if (!resolvedCategory) return false;
    return resolvedCategory.trim().toLowerCase() === limitCategory.trim().toLowerCase();
}

export function limitCategoryKey(
    resolvedCategory: string | undefined,
    categoryLimits: Record<string, number>
): string | undefined {
    if (!resolvedCategory) return undefined;
    const want = resolvedCategory.trim().toLowerCase();
    return Object.keys(categoryLimits).find((key) => key.trim().toLowerCase() === want);
}

/** One row per category, ignoring letter case. Duplicate keys keep the larger limit. */
export function mergedCategoryLimits(
    limits: Record<string, number>
): Array<{ label: string; limit: number }> {
    const map = new Map<string, { label: string; limit: number }>();
    for (const [category, limit] of Object.entries(limits)) {
        const trimmed = category.trim();
        const key = trimmed.toLowerCase();
        if (!key) continue;
        const amount = Number(limit) || 0;
        const current = map.get(key);
        if (!current) {
            map.set(key, { label: trimmed, limit: amount });
            continue;
        }
        current.limit = Math.max(current.limit, amount);
        if (trimmed !== key) current.label = trimmed;
    }
    return Array.from(map.values());
}

export function rosterCategoryMatches(
    entry: { poolId?: string; name: string; phone?: string; category?: string | null },
    originalPlayerPool: Array<{ poolId?: string; name: string; phone?: string; category?: string }>,
    limitCategory: string
): boolean {
    const resolved = categoryForRosterEntry(entry, originalPlayerPool);
    return categoryMatchesLimitName(resolved, limitCategory);
}

function saleCategoryKey(category: string | null | undefined): string {
    const key = category?.trim().toLowerCase() ?? '';
    if (!key || key === 'regular') return '';
    return key;
}

/** Same letters, then the stored capitals, then the sale category. */
function pickPoolRowForSale<T extends { poolId?: string; name: string; category?: string | null }>(
    sale: { player_name: string; player_category?: string | null },
    candidates: T[]
): T | undefined {
    if (candidates.length === 0) return undefined;
    const saleName = sale.player_name.trim();
    const exact = candidates.filter((p) => p.name.trim() === saleName);
    let choices = exact.length > 0 ? exact : candidates;
    const category = saleCategoryKey(sale.player_category);
    if (category) {
        const byCategory = choices.filter(
            (p) => (p.category ?? '').trim().toLowerCase() === category
        );
        if (byCategory.length > 0) choices = byCategory;
    }
    return choices[0];
}

/** Assign pool ids to sold rows missing player_pool_id (unique name, or disambiguate duplicate names). */
export function inferPoolIdForSales<
    T extends { player_name: string; player_pool_id?: string | null; player_category?: string | null }
>(
    sales: T[],
    originalPlayerPool: Array<{ poolId?: string; name: string; category?: string | null }>
): Array<T & { player_pool_id?: string | null }> {
    const used = new Set<string>();
    for (const sale of sales) {
        if (sale.player_pool_id) used.add(String(sale.player_pool_id));
    }
    return sales.map((sale) => {
        if (
            sale.player_pool_id &&
            originalPlayerPool.some((p) => p.poolId === String(sale.player_pool_id))
        ) {
            return sale;
        }
        const sameName = originalPlayerPool.filter(
            (p) => poolPlayerNamesMatch(p.name, sale.player_name) && p.poolId
        );
        if (sameName.length === 0) return sale;
        const available = sameName.filter((p) => p.poolId && !used.has(p.poolId));
        const pick = pickPoolRowForSale(
            sale,
            available.length > 0 ? available : sameName.length === 1 ? sameName : []
        );
        if (!pick?.poolId) return sale;
        used.add(pick.poolId);
        return { ...sale, player_pool_id: pick.poolId };
    });
}

/** Whether team may buy current lot category (same count rule as slot display on team cards). */
export function teamWithinCategoryLimit(
    teamRoster: Array<{ name: string; poolId?: string }>,
    originalPlayerPool: Array<{ poolId?: string; name: string; category?: string }>,
    buyingCategory: string | null | undefined,
    categoryLimits: Record<string, number> | undefined
): boolean {
    if (!buyingCategory || !categoryLimits || Object.keys(categoryLimits).length === 0) {
        return true;
    }
    const limitKey = limitCategoryKey(buyingCategory, categoryLimits);
    if (!limitKey) return true;
    const limit = categoryLimits[limitKey];
    const count = rosterSlotCountByName(teamRoster, originalPlayerPool, limitKey);
    return count < limit;
}

/** Team card slot counts — match by player name in pool (original UI); pool id used only when present on roster. */
export function rosterSlotCountByName(
    roster: Array<{ name: string; poolId?: string }>,
    originalPlayerPool: Array<{ poolId?: string; name: string; category?: string }>,
    limitCategory: string
): number {
    const want = limitCategory.trim().toLowerCase();
    return roster.filter((p) => {
        const nameKey = p.name.trim().toLowerCase();
        const nameMatches = originalPlayerPool.filter(
            (pl) => pl.name.trim().toLowerCase() === nameKey
        );
        const exactName = nameMatches.find((pl) => pl.name.trim() === p.name.trim());
        const playerInPool =
            (p.poolId
                ? originalPlayerPool.find((pl) => pl.poolId === p.poolId)
                : undefined) ??
            exactName ??
            nameMatches[0];
        const cat = playerInPool?.category?.trim().toLowerCase();
        return cat === want;
    }).length;
}

/** Map auction_players row to roster Player fields with category resolved from pool. */
export function rosterPlayerFromSale(
    sale: {
        player_name: string;
        bid_amount: number | string;
        player_pool_id?: string | null;
        player_category?: string | null;
    },
    originalPlayerPool: Array<{ poolId?: string; name: string; phone?: string; category?: string }>
): {
    name: string;
    bidAmount: number;
    poolId?: string;
    category?: string;
} {
    const poolId = sale.player_pool_id ? String(sale.player_pool_id) : undefined;
    const entry = {
        name: sale.player_name,
        poolId,
        category: sale.player_category ?? undefined,
    };
    const resolvedCategory = categoryForRosterEntry(entry, originalPlayerPool);
    return {
        name: sale.player_name,
        bidAmount: Number(sale.bid_amount) || 0,
        poolId,
        category: resolvedCategory,
    };
}

/** Find a player in any pool-derived list (unbidded, skipped, etc.). */
export function findIndexInPoolList(
    player: PoolPlayerLike | null | undefined,
    list: PoolPlayerLike[]
): number {
    return indexInOriginalPool(player, list);
}

export function playerSoldInSet(
    player: PoolPlayerLike | null | undefined,
    boughtPoolIds: Set<string>,
    originalPlayerPool: PoolPlayerLike[]
): boolean {
    if (!player) return false;
    if (player.poolId && boughtPoolIds.has(player.poolId)) return true;
    const idx = indexInOriginalPool(player, originalPlayerPool);
    if (idx >= 0) {
        const id = originalPlayerPool[idx]?.poolId;
        if (id && boughtPoolIds.has(id)) return true;
    }
    return false;
}

export function poolPlayerFromPoolRow(p: {
    id: string;
    name: string;
    phone?: string | null;
    player_order?: number | null;
}): PoolPlayerLike {
    return {
        poolId: String(p.id),
        name: p.name,
        phone: p.phone ?? undefined,
        player_order: p.player_order ?? undefined,
    };
}