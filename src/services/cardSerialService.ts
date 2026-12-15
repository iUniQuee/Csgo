/**
 * Global numbered-edition registry.
 *
 * Every 85+ card is numbered: 85–89 /149, 90–92 /99, 93–94 /75 and 95–96 /25.
 * A serial is claimed here so a server-wide print run can never be exceeded;
 * 1 OF 1 remains the single champion edition per player. Claims are scoped by
 * season, so Season 1 starts a clean registry while later seasons keep every
 * earlier claim locked.
 *
 * The table is optional. Without Supabase the app still works: local/offline
 * pulls keep their serial, exactly like the previous 1 OF 1 behaviour.
 */
import { formatSerial, serialTotalForOvr } from '../data/cardTags';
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
      console.warn('[card_serial_claims] Could not claim the numbered edition. Run supabase/card-serials.sql to enforce server-wide print runs and 1 OF 1 caps.', error);
    }
    return 'unavailable';
  }
}

/**
 * Claims a numbered serial for an 85–96 card, retrying other numbers when the
 * first pick is taken.
 *
 * Returns the claimed serial, `undefined` when the whole print run of this
 * player is gone, or `null` when the registry is unavailable (offline/local
 * play keeps its rolled serial).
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
  const tried = new Set<string>();
  const preferred = input.preferred;
  if (preferred && isCardSerial(preferred, input.ovr)) tried.add(preferred);
  for (let attempt = 0; attempt < total; attempt += 1) {
    let serial = attempt === 0 && preferred && isCardSerial(preferred, input.ovr)
      ? preferred
      : serialLabelForOvr(input.ovr, Math.floor(Math.random() * total) + 1) as string;
    while (tried.has(serial) && tried.size < total) {
      serial = serialLabelForOvr(input.ovr, Math.floor(Math.random() * total) + 1) as string;
    }
    if (tried.has(serial)) break;
    tried.add(serial);
    const result = await claimCardSerial({ ...input, serial });
    if (result === 'claimed') return serial;
    if (result === 'unavailable') return null;
  }
  return undefined;
}
