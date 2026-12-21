/**
 * Server-wide social feed: rare unboxings and the global manager chat.
 *
 * Both features are optional. When Supabase is absent, or the SQL in
 * `supabase/live-drops.sql` / `supabase/live-social.sql` has not been applied,
 * callers receive empty arrays and keep their local fallback state instead of
 * showing an error wall.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from './supabase';
import { cardTagForCard, normalizeSerialForOvr } from '../data/cardTags';
import { coachPortraitFor } from '../data/playerPhotos';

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
  /** Equipped profile title (English key, translated at render). */
  title?: string;
  message: string;
  createdAt: number;
  local?: boolean;
  /** Client-generated id shared between the broadcast and its persisted row. */
  clientId?: string;
};

type DropRow = {
  id?: string | number | null;
  user_id?: string | null;
  username?: string | null;
  manager_name?: string | null;
  player_name?: string | null;
  card_name?: string | null;
  puller?: string | null;
  club_name?: string | null;
  serial?: string | null;
  tier?: string | null;
  rarity?: string | null;
  ovr?: number | null;
  portrait_url?: string | null;
  card_snapshot?: unknown;
  created_at?: string | null;
};

type ChatRow = {
  id?: string | number | null;
  user_id?: string | null;
  /** Current shared-chat column. */
  username?: string | null;
  /** Some installs name the author column `sender`. */
  sender?: string | null;
  /** Legacy installs created by an older supabase/global-chat.sql. */
  manager_name?: string | null;
  club_name?: string | null;
  /** Optional equipped profile title column added by supabase/global-chat.sql. */
  title?: string | null;
  message?: string | null;
  /** Some installs name the body column `text`. */
  text?: string | null;
  created_at?: string | null;
};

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

/** Wonderkid, OTW and 1-of-1 pulls are server-alert worthy. */
export const isServerRareDrop = (drop: Pick<LiveDrop, 'rarity' | 'serial' | 'tier' | 'card'>): boolean => {
  const serial = String(drop.serial ?? '').toUpperCase();
  return ['Wonderkid', 'OTW', '1 of 1'].includes(drop.rarity)
    || serial === '1 OF 1'
    || Boolean(drop.card.oneOfOne);
};

/** Every 85+ card (Epic through 1 of 1, Standard or numbered) feeds the ticker. */
export const isTickerRareDrop = (card: { rarity?: string; serial?: string; tier?: string; oneOfOne?: boolean; ovr?: number }): boolean => {
  if (card.oneOfOne) return true;
  const tag = cardTagForCard({ ovr: Number(card.ovr) || 0, oneOfOne: Boolean(card.oneOfOne), rarity: card.rarity, serial: card.serial });
  return tag.min >= 85;
};

/**
 * Season 1 went live at midnight Ulaanbaatar time (UTC+8). Rare pulls created
 * before this instant are Beta test data: they never reach the ticker, so the
 * feed starts the season empty and only shows pulls made from now on.
 */
export const SEASON_ONE_START_MS = Date.parse('2026-12-01T00:00:00+08:00');

export const isSeasonOneDrop = (drop: Pick<LiveDrop, 'createdAt'>): boolean => {
  const createdAt = Number(drop.createdAt);
  return Number.isFinite(createdAt) && createdAt >= SEASON_ONE_START_MS;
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

/**
 * PostgREST reports an insert/select column that the deployed table does not
 * have as PGRST204 (schema cache) or 42703 (undefined column). The schema
 * deliberately supports both the current and legacy layouts, so writes retry
 * without the offending key instead of silently dropping the pull or message.
 */
const missingColumnOf = (error: unknown): string | null => {
  const candidate = error as { code?: string; message?: string; details?: string; hint?: string } | null;
  if (candidate?.code !== '42703' && candidate?.code !== 'PGRST204') return null;
  const message = `${candidate.message ?? ''} ${candidate.details ?? ''} ${candidate.hint ?? ''}`;
  const match = message.match(/'([a-z0-9_]+)'\s+column/i) ?? message.match(/column\s+"?([a-z0-9_]+)"?/i);
  return match?.[1] ?? null;
};

const isMissingRequired = (error: unknown): boolean => (error as { code?: string } | null)?.code === '23502';

const portraitOf = (card: Record<string, unknown>): string => (typeof card.portrait === 'string' ? card.portrait : '');

const toDrop = (row: DropRow): LiveDrop => {
  const snapshot = row.card_snapshot && typeof row.card_snapshot === 'object' ? row.card_snapshot as Record<string, unknown> : {};
  const portraitUrl = typeof row.portrait_url === 'string' ? row.portrait_url : '';
  const playerName = String(row.player_name ?? row.card_name ?? snapshot.name ?? 'Unknown player');
  const cardName = String(row.card_name ?? row.player_name ?? snapshot.name ?? 'Unknown card');
  const storedSerial = String(row.serial ?? snapshot.serial ?? '');
  const ovr = Math.max(0, Math.round(Number(row.ovr ?? snapshot.ovr) || 0));
  const isCoach = snapshot.kind === 'coach' || snapshot.category === 'coach';
  const oneOfOne = !isCoach && (Boolean(snapshot.oneOfOne) || storedSerial.toUpperCase() === '1 OF 1' || String(row.rarity ?? snapshot.rarity ?? '') === '1 of 1');
  const tag = isCoach
    ? cardTagForCard({ ovr })
    : oneOfOne ? cardTagForCard({ ovr: 99, oneOfOne: true }) : cardTagForCard({ ovr, serial: storedSerial });
  const serial = isCoach ? '' : oneOfOne ? '1 OF 1' : normalizeSerialForOvr(ovr, storedSerial, String(row.id ?? snapshot.instanceId ?? cardName)) ?? '';
  const rarity = tag.name;
  const tier = tag.name;
  // The server feed can carry only the card identity columns, so rebuild a
  // minimal inspectable card from the row when there is no full snapshot.
  const snapshotPortrait = typeof snapshot.portrait === 'string' && snapshot.portrait ? snapshot.portrait : '';
  const coachPortrait = isCoach ? coachPortraitFor(playerName) ?? '' : '';
  const portrait = snapshotPortrait || portraitUrl || coachPortrait;
  const card: Record<string, unknown> = {
    ...snapshot,
    ...(isCoach ? { kind: 'coach', category: 'coach' } : {}),
    name: snapshot.name ?? playerName,
    ovr: snapshot.ovr ?? ovr,
    rarity,
    serial,
    tier,
    ...(oneOfOne ? { oneOfOne: true } : {}),
    ...(portrait ? { portrait } : {}),
  };
  return {
    id: String(row.id ?? `remote-${playerName}-${row.created_at ?? ''}`),
    playerName,
    cardName,
    puller: String(row.puller ?? row.username ?? row.manager_name ?? 'A manager'),
    clubName: String(row.club_name ?? 'Club'),
    serial,
    tier,
    rarity,
    ovr,
    card,
    createdAt: asTime(row.created_at),
  };
};

const toChat = (row: ChatRow): ChatMessage => ({
  id: String(row.id ?? `chat-${row.created_at ?? ''}`),
  userId: String(row.user_id ?? ''),
  // `username` is the shared-chat column; sender/manager_name keep other
  // installs and older rows readable without a schema migration.
  managerName: String(row.username ?? row.sender ?? row.manager_name ?? 'Manager'),
  clubName: String(row.club_name ?? 'Club'),
  title: typeof row.title === 'string' && row.title.trim() ? row.title.trim().slice(0, 40) : undefined,
  // `message` is the shared column; `text` is the other known layout.
  message: String(row.message ?? row.text ?? '').slice(0, 280),
  createdAt: asTime(row.created_at),
});

/**
 * Both tables are read with `*`: the deployed schema is the source of truth
 * (global_chat uses `username`, live_drops uses `portrait_url`), and older
 * installs still carry the legacy columns. Reading everything keeps both
 * working instead of failing on a column that one of them does not have.
 */
export async function fetchLiveDrops(limit = 16): Promise<LiveDrop[]> {
  const client = getSupabase();
  if (!client) return [];
  try {
    // `*` keeps this working whether the deployed table has the new
    // portrait_url shape or the legacy card_name/puller/card_snapshot one.
    const { data, error } = await client.from('live_drops').select('*').order('created_at', { ascending: false }).limit(limit);
    if (error) throw error;
    // Pre-Season 1 rows are filtered server-side as well as in the ticker, so a
    // legacy Beta pull can never resurface in the feed.
    return (Array.isArray(data) ? data : []).map((row) => toDrop(row as DropRow)).filter(isSeasonOneDrop);
  } catch (error) {
    if (!isMissingTable(error)) report('drops', '[live_drops] Could not load rare drops. Run supabase/live-drops.sql to enable the shared feed.', error);
    return [];
  }
}

type ProfileRow = {
  club_name?: string | null;
  manager_name?: string | null;
  owned_cards?: unknown;
  owned_coaches?: unknown;
  save_data?: unknown;
  updated_at?: string | null;
};

type ProfileCard = { rarity: string; serial: string; tier: string; ovr: number; oneOfOne: boolean };

const PROFILE_SCAN_LIMIT = 40;
/** Manager saves are reopened at most this often, never on every 20 s poll. */
const PROFILE_SCAN_INTERVAL_MS = 2 * 60 * 1000;
let lastProfileScanAt = 0;

const fetchProfileRows = async (): Promise<ProfileRow[]> => {
  const client = getSupabase();
  if (!client) return [];
  // `*` reads save_data when the column exists and simply omits it otherwise.
  const { data, error } = await client
    .from('profiles')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(PROFILE_SCAN_LIMIT);
  if (error) throw error;
  return (Array.isArray(data) ? data : []) as ProfileRow[];
};

/** Turns the newest manager rows into a newest-first list of card pulls. */
const collectProfileDrops = (rows: ProfileRow[], limit: number, accept: (card: ProfileCard) => boolean): LiveDrop[] => {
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
    // Coach copies: current saves use `ownedCoaches`; older layouts use
    // `owned_coaches` and may hold plain id strings, which are skipped.
    const coachCopies = [
      Array.isArray(saving?.ownedCoaches) ? saving.ownedCoaches : [],
      Array.isArray(saving?.owned_coaches) ? saving.owned_coaches : [],
      Array.isArray(row.owned_coaches) ? row.owned_coaches : [],
    ].flat().filter((coach): coach is Record<string, unknown> => Boolean(coach) && typeof coach === 'object');
    if (!cards.length && !coachCopies.length) return;
    const profile = saving?.profile && typeof saving.profile === 'object' ? saving.profile as Record<string, unknown> : null;
    const clubName = String(row.club_name ?? profile?.teamName ?? 'Club');
    const managerName = String(row.manager_name ?? profile?.nickname ?? 'A manager');
    cards.forEach((card) => {
      if (!card || typeof card !== 'object') return;
      const ovr = Math.max(0, Math.round(Number(card.ovr) || 0));
      const name = String(card.name ?? '');
      if (!name) return;
      const rawSerial = String(card.serial ?? '');
      const oneOfOne = Boolean(card.oneOfOne) || rawSerial.toUpperCase() === '1 OF 1' || String(card.rarity ?? '') === '1 of 1';
      const tag = oneOfOne ? cardTagForCard({ ovr: 99, oneOfOne: true }) : cardTagForCard({ ovr, serial: rawSerial });
      const serial = oneOfOne ? '1 OF 1' : normalizeSerialForOvr(ovr, rawSerial, String(card.instanceId ?? card.id ?? name)) ?? '';
      const rarity = tag.name;
      const tier = tag.name;
      if (!accept({ rarity, serial, tier, ovr, oneOfOne })) return;
      const puller = String(card.pulledBy ?? managerName);
      const key = `${clubName}|${name}|${String(card.instanceId ?? card.id ?? serial)}`;
      if (seen.has(key)) return;
      seen.add(key);
      const pulledAt = Number(card.pulledAt);
      const normalizedCard = { ...card, serial, rarity, tier, ...(oneOfOne ? { oneOfOne: true } : {}) };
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
        card: normalizedCard,
        createdAt: Number.isFinite(pulledAt) && pulledAt > 0 ? pulledAt : asTime(row.updated_at) || Date.now(),
      });
    });
    // 85+ OVR coaches saved as object copies join the server feed too.
    coachCopies.forEach((coach) => {
      const name = typeof coach.name === 'string' ? coach.name : '';
      const id = typeof coach.id === 'string' ? coach.id : '';
      if (!name || !id) return;
      const ovr = Math.max(0, Math.round(Number(coach.ovr) || 0));
      if (ovr < 85) return;
      const rarity = cardTagForCard({ ovr }).name;
      const tier = rarity;
      if (!accept({ rarity, serial: '', tier, ovr, oneOfOne: false })) return;
      const puller = String(coach.pulledBy ?? managerName);
      const key = `${clubName}|coach|${String(coach.instanceId ?? id)}`;
      if (seen.has(key)) return;
      seen.add(key);
      const pulledAt = Number(coach.pulledAt);
      const portrait = coachPortraitFor(name) ?? (typeof coach.portrait === 'string' ? coach.portrait : '');
      const normalizedCoach = {
        ...coach,
        kind: 'coach',
        category: 'coach',
        serial: '',
        rarity,
        tier,
        ...(portrait ? { portrait } : {}),
      };
      drops.push({
        id: `profile-coach-${String(coach.instanceId ?? id)}`,
        playerName: name,
        cardName: name,
        puller,
        clubName,
        serial: '',
        tier,
        rarity,
        ovr,
        card: normalizedCoach,
        createdAt: Number.isFinite(pulledAt) && pulledAt > 0 ? pulledAt : asTime(row.updated_at) || Date.now(),
      });
    });
  });
  return drops.filter(isSeasonOneDrop).sort((left, right) => right.createdAt - left.createdAt).slice(0, limit);
};

/**
 * Reads every recent manager's saved cards.  return drops.filter(isSeasonOneDrop).sort((left, right) => right.createdAt - left.createdAt).slice(0, limit);
};

/**
 * Reads every recent manager's saved cards. `save_data` is the requested
 * source; when an older profile table lacks it, the lighter `owned_cards`
 * column is used instead so the feed still hydrates.
 */
const scanProfileDrops = async (limit: number, accept: (card: ProfileCard) => boolean): Promise<LiveDrop[]> => {
  const client = getSupabase();
  if (!client) return [];
  try {
    return collectProfileDrops(await fetchProfileRows(), limit, accept);
  } catch (error) {
    if (!isMissingTable(error)) report('drops', '[profiles] Could not seed the rare-drop feed from manager saves.', error);
    return [];
  }
};

/**
 * LIVE DROPS SERVER FEED, hydrated when the shared table is thin: fewer than
 * `minimum` rows means the ticker is filled with every manager's 75+ OVR cards
 * from `save_data`, then sorted newest-first with the real server rows.
 */
export async function fetchLiveDropsFeed(limit = 20, minimum = 10): Promise<LiveDrop[]> {
  const remote = await fetchLiveDrops(limit);
  if (remote.length >= minimum) return remote;
  if (Date.now() - lastProfileScanAt < PROFILE_SCAN_INTERVAL_MS) return remote;
  lastProfileScanAt = Date.now();
  const seeded = await scanProfileDrops(limit, (card) => card.ovr >= 85);
  if (!seeded.length) return remote;
  const seen = new Set(remote.map((drop) => `${drop.cardName}|${drop.serial}|${drop.ovr}`));
  return [...remote, ...seeded.filter((drop) => !seen.has(`${drop.cardName}|${drop.serial}|${drop.ovr}`))]
    .sort((left, right) => right.createdAt - left.createdAt)
    .slice(0, limit);
}

export async function publishLiveDrop(input: LiveDropInput): Promise<boolean> {
  const client = getSupabase();
  if (!client) return false;
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return false;
    const isCoach = input.card?.kind === 'coach' || input.card?.category === 'coach';
    const serial = isCoach ? '' : input.serial;
    // The deployed shared schema: identity plus the card's result columns.
    const sharedPayload: Record<string, unknown> = {
      user_id: userId,
      player_name: input.playerName,
      ovr: input.ovr,
      rarity: input.rarity,
      serial,
      portrait_url: portraitOf(input.card),
      puller: input.puller,
      club_name: input.clubName,
      card_snapshot: input.card,
    };
    // Older installs created by a previous live-drops.sql still require
    // card_name and carry the richer snapshot columns.
    const legacyPayload: Record<string, unknown> = {
      user_id: userId,
      player_name: input.playerName,
      card_name: input.cardName || input.playerName,
      puller: input.puller,
      club_name: input.clubName,
      serial,
      tier: input.tier,
      rarity: input.rarity,
      ovr: input.ovr,
      card_snapshot: input.card,
    };
    let lastError: unknown = null;
    /** Retries without any column the deployed table does not have. */
    const attempt = async (payload: Record<string, unknown>): Promise<boolean> => {
      const body = { ...payload };
      for (let step = 0; step < 8; step += 1) {
        const { error } = await client.from('live_drops').insert(body);
        if (!error) return true;
        const column = missingColumnOf(error);
        if (column && Object.prototype.hasOwnProperty.call(body, column)) {
          delete body[column];
          continue;
        }
        lastError = error;
        return false;
      }
      return false;
    };
    if (await attempt(sharedPayload)) return true;
    // A NOT NULL card_name (legacy table) or another missing column can still
    // be satisfied by the full legacy row.
    if (isMissingRequired(lastError) || missingColumnOf(lastError)) {
      if (await attempt(legacyPayload)) return true;
    }
    throw lastError ?? new Error('Could not publish the pull.');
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
        if (drop.cardName && isSeasonOneDrop(drop)) onDrop(drop);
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
    // `*` reads username (current) or manager_name (legacy) without failing.
    const { data, error } = await client.from('global_chat').select('*').order('created_at', { ascending: false }).limit(limit);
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

export async function sendChatMessage(input: { managerName: string; clubName: string; title?: string; message: string }): Promise<ChatMessage | null> {
  const client = getSupabase();
  if (!client) return null;
  const message = input.message.trim().slice(0, 280);
  if (!message) return null;
  try {
    const user = await client.auth.getUser();
    const userId = user.data.user?.id;
    if (!userId) return null;
    const managerName = input.managerName.slice(0, 40);
    const clubName = input.clubName.slice(0, 40);
    const title = (input.title ?? '').trim().slice(0, 40);
    // Every known column layout: username/message (shared), sender/text and the
    // older manager_name variant. The title column is optional, so installs
    // without it retry the same layouts without a title. Missing columns retry
    // with the next layout instead of dropping the message.
    const payloads: Array<Record<string, unknown>> = [
      ...(title ? [{ user_id: userId, username: managerName, club_name: clubName, title, message }] : []),
      { user_id: userId, username: managerName, club_name: clubName, message },
      { user_id: userId, manager_name: managerName, club_name: clubName, message },
      { user_id: userId, sender: managerName, club_name: clubName, text: message },
      { user_id: userId, sender: managerName, text: message },
      { user_id: userId, username: managerName, text: message },
    ];
    let lastError: unknown = null;
    for (const payload of payloads) {
      // No `.select()`: a restrictive SELECT policy must not hide a message that
      // the INSERT policy allowed. The row is read back through the feed instead.
      const { error } = await client.from('global_chat').insert(payload);
      if (!error) return { id: `sent-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, userId, managerName, clubName, title: title || undefined, message, createdAt: Date.now() };
      lastError = error;
      // Only a column/NOT NULL mismatch is worth another layout.
      if (!missingColumnOf(error) && !isMissingRequired(error)) break;
    }
    throw lastError ?? new Error('Could not send the message.');
  } catch (error) {
    if (!isMissingTable(error)) report('chat', '[global_chat] Could not send the message.', error);
    return null;
  }
}

/**
 * One shared public channel per browser: `broadcast` delivers a message to
 * every connected manager immediately, without depending on the table's RLS
 * SELECT policy or on `global_chat` being in the realtime publication. The
 * `postgres_changes` hook stays attached for installs where it already works.
 */
export const GLOBAL_CHAT_CHANNEL = 'cs2ut-global-chat';

const chatListeners = new Set<(message: ChatMessage) => void>();
let chatChannel: RealtimeChannel | null = null;
/** Resolves once the shared broadcast channel is joined (or has failed safely). */
let chatReady: Promise<void> | null = null;

const broadcastMessage = (payload: unknown): ChatMessage | null => {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as Record<string, unknown>;
  const text = String(raw.message ?? raw.text ?? '').trim().slice(0, 280);
  if (!text) return null;
  const createdAt = Number(raw.createdAt);
  return {
    id: String(raw.id ?? raw.clientId ?? `live-${createdAt || Date.now()}`),
    userId: String(raw.userId ?? raw.user_id ?? ''),
    managerName: String(raw.managerName ?? raw.sender ?? raw.username ?? 'Manager').slice(0, 40),
    clubName: String(raw.clubName ?? raw.club_name ?? 'Club').slice(0, 40),
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 40) : undefined,
    message: text,
    createdAt: Number.isFinite(createdAt) && createdAt > 0 ? createdAt : Date.now(),
    clientId: typeof raw.clientId === 'string' ? raw.clientId : undefined,
  };
};

const emitChat = (message: ChatMessage | null): void => {
  if (!message?.message) return;
  chatListeners.forEach((listener) => listener(message));
};

const chatChannelFor = (client: SupabaseClient): RealtimeChannel => {
  if (chatChannel) return chatChannel;
  // Broadcast only: a table subscription blocked by RLS cannot stall or close it.
  chatChannel = client
    .channel(GLOBAL_CHAT_CHANNEL, { config: { broadcast: { self: true } } })
    .on('broadcast', { event: 'message' }, (payload) => emitChat(broadcastMessage(payload.payload)));
  chatReady = new Promise<void>((resolve) => {
    let settled = false;
    let timeout = 0;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      resolve();
    };
    // A slow/blocked socket must not stall a send forever; the DB row is the
    // fallback and polling will merge it for everyone.
    timeout = window.setTimeout(finish, 2500);
    chatChannel?.subscribe((status) => {
      if (status === 'SUBSCRIBED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') finish();
    });
  });
  return chatChannel;
};

/** Sends on the shared broadcast channel. Safe to call before any subscriber. */
export async function broadcastChatMessage(message: ChatMessage): Promise<void> {
  const client = getSupabase();
  if (!client) return;
  try {
    // Sending before the channel finishes joining silently drops the broadcast.
    const channel = chatChannelFor(client);
    if (chatReady) await chatReady;
    await channel.send({ type: 'broadcast', event: 'message', payload: message });
  } catch (error) {
    report('chat', '[global_chat] Broadcast failed; table sync still delivers the message.', error);
  }
}

/**
 * Two-way live chat: broadcast first (instant, schema/RLS independent), then
 * persist to `public.global_chat` for reloads and managers who were offline.
 */
export async function sendChatLive(input: { managerName: string; clubName: string; title?: string; message: string }): Promise<ChatMessage | null> {
  const client = getSupabase();
  if (!client) return null;
  const text = input.message.trim().slice(0, 280);
  if (!text) return null;
  // Local session read: no auth round-trip before the broadcast.
  const session = await client.auth.getSession();
  const userId = session.data.session?.user.id;
  if (!userId) return null;
  const createdAt = Date.now();
  const clientId = `live-${userId.slice(0, 8)}-${createdAt}-${Math.random().toString(36).slice(2, 7)}`;
  const message: ChatMessage = {
    id: clientId,
    userId,
    managerName: input.managerName.slice(0, 40),
    clubName: input.clubName.slice(0, 40),
    title: (input.title ?? '').trim().slice(0, 40) || undefined,
    message: text,
    createdAt,
    clientId,
  };
  // Deliver to every open panel while the row is written in parallel; the
  // optimistic UI is already visible, and the row must survive a reload for
  // managers who were offline.
  const broadcast = broadcastChatMessage(message);
  let saved: ChatMessage | null = null;
  for (let attempt = 0; attempt < 3 && !saved; attempt += 1) {
    saved = await sendChatMessage(input);
    if (!saved) await new Promise((resolve) => window.setTimeout(resolve, 700));
  }
  await broadcast;
  return saved ?? message;
}

/**
 * Subscribes to live chat. Returns a cleanup function. The broadcast channel is
 * the guaranteed path; a separate table channel adds `postgres_changes` inserts
 * for installs whose RLS and publication allow it.
 */
export function subscribeChat(onMessage: (message: ChatMessage) => void): () => void {
  const client = getSupabase();
  if (!client) return () => undefined;
  let tableChannel: RealtimeChannel | null = null;
  try {
    chatListeners.add(onMessage);
    chatChannelFor(client);
    tableChannel = client
      .channel(`global-chat-table-${Math.random().toString(36).slice(2, 9)}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'global_chat' }, (payload) => emitChat(toChat(payload.new as ChatRow)))
      .subscribe();
  } catch (error) {
    report('chat', '[global_chat] Table subscription failed; broadcast and polling keep the chat live.', error);
  }
  return () => {
    chatListeners.delete(onMessage);
    if (tableChannel) void client.removeChannel(tableChannel);
    if (chatListeners.size === 0 && chatChannel) {
      const channel = chatChannel;
      chatChannel = null;
      chatReady = null;
      void client.removeChannel(channel);
    }
  };
}
