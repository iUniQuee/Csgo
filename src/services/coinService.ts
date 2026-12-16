/**
 * Client for the server-side coin operations.
 *
 * The server owns balances and prices. These helpers only send the card or
 * action id and return the server result, so the UI applies server-returned
 * coins and never adds coins on its own for Supabase clubs.
 */
import { getSupabase } from './supabase';

export type ServerActionError = { ok: false; code: string; message: string };
export type QuickSellResult = { ok: true; coins: number; value: number; instanceId: string } | ServerActionError;

const ERROR_MESSAGES: Record<string, string> = {
  UNAUTHORIZED: 'Sign in required.',
  PROFILE_NOT_FOUND: 'Club profile not found.',
  CARD_NOT_FOUND: 'That card is no longer in your club.',
  MY_PRO_PROTECTED: 'MY PRO cards are permanent and cannot be sold.',
  ALBUM_LOCKED: 'Locked to the album — unlock it from All Players Catalog first.',
  CARD_IN_SQUAD: 'Active lineup cards cannot be sold.',
  CONFIG_MISSING: 'Run supabase/profile-server.sql in the Supabase SQL editor first.',
};

const readErrorCode = (message: string, fallback: string): string => {
  const match = /(UNAUTHORIZED|PROFILE_NOT_FOUND|CARD_NOT_FOUND|MY_PRO_PROTECTED|ALBUM_LOCKED|CARD_IN_SQUAD|INSUFFICIENT_COINS|INVALID_REQUEST)/.exec(message);
  if (match) return match[1];
  if (/quick_sell_card_atomic|save_profile|does not exist|schema cache/i.test(message)) return 'CONFIG_MISSING';
  return fallback;
};

export const serverErrorMessage = (code: string, fallback: string): string => ERROR_MESSAGES[code] ?? fallback;

export async function quickSellCardOnServer(instanceId: string): Promise<QuickSellResult> {
  const client = getSupabase();
  if (!client) return { ok: false, code: 'NO_SUPABASE', message: 'Supabase is not configured.' };
  try {
    const { data, error } = await client.rpc('quick_sell_card_atomic', { p_instance_id: instanceId });
    if (error) {
      const raw = error.message ?? 'Could not sell the card.';
      const code = readErrorCode(raw, 'SERVER_ERROR');
      return { ok: false, code, message: code === 'CONFIG_MISSING' ? ERROR_MESSAGES.CONFIG_MISSING : serverErrorMessage(code, raw) };
    }
    const row = data && typeof data === 'object' ? data as Record<string, unknown> : null;
    const coins = Number(row?.coins);
    const value = Number(row?.value);
    if (!row || !Number.isFinite(coins) || !Number.isFinite(value)) {
      return { ok: false, code: 'SERVER_ERROR', message: 'The server returned an invalid result.' };
    }
    return { ok: true, coins: Math.max(0, Math.floor(coins)), value: Math.max(0, Math.floor(value)), instanceId };
  } catch (error) {
    return { ok: false, code: 'NETWORK', message: error instanceof Error ? error.message : 'Could not sell the card. Please try again.' };
  }
}
