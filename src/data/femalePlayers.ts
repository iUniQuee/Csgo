/**
 * Women's CS2 catalog pool.
 *
 * These cards join the normal pack, trade-up, starter and bot pools with the
 * same rarity-band weights as every other player. The old Nigma Galaxy lineup
 * is replaced by these rows (tory, Kat and twenty3 now sit on Clutchain Fe),
 * and O PLANO carries its new roster in the ecosystem database.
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
  { name: 'Olga', team: 'MIBR Fe', country: 'BR', role: 'Support', ovr: 92, aim: 93, rfl: 92, sns: 92, clt: 91 },
  { name: 'GaBi', team: 'MIBR Fe', country: 'BR', role: 'Rifler', ovr: 91, aim: 92, rfl: 92, sns: 90, clt: 90 },
  { name: 'yungher', team: 'MIBR Fe', country: 'BR', role: 'AWPer', ovr: 91, aim: 92, rfl: 93, sns: 90, clt: 89 },
  { name: 'poppins', team: 'MIBR Fe', country: 'BR', role: 'Rifler', ovr: 90, aim: 91, rfl: 91, sns: 89, clt: 89 },
  { name: 'Dani', team: 'MIBR Fe', country: 'BR', role: 'IGL', ovr: 90, aim: 87, rfl: 88, sns: 95, clt: 90 },
  // Shimmer
  { name: 'empathy', team: 'Shimmer', country: 'US', role: 'AWPer', ovr: 89, aim: 91, rfl: 90, sns: 87, clt: 88 },
  { name: 'alicerawr', team: 'Shimmer', country: 'US', role: 'Rifler', ovr: 89, aim: 90, rfl: 90, sns: 88, clt: 88 },
  { name: 'Stx', team: 'Shimmer', country: 'US', role: 'IGL', ovr: 88, aim: 86, rfl: 87, sns: 92, clt: 87 },
  { name: 'Juna', team: 'Shimmer', country: 'US', role: 'Support', ovr: 87, aim: 87, rfl: 88, sns: 87, clt: 86 },
  { name: 'AVA174', team: 'Shimmer', country: 'US', role: 'Rifler', ovr: 87, aim: 88, rfl: 88, sns: 86, clt: 86 },
  // Clutchain Fe
  { name: 'vicu', team: 'Clutchain Fe', country: 'PL', role: 'AWPer', ovr: 86, aim: 88, rfl: 87, sns: 84, clt: 85 },
  { name: 'zAAz', team: 'Clutchain Fe', country: 'SE', role: 'Entry', ovr: 86, aim: 88, rfl: 87, sns: 85, clt: 84 },
  { name: 'tory', team: 'Clutchain Fe', country: 'RU', role: 'IGL', ovr: 85, aim: 82, rfl: 83, sns: 91, clt: 84 },
  { name: 'twenty3', team: 'Clutchain Fe', country: 'RU', role: 'Rifler', ovr: 85, aim: 87, rfl: 86, sns: 83, clt: 84 },
  { name: 'Kat', team: 'Clutchain Fe', country: 'SK', role: 'Rifler', ovr: 84, aim: 85, rfl: 86, sns: 82, clt: 83 },
  // FlyQuest RED
  { name: 'BiBiAhn', team: 'FlyQuest RED', country: 'AU', role: 'Rifler', ovr: 84, aim: 85, rfl: 85, sns: 83, clt: 83 },
  { name: 'emy', team: 'FlyQuest RED', country: 'US', role: 'IGL', ovr: 83, aim: 81, rfl: 82, sns: 87, clt: 82 },
  { name: 'vanessa', team: 'FlyQuest RED', country: 'US', role: 'Support', ovr: 82, aim: 83, rfl: 83, sns: 82, clt: 80 },
  { name: 'Fawx', team: 'FlyQuest RED', country: 'CA', role: 'Rifler', ovr: 82, aim: 83, rfl: 83, sns: 81, clt: 81 },
  { name: 'marie', team: 'FlyQuest RED', country: 'DK', role: 'AWPer', ovr: 81, aim: 83, rfl: 82, sns: 80, clt: 79 },
  // Koi Pond
  { name: 'Minxy', team: 'Koi Pond', country: 'US', role: 'AWPer', ovr: 81, aim: 83, rfl: 82, sns: 80, clt: 79 },
  { name: 'RushX', team: 'Koi Pond', country: 'US', role: 'IGL', ovr: 80, aim: 78, rfl: 79, sns: 84, clt: 79 },
  { name: 'RAVEN0U5', team: 'Koi Pond', country: 'US', role: 'Entry', ovr: 80, aim: 82, rfl: 81, sns: 78, clt: 79 },
  { name: 'madssCS', team: 'Koi Pond', country: 'US', role: 'Rifler', ovr: 79, aim: 80, rfl: 80, sns: 78, clt: 78 },
  { name: 'ElaineKeyCS', team: 'Koi Pond', country: 'US', role: 'Support', ovr: 78, aim: 79, rfl: 79, sns: 77, clt: 77 },
  // NYX Empyre
  { name: 'PippySippy', team: 'NYX Empyre', country: 'US', role: 'Rifler', ovr: 78, aim: 79, rfl: 79, sns: 77, clt: 77 },
  { name: 'MamaAlien', team: 'NYX Empyre', country: 'US', role: 'Support', ovr: 77, aim: 77, rfl: 78, sns: 77, clt: 76 },
  { name: 'jaydee', team: 'NYX Empyre', country: 'AU', role: 'AWPer', ovr: 77, aim: 79, rfl: 78, sns: 76, clt: 75 },
  { name: 'ADK', team: 'NYX Empyre', country: 'CA', role: 'Rifler', ovr: 76, aim: 77, rfl: 77, sns: 75, clt: 75 },
  { name: 'Viv', team: 'NYX Empyre', country: 'US', role: 'Rifler', ovr: 76, aim: 82, rfl: 83, sns: 70, clt: 69 },
  // Let Her Cook
  { name: 'JennyR', team: 'Let Her Cook', country: 'ES', role: 'Rifler', ovr: 75, aim: 84, rfl: 82, sns: 68, clt: 66 },
  { name: 'spike', team: 'Let Her Cook', country: 'DE', role: 'Rifler', ovr: 75, aim: 82, rfl: 81, sns: 67, clt: 70 },
  { name: 'Joanana', team: 'Let Her Cook', country: 'BG', role: 'Rifler', ovr: 74, aim: 76, rfl: 75, sns: 72, clt: 73 },
  { name: 'xia', team: 'Let Her Cook', country: 'SK', role: 'AWPer', ovr: 73, aim: 85, rfl: 62, sns: 68, clt: 77 },
  { name: 'meli', team: 'Let Her Cook', country: 'RO', role: 'AWPer', ovr: 73, aim: 75, rfl: 74, sns: 71, clt: 72 },
];
