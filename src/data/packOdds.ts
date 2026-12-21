/**
 * The five packs' drop tables: one source for the roll and the on-screen odds.
 *
 * Every pack rolls each card independently from its bands. The chances of each
 * pack sum to 100%, and the bands are the hard limits: Daily never drops 60+,
 * Starter never 70+, Prime never 80+, Wonderkid never 93+, Legend never below 80.
 */
export type PackId = 'daily' | 'starter' | 'prime' | 'wonderkid' | 'legend';

export type PackBand = { min: number; max: number; chance: number };

export type PackOdds = {
  /** Lowest possible OVR of any card in this pack. */
  minOvr: number;
  /** Highest possible OVR of any card in this pack. */
  maxOvr: number;
  bands: readonly PackBand[];
};

export const PACK_ODDS: Record<PackId, PackOdds> = {
  // 97.0% Common 40–54 · 3.0% Uncommon 55–59 · 60+ never.
  daily: {
    minOvr: 40,
    maxOvr: 59,
    bands: [
      { min: 40, max: 54, chance: 0.97 },
      { min: 55, max: 59, chance: 0.03 },
    ],
  },
  // 91.5% Common 40–54 · 8.0% Uncommon 55–64 · 0.5% Uncommon 65–69 · 70+ never.
  starter: {
    minOvr: 40,
    maxOvr: 69,
    bands: [
      { min: 40, max: 54, chance: 0.915 },
      { min: 55, max: 64, chance: 0.08 },
      { min: 65, max: 69, chance: 0.005 },
    ],
  },
  // 55.0% Common 50–54 · 36.0% Uncommon 55–69 · 8.0% Rare 70–75 · 1.0% Rare 76–79 · 80+ never.
  prime: {
    minOvr: 50,
    maxOvr: 79,
    bands: [
      { min: 50, max: 54, chance: 0.55 },
      { min: 55, max: 69, chance: 0.36 },
      { min: 70, max: 75, chance: 0.08 },
      { min: 76, max: 79, chance: 0.01 },
    ],
  },
  // 65.0% Uncommon 60–69 · 28.0% Rare 70–79 · 6.0% Legendary 80–84 ·
  // 0.7% Epic 85–89 · 0.3% Mythic 90–92 · Wonderkid 93+, OTW, 1 OF 1 never.
  wonderkid: {
    minOvr: 60,
    maxOvr: 92,
    bands: [
      { min: 60, max: 69, chance: 0.65 },
      { min: 70, max: 79, chance: 0.28 },
      { min: 80, max: 84, chance: 0.06 },
      { min: 85, max: 89, chance: 0.007 },
      { min: 90, max: 92, chance: 0.003 },
    ],
  },
  // 51.8% Legendary 80–84 · 45.0% Epic 85–89 · 2.1% Mythic 90–92 ·
  // 0.5% Wonderkid 93–94 · 0.3% OTW 95–96 · 0.2% Major MVP 98 ·
  // 0.1% 1 of 1 99 · below 80 never.
  legend: {
    minOvr: 80,
    maxOvr: 99,
    bands: [
      { min: 80, max: 84, chance: 0.518 },
      { min: 85, max: 89, chance: 0.45 },
      { min: 90, max: 92, chance: 0.021 },
      { min: 93, max: 94, chance: 0.005 },
      { min: 95, max: 96, chance: 0.003 },
      { min: 98, max: 98, chance: 0.002 },
      { min: 99, max: 99, chance: 0.001 },
    ],
  },
};

/** Sum of one pack's chances; every pack must total exactly 100%. */
export const packOddsTotal = (id: PackId): number =>
  PACK_ODDS[id].bands.reduce((sum, band) => sum + band.chance, 0);

/** Picks the OVR band for a roll in [0, 1). */
export const rollPackBand = (id: PackId, roll = Math.random()): PackBand => {
  const bands = PACK_ODDS[id].bands;
  let cursor = 0;
  for (const band of bands) {
    cursor += band.chance;
    if (roll < cursor) return band;
  }
  return bands[bands.length - 1];
};
