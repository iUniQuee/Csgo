/**
 * Real club lineups for the server-authoritative league replay.
 *
 * A human club is read from its saved `profiles` row: the active five from
 * `active_squad` + `owned_cards` (card level, MY PRO mastery and manager
 * perks included), plus the equipped head coach and team chemistry from
 * `save_data`. A bot club has no profile, so it gets a role-shaped five at its
 * published `league_standings.ovr`. Anything missing falls back to the neutral
 * 70 line, so a fixture can never fail.
 *
 * Pure: no React, DOM, storage or browser APIs. Shared by the Edge Function
 * and by the client-side radar parity tests.
 */
import { cardTagForCard } from '../data/cardTags';
import { roleSubStats } from './cardStats';
import { teamRoster } from '../../supabase/functions/_shared/ecoRosters.js';
import type { RadarDuelist } from '../radarEngine';

export const LEAGUE_ROLES = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'] as const;
export type LeagueRole = (typeof LEAGUE_ROLES)[number];

export type ReplayLineupSource = 'profile' | 'bot' | 'neutral';

/** One side's stored replay lineup: the five cards and their team bonuses. */
export type ReplaySideSnapshot = {
  source: ReplayLineupSource;
  players: RadarDuelist[];
  chemistry: number;
  coachTactical: number;
};

export type ReplayMatchup = {
  home: ReplaySideSnapshot;
  away: ReplaySideSnapshot;
};

/** The `profiles` columns the resolver reads. Every field is optional. */
export type LeagueProfileRow = {
  id?: string | null;
  active_squad?: unknown;
  owned_cards?: unknown;
  save_data?: unknown;
  perks?: unknown;
  level?: unknown;
  team_ovr?: unknown;
};

export type LeagueSideStanding = {
  clubId: string;
  userId?: string | null;
  kind?: string | null;
  ovr?: number | null;
  /** Club name from `league_standings`; bot sides read their real roster by it. */
  clubName?: string | null;
};

type CardLike = {
  instanceId?: string;
  id?: string;
  name?: string;
  team?: string;
  country?: string;
  role?: string;
  ovr?: number;
  aim?: number;
  rfl?: number;
  sns?: number;
  clt?: number;
  level?: number;
  myPro?: boolean;
  myProTraits?: unknown;
  wins?: number;
  kills?: number;
  myProClutches?: number;
  myProPicks?: number;
  oneOfOne?: boolean;
  rarity?: string;
  serial?: string;
};

type ResolvedCard = {
  name: string;
  role: LeagueRole;
  slot: LeagueRole;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
  team: string;
  country: string;
  myPro: boolean;
  oneOfOne: boolean;
  rarity: string;
  serial: string;
  level: number;
};

const CHEM_ROLE_POINTS = 24;
const CHEM_LINK_POINTS = { team: 8, country: 5, region: 2, myPro: 5 } as const;
const CHEM_REGION: Record<string, string> = {
  SK: 'Europe/CIS', UA: 'Europe/CIS', RU: 'Europe/CIS', DE: 'Europe/CIS', PL: 'Europe/CIS', RO: 'Europe/CIS', IL: 'Europe/CIS',
  LT: 'Europe/CIS', FI: 'Europe/CIS', DK: 'Europe/CIS', HU: 'Europe/CIS', EE: 'Europe/CIS', BA: 'Europe/CIS', FR: 'Europe/CIS',
  LV: 'Europe/CIS', NO: 'Europe/CIS', SE: 'Europe/CIS', TR: 'Europe/CIS', PT: 'Europe/CIS', BY: 'Europe/CIS', GB: 'Europe/CIS',
  MK: 'Europe/CIS', ES: 'Europe/CIS', CZ: 'Europe/CIS', GR: 'Europe/CIS', RS: 'Europe/CIS', XK: 'Europe/CIS',
  MN: 'Asia-Pacific', KZ: 'Asia-Pacific', AU: 'Asia-Pacific', CN: 'Asia-Pacific',
  BR: 'Americas', CA: 'Americas', US: 'Americas', AR: 'Americas', GT: 'Americas',
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const finite = (value: unknown): number | null => {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : null;
};
const asRecord = (value: unknown): Record<string, unknown> | null => (
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
);
const normalizeRole = (role: unknown, fallback: LeagueRole): LeagueRole => {
  if (role === 'Support') return 'Lurker';
  return (LEAGUE_ROLES as readonly string[]).includes(String(role)) ? role as LeagueRole : fallback;
};
const regionFor = (country: string): string => CHEM_REGION[country.trim().toUpperCase()] ?? '';

const MY_PRO_TRAIT_BONUS: Record<string, { aim: number; rfl: number; sns: number; clt: number; chem: number }> = {
  'Tactical Genius': { aim: 0, rfl: 0, sns: 0, clt: 0, chem: 5 },
  'Clutch Master': { aim: 0, rfl: 0, sns: 0, clt: 3, chem: 0 },
  'Entry Demon': { aim: 0, rfl: 3, sns: 0, clt: 0, chem: 0 },
  Deadeye: { aim: 3, rfl: 0, sns: 0, clt: 0, chem: 0 },
};
const myProTraitsFor = (card: Pick<CardLike, 'myProTraits' | 'wins' | 'kills' | 'myProClutches' | 'myProPicks'>): string[] => {
  const stored = Array.isArray(card.myProTraits) ? card.myProTraits.filter((trait): trait is string => typeof trait === 'string') : [];
  const derived: string[] = [];
  if ((finite(card.wins) ?? 0) >= 100) derived.push('Tactical Genius');
  if ((finite(card.myProClutches) ?? 0) >= 50) derived.push('Clutch Master');
  if ((finite(card.myProPicks) ?? 0) >= 250) derived.push('Entry Demon');
  if ((finite(card.kills) ?? 0) >= 500) derived.push('Deadeye');
  return [...new Set([...stored, ...derived])];
};
const myProBonuses = (traits: string[]): { aim: number; rfl: number; sns: number; clt: number; chem: number } => traits.reduce((sum, trait) => {
  const bonus = MY_PRO_TRAIT_BONUS[trait];
  if (!bonus) return sum;
  return { aim: sum.aim + bonus.aim, rfl: sum.rfl + bonus.rfl, sns: sum.sns + bonus.sns, clt: sum.clt + bonus.clt, chem: sum.chem + bonus.chem };
}, { aim: 0, rfl: 0, sns: 0, clt: 0, chem: 0 });

const perkTier = (level: number, slot: 1 | 2): 1 | 2 | 3 => slot === 1 ? (level >= 30 ? 3 : level >= 15 ? 2 : 1) : (level >= 40 ? 3 : level >= 20 ? 2 : 1);
const perkScale = (level: number, slot: 1 | 2, values: [number, number, number]): number => values[perkTier(level, slot) - 1];

const readPerks = (row: LeagueProfileRow, saveData: Record<string, unknown> | null): string[] => {
  if (Array.isArray(row.perks)) return row.perks.filter((perk): perk is string => typeof perk === 'string');
  const profile = asRecord(saveData?.profile);
  const legacy = [profile?.perk, profile?.perk2].filter((perk): perk is string => typeof perk === 'string');
  if (legacy.length) return legacy;
  return Array.isArray(saveData?.perks) ? (saveData?.perks as unknown[]).filter((perk): perk is string => typeof perk === 'string') : [];
};

const readCards = (row: LeagueProfileRow, saveData: Record<string, unknown> | null): CardLike[] => {
  const lists = [
    row.owned_cards,
    saveData?.owned,
    saveData?.ownedCards,
    saveData?.cards,
  ];
  const cards: CardLike[] = [];
  const seen = new Set<string>();
  lists.forEach((list) => {
    if (!Array.isArray(list)) return;
    list.forEach((entry) => {
      const card = asRecord(entry);
      if (!card) return;
      const typed = card as CardLike;
      const key = String(typed.instanceId ?? typed.id ?? typed.name ?? '');
      if (!key || seen.has(key)) return;
      seen.add(key);
      cards.push(typed);
    });
  });
  return cards;
};

const coachBonusesFor = (ovr: number): { chemBonus: number; tacticalBonus: number } => ovr <= 54
  ? { chemBonus: 1, tacticalBonus: 0 }
  : ovr <= 64 ? { chemBonus: 2, tacticalBonus: 0 }
    : ovr <= 79 ? { chemBonus: 3, tacticalBonus: 1 }
      : ovr <= 87 ? { chemBonus: 4, tacticalBonus: 1 }
        : { chemBonus: 5, tacticalBonus: 2 };

const readCoach = (saveData: Record<string, unknown> | null): { chemBonus: number; tacticalBonus: number } => {
  if (!saveData) return { chemBonus: 0, tacticalBonus: 0 };
  const owned = Array.isArray(saveData.ownedCoaches) ? saveData.ownedCoaches : [];
  const copies = owned.flatMap((entry) => {
    if (typeof entry === 'string') return [{ id: entry, instanceId: entry }];
    const record = asRecord(entry);
    return record ? [record] : [];
  });
  if (!copies.length) return { chemBonus: 0, tacticalBonus: 0 };
  const wanted = [saveData.coachCard, saveData.coachId, saveData.coach, saveData.activeCoach, saveData.equippedCoach]
    .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()));
  const copy = wanted.flatMap((key) => copies.filter((entry) => entry.instanceId === key || entry.id === key))[0] ?? copies[0];
  const copyId = typeof copy.instanceId === 'string' ? copy.instanceId : '';
  const id = typeof copy.id === 'string' ? copy.id : '';
  const starsMap = asRecord(saveData.coachStars ?? saveData.activeCoachStars) ?? {};
  const starsRaw = finite(starsMap[copyId]) ?? finite(starsMap[id]) ?? finite(copy.stars) ?? 1;
  const stars = clamp(Math.floor(starsRaw), 1, 5);
  const extra = stars - 1;
  const baseChem = finite(copy.chemBonus);
  const baseTact = finite(copy.tacticalBonus);
  const baseOvr = finite(copy.ovr) ?? 42;
  const fallback = coachBonusesFor(baseOvr);
  const chemBonus = (baseChem ?? fallback.chemBonus) + extra;
  const tacticalBonus = (baseTact ?? fallback.tacticalBonus) + extra;
  return { chemBonus: Math.max(0, chemBonus), tacticalBonus: Math.max(0, tacticalBonus) };
};

const chemistryLink = (a: ResolvedCard, b: ResolvedCard): number => {
  const tagA = cardTagForCard({ ovr: a.ovr, oneOfOne: a.oneOfOne, rarity: a.rarity, serial: a.serial, myPro: a.myPro });
  const tagB = cardTagForCard({ ovr: b.ovr, oneOfOne: b.oneOfOne, rarity: b.rarity, serial: b.serial, myPro: b.myPro });
  const universal = (!a.myPro && tagA.min >= 90) || (!b.myPro && tagB.min >= 90);
  const myPro = a.myPro || b.myPro;
  const team = a.team === b.team;
  const country = Boolean(a.country && a.country === b.country);
  const region = Boolean(regionFor(a.country) && regionFor(a.country) === regionFor(b.country));
  if (universal || team) return CHEM_LINK_POINTS.team;
  if (country) return CHEM_LINK_POINTS.country;
  if (region) return CHEM_LINK_POINTS.region;
  if (myPro) return CHEM_LINK_POINTS.myPro;
  return 0;
};

const calculateChemistry = (cards: ResolvedCard[], perks: string[], tactChemBonus: number, coachChemBonus: number, myProChemBonus: number): number => {
  if (!cards.length) return 0;
  let pairPoints = 0;
  cards.forEach((card, index) => {
    cards.slice(index + 1).forEach((other) => { pairPoints += chemistryLink(card, other); });
  });
  const tactical = perks.includes('Tactical Genius') ? Math.max(3, tactChemBonus) : tactChemBonus;
  const raw = (cards.length / 5) * CHEM_ROLE_POINTS + pairPoints + Math.max(0, tactical) + Math.max(0, coachChemBonus) + Math.max(0, myProChemBonus);
  return Math.min(100, Math.round(raw));
};

const resolveCard = (
  card: CardLike,
  slot: LeagueRole,
  perks: string[],
  level: number,
): ResolvedCard | null => {
  const name = typeof card.name === 'string' ? card.name.trim() : '';
  if (!name) return null;
  const role = normalizeRole(card.role, slot);
  const baseOvr = clamp(Math.round(finite(card.ovr) ?? 0), 1, 99);
  if (!(baseOvr >= 1)) return null;
  const levelBonus = card.myPro ? 0 : clamp(Math.floor(finite(card.level) ?? 1), 1, 5) - 1;
  const generated = roleSubStats(baseOvr, role, name);
  const hasStoredStats = [card.aim, card.rfl, card.sns, card.clt].some((value) => finite(value) !== null);
  const stat = (value: unknown, key: 'aim' | 'rfl' | 'sns' | 'clt'): number => {
    const raw = finite(value);
    if (raw !== null) return raw;
    return hasStoredStats ? baseOvr : generated[key];
  };
  const mastery = card.myPro ? myProBonuses(myProTraitsFor(card)) : { aim: 0, rfl: 0, sns: 0, clt: 0, chem: 0 };
  const aimPerk = perks.includes('Aim Coach') ? perkScale(level, 1, [2, 4, 6]) : 0;
  const clutchPerk = perks.includes('Clutch Master') ? perkScale(level, 2, [3, 6, 9]) : 0;
  return {
    name,
    role,
    slot,
    ovr: Math.min(99, baseOvr + levelBonus),
    aim: Math.min(99, stat(card.aim, 'aim') + levelBonus + mastery.aim + Math.max(0, aimPerk - 2)),
    rfl: Math.min(99, stat(card.rfl, 'rfl') + levelBonus + mastery.rfl),
    sns: Math.min(99, stat(card.sns, 'sns') + levelBonus + mastery.sns),
    clt: Math.min(99, stat(card.clt, 'clt') + levelBonus + mastery.clt + clutchPerk),
    team: typeof card.team === 'string' ? card.team : '',
    country: typeof card.country === 'string' ? card.country : '',
    myPro: Boolean(card.myPro),
    oneOfOne: Boolean(card.oneOfOne) || card.serial === '1 OF 1' || card.rarity === '1 of 1',
    rarity: typeof card.rarity === 'string' ? card.rarity : '',
    serial: typeof card.serial === 'string' ? card.serial : '',
    level: clamp(Math.floor(finite(card.level) ?? 1), 1, 5),
  };
};

/** Neutral 70 fallback five: used when a profile or its active five is missing. */
export const neutralReplaySide = (prefix: 'H' | 'A'): ReplaySideSnapshot => ({
  source: 'neutral',
  players: LEAGUE_ROLES.map((role, index) => ({
    name: `${prefix}${index + 1}`,
    role,
    slot: role,
    ovr: 70,
    aim: 70,
    rfl: 70,
    sns: 70,
    clt: 70,
  })),
  chemistry: 0,
  coachTactical: 0,
});

/** The role-shaped five a bot club fields at its published league OVR. */
export const botReplaySide = (ovr: number | null | undefined, prefix: 'H' | 'A', clubName?: string | null): ReplaySideSnapshot | null => {
  const value = finite(ovr);
  if (value === null || value < 40) return null;
  const rating = clamp(Math.round(value), 40, 99);
  const coachTactical = Math.min(6, Math.max(1, Math.round((rating - 50) / 8)));
  // A real club plays its real five, with the same names and stats the client
  // ecosystem derives: `teamRoster` is the exact shared copy of that maths.
  const name = typeof clubName === 'string' ? clubName.trim() : '';
  const roster = name ? teamRoster({ name, ovr: rating }) : [];
  if (roster.length === 5) {
    const slotFor = (role: string): string => role === 'Support' ? 'Lurker' : role;
    const pool = [...roster];
    const players: RadarDuelist[] = LEAGUE_ROLES.map((slot) => {
      let at = pool.findIndex((player) => slotFor(player.role) === slot);
      if (at < 0) at = 0;
      const [player] = pool.splice(at, 1);
      return { name: player.name, role: player.role, slot, ovr: player.ovr, aim: player.aim, rfl: player.rfl, sns: player.sns, clt: player.clt };
    });
    return {
      source: 'bot',
      players,
      chemistry: 60,
      coachTactical,
    };
  }
  const players: RadarDuelist[] = LEAGUE_ROLES.map((role, index) => {
    const line = roleSubStats(rating, role, `${prefix}:bot:${role}:${index}`);
    return { name: `${prefix}${index + 1}`, role, slot: role, ovr: rating, aim: line.aim, rfl: line.rfl, sns: line.sns, clt: line.clt };
  });
  return {
    source: 'bot',
    players,
    chemistry: 60,
    coachTactical,
  };
};

/** Resolves a human club's saved five + coach + chemistry into a replay lineup. */
export const profileReplaySide = (row: LeagueProfileRow, prefix: 'H' | 'A'): ReplaySideSnapshot | null => {
  const saveData = asRecord(row.save_data);
  const cards = readCards(row, saveData);
  const squad = asRecord(row.active_squad);
  const squadList = Array.isArray(row.active_squad) ? row.active_squad : null;
  if (!squad && !squadList) return null;
  const findCard = (entry: unknown): CardLike | null => {
    if (typeof entry === 'string') {
      return cards.find((card) => card.instanceId === entry) ?? cards.find((card) => card.id === entry) ?? null;
    }
    const record = asRecord(entry);
    if (!record) return null;
    const key = [record.instanceId, record.id].find((value): value is string => typeof value === 'string' && Boolean(value));
    return (key ? cards.find((card) => card.instanceId === key) ?? cards.find((card) => card.id === key) : null)
      ?? (typeof record.name === 'string' ? record as CardLike : null);
  };
  const perks = readPerks(row, saveData);
  const level = clamp(Math.floor(finite(row.level) ?? finite(asRecord(saveData?.profile)?.level) ?? finite(saveData?.level) ?? 1), 1, 100);
  const resolved: ResolvedCard[] = [];
  let myProChemBonus = 0;
  for (const slot of LEAGUE_ROLES) {
    const entry = squad ? squad[slot] : squadList ? squadList[LEAGUE_ROLES.indexOf(slot)] : undefined;
    const card = findCard(entry);
    if (!card) return null;
    const player = resolveCard(card, slot, perks, level);
    if (!player) return null;
    resolved.push(player);
    if (card.myPro && myProTraitsFor(card).includes('Tactical Genius')) myProChemBonus = 5;
  }
  const coach = readCoach(saveData);
  const tactChemBonus = perks.includes('Tactical Genius') ? perkScale(level, 1, [3, 6, 10]) : 0;
  const chemistry = calculateChemistry(resolved, perks, tactChemBonus, coach.chemBonus, myProChemBonus);
  const players: RadarDuelist[] = resolved.map((card) => ({
    name: card.name,
    role: card.role,
    slot: card.slot,
    ovr: card.ovr,
    aim: card.aim,
    rfl: card.rfl,
    sns: card.sns,
    clt: card.clt,
  }));
  // Every player keeps the neutral fallback names in the stored rounds; the
  // real names live on the matching snapshot for the live radar display.
  void prefix;
  return {
    source: 'profile',
    players,
    chemistry,
    coachTactical: coach.tacticalBonus,
  };
};

const isHumanStanding = (standing: LeagueSideStanding): boolean =>
  Boolean(standing.userId) || standing.kind === 'human' || standing.kind === 'player' || standing.clubId.startsWith('online-');

const profileUserId = (standing: LeagueSideStanding): string | null => {
  if (standing.userId) return standing.userId;
  if (standing.clubId.startsWith('online-')) return standing.clubId.slice('online-'.length) || null;
  return null;
};

/** Resolves one side: profile five when available, bot OVR five, else neutral 70. */
export const resolveReplaySide = async (
  standing: LeagueSideStanding,
  prefix: 'H' | 'A',
  getProfile?: (userId: string) => Promise<LeagueProfileRow | null>,
): Promise<ReplaySideSnapshot> => {
  if (isHumanStanding(standing)) {
    const userId = profileUserId(standing);
    if (userId && getProfile) {
      try {
        const row = await getProfile(userId);
        const side = row ? profileReplaySide(row, prefix) : null;
        if (side) return side;
      } catch {
        // A failed profile lookup must never fail the fixture.
      }
    }
    return neutralReplaySide(prefix);
  }
  return botReplaySide(standing.ovr ?? null, prefix, standing.clubName ?? null) ?? neutralReplaySide(prefix);
};

/** Resolves both sides of one fixture for `runLeagueReplay`. */
export const resolveReplayMatchup = async (
  homeStanding: LeagueSideStanding,
  awayStanding: LeagueSideStanding,
  getProfile?: (userId: string) => Promise<LeagueProfileRow | null>,
): Promise<ReplayMatchup> => {
  const [home, away] = await Promise.all([
    resolveReplaySide(homeStanding, 'H', getProfile),
    resolveReplaySide(awayStanding, 'A', getProfile),
  ]);
  return { home, away };
};
