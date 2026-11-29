/**
 * Server-wide social feed: rare unboxings and the global manager chat.
 *
 * Both features are optional. When Supabase is absent, or the SQL in
 * `supabase/live-drops.sql` / `supabase/live-social.sql` has not been applied,
 * callers receive empty arrays and keep their local fallback state instead of
 * showing an error wall.
 */
import { getSupabase } from './supabase';

export type LiveDrop = {
  id: string;
  playerName: string;
  cardName: string;
  puller: string;
  clubName: string;
  serial: string;
  tier: string;
  rarity: string;
  ovr: number;
  card: Record<string, unknown>;
  createdAt: number;
};

export type LiveDropInput = Omit<LiveDrop, 'id' | 'createdAt'> & { createdAt?: number };

export type ChatMessage = {
  id: string;
  userId: string;
  managerName: string;
  clubName: string;
  message: string;
  createdAt: number;
  local?: boolean;
};

type DropRow = {
  id?: string | number | null;
  player_name?: string | null;
  card_name?: string | null;
  puller?: string | null;
  club_name?: string | null;
  serial?: string | null;
  tier?: string | null;
  rarity?: string | null;
  ovr?: number | null;
  card_snapshot?: unknown;
  created_at?: string | null;
};

type ChatRow = {
  id?: string | number | null;
  user_id?: string | null;
  manager_name?: string | null;
  club_name?: string | null;
  message?: string | null;
  created_at?: string | null;
};

const DROP_COLUMNS = 'id, player_name, card_name, puller, club_name, serial, tier, rarity, ovr, card_snapshot, created_at';
const CHAT_COLUMNS = 'id, user_id, manager_name, club_name, message, created_at';
let reportedDrops = false;
let reportedChat = false;

const report = (scope: 'drops' | 'chat', message: string, error: unknown): void => {
  if (scope === 'drops' ? reportedDrops : reportedChat) return;
  if (scope === 'drops') reportedDrops = true; else reportedChat = true;
  console.warn(message, error);
};

const asTime = (value: string | null | undefined): number => {
  const parsed = value ? Date.parse(value) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Mythic /50, Major MVP Mythic and 1-of-1 pulls are server-alert worthy. */
export const isServerRareDrop = (drop: Pick<LiveDrop, 'rarity' | 'serial' | 'tier' | 'card'>): boolean => {
  const rarity = drop.rarity.toLowerCase();
  const serial = drop.serial.toLowerCase();
  return rarity === 'mythic'
    || rarity === '1 of 1'
    || serial.includes('/50')
    || serial === '1 of 1'
    || Boolean(drop.card.oneOfOne)
    || drop.tier === 'Major MVP';
};

/** Epic 80+, Legendary /100, Mythic /50, Major MVP and 1-of-1 cards feed the ticker. */
export const isTickerRareDrop = (card: { rarity?: string; serial?: string; tier?: string; oneOfOne?: boolean; ovr?: number }): boolean => {
  if (card.oneOfOne) return true;
  if (card.tier === 'Major MVP' || card.tier === 'TOTW' || card.tier === 'Icon') return true;
  if (card.serial === '1 OF 1') return true;
  if (card.rarity === 'Epic') return Math.max(0, Math.round(Number(card.ovr) || 0)) >= 80;
  return ['Legendary', 'Mythic', '1 of 1'].includes(card.rarity ?? '');
};

/**
 * A missing optional table (the SQL has not been run yet) is an expected state:
 * the feed keeps its local fallback instead of reporting an error on every load.
 */
const isMissingTable = (error: unknown): boolean => {
  const candidate = error as { code?: string; message?: string; details?: string } | null;
  const message = `${candidate?.message ?? ''} ${candidate?.details ?? ''}`;
  return candidate?.code === '42P01'
    || candidate?.code === 'PGRST205'
    || /could not find the table|relation .* does not exist|schema cache/i.test(message);
};

const toDrop = (row: DropRow): LiveDrop => {
  const card = row.card_snapshot && typeof row.card_snapshot === 'object' ? row.card_snapshot as Record<string, unknown> : {};
  const cardName = String(row.card_name ?? card.name ?? 'Unknown card');
  const serial = String(row.serial ?? card.serial ?? '');
  return {
    id: String(row.id ?? `remote-${cardName}-${row.created_at ?? ''}`),
    playerName: String(row.player_name ?? cardName),
    cardName,
    puller: String(row.puller ?? 'A manager'),
    clubName: String(row.club_name ?? 'Club'),
    serial,
    tier: String(row.tier ?? card.tier ?? ''),
    rarity: String(row.rarity ?? card.rarity ?? ''),
    ovr: Math.max(0, Math.round(Number(row.ovr ?? card.ovr) || 0)),
    card,
    createdAt: asTime(row.created_at),
  };
};

const toChat = (row: ChatRow): ChatMessage => ({
  id: String(row.id ?? `chat-${row.created_at ?? ''}`),
  userId: String(row.user_id ?? ''),
  managerName: String(row.manager_name ?? 'Manager'),
  clubName: String(row.club_name ?? 'Club'),
  message: String(row.message ?? '').slice(0, 280),
  createdAt: asTime(row.created_at),
});

export async function fetchLiveDrops(limit = 16): Promise<LiveDrop[]> {
  const client = getSupabase();
  if (!client) return [];
  try {
    const { data, error } = await client.from('live_drops').select(DROP_COLUMNS).order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map((row) => toDrop(row as DropRow));
  } catch (error) {
    if (!isMissingTable(error)) report('drops', '[live_drops] Could not load rare drops. Run supabase/live-drops.sql to enable the shared feed.', error);
    return [];
  }
}

/**
 * Historic feed fallback: reads the rare cards already sitting in every manager's
 * `profiles` row, so the ticker has real server pulls on a fresh load even when
 * `live_drops` only contains today's inserts (or is still empty).
 */
export async function fetchProfileRareDrops(limit = 20): Promise<LiveDrop[]> {
  const client = getSupabase();
  if (!client) return [];
  type DropsRow = {
    club_name?: string | null;
    manager_name?: string | null;
    owned_cards?: unknown;
    save_data?: unknown;
    updated_at?: string | null;
  };
  /** Turns the newest manager rows into a newest-first list of rare pulls. */
  const collect = (rows: DropsRow[]): LiveDrop[] => {
    const drops: LiveDrop[] = [];
    const seen = new Set<string>();
    rows.forEach((row) => {
      const saving = row.save_data && typeof row.save_data === 'object' && !Array.isArray(row.save_data)
        ? row.save_data as Record<string, unknown>
        : null;
      const cards = [
        Array.isArray(row.owned_cards) ? row.owned_cards : [],
        Array.isArray(saving?.owned) ? saving.owned : [],
        Array.isArray(saving?.ownedCards) ? saving.ownedCards : [],
      ].flat() as Record<string, unknown>[];
      if (!cards.length) return;
      const clubName = String(row.club_name ?? 'Club');
      cards.forEach((card) => {
        if (!card || typeof card !== 'object') return;
        const rarity = String(card.rarity ?? '');
        const serial = String(card.serial ?? '');
        const tier = String(card.tier ?? '');
        const ovr = Math.max(0, Math.round(Number(card.ovr) || 0));
        const name = String(card.name ?? '');
        if (!name) return;
        if (!isTickerRareDrop({ rarity, serial, tier, oneOfOne: Boolean(card.oneOfOne), ovr })) return;
        const puller = String(card.pulledBy ?? row.manager_name ?? 'A manager');
        const key = `${puller}|${name}|${serial}`;
        if (seen.has(key)) return;
        seen.add(key);
        const pulledAt = Number(card.pulledAt);
        drops.push({
          id: `profile-${String(card.instanceId ?? card.id ?? name)}`,
          playerName: name,
          cardName: name,
          puller,
          clubName,
          serial,
          tier,
          rarity,
          ovr,
          card,
          createdAt: Number.isFinite(pulledAt) && pulledAt > 0 ? pulledAt : asTime(row.updated_at) || Date.now(),
        });
      });
    });
    return drops.sort((left, right) => right.createdAt - left.createdAt).slice(0, limit);
  };
  const fetchRows = async (columns: string): Promise<DropsRow[]> => {
    const { data, error } = await client
      .from('profiles')
      .select(columns)
      .order('updated_at', { ascending: false })
      .limit(40);
    if (error) throw error;
    return (Array.isArray(data) ? data : []) as DropsRow[];
  };
  try {
    // The club card column is the light path; the full snapshot is only read when
    // those rows hold no rare pull at all.
    let drops = collect(await fetchRows('id, club_name, manager_name, owned_cards, updated_at'));
    if (drops.length === 0) {
      try {
        drops = collect(await fetchRows('id, club_name, manager_name, owned_cards, save_data, updated_at'));
      } catch { /* save_data is optional on older installs */ }
    }
    return drops;
  } catch (error) {
    if (!isMissingTable(error)) report('drops', '[profiles] Could not seed the rare-drop feed from manager saves.', error);
    return [];
  }
}

export async function publishLiveDrop(input: LiveDropInput): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return false;
    const { error } = await client.from('live_drops').insert({
      user_id: userId,
      player_name: input.playerName,
      card_name: input.cardName,
      puller: input.puller,
      club_name: input.clubName,
      serial: input.serial,
      tier: input.tier,
      rarity: input.rarity,
      ovr: input.ovr,
      card_snapshot: input.card,
    });
    if (error) throw error;
    return true;
  } catch (error) {
    // Without the table (or before sign-in) the pull simply stays in the local
    // ticker, so the pack reveal is never blocked by a missing server feed.
    if (!isMissingTable(error)) report('drops', '[live_drops] Could not publish the pull.', error);
    return false;
  }
}

/**
 * Subscribes to new server pulls. Returns a cleanup function.
 *
 * Realtime needs the table in the `supabase_realtime` publication; when it is
 * missing the channel simply stays quiet and the ticker's polling loop fills in
 * the same rows, so a pull is never lost.
 */
export function subscribeLiveDrops(onDrop: (drop: LiveDrop) => void): () => void {
  const client = getSupabase();
  if (!client) return () => undefined;
  try {
    const channel = client
      .channel(`live-drops-${Math.random().toString(36).slice(2, 9)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_drops' }, (payload) => {
        const row = payload.new as DropRow;
        const drop = toDrop(row);
        if (drop.cardName) onDrop(drop);
      })
      .subscribe();
    return () => { void client.removeChannel(channel); };
  } catch (error) {
    report('drops', '[live_drops] Realtime subscription failed; the ticker keeps polling.', error);
    return () => undefined;
  }
}

export async function fetchChatMessages(limit = 50): Promise<ChatMessage[]> {
  const client = getSupabase();
  if (!client) return [];
  try {
    // Newest N, then oldest-first for display: the drawer always shows the live tail.
    const { data, error } = await client.from('global_chat').select(CHAT_COLUMNS).order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map((row) => toChat(row as ChatRow)).filter((message) => message.message).reverse();
  } catch (error) {
    if (!isMissingTable(error)) report('chat', '[global_chat] Could not load chat. Run supabase/global-chat.sql to enable it.', error);
    return [];
  }
}

/** How long a manager still counts as active after their last heartbeat. */
export const PRESENCE_WINDOW_MS = 2 * 60 * 1000;

/**
 * Sends this manager's heartbeat so other clients can show a real online count.
 * Missing table / signed-out sessions are silent: the chat keeps working locally.
 */
export async function touchPresence(input: { managerName: string; clubName: string }): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return false;
    const { error } = await client.from('global_presence').upsert({
      user_id: userId,
      manager_name: input.managerName.slice(0, 40),
      club_name: input.clubName.slice(0, 40),
      last_seen: new Date().toISOString(),
    }, { onConflict: 'user_id' });
    if (error) throw error;
    return true;
  } catch (error) {
    if (!isMissingTable(error)) report('chat', '[global_presence] Could not send the online heartbeat.', error);
    return false;
  }
}

/** Distinct managers active within the presence window. */
export async function fetchActiveManagerCount(): Promise<number> {
  const client = getSupabase();
  if (!client) return 0;
  try {
    const since = new Date(Date.now() - PRESENCE_WINDOW_MS).toISOString();
    const { data, error } = await client.from('global_presence').select('user_id').gte('last_seen', since).limit(500);
    if (error) throw error;
    return new Set((Array.isArray(data) ? data : []).map((row) => String((row as { user_id?: string | null }).user_id ?? ''))).size;
  } catch (error) {
    if (!isMissingTable(error)) report('chat', '[global_presence] Could not read the online count.', error);
    return 0;
  }
}

export async function sendChatMessage(input: { managerName: string; clubName: string; message: string }): Promise<ChatMessage | null> {
  const client = getSupabase();
  if (!client) return null;
  const message = input.message.trim().slice(0, 280);
  if (!message) return null;
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return null;
    const { data, error } = await client.from('global_chat').insert({
      user_id: userId,
      manager_name: input.managerName.slice(0, 40),
      club_name: input.clubName.slice(0, 40),
      message,
    }).select(CHAT_COLUMNS).single();
    if (error) throw error;
    return data ? toChat(data as ChatRow) : null;
  } catch (error) {
    if (!isMissingTable(error)) report('chat', '[global_chat] Could not send the message.', error);
    return null;
  }
}

/** Subscribes to live chat inserts. Returns a cleanup function. */
export function subscribeChat(onMessage: (message: ChatMessage) => void): () => void {
  const client = getSupabase();
  if (!client) return () => undefined;
  try {
    const channel = client
      .channel(`global-chat-${Math.random().toString(36).slice(2, 9)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'global_chat' }, (payload) => {
        const message = toChat(payload.new as ChatRow);
        if (message.message) onMessage(message);
      })
      .subscribe();
    return () => { void client.removeChannel(channel); };
  } catch (error) {
    report('chat', '[global_chat] Realtime subscription failed; the chat keeps polling.', error);
    return () => undefined;
  }
}
