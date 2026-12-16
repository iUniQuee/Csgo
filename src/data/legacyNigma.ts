/**
 * Migration for cards saved from the retired Nigma Galaxy lineup.
 *
 * The old lineup rows (ANa, tory, Kat, twenty3, vilga) were dropped from the
 * catalog. tory, Kat and twenty3 now live on Clutchain Fe as `female-*` rows,
 * ANa is the 1 OF 1 HLTV #1 champion, and vilga is no longer in the catalog.
 * Saved owned cards, album locks and market snapshots are matched by name and
 * moved to the new catalog card while their instance, level, XP and career
 * counters stay intact.
 */
import { FEMALE_PLAYERS } from './femalePlayers';
import { cardTagFor, type CardTagName } from './cardTags';
import { championPortraitFor, hltvChampionFor, proPortraitFor, type HltvChampion } from './playerPhotos';

type CardRole = 'AWPer' | 'Entry' | 'IGL' | 'Rifler' | 'Lurker';
const roleFromEco = (role: string): CardRole => (role === 'Support' ? 'Lurker' : role) as CardRole;

export type LegacyNigmaCardBase = {
  id: string;
  name: string;
  team: string;
  country: string;
  role: CardRole;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
  tier: CardTagName;
  rarity: CardTagName;
  category: 'male' | 'female';
  portrait?: string;
  serial?: string;
  oneOfOne: boolean;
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
};

const cap = (value: number): number => Math.min(99, Math.max(1, value));

/** The catalog base of one HLTV #1 champion (shared by packs and migration). */
export const championBaseCard = (champion: HltvChampion): LegacyNigmaCardBase => {
  const ovr = champion.ovr;
  return {
    id: `hltv-number-one-${champion.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name: champion.name,
    team: champion.team,
    country: champion.country,
    role: roleFromEco(champion.role),
    ovr,
    aim: cap(ovr + 2),
    rfl: cap(ovr + 1),
    sns: cap(ovr + 1),
    clt: cap(ovr + 2),
    tier: '1 of 1',
    rarity: '1 of 1',
    category: champion.category ?? 'male',
    // Never replace an existing portrait: reuse the champion/pro portrait and
    // otherwise fall back to the card's silhouette.
    portrait: championPortraitFor(champion.name) ?? proPortraitFor(champion.name),
    serial: '1 OF 1',
    oneOfOne: true,
    champion: 'HLTV #1',
    ...(champion.realName !== undefined ? { realName: champion.realName } : {}),
    ...(champion.years !== undefined ? { hltvYears: champion.years } : {}),
    ...(champion.adr !== undefined ? { hltvAdr: champion.adr } : {}),
    ...(champion.kast !== undefined ? { hltvKast: champion.kast } : {}),
    ...(champion.majors !== undefined ? { hltvMajors: champion.majors } : {}),
    ...(champion.majorsNote !== undefined ? { hltvMajorsNote: champion.majorsNote } : {}),
    ...(champion.top20 !== undefined ? { hltvTop20: champion.top20 } : {}),
    ...(champion.mvps !== undefined ? { hltvMvps: champion.mvps } : {}),
    ...(champion.summary !== undefined ? { careerSummary: champion.summary } : {}),
  };
};

const FEMALE_BY_NAME = new Map(FEMALE_PLAYERS.map((player, index) => [player.name.trim().toLowerCase(), { player, id: `female-${index + 1}` }]));

/**
 * The new catalog card for an old Nigma Galaxy player, matched by name.
 * Returns undefined for names that are not part of the new catalog (vilga):
 * those saved cards stay exactly as they are and do not join the catalog.
 */
export const legacyNigmaCardPatch = (name: string): LegacyNigmaCardBase | undefined => {
  const key = String(name ?? '').trim().toLowerCase();
  if (!key) return undefined;
  if (key === 'ana') {
    const champion = hltvChampionFor('ANa');
    return champion ? championBaseCard(champion) : undefined;
  }
  const entry = FEMALE_BY_NAME.get(key);
  if (!entry) return undefined;
  const { player, id } = entry;
  const ovr = player.ovr;
  const tag = cardTagFor(ovr);
  return {
    id,
    name: player.name,
    team: player.team,
    country: player.country,
    role: roleFromEco(player.role),
    ovr,
    aim: player.aim,
    rfl: player.rfl,
    sns: player.sns,
    clt: player.clt,
    tier: tag.name,
    rarity: tag.name,
    category: 'female',
    portrait: proPortraitFor(player.name),
    serial: undefined,
    oneOfOne: false,
  };
};
