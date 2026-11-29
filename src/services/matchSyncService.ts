/**
 * League & challenge match synchronisation, backed by Supabase Realtime
 * Broadcast on `cs2ut-match-sync`.
 *
 * Both managers in one fixture derive the same seeded MR12 series from
 * `matchId + season + round + locked lineups`. This channel carries the match
 * start, each settled round and the final score so the second client can adopt
 * the first client's clock instead of drifting into its own result.
 *
 * Every event is additive and read-only for the receiver: no database table is
 * required, so a missing SQL migration can never break a live match.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from './supabase';

export const MATCH_SYNC_CHANNEL = 'cs2ut-match-sync';

export type MatchSyncEvent = {
  type: 'start' | 'round' | 'finish';
  matchId: string;
  season: number;
  round: number;
  seed: number;
  score: { us: number; them: number };
  usWon?: boolean;
  /** Which manager's club is the home side; used to mirror the score. */
  homeId: string;
  senderId: string;
  sentAt: number;
};

type RawEvent = Partial<MatchSyncEvent> | null | undefined;

const listeners = new Set<(event: MatchSyncEvent) => void>();
let channel: RealtimeChannel | null = null;

const emit = (payload: unknown): void => {
  const raw = payload as RawEvent;
  if (!raw || typeof raw !== 'object') return;
  if (raw.type !== 'start' && raw.type !== 'round' && raw.type !== 'finish') return;
  if (typeof raw.matchId !== 'string' || !raw.matchId) return;
  const score = raw.score;
  if (!score || typeof score.us !== 'number' || typeof score.them !== 'number') return;
  const event: MatchSyncEvent = {
    type: raw.type,
    matchId: raw.matchId,
    season: Math.max(0, Number(raw.season) || 0),
    round: Math.max(0, Number(raw.round) || 0),
    seed: Number(raw.seed) >>> 0,
    score: { us: Math.max(0, Math.floor(score.us)), them: Math.max(0, Math.floor(score.them)) },
    usWon: typeof raw.usWon === 'boolean' ? raw.usWon : undefined,
    homeId: typeof raw.homeId === 'string' ? raw.homeId : '',
    senderId: typeof raw.senderId === 'string' ? raw.senderId : '',
    sentAt: Number(raw.sentAt) || Date.now(),
  };
  listeners.forEach((listener) => listener(event));
};

const channelFor = (client: SupabaseClient): RealtimeChannel => {
  if (channel) return channel;
  channel = client
    .channel(MATCH_SYNC_CHANNEL, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'match' }, (payload) => emit(payload.payload))
    .subscribe();
  return channel;
};

/** Broadcasts one match event to the rival manager (and any spectators). */
export async function broadcastMatchEvent(event: Omit<MatchSyncEvent, 'sentAt'>): Promise<void> {
  const client = getSupabase();
  if (!client) return;
  try {
    await channelFor(client).send({
      type: 'broadcast',
      event: 'match',
      payload: { ...event, sentAt: Date.now() },
    });
  } catch {
    /* Realtime is best-effort: the deterministic seed already keeps both sides aligned. */
  }
}

/** Subscribes to match events. Returns a cleanup function. */
export function subscribeMatchSync(onEvent: (event: MatchSyncEvent) => void): () => void {
  const client = getSupabase();
  if (!client) return () => undefined;
  try {
    listeners.add(onEvent);
    channelFor(client);
  } catch {
    return () => undefined;
  }
  return () => {
    listeners.delete(onEvent);
    if (listeners.size === 0 && channel) {
      const current = channel;
      channel = null;
      void client.removeChannel(current);
    }
  };
}
