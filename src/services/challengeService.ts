/**
 * Friend challenges read other real managers' clubs from `public.profiles`.
 *
 * The roster comes from their saved `active_squad` resolved against
 * `owned_cards`, so the challenge is played against the five cards they
 * actually fielded (their card levels included), not against a bot rating.
 */
import { getSupabase } from './supabase';
import { cardTagForCard, normalizeSerialForOvr } from '../data/cardTags';

export type ChallengeRosterSpot = {
  role: string;
  name: string;
  team: string;
  tier: string;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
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
  myPro?: boolean;
  myProXp?: number;
  myProClub?: string;
  pulledBy?: string;
  pulledAt?: number;
  packSource?: string;
  matches?: number;
  mvps?: number;
  wins?: number;
  kills?: number;
  myProTraits?: unknown;
  myProClutches?: number;
  myProPicks?: number;
  xp?: number;
  myProStyle?: string;
  myProCrest?: string;
  myProPhoto?: string;
};

type ManagerRow = {
  id?: string | null;
  club_name?: string | null;
  manager_name?: string | null;
  avatar?: string | null;
  division?: number | null;
  xp?: number | null;
  level?: number | null;
  perks?: unknown;
  active_squad?: unknown;
  owned_cards?: unknown;
};

const MANAGER_COLUMNS = 'id, club_name, manager_name, avatar, division, xp, level, perks, active_squad, owned_cards';
const PREVIEW_COLUMNS = 'id, club_name, manager_name, avatar, division, xp, level, perks, emblem, team_ovr, wins, losses, round_diff, points, active_squad, owned_cards, save_data';
/** The snapshot column is optional: older installs still preview the lineup without it. */
const PREVIEW_COLUMNS_NO_LEADERBOARD = 'id, club_name, manager_name, avatar, division, xp, level, perks, active_squad, owned_cards, save_data';
const PREVIEW_COLUMNS_LEGACY = MANAGER_COLUMNS;
const SQUAD_ROLE_ORDER = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'];
/** Keys inside a saved layout object that are never a player instance id. */
const NON_PLAYER_KEYS = new Set(['coach', 'coachCard', 'coachId', 'coach_card', 'players', 'slots', 'roles', 'version', 'updatedAt']);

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
  /** True for the club-crafted MY PRO card, so a preview never paints it Gold. */
  myPro?: boolean;
  myProXp?: number;
  myProClub?: string;
  myProStyle?: string;
  myProCrest?: string;
  myProPhoto?: string;
  /** Card back certificate: first puller, pull date and pack source. */
  pulledBy?: string;
  pulledAt?: number;
  packSource?: string;
  /** Card career log shown on the card back. */
  matches?: number;
  mvps?: number;
  wins?: number;
  kills?: number;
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
  /** The active five with the exact challenge radar stats (level, MY PRO mastery and perks included). */
  roster: ChallengeRosterSpot[];
  /** Id of the equipped head coach, read from the manager's saved club. */
  coachId: string;
  /** Evolved coach stars (coach id → ★), so the TACTICAL bonus can be resolved. */
  coachStars: Record<string, number>;
};

/** Mirrors the club cardPower bonus: ★1 adds 0 and each further star adds +1 (★5 = +4). */
const levelBonus = (level?: number): number => Math.min(5, Math.max(1, Math.floor(Number(level) || 1))) - 1;

const MY_PRO_TRAIT_BONUS: Record<string, { aim: number; rfl: number; sns: number; clt: number }> = {
  'Tactical Genius': { aim: 0, rfl: 0, sns: 0, clt: 0 },
  'Clutch Master': { aim: 0, rfl: 0, sns: 0, clt: 3 },
  'Entry Demon': { aim: 0, rfl: 3, sns: 0, clt: 0 },
  Deadeye: { aim: 3, rfl: 0, sns: 0, clt: 0 },
};
const myProTraitsFor = (card: CardLike): string[] => {
  const stored = Array.isArray(card.myProTraits) ? card.myProTraits.filter((trait): trait is string => typeof trait === 'string') : [];
  const derived: string[] = [];
  if ((Number(card.wins) || 0) >= 100) derived.push('Tactical Genius');
  if ((Number(card.myProClutches) || 0) >= 50) derived.push('Clutch Master');
  if ((Number(card.myProPicks) || 0) >= 250) derived.push('Entry Demon');
  if ((Number(card.kills) || 0) >= 500) derived.push('Deadeye');
  return [...new Set([...stored, ...derived])];
};
const myProBonuses = (traits: string[]): { aim: number; rfl: number; sns: number; clt: number } => traits.reduce((sum, trait) => {
  const bonus = MY_PRO_TRAIT_BONUS[trait];
  if (!bonus) return sum;
  return { aim: sum.aim + bonus.aim, rfl: sum.rfl + bonus.rfl, sns: sum.sns + bonus.sns, clt: sum.clt + bonus.clt };
}, { aim: 0, rfl: 0, sns: 0, clt: 0 });
const perkTier = (level: number, slot: 1 | 2): 1 | 2 | 3 => slot === 1 ? (level >= 30 ? 3 : level >= 15 ? 2 : 1) : (level >= 40 ? 3 : level >= 20 ? 2 : 1);
const perkScale = (level: number, slot: 1 | 2, values: [number, number, number]): number => values[perkTier(level, slot) - 1];
const readPerks = (row: ManagerRow, saveData: Record<string, unknown> | null): string[] => {
  const direct = Array.isArray(row.perks) ? row.perks.filter((perk): perk is string => typeof perk === 'string') : [];
  if (direct.length) return direct;
  const profile = saveData && typeof saveData.profile === 'object' && !Array.isArray(saveData.profile)
    ? saveData.profile as Record<string, unknown>
    : null;
  const legacy = [profile?.perk, profile?.perk2].filter((perk): perk is string => typeof perk === 'string');
  if (legacy.length) return legacy;
  return Array.isArray(saveData?.perks) ? (saveData.perks as unknown[]).filter((perk): perk is string => typeof perk === 'string') : [];
};
const readManagerLevel = (row: ManagerRow, saveData: Record<string, unknown> | null): number => {
  const profile = saveData && typeof saveData.profile === 'object' && !Array.isArray(saveData.profile)
    ? saveData.profile as Record<string, unknown>
    : null;
  const raw = Number(row.level ?? profile?.level ?? saveData?.level ?? 1);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
};
/** The same five-card stats the owner's squad plays with: cardPower + MY PRO mastery + manager perks. */
const challengeSpotStats = (card: CardLike, perks: string[], managerLevel: number): { ovr: number; aim: number; rfl: number; sns: number; clt: number } => {
  const baseOvr = clampOvr(Number(card.ovr) || 50);
  const bonus = card.myPro ? 0 : levelBonus(Number(card.level));
  const mastery = card.myPro ? myProBonuses(myProTraitsFor(card)) : { aim: 0, rfl: 0, sns: 0, clt: 0 };
  const stat = (value: unknown): number => {
    const raw = Number(value);
    return Number.isFinite(raw) && raw > 0 ? raw : baseOvr;
  };
  const aimPerk = perks.includes('Aim Coach') ? perkScale(managerLevel, 1, [2, 4, 6]) : 0;
  const clutchPerk = perks.includes('Clutch Master') ? perkScale(managerLevel, 2, [3, 6, 9]) : 0;
  return {
    ovr: Math.min(99, baseOvr + bonus),
    aim: Math.min(99, stat(card.aim) + bonus + mastery.aim + Math.max(0, aimPerk - 2)),
    rfl: Math.min(99, stat(card.rfl) + bonus + mastery.rfl),
    sns: Math.min(99, stat(card.sns) + bonus + mastery.sns),
    clt: Math.min(99, stat(card.clt) + bonus + mastery.clt + clutchPerk),
  };
};
const challengeRosterSpot = (card: CardLike, perks: string[], managerLevel: number): ChallengeRosterSpot => {
  const stats = challengeSpotStats(card, perks, managerLevel);
  return {
    role: typeof card.role === 'string' ? card.role : 'Rifler',
    name: typeof card.name === 'string' ? card.name.trim() : '',
    team: typeof card.team === 'string' ? card.team : 'Free agent',
    tier: cardTagForCard({
      ovr: stats.ovr,
      myPro: Boolean(card.myPro),
      oneOfOne: Boolean(card.oneOfOne) || card.serial === '1 OF 1' || card.rarity === '1 of 1',
      rarity: card.rarity,
      serial: card.serial,
    }).name,
    ...stats,
  };
};

/** Coach id → earned ★ (1–5); other keys are ignored. */
const sanitizeCoachStars = (value: unknown): Record<string, number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]))
    .map(([id, stars]) => [id, Math.min(5, Math.max(1, Math.floor(stars)))]));
};

let reported = false;
const report = (message: string, error: unknown): void => {
  if (reported) return;
  reported = true;
  console.warn(message, error);
};

/**
 * Flattens every lineup shape a save can hold: a role-keyed object, an index
 * keyed object, an array of ids, or an array / nested `players` of card objects.
 * Older clients and hand-edited `save_data` rows use more than one of these.
 */
const lineupEntries = (value: unknown, depth = 0): unknown[] => {
  if (!value || depth > 3) return [];
  if (Array.isArray(value)) return value.flatMap((entry) => lineupEntries(entry, depth + 1));
  if (typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  // A card object stored inline is a player, not a map of slots.
  if (typeof record.name === 'string' && (typeof record.instanceId === 'string' || typeof record.id === 'string' || typeof record.role === 'string')) return [value];
  if (Array.isArray(record.players)) return lineupEntries(record.players, depth + 1);
  if (Array.isArray(record.slots)) return lineupEntries(record.slots, depth + 1);
  const ordered: unknown[] = [];
  SQUAD_ROLE_ORDER.forEach((role) => { if (role in record) ordered.push(record[role]); });
  Object.entries(record).forEach(([key, entry]) => {
    if (SQUAD_ROLE_ORDER.includes(key) || NON_PLAYER_KEYS.has(key)) return;
    ordered.push(entry);
  });
  return ordered;
};

const cardKeys = (card: CardLike): string[] => [card.instanceId, card.id, card.name]
  .filter((key): key is string => typeof key === 'string' && Boolean(key.trim()));

const asRecord = (value: unknown): Record<string, unknown> | null => (
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
);

const toManager = (row: ManagerRow): ChallengeManager => {
  const cards = Array.isArray(row.owned_cards) ? (row.owned_cards as CardLike[]) : [];
  const squad = row.active_squad && typeof row.active_squad === 'object' && !Array.isArray(row.active_squad)
    ? (row.active_squad as Record<string, unknown>)
    : {};
  const perks = readPerks(row, null);
  const managerLevel = readManagerLevel(row, null);
  const roster: ChallengeRosterSpot[] = [];
  Object.values(squad).forEach((instanceId) => {
    if (typeof instanceId !== 'string' || !instanceId) return;
    const card = cards.find((item) => item.instanceId === instanceId);
    if (!card || typeof card.name !== 'string') return;
    roster.push(challengeRosterSpot(card, perks, managerLevel));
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
    if (query) {
      const safe = query.replace(/[,()]/g, ' ').trim();
      request = request.or(`club_name.ilike.%${safe}%,manager_name.ilike.%${safe}%`);
    }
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
    for (const columns of [PREVIEW_COLUMNS, PREVIEW_COLUMNS_NO_LEADERBOARD, PREVIEW_COLUMNS_LEGACY]) {
      const { data, error } = await client.from('profiles').select(columns).eq('id', userId).maybeSingle();
      if (!error && data) { row = data as PreviewRow; break; }
    }
  } catch (error) {
    report('[challenge] Could not load the club preview. Check the profiles table and its select policy.', error);
    return null;
  }
  if (!row) return null;

  const saveData = asRecord(row.save_data);
  const perks = readPerks(row, saveData);
  const managerLevel = readManagerLevel(row, saveData);
  // The card list lives either in the `owned_cards` column or inside the full
  // client snapshot, depending on how the row was written. Merge both.
  const columnCards = Array.isArray(row.owned_cards) ? row.owned_cards as CardLike[] : [];
  const snapshotCards = [
    Array.isArray(saveData?.owned) ? saveData.owned as CardLike[] : [],
    Array.isArray(saveData?.ownedCards) ? saveData.ownedCards as CardLike[] : [],
    Array.isArray(saveData?.cards) ? saveData.cards as CardLike[] : [],
  ].flat();
  // The dedicated MY PRO slot is the newest copy of that card, so it wins first.
  const myProSlot = asRecord(saveData?.myProCard);
  const allCards: CardLike[] = [];
  const cardByKey = new Map<string, CardLike>();
  [...(myProSlot ? [myProSlot as CardLike] : []), ...columnCards, ...snapshotCards].forEach((card) => {
    if (!card || typeof card !== 'object') return;
    const keys = cardKeys(card);
    if (keys.some((key) => cardByKey.get(key)?.instanceId === card.instanceId && cardByKey.has(key))) return;
    allCards.push(card);
    keys.forEach((key) => { if (!cardByKey.has(key)) cardByKey.set(key, card); });
  });

  // Every saved lineup shape: `active_squad`, then `save_data` aliases.
  const lineupRecord = asRecord(saveData?.lineup);
  const lineupSources = [
    row.active_squad,
    saveData?.activeSquad,
    saveData?.squad,
    saveData?.lineup,
    lineupRecord?.players,
    lineupRecord?.slots,
    lineupRecord?.activeSquad,
  ];
  const entries = lineupSources.flatMap((source) => lineupEntries(source));

  const players: ClubPreviewPlayer[] = [];
  const roster: ChallengeRosterSpot[] = [];
  const seen = new Set<string>();
  const pushCard = (card: CardLike | undefined): void => {
    if (!card || typeof card.name !== 'string' || !card.name.trim()) return;
    const instanceId = String(card.instanceId ?? card.id ?? card.name);
    if (seen.has(instanceId)) return;
    seen.add(instanceId);
    roster.push(challengeRosterSpot(card, perks, managerLevel));
    const ovr = clampOvr(Number(card.ovr) || 50);
    const stat = (value: unknown): number => clampOvr(Number(value) || ovr);
    const oneOfOne = Boolean(card.oneOfOne) || card.serial === '1 OF 1' || card.rarity === '1 of 1';
    const tag = cardTagForCard({ ovr, oneOfOne, rarity: card.rarity, serial: card.serial });
    const serial = normalizeSerialForOvr(ovr, typeof card.serial === 'string' ? card.serial : undefined, instanceId);
    players.push({
      instanceId,
      name: card.name.trim(),
      team: typeof card.team === 'string' ? card.team : 'Free agent',
      country: typeof card.country === 'string' ? card.country : '',
      role: typeof card.role === 'string' ? card.role : 'Rifler',
      tier: tag.name,
      ovr,
      level: Math.min(5, Math.max(1, Math.floor(Number(card.level) || 1))),
      aim: stat(card.aim),
      rfl: stat(card.rfl),
      sns: stat(card.sns),
      clt: stat(card.clt),
      portrait: typeof card.portrait === 'string' ? card.portrait : undefined,
      serial,
      rarity: tag.name,
      oneOfOne,
      myPro: Boolean(card.myPro),
      myProXp: Math.max(0, Math.floor(Number(card.myProXp) || 0)),
      myProClub: typeof card.myProClub === 'string' ? card.myProClub : undefined,
      myProStyle: typeof card.myProStyle === 'string' ? card.myProStyle : undefined,
      myProCrest: typeof card.myProCrest === 'string' ? card.myProCrest : undefined,
      myProPhoto: typeof card.myProPhoto === 'string' && card.myProPhoto.startsWith('data:image/') ? card.myProPhoto : undefined,
      pulledBy: typeof card.pulledBy === 'string' ? card.pulledBy : undefined,
      pulledAt: Number.isFinite(Number(card.pulledAt)) && Number(card.pulledAt) > 0 ? Number(card.pulledAt) : undefined,
      packSource: typeof card.packSource === 'string' ? card.packSource : undefined,
      matches: Math.max(0, Math.floor(Number(card.matches) || 0)),
      mvps: Math.max(0, Math.floor(Number(card.mvps) || 0)),
      wins: Math.max(0, Math.floor(Number(card.wins) || 0)),
      kills: Math.max(0, Math.floor(Number(card.kills) || 0)),
    });
  };
  entries.forEach((entry) => {
    if (typeof entry === 'string') { pushCard(cardByKey.get(entry)); return; }
    const inline = asRecord(entry);
    if (!inline) return;
    const key = [inline.instanceId, inline.id].find((value): value is string => typeof value === 'string' && Boolean(value));
    pushCard((key ? cardByKey.get(key) : undefined) ?? inline as CardLike);
  });
  // A row with cards but no readable lineup still previews its actual club:
  // show its strongest five instead of the "no squad" state.
  if (players.length === 0) {
    [...allCards]
      .sort((left, right) => (Number(right.ovr) || 0) - (Number(left.ovr) || 0))
      .slice(0, 5)
      .forEach(pushCard);
  }

  // Team OVR is the true rounded average of the five displayed cards (levels
  // included). The equipped coach's TACTICAL stat is added by the caller; a
  // missing lineup must never masquerade as a hardcoded 50 OVR.
  const average = players.length
    ? Math.round(players.reduce((sum, player) => sum + player.ovr + levelBonus(player.level), 0) / players.length)
    : 0;
  // The equipped head coach is saved under different keys across client builds:
  // coachCard is current, while activeCoach / equippedCoach appear in older saves.
  const coachCandidate = [
    // coachId holds the coach id even when coachCard is an owned-copy instance id.
    saveData?.coachId,
    saveData?.coachCard,
    saveData?.coachId,
    saveData?.coach,
    saveData?.activeCoach,
    saveData?.equippedCoach,
    saveData?.selectedCoach,
    lineupRecord?.coach,
    lineupRecord?.coachCard,
    lineupRecord?.coachId,
    lineupRecord?.activeCoach,
    lineupRecord?.equippedCoach,
  ].find((value): value is string => typeof value === 'string' && Boolean(value.trim()));

  return {
    userId: String(row.id ?? userId),
    clubName: String(row.club_name ?? 'NEW CLUB').trim() || 'NEW CLUB',
    managerName: String(row.manager_name ?? 'MANAGER').trim() || 'MANAGER',
    avatar: String(row.avatar ?? 'falcon'),
    emblem: typeof row.emblem === 'string' && row.emblem ? row.emblem : 'shield',
    division: Math.max(0, Math.floor(Number(row.division) || 0)),
    teamOvr: average,
    wins: Math.max(0, Math.floor(Number(row.wins) || 0)),
    losses: Math.max(0, Math.floor(Number(row.losses) || 0)),
    roundDiff: Math.floor(Number(row.round_diff) || 0),
    points: Math.max(0, Math.floor(Number(row.points) || 0)),
    players,
    roster,
    coachId: coachCandidate?.trim() ?? '',
    coachStars: sanitizeCoachStars(saveData?.coachStars ?? saveData?.activeCoachStars),
  };
}

export const challengeService = { search: searchManagers, fetchClubPreview };
