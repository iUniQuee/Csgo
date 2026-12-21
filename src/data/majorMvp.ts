/**
 * MAJOR MVP collection: the 25 Major champion MVP cards.
 *
 * This is a separate collectible set from the 1 OF 1 HLTV #1 champions.
 * Every card is 98 OVR, has flat 98 AIM/RFL/SNS/CLT stats, and is printed in
 * a 5-copy serial run (01/05–05/05). The cards come only from the Legend
 * pack's 0.2% 98 OVR band. All values below are the exact card data supplied
 * for the collection.
 */
import { formatSerial } from './cardTags';
import { proPortraitFor } from './playerPhotos';

export type MajorMvpRole = 'AWPER' | 'RIFLER' | 'ENTRY' | 'IGL' | 'SUPPORT';
export type MajorMvpCardRole = 'AWPer' | 'Entry' | 'IGL' | 'Rifler' | 'Lurker';
export type MajorMvpStats = { rating: string; kd: string; adr: string };

export type MajorMvpEntry = {
  id: string;
  player: string;
  team: string;
  country: string;
  role: MajorMvpRole;
  tournament: string;
  ovr: 98;
  maxSupply: 5;
  stats: { aim: 98; rfl: 98; sns: 98; clt: 98 };
  majorStats: MajorMvpStats;
};

export const MAJOR_MVP_MAX_SUPPLY = 5;

const card = (
  id: string,
  player: string,
  team: string,
  country: string,
  role: MajorMvpRole,
  tournament: string,
  rating: string,
  kd: string,
  adr: string,
): MajorMvpEntry => ({
  id,
  player,
  team,
  country,
  role,
  tournament,
  ovr: 98,
  maxSupply: 5,
  stats: { aim: 98, rfl: 98, sns: 98, clt: 98 },
  majorStats: { rating, kd, adr },
});

export const MAJOR_MVP_CARDS: readonly MajorMvpEntry[] = [
  card('mvp_singapore_2026', 'molodoy', 'FURIA', 'KZ', 'AWPER', 'Singapore 2026', '1.44', '1.58', '91.2'),
  card('mvp_cologne_2026', 'm0NESY', 'Falcons', 'RU', 'AWPER', 'Cologne 2026', '1.25', '1.49', '82.4'),
  card('mvp_budapest_2025', 'ZywOo', 'Team Vitality', 'FR', 'AWPER', 'Budapest 2025', '1.38', '1.52', '90.8'),
  card('mvp_austin_2025', 'ZywOo', 'Team Vitality', 'FR', 'AWPER', 'Austin 2025', '1.42', '1.56', '93.1'),
  card('mvp_shanghai_2024', 'donk', 'Team Spirit', 'RU', 'ENTRY', 'Shanghai 2024', '1.49', '1.64', '97.5'),
  card('mvp_copenhagen_2024', 'jL', 'Natus Vincere', 'LT', 'RIFLER', 'Copenhagen 2024', '1.22', '1.26', '84.0'),
  card('mvp_paris_2023', 'ZywOo', 'Team Vitality', 'FR', 'AWPER', 'Paris 2023', '1.39', '1.55', '91.6'),
  card('mvp_rio_2022', 'Jame', 'Outsiders', 'RU', 'IGL', 'Rio 2022', '1.30', '1.62', '79.8'),
  card('mvp_antwerp_2022', 'rain', 'FaZe Clan', 'NO', 'ENTRY', 'Antwerp 2022', '1.24', '1.25', '88.3'),
  card('mvp_stockholm_2021', 's1mple', 'Natus Vincere', 'UA', 'AWPER', 'Stockholm 2021', '1.47', '1.65', '95.2'),
  card('mvp_berlin_2019', 'device', 'Astralis', 'DK', 'AWPER', 'Berlin 2019', '1.26', '1.38', '83.5'),
  card('mvp_katowice_2019', 'Magisk', 'Astralis', 'DK', 'RIFLER', 'Katowice 2019', '1.28', '1.34', '86.1'),
  card('mvp_faceit_2018', 'device', 'Astralis', 'DK', 'AWPER', 'FACEIT 2018', '1.34', '1.48', '87.9'),
  card('mvp_eleague_2018', 'tarik', 'Cloud9', 'US', 'IGL', 'ELEAGUE 2018', '1.22', '1.24', '85.4'),
  card('mvp_krakow_2017', 'AdreN', 'Gambit', 'KZ', 'RIFLER', 'Krakow 2017', '1.26', '1.31', '86.8'),
  card('mvp_eleague_2017', 'Kjaerbye', 'Astralis', 'DK', 'ENTRY', 'ELEAGUE 2017', '1.19', '1.21', '84.2'),
  card('mvp_cologne_2016', 'coldzera', 'SK Gaming', 'BR', 'RIFLER', 'Cologne 2016', '1.37', '1.52', '89.4'),
  card('mvp_columbus_2016', 'coldzera', 'Luminosity', 'BR', 'RIFLER', 'Columbus 2016', '1.36', '1.48', '88.9'),
  card('mvp_cluj_2015', 'kennyS', 'EnVyUs', 'FR', 'AWPER', 'Cluj-Napoca 2015', '1.23', '1.35', '81.7'),
  card('mvp_cologne_2015', 'flusha', 'Fnatic', 'SE', 'RIFLER', 'Cologne 2015', '1.24', '1.33', '83.6'),
  card('mvp_katowice_2015', 'olofmeister', 'Fnatic', 'SE', 'ENTRY', 'Katowice 2015', '1.31', '1.38', '89.0'),
  card('mvp_dreamhack_2014', 'Happy', 'LDLC', 'FR', 'IGL', 'DreamHack 2014', '1.25', '1.32', '84.5'),
  card('mvp_cologne_2014', 'friberg', 'NiP', 'SE', 'ENTRY', 'Cologne 2014', '1.17', '1.18', '82.1'),
  card('mvp_katowice_2014', 'pashaBiceps', 'Virtus.pro', 'PL', 'AWPER', 'Katowice 2014', '1.38', '1.46', '91.4'),
  card('mvp_dreamhack_2013', 'JW', 'Fnatic', 'SE', 'AWPER', 'DreamHack 2013', '1.23', '1.31', '83.0'),
];

const MAJOR_MVP_BY_ID = new Map(MAJOR_MVP_CARDS.map((entry) => [entry.id, entry]));
const MAJOR_MVP_BY_NAME = new Map(MAJOR_MVP_CARDS.map((entry) => [entry.player.trim().toLowerCase(), entry]));

export const majorMvpById = (id?: string | null): MajorMvpEntry | undefined =>
  id ? MAJOR_MVP_BY_ID.get(id.trim()) : undefined;

export const isMajorMvpId = (id?: string | null): boolean => Boolean(majorMvpById(id));

export const majorMvpByName = (name?: string | null): MajorMvpEntry | undefined =>
  name ? MAJOR_MVP_BY_NAME.get(name.trim().toLowerCase()) : undefined;

/** True for a Major MVP collection card: the flag or the mvp_ card id. */
export const isMajorMvpCard = (card?: { id?: string; majorMvp?: boolean } | null): boolean =>
  Boolean(card && (card.majorMvp || isMajorMvpId(card.id)));

export const majorMvpRoleFor = (role: MajorMvpRole): MajorMvpCardRole => {
  if (role === 'AWPER') return 'AWPer';
  if (role === 'ENTRY') return 'Entry';
  if (role === 'IGL') return 'IGL';
  if (role === 'SUPPORT') return 'Lurker';
  return 'Rifler';
};

export type MajorMvpBaseCard = {
  id: string;
  name: string;
  team: string;
  country: string;
  role: MajorMvpCardRole;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
  tier: 'OTW';
  rarity: 'OTW';
  category: 'male';
  portrait?: string;
  serial?: string;
  oneOfOne: false;
  majorMvp: true;
  tournament: string;
  majorStats: MajorMvpStats;
  majorMvpRole: MajorMvpRole;
  maxSupply: number;
};

/** The card base of one Major MVP entry, shared by packs, saves and display. */
export const majorMvpBaseCard = (entry: MajorMvpEntry): MajorMvpBaseCard => ({
  id: entry.id,
  name: entry.player,
  team: entry.team,
  country: entry.country,
  role: majorMvpRoleFor(entry.role),
  ovr: entry.ovr,
  aim: entry.stats.aim,
  rfl: entry.stats.rfl,
  sns: entry.stats.sns,
  clt: entry.stats.clt,
  tier: 'OTW',
  rarity: 'OTW',
  category: 'male',
  portrait: proPortraitFor(entry.player),
  serial: undefined,
  oneOfOne: false,
  majorMvp: true,
  tournament: entry.tournament,
  majorStats: { ...entry.majorStats },
  majorMvpRole: entry.role,
  maxSupply: entry.maxSupply,
});

/** All 25 collection base cards, in data order. */
export const MAJOR_MVP_BASE_CARDS: MajorMvpBaseCard[] = MAJOR_MVP_CARDS.map(majorMvpBaseCard);

/** Keeps only a valid `01/05`–`05/05` Major MVP serial; anything else is unnumbered. */
export const normalizeMajorMvpSerial = (serial?: string | null): string | undefined => {
  const text = String(serial ?? '').trim();
  const match = /^(\d{1,2})\s*\/\s*(\d+)$/.exec(text);
  if (!match) return undefined;
  const value = Number(match[1]);
  const total = Number(match[2]);
  if (total !== MAJOR_MVP_MAX_SUPPLY || value < 1 || value > MAJOR_MVP_MAX_SUPPLY) return undefined;
  return formatSerial(value, MAJOR_MVP_MAX_SUPPLY);
};

export const majorMvpSerialNumber = (serial?: string | null): number | undefined => {
  const normalized = normalizeMajorMvpSerial(serial);
  return normalized ? Number(normalized.slice(0, 2)) : undefined;
};

/** `#1/5` for a serialized Major MVP card. */
export const majorMvpSerialShort = (serial?: string | null): string | undefined => {
  const value = majorMvpSerialNumber(serial);
  return value === undefined ? undefined : `#${value}/${MAJOR_MVP_MAX_SUPPLY}`;
};

/** `Major MVP Pack (#1/5)`; falls back to the pack name without a serial. */
export const majorMvpOriginLabel = (serial?: string | null): string => {
  const value = majorMvpSerialNumber(serial);
  return value === undefined ? 'Major MVP Pack' : `Major MVP Pack (#${value}/${MAJOR_MVP_MAX_SUPPLY})`;
};

/** A random starting serial for a fresh Major MVP pull. */
export const rollMajorMvpSerial = (roll = Math.random()): string =>
  formatSerial(Math.min(MAJOR_MVP_MAX_SUPPLY, Math.max(1, Math.floor(roll * MAJOR_MVP_MAX_SUPPLY) + 1)), MAJOR_MVP_MAX_SUPPLY);
