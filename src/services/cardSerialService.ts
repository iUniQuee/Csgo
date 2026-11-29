/**
 * Global numbered-edition registry.
 *
 * Every Mythic (#01/50 – #50/50) and every 1 OF 1 edition is claimed here so a
 * server-wide supply cap can never be exceeded: once all fifty numbered copies
 * of a player (or its single 1 OF 1 edition) are taken, the next pull cannot
 * mint another one. Claims are scoped by season, so the Season 1 launch starts a
 * fresh registry while Season 2+ keeps every earlier claim locked.
 *
 * The table is optional. Without Supabase the app still works: local/offline
 * pulls keep their serial, exactly like the previous 1 OF 1 behaviour.
 */
import { getSupabase } from './supabase';

export type SerialClaimResult = 'claimed' | 'taken' | 'unavailable';

export const MYTHIC_SERIAL_TOTAL = 50;
export const ONE_OF_ONE_SERIAL = '1 OF 1';

let reported = false;

const serialNumber = (serial: string): number => {
  const match = /^#(\d{2})\/50$/.exec(serial.toUpperCase());
  return match ? Number(match[1]) : 0;
};

/** `#01/50` – `#50/50`; zero for anything that is not a Mythic serial. */
export const isMythicSerial = (serial?: string): boolean => {
  const value = serialNumber(String(serial ?? ''));
  return value >= 1 && value <= MYTHIC_SERIAL_TOTAL;
};

export const mythicSerialLabel = (value: number): string =>
  `#${String(Math.max(1, Math.min(MYTHIC_SERIAL_TOTAL, Math.floor(value)))).padStart(2, '0')}/50`;

/** A fresh, random numbered edition for a Mythic pull. */
export const randomMythicSerial = (): string => mythicSerialLabel(Math.floor(Math.random() * MYTHIC_SERIAL_TOTAL) + 1);

export async function claimCardSerial(input: {
  season: number;
  cardKey: string;
  cardName: string;
  serial: string;
  puller: string;
  clubName: string;
  card: Record<string, unknown>;
}): Promise<SerialClaimResult> {
  const client = getSupabase();
  if (!client) return 'unavailable';
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return 'unavailable';
    const { data, error } = await client.from('card_serial_claims').insert({
      season: Math.max(0, Math.floor(Number(input.season) || 0)),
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
  } catch (error) {
    if (!reported) {
      reported = true;
      console.warn('[card_serial_claims] Could not claim the numbered edition. Run supabase/card-serials.sql to enforce server-wide /50 and 1 OF 1 caps.', error);
    }
    return 'unavailable';
  }
}

/**
 * Claims a Mythic serial, retrying other numbers when the first pick is already
 * taken.
 *
 * Returns the claimed serial, `undefined` when all fifty copies of this player
 * are gone (the card then drops clean and unnumbered), or `null` when the
 * registry is unavailable (offline/local play keeps its rolled serial).
 */
export async function claimMythicSerial(input: {
  season: number;
  cardKey: string;
  cardName: string;
  puller: string;
  clubName: string;
  card: Record<string, unknown>;
  preferred?: string;
}): Promise<string | undefined | null> {
  const tried = new Set<string>();
  const preferred = input.preferred;
  if (preferred && isMythicSerial(preferred)) tried.add(preferred);
  for (let attempt = 0; attempt < MYTHIC_SERIAL_TOTAL; attempt += 1) {
    let serial = attempt === 0 && preferred && isMythicSerial(preferred) ? preferred : randomMythicSerial();
    while (tried.has(serial) && tried.size < MYTHIC_SERIAL_TOTAL) serial = randomMythicSerial();
    if (tried.has(serial)) break;
    tried.add(serial);
    const result = await claimCardSerial({ ...input, serial });
    if (result === 'claimed') return serial;
    if (result === 'unavailable') return null;
  }
  return undefined;
}
