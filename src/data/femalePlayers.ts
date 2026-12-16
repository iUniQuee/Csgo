/**
 * Women's CS2 catalog pool.
 *
 * These cards join the normal pack, trade-up, starter and bot pools with the
 * same rarity-band weights as every other player. The old Nigma Galaxy lineup
 * is replaced by these rows (tory, Kat and twenty3 now sit on Clutchain Fe),
 * and O PLANO keeps its existing roster from the ecosystem.
 */
export type FemalePlayerSeed = {
  name: string;
  team: string;
  country: string;
  role: 'Entry' | 'AWPer' | 'IGL' | 'Rifler' | 'Support';
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
};

/** Existing ecosystem roster kept as-is and shown in the female catalog. */
export const FEMALE_TEAM_NAMES = new Set(['O PLANO']);
/** Old lineup dropped from the catalog so it cannot duplicate the new rows. */
export const REPLACED_FEMALE_TEAM_NAMES = new Set(['Nigma Galaxy']);

export const FEMALE_PLAYERS: FemalePlayerSeed[] = [
  // MIBR Fe
  { name: 'Olga', team: 'MIBR Fe', country: 'BR', role: 'Support', ovr: 77, aim: 78, rfl: 77, sns: 77, clt: 76 },
  { name: 'GaBi', team: 'MIBR Fe', country: 'BR', role: 'Rifler', ovr: 76, aim: 77, rfl: 77, sns: 75, clt: 75 },
  { name: 'yungher', team: 'MIBR Fe', country: 'BR', role: 'AWPer', ovr: 76, aim: 77, rfl: 78, sns: 75, clt: 74 },
  { name: 'poppins', team: 'MIBR Fe', country: 'BR', role: 'Rifler', ovr: 75, aim: 76, rfl: 76, sns: 74, clt: 74 },
  { name: 'Dani', team: 'MIBR Fe', country: 'BR', role: 'IGL', ovr: 74, aim: 71, rfl: 72, sns: 79, clt: 74 },
  // Shimmer
  { name: 'empathy', team: 'Shimmer', country: 'US', role: 'AWPer', ovr: 75, aim: 77, rfl: 76, sns: 73, clt: 74 },
  { name: 'alicerawr', team: 'Shimmer', country: 'US', role: 'Rifler', ovr: 74, aim: 75, rfl: 75, sns: 73, clt: 73 },
  { name: 'AVA174', team: 'Shimmer', country: 'US', role: 'Rifler', ovr: 73, aim: 74, rfl: 74, sns: 72, clt: 72 },
  { name: 'Juna', team: 'Shimmer', country: 'US', role: 'Support', ovr: 72, aim: 72, rfl: 73, sns: 72, clt: 71 },
  { name: 'Stx', team: 'Shimmer', country: 'US', role: 'IGL', ovr: 73, aim: 71, rfl: 72, sns: 77, clt: 72 },
  // Clutchain Fe
  { name: 'vicu', team: 'Clutchain Fe', country: 'PL', role: 'AWPer', ovr: 79, aim: 81, rfl: 80, sns: 77, clt: 78 },
  { name: 'tory', team: 'Clutchain Fe', country: 'RU', role: 'IGL', ovr: 78, aim: 75, rfl: 76, sns: 84, clt: 77 },
  { name: 'twenty3', team: 'Clutchain Fe', country: 'RU', role: 'Rifler', ovr: 77, aim: 79, rfl: 78, sns: 75, clt: 76 },
  { name: 'Kat', team: 'Clutchain Fe', country: 'SK', role: 'Rifler', ovr: 76, aim: 77, rfl: 78, sns: 74, clt: 75 },
  { name: 'zAAz', team: 'Clutchain Fe', country: 'SE', role: 'Entry', ovr: 78, aim: 80, rfl: 79, sns: 77, clt: 76 },
  // FlyQuest RED
  { name: 'BiBiAhn', team: 'FlyQuest RED', country: 'AU', role: 'Rifler', ovr: 74, aim: 75, rfl: 75, sns: 73, clt: 73 },
  { name: 'emy', team: 'FlyQuest RED', country: 'US', role: 'IGL', ovr: 72, aim: 70, rfl: 71, sns: 76, clt: 71 },
  { name: 'marie', team: 'FlyQuest RED', country: 'DK', role: 'AWPer', ovr: 73, aim: 75, rfl: 74, sns: 72, clt: 71 },
  { name: 'Fawx', team: 'FlyQuest RED', country: 'CA', role: 'Rifler', ovr: 72, aim: 73, rfl: 73, sns: 71, clt: 71 },
  { name: 'vanessa', team: 'FlyQuest RED', country: 'US', role: 'Support', ovr: 71, aim: 72, rfl: 72, sns: 71, clt: 70 },
  // Nixuh Fe
  { name: 'ihatejess', team: 'Nixuh Fe', country: 'ZA', role: 'Rifler', ovr: 72, aim: 74, rfl: 73, sns: 70, clt: 71 },
  { name: 'queen', team: 'Nixuh Fe', country: 'ZA', role: 'AWPer', ovr: 71, aim: 73, rfl: 72, sns: 69, clt: 70 },
  { name: 'Starlight', team: 'Nixuh Fe', country: 'ZA', role: 'Support', ovr: 70, aim: 70, rfl: 71, sns: 70, clt: 69 },
  // Koi Pond
  { name: 'Minxy', team: 'Koi Pond', country: 'US', role: 'AWPer', ovr: 72, aim: 74, rfl: 73, sns: 71, clt: 70 },
  { name: 'madss', team: 'Koi Pond', country: 'US', role: 'Rifler', ovr: 71, aim: 72, rfl: 72, sns: 70, clt: 70 },
  { name: 'RAVEN0U5', team: 'Koi Pond', country: 'US', role: 'Entry', ovr: 71, aim: 73, rfl: 72, sns: 69, clt: 70 },
  { name: 'RushX', team: 'Koi Pond', country: 'US', role: 'IGL', ovr: 70, aim: 68, rfl: 69, sns: 74, clt: 69 },
  { name: 'ElaineKey', team: 'Koi Pond', country: 'US', role: 'Support', ovr: 69, aim: 70, rfl: 70, sns: 68, clt: 68 },
  // Vesper
  { name: 'KayC', team: 'Vesper', country: 'ZA', role: 'IGL', ovr: 72, aim: 73, rfl: 73, sns: 72, clt: 70 },
  // NYX Empyre
  { name: 'PippySippy', team: 'NYX Empyre', country: 'US', role: 'Rifler', ovr: 70, aim: 71, rfl: 71, sns: 69, clt: 69 },
  { name: 'MamaAlien', team: 'NYX Empyre', country: 'US', role: 'Support', ovr: 69, aim: 69, rfl: 70, sns: 69, clt: 68 },
  { name: 'jaydee', team: 'NYX Empyre', country: 'AU', role: 'AWPer', ovr: 71, aim: 73, rfl: 72, sns: 70, clt: 69 },
  { name: 'ADK', team: 'NYX Empyre', country: 'CA', role: 'Rifler', ovr: 70, aim: 71, rfl: 71, sns: 69, clt: 69 },
  { name: 'AuroraVeee', team: 'NYX Empyre', country: 'US', role: 'IGL', ovr: 69, aim: 67, rfl: 68, sns: 73, clt: 68 },
  // Let Her Cook
  { name: 'Joanana', team: 'Let Her Cook', country: 'BG', role: 'Rifler', ovr: 73, aim: 75, rfl: 74, sns: 71, clt: 72 },
  { name: 'meli', team: 'Let Her Cook', country: 'RO', role: 'AWPer', ovr: 72, aim: 74, rfl: 73, sns: 70, clt: 71 },
  { name: 'ManeschijnX', team: 'Let Her Cook', country: 'NL', role: 'IGL', ovr: 72, aim: 69, rfl: 70, sns: 76, clt: 73 },
  { name: 'kezziwOw', team: 'Let Her Cook', country: 'HU', role: 'Support', ovr: 71, aim: 71, rfl: 72, sns: 71, clt: 70 },
  { name: 'suns1de', team: 'Let Her Cook', country: 'UA', role: 'Entry', ovr: 71, aim: 73, rfl: 72, sns: 69, clt: 70 },
];
