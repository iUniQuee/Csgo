/**
 * Direct manager-to-manager trades, backed by `public.p2p_trades` and the
 * public `cs2ut-p2p-trades` broadcast channel.
 *
 * A trade stores both sides of the swap as snapshots, so each manager can apply
 * their own half with their own RLS policy: the sender removes what they gave
 * and imports what they asked for, and the recipient does the mirror image.
 * Broadcast delivers the accepted offer instantly; the table read catches up
 * anyone who was offline. The `*_applied` flags make each half settle once.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from './supabase';
import { cardTagForCard, normalizeSerialForOvr } from '../data/cardTags';

/** Public channel every open trade inbox joins. */
export const TRADE_CHANNEL = 'cs2ut-p2p-trades';

export type TradeBundle = {
  cards: Record<string, unknown>[];
  coaches: string[];
  coins: number;
};

export type TradeStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';

export type P2PTrade = {
  id: string;
  senderId: string;
  senderName: string;
  senderClub: string;
  recipientId: string;
  recipientName: string;
  recipientClub: string;
  offer: TradeBundle;
  request: TradeBundle;
  status: TradeStatus;
  senderApplied: boolean;
  recipientApplied: boolean;
  createdAt: number;
  updatedAt: number;
};

export type TradeEvent = {
  type: 'created' | 'accepted' | 'declined' | 'cancelled' | 'applied';
  trade: P2PTrade;
};

type TradeRow = {
  id?: string | null;
  sender_id?: string | null;
  sender_name?: string | null;
  sender_club?: string | null;
  recipient_id?: string | null;
  recipient_name?: string | null;
  recipient_club?: string | null;
  offer?: unknown;
  request?: unknown;
  status?: string | null;
  sender_applied?: boolean | null;
  recipient_applied?: boolean | null;
  created_at?: string | null;
  updated_at?: string | null;
};

const TRADE_COLUMNS = 'id, sender_id, sender_name, sender_club, recipient_id, recipient_name, recipient_club, offer, request, status, sender_applied, recipient_applied, created_at, updated_at';

let reported = false;
const report = (message: string, error: unknown): void => {
  if (reported) return;
  reported = true;
  console.warn(message, error);
};

const asBundle = (value: unknown): TradeBundle => {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    cards: Array.isArray(raw.cards)
      ? raw.cards.filter((card): card is Record<string, unknown> => Boolean(card) && typeof card === 'object' && typeof (card as { name?: unknown }).name === 'string').slice(0, 3)
      : [],
    coaches: Array.isArray(raw.coaches) ? raw.coaches.filter((id): id is string => typeof id === 'string').slice(0, 3) : [],
    coins: Math.max(0, Math.floor(Number(raw.coins) || 0)),
  };
};

const toTrade = (row: TradeRow): P2PTrade => ({
  id: String(row.id ?? ''),
  senderId: String(row.sender_id ?? ''),
  senderName: String(row.sender_name ?? 'Manager'),
  senderClub: String(row.sender_club ?? 'CLUB'),
  recipientId: String(row.recipient_id ?? ''),
  recipientName: String(row.recipient_name ?? 'Manager'),
  recipientClub: String(row.recipient_club ?? 'CLUB'),
  offer: asBundle(row.offer),
  request: asBundle(row.request),
  status: row.status === 'accepted' || row.status === 'declined' || row.status === 'cancelled' ? row.status : 'pending',
  senderApplied: Boolean(row.sender_applied),
  recipientApplied: Boolean(row.recipient_applied),
  createdAt: row.created_at ? Date.parse(row.created_at) : 0,
  updatedAt: row.updated_at ? Date.parse(row.updated_at) : 0,
});

const newTradeId = (): string => {
  const cryptoApi = typeof crypto !== 'undefined' ? crypto : null;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  return `trade-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

export type CreateTradeInput = {
  senderId: string;
  senderName: string;
  senderClub: string;
  recipientId: string;
  recipientName: string;
  recipientClub: string;
  offer: TradeBundle;
  request: TradeBundle;
};

/** Creates a pending offer. The id is client generated so the sender owns it instantly. */
export async function createTrade(input: CreateTradeInput): Promise<P2PTrade | null> {
  const client = getSupabase();
  if (!client) return null;
  const now = Date.now();
  const trade: P2PTrade = {
    id: newTradeId(),
    senderId: input.senderId,
    senderName: input.senderName,
    senderClub: input.senderClub,
    recipientId: input.recipientId,
    recipientName: input.recipientName,
    recipientClub: input.recipientClub,
    offer: input.offer,
    request: input.request,
    status: 'pending',
    senderApplied: false,
    recipientApplied: false,
    createdAt: now,
    updatedAt: now,
  };
  try {
    const { error } = await client.from('p2p_trades').insert({
      id: trade.id,
      sender_id: trade.senderId,
      sender_name: trade.senderName,
      sender_club: trade.senderClub,
      recipient_id: trade.recipientId,
      recipient_name: trade.recipientName,
      recipient_club: trade.recipientClub,
      offer: trade.offer,
      request: trade.request,
      status: 'pending',
    });
    if (error) throw error;
    return trade;
  } catch (error) {
    report('[trade] Could not create the offer. Did you run the p2p_trades SQL?', error);
    return null;
  }
}

/** Accept, decline or cancel a pending offer. Only a pending row can move. */
export async function respondTrade(tradeId: string, actorId: string, status: 'accepted' | 'declined' | 'cancelled'): Promise<P2PTrade | null> {
  const client = getSupabase();
  if (!client) return null;
  try {
    const { data, error } = await client
      .from('p2p_trades')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', tradeId)
      .eq('status', 'pending')
      // Only the recipient can accept/decline; only the sender can cancel.
      .eq(status === 'cancelled' ? 'sender_id' : 'recipient_id', actorId)
      .select(TRADE_COLUMNS)
      .maybeSingle();
    if (error) throw error;
    return data ? toTrade(data as TradeRow) : null;
  } catch (error) {
    report(`[trade] Could not mark the offer ${status} (${actorId.slice(0, 4)}…).`, error);
    return null;
  }
}

/** Records that one half of an accepted swap has been applied by its owner. */
export async function markTradeApplied(tradeId: string, side: 'sender' | 'recipient'): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;
  try {
    const { data, error } = await client
      .from('p2p_trades')
      .update(side === 'sender' ? { sender_applied: true } : { recipient_applied: true })
      .eq('id', tradeId)
      .select('id');
    if (error) throw error;
    return Array.isArray(data) && data.length > 0;
  } catch (error) {
    report('[trade] Could not flag the swap as applied.', error);
    return false;
  }
}

/** Every offer this manager sent or received, newest first. */
export async function fetchTrades(userId: string): Promise<P2PTrade[]> {
  const client = getSupabase();
  if (!client) return [];
  try {
    const { data, error } = await client
      .from('p2p_trades')
      .select(TRADE_COLUMNS)
      .or(`sender_id.eq.${userId},recipient_id.eq.${userId}`)
      .order('created_at', { ascending: false })
      .limit(40);
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map((row) => toTrade(row as TradeRow));
  } catch (error) {
    report('[trade] Could not load your trades. Did you run the p2p_trades SQL?', error);
    return [];
  }
}

export type RivalInventory = {
  cards: Record<string, unknown>[];
  coaches: string[];
  equippedCoach: string;
  clubName: string;
  managerName: string;
};

const CARD_SNAPSHOT_KEYS = ['owned_cards', 'owned', 'ownedCards', 'cards'];

/**
 * Reads a rival's published club so the trade composer can offer their spare
 * cards. Album-locked copies and the active five are excluded, matching the
 * "available inventory" rule used for your own side.
 */
export async function fetchRivalInventory(userId: string): Promise<RivalInventory | null> {
  const client = getSupabase();
  if (!client) return null;
  type Row = {
    club_name?: string | null;
    manager_name?: string | null;
    owned_cards?: unknown;
    save_data?: unknown;
  };
  let row: Row | null = null;
  try {
    for (const columns of ['club_name, manager_name, save_data, owned_cards', 'club_name, manager_name, owned_cards', 'club_name, manager_name']) {
      const { data, error } = await client.from('profiles').select(columns).eq('id', userId).maybeSingle();
      if (!error && data) { row = data as Row; break; }
    }
  } catch (error) {
    report('[trade] Could not read the rival club.', error);
    return null;
  }
  if (!row) return null;
  const save = row.save_data && typeof row.save_data === 'object' && !Array.isArray(row.save_data) ? row.save_data as Record<string, unknown> : {};
  const rawCards: unknown[] = [row.owned_cards, ...CARD_SNAPSHOT_KEYS.map((key) => save[key])].flatMap((value) => Array.isArray(value) ? value : []);
  const locks = save.albumLocks && typeof save.albumLocks === 'object' ? Object.values(save.albumLocks as Record<string, unknown>) : [];
  const squad = save.squad && typeof save.squad === 'object' ? Object.values(save.squad as Record<string, unknown>) : [];
  const reserved = new Set([...locks, ...squad].filter((id): id is string => typeof id === 'string'));
  const seen = new Set<string>();
  const cards: Record<string, unknown>[] = [];
  rawCards.forEach((value) => {
    if (!value || typeof value !== 'object') return;
    const card = value as Record<string, unknown>;
    if (typeof card.name !== 'string' || !card.name.trim()) return;
    const instanceId = typeof card.instanceId === 'string' ? card.instanceId : typeof card.id === 'string' ? card.id : '';
    if (!instanceId || seen.has(instanceId) || reserved.has(instanceId)) return;
    if (card.myPro) return;
    seen.add(instanceId);
    const ovr = Math.max(1, Math.min(99, Math.round(Number(card.ovr) || 40)));
    const oneOfOne = Boolean(card.oneOfOne) || card.serial === '1 OF 1' || card.rarity === '1 of 1';
    const tag = cardTagForCard({ ovr, oneOfOne, rarity: typeof card.rarity === 'string' ? card.rarity : undefined, serial: typeof card.serial === 'string' ? card.serial : undefined });
    const serial = normalizeSerialForOvr(ovr, typeof card.serial === 'string' ? card.serial : undefined, instanceId);
    cards.push({ ...card, ovr, tier: tag.name, rarity: oneOfOne ? '1 of 1' : tag.name, serial: oneOfOne ? '1 OF 1' : serial, oneOfOne });
  });
  cards.sort((left, right) => (Number(right.ovr) || 0) - (Number(left.ovr) || 0));
  // Coaches are saved per copy (objects); old saves hold plain coach ids.
  const ownedCoaches = Array.isArray(save.ownedCoaches)
    ? save.ownedCoaches
      .map((item) => typeof item === 'string' ? item : typeof (item as { id?: unknown }).id === 'string' ? String((item as { id: string }).id) : '')
      .filter((id) => Boolean(id) && id !== 'coach-starter')
    : [];
  const equipped = typeof save.coachCard === 'string' ? save.coachCard : '';
  const equippedCoach = typeof save.coachId === 'string' && save.coachId ? save.coachId : equipped;
  return {
    cards: cards.slice(0, 80),
    coaches: [...new Set(ownedCoaches)],
    equippedCoach,
    clubName: String(row.club_name ?? 'CLUB'),
    managerName: String(row.manager_name ?? 'Manager'),
  };
}

const tradeListeners = new Set<(event: TradeEvent) => void>();
let tradeChannel: RealtimeChannel | null = null;

const emitTrade = (payload: unknown): void => {
  if (!payload || typeof payload !== 'object') return;
  const raw = payload as { type?: unknown; trade?: unknown };
  const type = raw.type === 'accepted' || raw.type === 'declined' || raw.type === 'cancelled' || raw.type === 'applied' ? raw.type : raw.type === 'created' ? 'created' : null;
  const trade = raw.trade && typeof raw.trade === 'object' ? raw.trade as P2PTrade : null;
  if (!type || !trade?.id) return;
  tradeListeners.forEach((listener) => listener({ type, trade }));
};

const tradeChannelFor = (client: SupabaseClient): RealtimeChannel => {
  if (tradeChannel) return tradeChannel;
  tradeChannel = client
    .channel(TRADE_CHANNEL, { config: { broadcast: { self: true } } })
    .on('broadcast', { event: 'trade' }, (payload) => emitTrade(payload.payload))
    .subscribe();
  return tradeChannel;
};

/** Shares a trade change with every open trade inbox. */
export async function broadcastTrade(event: TradeEvent): Promise<void> {
  const client = getSupabase();
  if (!client) return;
  try {
    await tradeChannelFor(client).send({ type: 'broadcast', event: 'trade', payload: event });
  } catch (error) {
    report('[trade] Could not broadcast the trade update.', error);
  }
}

/** Subscribes to trade create/accept/decline/cancel events. Returns a cleanup function. */
export function subscribeTrades(onEvent: (event: TradeEvent) => void): () => void {
  const client = getSupabase();
  if (!client) return () => undefined;
  try {
    tradeListeners.add(onEvent);
    tradeChannelFor(client);
  } catch (error) {
    report('[trade] Realtime subscription failed; the inbox keeps refreshing.', error);
  }
  return () => {
    tradeListeners.delete(onEvent);
    if (tradeListeners.size === 0 && tradeChannel) {
      const channel = tradeChannel;
      tradeChannel = null;
      void client.removeChannel(channel);
    }
  };
}