/**
 * 2026 CS2 pro portrait + roster source.
 *
 * Portrait URLs point at Liquipedia Commons files. A missing/broken URL is
 * expected at runtime: FutCard falls back to the built-in silhouette + team
 * emblem instead of showing a broken image.
 */
export type RarityBand = 'Common' | 'Uncommon' | 'Rare' | 'Epic' | 'Wonderkid' | 'Era' | 'Legendary' | 'TOTW' | 'Mythic' | 'Major MVP' | '1 of 1';

export type ProPlayer2026 = {
  name: string;
  team: string;
  ovr: number;
  role: 'Entry' | 'AWPer' | 'IGL' | 'Rifler' | 'Lurker';
  country: string;
  portrait?: string;
};

const photo = (url: string): string => url;

/** Verified 640/768px portraits served by Drop Guide's public player profiles. */
export const PRO_PORTRAITS: Record<string, string> = {
  ZywOo: photo('https://dropguidecs2.com/assets/optimized/zywoo-f41b6cd1-640.webp'),
  donk: photo('https://dropguidecs2.com/assets/optimized/donk-2069bed0-640.webp'),
  m0NESY: photo('https://dropguidecs2.com/assets/optimized/m0nesy-4b79ba1f-640.webp'),
  NiKo: photo('https://dropguidecs2.com/assets/optimized/niko-a5bb37e8-640.webp'),
  ropz: photo('https://dropguidecs2.com/assets/optimized/ropz-a139cf33-640.webp'),
  s1mple: photo('https://dropguidecs2.com/assets/optimized/s1mple-0269fcfa-640.webp'),
  sh1ro: photo('https://dropguidecs2.com/assets/optimized/sh1ro-portrait-v2-1c6e5560-640.webp'),
  b1t: photo('https://dropguidecs2.com/assets/optimized/b1t-portrait-v2-6f73be0e-640.webp'),
  KSCERATO: photo('https://dropguidecs2.com/assets/optimized/kscerato-portrait-v2-ff0ffa61-640.webp'),
  FalleN: photo('https://dropguidecs2.com/assets/optimized/fallen-557fb51d-640.webp'),
  YEKINDAR: photo('https://dropguidecs2.com/assets/optimized/yekindar-portrait-v2-2c8f3763-640.webp'),
  molodoy: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/molodoy-768.webp'),
  Spinx: photo('https://dropguidecs2.com/assets/optimized/spinx-portrait-v2-1aea49b5-640.webp'),
  xertioN: photo('https://dropguidecs2.com/assets/optimized/xertion-portrait-v2-a5931eac-640.webp'),
  torzsi: photo('https://dropguidecs2.com/assets/optimized/torzsi-portrait-v2-dd59331d-640.webp'),
  flameZ: photo('https://dropguidecs2.com/assets/optimized/flamez-ca849e6b-640.webp'),
  broky: photo('https://dropguidecs2.com/assets/optimized/broky-f1e2187b-640.webp'),
  XANTARES: photo('https://dropguidecs2.com/assets/optimized/xantares-fd737603-640.webp'),
  Jimpphat: photo('https://dropguidecs2.com/assets/optimized/jimpphat-portrait-v2-bb98f101-640.webp'),
  Techno4K: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/techno-768.webp'),
  '910': photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/910-768.webp'),
  bLitz: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/blitz-768.webp'),
  Senzu: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/senzu-768.webp'),
  mzinho: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/mzinho-768.webp'),
  karrigan: photo('https://dropguidecs2.com/assets/optimized/karrigan-759e741f-640.webp'),
  Aleksib: photo('https://dropguidecs2.com/assets/optimized/aleksib-579c352b-640.webp'),
  apEX: photo('https://dropguidecs2.com/assets/optimized/apex-dfbd72fd-640.webp'),
  rain: photo('https://dropguidecs2.com/assets/optimized/rain-493b99cb-640.webp'),
  Twistzz: photo('https://dropguidecs2.com/assets/optimized/twistzz-cd90f7d2-640.webp'),
  EliGE: photo('https://dropguidecs2.com/assets/optimized/elige-21e9107a-640.webp'),
  cadiaN: photo('https://dropguidecs2.com/assets/optimized/cadian-portrait-v2-990029d5-640.webp'),
  Jame: photo('https://dropguidecs2.com/assets/optimized/jame-portrait-v2-96048606-640.webp'),
  'huNter-': photo('https://dropguidecs2.com/assets/optimized/hunter-portrait-v2-f81ba75f-640.webp'),
  stavn: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/stavn-768.webp'),
  jabbi: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/jabbi-768.webp'),
  frozen: photo('https://dropguidecs2.com/assets/optimized/frozen-portrait-v2-d658cf9a-640.webp'),
  mezii: photo('https://dropguidecs2.com/assets/optimized/mezii-portrait-v2-bd3fe0a9-640.webp'),
  Magisk: photo('https://dropguidecs2.com/assets/optimized/magisk-portrait-v2-37fafdd1-640.webp'),
  yuurih: photo('https://dropguidecs2.com/assets/optimized/yuurih-portrait-v2-076f35d9-640.webp'),
  zont1x: photo('https://dropguidecs2.com/assets/optimized/zont1x-portrait-v2-4312abc1-640.webp'),
  tN1R: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/tn1r-768.webp'),
  PR: photo('https://dropguidecs2.com/assets/player-illustrations/portraits-20261024/pr-768.webp'),
  device: photo('https://dropguidecs2.com/assets/optimized/dev1ce-69f6beff-640.webp'),
};

/** The 2026 roster / ratings used to replace the legacy seed rows. */
export const PRO_PLAYERS_2026: ProPlayer2026[] = [
  { name: 'ZywOo', team: 'Team Vitality', ovr: 97, role: 'AWPer', country: 'FR' },
  { name: 'ropz', team: 'Team Vitality', ovr: 92, role: 'Rifler', country: 'EE' },
  { name: 'flameZ', team: 'Team Vitality', ovr: 89, role: 'Entry', country: 'IL' },
  { name: 'mezii', team: 'Team Vitality', ovr: 86, role: 'IGL', country: 'GB' },
  { name: 'm0NESY', team: 'Team Falcons', ovr: 95, role: 'AWPer', country: 'RU' },
  { name: 'NiKo', team: 'Team Falcons', ovr: 93, role: 'Rifler', country: 'BA' },
  { name: 'karrigan', team: 'Team Falcons', ovr: 82, role: 'IGL', country: 'DK' },
  { name: 'molodoy', team: 'FURIA', ovr: 93, role: 'AWPer', country: 'KZ' },
  { name: 'KSCERATO', team: 'FURIA', ovr: 92, role: 'Lurker', country: 'BR' },
  { name: 'YEKINDAR', team: 'FURIA', ovr: 90, role: 'Entry', country: 'LV' },
  { name: 'yuurih', team: 'FURIA', ovr: 88, role: 'Rifler', country: 'BR' },
  { name: 'FalleN', team: 'FURIA', ovr: 90, role: 'IGL', country: 'BR' },
  { name: 'donk', team: 'Team Spirit', ovr: 96, role: 'Entry', country: 'RU' },
  { name: 'sh1ro', team: 'Team Spirit', ovr: 92, role: 'AWPer', country: 'RU' },
  { name: 'zont1x', team: 'Team Spirit', ovr: 87, role: 'Rifler', country: 'UA' },
  { name: 'tN1R', team: 'Team Spirit', ovr: 83, role: 'IGL', country: 'BY' },
  { name: 'Spinx', team: 'MOUZ', ovr: 91, role: 'Rifler', country: 'IL' },
  { name: 'xertioN', team: 'MOUZ', ovr: 92, role: 'Lurker', country: 'IL' },
  { name: 'torzsi', team: 'MOUZ', ovr: 91, role: 'AWPer', country: 'HU' },
  { name: 'PR', team: 'MOUZ', ovr: 88, role: 'IGL', country: 'PL' },
  { name: 's1mple', team: 'BC.Game', ovr: 91, role: 'AWPer', country: 'UA' },
  { name: 'Magisk', team: 'BC.Game', ovr: 82, role: 'IGL', country: 'DK' },
  { name: 'Senzu', team: 'BC.Game', ovr: 88, role: 'Rifler', country: 'MN' },
  { name: 'mzinho', team: 'BC.Game', ovr: 87, role: 'Entry', country: 'MN' },
  { name: 'device', team: '100 Thieves', ovr: 90, role: 'AWPer', country: 'DK' },
  { name: 'b1t', team: 'NAVI', ovr: 89, role: 'Rifler', country: 'UA' },
  { name: 'w0nderful', team: 'NAVI', ovr: 88, role: 'AWPer', country: 'UA' },
  { name: 'Aleksib', team: 'NAVI', ovr: 85, role: 'IGL', country: 'FI' },
  { name: 'Jimpphat', team: 'Aurora', ovr: 86, role: 'Lurker', country: 'FI' },
  { name: 'XANTARES', team: 'Aurora', ovr: 90, role: 'Entry', country: 'TR' },
  { name: 'broky', team: 'FaZe Clan', ovr: 88, role: 'AWPer', country: 'LV' },
  { name: 'frozen', team: 'FaZe Clan', ovr: 88, role: 'Rifler', country: 'SK' },
  { name: 'Twistzz', team: 'FaZe Clan', ovr: 87, role: 'Entry', country: 'CA' },
  { name: 'rain', team: 'FaZe Clan', ovr: 84, role: 'Rifler', country: 'NO' },
  { name: 'Techno4K', team: 'The MongolZ', ovr: 88, role: 'Entry', country: 'MN' },
  { name: '910', team: 'The MongolZ', ovr: 86, role: 'IGL', country: 'MN' },
  { name: 'bLitz', team: 'The MongolZ', ovr: 85, role: 'Rifler', country: 'MN' },
  { name: 'fury5k', team: 'Eruption', ovr: 74, role: 'Rifler', country: 'MN' },
  { name: 'ROUX', team: 'Chinggis Warriors', ovr: 76, role: 'Entry', country: 'MN' },
  { name: 'apEX', team: 'Team Vitality', ovr: 84, role: 'IGL', country: 'FR' },
  { name: 'EliGE', team: 'Team Liquid', ovr: 87, role: 'Entry', country: 'US' },
  { name: 'cadiaN', team: 'Team Liquid', ovr: 85, role: 'AWPer', country: 'DK' },
  { name: 'Jame', team: 'PARIVISION', ovr: 88, role: 'AWPer', country: 'RU' },
  { name: 'huNter-', team: 'G2 Esports', ovr: 87, role: 'IGL', country: 'BA' },
  { name: 'stavn', team: 'NiP', ovr: 85, role: 'Rifler', country: 'DK' },
  { name: 'jabbi', team: 'NiP', ovr: 84, role: 'Rifler', country: 'DK' },
];

const PRO_BY_NAME = new Map(PRO_PLAYERS_2026.map((player) => [player.name.toLowerCase(), player]));

export const proOverrideFor = (name: string): ProPlayer2026 | undefined => PRO_BY_NAME.get(name.trim().toLowerCase());

export const proPortraitFor = (name: string): string | undefined => PRO_PORTRAITS[name] ?? PRO_PORTRAITS[PRO_PLAYERS_2026.find((player) => player.name.toLowerCase() === name.trim().toLowerCase())?.name ?? ''];

/** Transform the legacy 50–96 seed into the 40–97 progression ladder. */
export const scaleLegacyOvr = (ovr: number): number => {
  const value = Math.max(40, Math.min(97, Math.round(ovr)));
  if (value >= 94) return Math.min(97, 95 + (value - 94));
  if (value >= 91) return Math.min(94, 90 + (value - 91));
  if (value >= 86) return Math.min(89, 87 + (value - 86));
  if (value >= 78) return Math.min(86, 80 + Math.round(((value - 78) / 7) * 6));
  if (value >= 68) return Math.min(79, 68 + Math.round(((value - 68) / 9) * 11));
  if (value >= 58) return Math.min(67, 55 + Math.round(((value - 58) / 9) * 12));
  return Math.min(54, 40 + Math.round(((value - 50) / 7) * 14));
};

export const rarityForOvr = (ovr: number): RarityBand => {
  if (ovr >= 95) return '1 of 1';
  if (ovr >= 90) return 'Mythic';
  if (ovr >= 87) return 'Legendary';
  if (ovr >= 80) return 'Epic';
  if (ovr >= 68) return 'Rare';
  if (ovr >= 55) return 'Uncommon';
  return 'Common';
};

/** Stable serial stamp so the same card always shows the same collectible number. */
export const serialFor = (ovr: number, seed: number): string | undefined => {
  if (ovr >= 95) return '1 OF 1';
  if (ovr >= 90) return `#${String((seed % 50) + 1).padStart(2, '0')}/50`;
  if (ovr >= 87) return `#${String((seed % 100) + 1).padStart(3, '0')}/100`;
  return undefined;
};
