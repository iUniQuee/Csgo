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
import { formatSerial, pickUnusedSerial, serialTotalForOvr } from '../data/cardTags';
import { getSupabase } from './supabase';

export type SerialClaimResult = 'claimed' | 'taken' | 'unavailable';

export const ONE_OF_ONE_SERIAL = '1 OF 1';

let reported = false;

/** True when the serial is in the new NN/total format and matches the OVR run. */
export const isCardSerial = (serial?: string, ovr?: number): boolean => {
  const match = /^(\d{2,3})\/(\d{2,3})$/.exec(String(serial ?? '').trim());
  if (!match) return false;
  const value = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isFinite(value) || !Number.isFinite(total) || value < 1 || value > total) return false;
  const expected = ovr === undefined ? undefined : serialTotalForOvr(ovr);
  return expected === undefined ? [149, 99, 75, 25].includes(total) : expected === total;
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
}): Promise<string | undefined | null> {
  const total = serialTotalForOvr(input.ovr);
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

export type ExistingSerialClaim = {
  cardKey: string;
  cardName: string;
  serial: string;
  puller: string;
  clubName: string;
  card: Record<string, unknown>;
};

/**
 * Registers already-owned numbered cards so a future pull can never reuse
 * their serial. Existing rows are left untouched; duplicate rows are ignored.
 */
export async function registerExistingSerials(season: number, items: ExistingSerialClaim[]): Promise<void> {
  if (!items.length) return;
  const client = getSupabase();
  if (!client) return;
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return;
    const keyOf = (cardKey: string, serial: string): string => `${cardKey}\u0000${serial.trim().toLowerCase()}`;
    const unique = new Map<string, ExistingSerialClaim>();
    items.forEach((item) => {
      if (!item.cardKey || !item.serial) return;
      unique.set(keyOf(item.cardKey, item.serial), item);
    });
    const entries = [...unique.values()];
    const keys = [...new Set(entries.map((entry) => entry.cardKey))];
    const existing = new Set<string>();
    for (let index = 0; index < keys.length; index += 40) {
      const { data, error } = await client
        .from('card_serial_claims')
        .select('card_key, serial')
        .eq('season', seasonOf(season))
        .in('card_key', keys.slice(index, index + 40));
      if (error) throw error;
      (Array.isArray(data) ? data : []).forEach((row) => {
        const typed = row as { card_key?: unknown; serial?: unknown };
        existing.add(keyOf(String(typed.card_key ?? ''), String(typed.serial ?? '')));
      });
    }
    for (const item of entries) {
      if (existing.has(keyOf(item.cardKey, item.serial))) continue;
      const { error } = await client.from('card_serial_claims').insert({
        season: seasonOf(season),
        card_key: item.cardKey,
        card_name: item.cardName,
        serial: item.serial,
        user_id: userId,
        puller: item.puller,
        club_name: item.clubName,
        card_snapshot: item.card,
      });
      if (error && error.code !== '23505') throw error;
    }
  } catch (error) {
    warnUnavailable(error);
  }
}
