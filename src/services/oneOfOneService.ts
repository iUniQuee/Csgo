/**
 * Global 1 OF 1 claim registry.
 *
 * The table is optional: without it the app keeps working, but when Supabase is
 * configured each base card can only be claimed as a 1 OF 1 once across all
 * managers. The primary key is the base card id, so a second pull is rejected
 * instead of silently creating a duplicate global 1 OF 1.
 */
import { getSupabase } from './supabase';

export type OneOfOneClaimResult = 'claimed' | 'taken' | 'unavailable';

let reported = false;

export async function claimOneOfOne(input: {
  cardKey: string;
  cardName: string;
  serial: string;
  puller: string;
  clubName: string;
  card: Record<string, unknown>;
}): Promise<OneOfOneClaimResult> {
  const client = getSupabase();
  if (!client) return 'unavailable';
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return 'unavailable';
    const { data, error } = await client.from('one_of_one_claims').insert({
      card_key: input.cardKey,
      card_name: input.cardName,
      serial: input.serial || '1 OF 1',
      user_id: userId,
      puller: input.puller,
      club_name: input.clubName,
      card_snapshot: input.card,
    }).select('card_key').single();
    if (error) {
      if (error.code === '23505') return 'taken';
      throw error;
    }
    return data ? 'claimed' : 'unavailable';
  } catch (error) {
    if (!reported) {
      reported = true;
      console.warn('[one_of_one_claims] Could not claim the 1 OF 1. Run supabase/one-of-one-claims.sql to enable global exclusivity.', error);
    }
    return 'unavailable';
  }
}
