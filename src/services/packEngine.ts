/**
 * Server-side pack engine.
 *
 * This module is pure TypeScript with no browser APIs. The app's existing local
 * pack code and the open-pack Edge Function both read the same rules from the
 * same source files:
 *   - src/data/packOdds.ts       (band chances)
 *   - src/data/cardTags.ts       (tiers and serial rules)
 *   - src/ecosystem.ts           (player roster)
 *   - src/data/playerPhotos.ts   (pro overrides and portraits)
 *   - src/utils/cardStats.ts     (stat lines)
 *   - src/data/coachSeeds.ts     (coach drops)
 *
 * Prices, XP and pity live here too, and a test locks them to the client values
 * so a rule change cannot silently drift between the two sides.
 */
import { PACK_ODDS, rollPackBand, type PackId } from '../data/packOdds';
import { CARD_TAGS, cardTagFor, cardTagForCard, rollSerialForOvr, type CardTagName } from '../data/cardTags';
import { BRONZE_DB, REAL_DB, SILVER_DB, WORLD_PLAYERS } from '../ecosystem';
import {
  HLTV_NUMBER_ONE_CHAMPIONS,
  PRO_PLAYERS_2026,
  championPortraitFor,
  isTier1Star,
  proOverrideFor,
  proPortraitFor,
  rarityForOvr,
  scaleLegacyOvr,
} from '../data/playerPhotos';
import { COACH_SEEDS } from '../data/coachSeeds';
import { FEMALE_PLAYERS, FEMALE_TEAM_NAMES, REPLACED_FEMALE_TEAM_NAMES } from '../data/femalePlayers';
import { roleSubStats } from '../utils/cardStats';
import { MAJOR_MVP_CARDS, majorMvpBaseCard, rollMajorMvpSerial, type MajorMvpStats } from '../data/majorMvp';

export type PackRole = 'AWPer' | 'Entry' | 'IGL' | 'Rifler' | 'Lurker';
export type PackTier = CardTagName;
export type PackSource = 'paid' | 'daily' | 'reward';

export type EnginePlayerCard = {
  id: string;
  name: string;
  team: string;
  country: string;
  role: PackRole;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
  tier: PackTier;
  category?: 'male' | 'female' | 'coach';
  portrait?: string;
  serial?: string;
  rarity?: string;
  oneOfOne?: boolean;
  champion?: 'HLTV #1';
  realName?: string;
  hltvYears?: string;
  hltvAdr?: number;
  hltvKast?: number;
  hltvMajors?: number;
  hltvMajorsNote?: string;
  hltvTop20?: number;
  hltvMvps?: number;
  careerSummary?: string;
  /** Major MVP collection card (98 OVR, 5-copy serial run). */
  majorMvp?: boolean;
  tournament?: string;
  majorStats?: MajorMvpStats;
  majorMvpRole?: string;
  maxSupply?: number;
};

export type EngineOwnedCard = EnginePlayerCard & {
  instanceId: string;
  level: number;
  pulledBy: string;
  pulledAt: number;
  packSource: string;
  matches: number;
  mvps: number;
  /** Used internally when a 1 OF 1 champion is already claimed. */
  fallbackCard?: EngineOwnedCard;
};

export type EngineCoach = {
  id: string;
  name: string;
  team: string;
  country: string;
  ovr: number;
  specialty: string;
  starter?: boolean;
  category?: 'male' | 'female' | 'coach';
  tier: PackTier;
  chemBonus: number;
  tacticalBonus: number;
  instanceId: string;
  stars: number;
  packSource?: string;
  pulledBy?: string;
  pulledAt?: number;
};

export const PACK_NAMES: Record<PackId, string> = {
  daily: 'Daily Free Pack',
  starter: 'Starter Pack',
  prime: 'Prime Pack',
  wonderkid: 'Wonderkid Pack',
  legend: 'Legend Pack',
};

export const PACK_PRICES: Record<PackId, number> = {
  daily: 0,
  starter: 1500,
  prime: 4000,
  wonderkid: 7500,
  legend: 25000,
};

export const PACK_XP: Record<PackId, number> = {
  daily: 40,
  starter: 75,
  prime: 75,
  wonderkid: 150,
  legend: 150,
};

export const PACK_PITY_LIMIT = 30;
export const STORE_DISCOUNT_LEVEL = 10;
export const STORE_DISCOUNT_DEEP_LEVEL = 35;
export const STORE_DISCOUNT = 0.15;
export const STORE_DISCOUNT_DEEP = 0.25;
export const MANAGER_MAX_LEVEL = 50;
const EARLY_LEVEL_XP = [400, 500, 600, 800];
const STANDARD_LEVEL_XP = 1000;

export const packIds: readonly PackId[] = ['daily', 'starter', 'prime', 'wonderkid', 'legend'];

export const managerLevel = (xp: number): number => {
  let remaining = Math.max(0, Math.floor(Number(xp) || 0));
  let level = 1;
  while (level < MANAGER_MAX_LEVEL && remaining >= (EARLY_LEVEL_XP[level - 1] ?? STANDARD_LEVEL_XP)) {
    remaining -= EARLY_LEVEL_XP[level - 1] ?? STANDARD_LEVEL_XP;
    level += 1;
  }
  return level;
};

export const storeDiscount = (level: number): number =>
  level >= STORE_DISCOUNT_DEEP_LEVEL ? STORE_DISCOUNT_DEEP : level >= STORE_DISCOUNT_LEVEL ? STORE_DISCOUNT : 0;

export const packUnitPrice = (id: PackId, level: number): number =>
  Math.round(PACK_PRICES[id] * (1 - storeDiscount(level)));

const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
/** The calendar day (UTC+8) of a timestamp, as YYYY-MM-DD. */
export const utc8DayKey = (timestamp: number): string =>
  new Date(timestamp + UTC8_OFFSET_MS).toISOString().slice(0, 10);

export const isDailyClaimedToday = (dailyClaimAt: number, now = Date.now()): boolean =>
  Number(dailyClaimAt) > 0 && utc8DayKey(Number(dailyClaimAt)) === utc8DayKey(now);

const RARITY_RANK = Object.fromEntries(CARD_TAGS.map((tag, index) => [tag.name, index])) as Record<PackTier, number>;

/* ------------------------------------------------------------------ */
/* Player catalog (same rules as App.tsx)                              */
/* ------------------------------------------------------------------ */

const roleFromEco = (role: string): PackRole => (role === 'Support' ? 'Lurker' : role) as PackRole;
const tierFromOvr = (ovr: number): PackTier => cardTagFor(ovr).name;

const patchRealRoster = (): void => {
  const roster = REAL_DB['Team Vitality'];
  const slot = roster?.findIndex(([name]) => name.trim().toLowerCase() === 'jl') ?? -1;
  if (roster && slot >= 0) roster[slot] = ['apEX', 'IGL', 84, 'FR'];
  const entry = WORLD_PLAYERS.find((player) => player.team === 'Team Vitality' && player.name.trim().toLowerCase() === 'jl');
  if (entry) Object.assign(entry, { name: 'apEX', role: 'IGL', ovr: 84, country: 'FR' });
};
patchRealRoster();

/**
 * Retired Nigma Galaxy rows never enter a pack pool. The old lineup (ANa,
 * vilga, ...) is gone: tory, Kat and twenty3 live on Clutchain Fe as new
 * female cards, and ANa exists only as the 1 OF 1 champion.
 */
const RETIRED_NIGMA_NAMES = new Set(['ana', 'vilga']);
const isRetiredNigmaName = (name: string): boolean => RETIRED_NIGMA_NAMES.has(name.trim().toLowerCase());
const isRetiredNigmaCard = (card: { name: string; team: string }): boolean =>
  REPLACED_FEMALE_TEAM_NAMES.has(card.team) || isRetiredNigmaName(card.name);

const seededDatabase: EnginePlayerCard[] = WORLD_PLAYERS
  .filter((player) => !REPLACED_FEMALE_TEAM_NAMES.has(player.team) && !isRetiredNigmaName(player.name))
  .map((player, index) => {
    const role = roleFromEco(player.role);
    const ovr = player.ovr;
    return {
      id: `player-${index + 1}`,
      name: player.name,
      team: player.team,
      country: player.country,
      role,
      ovr,
      tier: tierFromOvr(ovr),
      category: FEMALE_TEAM_NAMES.has(player.team) ? 'female' as const : 'male' as const,
      ...roleSubStats(ovr, role, player.name),
    };
  });

const seededNames = new Set(seededDatabase.map((card) => card.name.trim().toLowerCase()));
const extraPros: EnginePlayerCard[] = PRO_PLAYERS_2026
  .filter((player) => !seededNames.has(player.name.trim().toLowerCase()) && !isRetiredNigmaName(player.name))
  .map((player, index) => {
    const role = roleFromEco(player.role);
    return {
      id: `pro-${player.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${index + 1}`,
      name: player.name,
      team: player.team,
      country: player.country,
      role,
      ovr: player.ovr,
      tier: tierFromOvr(player.ovr),
      category: 'male' as const,
      ...roleSubStats(player.ovr, role, player.name),
    };
  });

const bestSeedByName = new Map<string, EnginePlayerCard>();
[...seededDatabase, ...extraPros].forEach((card) => {
  const key = card.name.trim().toLowerCase();
  const current = bestSeedByName.get(key);
  if (!current || card.ovr > current.ovr) bestSeedByName.set(key, card);
});

const PLAYER_NAME_ALIASES: Record<string, string> = { techno: 'techno4k', madss: 'madsscs', elainekey: 'elainekeycs' };
const playerNameKey = (name: string): string => {
  const key = name.trim().toLowerCase();
  return PLAYER_NAME_ALIASES[key] ?? key;
};
const rosterSeedIds = new Set(seededDatabase.map((card) => card.id));

const seedCards: EnginePlayerCard[] = [...seededDatabase, ...extraPros].filter((card) => !isRetiredNigmaCard(card)).map((card) => {
  const override = proOverrideFor(card.name);
  const isLeadCard = bestSeedByName.get(card.name.trim().toLowerCase())?.id === card.id;
  const rosterOvr = isLeadCard && rosterSeedIds.has(card.id) && card.ovr >= 90 && card.ovr <= 96 ? card.ovr : undefined;
  const legacyOvr = override && isLeadCard ? override.ovr : FEMALE_TEAM_NAMES.has(card.team) ? card.ovr : scaleLegacyOvr(card.ovr);
  const ovr = rosterOvr ?? Math.min(legacyOvr, 89);
  const tier = tierFromOvr(ovr);
  const role = override && isLeadCard ? roleFromEco(override.role) : card.role;
  const team = card.name.trim().toLowerCase() === 'malbsmd' ? 'G2 Esports' : override && isLeadCard ? override.team : card.team;
  return {
    ...card,
    team,
    country: override && isLeadCard ? override.country : card.country,
    role,
    ovr,
    tier,
    ...roleSubStats(ovr, role, card.name),
    portrait: proPortraitFor(card.name),
    rarity: rarityForOvr(ovr),
    oneOfOne: false,
    serial: undefined,
  };
});

const leadCardByName = new Map<string, EnginePlayerCard>();
seedCards.forEach((card) => {
  const key = playerNameKey(card.name);
  const current = leadCardByName.get(key);
  if (!current || card.ovr > current.ovr) leadCardByName.set(key, card);
});
const femaleEngineCards: EnginePlayerCard[] = FEMALE_PLAYERS.filter((player) => !isRetiredNigmaCard(player)).map((player, index) => ({
  id: `female-${index + 1}`,
  name: player.name,
  team: player.team,
  country: player.country,
  role: roleFromEco(player.role),
  ovr: player.ovr,
  aim: player.aim,
  rfl: player.rfl,
  sns: player.sns,
  clt: player.clt,
  tier: tierFromOvr(player.ovr),
  category: 'female',
  portrait: proPortraitFor(player.name),
  rarity: rarityForOvr(player.ovr),
  oneOfOne: false,
  serial: undefined,
}));
export const PACK_CARD_DATABASE: EnginePlayerCard[] = [
  ...seedCards.filter((card) => leadCardByName.get(playerNameKey(card.name)) === card),
  ...femaleEngineCards,
].filter((card) => !isRetiredNigmaCard(card));

const PRO_2026_NAMES = new Set(PRO_PLAYERS_2026.map((player) => player.name.trim().toLowerCase()));
const ACADEMY_DB_NAMES = new Set([
  ...Object.values(BRONZE_DB).flat(),
  ...Object.values(SILVER_DB).flat(),
].map(([name]) => name.trim().toLowerCase()));
export const FREE_STARTER_POOL: EnginePlayerCard[] = PACK_CARD_DATABASE.filter((card) => {
  const name = card.name.trim().toLowerCase();
  return (ACADEMY_DB_NAMES.has(name) || card.category === 'female')
    && !PRO_2026_NAMES.has(name)
    && !isTier1Star(card.name)
    && !isRetiredNigmaCard(card)
    && !card.oneOfOne
    && card.ovr <= 79;
});

const coachBonusesFor = (ovr: number): { chemBonus: number; tacticalBonus: number } => ovr <= 54
  ? { chemBonus: 1, tacticalBonus: 0 }
  : ovr <= 64 ? { chemBonus: 2, tacticalBonus: 0 }
    : ovr <= 79 ? { chemBonus: 3, tacticalBonus: 1 }
      : ovr <= 87 ? { chemBonus: 4, tacticalBonus: 1 }
        : { chemBonus: 5, tacticalBonus: 2 };

export const ENGINE_COACHES = COACH_SEEDS.map((coach) => ({
  ...coach,
  category: 'coach' as const,
  tier: tierFromOvr(coach.ovr),
  ...coachBonusesFor(coach.ovr),
  ...(typeof coach.chemBonus === 'number' ? { chemBonus: coach.chemBonus } : {}),
  ...(typeof coach.tacticalBonus === 'number' ? { tacticalBonus: coach.tacticalBonus } : {}),
}));
const ELITE_COACHES = ENGINE_COACHES.filter((coach) => !coach.starter);
const COACH_PACK_DROP_RATE: Record<PackId, number> = { daily: 0.10, starter: 0.10, prime: 0.11, wonderkid: 0.11, legend: 0.12 };
const COACH_PACK_RANGE: Record<PackId, [number, number]> = { daily: [45, 64], starter: [45, 64], prime: [55, 82], wonderkid: [65, 88], legend: [80, 92] };

export type RollDeps = {
  rng: () => number;
  now: number;
  nextInstanceId: () => string;
  managerName: string;
  clubName: string;
};

const randomId = (): string => {
  const cryptoObj = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const defaultDeps = (now: number, managerName: string, clubName: string): RollDeps => ({
  rng: Math.random,
  now,
  nextInstanceId: randomId,
  managerName,
  clubName,
});

const pickCard = <T>(pool: T[], rng: () => number): T => pool[Math.floor(rng() * pool.length)];

const toPackCard = (card: EnginePlayerCard, deps: RollDeps): EngineOwnedCard => {
  const instanceId = `${deps.nextInstanceId()}-${card.id}`;
  const oneOfOne = Boolean(card.oneOfOne);
  const tag = oneOfOne ? cardTagFor(99) : cardTagFor(card.ovr);
  return {
    ...card,
    instanceId,
    level: 1,
    tier: tag.name,
    rarity: tag.name,
    oneOfOne,
    serial: oneOfOne ? '1 OF 1' : card.majorMvp ? rollMajorMvpSerial(deps.rng()) : rollSerialForOvr(card.ovr, deps.rng(), deps.rng()),
    pulledBy: deps.managerName || 'Manager',
    pulledAt: deps.now,
    packSource: '',
    matches: 0,
    mvps: 0,
  };
};

const championCard = (deps: RollDeps): EngineOwnedCard => {
  const cap = (value: number): number => Math.min(99, Math.max(1, value));
  const champion = HLTV_NUMBER_ONE_CHAMPIONS[Math.floor(deps.rng() * HLTV_NUMBER_ONE_CHAMPIONS.length)];
  const ovr = champion.ovr;
  return toPackCard({
    id: `hltv-number-one-${champion.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: champion.name,
    team: champion.team,
    country: champion.country,
    category: champion.category ?? 'male',
    role: roleFromEco(champion.role),
    tier: '1 of 1',
    ovr,
    aim: cap(ovr + 2),
    rfl: cap(ovr + 1),
    sns: cap(ovr + 1),
    clt: cap(ovr + 2),
    portrait: championPortraitFor(champion.name) ?? proPortraitFor(champion.name),
    rarity: '1 of 1',
    oneOfOne: true,
    serial: '1 OF 1',
    champion: 'HLTV #1',
    realName: champion.realName,
    hltvYears: champion.years,
    hltvAdr: champion.adr,
    hltvKast: champion.kast,
    hltvMajors: champion.majors,
    hltvMajorsNote: champion.majorsNote,
    hltvTop20: champion.top20,
    hltvMvps: champion.mvps,
    careerSummary: champion.summary,
  }, deps);
};

/** A Major MVP card is minted only by the Legend pack's 98 band. */
const majorMvpCard = (deps: RollDeps): EngineOwnedCard => {
  const entry = MAJOR_MVP_CARDS[Math.floor(deps.rng() * MAJOR_MVP_CARDS.length)];
  return toPackCard(majorMvpBaseCard(entry) as EnginePlayerCard, deps);
};

const bandPool = (min: number, max: number): EnginePlayerCard[] =>
  PACK_CARD_DATABASE.filter((card) => card.ovr >= min && card.ovr <= max && !card.oneOfOne && !isRetiredNigmaCard(card));

const pullFromPool = (pool: EnginePlayerCard[], min: number, max: number, deps: RollDeps): EngineOwnedCard => {
  const inBand = pool.filter((card) => card.ovr >= min && card.ovr <= max);
  if (inBand.length) return toPackCard(pickCard(inBand, deps.rng), deps);
  const reachable = pool.filter((card) => card.ovr >= min);
  if (!reachable.length) {
    const base = pool.reduce((best, card) => card.ovr > best.ovr ? card : best, pool[0]);
    const ovr = Math.min(max, Math.max(min, base.ovr));
    return toPackCard({ ...base, ovr, ...roleSubStats(ovr, base.role, base.name) }, deps);
  }
  const base = pickCard(reachable, deps.rng);
  const ceiling = Math.min(max, base.ovr);
  const ovr = min + Math.floor(deps.rng() * (ceiling - min + 1));
  return toPackCard({
    ...base,
    ovr,
    tier: tierFromOvr(ovr),
    rarity: rarityForOvr(ovr),
    ...roleSubStats(ovr, base.role, base.name),
  }, deps);
};
const pullBand = (min: number, max: number, deps: RollDeps): EngineOwnedCard => pullFromPool(bandPool(0, 99), min, max, deps);
const pullAcademy = (min: number, max: number, deps: RollDeps): EngineOwnedCard => pullFromPool(FREE_STARTER_POOL, min, max, deps);

const generatePack = (id: PackId, forceIcon: boolean, deps: RollDeps): EngineOwnedCard[] => {
  const rollCard = (): EngineOwnedCard => {
    const band = rollPackBand(id, deps.rng());
    if (id === 'daily' || id === 'starter') return pullAcademy(band.min, band.max, deps);
    // A 1 OF 1 champion is minted only by the Legend pack's 99 band.
    if (id === 'legend' && band.min === 99 && band.max === 99) return championCard(deps);
    // A Major MVP card is minted only by the Legend pack's 98 band.
    if (id === 'legend' && band.min === 98 && band.max === 98) return majorMvpCard(deps);
    const maxOvr = Math.min(band.max, PACK_ODDS[id].maxOvr);
    return pullBand(band.min, maxOvr, deps);
  };
  const cards = [rollCard(), rollCard(), rollCard()];
  if (forceIcon) {
    if (id === 'legend') cards[0] = pullBand(95, 96, deps);
    else if (id === 'wonderkid') cards[0] = pullBand(90, 92, deps);
    else if (id === 'prime') cards[0] = pullBand(76, 79, deps);
  }
  return cards;
};

const rollCoachDrop = (packId: PackId, ownedIds: string[], deps: RollDeps): EngineCoach | null => {
  if (deps.rng() >= COACH_PACK_DROP_RATE[packId]) return null;
  const [min, max] = COACH_PACK_RANGE[packId];
  const inBand = ELITE_COACHES.filter((coach) => coach.ovr >= min && coach.ovr <= max && !ownedIds.includes(coach.id));
  const fallback = packId === 'daily' || packId === 'starter'
    ? ELITE_COACHES.filter((coach) => coach.ovr <= max && !ownedIds.includes(coach.id))
    : ELITE_COACHES.filter((coach) => !ownedIds.includes(coach.id));
  const available = inBand.length ? inBand : fallback;
  if (!available.length) return null;
  const coach = pickCard(available, deps.rng);
  return {
    ...coach,
    instanceId: `${coach.id}-${deps.nextInstanceId()}`,
    stars: 1,
    packSource: PACK_NAMES[packId],
    pulledBy: deps.managerName || 'Manager',
    pulledAt: deps.now,
  };
};

const withOrigin = (card: EngineOwnedCard, packName: string): EngineOwnedCard => ({
  ...card,
  packSource: card.packSource || packName,
  ...(card.fallbackCard ? { fallbackCard: withOrigin(card.fallbackCard, packName) } : {}),
});

/* ------------------------------------------------------------------ */
/* Public planning API                                                 */
/* ------------------------------------------------------------------ */

export type PackProfileState = {
  coins: number;
  level?: number;
  managerXp?: number;
  season?: number;
  pity?: number;
  ownedCoachIds?: string[];
  managerName?: string;
  clubName?: string;
  dailyClaimedToday?: boolean;
  freePacks?: string[];
};

export type PackOpenRequest = {
  requestId: string;
  packId: PackId;
  quantity?: number;
  source: PackSource;
};

export type PackOpenErrorCode =
  | 'INVALID_PACK'
  | 'INVALID_QUANTITY'
  | 'INVALID_SOURCE'
  | 'INSUFFICIENT_COINS'
  | 'DAILY_ALREADY_CLAIMED'
  | 'FREE_PACK_NOT_AVAILABLE';

export type PackOpenPlan =
  | {
    ok: true;
    requestId: string;
    packId: PackId;
    quantity: number;
    source: PackSource;
    unitPrice: number;
    totalPrice: number;
    coinsBefore: number;
    coinsAfter: number;
    cards: EngineOwnedCard[];
    coaches: EngineCoach[];
    pityBefore: number;
    pity: number;
    pityHit: boolean;
    xpGain: number;
    dailyClaimAt: number;
    freePacks: string[];
    season: number;
  }
  | {
    ok: false;
    requestId: string;
    packId: string;
    error: { code: PackOpenErrorCode; message: string };
  };

const fail = (request: PackOpenRequest, code: PackOpenErrorCode, message: string): PackOpenPlan => ({
  ok: false,
  requestId: request.requestId,
  packId: request.packId,
  error: { code, message },
});

/**
 * Validates one pack request and rolls its cards and coach drops.
 * The input profile is never changed. When the request is rejected, no card
 * or coach is rolled and no balance is touched.
 */
export const planPackOpen = (
  profile: PackProfileState,
  request: PackOpenRequest,
  options: { now?: number; rng?: () => number; nextInstanceId?: () => string } = {},
): PackOpenPlan => {
  const id = request.packId;
  if (!packIds.includes(id)) return fail(request, 'INVALID_PACK', 'Unknown pack.');
  const quantity = id === 'daily' ? 1 : Number(request.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5) {
    return fail(request, 'INVALID_QUANTITY', 'Pack quantity must be between 1 and 5.');
  }
  const source = request.source;
  if (source !== 'paid' && source !== 'daily' && source !== 'reward') {
    return fail(request, 'INVALID_SOURCE', 'Unknown pack source.');
  }
  const now = options.now ?? Date.now();
  const managerXp = Number(profile.managerXp);
  const level = Number.isFinite(managerXp) && managerXp >= 0
    ? managerLevel(managerXp)
    : Math.max(1, Math.min(MANAGER_MAX_LEVEL, Math.floor(Number(profile.level) || 1)));
  const unitPrice = packUnitPrice(id, level);
  const totalPrice = unitPrice * quantity;
  const coinsBefore = Math.max(0, Math.floor(Number(profile.coins) || 0));
  let freePacks = Array.isArray(profile.freePacks) ? profile.freePacks.filter((entry): entry is string => typeof entry === 'string') : [];
  let dailyClaimAt = 0;

  if (source === 'daily') {
    if (id !== 'daily') return fail(request, 'INVALID_SOURCE', 'Only the Daily Pack is free daily.');
    if (profile.dailyClaimedToday) return fail(request, 'DAILY_ALREADY_CLAIMED', 'The daily free pack is already claimed today.');
    dailyClaimAt = now;
  } else if (source === 'reward') {
    const index = freePacks.indexOf(id);
    if (index < 0) return fail(request, 'FREE_PACK_NOT_AVAILABLE', 'No free pack of this type is waiting.');
    freePacks = [...freePacks.slice(0, index), ...freePacks.slice(index + 1)];
  } else {
    if (id === 'daily') return fail(request, 'INVALID_SOURCE', 'The Daily Pack uses the daily source.');
    if (coinsBefore < totalPrice) return fail(request, 'INSUFFICIENT_COINS', 'Not enough coins.');
  }

  const packName = PACK_NAMES[id];
  const deps: RollDeps = {
    ...defaultDeps(now, profile.managerName || 'Manager', profile.clubName || 'Club'),
    ...(options.rng ? { rng: options.rng } : {}),
    ...(options.nextInstanceId ? { nextInstanceId: options.nextInstanceId } : {}),
    now,
  };

  let pity = Math.max(0, Math.min(PACK_PITY_LIMIT, Math.floor(Number(profile.pity) || 0)));
  const pityBefore = pity;
  let pityHit = false;
  const generated: EngineOwnedCard[] = [];
  const coaches: EngineCoach[] = [];
  const ownedCoachIds = [...(profile.ownedCoachIds ?? [])];

  for (let index = 0; index < quantity; index += 1) {
    const guarantee = id !== 'daily' && id !== 'starter' && pity >= PACK_PITY_LIMIT;
    const cards = generatePack(id, guarantee, deps);
    for (const card of cards) {
      let stored = card;
      if (stored.oneOfOne) {
        // A taken 1 OF 1 falls back to an OTW 95–96 card with the same instance id.
        const fallback = pullBand(95, 96, deps);
        fallback.instanceId = stored.instanceId;
        stored = { ...stored, fallbackCard: fallback };
      }
      if (stored.majorMvp) {
        // A Major MVP card whose 5 copies are all claimed falls back to an OTW 95–96 card.
        const fallback = pullBand(95, 96, deps);
        fallback.instanceId = stored.instanceId;
        stored = { ...stored, fallbackCard: fallback };
      }
      generated.push(withOrigin(stored, packName));
    }
    const coach = rollCoachDrop(id, ownedCoachIds, deps);
    if (coach) {
      coaches.push(coach);
      ownedCoachIds.push(coach.id);
    }
    if (id !== 'daily') {
      if (guarantee) pityHit = true;
      const rolledMythic = cards.some((card) => RARITY_RANK[cardTagForCard(card).name] >= RARITY_RANK.Mythic);
      pity = rolledMythic ? 0 : Math.min(PACK_PITY_LIMIT, pity + 1);
    }
  }

  return {
    ok: true,
    requestId: request.requestId,
    packId: id,
    quantity,
    source,
    unitPrice,
    totalPrice,
    coinsBefore,
    coinsAfter: coinsBefore - (source === 'paid' ? totalPrice : 0),
    cards: generated,
    coaches,
    pityBefore,
    pity,
    pityHit,
    xpGain: PACK_XP[id] * quantity,
    dailyClaimAt,
    freePacks,
    season: Math.max(1, Math.floor(Number(profile.season) || 1)),
  };
};
