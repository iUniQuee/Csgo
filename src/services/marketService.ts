/**
 * Player-to-player transfer market, backed by `public.market_listings`.
 *
 * A listing stores a snapshot of the seller's card, so the buyer can import it
 * even after the seller has removed it from their own club. Sales settle
 * through the seller's own profile row: when a listing is bought the seller
 * sees it in "My listings" and claims the proceeds (price minus the 5% market
 * tax) on their next visit. That keeps every coins write inside the owner's RLS
 * policy instead of crediting another account from the buyer's browser.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from './supabase';
import { proPortraitFor } from '../data/playerPhotos';
import { legacyNigmaCardPatch } from '../data/legacyNigma';

export const MARKET_TAX = 0.05;
/** Public channel every open market tab joins for instant listing updates. */
export const MARKET_CHANNEL = 'cs2ut-market-listings';

export type MarketListing = {
  id: string;
  sellerId: string;
  sellerClub: string;
  cardId: string;
  card: Record<string, unknown>;
  price: number;
  status: 'open' | 'sold';
  buyerId: string | null;
  claimed: boolean;
  createdAt: number;
  /**
   * True when `market_listings` is unavailable and this listing lives only in
   * the seller's `save_data` + the realtime broadcast.
   */
  local?: boolean;
};

export type MarketEvent = {
  type: 'created' | 'cancelled' | 'sold';
  listing: MarketListing;
};

type ListingRow = {
  id?: string | null;
  seller_id?: string | null;
  seller_club?: string | null;
  card_id?: string | null;
  card_snapshot?: unknown;
  price?: number | null;
  status?: string | null;
  buyer_id?: string | null;
  claimed?: boolean | null;
  created_at?: string | null;
};

const LISTING_COLUMNS = 'id, seller_id, seller_club, card_id, card_snapshot, price, status, buyer_id, claimed, created_at';

/** Missing table / RLS problems are reported once instead of on every refresh. */
let reported = false;
const report = (message: string, error: unknown): void => {
  if (reported) return;
  reported = true;
  console.warn(message, error);
};

/**
 * Prefer the current pro portrait over any old snapshot image, and move old
 * Nigma Galaxy snapshots to their new catalog card (female-*). Old ANa copies
 * stay ordinary cards: the 1 OF 1 belongs only to the server claim.
 */
const withCurrentPortrait = (card: Record<string, unknown>): Record<string, unknown> => {
  const name = typeof card.name === 'string' ? card.name : '';
  const patch = legacyNigmaCardPatch(name);
  const base = patch ? { ...card, ...patch } : card;
  const portrait = name ? proPortraitFor(name) : undefined;
  if (patch) return base;
  return portrait && base.portrait !== portrait ? { ...base, portrait } : base;
};

/** A listing snapshot keeps its id, price and seller; only the card face is migrated. */
const migrateListing = (listing: MarketListing): MarketListing => {
  const name = typeof listing.card?.name === 'string' ? listing.card.name : '';
  const patch = legacyNigmaCardPatch(name);
  if (!patch) return listing;
  return { ...listing, cardId: patch.id, card: { ...listing.card, ...patch } };
};

const toListing = (row: ListingRow): MarketListing => migrateListing({
  id: String(row.id ?? ''),
  sellerId: String(row.seller_id ?? ''),
  sellerClub: String(row.seller_club ?? 'CLUB'),
  cardId: String(row.card_id ?? ''),
  card: withCurrentPortrait(row.card_snapshot && typeof row.card_snapshot === 'object' ? (row.card_snapshot as Record<string, unknown>) : {}),
  price: Math.max(0, Math.floor(Number(row.price) || 0)),
  status: row.status === 'sold' ? 'sold' : 'open',
  buyerId: typeof row.buyer_id === 'string' ? row.buyer_id : null,
  claimed: Boolean(row.claimed),
  createdAt: row.created_at ? Date.parse(row.created_at) : 0,
});

/** Net coins a seller receives after the 5% market tax. */
export const marketPayout = (price: number): number => Math.max(0, Math.floor(price * (1 - MARKET_TAX)));

export async function fetchOpenListings(): Promise<MarketListing[]> {
  const client = getSupabase();
  if (!client) return [];
  try {
    const { data, error } = await client
      .from('market_listings')
      .select(LISTING_COLUMNS)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(120);
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map((row) => toListing(row as ListingRow));
  } catch (error) {
    report('[market] Could not load listings. Did you run the market_listings SQL?', error);
    return [];
  }
}

/**
 * Listings persisted in managers' `save_data` (the no-table fallback). A short
 * cache keeps the 20-second market poll from re-reading every club snapshot.
 */
let savedFeedCache: { at: number; items: MarketListing[] } | null = null;
export async function fetchSavedListings(): Promise<MarketListing[]> {
  if (savedFeedCache && Date.now() - savedFeedCache.at < 60_000) return savedFeedCache.items;
  const client = getSupabase();
  if (!client) return [];
  try {
    const { data, error } = await client.from('profiles').select('id, club_name, save_data').limit(80);
    if (error) throw error;
    const items = (Array.isArray(data) ? data : []).flatMap((raw) => {
      const row = raw as { id?: unknown; club_name?: unknown; save_data?: unknown };
      const sellerId = typeof row.id === 'string' ? row.id : '';
      if (!sellerId) return [];
      const save = row.save_data && typeof row.save_data === 'object' ? row.save_data as { marketListings?: unknown } : null;
      return normalizeSavedListings(save?.marketListings)
        .filter((listing) => listing.status === 'open' && listing.local && listing.sellerId === sellerId)
        .map((listing) => ({
          ...listing,
          sellerClub: String(row.club_name ?? listing.sellerClub),
        }));
    });
    savedFeedCache = { at: Date.now(), items };
    return items;
  } catch {
    return [];
  }
}

/** Every listing the manager has opened, plus sold ones whose payout is unclaimed. */
export async function fetchMyListings(userId: string): Promise<MarketListing[]> {
  const client = getSupabase();
  if (!client) return [];
  try {
    const { data, error } = await client
      .from('market_listings')
      .select(LISTING_COLUMNS)
      .eq('seller_id', userId)
      .order('created_at', { ascending: false })
      .limit(60);
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map((row) => toListing(row as ListingRow));
  } catch (error) {
    report('[market] Could not load your listings. Did you run the market_listings SQL?', error);
    return [];
  }
}

/** Listing ids are generated here so a row can be shared before it is read back. */
const newListingId = (): string => {
  const cryptoApi = typeof crypto !== 'undefined' ? crypto : null;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  return `listing-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

type ListingInput = {
  sellerId: string;
  sellerClub: string;
  price: number;
  card: Record<string, unknown>;
  cardId: string;
};

const buildListing = (input: ListingInput, local: boolean): MarketListing => ({
  id: newListingId(),
  sellerId: input.sellerId,
  sellerClub: input.sellerClub,
  cardId: input.cardId,
  card: input.card,
  price: Math.max(1, Math.floor(input.price)),
  status: 'open',
  buyerId: null,
  claimed: false,
  createdAt: Date.now(),
  local,
});

/**
 * A listing that needs no database table: it is persisted in the seller's own
 * `save_data` and announced on `cs2ut-market-listings`, so LIST ON MARKET never
 * fails because `public.market_listings` has not been created yet.
 */
export const makeLocalListing = (input: ListingInput): MarketListing => buildListing(input, true);

/** Restores listings persisted inside a manager's save snapshot. */
export const normalizeSavedListings = (value: unknown): MarketListing[] => {
  if (!Array.isArray(value)) return [];
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  return value.filter((item): item is MarketListing => Boolean(item
    && typeof item === 'object'
    && typeof (item as MarketListing).id === 'string'
    && typeof (item as MarketListing).sellerId === 'string'
    && typeof (item as MarketListing).price === 'number'
    && (item as MarketListing).card && typeof (item as MarketListing).card === 'object'
    && ((item as MarketListing).status === 'open' || (item as MarketListing).status === 'sold')
    && Number((item as MarketListing).createdAt) > cutoff))
    .slice(0, 60)
    .map((listing) => migrateListing({ ...listing, card: withCurrentPortrait(listing.card), local: Boolean(listing.local) }));
};

/**
 * Creates an open listing. The id is client-generated and inserted explicitly,
 * so the seller gets a usable listing (with a cancel button) without needing a
 * SELECT policy on `market_listings`.
 */
export async function createListing(input: ListingInput): Promise<MarketListing | null> {
  const client = getSupabase();
  if (!client) return null;
  const listing = buildListing(input, false);
  try {
    const { error } = await client.from('market_listings').insert({
      id: listing.id,
      seller_id: listing.sellerId,
      seller_club: listing.sellerClub,
      card_id: listing.cardId,
      card_snapshot: listing.card,
      price: listing.price,
      status: 'open',
    });
    if (error) throw error;
    return listing;
  } catch (error) {
    report('[market] Could not create the listing. Did you run the market_listings SQL?', error);
    return null;
  }
}

export async function cancelListing(listingId: string, sellerId: string): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;
  try {
    const { data, error } = await client
      .from('market_listings')
      .delete()
      .eq('id', listingId)
      .eq('seller_id', sellerId)
      .eq('status', 'open')
      .select('id');
    if (error) throw error;
    return Array.isArray(data) && data.length > 0;
  } catch (error) {
    report('[market] Could not cancel the listing.', error);
    return false;
  }
}

/** Claims an open listing. The guarded update makes two buyers race safely. */
export async function buyListing(listingId: string): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;
  try {
    const user = await client.auth.getUser();
    const buyerId = user.data.user?.id;
    if (!buyerId) return false;
    const { data, error } = await client
      .from('market_listings')
      .update({ status: 'sold', buyer_id: buyerId, sold_at: new Date().toISOString(), claimed: false })
      .eq('id', listingId)
      .eq('status', 'open')
      .select('id');
    if (error) throw error;
    return Array.isArray(data) && data.length > 0;
  } catch (error) {
    report('[market] Could not buy the listing.', error);
    return false;
  }
}

/** Marks a sold listing as paid out so the seller cannot claim it twice. */
export async function claimSale(listingId: string, sellerId: string): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;
  try {
    const { data, error } = await client
      .from('market_listings')
      .update({ claimed: true })
      .eq('id', listingId)
      .eq('seller_id', sellerId)
      .eq('status', 'sold')
      .eq('claimed', false)
      .select('id');
    if (error) throw error;
    return Array.isArray(data) && data.length > 0;
  } catch (error) {
    report('[market] Could not claim the sale proceeds.', error);
    return false;
  }
}

const marketListeners = new Set<(event: MarketEvent) => void>();
let marketChannel: RealtimeChannel | null = null;

const emitMarket = (payload: unknown): void => {
  if (!payload || typeof payload !== 'object') return;
  const raw = payload as { type?: unknown; listing?: unknown };
  const type = raw.type === 'cancelled' || raw.type === 'sold' ? raw.type : raw.type === 'created' ? 'created' : null;
  const listing = raw.listing && typeof raw.listing === 'object' ? raw.listing as MarketListing : null;
  if (!type || !listing?.id) return;
  const migrated = migrateListing({ ...listing, card: withCurrentPortrait(listing.card ?? {}) });
  marketListeners.forEach((listener) => listener({ type, listing: migrated }));
};

const marketChannelFor = (client: SupabaseClient): RealtimeChannel => {
  if (marketChannel) return marketChannel;
  marketChannel = client
    .channel(MARKET_CHANNEL, { config: { broadcast: { self: true } } })
    .on('broadcast', { event: 'listing' }, (payload) => emitMarket(payload.payload))
    .subscribe();
  return marketChannel;
};

/** Shares a listing change with every open market tab. */
export async function broadcastMarketEvent(event: MarketEvent): Promise<void> {
  // A listing just changed: the next market refresh re-reads save_data instead
  // of serving the 60-second fallback cache.
  savedFeedCache = null;
  const client = getSupabase();
  if (!client) return;
  try {
    await marketChannelFor(client).send({ type: 'broadcast', event: 'listing', payload: event });
  } catch (error) {
    report('[market] Could not broadcast the listing update.', error);
  }
}

/** Subscribes to listing create/cancel/sell events. Returns a cleanup function. */
export function subscribeMarket(onEvent: (event: MarketEvent) => void): () => void {
  const client = getSupabase();
  if (!client) return () => undefined;
  try {
    marketListeners.add(onEvent);
    marketChannelFor(client);
  } catch (error) {
    report('[market] Realtime subscription failed; the market keeps refreshing.', error);
  }
  return () => {
    marketListeners.delete(onEvent);
    if (marketListeners.size === 0 && marketChannel) {
      const channel = marketChannel;
      marketChannel = null;
      void client.removeChannel(channel);
    }
  };
}