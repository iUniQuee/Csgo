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
const ECO_STATE_VERSION = 21;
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
  'Team Vitality': [['ZywOo', 'AWPer', 96, 'FR'], ['ropz', 'Rifler', 94, 'EE'], ['flameZ', 'Entry', 93, 'IL'], ['mezii', 'Support', 92, 'GB'], ['jL', 'Support', 87, 'LT']],
  'Team Spirit': [['donk', 'Entry', 95, 'RU'], ['sh1ro', 'AWPer', 94, 'RU'], ['zont1x', 'Rifler', 87, 'UA'], ['magixx', 'Support', 87, 'RU'], ['tN1R', 'IGL', 86, 'BY']],
  'Team Falcons': [['m0NESY', 'AWPer', 94, 'RU'], ['NiKo', 'Rifler', 90, 'BA'], ['kyousuke', 'Entry', 87, 'RU'], ['TeSeS', 'Support', 86, 'DK'], ['karrigan', 'IGL', 85, 'DK']],
  Aurora: [['XANTARES', 'Entry', 91, 'TR'], ['woxic', 'AWPer', 87, 'TR'], ['Wicadia', 'Rifler', 86, 'TR'], ['Jimpphat', 'Support', 86, 'FI'], ['kyxsan', 'IGL', 85, 'MK']],
  'G2 Esports': [['huNter-', 'IGL', 85, 'BA'], ['HeavyGod', 'Support', 86, 'IL'], ['MATYS', 'Entry', 87, 'PL'], ['NertZ', 'Rifler', 86, 'IL'], ['r1nkle', 'AWPer', 87, 'PL']],
  NAVI: [['w0nderful', 'AWPer', 87, 'UA'], ['b1t', 'Rifler', 90, 'UA'], ['iM', 'Entry', 90, 'RO'], ['makazze', 'Support', 86, 'XK'], ['Aleksib', 'IGL', 85, 'FI']],
  'The MongolZ': [['Techno4K', 'Entry', 87, 'MN'], ['910', 'IGL', 85, 'MN'], ['bLitz', 'Rifler', 86, 'MN'], ['cobrazera', 'AWPer', 87, 'MN'], ['nin9', 'Support', 86, 'MN']],
  'BetBoom Team': [['Magnojez', 'Entry', 87, 'RU'], ['zorte', 'AWPer', 87, 'RU'], ['S1ren', 'Rifler', 86, 'RU'], ['d1Ledez', 'Support', 86, 'RU'], ['Boombl4', 'IGL', 85, 'RU']],
  'FUT Esports': [['dem0n', 'Entry', 87, 'TR'], ['xfl0ud', 'IGL', 85, 'TR'], ['Krabeni', 'Rifler', 86, 'XK'], ['dziugss', 'Support', 86, 'LT'], ['cmtry', 'AWPer', 87, 'UA']],
  'Team Liquid': [['NAF', 'Rifler', 85, 'CA'], ['EliGE', 'Entry', 86, 'US'], ['malbsMd', 'Support', 85, 'GT'], ['Jorko', 'AWPer', 86, 'SE'], ['JT', 'IGL', 84, 'ZA']],
  Nemiga: [['KaiR0N-', 'AWPer', 86, 'RU'], ['Xant3r', 'Rifler', 85, 'RU'], ['syph0', 'Entry', 86, 'RU'], ['khaN', 'IGL', 84, 'BY'], ['robo', 'Support', 85, 'BY']],
  PARIVISION: [['Jame', 'AWPer', 86, 'RU'], ['FL1T', 'Rifler', 85, 'RU'], ['HObbit', 'Entry', 86, 'KZ'], ['xiELO', 'Support', 85, 'RU'], ['zweih', 'IGL', 84, 'RU']],
  '1WIN': [['Ax1Le', 'Rifler', 85, 'RU'], ['nafany', 'IGL', 84, 'RU'], ['BELCHONOKK', 'Entry', 86, 'RU'], ['fame', 'AWPer', 86, 'RU'], ['ArtFr0st', 'Support', 85, 'RU']],
  Legacy: [['latto', 'AWPer', 86, 'BR'], ['dumau', 'Entry', 86, 'BR'], ['n1ssim', 'Support', 85, 'BR'], ['arT', 'IGL', 84, 'BR'], ['try', 'Rifler', 85, 'BR']],
  HEROIC: [['Brollan', 'Rifler', 85, 'SE'], ['susp', 'AWPer', 86, 'SE'], ['Chr1zN', 'IGL', 84, 'DK'], ['nilo', 'Entry', 86, 'SE'], ['MartinezSa', 'Support', 85, 'ES']],
  'FaZe Clan': [['frozen', 'Rifler', 93, 'SK'], ['Twistzz', 'Entry', 92, 'CA'], ['jcobbb', 'AWPer', 86, 'LV'], ['Neityu', 'Support', 85, 'FR'], ['JBOEN', 'IGL', 84, 'DK']],
  MIBR: [['insani', 'Entry', 85, 'BR'], ['nqz', 'AWPer', 85, 'BR'], ['LNZ', 'IGL', 83, 'BR'], ['tomaszin', 'Rifler', 84, 'BR'], ['venomzera', 'Support', 84, 'BR']],
  Astralis: [['phzy', 'AWPer', 85, 'SE'], ['siuhy', 'IGL', 83, 'PL'], ['ryu', 'Rifler', 84, 'LT'], ['Staehr', 'Support', 84, 'DK'], ['jabbi', 'Entry', 85, 'DK']],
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
  'Chinggis Warriors': [['sk0R', 'Rifler', 82, 'MN'], ['cool4st', 'AWPer', 83, 'MN'], ['ROUX', 'Entry', 83, 'MN'], ['tikuak', 'IGL', 81, 'MN'], ['fury5k', 'Support', 82, 'MN']],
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
  '5star': [['rate', 'AWPer', 81, 'MN'], ['NEUZ', 'Rifler', 80, 'MN'], ['ariucle', 'Entry', 81, 'MN'], ['clouden', 'IGL', 79, 'MN'], ['hoolig4n', 'Support', 80, 'MN']],
  'Spirit Academy': [['k0gaSs', 'AWPer', 81, 'RU'], ['Kiryasoo', 'Rifler', 80, 'RU'], ['Netrix', 'Entry', 81, 'RU'], ['s1nside', 'IGL', 79, 'RU'], ['VILBy', 'Support', 80, 'RU']],
  'NAVI Junior': [['FAZERY', 'AWPer', 81, 'UA'], ['kodak', 'Rifler', 80, 'UA'], ['MahaR', 'Entry', 81, 'UA'], ['skizzyee', 'IGL', 79, 'UA'], ['yoki', 'Support', 80, 'UA']],
  'MOUZ NXT': [['ay0k', 'AWPer', 81, 'LV'], ['Nikodeon', 'IGL', 79, 'DK'], ['deeN', 'Support', 80, 'LV'], ['eSx', 'Entry', 81, 'FR'], ['mixer', 'Rifler', 80, 'CN']],
  'BIG Academy': [['Maden', 'IGL', 79, 'ME'], ['prosus', 'Entry', 81, 'DE'], ['D0nii', 'Rifler', 80, 'UA'], ['Hrdina', 'Support', 80, 'SK'], ['aZe', 'AWPer', 81, 'TM']],
  'The Huns': [['controlez', 'IGL', 79, 'MN'], ['Bart4k', 'Rifler', 80, 'MN'], ['Cozen', 'Entry', 81, 'MN'], ['bexyz', 'Support', 80, 'MN'], ['DarkMeister', 'AWPer', 81, 'MN']],
  Eruption: [['COLDavaa', 'IGL', 79, 'MN'], ['MagnumZ', 'AWPer', 81, 'MN'], ['Wonderzce', 'Rifler', 80, 'MN'], ['xenization', 'Entry', 81, 'MN'], ['sideffect', 'Support', 80, 'MN']],
  'IHC Esports': [['Skywalker', 'IGL', 78, 'MN'], ['rhittacrit', 'AWPer', 80, 'MN'], ['Aapestt', 'Rifler', 79, 'MN'], ['efire', 'Entry', 80, 'MN'], ['QQLIGHTNING', 'Support', 79, 'MN']],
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
  Galorys: [['PKL', 'IGL', 77, 'BR'], ['detr0ittJ', 'AWPer', 79, 'BR'], ['gbb', 'Rifler', 78, 'BR'], ['tomate', 'Entry', 79, 'BR'], ['destiny', 'Support', 78, 'BR']],
  'DENDELE CS': [['gafolo', 'IGL', 77, 'BR'], ['maxxkor', 'AWPer', 79, 'AR'], ['koala', 'Rifler', 78, 'BR'], ['rdnzao', 'Entry', 79, 'BR'], ['doc', 'Support', 78, 'BR']],
  'Phantom Esports': [['TMB', 'IGL', 76, 'DK'], ['nicoodoz', 'AWPer', 78, 'DK'], ['Kylar', 'Rifler', 77, 'PL'], ['KEi', 'Entry', 78, 'PL'], ['Kunai', 'Support', 77, 'PL']],
  'WhiteBIT Team': [['Psycho', 'IGL', 76, 'UA'], ['s4ltovsk1yy', 'AWPer', 78, 'UA'], ['DemQQ', 'Entry', 78, 'UA'], ['Smash', 'Rifler', 77, 'UA'], ['tyr1k', 'Support', 77, 'UA']],
  Alliance: [['twist', 'IGL', 76, 'SE'], ['eraa', 'AWPer', 78, 'SE'], ['bobeksde', 'Rifler', 77, 'SE'], ['avid', 'Entry', 78, 'SE'], ['upE', 'Support', 77, 'SE']],
  'Inner Circle': [['onic', 'IGL', 76, 'UA'], ['headtr1ck', 'AWPer', 78, 'UA'], ['cptkurtka023', 'Rifler', 77, 'UA'], ['zeRRoFIX', 'Entry', 78, 'UA'], ['Dawy', 'Support', 77, 'UA']],
  'Misa Esports': [['emstar', 'IGL', 76, 'TR'], ['souv', 'AWPer', 78, 'TR'], ['cyber', 'Rifler', 77, 'TR'], ['Zuedsta', 'Entry', 78, 'TR'], ['h0kz', 'Support', 77, 'TR']],
  aimclub: [['zewts', 'IGL', 76, 'RO'], ['XELLOW', 'AWPer', 78, 'RO'], ['ragga', 'Rifler', 77, 'RO'], ['mhN1', 'Entry', 78, 'RO'], ['waZz', 'Support', 77, 'RO']],
  'WRAITH PCIFIC': [['eNs', 'IGL', 76, 'TR'], ['lugseN', 'AWPer', 78, 'TR'], ['scolleN', 'Rifler', 77, 'TR'], ['jresy', 'Entry', 78, 'TR'], ['oyesil', 'Support', 77, 'TR']],
  BOJONG: [['Villeboe', 'IGL', 75, 'FI'], ['ArtwOo', 'AWPer', 77, 'FI'], ['BlNGB0NG', 'Rifler', 76, 'FI'], ['stunt', 'Entry', 77, 'FI'], ['jkzin', 'Support', 76, 'FI']],
  'paiN Academy': [['tsug', 'IGL', 75, 'BR'], ['futoi', 'AWPer', 77, 'BR'], ['Markz', 'Rifler', 76, 'BR'], ['shazn', 'Entry', 77, 'BR'], ['Misfit', 'Support', 76, 'BR']],
  'G2 Ares': [['SHiNE', 'IGL', 75, 'SE'], ['Junyme', 'AWPer', 77, 'DK'], ['hitori', 'Rifler', 76, 'UZ'], ['yksjupe', 'Entry', 77, 'FI'], ['TMKj', 'Support', 76, 'PT']],
  'RED Canids Academy': [['rafa', 'IGL', 75, 'BR'], ['n1cks', 'AWPer', 77, 'BR'], ['gtw', 'Rifler', 76, 'BR'], ['sanc', 'Entry', 77, 'BR'], ['FasteR', 'Support', 76, 'BR']],
};

/* Silver database: 80 real Tier-2/Tier-3 clubs, Divisions 6-10 (65-74 OVR). */
export const SILVER_DB: Record<string, WorldEntry[]> = {
  Apeks: [['jkaem', 'IGL', 72, 'NO'], ['nawwk', 'AWPer', 74, 'SE'], ['STYKO', 'Rifler', 73, 'SK'], ['kyuubii', 'Entry', 74, 'CZ'], ['sense', 'Support', 73, 'NO']],
  'Amkal Esports': [['TRAVIS', 'IGL', 72, 'RU'], ['KENSI', 'AWPer', 74, 'RU'], ['sstiNiX', 'Rifler', 73, 'RU'], ['mo0N', 'Entry', 74, 'KZ'], ['kAlash', 'Support', 73, 'KZ']],
  '9 Pandas': [['glowiing', 'IGL', 72, 'RU'], ['iDISBALANCE', 'AWPer', 74, 'RU'], ['seized', 'Rifler', 73, 'RU'], ['r3salt', 'Entry', 74, 'RU'], ['Alv', 'Support', 73, 'RU']],
  EYEBALLERS: [['JW', 'IGL', 72, 'SE'], ['KRIMZ', 'AWPer', 74, 'SE'], ['dex', 'Rifler', 73, 'SE'], ['maxster', 'Entry', 74, 'SE'], ['Ro1f', 'Support', 73, 'SE']],
  ECSTATIC: [['Skejs', 'IGL', 72, 'DK'], ['Z1noz', 'AWPer', 74, 'DK'], ['Inspire', 'Rifler', 73, 'DK'], ['Thom', 'Entry', 74, 'DK'], ['Mol011', 'Support', 73, 'DK']],
  'Passion UA': [['pr1metapz', 'IGL', 72, 'UA'], ['Topa', 'AWPer', 74, 'UA'], ['s-chilla', 'Rifler', 73, 'UA'], ['marat2k', 'Entry', 74, 'UA'], ['Woro2k', 'Support', 73, 'UA']],
  Betera: [['lollipop21k', 'AWPer', 73, 'BY'], ['MaSvAl', 'IGL', 71, 'BY'], ['synyx', 'Rifler', 72, 'UA'], ['tENZY', 'Entry', 73, 'RU'], ['Vert', 'Support', 72, 'RU']],
  Tricked: [['Leakz', 'IGL', 71, 'DK'], ['salazar', 'AWPer', 73, 'DK'], ['NickyB', 'Rifler', 72, 'DK'], ['IceBerg', 'Entry', 73, 'DK'], ['Boye', 'Support', 72, 'DK']],
  Viperio: [['Skrimo', 'IGL', 71, 'BG'], ['Silence', 'AWPer', 73, 'SE'], ['dezt', 'Rifler', 72, 'SE'], ['titulus', 'Entry', 73, 'SE'], ['zodi', 'Support', 72, 'DK']],
  Endpoint: [['Surreal', 'IGL', 71, 'GB'], ['CRUC1AL', 'AWPer', 73, 'NL'], ['MiGHTYMAX', 'Rifler', 72, 'GB'], ['cej0t', 'Entry', 73, 'PL'], ['swicher', 'Support', 72, 'EE']],
  'Into the Breach': [['smooya', 'IGL', 71, 'GB'], ['reiko', 'AWPer', 73, 'PL'], ['REDSTAR', 'Rifler', 72, 'BG'], ['hAdji', 'Entry', 73, 'FR'], ['Adam9130', 'Support', 72, 'GB']],
  'Zero Tenacity': [['brutmonster', 'IGL', 71, 'BA'], ['Cjoffo', 'AWPer', 73, 'ME'], ['Dragon', 'Rifler', 72, 'RS'], ['Kind0', 'Entry', 73, 'RS'], ['VLDN', 'Support', 72, 'RS']],
  ECLOT: [['nbqq', 'IGL', 71, 'CZ'], ['spardaus', 'AWPer', 73, 'LT'], ['Blytz', 'Rifler', 72, 'CZ'], ['kreaz', 'Entry', 73, 'SE'], ['The eLiVe', 'Support', 72, 'SK']],
  Sampi: [['sAv1or', 'IGL', 71, 'CZ'], ['Maki', 'AWPer', 73, 'CZ'], ['Poutník', 'Rifler', 72, 'CZ'], ['ZEDKO', 'Entry', 73, 'CZ'], ['MAXX', 'Support', 72, 'CZ']],
  Enterprise: [['bajmi', 'AWPer', 73, 'PL'], ['MoriiSko', 'IGL', 71, 'CZ'], ['Pechyn', 'Rifler', 72, 'CZ'], ['zur1s', 'Entry', 73, 'CZ'], ['system', 'Support', 72, 'SK']],
  'ALTERNATE aTTaX': [['kzy', 'IGL', 71, 'DE'], ['PerX', 'AWPer', 73, 'DE'], ['awzek', 'Rifler', 72, 'DE'], ['FreeZe', 'Entry', 73, 'DE'], ['PANIX', 'Support', 72, 'DE']],
  MASONIC: [['b0RUP', 'IGL', 71, 'DK'], ['Botman', 'AWPer', 73, 'DK'], ['Bukhavez', 'Rifler', 72, 'DK'], ['kralle', 'Entry', 73, 'DK'], ['Slexa', 'Support', 72, 'DK']],
  'GenOne': [['bL4SEZ', 'IGL', 70, 'FR'], ['Brooxsy', 'AWPer', 72, 'FR'], ['Djoko', 'Rifler', 71, 'FR'], ['Keoz', 'Entry', 72, 'BE'], ['SIXER', 'Support', 71, 'FR']],
  'Case Esports': [['yepz', 'IGL', 70, 'BR'], ['urban0', 'AWPer', 72, 'BR'], ['honda', 'Rifler', 71, 'BR'], ['f4stzin', 'Entry', 72, 'BR'], ['souz4h', 'Support', 71, 'BR']],
  'Rebels Gaming': [['stadodo', 'IGL', 70, 'PT'], ['Icarus', 'AWPer', 72, 'PT'], ['Shr', 'Rifler', 71, 'PT'], ['arrozdoce', 'Entry', 72, 'PT'], ['aragornN', 'Support', 71, 'PT']],
  Bravos: [['Renato', 'IGL', 70, 'PT'], ['snapy', 'AWPer', 72, 'PT'], ['PIZITUH', 'Rifler', 71, 'PT'], ['MT', 'Entry', 72, 'PT'], ['Titin', 'Support', 71, 'PT']],
  'Rhyno Esports': [['P3R3IIRA', 'IGL', 70, 'PT'], ['seabraez', 'AWPer', 72, 'PT'], ['DDias', 'Rifler', 71, 'PT'], ['Jayy2s', 'Entry', 72, 'PT'], ['renatoohaxx', 'Support', 71, 'PT']],
  'GTZ Esports': [['rafaxF', 'IGL', 70, 'PT'], ['Linko', 'AWPer', 72, 'PT'], ['M1KA', 'Rifler', 71, 'PT'], ['nesto', 'Entry', 72, 'PT'], ['c0mplex', 'Support', 71, 'PT']],
  'EC Brugge': [['n0tice', 'IGL', 70, 'PL'], ['rilax', 'AWPer', 72, 'NL'], ['ritchiEE', 'Rifler', 71, 'BE'], ['Stev0se', 'Entry', 72, 'BE'], ['ottob', 'Support', 71, 'FI']],
  'Team Secret': [['BORKUM', 'IGL', 70, 'PH'], ['DubsteP', 'AWPer', 72, 'PH'], ['Jremy', 'Rifler', 71, 'PH'], ['len', 'Entry', 72, 'PH'], ['Tel0r', 'Support', 71, 'PH']],
  Sashi: [['acoR', 'IGL', 70, 'DK'], ['Beccie', 'AWPer', 72, 'DK'], ['Cabbi', 'Rifler', 71, 'DK'], ['Fessor', 'Entry', 72, 'DK'], ['TjP', 'Support', 71, 'AU']],
  'Johnny Speeds': [['bsover', 'IGL', 70, 'SE'], ['draken', 'AWPer', 72, 'SE'], ['hampus', 'Rifler', 71, 'SE'], ['Rack', 'Entry', 72, 'SE'], ['Svedjehed', 'Support', 71, 'SE']],
  Lilmix: [['chucker', 'IGL', 70, 'SE'], ['p1ke', 'AWPer', 72, 'SE'], ['macke', 'Rifler', 71, 'SE'], ['Tqezo', 'Entry', 72, 'SE'], ['Wonder', 'Support', 71, 'SE']],
  Insilio: [['faydett', 'IGL', 70, 'RU'], ['mag1k3Y', 'AWPer', 72, 'KZ'], ['sugaR', 'Rifler', 71, 'AZ'], ['kelieN', 'Entry', 72, 'RU'], ['h1kaN', 'Support', 71, 'RU']],
  CYBERSHOKE: [['Mokuj1n', 'IGL', 69, 'RU'], ['nota', 'AWPer', 71, 'RU'], ['Alkaren', 'Rifler', 70, 'KZ'], ['yiksrezo', 'Entry', 71, 'RU'], ['bl1x1', 'Support', 70, 'RU']],
  RUBY: [['Kaide', 'IGL', 69, 'RU'], ['Sange', 'AWPer', 71, 'RU'], ['r0nd', 'Rifler', 70, 'RU'], ['Nitro', 'Entry', 71, 'RU'], ['fenvicious', 'Support', 70, 'RU']],
  ARCRED: [['DSSj', 'IGL', 69, 'UZ'], ['icyvl0ne', 'AWPer', 71, 'UZ'], ['ManticorE', 'Rifler', 70, 'UZ'], ['kumao', 'Entry', 71, 'KZ'], ['ARSPOWER', 'Support', 70, 'KZ']],
  500: [['Calyx', 'IGL', 69, 'TR'], ['imoRR', 'AWPer', 71, 'TR'], ['Mertowsky', 'Rifler', 70, 'TR'], ['B1N', 'Entry', 71, 'TR'], ['Grus', 'Support', 70, 'TR']],
  'S2G Esports': [['D3m4', 'IGL', 69, 'TR'], ['M1sta', 'AWPer', 71, 'TR'], ['beyaz', 'Rifler', 70, 'TR'], ['T.c', 'Entry', 71, 'TR'], ['Kaan', 'Support', 70, 'TR']],
  'EZ Esports': [['zok', 'IGL', 69, 'TR'], ['Aykut', 'AWPer', 71, 'TR'], ['Mert', 'Rifler', 70, 'TR'], ['Ege', 'Entry', 71, 'TR'], ['Bora', 'Support', 70, 'TR']],
  'Istanbul Wildcats': [['Ruin', 'IGL', 69, 'TR'], ['Ataraxia', 'AWPer', 71, 'TR'], ['Cyrix', 'Rifler', 70, 'TR'], ['B4rbaros', 'Entry', 71, 'TR'], ['Zeyd', 'Support', 70, 'TR']],
  'HAVU Gaming': [['uli', 'IGL', 69, 'FI'], ['p3kko', 'AWPer', 71, 'FI'], ['Alxc', 'Rifler', 70, 'FI'], ['8Juho8', 'Entry', 71, 'FI'], ['airax', 'Support', 70, 'FI']],
  'JANO Esports': [['S4MI', 'IGL', 69, 'FI'], ['Moroara', 'AWPer', 71, 'FI'], ['Tumpsukka', 'Rifler', 70, 'FI'], ['daNbee', 'Entry', 71, 'FI'], ['Kossu', 'Support', 70, 'FI']],
  Wolsung: [['KrizzeN', 'IGL', 69, 'PL'], ['Furlan', 'AWPer', 71, 'PL'], ['Szpero', 'Rifler', 70, 'PL'], ['mhL', 'Entry', 71, 'PL'], ['Stark', 'Support', 70, 'PL']],
  'los kogutos': [['tomiko', 'IGL', 69, 'PL'], ['maaryy', 'AWPer', 71, 'PL'], ['Showk', 'Rifler', 70, 'PL'], ['yvro', 'Entry', 71, 'PL'], ['ezox', 'Support', 70, 'PL']],
  Illuminar: [['AxEcHo', 'IGL', 68, 'PL'], ['Pelle', 'AWPer', 70, 'PL'], ['SpavaQu', 'Rifler', 69, 'PL'], ['discoStar', 'Entry', 70, 'PL'], ['phr', 'Support', 69, 'PL']],
  Permitta: [['dycha', 'IGL', 68, 'PL'], ['Goofy', 'AWPer', 70, 'PL'], ['Sobol', 'Rifler', 69, 'PL'], ['snatchie', 'Entry', 70, 'PL'], ['jedqr', 'Support', 69, 'PL']],
  forZe: [['Lack1', 'IGL', 68, 'KZ'], ['interz', 'AWPer', 70, 'RU'], ['YumsaN', 'Rifler', 69, 'RU'], ['KusMe', 'Entry', 70, 'RU'], ['HeCkBNk', 'Support', 69, 'RU']],
  K23: [['X1LE', 'IGL', 68, 'KZ'], ['Hockey', 'AWPer', 70, 'KZ'], ['dvr', 'Rifler', 69, 'KZ'], ['Winsley', 'Entry', 70, 'KZ'], ['keemz', 'Support', 69, 'KZ']],
  Bebop: [['Pipw', 'IGL', 68, 'RU'], ['fostar', 'AWPer', 70, 'UA'], ['redzed', 'Rifler', 69, 'RU'], ['lov1kus', 'Entry', 70, 'RU'], ['danistzz', 'Support', 69, 'RU']],
  M1X: [['Vad1k', 'IGL', 68, 'RU'], ['Krad', 'AWPer', 70, 'RU'], ['Ryujin', 'Rifler', 69, 'RU'], ['S0tF1k', 'Entry', 70, 'RU'], ['Lamp', 'Support', 69, 'RU']],
  KOVA: [['zehm', 'IGL', 68, 'FI'], ['Twix', 'AWPer', 70, 'FI'], ['Osku', 'Rifler', 69, 'FI'], ['Jere', 'Entry', 70, 'FI'], ['Aleksi', 'Support', 69, 'FI']],
  'Hype Gaming': [['Neo', 'IGL', 68, 'LT'], ['Nyk', 'AWPer', 70, 'LT'], ['Klaud', 'Rifler', 69, 'LT'], ['Marius', 'Entry', 70, 'LT'], ['Tomas', 'Support', 69, 'LT']],
  'Wicked Gaming': [['Crazy_Gamer', 'IGL', 68, 'IN'], ['CycloneF', 'AWPer', 70, 'IN'], ['DEFAULTER', 'Rifler', 69, 'IN'], ['f1redup', 'Entry', 70, 'IN'], ['Ph1NNN', 'Support', 69, 'IN']],
  'Reason Gaming': [['fanatyk', 'IGL', 68, 'PL'], ['Frontsiderr', 'AWPer', 70, 'PL'], ['suonko', 'Rifler', 69, 'PL'], ['AntyVirus', 'Entry', 70, 'PL'], ['SpavaQ', 'Support', 69, 'PL']],
  Noble: [['Char', 'IGL', 68, 'US'], ['flashstep', 'AWPer', 70, 'US'], ['joshbM', 'Rifler', 69, 'US'], ['virtus', 'Entry', 70, 'US'], ['subroza', 'Support', 69, 'CA']],
  Dignitas: [['f0rest', 'IGL', 67, 'SE'], ['friberg', 'AWPer', 69, 'SE'], ['HEAP', 'Rifler', 68, 'SE'], ['Saggertron', 'Entry', 69, 'SE'], ['K1NG', 'Support', 68, 'SE']],
  Rogue: [['SicK', 'IGL', 67, 'US'], ['vice', 'AWPer', 69, 'US'], ['Hiko', 'Rifler', 68, 'US'], ['MSL', 'Entry', 69, 'DK'], ['steel', 'Support', 68, 'US']],
  Sprout: [['Spiidi', 'IGL', 67, 'DE'], ['syrsoN', 'AWPer', 69, 'DE'], ['kressy', 'Rifler', 68, 'DE'], ['sL1m3', 'Entry', 69, 'DE'], ['denis', 'Support', 68, 'DE']],
  PACT: [['Snax', 'IGL', 67, 'PL'], ['morelz', 'AWPer', 69, 'PL'], ['lunAtic', 'Rifler', 68, 'PL'], ['Bielany', 'Entry', 69, 'PL'], ['azizz', 'Support', 68, 'PL']],
  eSuba: [['Crazyy', 'IGL', 67, 'CZ'], ['Rentlax', 'AWPer', 69, 'CZ'], ['Shark', 'Rifler', 68, 'CZ'], ['vANO', 'Entry', 69, 'CZ'], ['Ananasino', 'Support', 68, 'CZ']],
  Partizan: [['zecco', 'IGL', 67, 'RS'], ['Dyrod', 'AWPer', 69, 'HR'], ['DotlA', 'Rifler', 68, 'RS'], ['rajkeza', 'Entry', 69, 'BA'], ['m1traa', 'Support', 68, 'BA']],
  'Dynamo Eclot': [['luke', 'IGL', 67, 'CZ'], ['Hok', 'AWPer', 69, 'CZ'], ['Pr1sty', 'Rifler', 68, 'SK'], ['rainy', 'Entry', 69, 'SK'], ['seva', 'Support', 68, 'SK']],
  Fraternitas: [['pashaBiceps', 'IGL', 67, 'PL'], ['Loord', 'AWPer', 69, 'PL'], ['kuben', 'Rifler', 68, 'PL'], ['innocent', 'Entry', 69, 'PL'], ['TaZ', 'Support', 68, 'PL']],
  'Budapest Five': [['koloRR', 'IGL', 67, 'HU'], ['flasi', 'AWPer', 69, 'HU'], ['tibor', 'Rifler', 68, 'HU'], ['gabor', 'Entry', 69, 'HU'], ['zsolt', 'Support', 68, 'HU']],
  BLVKHVND: [['Frazehh', 'IGL', 67, 'GB'], ['JAUSTERE', 'AWPer', 69, 'GB'], ['Zulu', 'Rifler', 68, 'GB'], ['Extinct', 'Entry', 68, 'IE'], ['Tadpole', 'Support', 67, 'GB']],
  'Honvéd': [['esor', 'IGL', 67, 'HU'], ['excien', 'AWPer', 69, 'HU'], ['marTineZ', 'Rifler', 68, 'HU'], ['noleN', 'Entry', 69, 'HU'], ['zs0lt1', 'Support', 68, 'HU']],
  Nordavind: [['mirbit', 'IGL', 67, 'DE'], ['supra', 'AWPer', 69, 'EE'], ['tenzki', 'Rifler', 68, 'DK'], ['mertz', 'Entry', 69, 'DK'], ['HS', 'Support', 68, 'EE']],
  Heimo: [['arvid', 'IGL', 66, 'FI'], ['oopee', 'AWPer', 68, 'FI'], ['Welho', 'Rifler', 67, 'FI'], ['japE', 'Entry', 68, 'FI'], ['ykis', 'Support', 67, 'FI']],
  GODSENT: [['PALM1', 'IGL', 66, 'SE'], ['mogv', 'AWPer', 68, 'SE'], ['Brillo', 'Rifler', 67, 'SE'], ['Twinkey', 'Entry', 68, 'SE'], ['Rezst', 'Support', 67, 'NL']],
  ENCE: [['teme', 'IGL', 66, 'FI'], ['millert', 'AWPer', 68, 'FI'], ['Schwarz', 'Rifler', 67, 'GE'], ['joeski', 'Entry', 68, 'FI'], ['HENU', 'Support', 67, 'FI']],
  Cloud9: [['Stewie2K', 'IGL', 66, 'US'], ['autimatic', 'AWPer', 68, 'US'], ['RUSH', 'Rifler', 67, 'US'], ['Skadoodle', 'Entry', 68, 'US'], ['Xeppaa', 'Support', 67, 'US']],
  Complexity: [['floppy', 'IGL', 66, 'US'], ['oBo', 'AWPer', 68, 'US'], ['poizon', 'Rifler', 67, 'BG'], ['k0nfig', 'Entry', 68, 'DK'], ['coldzera', 'Support', 67, 'BR']],
  '100 Thieves': [['Liazz', 'IGL', 66, 'AU'], ['azr', 'AWPer', 68, 'AU'], ['USTILO', 'Rifler', 67, 'AU'], ['Gratisfaction', 'Entry', 68, 'NZ'], ['Rickeh', 'Support', 67, 'AU']],
  TeamOne: [['Maluk3', 'IGL', 66, 'BR'], ['trk', 'AWPer', 68, 'BR'], ['iDk', 'Rifler', 67, 'BR'], ['pesadelo', 'Entry', 68, 'BR'], ['Leomonster', 'Support', 67, 'BR']],
  Isurus: [['deco', 'IGL', 66, 'AR'], ['dott1', 'AWPer', 68, 'AR'], ['Rivo', 'Rifler', 67, 'AR'], ['1962', 'Entry', 68, 'AR'], ['Reversive', 'Support', 67, 'AR']],
  ODDIK: [['Ceruttera', 'IGL', 66, 'BR'], ['PremiuM', 'AWPer', 68, 'BR'], ['righi', 'Rifler', 67, 'AR'], ['diozera', 'Entry', 68, 'BR'], ['nardes', 'Support', 67, 'BR']],
  'W7M Esports': [['felps', 'IGL', 66, 'BR'], ['HEN1', 'AWPer', 68, 'BR'], ['LUCAS1', 'Rifler', 67, 'BR'], ['kNgV-', 'Entry', 68, 'BR'], ['bit', 'Support', 67, 'BR']],
  'B4 Esports': [['realz1n', 'IGL', 66, 'BR'], ['supLexN1', 'AWPer', 68, 'BR'], ['t9rnay', 'Rifler', 67, 'BR'], ['matios', 'Entry', 68, 'BR'], ['w1', 'Support', 67, 'BR']],
  'MEIA NOITE': [['abr', 'IGL', 65, 'BR'], ['bsd', 'AWPer', 67, 'BR'], ['JOTA', 'Rifler', 66, 'BR'], ['Jerr1', 'Entry', 67, 'BR'], ['fREQ', 'Support', 66, 'BR']],
  Voca: [['nosraC', 'IGL', 65, 'US'], ['junior', 'AWPer', 67, 'US'], ['MarKE', 'Rifler', 66, 'MX'], ['dare', 'Entry', 67, 'US'], ['snav', 'Support', 66, 'US']],
  SportsBetExpert: [['consti', 'IGL', 65, 'US'], ['Infinite', 'AWPer', 67, 'US'], ['motm', 'Rifler', 66, 'US'], ['shane', 'Entry', 67, 'US'], ['Peeping', 'Support', 66, 'US']],
  regain: [['sasha', 'IGL', 65, 'US'], ['grape', 'AWPer', 67, 'US'], ['Zucar', 'Rifler', 66, 'US'], ['z0mb1e', 'Entry', 67, 'US'], ['fuzenko', 'Support', 66, 'UA']],
  'Wanted Goons': [['LUKE4k', 'IGL', 65, 'US'], ['febreeze', 'AWPer', 67, 'US'], ['killerPandas', 'Rifler', 66, 'US'], ['hibui', 'Entry', 67, 'US'], ['chante', 'Support', 66, 'US']],
  JiJieHao: [['sinnopsyy', 'IGL', 65, 'XK'], ['m1N1', 'AWPer', 67, 'LB'], ['Bibu', 'Rifler', 66, 'IQ'], ['0SAMAS', 'Entry', 67, 'PS'], ['CacaNito', 'Support', 66, 'MK']],
};

/* Bronze database: 80 real academy/Tier-3/regional clubs, Divisions 1-5 (55-68 OVR). */
export const BRONZE_DB: Record<string, WorldEntry[]> = {
  'The MongolZ Academy': [['HAKAIII8', 'AWPer', 68, 'MN'], ['iruX', 'IGL', 66, 'MN'], ['Kame', 'Rifler', 67, 'MN'], ['M4k', 'Entry', 68, 'MN'], ['nuka', 'Support', 67, 'MN']],
  'FURIA Academy': [['Lucca', 'IGL', 66, 'BR'], ['Nykz', 'AWPer', 68, 'BR'], ['zmb', 'Rifler', 67, 'BR'], ['ksloks', 'Entry', 68, 'BR'], ['brnz4n', 'Support', 67, 'BR']],
  'MIBR Academy': [['card', 'IGL', 66, 'BR'], ['fozil', 'AWPer', 68, 'BR'], ['Trash', 'Rifler', 67, 'BR'], ['vina', 'Entry', 68, 'BR'], ['dnz', 'Support', 67, 'BR']],
  'Imperial Academy': [['f4st', 'IGL', 66, 'BR'], ['nekiz', 'AWPer', 68, 'BR'], ['tata', 'Rifler', 67, 'BR'], ['bruninho', 'Entry', 68, 'BR'], ['kzn', 'Support', 67, 'BR']],
  'Sharks Academy': [['vulp', 'IGL', 65, 'BR'], ['zockz', 'AWPer', 67, 'BR'], ['tatin', 'Rifler', 66, 'BR'], ['snowz', 'Entry', 67, 'BR'], ['ph1', 'Support', 66, 'BR']],
  'Astralis Talent': [['kiR', 'IGL', 65, 'DK'], ['kroK', 'AWPer', 67, 'DK'], ['ANSG1', 'Rifler', 66, 'DK'], ['suma', 'Entry', 67, 'DK'], ['Zanto', 'Support', 66, 'DK']],
  'fnatic Rising': [['Peppzor', 'IGL', 65, 'SE'], ['fnx', 'AWPer', 67, 'BR'], ['TACO', 'Rifler', 66, 'BR'], ['boltz', 'Entry', 67, 'BR'], ['zews', 'Support', 66, 'BR']],
  'Young Ninjas': [['BluePho3nix', 'IGL', 65, 'SE'], ['znajder', 'AWPer', 67, 'SE'], ['tein', 'Rifler', 66, 'SE'], ['n0te', 'Entry', 67, 'SE'], ['Mann3n', 'Support', 66, 'SE']],
  'Vitality Academy': [['Reqqen', 'IGL', 65, 'FR'], ['Yoghi', 'AWPer', 67, 'FR'], ['Katkame', 'Rifler', 66, 'FR'], ['lucaZ', 'Entry', 67, 'FR'], ['patrenzo', 'Support', 66, 'FR']],
  'ENCE Academy': [['Juhob', 'IGL', 65, 'FI'], ['Twista', 'AWPer', 67, 'FI'], ['SlaavaR', 'Rifler', 66, 'FI'], ['sergej', 'Entry', 67, 'FI'], ['p4nu', 'Support', 66, 'FI']],
  'IC Academy': [['3ippoch', 'IGL', 65, 'UA'], ['NaYz', 'AWPer', 67, 'UA'], ['L1seYoung', 'Rifler', 66, 'UA'], ['n0rths', 'Entry', 67, 'UA'], ['tamefear', 'Support', 66, 'UA']],
  'Complexity Academy': [['tarik', 'IGL', 64, 'US'], ['ShahZaM', 'AWPer', 66, 'US'], ['daps', 'Rifler', 65, 'US'], ['NaToSaphiX', 'Entry', 66, 'DK'], ['JUGi', 'Support', 65, 'DK']],
  'TYLOO Academy': [['virgo', 'IGL', 64, 'CN'], ['Rita', 'AWPer', 66, 'CN'], ['prom1se', 'Rifler', 65, 'CN'], ['xiaoe', 'Entry', 66, 'CN'], ['zy', 'Support', 65, 'CN']],
  'Eternal Fire Academy': [['Hydro2K', 'IGL', 64, 'TR'], ['GAYEW', 'AWPer', 66, 'TR'], ['Swexsy', 'Rifler', 65, 'TR'], ['Y4G1Z', 'Entry', 66, 'TR'], ['Aura', 'Support', 65, 'TR']],
  'Aurora Academy': [['sh1geo', 'IGL', 64, 'RU'], ['Easy', 'AWPer', 66, 'RU'], ['malinov', 'Rifler', 65, 'RU'], ['Hayato', 'Entry', 66, 'RU'], ['Sa1nTy', 'Support', 65, 'RU']],
  '6yuBoJlbl': [['ICY', 'IGL', 64, 'RU'], ['neaLaN', 'AWPer', 66, 'KZ'], ['Pump', 'Rifler', 65, 'RU'], ['stratefly', 'Entry', 66, 'RU'], ['tasman', 'Support', 65, 'RU']],
  '9z Academy': [['Perpetuo', 'IGL', 64, 'AR'], ['daker', 'AWPer', 66, 'BR'], ['Nhr666', 'Rifler', 65, 'BR'], ['zzzokkz', 'Entry', 66, 'BR'], ['BigCriss', 'Support', 65, 'BR']],
  'Fluxo Academy': [['Lucaozy', 'IGL', 64, 'BR'], ['mlhzin', 'AWPer', 66, 'BR'], ['jnt', 'Rifler', 65, 'BR'], ['toky', 'Entry', 66, 'BR'], ['lukz', 'Support', 65, 'BR']],
  'brazylijski luz': [['aimy', 'IGL', 63, 'PL'], ['chudy', 'AWPer', 65, 'PL'], ['elem', 'Rifler', 64, 'PL'], ['Nami', 'Entry', 65, 'PL'], ['next1me', 'Support', 64, 'PL']],
  'SINNERS Academy': [['BORO', 'IGL', 63, 'SK'], ['OUTEX', 'AWPer', 65, 'SK'], ['dreez', 'Rifler', 64, 'CZ'], ['DALIEN', 'Entry', 65, 'SK'], ['Pepo', 'Support', 64, 'SK']],
  '9INE Academy': [['Myzunic', 'IGL', 63, 'FR'], ['z_nan', 'AWPer', 65, 'DK'], ['zub1', 'Rifler', 64, 'RO'], ['Caelus', 'Entry', 65, 'TR'], ['straz', 'Support', 64, 'EE']],
  'GamerLegion Academy': [['leaf', 'IGL', 63, 'GB'], ['Tree', 'AWPer', 65, 'GB'], ['Goody', 'Rifler', 64, 'RU'], ['Darber', 'Entry', 65, 'CZ'], ['rud', 'Support', 64, 'LV']],
  'Cloud9 Academy': [['sstr1ct', 'IGL', 63, 'RU'], ['H1te', 'AWPer', 65, 'RU'], ['alpha', 'Rifler', 64, 'RU'], ['dekz', 'Entry', 65, 'RU'], ['sm3t', 'Support', 64, 'RU']],
  'Nigma Galaxy': [['vilga', 'IGL', 63, 'RU'], ['ANa', 'AWPer', 65, 'RO'], ['twenty3', 'Rifler', 64, 'RU'], ['tory', 'Entry', 65, 'RU'], ['Kat', 'Support', 64, 'SK']],
  'VP.Prodigy': [['rokilan', 'IGL', 63, 'RU'], ['lasfas', 'AWPer', 65, 'RU'], ['TriBorgg1', 'Rifler', 64, 'RU'], ['MRcreed', 'Entry', 65, 'RU'], ['Sm1th', 'Support', 64, 'RU']],
  'Aurora Young Blud': [['meetyoxanaji', 'IGL', 63, 'RU'], ['Re1GN', 'AWPer', 65, 'RU'], ['flawix', 'Rifler', 64, 'RU'], ['starmie', 'Entry', 65, 'RU'], ['kurosse', 'Support', 64, 'RU']],
  'Just Swing': [['gas', 'IGL', 62, 'CN'], ['qqGOD', 'AWPer', 64, 'RU'], ['Purely', 'Rifler', 63, 'CN'], ['Sat0r1', 'Entry', 64, 'CN'], ['skrr', 'Support', 63, 'CN']],
  'BORING PLAYERS': [['D1zzyg', 'IGL', 62, 'CN'], ['Jun7', 'AWPer', 64, 'CN'], ['zdr', 'Rifler', 63, 'CN'], ['0z', 'Entry', 64, 'CN'], ['4ever', 'Support', 63, 'CN']],
  XDM: [['rubeN', 'IGL', 62, 'CN'], ['r1verLaKe', 'AWPer', 64, 'CN'], ['Shad0w', 'Rifler', 63, 'CN'], ['Kungao', 'Entry', 64, 'CN'], ['darkk', 'Support', 63, 'CN']],
  ScarX: [['X1RON', 'IGL', 62, 'IR'], ['Dant1k', 'AWPer', 64, 'IR'], ['kRYPt0N', 'Rifler', 63, 'IR'], ['mRmN', 'Entry', 64, 'IR'], ['Dili', 'Support', 63, 'IR']],
  'Alter Ego': [['PokemoN', 'IGL', 62, 'PK'], ['adeX', 'AWPer', 64, 'RO'], ['shadiy', 'Rifler', 63, 'LV'], ['Bloody', 'Entry', 64, 'PK'], ['laxiee', 'Support', 63, 'MN']],
  Rooster: [['rekonz', 'IGL', 62, 'AU'], ['chelleos', 'AWPer', 64, 'NZ'], ['SkulL', 'Rifler', 63, 'AU'], ['ADK', 'Entry', 64, 'AU'], ['foggers', 'Support', 63, 'AU']],
  KZG: [['Kras', 'IGL', 62, 'AU'], ['Crunchy', 'AWPer', 64, 'AU'], ['Mechanical', 'Rifler', 63, 'AU'], ['N1ghtraid', 'Entry', 64, 'VN'], ['Mingovi', 'Support', 63, 'VN']],
  SemperFi: [['SaVage', 'IGL', 61, 'AU'], ['7Kick', 'AWPer', 63, 'RO'], ['Noobster', 'Rifler', 62, 'AU'], ['miwo', 'Entry', 63, 'ME'], ['zune', 'Support', 62, 'AU']],
  'Ground Zero': [['apocdud', 'IGL', 61, 'AU'], ['HaZR', 'AWPer', 63, 'AU'], ['sliimey', 'Rifler', 62, 'AU'], ['Omichella', 'Entry', 63, 'AU'], ['vision', 'Support', 62, 'AU']],
  Abyssal: [['dangeR', 'IGL', 61, 'AU'], ['dpr', 'AWPer', 63, 'AU'], ['Forleks', 'Rifler', 62, 'AU'], ['vinhy', 'Entry', 63, 'AU'], ['blood', 'Support', 62, 'AU']],
  Villainous: [['DYLAN', 'IGL', 61, 'CA'], ['Sunk', 'AWPer', 63, 'US'], ['bright', 'Rifler', 62, 'US'], ['Burglar', 'Entry', 63, 'CA'], ['Jolts', 'Support', 62, 'US']],
  Marsborne: [['freshie', 'IGL', 61, 'CA'], ['nicx', 'AWPer', 63, 'US'], ['Grizz', 'Rifler', 62, 'US'], ['WUMBO', 'Entry', 63, 'US'], ['ogwizard', 'Support', 62, 'US']],
  'Chicken Coop': [['Crisp', 'IGL', 61, 'US'], ['REKMEISTER', 'AWPer', 63, 'US'], ['jared', 'Rifler', 62, 'US'], ['Wolffe', 'Entry', 63, 'US'], ['Fruitcupx', 'Support', 62, 'US']],
  'Beyond Limits': [['doltn', 'IGL', 61, 'US'], ['Beastman', 'AWPer', 63, 'US'], ['flixxy', 'Rifler', 62, 'US'], ['Pr0mise', 'Entry', 63, 'US'], ['denz', 'Support', 62, 'CA']],
  'Iowa Stormboar': [['aelor', 'IGL', 60, 'US'], ['jsfeltner', 'AWPer', 62, 'US'], ['Scorchyy', 'Rifler', 61, 'US'], ['TyRa', 'Entry', 62, 'US'], ['Valter0k', 'Support', 61, 'US']],
  'Party Astronauts': [['ben1337', 'IGL', 60, 'US'], ['sacrifice', 'AWPer', 62, 'US'], ['Austin', 'Rifler', 61, 'US'], ['kmrn', 'Entry', 62, 'US'], ['viz', 'Support', 61, 'US']],
  'benched gods': [['facer', 'IGL', 60, 'US'], ['K014NZ', 'AWPer', 62, 'US'], ['norescue', 'Rifler', 61, 'US'], ['Wign', 'Entry', 62, 'US'], ['yoyoS2', 'Support', 61, 'US']],
  'Take Flyte': [['Panic', 'IGL', 60, 'CA'], ['Louie', 'AWPer', 62, 'US'], ['huncho', 'Rifler', 61, 'US'], ['Grave', 'Entry', 62, 'US'], ['cbass', 'Support', 61, 'UY']],
  MIGHT: [['BiNoX', 'IGL', 60, 'CA'], ['djay', 'AWPer', 62, 'CA'], ['Seb', 'Rifler', 61, 'US'], ['Snakes', 'Entry', 62, 'US'], ['Nifty', 'Support', 61, 'US']],
  'Zomblers': [['CAJUN', 'IGL', 60, 'US'], ['CoolComs', 'AWPer', 62, 'US'], ['Pose1doNN', 'Rifler', 61, 'US'], ['sml', 'Entry', 62, 'US'], ['twigs', 'Support', 61, 'US']],
  'FLUFFY AIMERS': [['jason', 'IGL', 60, 'US'], ['slump', 'AWPer', 62, 'US'], ['nooz', 'Rifler', 61, 'VE'], ['LEARSI', 'Entry', 62, 'BR'], ['PNDLM', 'Support', 61, 'CA']],
  timbermen: [['aleph', 'IGL', 59, 'US'], ['dea', 'AWPer', 61, 'RU'], ['nero', 'Rifler', 60, 'US'], ['KEL', 'Entry', 61, 'US'], ['rayxts', 'Support', 60, 'CA']],
  ATK: [['b0denmaster', 'IGL', 59, 'SE'], ['Fadey', 'AWPer', 61, 'ZA'], ['wilj', 'Rifler', 60, 'ZA'], ['bLazE', 'Entry', 61, 'ZA'], ['Doru', 'Support', 60, 'ZA']],
  'Extra Salt': [['Gandalf', 'IGL', 59, 'ZA'], ['oSee', 'AWPer', 61, 'US'], ['dalson', 'Rifler', 60, 'US'], ['FaNg', 'Entry', 61, 'US'], ['gfShrew', 'Support', 60, 'US']],
  'Bad News Bears': [['ptr', 'IGL', 59, 'US'], ['RZU', 'AWPer', 61, 'US'], ['bew', 'Rifler', 60, 'US'], ['Umar', 'Entry', 61, 'US'], ['SummY', 'Support', 60, 'US']],
  'O PLANO': [['REGIANE', 'Support', 72, 'BR'], ['LyttleZ', 'Rifler', 72, 'BR'], ['bokor', 'IGL', 71, 'BR'], ['Sofiaxyz', 'Entry', 71, 'BR'], ['ujliana', 'Rifler', 70, 'BR']],
  'Havan Liberty': [['remix', 'IGL', 59, 'BR'], ['drg', 'AWPer', 61, 'BR'], ['dok', 'Rifler', 60, 'BR'], ['ALLE', 'Entry', 61, 'BR'], ['caike', 'Support', 60, 'BR']],
  SWS: [['lineko', 'IGL', 59, 'BR'], ['stainzin', 'AWPer', 61, 'BR'], ['RICIOLI', 'Rifler', 60, 'BR'], ['CSO', 'Entry', 61, 'BR'], ['mxa', 'Support', 60, 'BR']],
  '00NATION': [['leo_drk', 'IGL', 58, 'BR'], ['v$m', 'AWPer', 60, 'BR'], ['FASHR', 'Rifler', 59, 'DK'], ['lub', 'Entry', 60, 'BR'], ['SHOOWTiME', 'Support', 59, 'BR']],
  NomadS: [['Paranormal', 'IGL', 58, 'MN'], ['RandyYYY', 'AWPer', 60, 'MN'], ['CRYTICAL', 'Rifler', 59, 'MN'], ['KRST', 'Entry', 60, 'MN'], ['HenX', 'Support', 59, 'MN']],
  NKT: [['SeveN89', 'IGL', 58, 'TH'], ['RoLEX', 'AWPer', 60, 'TH'], ['MAIROLLS', 'Rifler', 59, 'TH'], ['Geniuss', 'Entry', 60, 'TH'], ['Olivia', 'Support', 59, 'TH']],
  Newhappy: [['jiejie', 'IGL', 58, 'CN'], ['TiGeR', 'AWPer', 60, 'CN'], ['tutu', 'Rifler', 59, 'CN'], ['2X2X', 'Entry', 60, 'CN'], ['17', 'Support', 59, 'CN']],
  'Wings Up': [['Marek', 'IGL', 58, 'TW'], ['risk', 'AWPer', 60, 'CN'], ['blogg1s', 'Rifler', 59, 'CZ'], ['B1NGO', 'Entry', 60, 'CN'], ['DD', 'Support', 59, 'CN']],
  Bromo: [['FIOURN', 'IGL', 58, 'CN'], ['SPine', 'AWPer', 60, 'CN'], ['rage', 'Rifler', 59, 'CN'], ['Miami', 'Entry', 60, 'CN'], ['Zy88', 'Support', 59, 'CN']],
  CatEvil: [['BZA', 'IGL', 58, 'CN'], ['Cate', 'AWPer', 60, 'CN'], ['lan', 'Rifler', 59, 'CN'], ['Roninbaby', 'Entry', 60, 'CN'], ['twy', 'Support', 59, 'CN']],
  OxinGame: [['16thslatty', 'IGL', 58, 'IR'], ['inSid10us', 'AWPer', 60, 'IR'], ['Berar', 'Rifler', 59, 'IR'], ['A1oNe', 'Entry', 60, 'IR'], ['Equalizer', 'Support', 59, 'IR']],
  'Invictus Gaming': [['XyGJin', 'IGL', 57, 'CN'], ['0i', 'AWPer', 59, 'CN'], ['DeStRoYeR', 'Rifler', 58, 'CN'], ['flying', 'Entry', 59, 'CN'], ['Viva', 'Support', 58, 'CN']],
  'Clutch Gaming': [['tsogoo', 'IGL', 57, 'MN'], ['hasteka', 'AWPer', 59, 'MN'], ['IZR', 'Rifler', 58, 'MN'], ['ORIGLONIKO', 'Entry', 59, 'MN'], ['veccil', 'Support', 58, 'MN']],
  'Arcade Esports': [['Jynx', 'IGL', 57, 'AU'], ['void', 'AWPer', 59, 'AU'], ['Versa', 'Rifler', 58, 'AU'], ['TRIPLUS', 'Entry', 59, 'AU'], ['Winnieeeee', 'Support', 58, 'AU']],
  'Housebets': [['Drox', 'IGL', 57, 'AU'], ['BRACE', 'AWPer', 59, 'AU'], ['damyo', 'Rifler', 58, 'AU'], ['pz', 'Entry', 59, 'AU'], ['yourwombat', 'Support', 58, 'AU']],
  'Steel Helmet': [['captainMo', 'IGL', 57, 'CN'], ['AE', 'AWPer', 59, 'CN'], ['18yM', 'Rifler', 58, 'CN'], ['AiM', 'Entry', 59, 'CN'], ['xiaosaGe', 'Support', 58, 'CN']],
  Bandits: [['.K9', 'IGL', 57, 'AU'], ['SWANKY', 'AWPer', 59, 'AU'], ['nibke', 'Rifler', 58, 'AU'], ['Falcon', 'Entry', 59, 'AU'], ['Froz', 'Support', 58, 'AU']],
  'Mindfreak': [['phoebe', 'IGL', 57, 'AU'], ['74LOR', 'AWPer', 59, 'AU'], ['kairo', 'Rifler', 58, 'AU'], ['lawlkay', 'Entry', 59, 'AU'], ['Bay', 'Support', 58, 'AU']],
  'VERTEX': [['Kingfisher', 'IGL', 56, 'AU'], ['Valiance', 'AWPer', 58, 'AU'], ['ADDICT', 'Rifler', 57, 'NZ'], ['tensai', 'Entry', 58, 'AU'], ['toM', 'Support', 57, 'AU']],
  'DXA Esports': [['helix', 'IGL', 56, 'AU'], ['Kiyo', 'AWPer', 58, 'AU'], ['lucas222', 'Rifler', 57, 'AU'], ['prakM', 'Entry', 58, 'AU'], ['Roflko', 'Support', 57, 'AU']],
  'Galo do Cerrado': [['nyezin', 'IGL', 56, 'BR'], ['togs', 'AWPer', 58, 'BR'], ['luq', 'Rifler', 57, 'BR'], ['iss', 'Entry', 58, 'BR'], ['dam', 'Support', 57, 'BR']],
  'Dusty Roots': [['tom1jed', 'IGL', 56, 'AR'], ['meyern', 'AWPer', 58, 'AR'], ['guty', 'Rifler', 57, 'AR'], ['next', 'Entry', 58, 'AR'], ['rzk', 'Support', 57, 'AR']],
  'Patins da Ferrari': [['CutzMeretz', 'IGL', 56, 'BR'], ['Jotag3', 'AWPer', 58, 'BR'], ['perez', 'Rifler', 57, 'BR'], ['proSHOW', 'Entry', 58, 'BR'], ['rainny', 'Support', 57, 'BR']],
  'Meta Gaming': [['peqexino', 'IGL', 56, 'PY'], ['laser', 'AWPer', 58, 'PY'], ['LEEROY', 'Rifler', 57, 'PY'], ['fara', 'Entry', 58, 'PY'], ['jotti', 'Support', 57, 'PY']],
  'Boca Juniors Gaming': [['lenci', 'IGL', 56, 'AR'], ['BK1', 'AWPer', 58, 'AR'], ['atarax1a', 'Rifler', 57, 'AR'], ['pavv', 'Entry', 58, 'AR'], ['relentless', 'Support', 57, 'AR']],
  'Corinthians Esports': [['desh', 'IGL', 55, 'BR'], ['MITHPUTTINI', 'AWPer', 57, 'BR'], ['Lich', 'Rifler', 56, 'BR'], ['legy', 'Entry', 57, 'BR'], ['zock9', 'Support', 56, 'BR']],
  'Mansão Maromba': [['extazzy', 'IGL', 55, 'BR'], ['fraga', 'AWPer', 57, 'BR'], ['guizo', 'Rifler', 56, 'BR'], ['neskk', 'Entry', 57, 'BR'], ['shrr', 'Support', 56, 'BR']],
  'Flamengo Esports': [['delboNi', 'IGL', 55, 'BR'], ['Danoco', 'AWPer', 57, 'BR'], ['KAOS', 'Rifler', 56, 'BR'], ['zqkS', 'Entry', 57, 'BR'], ['vLa', 'Support', 56, 'BR']],
  'INTZ': [['vsm', 'IGL', 55, 'BR'], ['ryot', 'AWPer', 57, 'BR'], ['pley', 'Rifler', 56, 'BR'], ['xand', 'Entry', 57, 'BR'], ['brn', 'Support', 56, 'BR']],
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

export const teamTier = (ovr: number): 'Common' | 'Uncommon' | 'Rare' | 'Legendary' | 'Epic' | 'Mythic' | 'Wonderkid' | 'OTW' | '1 of 1' => {
  if (ovr >= 99) return '1 of 1';
  if (ovr >= 95) return 'OTW';
  if (ovr >= 93) return 'Wonderkid';
  if (ovr >= 90) return 'Mythic';
  if (ovr >= 85) return 'Legendary';
  if (ovr >= 80) return 'Epic';
  if (ovr >= 70) return 'Rare';
  if (ovr >= 55) return 'Uncommon';
  return 'Common';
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
