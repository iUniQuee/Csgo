/**
 * Dust 2 lane waypoints measured against `public/maps/dust2.png`.
 *
 * Each point is an `[x, y]` percentage of the square radar. The routes were
 * traced through the radar's walkable (grey/teal) floor and every long segment
 * was checked against the floor mask so an agent never cuts a black wall.
 * Anchors that fall inside a wall on the radar (Long doors, the Long corner,
 * upper tunnels) are connected by the surrounding lane instead of a straight
 * line, which is why a few points sit a little inside the requested anchor.
 */
export type Dust2Point = [number, number];

// Long A: T Spawn (38,90) → Long doors (68,85) → Long corner (88,75) →
// Long (88,42) → A Site (78,18). The two wall-adjacent anchors are bridged by
// the actual long corridor on the radar.
export const DUST2_T_LONG: Dust2Point[] = [
  [38, 90],
  [62.8, 82.5],
  [64.5, 81.5],
  [65.5, 81.5],
  [67.4, 80.4],
  [71.4, 56],
  [72.5, 53.7],
  [88.5, 40.5],
  [79.5, 19.5],
  [78, 18],
];

// Mid / Catwalk (Short A): T Spawn (38,90) → Mid (47,70) → Mid doors (47,45)
// → Catwalk (62,35) → Short (66,22) → A Site (78,18).
export const DUST2_T_MID: Dust2Point[] = [
  [38, 90],
  [45.5, 85.5],
  [46.5, 46.5],
  [56.5, 39.5],
  [62.5, 37.5],
  [65.5, 28.4],
  [65.5, 26.2],
  [78, 18],
];

// B Tunnels: T Spawn (38,90) → Lower tunnels (22,75) → Upper tunnels (14,52)
// → Tunnels exit (14,28) → B Site (20,12).
export const DUST2_T_TUNNELS: Dust2Point[] = [
  [38, 90],
  [24.5, 80.5],
  [19.5, 67.5],
  [17.5, 48.5],
  [11.5, 40.5],
  [11.9, 32.5],
  [13.5, 31.4],
  [20, 12],
];

// CT rotation to A: CT Spawn (56,18) → A Site (78,18).
export const DUST2_CT_A: Dust2Point[] = [
  [57.5, 18.5],
  [78, 18],
];

// CT rotation to B via Mid Doors / B Window: CT Spawn (56,18) → Mid (47,28)
// → B Window (33,22) → B Site (20,12).
export const DUST2_CT_B: Dust2Point[] = [
  [57.5, 18.5],
  [45.5, 27.5],
  [26.7, 13.5],
  [25.5, 12.9],
  [20, 12],
];

// CT Mid hold: CT Spawn (56,18) → Mid Doors (47,28) → Mid (47,45).
export const DUST2_CT_MID: Dust2Point[] = [
  [57.5, 18.5],
  [48.5, 27.3],
  [47.3, 28.5],
  [47, 45],
];
