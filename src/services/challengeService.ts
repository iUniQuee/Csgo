/**
 * Friend challenges read other real managers' clubs from `public.profiles`.
 *
 * The roster comes from their saved `active_squad` resolved against
 * `owned_cards`, so the challenge is played against the five cards they
 * actually fielded (their card levels included), not against a bot rating.
 */
import { getSupabase } from './supabase';

export type ChallengeRosterSpot = {
  role: string;
  name: string;
  team: string;
  tier: string;
  ovr: number;
};

export type ChallengeManager = {
  userId: string;
  clubName: string;
  managerName: string;
  avatar: string;
  division: number;
  xp: number;
  ovr: number;
  roster: ChallengeRosterSpot[];
};

type CardLike = {
  instanceId?: string;
  id?: string;
  name?: string;
  team?: string;
  country?: string;
  tier?: string;
  role?: string;
  ovr?: number;
  level?: number;
  aim?: number;
  rfl?: number;
  sns?: number;
  clt?: number;
  portrait?: string;
  serial?: string;
  rarity?: string;
  oneOfOne?: boolean;
};

type ManagerRow = {
  id?: string | null;
  club_name?: string | null;
  manager_name?: string | null;
  avatar?: string | null;
  division?: number | null;
  xp?: number | null;
  active_squad?: unknown;
  owned_cards?: unknown;
};

const MANAGER_COLUMNS = 'id, club_name, manager_name, avatar, division, xp, active_squad, owned_cards';
const PREVIEW_COLUMNS = 'id, club_name, manager_name, avatar, division, xp, emblem, team_ovr, wins, losses, round_diff, points, active_squad, owned_cards, save_data';
const PREVIEW_COLUMNS_LEGACY = MANAGER_COLUMNS;
const SQUAD_ROLE_ORDER = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'];

/** One card of another manager's active five, as stored in their cloud save. */
export type ClubPreviewPlayer = {
  instanceId: string;
  name: string;
  team: string;
  country: string;
  role: string;
  tier: string;
  ovr: number;
  level: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
  portrait?: string;
  serial?: string;
  rarity?: string;
  oneOfOne?: boolean;
};

/** Everything the world leaderboard needs to preview a club before challenging it. */
export type ClubPreview = {
  userId: string;
  clubName: string;
  managerName: string;
  avatar: string;
  emblem: string;
  division: number;
  teamOvr: number;
  wins: number;
  losses: number;
  roundDiff: number;
  points: number;
  players: ClubPreviewPlayer[];
  /** Id of the equipped head coach, read from the manager's saved club. */
  coachId: string;
};

/** Mirrors the +1..+5 level bonus used by the club screens, capped at 99. */
const levelBonus = (level?: number): number => {
  const lvl = Math.min(5, Math.max(1, Math.floor(level || 1)));
  return lvl <= 1 ? 0 : lvl === 5 ? 5 : lvl - 1;
};

let reported = false;
const report = (message: string, error: unknown): void => {
  if (reported) return;
  reported = true;
  console.warn(message, error);
};

const toManager = (row: ManagerRow): ChallengeManager => {
  const cards = Array.isArray(row.owned_cards) ? (row.owned_cards as CardLike[]) : [];
  const squad = row.active_squad && typeof row.active_squad === 'object' && !Array.isArray(row.active_squad)
    ? (row.active_squad as Record<string, unknown>)
    : {};
  const roster: ChallengeRosterSpot[] = [];
  Object.values(squad).forEach((instanceId) => {
    if (typeof instanceId !== 'string' || !instanceId) return;
    const card = cards.find((item) => item.instanceId === instanceId);
    if (!card || typeof card.name !== 'string') return;
    roster.push({
      role: typeof card.role === 'string' ? card.role : 'Rifler',
      name: card.name,
      team: typeof card.team === 'string' ? card.team : 'Free agent',
      tier: typeof card.tier === 'string' ? card.tier : 'Gold',
      ovr: Math.min(99, Math.max(1, Math.round(Number(card.ovr) || 50)) + levelBonus(Number(card.level))),
    });
  });
  const ovr = roster.length
    ? Math.max(50, Math.round(roster.reduce((sum, spot) => sum + spot.ovr, 0) / roster.length))
    : 50;
  return {
    userId: String(row.id ?? ''),
    clubName: String(row.club_name ?? 'YOUR CLUB').trim() || 'YOUR CLUB',
    managerName: String(row.manager_name ?? 'MANAGER').trim() || 'MANAGER',
    avatar: String(row.avatar ?? 'falcon'),
    division: Math.max(0, Math.floor(Number(row.division) || 0)),
    xp: Math.max(0, Math.floor(Number(row.xp) || 0)),
    ovr,
    roster,
  };
};

/** Searches real clubs by name. An empty term lists the most experienced managers. */
export async function searchManagers(term: string, excludeUserId: string | null): Promise<ChallengeManager[]> {
  const client = getSupabase();
  if (!client) return [];
  const query = term.trim();
  try {
    let request = client.from('profiles').select(MANAGER_COLUMNS).order('xp', { ascending: false }).limit(8);
    if (query) request = request.ilike('club_name', `%${query}%`);
    if (excludeUserId) request = request.neq('id', excludeUserId);
    const { data, error } = await request;
    if (error) throw error;
    return (Array.isArray(data) ? data : []).map((row) => toManager(row as ManagerRow));
  } catch (error) {
    report('[challenge] Could not search managers. Check the profiles table and its select policy.', error);
    return [];
  }
}

const clampOvr = (value: number): number => Math.max(1, Math.min(99, Math.round(value)));

/**
 * Loads one manager's published club: their active five (levels included),
 * equipped head coach, team rating and division record. Used by the world
 * leaderboard's club preview before a challenge.
 */
export async function fetchClubPreview(userId: string): Promise<ClubPreview | null> {
  const client = getSupabase();
  if (!client) return null;
  type PreviewRow = ManagerRow & {
    emblem?: string | null;
    team_ovr?: number | null;
    wins?: number | null;
    losses?: number | null;
    round_diff?: number | null;
    points?: number | null;
    save_data?: unknown;
  };
  let row: PreviewRow | null = null;
  try {
    // The leaderboard columns are optional: a fresh install still previews the
    // lineup and falls back to the saved club record for the rating.
    for (const columns of [PREVIEW_COLUMNS, PREVIEW_COLUMNS_LEGACY]) {
      const { data, error } = await client.from('profiles').select(columns).eq('id', userId).maybeSingle();
      if (!error && data) { row = data as PreviewRow; break; }
    }
  } catch (error) {
    report('[challenge] Could not load the club preview. Check the profiles table and its select policy.', error);
    return null;
  }
  if (!row) return null;

  const cards = Array.isArray(row.owned_cards) ? row.owned_cards as CardLike[] : [];
  const cardByInstance = new Map<string, CardLike>();
  cards.forEach((card) => {
    const key = typeof card.instanceId === 'string' ? card.instanceId : '';
    if (key) cardByInstance.set(key, card);
  });
  const squad = row.active_squad && typeof row.active_squad === 'object' && !Array.isArray(row.active_squad)
    ? row.active_squad as Record<string, unknown>
    : {};

  const players: ClubPreviewPlayer[] = [];
  const seen = new Set<string>();
  const pushCard = (card: CardLike | undefined): void => {
    if (!card || typeof card.name !== 'string' || !card.name.trim()) return;
    const instanceId = String(card.instanceId ?? card.id ?? card.name);
    if (seen.has(instanceId)) return;
    seen.add(instanceId);
    const ovr = clampOvr(Number(card.ovr) || 50);
    const stat = (value: unknown): number => clampOvr(Number(value) || ovr);
    players.push({
      instanceId,
      name: card.name.trim(),
      team: typeof card.team === 'string' ? card.team : 'Free agent',
      country: typeof card.country === 'string' ? card.country : '',
      role: typeof card.role === 'string' ? card.role : 'Rifler',
      tier: typeof card.tier === 'string' ? card.tier : 'Gold',
      ovr,
      level: Math.min(5, Math.max(1, Math.floor(Number(card.level) || 1))),
      aim: stat(card.aim),
      rfl: stat(card.rfl),
      sns: stat(card.sns),
      clt: stat(card.clt),
      portrait: typeof card.portrait === 'string' ? card.portrait : undefined,
      serial: typeof card.serial === 'string' ? card.serial : undefined,
      rarity: typeof card.rarity === 'string' ? card.rarity : undefined,
      oneOfOne: Boolean(card.oneOfOne),
    });
  };
  SQUAD_ROLE_ORDER.forEach((role) => {
    const instanceId = squad[role];
    if (typeof instanceId === 'string') pushCard(cardByInstance.get(instanceId));
  });
  // Any extra slot an older save stored under another role key still shows up.
  if (players.length < 5) {
    Object.values(squad).forEach((instanceId) => {
      if (typeof instanceId === 'string') pushCard(cardByInstance.get(instanceId));
    });
  }

  const average = players.length
    ? Math.round(players.reduce((sum, player) => sum + player.ovr + levelBonus(player.level), 0) / players.length)
    : 0;
  const saveData = row.save_data && typeof row.save_data === 'object' && !Array.isArray(row.save_data)
    ? row.save_data as Record<string, unknown>
    : null;

  return {
    userId: String(row.id ?? userId),
    clubName: String(row.club_name ?? 'NEW CLUB').trim() || 'NEW CLUB',
    managerName: String(row.manager_name ?? 'MANAGER').trim() || 'MANAGER',
    avatar: String(row.avatar ?? 'falcon'),
    emblem: typeof row.emblem === 'string' && row.emblem ? row.emblem : 'shield',
    division: Math.max(0, Math.floor(Number(row.division) || 0)),
    teamOvr: Math.max(50, Math.round(Number(row.team_ovr) || 0), average),
    wins: Math.max(0, Math.floor(Number(row.wins) || 0)),
    losses: Math.max(0, Math.floor(Number(row.losses) || 0)),
    roundDiff: Math.floor(Number(row.round_diff) || 0),
    points: Math.max(0, Math.floor(Number(row.points) || 0)),
    players,
    coachId: typeof saveData?.coachCard === 'string' ? saveData.coachCard : '',
  };
}

export const challengeService = { search: searchManagers, fetchClubPreview };
