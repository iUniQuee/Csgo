/**
 * Client for the open-pack Edge Function.
 *
 * The server owns the balance, the roll and the serial registry. This module
 * only sends a fresh request id and returns the server result, so the UI can
 * apply server-returned cards and coins and never change them on a network error.
 */
import { getSupabase } from './supabase';
import type { PackId } from '../data/packOdds';

export type PackSourceInput = 'paid' | 'daily' | 'reward';

export type OpenPackInput = {
  requestId: string;
  packId: PackId;
  quantity?: number;
  source: PackSourceInput;
  clientPity?: number;
};

export type ServerPackCard = Record<string, unknown> & {
  instanceId: string;
  id: string;
  name: string;
  ovr: number;
  serial?: string;
};

export type ServerPackCoach = Record<string, unknown> & {
  id: string;
  instanceId?: string;
  stars?: number;
};

export type OpenPackResult = {
  requestId: string;
  packId: PackId;
  quantity: number;
  source: PackSourceInput;
  price: number;
  coins: number;
  xpGain: number;
  pity: number;
  pityHit: boolean;
  oneOfOneReplaced: boolean;
  majorMvpReplaced?: boolean;
  dailyClaimAt: number;
  cards: ServerPackCard[];
  coaches: ServerPackCoach[];
  freePacks?: string[];
};

export type OpenPackResponse =
  | { ok: true; result: OpenPackResult }
  | { ok: false; code: string; message: string };

/** A fresh UUID for one pack request (idempotency key). */
export function createRequestId(): string {
  const cryptoObj = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16);
    const digit = char === 'x' ? value : ((value & 0x3) | 0x8);
    return digit.toString(16);
  });
}

const readErrorPayload = async (error: unknown): Promise<Record<string, unknown> | null> => {
  const context = (error as { context?: unknown } | null)?.context;
  if (context && typeof context === 'object' && 'json' in context && typeof (context as { json?: unknown }).json === 'function') {
    try {
      const payload = await (context as { json: () => Promise<unknown> }).json();
      if (payload && typeof payload === 'object') return payload as Record<string, unknown>;
    } catch { /* fall through to the generic message */ }
  }
  return null;
};

const parseBody = (data: unknown): Record<string, unknown> | null => {
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data);
      return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
  return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : null;
};

export async function openPackOnServer(input: OpenPackInput): Promise<OpenPackResponse> {
  const client = getSupabase();
  if (!client) return { ok: false, code: 'NO_SUPABASE', message: 'Supabase is not configured.' };
  try {
    const { data, error } = await client.functions.invoke('open-pack', {
      body: {
        requestId: input.requestId,
        packId: input.packId,
        quantity: input.quantity ?? 1,
        source: input.source,
        clientPity: input.clientPity ?? 0,
      },
    });
    if (error) {
      const payload = await readErrorPayload(error);
      const payloadError = payload?.error && typeof payload.error === 'object'
        ? payload.error as { code?: string; message?: string }
        : null;
      const nested = payloadError ?? (payload as { code?: string; message?: string } | null);
      return {
        ok: false,
        code: nested?.code ?? 'NETWORK',
        message: nested?.message ?? 'Could not open the pack. Please try again.',
      };
    }
    const body = parseBody(data);
    if (!body) return { ok: false, code: 'SERVER_ERROR', message: 'The pack server returned an empty response.' };
    const nestedError = body.error && typeof body.error === 'object'
      ? body.error as { code?: string; message?: string }
      : null;
    if (nestedError) {
      return { ok: false, code: nestedError.code ?? 'SERVER_ERROR', message: nestedError.message ?? 'Could not open the pack. Please try again.' };
    }
    const result = (body.result && typeof body.result === 'object' ? body.result : body) as OpenPackResult;
    if (!Array.isArray(result.cards) || typeof result.coins !== 'number') {
      return { ok: false, code: 'SERVER_ERROR', message: 'The pack server returned an invalid result.' };
    }
    return { ok: true, result };
  } catch (error) {
    return {
      ok: false,
      code: 'NETWORK',
      message: error instanceof Error ? error.message : 'Could not open the pack. Please try again.',
    };
  }
}
