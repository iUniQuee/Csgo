/**
 * Global numbered-edition registry.
 *
 * Epic–OTW cards are Standard (unnumbered) by default; only a lucky roll
 * (Epic 25%, Mythic 20%, Wonderkid 15%, OTW 10%) claims a number from the
 * player's remaining print run: 85–89 /149, 90–92 /99, 93–94 /75, 95–96 /25.
 * The server picks a random unused serial and the unique key
 * (season, card_key, serial) prevents duplicates. 1 OF 1 is one copy per
 * champion per season through the partial unique key on (season, card_key).
 *
 * The table is optional. Without Supabase the app still works: local/offline
 * numbered pulls keep their local serial.
 */
import { formatSerial, pickUnusedSerial, serialTotalForCard, serialTotalForOvr } from '../data/cardTags';
import { getSupabase } from './supabase';

export type SerialClaimResult = 'claimed' | 'taken' | 'unavailable';

export const ONE_OF_ONE_SERIAL = '1 OF 1';

/** The manager who pulled a 1 OF 1 copy, and the club they pulled it for. */
export type OneOfOnePuller = {
  puller: string;
  clubName: string;
};

let reported = false;

/** True when the serial is in the new NN/total format and matches the card's print run. */
export const isCardSerial = (serial?: string, ovr?: number, totalOverride?: number): boolean => {
  const match = /^(\d{2,3})\/(\d{2,3})$/.exec(String(serial ?? '').trim());
  if (!match) return false;
  const value = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isFinite(value) || !Number.isFinite(total) || value < 1 || value > total) return false;
  const expected = totalOverride ?? (ovr === undefined ? undefined : serialTotalForOvr(ovr));
  return expected === undefined ? [149, 99, 75, 25, 5].includes(total) : expected === total;
};

/** `01/149` … for the OVR's print run. */
export const serialLabelForOvr = (ovr: number, value: number): string | undefined => {
  const total = serialTotalForOvr(ovr);
  return total ? formatSerial(value, total) : undefined;
};

/** A fresh, random numbered edition for an 85–96 OVR pull. */
export const randomSerialForOvr = (ovr: number): string | undefined => {
  const total = serialTotalForOvr(ovr);
  if (!total) return undefined;
  return formatSerial(Math.floor(Math.random() * total) + 1, total);
};

export type SerialClaimInput = {
  season: number;
  cardKey: string;
  cardName: string;
  serial: string;
  puller: string;
  clubName: string;
  card: Record<string, unknown>;
};

const seasonOf = (season: number): number => Math.max(0, Math.floor(Number(season) || 0));

const warnUnavailable = (error: unknown): void => {
  if (reported) return;
  reported = true;
  console.warn('[card_serial_claims] Could not claim the numbered edition. Run supabase/card-serials.sql to enforce server-wide print runs and 1 OF 1 caps.', error);
};

const insertClaim = async (
  client: NonNullable<ReturnType<typeof getSupabase>>,
  userId: string,
  input: SerialClaimInput,
): Promise<SerialClaimResult> => {
  const { data, error } = await client.from('card_serial_claims').insert({
    season: seasonOf(input.season),
    card_key: input.cardKey,
    card_name: input.cardName,
    serial: input.serial,
    user_id: userId,
    puller: input.puller,
    club_name: input.clubName,
    card_snapshot: input.card,
  }).select('serial').single();
  if (error) {
    // 23505 = unique violation: this copy (or the 1 OF 1) already exists.
    if (error.code === '23505') return 'taken';
    throw error;
  }
  return data ? 'claimed' : 'unavailable';
};

export async function claimCardSerial(input: SerialClaimInput): Promise<SerialClaimResult> {
  // MY PRO is a club-made card: it is never registered as a numbered copy.
  if (input.card && (input.card as { myPro?: boolean }).myPro) return 'unavailable';
  const client = getSupabase();
  if (!client) return 'unavailable';
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return 'unavailable';
    return await insertClaim(client, userId, input);
  } catch (error) {
    warnUnavailable(error);
    return 'unavailable';
  }
}

/**
 * Claims a random *unused* serial from the player's remaining print run.
 *
 * Returns the claimed serial, `undefined` when every number of this player's
 * run is already used (the card stays Standard/unnumbered), or `null` when
 * the registry is unavailable (offline/local play keeps its rolled serial).
 */
export async function claimNumberedSerial(input: {
  season: number;
  cardKey: string;
  cardName: string;
  puller: string;
  clubName: string;
  card: Record<string, unknown>;
  ovr: number;
  preferred?: string;
  /** Explicit print run, used by the 5-copy Major MVP collection. */
  total?: number;
}): Promise<string | undefined | null> {
  if (input.card && (input.card as { myPro?: boolean }).myPro) return null;
  const cardTotal = serialTotalForCard({
    ovr: input.ovr,
    majorMvp: Boolean((input.card as { majorMvp?: boolean }).majorMvp),
    maxSupply: (input.card as { maxSupply?: number }).maxSupply,
  });
  const total = Math.floor(Number(input.total ?? cardTotal) || 0);
  if (!total) return undefined;
  const client = getSupabase();
  if (!client) return null;
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return null;
    const { data, error } = await client
      .from('card_serial_claims')
      .select('serial')
      .eq('season', seasonOf(input.season))
      .eq('card_key', input.cardKey);
    if (error) throw error;
    const used = new Set<string>(
      (Array.isArray(data) ? data : [])
        .map((row) => String((row as { serial?: unknown }).serial ?? ''))
        .filter(Boolean),
    );
    // The select includes any 1 OF 1 row; pickUnusedSerial ignores it.
    for (let attempt = 0; attempt < total; attempt += 1) {
      const serial = pickUnusedSerial(used, total);
      if (!serial) return undefined;
      const result = await insertClaim(client, userId, { ...input, serial });
      if (result === 'claimed') return serial;
      if (result === 'unavailable') return null;
      // Another manager claimed this copy in the same moment: pick another.
      used.add(serial);
    }
    return undefined;
  } catch (error) {
    warnUnavailable(error);
    return null;
  }
}

/**
 * Stable lookup key for one server claim: the card key and its serial, with
 * the serial trimmed and compared without case.
 */
export const serialClaimKey = (cardKey: string, serial: string): string =>
  `${cardKey}\u0000${serial.trim().toLowerCase()}`;

export type SerialCardLike = {
  id: string;
  ovr: number;
  serial?: string;
  myPro?: boolean;
  oneOfOne?: boolean;
  rarity?: string;
  majorMvp?: boolean;
  maxSupply?: number;
};

/** A normal numbered serial on this card, or undefined for unnumbered cards. */
const numberedSerialOf = (card: SerialCardLike): string | undefined => {
  if (card.myPro) return undefined;
  if (card.oneOfOne || card.rarity === '1 of 1' || card.serial === ONE_OF_ONE_SERIAL) return undefined;
  const serial = card.serial?.trim();
  const total = serialTotalForCard(card);
  if (!serial || !isCardSerial(serial, card.ovr, total)) return undefined;
  return serial;
};

/**
 * Keeps a numbered card only when its (card key, serial) exists in the server
 * registry. An unclaimed serial is removed so the card becomes Standard.
 *
 * If the save holds the same card id more than once and at least one copy is
 * registered, the unregistered copies are dropped instead. This resolves the
 * duplicate kyousuke (25/149 kept, 26/149 removed). Other cards are untouched.
 */
export function reconcileSerialCards<T extends SerialCardLike>(cards: T[], claimed: ReadonlySet<string>): T[] {
  const verifiedCardIds = new Set<string>();
  cards.forEach((card) => {
    const serial = numberedSerialOf(card);
    if (serial && claimed.has(serialClaimKey(card.id, serial))) verifiedCardIds.add(card.id);
  });

  let changed = false;
  const next: T[] = [];
  cards.forEach((card) => {
    const serial = numberedSerialOf(card);
    if (!serial || claimed.has(serialClaimKey(card.id, serial))) {
      next.push(card);
      return;
    }
    changed = true;
    if (verifiedCardIds.has(card.id)) return;
    const { serial: _serial, ...standard } = card;
    next.push(standard as T);
  });
  return changed ? next : cards;
}

/**
 * Reads this season's 1 OF 1 claims, keyed by card key. Returns null when the
 * registry cannot be read, so the catalog falls back to its old state.
 */
export async function fetchOneOfOnePullers(season: number): Promise<Map<string, OneOfOnePuller> | null> {
  const client = getSupabase();
  if (!client) return null;
  try {
    const pullers = new Map<string, OneOfOnePuller>();
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await client
        .from('card_serial_claims')
        .select('card_key, puller, club_name')
        .eq('season', seasonOf(season))
        .eq('serial', ONE_OF_ONE_SERIAL)
        .order('id', { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw error;
      const rows = Array.isArray(data) ? data : [];
      rows.forEach((row) => {
        const typed = row as { card_key?: unknown; puller?: unknown; club_name?: unknown };
        const cardKey = String(typed.card_key ?? '').trim();
        const puller = String(typed.puller ?? '').trim();
        const clubName = String(typed.club_name ?? '').trim();
        if (cardKey && puller) pullers.set(cardKey, { puller, clubName });
      });
      if (rows.length < pageSize) break;
    }
    return pullers;
  } catch (error) {
    warnUnavailable(error);
    return null;
  }
}

/**
 * Reads this season's claims for the given card keys. Returns null when the
 * registry cannot be read, so the caller leaves the collection unchanged
 * instead of stripping serials on a network error.
 */
export async function fetchSerialClaims(season: number, cardKeys: string[]): Promise<Set<string> | null> {
  const keys = [...new Set(cardKeys.filter((key) => Boolean(key)))];
  if (!keys.length) return new Set();
  const client = getSupabase();
  if (!client) return null;
  try {
    const claimed = new Set<string>();
    const pageSize = 1000;
    for (let index = 0; index < keys.length; index += 20) {
      const batch = keys.slice(index, index + 20);
      for (let from = 0; ; from += pageSize) {
        const { data, error } = await client
          .from('card_serial_claims')
          .select('card_key, serial')
          .eq('season', seasonOf(season))
          .in('card_key', batch)
          .order('id', { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        const rows = Array.isArray(data) ? data : [];
        rows.forEach((row) => {
          const typed = row as { card_key?: unknown; serial?: unknown };
          const cardKey = String(typed.card_key ?? '');
          const serial = String(typed.serial ?? '');
          if (cardKey && serial) claimed.add(serialClaimKey(cardKey, serial));
        });
        if (rows.length < pageSize) break;
      }
    }
    return claimed;
  } catch (error) {
    warnUnavailable(error);
    return null;
  }
}
