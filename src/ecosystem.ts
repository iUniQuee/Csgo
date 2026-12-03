import {
  chanceFromPower,
  LEAGUE_POWER_SCALE,
  lineupFromRoster,
  lineupPower,
  type PowerPlayer,
} from './utils/tacticalPower';

/**
 * 240-team CS2 ranking ecosystem: 15 divisions x 16 clubs.
 * Everything is local, deterministic and seeded — no external APIs.
 */

export type EcoRole = 'AWPer' | 'Entry' | 'IGL' | 'Rifler' | 'Support';

export type EcoPlayer = {
  name: string;
  role: EcoRole;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
};

export type EcoTeam = {
  id: string;
  name: string;
  division: number;
  ovr: number;
  played: number;
  wins: number;
  losses: number;
  roundDiff: number;
  points: number;
  form: ('W' | 'L')[];
};

export type EcoState = {
  version: number;
  day: string;
  month: string;
  teams: EcoTeam[];
};

export type OvrRange = { min: number; max: number };

export const ECO_STORAGE_KEY = 'cs2-ecosystem';
const ECO_STATE_VERSION = 7;
export const ECO_DIVISIONS = 15;
export const ECO_TEAMS_PER_DIVISION = 16;

/* ------------------------------------------------------------------ */
/* Real world database: 240 clubs x exact 5-man roster (Nov 2026)      */
/* Div 11-15 world elite, Div 6-10 silver tier, Div 1-5 bronze tier.   */
/* ------------------------------------------------------------------ */

export type WorldEntry = [name: string, role: EcoRole, ovr: number, country: string];

export const WORLD_DB: Record<string, WorldEntry[]> = {
  FURIA: [['KSCERATO', 'Support', 92, 'BR'], ['molodoy', 'AWPer', 93, 'KZ'], ['FalleN', 'IGL', 86, 'BR'], ['yuurih', 'Rifler', 87, 'BR'], ['YEKINDAR', 'Entry', 91, 'LV']],
  MOUZ: [['torzsi', 'AWPer', 90, 'HU'], ['xertioN', 'Support', 91, 'IL'], ['Spinx', 'Rifler', 92, 'IL'], ['xelex', 'Entry', 88, 'KZ'], ['PR', 'IGL', 86, 'PL']],
  'Team Vitality': [['ZywOo', 'AWPer', 96, 'FR'], ['ropz', 'Rifler', 94, 'EE'], ['flameZ', 'Entry', 93, 'IL'], ['mezii', 'IGL', 92, 'GB'], ['jL', 'Support', 87, 'LT']],
  'Team Spirit': [['donk', 'Entry', 95, 'RU'], ['sh1ro', 'AWPer', 94, 'RU'], ['zont1x', 'Rifler', 87, 'UA'], ['magixx', 'Support', 87, 'RU'], ['tN1R', 'IGL', 86, 'BY']],
  'Team Falcons': [['m0NESY', 'AWPer', 94, 'RU'], ['NiKo', 'Rifler', 90, 'BA'], ['kyousuke', 'Entry', 87, 'RU'], ['TeSeS', 'Support', 86, 'DK'], ['karrigan', 'IGL', 85, 'DK']],
  Aurora: [['XANTARES', 'Entry', 91, 'TR'], ['woxic', 'AWPer', 87, 'TR'], ['Wicadia', 'Rifler', 86, 'TR'], ['Jimpphat', 'Support', 86, 'FI'], ['kyxsan', 'IGL', 85, 'MK']],
  'G2 Esports': [['huNter-', 'IGL', 85, 'BA'], ['HeavyGod', 'Support', 86, 'IL'], ['MATYS', 'Entry', 87, 'PL'], ['NertZ', 'Rifler', 86, 'IL'], ['r1nkle', 'AWPer', 87, 'PL']],
  NAVI: [['w0nderful', 'AWPer', 87, 'UA'], ['b1t', 'Rifler', 90, 'UA'], ['iM', 'Entry', 90, 'RO'], ['makazze', 'Support', 86, 'XK'], ['Aleksib', 'IGL', 85, 'FI']],
  'The MongolZ': [['Techno', 'Entry', 87, 'MN'], ['910', 'IGL', 85, 'MN'], ['bLitz', 'Rifler', 86, 'MN'], ['cobrazera', 'AWPer', 87, 'MN'], ['nin9', 'Support', 86, 'MN']],
  'BetBoom Team': [['Magnojez', 'Entry', 87, 'RU'], ['zorte', 'AWPer', 87, 'RU'], ['S1ren', 'Rifler', 86, 'RU'], ['d1Ledez', 'Support', 86, 'RU'], ['Boombl4', 'IGL', 85, 'RU']],
  'FUT Esports': [['dem0n', 'Entry', 87, 'TR'], ['xfl0ud', 'IGL', 85, 'TR'], ['Krabeni', 'Rifler', 86, 'XK'], ['dziugss', 'Support', 86, 'LT'], ['SunPayus', 'AWPer', 87, 'ES']],
  'Team Liquid': [['NAF', 'Rifler', 85, 'CA'], ['EliGE', 'Entry', 86, 'US'], ['malbsMd', 'Support', 85, 'GT'], ['Jorko', 'AWPer', 86, 'SE'], ['JT', 'IGL', 84, 'ZA']],
  Nemiga: [['KaiR0N-', 'AWPer', 86, 'RU'], ['Xant3r', 'Rifler', 85, 'RU'], ['syph0', 'Entry', 86, 'RU'], ['khaN', 'IGL', 84, 'BY'], ['robo', 'Support', 85, 'BY']],
  PARIVISION: [['Jame', 'AWPer', 86, 'RU'], ['FL1T', 'Rifler', 85, 'RU'], ['HObbit', 'Entry', 86, 'KZ'], ['xiELO', 'Support', 85, 'RU'], ['zweih', 'IGL', 84, 'RU']],
  '1WIN': [['Ax1Le', 'Rifler', 85, 'RU'], ['nafany', 'IGL', 84, 'RU'], ['BELCHONOKK', 'Entry', 86, 'RU'], ['fame', 'AWPer', 86, 'RU'], ['ArtFr0st', 'Support', 85, 'RU']],
  Legacy: [['latto', 'AWPer', 86, 'BR'], ['dumau', 'Entry', 86, 'BR'], ['n1ssim', 'Support', 85, 'BR'], ['arT', 'IGL', 84, 'BR'], ['try', 'Rifler', 85, 'BR']],
  HEROIC: [['Brollan', 'Rifler', 85, 'SE'], ['susp', 'AWPer', 86, 'SE'], ['Chr1zN', 'IGL', 84, 'DK'], ['nilo', 'Entry', 86, 'SE'], ['MartinezSa', 'Support', 85, 'ES']],
  'FaZe Clan': [['frozen', 'Rifler', 93, 'SK'], ['Twistzz', 'Entry', 92, 'CA'], ['jcobbb', 'AWPer', 86, 'LV'], ['Neityu', 'Support', 85, 'FR'], ['JBOEN', 'IGL', 84, 'DK']],
  MIBR: [['insani', 'Entry', 85, 'BR'], ['nqz', 'AWPer', 85, 'BR'], ['LNZ', 'IGL', 83, 'BR'], ['tomaszin', 'Rifler', 84, 'BR'], ['venomzera', 'Support', 84, 'BR']],
  Astralis: [['phzy', 'AWPer', 85, 'SE'], ['siuhy', 'IGL', 83, 'PL'], ['ryu', 'Rifler', 84, 'LT'], ['Staehr', 'Support', 84, 'DK'], ['cmtry', 'Entry', 85, 'UA']],
  GamerLegion: [['REZ', 'Rifler', 84, 'SE'], ['Tauson', 'AWPer', 85, 'DK'], ['FL4MUS', 'Entry', 85, 'RU'], ['hypex', 'Support', 84, 'SK'], ['shalfey', 'IGL', 83, 'RU']],
  BIG: [['tabseN', 'IGL', 83, 'DE'], ['blameF', 'Rifler', 84, 'DK'], ['faveN', 'Entry', 85, 'DE'], ['JDC', 'AWPer', 85, 'DE'], ['gr1ks', 'Support', 84, 'RS']],
  B8: [['alex666', 'IGL', 83, 'UA'], ['npl', 'AWPer', 85, 'UA'], ['kensizor', 'Entry', 85, 'UA'], ['s1zzi', 'Rifler', 84, 'UA'], ['esenthial', 'Support', 84, 'UA']],
  TYLOO: [['JamYoung', 'Rifler', 84, 'CN'], ['Mercury', 'AWPer', 85, 'CN'], ['zhokiNg', 'IGL', 83, 'CN'], ['Moseyuh', 'Entry', 85, 'CN'], ['Zero', 'Support', 84, 'CN']],
  'Eternal Fire': [['jottAAA', 'Entry', 85, 'TR'], ['MisteM', 'AWPer', 85, 'ZA'], ['regali', 'Rifler', 84, 'RO'], ['Soulfly', 'IGL', 83, 'TR'], ['Kvem', 'Support', 84, 'UA']],
  paiN: [['biguzera', 'IGL', 83, 'BR'], ['snow', 'AWPer', 85, 'BR'], ['saffee', 'Rifler', 84, 'BR'], ['Rkzinho', 'Entry', 85, 'BR'], ['Tatu', 'Support', 84, 'BR']],
  SAW: [['story', 'AWPer', 84, 'PT'], ['MUTiRiS', 'IGL', 82, 'PT'], ['ewjerkz', 'Rifler', 83, 'PT'], ['NOPEEj', 'Entry', 84, 'PT'], ['krazy', 'Support', 83, 'PT']],
  fnatic: [['jambo', 'Rifler', 83, 'GB'], ['fEAR', 'IGL', 82, 'SE'], ['mazay', 'AWPer', 84, 'PL'], ['jackasmo', 'Entry', 84, 'PL'], ['cairne', 'Support', 83, 'GB']],
  NiP: [['stavn', 'Rifler', 83, 'DK'], ['sjuush', 'Support', 83, 'DK'], ['Krimbo', 'Entry', 84, 'DE'], ['adamb', 'IGL', 82, 'SE'], ['xKacpersky', 'AWPer', 84, 'PL']],
  Imperial: [['chelo', 'Rifler', 83, 'BR'], ['VINI', 'IGL', 82, 'BR'], ['noway', 'AWPer', 84, 'BR'], ['decenty', 'Entry', 84, 'BR'], ['saadzin', 'Support', 83, 'BR']],
  M80: [['JBa', 'IGL', 82, 'US'], ['Lake', 'AWPer', 84, 'US'], ['s1n', 'Rifler', 83, 'US'], ['slaxz-', 'Support', 83, 'DE'], ['Swisher', 'Entry', 84, 'US']],
  NRG: [['Grim', 'Rifler', 83, 'US'], ['hallzerk', 'AWPer', 84, 'NO'], ['nitr0', 'IGL', 82, 'US'], ['Jeorge', 'Entry', 84, 'US'], ['Sonic', 'Support', 83, 'US']],
  '3DMAX': [['Maka', 'IGL', 82, 'FR'], ['Lucky', 'AWPer', 84, 'FR'], ['Graviti', 'Rifler', 83, 'FR'], ['misutaaa', 'Entry', 84, 'FR'], ['Kursy', 'Support', 83, 'FR']],
  ATOX: [['MiQ', 'AWPer', 83, 'MN'], ['kabal', 'IGL', 81, 'MN'], ['dobu', 'Rifler', 82, 'MN'], ['Zesta', 'Entry', 83, 'MN'], ['AccuracyTG', 'Support', 82, 'MN']],
  'Chinggis Warriors': [['sk0R', 'Rifler', 82, 'MN'], ['cool4st', 'AWPer', 83, 'MN'], ['ROUX', 'Entry', 83, 'MN'], ['tikuak', 'IGL', 81, 'MN'], ['yAmi', 'Support', 82, 'MN']],
  'BC.Game': [['s1mple', 'AWPer', 83, 'UA'], ['Magisk', 'IGL', 81, 'DK'], ['Senzu', 'Rifler', 91, 'MN'], ['mzinho', 'Entry', 83, 'MN'], ['asap', 'Support', 82, 'SE']],
  FlyQuest: [['jks', 'IGL', 81, 'AU'], ['INS', 'Rifler', 82, 'AU'], ['aliStair', 'AWPer', 83, 'AU'], ['Vexite', 'Entry', 83, 'AU'], ['nettik', 'Support', 82, 'AU']],
  BESTIA: [['Noktse', 'AWPer', 83, 'AR'], ['zock', 'Rifler', 82, 'BR'], ['buda', 'Support', 82, 'AR'], ['cass1n', 'Entry', 83, 'AR'], ['timo', 'IGL', 81, 'BR']],
  Metizport: [['Plopski', 'Rifler', 82, 'SE'], ['stanislaw', 'IGL', 81, 'CA'], ['MaiL09', 'AWPer', 83, 'SE'], ['forsyy', 'Entry', 83, 'SE'], ['F1KU', 'Support', 82, 'PL']],
  FOKUS: [['podi', 'AWPer', 83, 'SE'], ['ztr', 'IGL', 81, 'SE'], ['Matheos', 'Rifler', 82, 'GR'], ['Banjo', 'Entry', 83, 'SE'], ['jocab', 'Support', 82, 'SE']],
  Betclic: [['ultimate', 'AWPer', 82, 'PT'], ['Prism', 'Rifler', 81, 'PT'], ['Qlocuu', 'Entry', 82, 'PL'], ['Demho', 'IGL', 80, 'PL'], ['ex1st', 'Support', 81, 'PL']],
  PRIVATE: [['1eeR', 'AWPer', 82, 'BY'], ['H4SAN4TOR', 'Rifler', 81, 'RU'], ['sh1nejezzz', 'Entry', 82, 'RU'], ['sowalio', 'IGL', 80, 'RU'], ['z1k4', 'Support', 81, 'BY']],
  'Iberian Soul': [['alex', 'AWPer', 82, 'ES'], ['dav1g', 'Rifler', 81, 'ES'], ['mopoz', 'IGL', 80, 'ES'], ['sausol', 'Entry', 82, 'ES'], ['Ag1l', 'Support', 81, 'PT']],
  'Fluxo W7M': [['nak', 'AWPer', 82, 'BR'], ['exit', 'Rifler', 81, 'BR'], ['kye', 'Entry', 82, 'BR'], ['Ltz', 'IGL', 80, 'BR'], ['zevy', 'Support', 81, 'BR']],
  Sangal: [['R4DYX', 'Rifler', 81, 'TR'], ['Joey', 'AWPer', 82, 'TR'], ['adamS', 'IGL', 80, 'TR'], ['bnox', 'Entry', 82, 'TR'], ['puuha', 'Support', 81, 'TR']],
  UNiTY: [['2high', 'AWPer', 82, 'CZ'], ['Dytor', 'Rifler', 81, 'CZ'], ['KWERTZZ', 'Entry', 82, 'CZ'], ['M1key', 'IGL', 80, 'CZ'], ['Sn0w', 'Support', 81, 'CZ']],
  Nexus: [['s0und', 'AWPer', 82, 'RO'], ['HOLY', 'Rifler', 81, 'RO'], ['shield', 'Entry', 82, 'RO'], ['fNk', 'IGL', 80, 'RO'], ['Nexius', 'Support', 81, 'RO']],
  '5star': [['rate', 'AWPer', 81, 'BR'], ['NEUZ', 'Rifler', 80, 'BR'], ['ariucle', 'Entry', 81, 'BR'], ['clouden', 'IGL', 79, 'BR'], ['hoolig4n', 'Support', 80, 'BR']],
  'Spirit Academy': [['k0gaSs', 'AWPer', 81, 'RU'], ['Kiryasoo', 'Rifler', 80, 'RU'], ['Netrix', 'Entry', 81, 'RU'], ['s1nside', 'IGL', 79, 'RU'], ['VILBy', 'Support', 80, 'RU']],
  'NAVI Junior': [['FAZERY', 'AWPer', 81, 'UA'], ['kodak', 'Rifler', 80, 'UA'], ['MahaR', 'Entry', 81, 'UA'], ['skizzyee', 'IGL', 79, 'UA'], ['yoki', 'Support', 80, 'UA']],
  'MOUZ NXT': [['ay0k', 'AWPer', 81, 'LV'], ['Nikodeon', 'IGL', 79, 'DK'], ['deeN', 'Support', 80, 'LV'], ['eSx', 'Entry', 81, 'FR'], ['mixer', 'Rifler', 80, 'CN']],
  'BIG Academy': [['Maden', 'IGL', 79, 'ME'], ['prosus', 'Entry', 81, 'DE'], ['D0nii', 'Rifler', 80, 'UA'], ['Hrdina', 'Support', 80, 'SK'], ['aZe', 'AWPer', 81, 'TM']],
  'The Huns': [['controlez', 'IGL', 79, 'MN'], ['Bart4k', 'Rifler', 80, 'MN'], ['Cozen', 'Entry', 81, 'MN'], ['bexyz', 'Support', 80, 'MN'], ['DarkMeister', 'AWPer', 81, 'MN']],
  Eruption: [['COLDavaa', 'IGL', 79, 'MN'], ['MagnumZ', 'AWPer', 81, 'MN'], ['fury5k', 'Rifler', 80, 'MN'], ['xenization', 'Entry', 81, 'MN'], ['sideffect', 'Support', 80, 'MN']],
  'IHC Esports': [['Skywalker', 'IGL', 78, 'MN'], ['rhittacrit', 'AWPer', 80, 'MN'], ['Aapestt', 'Rifler', 79, 'MN'], ['NEUZ', 'Entry', 80, 'MN'], ['QQLIGHTNING', 'Support', 79, 'MN']],
  'Lynn Vision': [['Westmelon', 'IGL', 78, 'CN'], ['z4kr', 'AWPer', 80, 'CN'], ['Starry', 'Rifler', 79, 'CN'], ['EmiliaQAQ', 'Entry', 80, 'CN'], ['C4LLM3SU3', 'Support', 79, 'CN']],
  'Rare Atom': [['3gl', 'IGL', 78, 'CN'], ['Summer', 'AWPer', 80, 'CN'], ['ChildKing', 'Rifler', 79, 'CN'], ['L1haNg', 'Entry', 80, 'CN'], ['chengking', 'Support', 79, 'CN']],
  Monte: [['sdy', 'IGL', 78, 'UA'], ['mantuu', 'AWPer', 80, 'PL'], ['CYPHER', 'Rifler', 79, 'GB'], ['br0', 'Entry', 80, 'DK'], ['st0m4k', 'Support', 79, 'UA']],
  SINNERS: [['beastik', 'IGL', 78, 'CZ'], ['MoDo', 'AWPer', 80, 'RO'], ['SHOCK', 'Rifler', 79, 'CZ'], ['stressarN', 'Entry', 80, 'MK'], ['kisserek', 'Support', 79, 'PL']],
  '9z': [['max', 'IGL', 78, 'UY'], ['history', 'AWPer', 80, 'BR'], ['dgt', 'Rifler', 79, 'UY'], ['HUASOPEEK', 'Entry', 80, 'CL'], ['luchov', 'Support', 79, 'AR']],
  'RED Canids': [['reNTU', 'IGL', 78, 'BR'], ['drop', 'AWPer', 80, 'BR'], ['dav1deuS', 'Rifler', 79, 'CL'], ['chayJESUS', 'Entry', 80, 'BR'], ['kauez', 'Support', 79, 'BR']],
  OG: [['bodyy', 'IGL', 78, 'FR'], ['spooke', 'AWPer', 80, 'SE'], ['Chucky', 'Rifler', 79, 'BE'], ['Ex3rcice', 'Entry', 80, 'FR'], ['nut nut', 'Support', 79, 'DK']],
  'Virtus.pro': [['mir', 'IGL', 77, 'RU'], ['b1st', 'AWPer', 79, 'RU'], ['Patsi', 'Rifler', 78, 'RU'], ['AquaRS', 'Entry', 79, 'RU'], ['tO0RO', 'Support', 78, 'RU']],
  Wildcard: [['nEMANHA', 'IGL', 77, 'RS'], ['fr3nd', 'AWPer', 79, 'PL'], ['cxzi', 'Rifler', 78, 'US'], ['HexT', 'Entry', 79, 'CA'], ['reck', 'Support', 78, 'US']],
  '9INE': [['raalz', 'IGL', 77, 'DK'], ['flayy', 'AWPer', 79, 'PL'], ['kraghen', 'Rifler', 78, 'DK'], ['rim3', 'Entry', 79, 'TR'], ['b1elany', 'Support', 78, 'PL']],
  HOTU: [['kade0', 'IGL', 77, 'KZ'], ['frontales', 'AWPer', 79, 'RU'], ['n0rb3r7', 'Rifler', 78, 'RU'], ['mizu', 'Entry', 79, 'RU'], ['dwushka', 'Support', 78, 'RU']],
  Luminosity: [['yxngstxr', 'IGL', 77, 'SE'], ['afro', 'AWPer', 79, 'FR'], ['Rainwaker', 'Rifler', 78, 'BG'], ['AZUWU', 'Entry', 79, 'GB'], ['lux', 'Support', 78, 'BR']],
  Galorys: [['PKL', 'IGL', 77, 'BR'], ['detr0ittJ', 'AWPer', 79, 'BR'], ['gbb', 'Rifler', 78, 'BR'], ['tomate', 'Entry', 79, 'BR'], ['DeStiNy', 'Support', 78, 'BR']],
  'DENDELE CS': [['gafolo', 'IGL', 77, 'BR'], ['maxxkor', 'AWPer', 79, 'AR'], ['koala', 'Rifler', 78, 'BR'], ['rdnzao', 'Entry', 79, 'BR'], ['doc', 'Support', 78, 'BR']],
  'Phantom Esports': [['TMB', 'IGL', 76, 'DK'], ['nicoodoz', 'AWPer', 78, 'DK'], ['Kylar', 'Rifler', 77, 'PL'], ['KEi', 'Entry', 78, 'PL'], ['Kunai', 'Support', 77, 'PL']],
  'WhiteBIT Team': [['Psycho', 'IGL', 76, 'UA'], ['s4ltovsk1yy', 'AWPer', 78, 'UA'], ['DemQQ', 'Entry', 78, 'UA'], ['Smash', 'Rifler', 77, 'UA'], ['tyr1k', 'Support', 77, 'UA']],
  Alliance: [['twist', 'IGL', 76, 'SE'], ['eraa', 'AWPer', 78, 'SE'], ['bobeksde', 'Rifler', 77, 'SE'], ['avid', 'Entry', 78, 'SE'], ['upE', 'Support', 77, 'SE']],
  'Inner Circle': [['3ippoch', 'IGL', 76, 'UA'], ['headtr1ck', 'AWPer', 78, 'UA'], ['cptkurtka023', 'Rifler', 77, 'UA'], ['zeRRoFIX', 'Entry', 78, 'UA'], ['Dawy', 'Support', 77, 'UA']],
  'Misa Esports': [['emstar', 'IGL', 76, 'TR'], ['souv', 'AWPer', 78, 'TR'], ['cyber', 'Rifler', 77, 'TR'], ['Zuedsta', 'Entry', 78, 'TR'], ['h0kz', 'Support', 77, 'TR']],
  aimclub: [['zewts', 'IGL', 76, 'RO'], ['XELLOW', 'AWPer', 78, 'RO'], ['ragga', 'Rifler', 77, 'RO'], ['mhN1', 'Entry', 78, 'RO'], ['ADRON', 'Support', 77, 'RO']],
  'WRAITH PCIFIC': [['eNs', 'IGL', 76, 'TR'], ['lugseN', 'AWPer', 78, 'TR'], ['scolleN', 'Rifler', 77, 'TR'], ['jresy', 'Entry', 78, 'TR'], ['oyesil', 'Support', 77, 'TR']],
  BOJONG: [['Villeboe', 'IGL', 75, 'FI'], ['ArtwOo', 'AWPer', 77, 'FI'], ['BlNGB0NG', 'Rifler', 76, 'FI'], ['stunt', 'Entry', 77, 'FI'], ['jkzin', 'Support', 76, 'FI']],
  'paiN Academy': [['tsug', 'IGL', 75, 'BR'], ['mello', 'AWPer', 77, 'BR'], ['HaZze', 'Rifler', 76, 'BR'], ['Fkm', 'Entry', 77, 'BR'], ['glimmz', 'Support', 76, 'BR']],
  'G2 Ares': [['SHiNE', 'IGL', 75, 'SE'], ['Junyme', 'AWPer', 77, 'DK'], ['hitori', 'Rifler', 76, 'UZ'], ['yksjupe', 'Entry', 77, 'FI'], ['TMKj', 'Support', 76, 'PT']],
  'RED Canids Academy': [['rafa', 'IGL', 75, 'BR'], ['n1cks', 'AWPer', 77, 'BR'], ['gtw', 'Rifler', 76, 'BR'], ['sanc', 'Entry', 77, 'BR'], ['FasteR', 'Support', 76, 'BR']],
};

/* Silver database: 80 real Tier-2/Tier-3 clubs, Divisions 6-10 (65-74 OVR). */
export const SILVER_DB: Record<string, WorldEntry[]> = {
  Apeks: [['jkaem', 'IGL', 72, 'NO'], ['nawwk', 'AWPer', 74, 'SE'], ['STYKO', 'Rifler', 73, 'SK'], ['kyuubii', 'Entry', 74, 'CZ'], ['sense', 'Support', 73, 'NO']],
  'Amkal Esports': [['Dosia', 'IGL', 72, 'RU'], ['flamie', 'AWPer', 74, 'RU'], ['Xoma', 'Rifler', 73, 'RU'], ['Krad', 'Entry', 74, 'RU'], ['scooby', 'Support', 73, 'RU']],
  '9 Pandas': [['glowiing', 'IGL', 72, 'RU'], ['iDISBALANCE', 'AWPer', 74, 'RU'], ['seized', 'Rifler', 73, 'RU'], ['clax', 'Entry', 74, 'RU'], ['VILBy', 'Support', 73, 'RU']],
  EYEBALLERS: [['JW', 'IGL', 72, 'SE'], ['flusha', 'AWPer', 74, 'SE'], ['Peppzor', 'Rifler', 73, 'SE'], ['Bob', 'Entry', 74, 'SE'], ['Dahl', 'Support', 73, 'SE']],
  ECSTATIC: [['Nodios', 'IGL', 72, 'DK'], ['kraghen', 'AWPer', 74, 'DK'], ['Patti', 'Rifler', 73, 'SE'], ['Queenix', 'Entry', 74, 'DK'], ['salazar', 'Support', 73, 'DK']],
  'Passion UA': [['jambo', 'Rifler', 73, 'GB'], ['fear', 'AWPer', 74, 'SE'], ['sdy', 'IGL', 72, 'UA'], ['Kvem', 'Entry', 74, 'UA'], ['pr1metapz', 'Support', 73, 'UA']],
  Betera: [['lollipop21k', 'AWPer', 73, 'BY'], ['spardaus', 'IGL', 71, 'BY'], ['hext', 'Rifler', 72, 'BY'], ['hurtfrisk', 'Entry', 73, 'SE'], ['smth', 'Support', 72, 'BY']],
  Tricked: [['sirah', 'IGL', 71, 'DK'], ['kiR', 'AWPer', 73, 'DK'], ['b0RUP', 'Rifler', 72, 'DK'], ['TMB', 'Entry', 73, 'DK'], ['HECTOz', 'Support', 72, 'DK']],
  Viperio: [['desty', 'IGL', 71, 'GB'], ['Cagey', 'AWPer', 73, 'GB'], ['jaydee', 'Rifler', 72, 'GB'], ['Skyrix', 'Entry', 73, 'GB'], ['Jachro', 'Support', 72, 'GB']],
  Endpoint: [['Surreal', 'IGL', 71, 'GB'], ['dobbo', 'AWPer', 73, 'GB'], ['Krs7N', 'Rifler', 72, 'GB'], ['GiraffX', 'Entry', 73, 'GB'], ['Ardis', 'Support', 72, 'GB']],
  'Into the Breach': [['Thomas', 'IGL', 71, 'GB'], ['rallen', 'AWPer', 73, 'PL'], ['Adam9130', 'Rifler', 72, 'GB'], ['Rhyz', 'Entry', 73, 'GB'], ['Serpha', 'Support', 72, 'GB']],
  'Zero Tenacity': [['niki1', 'IGL', 71, 'RS'], ['neaLaN', 'AWPer', 73, 'KZ'], ['c0llins', 'Rifler', 72, 'RS'], ['Kind0', 'Entry', 73, 'RS'], ['VLDN', 'Support', 72, 'RS']],
  ECLOT: [['Dytor', 'IGL', 71, 'CZ'], ['forsyy', 'AWPer', 73, 'CZ'], ['Blytz', 'Rifler', 72, 'CZ'], ['kreaz', 'Entry', 73, 'CZ'], ['nbqq', 'Support', 72, 'CZ']],
  Sampi: [['sAv1or', 'IGL', 71, 'CZ'], ['Maki', 'AWPer', 73, 'CZ'], ['Poutník', 'Rifler', 72, 'CZ'], ['ZEDKO', 'Entry', 73, 'CZ'], ['MAXX', 'Support', 72, 'CZ']],
  Enterprise: [['Jumpy', 'AWPer', 73, 'DK'], ['Bååten', 'IGL', 71, 'SE'], ['allu', 'Rifler', 72, 'FI'], ['grux', 'Entry', 73, 'SE'], ['KRS', 'Support', 72, 'SE']],
  'ALTERNATE aTTaX': [['kzy', 'IGL', 71, 'DE'], ['PerX', 'AWPer', 73, 'DE'], ['awzek', 'Rifler', 72, 'DE'], ['FreeZe', 'Entry', 73, 'DE'], ['PANIX', 'Support', 72, 'DE']],
  MASONIC: [['SkaJ', 'IGL', 71, 'NO'], ['Norskeren', 'AWPer', 73, 'NO'], ['Mikkel', 'Rifler', 72, 'DK'], ['Hugster', 'Entry', 73, 'NO'], ['beast', 'Support', 72, 'NO']],
  KOI: [['mopoz', 'IGL', 70, 'ES'], ['dav1g', 'AWPer', 72, 'ES'], ['alex', 'Rifler', 71, 'ES'], ['sausol', 'Entry', 72, 'ES'], ['Ag1l', 'Support', 71, 'PT']],
  'Case Esports': [['stadodo', 'IGL', 70, 'ES'], ['NOPEEj', 'AWPer', 72, 'PT'], ['krazy', 'Rifler', 71, 'PT'], ['ZELIN', 'Entry', 72, 'ES'], ['PALM1', 'Support', 71, 'ES']],
  'Rebels Gaming': [['Flayy', 'IGL', 70, 'ES'], ['DGL', 'AWPer', 72, 'ES'], ['kanarito', 'Rifler', 71, 'ES'], ['pau', 'Entry', 72, 'ES'], ['Vares', 'Support', 71, 'ES']],
  Bravos: [['Renato', 'IGL', 70, 'PT'], ['snapy', 'AWPer', 72, 'PT'], ['PIZITUH', 'Rifler', 71, 'PT'], ['MT', 'Entry', 72, 'PT'], ['Titin', 'Support', 71, 'PT']],
  'Rhyno Esports': [['r0mao', 'IGL', 70, 'PT'], ['zlynx', 'AWPer', 72, 'PT'], ['b1lbo', 'Rifler', 71, 'PT'], ['Frag', 'Entry', 72, 'PT'], ['M1KA', 'Support', 71, 'PT']],
  'GTZ Esports': [['XCR', 'IGL', 70, 'PT'], ['Kai', 'AWPer', 72, 'PT'], ['Mizzy', 'Rifler', 71, 'PT'], ['Slaxx', 'Entry', 72, 'PT'], ['D0m1n1k', 'Support', 71, 'PT']],
  'EC Brugge': [['Keoz', 'IGL', 70, 'BE'], ['Stev0se', 'AWPer', 72, 'BE'], ['Yuma', 'Rifler', 71, 'BE'], ['Nivera', 'Entry', 72, 'BE'], ['DockeR', 'Support', 71, 'BE']],
  'Team Secret': [['BORKUM', 'IGL', 70, 'PH'], ['DubsteP', 'AWPer', 72, 'PH'], ['Jremy', 'Rifler', 71, 'PH'], ['len', 'Entry', 72, 'PH'], ['Tel0r', 'Support', 71, 'PH']],
  Sashi: [['Fessor', 'IGL', 70, 'DK'], ['birdfromsky', 'AWPer', 72, 'DK'], ['Daffu', 'Rifler', 71, 'DK'], ['Rytter', 'Entry', 72, 'DK'], ['Lucky', 'Support', 71, 'DK']],
  'Johnny Speeds': [['isak', 'IGL', 70, 'SE'], ['Ro1f', 'AWPer', 72, 'SE'], ['Kevve', 'Rifler', 71, 'SE'], ['Viggo', 'Entry', 72, 'SE'], ['mwik', 'Support', 71, 'SE']],
  Lilmix: [['quix', 'IGL', 70, 'SE'], ['Dizzy', 'AWPer', 72, 'SE'], ['Hampus', 'Rifler', 71, 'SE'], ['Limp', 'Entry', 72, 'SE'], ['Zink', 'Support', 71, 'SE']],
  Insilio: [['FpS', 'IGL', 70, 'RU'], ['S0N1C', 'AWPer', 72, 'RU'], ['cronuss', 'Rifler', 71, 'RU'], ['sugaR', 'Entry', 72, 'RU'], ['fostar', 'Support', 71, 'RU']],
  CYBERSHOKE: [['fen2k', 'IGL', 69, 'RU'], ['Mokujin', 'AWPer', 71, 'RU'], ['SENSEi', 'Rifler', 70, 'RU'], ['Porya', 'Entry', 71, 'RU'], ['lov1kus', 'Support', 70, 'RU']],
  RUBY: [['Kaide', 'IGL', 69, 'RU'], ['Sange', 'AWPer', 71, 'RU'], ['r0nd', 'Rifler', 70, 'RU'], ['Nitro', 'Entry', 71, 'RU'], ['fenvicious', 'Support', 70, 'RU']],
  ARCRED: [['Sergiz', 'IGL', 69, 'RU'], ['cbf', 'AWPer', 71, 'RU'], ['Kirill', 'Rifler', 70, 'RU'], ['spirit', 'Entry', 71, 'RU'], ['mds', 'Support', 70, 'RU']],
  500: [['Calyx', 'IGL', 69, 'TR'], ['imoRR', 'AWPer', 71, 'TR'], ['Mertowsky', 'Rifler', 70, 'TR'], ['B1N', 'Entry', 71, 'TR'], ['Grus', 'Support', 70, 'TR']],
  'S2G Esports': [['D3m4', 'IGL', 69, 'TR'], ['M1sta', 'AWPer', 71, 'TR'], ['beyaz', 'Rifler', 70, 'TR'], ['T.c', 'Entry', 71, 'TR'], ['Kaan', 'Support', 70, 'TR']],
  'EZ Esports': [['zok', 'IGL', 69, 'TR'], ['Aykut', 'AWPer', 71, 'TR'], ['Mert', 'Rifler', 70, 'TR'], ['Ege', 'Entry', 71, 'TR'], ['Bora', 'Support', 70, 'TR']],
  'Istanbul Wildcats': [['Ruin', 'IGL', 69, 'TR'], ['Ataraxia', 'AWPer', 71, 'TR'], ['Cyrix', 'Rifler', 70, 'TR'], ['B4rbaros', 'Entry', 71, 'TR'], ['Zeyd', 'Support', 70, 'TR']],
  'HAVU Gaming': [['xseveN', 'IGL', 69, 'FI'], ['sLowi', 'AWPer', 71, 'FI'], ['Aerial', 'Rifler', 70, 'FI'], ['ZOREE', 'Entry', 71, 'FI'], ['p4nu', 'Support', 70, 'FI']],
  'JANO Esports': [['juho', 'IGL', 69, 'FI'], ['Sasu', 'AWPer', 71, 'FI'], ['Eemeli', 'Rifler', 70, 'FI'], ['Lauri', 'Entry', 71, 'FI'], ['Ville', 'Support', 70, 'FI']],
  Wolsung: [['KrizzeN', 'IGL', 69, 'PL'], ['Furlan', 'AWPer', 71, 'PL'], ['Szpero', 'Rifler', 70, 'PL'], ['mhL', 'Entry', 71, 'PL'], ['Stark', 'Support', 70, 'PL']],
  'los kogutos': [['darchevile', 'IGL', 69, 'PL'], ['Kamo', 'AWPer', 71, 'PL'], ['Bogdan', 'Rifler', 70, 'PL'], ['Michał', 'Entry', 71, 'PL'], ['Adam', 'Support', 70, 'PL']],
  Illuminar: [['TOAO', 'IGL', 68, 'PL'], ['EXUS', 'AWPer', 70, 'PL'], ['zaNNN', 'Rifler', 69, 'PL'], ['bEN', 'Entry', 70, 'PL'], ['Piotr', 'Support', 69, 'PL']],
  Permitta: [['dycha', 'IGL', 68, 'PL'], ['Goofy', 'AWPer', 70, 'PL'], ['Sobol', 'Rifler', 69, 'PL'], ['snatchie', 'Entry', 70, 'PL'], ['jedqr', 'Support', 69, 'PL']],
  forZe: [['Jerry', 'IGL', 68, 'RU'], ['xsepower', 'AWPer', 70, 'RU'], ['gokushima', 'Rifler', 69, 'RU'], ['Fierce', 'Entry', 70, 'RU'], ['Norwi', 'Support', 69, 'RU']],
  K23: [['X1LE', 'IGL', 68, 'KZ'], ['Hockey', 'AWPer', 70, 'KZ'], ['dvr', 'Rifler', 69, 'KZ'], ['Winsley', 'Entry', 70, 'KZ'], ['keemz', 'Support', 69, 'KZ']],
  Bebop: [['AiyvaN', 'IGL', 68, 'RU'], ['fer', 'AWPer', 70, 'KZ'], ['AdreN', 'Rifler', 69, 'KZ'], ['mou', 'Entry', 70, 'KZ'], ['fitch', 'Support', 69, 'KZ']],
  M1X: [['Vad1k', 'IGL', 68, 'RU'], ['Krad', 'AWPer', 70, 'RU'], ['Ryujin', 'Rifler', 69, 'RU'], ['S0tF1k', 'Entry', 70, 'RU'], ['Lamp', 'Support', 69, 'RU']],
  KOVA: [['zehm', 'IGL', 68, 'FI'], ['Twix', 'AWPer', 70, 'FI'], ['Osku', 'Rifler', 69, 'FI'], ['Jere', 'Entry', 70, 'FI'], ['Aleksi', 'Support', 69, 'FI']],
  'Hype Gaming': [['Neo', 'IGL', 68, 'LT'], ['Nyk', 'AWPer', 70, 'LT'], ['Klaud', 'Rifler', 69, 'LT'], ['Marius', 'Entry', 70, 'LT'], ['Tomas', 'Support', 69, 'LT']],
  'Wicked Gaming': [['malta', 'IGL', 68, 'AU'], ['tucks', 'AWPer', 70, 'AU'], ['Hatz', 'Rifler', 69, 'AU'], ['Noobster', 'Entry', 70, 'AU'], ['JDubs', 'Support', 69, 'AU']],
  'Reason Gaming': [['olofmeister', 'IGL', 68, 'SE'], ['GeT_RiGhT', 'AWPer', 70, 'SE'], ['Xizt', 'Rifler', 69, 'SE'], ['pita', 'Entry', 70, 'SE'], ['Delpan', 'Support', 69, 'SE']],
  Noble: [['Brehze', 'IGL', 68, 'US'], ['CeRq', 'AWPer', 70, 'BG'], ['FaNg', 'Rifler', 69, 'CA'], ['Stewie2K', 'Entry', 70, 'US'], ['autimatic', 'Support', 69, 'US']],
  Dignitas: [['f0rest', 'IGL', 67, 'SE'], ['Saggertron', 'AWPer', 69, 'SE'], ['draken', 'Rifler', 68, 'SE'], ['RUSH', 'Entry', 69, 'US'], ['friberg', 'Support', 68, 'SE']],
  Rogue: [['SicK', 'IGL', 67, 'US'], ['vice', 'AWPer', 69, 'US'], ['Hiko', 'Rifler', 68, 'US'], ['n0thing', 'Entry', 69, 'US'], ['steel', 'Support', 68, 'CA']],
  Sprout: [['Spinx', 'IGL', 67, 'IL'], ['syrsoN', 'AWPer', 69, 'DE'], ['kressy', 'Rifler', 68, 'DE'], ['sL1m3', 'Entry', 69, 'DE'], ['denis', 'Support', 68, 'DE']],
  PACT: [['Snax', 'IGL', 67, 'PL'], ['morelz', 'AWPer', 69, 'PL'], ['SZPERO', 'Rifler', 68, 'PL'], ['byali', 'Entry', 69, 'PL'], ['kamil', 'Support', 68, 'PL']],
  eSuba: [['NEO', 'IGL', 67, 'SK'], ['GuardiaN', 'AWPer', 69, 'SK'], ['Zero', 'Rifler', 68, 'SK'], ['kap1', 'Entry', 69, 'SK'], ['barb1', 'Support', 68, 'SK']],
  Partizan: [['LETN1', 'IGL', 67, 'RS'], ['DJOXiC', 'AWPer', 69, 'RS'], ['emi', 'Rifler', 68, 'RS'], ['Katalic', 'Entry', 69, 'RS'], ['Nexy', 'Support', 68, 'RS']],
  'Dynamo Eclot': [['WorldEdit', 'IGL', 67, 'RU'], ['jR', 'AWPer', 69, 'RU'], ['hooch', 'Rifler', 68, 'RU'], ['waterfaLLZ', 'Entry', 69, 'RU'], ['Kvik', 'Support', 68, 'RU']],
  Fraternitas: [['pashaBiceps', 'IGL', 67, 'PL'], ['Loord', 'AWPer', 69, 'PL'], ['kuben', 'Rifler', 68, 'PL'], ['innocent', 'Entry', 69, 'PL'], ['TaZ', 'Support', 68, 'PL']],
  'Budapest Five': [['koloRR', 'IGL', 67, 'HU'], ['flasi', 'AWPer', 69, 'HU'], ['tibor', 'Rifler', 68, 'HU'], ['gabor', 'Entry', 69, 'HU'], ['zsolt', 'Support', 68, 'HU']],
  'Team BLVK': [['frozen', 'IGL', 67, 'SK'], ['Twistzz', 'AWPer', 69, 'CA'], ['ropz', 'Rifler', 68, 'EE'], ['broky', 'Entry', 69, 'LV'], ['karrigan', 'Support', 68, 'DK']],
  TeamSolid: [['yekindar', 'IGL', 67, 'LV'], ['broky', 'AWPer', 69, 'LV'], ['Jame', 'Rifler', 68, 'RU'], ['electroNic', 'Entry', 69, 'RU'], ['Perfecto', 'Support', 68, 'RU']],
  Nordavind: [['Bymas', 'IGL', 67, 'LT'], ['EspiranTo', 'AWPer', 69, 'LT'], ['Jugi', 'Rifler', 68, 'FI'], ['suNny', 'Entry', 69, 'FI'], ['zehn', 'Support', 68, 'FI']],
  Heimo: [['Riku', 'IGL', 66, 'FI'], ['Sakke', 'AWPer', 68, 'FI'], ['Jonne', 'Rifler', 67, 'FI'], ['Mika', 'Entry', 68, 'FI'], ['Tomi', 'Support', 67, 'FI']],
  GODSENT: [['pronax', 'IGL', 66, 'SE'], ['flusha', 'AWPer', 68, 'SE'], ['JW', 'Rifler', 67, 'SE'], ['KRIMZ', 'Entry', 68, 'SE'], ['Lekr0', 'Support', 67, 'SE']],
  ENCE: [['Snappi', 'IGL', 66, 'DK'], ['sAw', 'AWPer', 68, 'FI'], ['doto', 'Rifler', 67, 'FI'], ['xseveN', 'Entry', 68, 'FI'], ['Aerial', 'Support', 67, 'FI']],
  Cloud9: [['interz', 'IGL', 66, 'RU'], ['sh1ro', 'AWPer', 68, 'RU'], ['Ax1Le', 'Rifler', 67, 'RU'], ['HObbit', 'Entry', 68, 'KZ'], ['nafany', 'Support', 67, 'RU']],
  Complexity: [['JT', 'IGL', 66, 'ZA'], ['hallzerk', 'AWPer', 68, 'NO'], ['EliGE', 'Rifler', 67, 'US'], ['floppy', 'Entry', 68, 'US'], ['Grim', 'Support', 67, 'US']],
  '100 Thieves': [['Liazz', 'IGL', 66, 'AU'], ['azr', 'AWPer', 68, 'AU'], ['USTILO', 'Rifler', 67, 'AU'], ['Gratisfaction', 'Entry', 68, 'NZ'], ['Rickeh', 'Support', 67, 'AU']],
  TeamOne: [['malbsMd', 'IGL', 66, 'GT'], ['pesadelo', 'AWPer', 68, 'BR'], ['b4rtiN', 'Rifler', 67, 'BR'], ['trk', 'Entry', 68, 'BR'], ['Leomonster', 'Support', 67, 'BR']],
  Isurus: [['meyern', 'IGL', 66, 'AR'], ['1962', 'AWPer', 68, 'AR'], ['Reversive', 'Rifler', 67, 'AR'], ['deco', 'Entry', 68, 'AR'], ['Noktse', 'Support', 67, 'AR']],
  ODDIK: [['coldzera', 'IGL', 66, 'BR'], ['pancc', 'AWPer', 68, 'BR'], ['WOOD7', 'Rifler', 67, 'BR'], ['Tuurtle', 'Entry', 68, 'BR'], ['matios', 'Support', 67, 'BR']],
  'W7M Esports': [['felps', 'IGL', 66, 'BR'], ['HEN1', 'AWPer', 68, 'BR'], ['LUCAS1', 'Rifler', 67, 'BR'], ['kNgV-', 'Entry', 68, 'BR'], ['bit', 'Support', 67, 'BR']],
  'B4 Esports': [['nyezin', 'IGL', 66, 'BR'], ['togs', 'AWPer', 68, 'BR'], ['luq', 'Rifler', 67, 'BR'], ['iss', 'Entry', 68, 'BR'], ['dam', 'Support', 67, 'BR']],
  'MEIA NOITE': [['abr', 'IGL', 65, 'BR'], ['bsd', 'AWPer', 67, 'BR'], ['JOTA', 'Rifler', 66, 'BR'], ['Jerr1', 'Entry', 67, 'BR'], ['fREQ', 'Support', 66, 'BR']],
  Voca: [['nosraC', 'IGL', 65, 'US'], ['junior', 'AWPer', 67, 'US'], ['MarKE', 'Rifler', 66, 'MX'], ['dare', 'Entry', 67, 'US'], ['snav', 'Support', 66, 'US']],
  SportsBetExpert: [['consti', 'IGL', 65, 'US'], ['Infinite', 'AWPer', 67, 'US'], ['motm', 'Rifler', 66, 'US'], ['shane', 'Entry', 67, 'US'], ['Peeping', 'Support', 66, 'US']],
  regain: [['sasha', 'IGL', 65, 'US'], ['grape', 'AWPer', 67, 'US'], ['Zucar', 'Rifler', 66, 'US'], ['z0mb1e', 'Entry', 67, 'US'], ['fuzenko', 'Support', 66, 'UA']],
  'Wanted Goons': [['LUKE4k', 'IGL', 65, 'US'], ['febreeze', 'AWPer', 67, 'US'], ['killerPandas', 'Rifler', 66, 'US'], ['hibui', 'Entry', 67, 'US'], ['chante', 'Support', 66, 'US']],
  JiJieHao: [['sinnopsyy', 'IGL', 65, 'XK'], ['m1N1', 'AWPer', 67, 'LB'], ['Bibu', 'Rifler', 66, 'IQ'], ['0SAMAS', 'Entry', 67, 'PS'], ['CacaNito', 'Support', 66, 'MK']],
};

/* Bronze database: 80 real academy/Tier-3/regional clubs, Divisions 1-5 (55-68 OVR). */
export const BRONZE_DB: Record<string, WorldEntry[]> = {
  'The MongolZ Academy': [['nuka', 'AWPer', 68, 'MN'], ['Temka', 'IGL', 66, 'MN'], ['Haku', 'Rifler', 67, 'MN'], ['Zorigt', 'Entry', 68, 'MN'], ['Azbayar', 'Support', 67, 'MN']],
  'FURIA Academy': [['Lucca', 'IGL', 66, 'BR'], ['Nykz', 'AWPer', 68, 'BR'], ['zmb', 'Rifler', 67, 'BR'], ['ksloks', 'Entry', 68, 'BR'], ['brnz4n', 'Support', 67, 'BR']],
  'MIBR Academy': [['card', 'IGL', 66, 'BR'], ['fozil', 'AWPer', 68, 'BR'], ['Trash', 'Rifler', 67, 'BR'], ['vina', 'Entry', 68, 'BR'], ['dnz', 'Support', 67, 'BR']],
  'Imperial Academy': [['f4st', 'IGL', 66, 'BR'], ['nekiz', 'AWPer', 68, 'BR'], ['tata', 'Rifler', 67, 'BR'], ['bruninho', 'Entry', 68, 'BR'], ['kzn', 'Support', 67, 'BR']],
  'Sharks Academy': [['vulp', 'IGL', 65, 'BR'], ['zockz', 'AWPer', 67, 'BR'], ['tatin', 'Rifler', 66, 'BR'], ['snowz', 'Entry', 67, 'BR'], ['ph1', 'Support', 66, 'BR']],
  'Astralis Talent': [['Altekz', 'IGL', 65, 'DK'], ['Zyphon', 'AWPer', 67, 'DK'], ['MistR', 'Rifler', 66, 'DK'], ['Anlelele', 'Entry', 67, 'DK'], ['k0nfig', 'Support', 66, 'DK']],
  'fnatic Rising': [['Peppzor', 'IGL', 65, 'SE'], ['fnx', 'AWPer', 67, 'BR'], ['TACO', 'Rifler', 66, 'BR'], ['boltz', 'Entry', 67, 'BR'], ['zews', 'Support', 66, 'BR']],
  'Young Ninjas': [['BluePho3nix', 'IGL', 65, 'SE'], ['znajder', 'AWPer', 67, 'SE'], ['susp', 'Rifler', 66, 'SE'], ['nilo', 'Entry', 67, 'SE'], ['Chr1zN', 'Support', 66, 'DK']],
  'Vitality Academy': [['Kursy', 'IGL', 65, 'FR'], ['misutaaa', 'AWPer', 67, 'FR'], ['Graviti', 'Rifler', 66, 'FR'], ['Lucky', 'Entry', 67, 'FR'], ['Maka', 'Support', 66, 'FR']],
  'ENCE Academy': [['Juhob', 'IGL', 65, 'FI'], ['Twista', 'AWPer', 67, 'FI'], ['SlaavaR', 'Rifler', 66, 'FI'], ['sergej', 'Entry', 67, 'FI'], ['p4nu', 'Support', 66, 'FI']],
  'HEROIC Academy': [['susp', 'IGL', 65, 'SE'], ['nilo', 'AWPer', 67, 'SE'], ['Chr1zN', 'Rifler', 66, 'DK'], ['Brollan', 'Entry', 67, 'SE'], ['MartinezSa', 'Support', 66, 'ES']],
  'Complexity Academy': [['tarik', 'IGL', 64, 'US'], ['ShahZaM', 'AWPer', 66, 'US'], ['daps', 'Rifler', 65, 'US'], ['Jeorge', 'Entry', 66, 'US'], ['Sonic', 'Support', 65, 'ZA']],
  'TYLOO Academy': [['somebody', 'IGL', 64, 'CN'], ['DD', 'AWPer', 66, 'CN'], ['Mo', 'Rifler', 65, 'CN'], ['Savage', 'Entry', 66, 'CN'], ['qz', 'Support', 65, 'CN']],
  'Eternal Fire Academy': [['jottAAA', 'IGL', 64, 'TR'], ['MisteM', 'AWPer', 66, 'ZA'], ['shz', 'Rifler', 65, 'BR'], ['Soulfly', 'Entry', 66, 'TR'], ['Kvem', 'Support', 65, 'UA']],
  'Aurora Academy': [['XANTARES', 'IGL', 64, 'TR'], ['woxic', 'AWPer', 66, 'TR'], ['Wicadia', 'Rifler', 65, 'TR'], ['Jimpphat', 'Entry', 66, 'FI'], ['kyxsan', 'Support', 65, 'MK']],
  'BetBoom Academy': [['Magnojez', 'IGL', 64, 'RU'], ['zorte', 'AWPer', 66, 'RU'], ['S1ren', 'Rifler', 65, 'RU'], ['d1Ledez', 'Entry', 66, 'RU'], ['Boombl4', 'Support', 65, 'RU']],
  '9z Academy': [['max', 'IGL', 64, 'UY'], ['history', 'AWPer', 66, 'BR'], ['dgt', 'Rifler', 65, 'UY'], ['HUASOPEEK', 'Entry', 66, 'CL'], ['luchov', 'Support', 65, 'AR']],
  'Fluxo Academy': [['exit', 'IGL', 64, 'BR'], ['kye', 'AWPer', 66, 'BR'], ['Ltz', 'Rifler', 65, 'BR'], ['zevy', 'Entry', 66, 'BR'], ['nak', 'Support', 65, 'BR']],
  'Monte Gen': [['sdy', 'IGL', 63, 'UA'], ['mantuu', 'AWPer', 65, 'PL'], ['CYPHER', 'Rifler', 64, 'GB'], ['br0', 'Entry', 65, 'DK'], ['st0m4k', 'Support', 64, 'UA']],
  'SINNERS Academy': [['beastik', 'IGL', 63, 'CZ'], ['MoDo', 'AWPer', 65, 'RO'], ['SHOCK', 'Rifler', 64, 'CZ'], ['stressarN', 'Entry', 65, 'MK'], ['kisserek', 'Support', 64, 'PL']],
  '9INE Academy': [['raalz', 'IGL', 63, 'DK'], ['flayy', 'AWPer', 65, 'PL'], ['kraghen', 'Rifler', 64, 'DK'], ['rim3', 'Entry', 65, 'TR'], ['b1elany', 'Support', 64, 'PL']],
  'GamerLegion Academy': [['REZ', 'IGL', 63, 'SE'], ['Tauson', 'AWPer', 65, 'DK'], ['FL4MUS', 'Rifler', 64, 'RU'], ['hypex', 'Entry', 65, 'SK'], ['shalfey', 'Support', 64, 'RU']],
  'Cloud9 Academy': [['interz', 'IGL', 63, 'RU'], ['sh1ro', 'AWPer', 65, 'RU'], ['Ax1Le', 'Rifler', 64, 'RU'], ['HObbit', 'Entry', 65, 'KZ'], ['nafany', 'Support', 64, 'RU']],
  'Nigma Galaxy': [['SicK', 'IGL', 63, 'US'], ['vice', 'AWPer', 65, 'US'], ['Hiko', 'Rifler', 64, 'US'], ['n0thing', 'Entry', 65, 'US'], ['steel', 'Support', 64, 'CA']],
  'VP.Prodigy': [['mir', 'IGL', 63, 'RU'], ['b1st', 'AWPer', 65, 'RU'], ['Patsi', 'Rifler', 64, 'RU'], ['AquaRS', 'Entry', 65, 'RU'], ['tO0RO', 'Support', 64, 'RU']],
  'Aurora Young Blud': [['XANTARES', 'IGL', 63, 'TR'], ['woxic', 'AWPer', 65, 'TR'], ['Wicadia', 'Rifler', 64, 'TR'], ['Jimpphat', 'Entry', 65, 'FI'], ['kyxsan', 'Support', 64, 'MK']],
  'Just Swing': [['gas', 'IGL', 62, 'CN'], ['Daniel', 'AWPer', 64, 'CN'], ['Purely', 'Rifler', 63, 'CN'], ['Sat0r1', 'Entry', 64, 'CN'], ['skrr', 'Support', 63, 'CN']],
  'BORING PLAYERS': [['D1zzyg', 'IGL', 62, 'CN'], ['Jun7', 'AWPer', 64, 'CN'], ['zdr', 'Rifler', 63, 'CN'], ['0z', 'Entry', 64, 'CN'], ['4ever', 'Support', 63, 'CN']],
  XDM: [['rubeN', 'IGL', 62, 'CN'], ['r1verLaKe', 'AWPer', 64, 'CN'], ['Shad0w', 'Rifler', 63, 'CN'], ['Kungao', 'Entry', 64, 'CN'], ['darkk', 'Support', 63, 'CN']],
  ScarX: [['X1RON', 'IGL', 62, 'IR'], ['Dant1k', 'AWPer', 64, 'IR'], ['kRYPt0N', 'Rifler', 63, 'IR'], ['mRmN', 'Entry', 64, 'IR'], ['Dili', 'Support', 63, 'IR']],
  'Alter Ego': [['PokemoN', 'IGL', 62, 'PK'], ['adeX', 'AWPer', 64, 'RO'], ['shadiy', 'Rifler', 63, 'LV'], ['Bloody', 'Entry', 64, 'PK'], ['laxiee', 'Support', 63, 'MN']],
  Rooster: [['rekonz', 'IGL', 62, 'AU'], ['chelleos', 'AWPer', 64, 'NZ'], ['SkulL', 'Rifler', 63, 'AU'], ['ADK', 'Entry', 64, 'AU'], ['foggers', 'Support', 63, 'AU']],
  KZG: [['Kras', 'IGL', 62, 'AU'], ['Crunchy', 'AWPer', 64, 'AU'], ['Mechanical', 'Rifler', 63, 'AU'], ['N1ghtraid', 'Entry', 64, 'VN'], ['Mingovi', 'Support', 63, 'VN']],
  SemperFi: [['SaVage', 'IGL', 61, 'AU'], ['7Kick', 'AWPer', 63, 'RO'], ['74LOR', 'Rifler', 62, 'AU'], ['Noobster', 'Entry', 63, 'AU'], ['miwo', 'Support', 62, 'ME']],
  'Ground Zero': [['apocdud', 'IGL', 61, 'AU'], ['hazr', 'AWPer', 63, 'AU'], ['sliimey', 'Rifler', 62, 'AU'], ['Omichella', 'Entry', 63, 'AU'], ['vision', 'Support', 62, 'AU']],
  Abyssal: [['dangeR', 'IGL', 61, 'AU'], ['zune', 'AWPer', 63, 'AU'], ['Forleks', 'Rifler', 62, 'AU'], ['vinhy', 'Entry', 63, 'AU'], ['blood', 'Support', 62, 'AU']],
  Villainous: [['DYLAN', 'IGL', 61, 'CA'], ['Sunk', 'AWPer', 63, 'US'], ['bright', 'Rifler', 62, 'US'], ['Burglar', 'Entry', 63, 'CA'], ['Jolts', 'Support', 62, 'US']],
  Marsborne: [['freshie', 'IGL', 61, 'CA'], ['nicx', 'AWPer', 63, 'US'], ['Grizz', 'Rifler', 62, 'US'], ['WUMBO', 'Entry', 63, 'US'], ['ogwizard', 'Support', 62, 'US']],
  'Chicken Coop': [['Crisp', 'IGL', 61, 'US'], ['Drop', 'AWPer', 63, 'CA'], ['Jared', 'Rifler', 62, 'US'], ['Wolffe', 'Entry', 63, 'US'], ['stesso', 'Support', 62, 'DK']],
  'Beyond Limits': [['doltn', 'IGL', 61, 'US'], ['Beastman', 'AWPer', 63, 'US'], ['flixxy', 'Rifler', 62, 'US'], ['Pr0mise', 'Entry', 63, 'US'], ['denz', 'Support', 62, 'CA']],
  'Nouns Esports': [['nosraC', 'IGL', 60, 'US'], ['junior', 'AWPer', 62, 'US'], ['MarKE', 'Rifler', 61, 'MX'], ['dare', 'Entry', 62, 'US'], ['snav', 'Support', 61, 'US']],
  'Party Astronauts': [['consti', 'IGL', 60, 'US'], ['Infinite', 'AWPer', 62, 'US'], ['motm', 'Rifler', 61, 'US'], ['shane', 'Entry', 62, 'US'], ['Peeping', 'Support', 61, 'US']],
  BOSS: [['autimatic', 'IGL', 60, 'US'], ['CeRq', 'AWPer', 62, 'BG'], ['Brehze', 'Rifler', 61, 'US'], ['Stewie2K', 'Entry', 62, 'US'], ['FaNg', 'Support', 61, 'CA']],
  'Take Flyte': [['sasha', 'IGL', 60, 'US'], ['grape', 'AWPer', 62, 'US'], ['Zucar', 'Rifler', 61, 'US'], ['z0mb1e', 'Entry', 62, 'US'], ['fuzenko', 'Support', 61, 'UA']],
  MIGHT: [['LUKE4k', 'IGL', 60, 'US'], ['febreeze', 'AWPer', 62, 'US'], ['killerPandas', 'Rifler', 61, 'US'], ['hibui', 'Entry', 62, 'US'], ['chante', 'Support', 61, 'US']],
  Vagrants: [['djay', 'IGL', 60, 'CA'], ['SLIGHT', 'AWPer', 62, 'US'], ['Cryptic', 'Rifler', 61, 'US'], ['Bwills', 'Entry', 62, 'US'], ['Sandman', 'Support', 61, 'US']],
  'FLUFFY AIMERS': [['freshie', 'IGL', 60, 'CA'], ['nicx', 'AWPer', 62, 'US'], ['Grizz', 'Rifler', 61, 'US'], ['WUMBO', 'Entry', 62, 'US'], ['ogwizard', 'Support', 61, 'US']],
  timbermen: [['Crisp', 'IGL', 59, 'US'], ['Drop', 'AWPer', 61, 'CA'], ['Jared', 'Rifler', 60, 'US'], ['Wolffe', 'Entry', 61, 'US'], ['stesso', 'Support', 60, 'DK']],
  ATK: [['Liazz', 'IGL', 59, 'AU'], ['azr', 'AWPer', 61, 'AU'], ['USTILO', 'Rifler', 60, 'AU'], ['Gratisfaction', 'Entry', 61, 'NZ'], ['Rickeh', 'Support', 60, 'AU']],
  'Extra Salt': [['JT', 'IGL', 59, 'ZA'], ['hallzerk', 'AWPer', 61, 'NO'], ['EliGE', 'Rifler', 60, 'US'], ['floppy', 'Entry', 61, 'US'], ['Grim', 'Support', 60, 'US']],
  'Bad News Bears': [['malta', 'IGL', 59, 'AU'], ['tucks', 'AWPer', 61, 'AU'], ['Hatz', 'Rifler', 60, 'AU'], ['Noobster', 'Entry', 61, 'AU'], ['JDubs', 'Support', 60, 'AU']],
  'O PLANO': [['coldzera', 'IGL', 59, 'BR'], ['pancc', 'AWPer', 61, 'BR'], ['WOOD7', 'Rifler', 60, 'BR'], ['Tuurtle', 'Entry', 61, 'BR'], ['matios', 'Support', 60, 'BR']],
  'Havan Liberty': [['felps', 'IGL', 59, 'BR'], ['HEN1', 'AWPer', 61, 'BR'], ['LUCAS1', 'Rifler', 60, 'BR'], ['kNgV-', 'Entry', 61, 'BR'], ['bit', 'Support', 60, 'BR']],
  SWS: [['nyezin', 'IGL', 59, 'BR'], ['togs', 'AWPer', 61, 'BR'], ['luq', 'Rifler', 60, 'BR'], ['iss', 'Entry', 61, 'BR'], ['dam', 'Support', 60, 'BR']],
  '00NATION': [['arT', 'IGL', 58, 'BR'], ['latto', 'AWPer', 60, 'BR'], ['dumau', 'Rifler', 59, 'BR'], ['n1ssim', 'Entry', 60, 'BR'], ['try', 'Support', 59, 'BR']],
  NomadS: [['Paranormal', 'IGL', 58, 'MN'], ['soloooS', 'AWPer', 60, 'MN'], ['Kamui', 'Rifler', 59, 'MN'], ['grizzly', 'Entry', 60, 'MN'], ['Cozen', 'Support', 59, 'MN']],
  NKT: [['Attacker', 'IGL', 58, 'CN'], ['xccurate', 'AWPer', 60, 'ID'], ['captainMo', 'Rifler', 59, 'CN'], ['Savage', 'Entry', 60, 'CN'], ['qz', 'Support', 59, 'CN']],
  Newhappy: [['somebody', 'IGL', 58, 'CN'], ['DD', 'AWPer', 60, 'CN'], ['Mo', 'Rifler', 59, 'CN'], ['B1N', 'Entry', 60, 'CN'], ['Zero', 'Support', 59, 'CN']],
  'Wings Up': [['gas', 'IGL', 58, 'CN'], ['Daniel', 'AWPer', 60, 'CN'], ['Purely', 'Rifler', 59, 'CN'], ['Sat0r1', 'Entry', 60, 'CN'], ['skrr', 'Support', 59, 'CN']],
  Bromo: [['D1zzyg', 'IGL', 58, 'CN'], ['Jun7', 'AWPer', 60, 'CN'], ['zdr', 'Rifler', 59, 'CN'], ['0z', 'Entry', 60, 'CN'], ['4ever', 'Support', 59, 'CN']],
  CatEvil: [['rubeN', 'IGL', 58, 'CN'], ['r1verLaKe', 'AWPer', 60, 'CN'], ['Shad0w', 'Rifler', 59, 'CN'], ['Kungao', 'Entry', 60, 'CN'], ['darkk', 'Support', 59, 'CN']],
  'Survivor Gaming': [['X1RON', 'IGL', 58, 'IR'], ['Dant1k', 'AWPer', 60, 'IR'], ['kRYPt0N', 'Rifler', 59, 'IR'], ['mRmN', 'Entry', 60, 'IR'], ['Dili', 'Support', 59, 'IR']],
  'Invictus Gaming': [['Attacker', 'IGL', 57, 'CN'], ['xccurate', 'AWPer', 59, 'ID'], ['captainMo', 'Rifler', 58, 'CN'], ['Savage', 'Entry', 59, 'CN'], ['qz', 'Support', 58, 'CN']],
  'Clutch Gaming': [['Kras', 'IGL', 57, 'AU'], ['Crunchy', 'AWPer', 59, 'AU'], ['Mechanical', 'Rifler', 58, 'AU'], ['N1ghtraid', 'Entry', 59, 'VN'], ['Mingovi', 'Support', 58, 'VN']],
  'Arcade Esports': [['SaVage', 'IGL', 57, 'AU'], ['7Kick', 'AWPer', 59, 'RO'], ['74LOR', 'Rifler', 58, 'AU'], ['Noobster', 'Entry', 59, 'AU'], ['miwo', 'Support', 58, 'ME']],
  Housebets: [['apocdud', 'IGL', 57, 'AU'], ['hazr', 'AWPer', 59, 'AU'], ['sliimey', 'Rifler', 58, 'AU'], ['Omichella', 'Entry', 59, 'AU'], ['vision', 'Support', 58, 'AU']],
  'Steel Helmet': [['dangeR', 'IGL', 57, 'AU'], ['zune', 'AWPer', 59, 'AU'], ['Forleks', 'Rifler', 58, 'AU'], ['vinhy', 'Entry', 59, 'AU'], ['blood', 'Support', 58, 'AU']],
  Bandits: [['DYLAN', 'IGL', 57, 'CA'], ['Sunk', 'AWPer', 59, 'US'], ['bright', 'Rifler', 58, 'US'], ['Burglar', 'Entry', 59, 'CA'], ['Jolts', 'Support', 58, 'US']],
  Mindfreak: [['rekonz', 'IGL', 57, 'AU'], ['chelleos', 'AWPer', 59, 'NZ'], ['SkulL', 'Rifler', 58, 'AU'], ['ADK', 'Entry', 59, 'AU'], ['foggers', 'Support', 58, 'AU']],
  VERTEX: [['Kras', 'IGL', 56, 'AU'], ['Crunchy', 'AWPer', 58, 'AU'], ['Mechanical', 'Rifler', 57, 'AU'], ['N1ghtraid', 'Entry', 58, 'VN'], ['Mingovi', 'Support', 57, 'VN']],
  'DXA Esports': [['dangeR', 'IGL', 56, 'AU'], ['zune', 'AWPer', 58, 'AU'], ['Forleks', 'Rifler', 57, 'AU'], ['vinhy', 'Entry', 58, 'AU'], ['blood', 'Support', 57, 'AU']],
  'Galo do Cerrado': [['nyezin', 'IGL', 56, 'BR'], ['togs', 'AWPer', 58, 'BR'], ['luq', 'Rifler', 57, 'BR'], ['iss', 'Entry', 58, 'BR'], ['dam', 'Support', 57, 'BR']],
  'Dusty Roots': [['Lucca', 'IGL', 56, 'BR'], ['Nykz', 'AWPer', 58, 'BR'], ['zmb', 'Rifler', 57, 'BR'], ['ksloks', 'Entry', 58, 'BR'], ['brnz4n', 'Support', 57, 'BR']],
  'Patins da Ferrari': [['card', 'IGL', 56, 'BR'], ['fozil', 'AWPer', 58, 'BR'], ['Trash', 'Rifler', 57, 'BR'], ['vina', 'Entry', 58, 'BR'], ['dnz', 'Support', 57, 'BR']],
  'Meta Gaming': [['f4st', 'IGL', 56, 'BR'], ['nekiz', 'AWPer', 58, 'BR'], ['tata', 'Rifler', 57, 'BR'], ['bruninho', 'Entry', 58, 'BR'], ['kzn', 'Support', 57, 'BR']],
  'Boca Juniors Gaming': [['max', 'IGL', 56, 'UY'], ['history', 'AWPer', 58, 'BR'], ['dgt', 'Rifler', 57, 'UY'], ['HUASOPEEK', 'Entry', 58, 'CL'], ['luchov', 'Support', 57, 'AR']],
  'Corinthians Esports': [['arT', 'IGL', 55, 'BR'], ['latto', 'AWPer', 57, 'BR'], ['dumau', 'Rifler', 56, 'BR'], ['n1ssim', 'Entry', 57, 'BR'], ['try', 'Support', 56, 'BR']],
  Fuscão: [['felps', 'IGL', 55, 'BR'], ['HEN1', 'AWPer', 57, 'BR'], ['LUCAS1', 'Rifler', 56, 'BR'], ['kNgV-', 'Entry', 57, 'BR'], ['bit', 'Support', 56, 'BR']],
  'Flamengo Esports': [['coldzera', 'IGL', 55, 'BR'], ['pancc', 'AWPer', 57, 'BR'], ['WOOD7', 'Rifler', 56, 'BR'], ['Tuurtle', 'Entry', 57, 'BR'], ['matios', 'Support', 56, 'BR']],
  INTZ: [['vsm', 'IGL', 55, 'BR'], ['ryot', 'AWPer', 57, 'BR'], ['pley', 'Rifler', 56, 'BR'], ['chucky', 'Entry', 57, 'BR'], ['brn', 'Support', 56, 'BR']],
};

export const WORLD_TEAMS: string[] = Object.keys(WORLD_DB);
export const SILVER_TEAMS: string[] = Object.keys(SILVER_DB);
export const BRONZE_TEAMS: string[] = Object.keys(BRONZE_DB);
export const ALL_TEAMS: string[] = [...WORLD_TEAMS, ...SILVER_TEAMS, ...BRONZE_TEAMS];

export type WorldPlayer = { name: string; role: EcoRole; ovr: number; country: string; team: string };

/** One lookup for every real roster, used by the scouting screen and the card packs. */
export const REAL_DB: Record<string, WorldEntry[]> = { ...SILVER_DB, ...BRONZE_DB, ...WORLD_DB };

export const WORLD_PLAYERS: WorldPlayer[] = ALL_TEAMS.flatMap((team) =>
  (REAL_DB[team] ?? []).map(([name, role, ovr, country]) => ({ team, name, role, ovr, country })),
);

const worldAvgOvr = (name: string): number => {
  const roster = REAL_DB[name];
  if (!roster || !roster.length) return 0;
  return Math.round(roster.reduce((total, entry) => total + entry[2], 0) / roster.length);
};

/* ------------------------------------------------------------------ */
/* Team names, strongest division first (index 0 = Division 15)        */
/* ------------------------------------------------------------------ */

const byAverage = (teams: string[]): string[] => [...teams].sort(
  (a, b) => worldAvgOvr(b) - worldAvgOvr(a) || a.localeCompare(b),
);

/** All 240 clubs on one ladder: #1 highest five-man average to #240 lowest. */
const ALL_BY_OVR: string[] = byAverage(ALL_TEAMS);

/**
 * OVR window of each division (index 0 = Bronze / Division 1 ... 14 = Global Elite).
 * Every window is measured from the true five-man averages of its 16 real clubs:
 * bronze academies sit at 55-68, silver Tier-2/3 at 65-74, elite clubs at 75-96.
 * Keep this in sync with the `divisions` table in App.tsx.
 */
export const DIVISION_BANDS: [number, number][] = (() => {
  const bands: [number, number][] = Array.from(
    { length: ECO_DIVISIONS },
    () => [55, 56] as [number, number],
  );
  for (let group = 0; group < ECO_DIVISIONS; group += 1) {
    const division = ECO_DIVISIONS - 1 - group;
    const averages = ALL_BY_OVR
      .slice(group * ECO_TEAMS_PER_DIVISION, (group + 1) * ECO_TEAMS_PER_DIVISION)
      .map(worldAvgOvr);
    bands[division] = [Math.min(...averages), Math.max(...averages)];
  }
  return bands;
})();

/** Names grouped by division index (0 = Bronze/Division 1 ... 14 = Global Elite). */
const DIVISION_POOLS: string[][] = (() => {
  const pools: string[][] = Array.from({ length: ECO_DIVISIONS }, () => [] as string[]);
  for (let group = 0; group < ECO_DIVISIONS; group += 1) {
    const division = ECO_DIVISIONS - 1 - group;
    pools[division] = ALL_BY_OVR.slice(group * ECO_TEAMS_PER_DIVISION, (group + 1) * ECO_TEAMS_PER_DIVISION);
  }
  return pools;
})();

const NICKNAMES = [
  'volt', 'n0va', 'kryp', 'zenq', 'r4zor', 'lumen', 'prism', 'shade', 'nexo', 't1de', 'vanta', 'glint',
  'onix', 'pulse', 'quark', 'sable', 'trace', 'umbra', 'vexo', 'wraith', 'yuki', 'zephyr', 'arc', 'blitz',
  'cinder', 'drift', 'echo', 'flint', 'ghost', 'haven', 'iris', 'jolt', 'kilo', 'lynx', 'mirage', 'north',
  'opal', 'pyro', 'quest', 'raven', 'spark', 'thorn', 'unity', 'vapor', 'wisp', 'xeno', 'yarn', 'zenith',
  'aether', 'bolt', 'cobalt', 'delta', 'ember', 'frost', 'gamma', 'hex', 'ion', 'jinx', 'karma', 'lucid',
  'moth', 'nyx', 'orbit', 'pixel', 'quartz', 'rune', 'silk', 'tempo', 'ultra', 'void', 'wren', 'yield',
  'zone', 'ace', 'basil', 'crypt', 'dusk', 'flux', 'grit', 'husk', 'jade', 'kryptic', 'loop', 'murk',
  'neon', 'onyx', 'pique', 'quill', 'rift', 'sway', 'tundra', 'urban', 'venom', 'woad', 'xray', 'yonder', 'zinc',
];

/* ------------------------------------------------------------------ */
/* Deterministic helpers                                               */
/* ------------------------------------------------------------------ */

const hashOf = (value: string): number => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const rngOf = (seed: number): (() => number) => {
  let state = seed || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
};

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const dayKey = (now: number): string => {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const monthKey = (now: number): string => {
  const date = new Date(now);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
};

/* ------------------------------------------------------------------ */
/* Rosters & scouting                                                  */
/* ------------------------------------------------------------------ */

export const teamTier = (ovr: number): 'Icon' | 'Star' | 'Gold' | 'Silver' | 'Bronze' => {
  if (ovr >= 90) return 'Icon';
  if (ovr >= 85) return 'Star';
  if (ovr >= 75) return 'Gold';
  if (ovr >= 65) return 'Silver';
  return 'Bronze';
};

const ROLE_ORDER: EcoRole[] = ['AWPer', 'Entry', 'IGL', 'Rifler', 'Support'];
const ROLE_SHAPE: Record<EcoRole, [number, number, number, number]> = {
  AWPer: [4, -3, 3, -1],
  Entry: [2, 4, -3, -2],
  IGL: [-2, -2, 2, 5],
  Rifler: [2, 2, -1, -1],
  Support: [-1, -2, 2, 3],
};
const OVR_SPREAD = [1, 0, 1, -1, -2];

const statLine = (team: EcoTeam, name: string, role: EcoRole, index: number, fixedOvr?: number): EcoPlayer => {
  const rand = rngOf(hashOf(`${team.name}:${name}:${team.ovr}`));
  const ovr = clamp(fixedOvr ?? team.ovr + OVR_SPREAD[index] + Math.round(rand() * 2) - 1, 50, 99);
  const [aim, rfl, sns, clt] = ROLE_SHAPE[role];
  const jitter = (): number => Math.round(rand() * 4) - 2;
  return {
    name,
    role,
    ovr,
    aim: clamp(ovr + aim + jitter(), 50, 99),
    rfl: clamp(ovr + rfl + jitter(), 50, 99),
    sns: clamp(ovr + sns + jitter(), 50, 99),
    clt: clamp(ovr + clt + jitter(), 50, 99),
  };
};

export const teamRoster = (team: EcoTeam): EcoPlayer[] => {
  const real = REAL_DB[team.name];
  if (real && real.length === 5) {
    return real.map(([name, role, ovr], index) => statLine(team, name, role, index, ovr));
  }
  const rand = rngOf(hashOf(`${team.name}:roster`));
  const used = new Set<string>();
  return ROLE_ORDER.map((role, index) => {
    let name = NICKNAMES[Math.floor(rand() * NICKNAMES.length) % NICKNAMES.length];
    let guard = 0;
    while (used.has(name) && guard < 50) {
      name = NICKNAMES[Math.floor(rand() * NICKNAMES.length) % NICKNAMES.length];
      guard += 1;
    }
    used.add(name);
    return statLine(team, name, role, index);
  });
};

export const teamAvgOvr = (team: EcoTeam): number => {
  const real = worldAvgOvr(team.name);
  if (real) return real;
  const roster = teamRoster(team);
  return Math.round(roster.reduce((total, player) => total + player.ovr, 0) / roster.length);
};

export const hasRealRoster = (name: string): boolean => Boolean(REAL_DB[name]);

/** Chemistry an AI club fields: settled lineups, but not a perfect 100. */
export const ECO_CHEMISTRY = 60;

/** The head coach an AI club plays with, derived from its five-man average. */
export const ecoCoachTactical = (team: EcoTeam): number =>
  Math.min(6, Math.max(1, Math.round((teamAvgOvr(team) - 50) / 8)));

/** An AI club's five in slot order — the league's power inputs. */
export const ecoLineup = (team: EcoTeam): PowerPlayer[] => lineupFromRoster(teamRoster(team).map((player) => ({
  name: player.name,
  role: player.role,
  ovr: player.ovr,
  aim: player.aim,
  rfl: player.rfl,
  sns: player.sns,
  clt: player.clt,
})));

/**
 * The AI club's match power, from the same `lineupPower` model the radar and
 * the league fixtures use: four stats, role fit, chemistry and coach.
 */
export const ecoMatchPower = (team: EcoTeam): number => lineupPower({
  lineup: ecoLineup(team),
  chemistry: ECO_CHEMISTRY,
  coachTactical: ecoCoachTactical(team),
}).average;

/* ------------------------------------------------------------------ */
/* Creation, persistence                                               */
/* ------------------------------------------------------------------ */

const buildTeams = (ranges: OvrRange[]): EcoTeam[] => {
  const teams: EcoTeam[] = [];
  for (let division = 0; division < ECO_DIVISIONS; division += 1) {
    const names = DIVISION_POOLS[division] ?? [];
    const range = ranges[division] ?? { min: 58, max: 60 };
    const seed = rngOf(hashOf(`eco-init-${division}`));
    names.forEach((name, index) => {
      const span = Math.max(1, names.length - 1);
      const base = range.max - (index / span) * (range.max - range.min);
      // Real clubs keep their exact world-database average, never a range guess.
      const ovr = worldAvgOvr(name) || clamp(Math.round(base), range.min, range.max);
      const form: ('W' | 'L')[] = Array.from({ length: 5 }, () => (seed() > 0.45 ? 'W' : 'L'));
      teams.push({
        id: `eco-${slug(name)}`,
        name,
        division,
        ovr,
        played: 0,
        wins: 0,
        losses: 0,
        roundDiff: 0,
        points: 0,
        form,
      });
    });
  }
  return teams;
};

export const createEcoState = (ranges: OvrRange[], now = Date.now()): EcoState => ({
  version: ECO_STATE_VERSION,
  day: dayKey(now),
  month: monthKey(now),
  teams: buildTeams(ranges),
});

const validTeams = (teams: EcoTeam[]): boolean => {
  if (!Array.isArray(teams) || teams.length !== ECO_DIVISIONS * ECO_TEAMS_PER_DIVISION) return false;
  return teams.every((team) => typeof team.name === 'string' && team.division >= 0 && team.division < ECO_DIVISIONS);
};

export const readEcoState = (ranges: OvrRange[], now = Date.now()): EcoState => {
  try {
    const raw = localStorage.getItem(ECO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as EcoState;
      if (parsed && parsed.version === ECO_STATE_VERSION && validTeams(parsed.teams)) {
        return {
          version: ECO_STATE_VERSION,
          day: parsed.day || dayKey(now),
          month: parsed.month || monthKey(now),
          teams: parsed.teams.map((team) => ({
            ...team,
            form: Array.isArray(team.form) ? team.form.slice(-5) : [],
            ovr: clamp(team.ovr, 55, 99),
          })),
        };
      }
    }
  } catch { /* storage unavailable or corrupted */ }
  return createEcoState(ranges, now);
};

export const saveEcoState = (state: EcoState): void => {
  try { localStorage.setItem(ECO_STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
};

/** The AI clubs of one division (15 in Division 1 where the user holds a slot). */
export const ecoTeamsInDivision = (teams: EcoTeam[], division: number): EcoTeam[] =>
  teams.filter((team) => team.division === division).sort((a, b) => b.points - a.points || b.roundDiff - a.roundDiff || b.ovr - a.ovr);

export const ecoTeamById = (teams: EcoTeam[], id: string): EcoTeam | undefined => teams.find((team) => team.id === id);

/* ------------------------------------------------------------------ */
/* Midnight ecosystem cycle                                            */
/* ------------------------------------------------------------------ */

const simulateDivisionDay = (group: EcoTeam[], day: string): EcoTeam[] => {
  const results = new Map<string, { wins: number; losses: number; diff: number; form: ('W' | 'L')[] }>();
  group.forEach((team) => results.set(team.id, { wins: 0, losses: 0, diff: 0, form: [...team.form] }));

  for (let round = 0; round < 3; round += 1) {
    const shuffled = [...group].sort((a, b) => hashOf(`${day}:${round}:${a.id}`) - hashOf(`${day}:${round}:${b.id}`));
    for (let index = 0; index + 1 < shuffled.length; index += 2) {
      const first = shuffled[index];
      const second = shuffled[index + 1];
      const rand = rngOf(hashOf(`${day}:${round}:${first.id}:${second.id}`));
      // The very same power curve as a live :30 fixture: both clubs are measured
      // by their five cards, chemistry and coach, not by a bare OVR number.
      const chance = chanceFromPower(ecoMatchPower(first), ecoMatchPower(second), LEAGUE_POWER_SCALE);
      const firstWon = rand() < chance;
      const margin = 4 + Math.floor(rand() * 10);
      const winner = firstWon ? results.get(first.id) : results.get(second.id);
      const loser = firstWon ? results.get(second.id) : results.get(first.id);
      if (!winner || !loser) continue;
      winner.wins += 1;
      winner.diff += margin;
      winner.form.push('W');
      loser.losses += 1;
      loser.diff -= margin;
      loser.form.push('L');
    }
  }

  return group.map((team) => {
    const record = results.get(team.id);
    if (!record) return team;
    return {
      ...team,
      played: team.played + record.wins + record.losses,
      wins: team.wins + record.wins,
      losses: team.losses + record.losses,
      roundDiff: team.roundDiff + record.diff,
      points: team.points + record.wins * 3,
      form: record.form.slice(-5),
    };
  });
};

/**
 * Runs one full midnight cycle across all 15 divisions: every AI club plays a
 * short daily series, then ranks 1-3 climb one division and ranks 14-16 drop.
 * Division 15 has no promotion target and Division 1 has no floor.
 */
export const advanceEcoState = (state: EcoState, now: number, ranges: OvrRange[]): EcoState => {
  const day = dayKey(now);
  if (state.day === day) return state;

  const nextMonth = monthKey(now);
  const monthChanged = nextMonth !== state.month;

  let teams = state.teams;
  for (let division = 0; division < ECO_DIVISIONS; division += 1) {
    const group = teams.filter((team) => team.division === division);
    if (group.length < 2) continue;
    const simulated = simulateDivisionDay(group, day);
    const map = new Map(simulated.map((team) => [team.id, team]));
    teams = teams.map((team) => (team.division === division ? map.get(team.id) ?? team : team));
  }

  const moved = new Map<string, number>();
  for (let division = 0; division < ECO_DIVISIONS; division += 1) {
    const table = ecoTeamsInDivision(teams, division);
    if (division < ECO_DIVISIONS - 1) {
      table.slice(0, 3).forEach((team) => moved.set(team.id, division + 1));
    }
    if (division > 0) {
      table.slice(-3).forEach((team) => moved.set(team.id, division - 1));
    }
  }

  const regrouped = teams.map((team) => {
    const target = moved.get(team.id);
    if (target === undefined) return team;
    return { ...team, division: target };
  });

  const byDivision = new Map<number, EcoTeam[]>();
  regrouped.forEach((team) => {
    const bucket = byDivision.get(team.division) ?? [];
    bucket.push(team);
    byDivision.set(team.division, bucket);
  });

  teams = regrouped.map((team) => {
    const bucket = [...(byDivision.get(team.division) ?? [])].sort((a, b) => b.ovr - a.ovr);
    const range = ranges[team.division] ?? { min: 58, max: 60 };
    const position = bucket.findIndex((entry) => entry.id === team.id);
    const span = Math.max(1, bucket.length - 1);
    // Real world clubs keep their database average across promotions too.
    const ovr = worldAvgOvr(team.name)
      || clamp(Math.round(range.max - (position / span) * (range.max - range.min)), range.min, range.max);
    const promoted = moved.get(team.id) !== undefined;
    const carried = promoted || monthChanged;
    return {
      ...team,
      ovr,
      played: carried ? 0 : team.played,
      wins: carried ? 0 : team.wins,
      losses: carried ? 0 : team.losses,
      roundDiff: carried ? 0 : team.roundDiff,
      points: carried ? 0 : team.points,
    };
  });

  return { version: ECO_STATE_VERSION, day, month: nextMonth, teams };
};

/** Manual reset used by "new career" profile resets. */
export const resetEcoState = (ranges: OvrRange[], now = Date.now()): EcoState => {
  const fresh = createEcoState(ranges, now);
  saveEcoState(fresh);
  return fresh;
};
