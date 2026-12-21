/**
 * CS2-style weapon table for the radar simulation.
 *
 * One source for price, damage, fire rate, kill reward and the kill-feed icon.
 * The engine buys and fires these weapons, the HUD and the kill feed read the
 * same entries, so a weapon shown on screen is always the one that fired.
 */
export type WeaponId =
  | 'glock'
  | 'usp'
  | 'deagle'
  | 'mac10'
  | 'mp9'
  | 'galil'
  | 'famas'
  | 'ak47'
  | 'm4a1s'
  | 'awp';

export type WeaponDef = {
  id: WeaponId;
  /** Card / kill-feed display name, e.g. "AK-47". */
  name: string;
  price: number;
  damage: number;
  /** Milliseconds between shots. */
  fireRate: number;
  killReward: number;
  icon: string;
  slot: 'pistol' | 'smg' | 'rifle' | 'sniper';
};

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  glock: { id: 'glock', name: 'Glock-18', price: 0, damage: 22, fireRate: 400, killReward: 300, icon: '/killfeed/glock18.png', slot: 'pistol' },
  usp: { id: 'usp', name: 'USP-S', price: 0, damage: 28, fireRate: 450, killReward: 300, icon: '/killfeed/usps.png', slot: 'pistol' },
  deagle: { id: 'deagle', name: 'Desert Eagle', price: 700, damage: 55, fireRate: 700, killReward: 300, icon: '/killfeed/deagle.png', slot: 'pistol' },
  mac10: { id: 'mac10', name: 'MAC-10', price: 1050, damage: 24, fireRate: 220, killReward: 600, icon: '/killfeed/mac10.png', slot: 'smg' },
  mp9: { id: 'mp9', name: 'MP9', price: 1250, damage: 23, fireRate: 200, killReward: 600, icon: '/killfeed/mp9.png', slot: 'smg' },
  galil: { id: 'galil', name: 'Galil AR', price: 1800, damage: 30, fireRate: 280, killReward: 300, icon: '/killfeed/galil.png', slot: 'rifle' },
  famas: { id: 'famas', name: 'FAMAS', price: 2050, damage: 29, fireRate: 280, killReward: 300, icon: '/killfeed/famas.png', slot: 'rifle' },
  ak47: { id: 'ak47', name: 'AK-47', price: 2700, damage: 36, fireRate: 260, killReward: 300, icon: '/killfeed/ak47.png', slot: 'rifle' },
  m4a1s: { id: 'm4a1s', name: 'M4A1-S', price: 2900, damage: 33, fireRate: 260, killReward: 300, icon: '/killfeed/m4a1s.png', slot: 'rifle' },
  awp: { id: 'awp', name: 'AWP', price: 4750, damage: 115, fireRate: 1500, killReward: 100, icon: '/killfeed/awp.png', slot: 'sniper' },
};

/** Body-shot damage per weapon name (headshots multiply by 2.5). */
export const weaponDamage = (name: string): number => {
  const entry = Object.values(WEAPONS).find((weapon) => weapon.name === name);
  return entry?.damage ?? 30;
};

export const weaponFireRate = (name: string): number => {
  const entry = Object.values(WEAPONS).find((weapon) => weapon.name === name);
  return entry?.fireRate ?? 400;
};

export const weaponKillReward = (name: string): number => {
  const entry = Object.values(WEAPONS).find((weapon) => weapon.name === name);
  return entry?.killReward ?? 300;
};

/** CS2 starting money and round money rules. */
export const START_MONEY = 800;
export const MAX_MONEY = 16000;
export const WIN_REWARD = 3250;
export const BOMB_WIN_REWARD = 3500;
export const BOMB_PLANT_BONUS = 800;
export const ARMOR_PRICE = 1000;
export const LOSS_REWARDS = [1400, 1900, 2400, 2900, 3400] as const;
export const HEADSHOT_CHANCE = 0.25;
export const HEADSHOT_MULTIPLIER = 2.5;
