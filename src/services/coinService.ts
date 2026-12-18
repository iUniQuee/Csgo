/**
 * Client for the server-side coin actions.
 *
 * The server owns balances, prices and rewards (see supabase/profile-server.sql).
 * These helpers only send ids and return the server result, so the UI applies
 * server-returned coins and never adds coins on its own for Supabase clubs.
 */
import { getSupabase } from './supabase';
import type { MarketListing } from './marketService';

export type ServerActionError = { ok: false; code: string; message: string };

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: 'Sign in required.',
  PROFILE_NOT_FOUND: 'Club profile not found.',
  CARD_NOT_FOUND: 'That card is no longer in your club.',
  COACH_NOT_FOUND: 'That coach is no longer in your club.',
  MY_PRO_PROTECTED: 'MY PRO cards are permanent and cannot be sold.',
  MY_PRO_MISSING: 'Create your MY PRO card first.',
  ALBUM_LOCKED: 'Locked to the album — unlock it first.',
  CARD_IN_SQUAD: 'Active lineup cards cannot be used or sold.',
  LAST_COACH: 'Your club needs at least one coach.',
  COACH_EQUIPPED: 'Unequip the coach first.',
  INVALID_FODDER: 'Choose valid spare cards outside your squad.',
  INSUFFICIENT_COINS: 'Not enough coins.',
  MAX_STAR: 'This card is already at the maximum star level.',
  NOT_ENOUGH_WINS: 'This coach needs more team wins for that star.',
  INVALID_PRICE: 'That price is outside the allowed market range.',
  LISTING_NOT_FOUND: 'That listing is no longer available.',
  OWN_LISTING: 'That is your own listing.',
  INVALID_IMPORT: 'That listing could not be read.',
  ALREADY_CLAIMED: 'This reward was already claimed.',
  NO_LEVEL_REWARD: 'No new level reward is waiting.',
  INVALID_REWARD: 'This reward is not available.',
  NOT_ELIGIBLE: 'You have not reached this reward yet.',
  SCRIM_CAP: 'Daily paid-win cap reached.',
  TRADE_NOT_FOUND: 'That trade is no longer available.',
  INVALID_KIND: 'Unknown action.',
  MARKET_LEVEL_REQUIRED: 'Market unlocks at Manager Level 6.',
  CONFIG_MISSING: 'Run supabase/profile-server.sql in the Supabase SQL editor first.',
};

const CODE_PATTERN = /(UNAUTHORIZED|PROFILE_NOT_FOUND|CARD_NOT_FOUND|COACH_NOT_FOUND|MY_PRO_PROTECTED|MY_PRO_MISSING|ALBUM_LOCKED|CARD_IN_SQUAD|LAST_COACH|COACH_EQUIPPED|INVALID_FODDER|INSUFFICIENT_COINS|MAX_STAR|NOT_ENOUGH_WINS|INVALID_PRICE|LISTING_NOT_FOUND|OWN_LISTING|INVALID_IMPORT|ALREADY_CLAIMED|NO_LEVEL_REWARD|INVALID_REWARD|NOT_ELIGIBLE|SCRIM_CAP|TRADE_NOT_FOUND|INVALID_KIND|MARKET_LEVEL_REQUIRED|INVALID_REQUEST)/;
const CONFIG_PATTERN = /(quick_sell_card_atomic|quick_sell_coach_atomic|evolve_card_atomic|evolve_coach_atomic|absorb_my_pro_atomic|claim_reward|claim_scrim_win|claim_season_prize|claim_elite_bonus|market_list_atomic|market_cancel_atomic|market_buy_atomic|market_buy_bot_atomic|market_claim_atomic|trade_escrow_coins|trade_settle_coins|save_profile|does not exist|schema cache)/i;

const readErrorCode = (message: string, fallback = 'SERVER_ERROR'): string => {
  const match = CODE_PATTERN.exec(message);
  if (match) return match[1];
  if (CONFIG_PATTERN.test(message)) return 'CONFIG_MISSING';
  return fallback;
};

export const serverErrorMessage = (code: string, fallback: string): string => ERROR_MESSAGES[code] ?? fallback;

type RpcOutcome = { ok: true; data: Record<string, unknown> } | ServerActionError;

const callRpc = async (name: string, args: Record<string, unknown>, fallback: string): Promise<RpcOutcome> => {
  const client = getSupabase();
  if (!client) return { ok: false, code: 'NO_SUPABASE', message: 'Supabase is not configured.' };
  try {
    const { data, error } = await client.rpc(name, args);
    if (error) {
      const raw = error.message ?? fallback;
      const code = readErrorCode(raw);
      return { ok: false, code, message: code === 'CONFIG_MISSING' ? ERROR_MESSAGES.CONFIG_MISSING : serverErrorMessage(code, raw) };
    }
    const row = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : null;
    if (!row || row.ok !== true) {
      return { ok: false, code: 'SERVER_ERROR', message: fallback };
    }
    return { ok: true, data: row };
  } catch (error) {
    return { ok: false, code: 'NETWORK', message: error instanceof Error ? error.message : fallback };
  }
};

const numberField = (row: Record<string, unknown>, key: string, fallback = 0): number => {
  const value = Number(row[key]);
  return Number.isFinite(value) ? value : fallback;
};

const packList = (value: unknown): string[] | null => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : null;

export type QuickSellResult = { ok: true; coins: number; value: number; instanceId: string } | ServerActionError;

const quickSell = async (name: string, args: Record<string, unknown>, fallback: string): Promise<QuickSellResult> => {
  const result = await callRpc(name, args, fallback);
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    value: Math.max(0, Math.floor(numberField(result.data, 'value'))),
    instanceId: String(result.data.instanceId ?? ''),
  };
};

export const quickSellCardOnServer = (instanceId: string): Promise<QuickSellResult> =>
  quickSell('quick_sell_card_atomic', { p_instance_id: instanceId }, 'Could not sell the card.');

export const quickSellCoachOnServer = (instanceId: string): Promise<QuickSellResult> =>
  quickSell('quick_sell_coach_atomic', { p_instance_id: instanceId }, 'Could not sell the coach.');

export type CoinsActionResult = { ok: true; coins: number; cost?: number; level?: number; star?: number } | ServerActionError;

export const evolveCardOnServer = async (instanceId: string, fodder: string[]): Promise<CoinsActionResult> => {
  const result = await callRpc('evolve_card_atomic', { p_instance_id: instanceId, p_fodder: fodder }, 'Could not evolve the card.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    cost: Math.max(0, Math.floor(numberField(result.data, 'cost'))),
    level: Math.max(1, Math.floor(numberField(result.data, 'level', 2))),
  };
};

export const evolveCoachOnServer = async (instanceId: string, fodder: string[]): Promise<CoinsActionResult> => {
  const result = await callRpc('evolve_coach_atomic', { p_instance_id: instanceId, p_fodder: fodder }, 'Could not evolve the coach.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    cost: Math.max(0, Math.floor(numberField(result.data, 'cost'))),
    star: Math.max(2, Math.floor(numberField(result.data, 'star', 2))),
  };
};

export type AbsorbMyProResult = { ok: true; coins: number; myProXp: number; rank: number; gained: number } | ServerActionError;

export const absorbMyProOnServer = async (fodder: string[]): Promise<AbsorbMyProResult> => {
  const result = await callRpc('absorb_my_pro_atomic', { p_fodder: fodder }, 'Could not absorb the cards.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    myProXp: Math.max(0, Math.floor(numberField(result.data, 'myProXp'))),
    rank: Math.max(0, Math.floor(numberField(result.data, 'rank'))),
    gained: Math.max(0, Math.floor(numberField(result.data, 'gained'))),
  };
};

export type ClaimRewardResult = {
  ok: true;
  coins: number;
  amount: number;
  freePacks: string[] | null;
  rewardedLevel: number;
  day: number;
} | ServerActionError;

export const claimRewardOnServer = async (kind: string, ref = '', amount?: number): Promise<ClaimRewardResult> => {
  const args: Record<string, unknown> = { p_kind: kind, p_ref: ref };
  if (amount !== undefined) args.p_amount = Math.round(amount);
  const result = await callRpc('claim_reward', args, 'Could not claim the reward.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    amount: Math.floor(numberField(result.data, 'amount')),
    freePacks: packList(result.data.freePacks),
    rewardedLevel: Math.max(1, Math.floor(numberField(result.data, 'rewardedLevel', 1))),
    day: Math.max(0, Math.floor(numberField(result.data, 'day'))),
  };
};

export type ScrimWinClaimResult = { ok: true; coins: number; amount: number; ref: string } | ServerActionError;

export const claimScrimWinOnServer = async (opponentId: string): Promise<ScrimWinClaimResult> => {
  const result = await callRpc('claim_scrim_win', { p_opponent: String(opponentId || '') }, 'Could not claim the friendly win.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    amount: Math.max(0, Math.floor(numberField(result.data, 'amount'))),
    ref: String(result.data.ref ?? ''),
  };
};

export type SeasonPrizeClaimResult = { ok: true; coins: number; amount: number; ref: string } | ServerActionError;

export type EliteBonusClaimResult = { ok: true; coins: number; amount: number; ref: string } | ServerActionError;

export const claimEliteBonusOnServer = async (season: number, dayKey: string, division: number, place: number): Promise<EliteBonusClaimResult> => {
  const result = await callRpc('claim_elite_bonus', {
    p_season: Math.max(1, Math.floor(season)),
    p_day_key: String(dayKey || ''),
    p_division: Math.floor(division),
    p_place: Math.floor(place),
  }, 'Could not claim the division bonus.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    amount: Math.max(0, Math.floor(numberField(result.data, 'amount'))),
    ref: String(result.data.ref ?? ''),
  };
};

export const claimSeasonPrizeOnServer = async (monthKey: string, season: number, division: number, place: number): Promise<SeasonPrizeClaimResult> => {
  const result = await callRpc('claim_season_prize', {
    p_month_key: monthKey,
    p_season: Math.max(1, Math.floor(season)),
    p_division: Math.max(0, Math.min(14, Math.floor(division))),
    p_place: Math.max(1, Math.min(16, Math.floor(place))),
  }, 'Could not claim the season prize.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    amount: Math.max(0, Math.floor(numberField(result.data, 'amount'))),
    ref: String(result.data.ref ?? ''),
  };
};

export type MarketListResult = { ok: true; listing: MarketListing; coins: number } | ServerActionError;

export const marketListOnServer = async (kind: 'card' | 'coach', instanceId: string, price: number): Promise<MarketListResult> => {
  const result = await callRpc('market_list_atomic', { p_kind: kind, p_instance_id: instanceId, p_price: Math.floor(price) }, 'Could not list on the market.');
  if (!result.ok) return result;
  const raw = result.data.listing && typeof result.data.listing === 'object' ? result.data.listing as Record<string, unknown> : null;
  if (!raw || typeof raw.id !== 'string') return { ok: false, code: 'SERVER_ERROR', message: 'The server returned an invalid listing.' };
  const listing: MarketListing = {
    id: raw.id,
    sellerId: String(raw.sellerId ?? ''),
    sellerClub: String(raw.sellerClub ?? 'CLUB'),
    cardId: String(raw.cardId ?? ''),
    card: raw.card && typeof raw.card === 'object' ? raw.card as Record<string, unknown> : {},
    price: Math.max(1, Math.floor(Number(raw.price) || 0)),
    status: 'open',
    buyerId: null,
    claimed: false,
    createdAt: Number(raw.createdAt) || Date.now(),
  };
  return { ok: true, listing, coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))) };
};

export const marketCancelOnServer = async (listingId: string): Promise<{ ok: true; coins: number; snapshot: Record<string, unknown> } | ServerActionError> => {
  const result = await callRpc('market_cancel_atomic', { p_listing_id: listingId }, 'Could not cancel the listing.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    snapshot: result.data.snapshot && typeof result.data.snapshot === 'object' ? result.data.snapshot as Record<string, unknown> : {},
  };
};

export type MarketBuyResult = { ok: true; coins: number; price: number; imported: Record<string, unknown> } | ServerActionError;

export const marketBuyOnServer = async (listingId: string, imported: Record<string, unknown>): Promise<MarketBuyResult> => {
  const result = await callRpc('market_buy_atomic', { p_listing_id: listingId, p_import: imported }, 'Could not buy the listing.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    price: Math.max(0, Math.floor(numberField(result.data, 'price'))),
    imported: result.data.imported && typeof result.data.imported === 'object' ? result.data.imported as Record<string, unknown> : imported,
  };
};

export const marketBuyBotOnServer = async (kind: 'card' | 'coach', price: number, imported: Record<string, unknown>): Promise<MarketBuyResult> => {
  const result = await callRpc('market_buy_bot_atomic', { p_kind: kind, p_price: Math.floor(price), p_import: imported }, 'Could not buy the listing.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    price: Math.max(0, Math.floor(numberField(result.data, 'price'))),
    imported: result.data.imported && typeof result.data.imported === 'object' ? result.data.imported as Record<string, unknown> : imported,
  };
};

export type MarketClaimResult = { ok: true; coins: number; payout: number; price: number } | ServerActionError;

export const marketClaimOnServer = async (listingId: string): Promise<MarketClaimResult> => {
  const result = await callRpc('market_claim_atomic', { p_listing_id: listingId }, 'Could not claim the sale payout.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    payout: Math.max(0, Math.floor(numberField(result.data, 'payout'))),
    price: Math.max(0, Math.floor(numberField(result.data, 'price'))),
  };
};

export const tradeEscrowCoinsOnServer = async (tradeId: string, amount: number): Promise<{ ok: true; coins: number } | ServerActionError> => {
  const result = await callRpc('trade_escrow_coins', { p_trade_id: tradeId, p_amount: Math.max(0, Math.floor(amount)) }, 'Could not escrow the trade coins.');
  if (!result.ok) return result;
  return { ok: true, coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))) };
};

export const tradeSettleCoinsOnServer = async (tradeId: string, role: 'sender' | 'recipient'): Promise<{ ok: true; coins: number; credited: number } | ServerActionError> => {
  const result = await callRpc('trade_settle_coins', { p_trade_id: tradeId, p_role: role }, 'Could not settle the trade coins.');
  if (!result.ok) return result;
  return {
    ok: true,
    coins: Math.max(0, Math.floor(numberField(result.data, 'coins'))),
    credited: Math.floor(numberField(result.data, 'credited')),
  };
};
