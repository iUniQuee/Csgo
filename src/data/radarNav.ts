/**
 * Wall-aware lane waypoints for the Mirage, Ancient and Anubis radars.
 *
 * Each point is an `[x, y]` percentage of the square radar artwork in
 * `public/maps/*.png`. The polylines were traced with a clearance-aware A*
 * over each image's alpha mask, so an agent following a lane only travels on
 * visible floor and keeps clear of the black walls. Routes join at the spawns,
 * the A/B sites and the mid hold, which lets the runtime Dijkstra re-path
 * rotations, post-plant retakes and molotov retreats without cutting a wall.
 *
 * Requested anchors (kept exactly in the map config): Mirage T (88,36),
 * CT (11,74), A (78,74), B (46,22); Ancient T (48,88), CT (50,14), A (31,25),
 * B (75,44); Anubis T (48,91), CT (41,22), A (74,25), B (31,52). Mirage's CT
 * anchor falls outside this radar crop's floor, so its routes start at the
 * nearest walkable point on the CT-spawn lane (23.5,73.0).
 */

export type RadarPoint = [number, number];

// Mirage: CT holds A, B and mid; T attacks A, B and the mid route.
// A site is the bottom-right site (entered from T Spawn via A Ramp / Palace),
// B site is the top site (entered from B Apartments), matching the map art.
export const MIRAGE_CT_A: RadarPoint[] = [
  [23.5, 73.0],
  [33.9, 73.2],
  [35.2, 77.3],
  [38.7, 77.9],
  [46.6, 78.1],
  [63.2, 75.1],
  [65.6, 78.9],
  [68.9, 78.3],
  [71.0, 74.0],
  [78.1, 74.0],
];

export const MIRAGE_CT_B: RadarPoint[] = [
  [23.5, 73.0],
  [30.1, 65.9],
  [31.3, 47.2],
  [26.0, 41.3],
  [25.4, 38.4],
  [32.9, 19.4],
  [34.2, 18.8],
  [40.5, 20.0],
  [45.0, 21.7],
  [46.0, 21.9],
];

export const MIRAGE_CT_MID: RadarPoint[] = [
  [23.5, 73.0],
  [30.1, 65.9],
  [35.4, 50.7],
  [37.2, 52.4],
  [39.1, 51.3],
  [40.3, 49.1],
  [40.9, 46.8],
  [50.1, 45.0],
];

export const MIRAGE_T_A: RadarPoint[] = [
  [88.1, 36.0],
  [88.8, 60.5],
  [84.9, 62.0],
  [83.2, 62.0],
  [82.4, 64.0],
  [81.6, 71.6],
  [78.1, 74.0],
];

export const MIRAGE_T_B: RadarPoint[] = [
  [88.1, 36.0],
  [85.1, 27.8],
  [81.4, 23.9],
  [74.8, 19.2],
  [74.6, 18.2],
  [68.7, 17.2],
  [60.7, 17.4],
  [52.4, 21.7],
  [46.0, 21.9],
];

export const MIRAGE_T_MID: RadarPoint[] = [
  [88.1, 36.0],
  [85.1, 27.8],
  [81.4, 23.9],
  [73.0, 24.3],
  [70.5, 27.0],
  [64.8, 44.0],
  [51.1, 48.7],
  [50.3, 50.7],
  [50.7, 58.7],
  [53.8, 64.0],
  [65.8, 78.9],
  [68.9, 78.3],
  [70.8, 74.6],
  [78.1, 74.0],
];


// Ancient: CT holds A, B and mid; T attacks A, B and the mid route.
export const ANCIENT_CT_A: RadarPoint[] = [
  [50.1, 14.1],
  [43.8, 20.7],
  [36.8, 21.7],
  [34.2, 24.1],
  [30.9, 25.0],
];

export const ANCIENT_CT_B: RadarPoint[] = [
  [50.1, 14.1],
  [54.6, 26.0],
  [56.6, 27.2],
  [63.8, 25.8],
  [69.5, 26.4],
  [70.3, 28.4],
  [71.6, 42.1],
  [75.0, 44.0],
];

export const ANCIENT_CT_MID: RadarPoint[] = [
  [50.1, 14.1],
  [52.8, 24.1],
  [48.3, 28.8],
  [47.6, 31.9],
  [49.1, 41.7],
  [49.5, 42.1],
];

export const ANCIENT_T_A: RadarPoint[] = [
  [47.9, 88.1],
  [51.3, 83.2],
  [50.3, 81.2],
  [34.8, 70.8],
  [35.2, 58.7],
  [36.2, 58.3],
  [45.0, 57.7],
  [44.8, 48.5],
  [41.7, 46.0],
  [34.8, 44.4],
  [31.3, 40.7],
  [30.9, 25.0],
];

export const ANCIENT_T_B: RadarPoint[] = [
  [47.9, 88.1],
  [51.3, 83.2],
  [53.4, 77.9],
  [67.3, 77.7],
  [76.7, 65.8],
  [81.4, 52.8],
  [81.0, 47.6],
  [75.0, 44.0],
];

export const ANCIENT_T_MID: RadarPoint[] = [
  [47.9, 88.1],
  [51.3, 83.2],
  [50.3, 81.2],
  [34.8, 70.8],
  [35.2, 58.7],
  [36.2, 58.3],
  [46.8, 57.5],
  [47.7, 30.3],
  [49.3, 27.4],
  [66.3, 26.0],
  [69.7, 26.6],
  [70.3, 29.9],
  [71.6, 42.1],
  [75.0, 44.0],
];


// Anubis: CT holds A, B and mid; T attacks A, B and the mid route.
export const ANUBIS_CT_A: RadarPoint[] = [
  [41.1, 21.9],
  [51.1, 14.3],
  [56.2, 14.7],
  [57.1, 16.6],
  [59.7, 22.5],
  [65.9, 25.6],
  [74.0, 25.0],
];

export const ANUBIS_CT_B: RadarPoint[] = [
  [41.1, 21.9],
  [37.8, 28.0],
  [35.0, 33.9],
  [32.1, 34.6],
  [30.9, 36.6],
  [29.7, 49.1],
  [30.9, 52.1],
];

export const ANUBIS_CT_MID: RadarPoint[] = [
  [41.1, 21.9],
  [48.5, 26.8],
  [50.5, 33.7],
  [55.0, 33.5],
  [55.8, 35.2],
  [54.6, 45.2],
  [52.6, 46.0],
  [50.1, 46.2],
];

export const ANUBIS_T_A: RadarPoint[] = [
  [47.9, 91.0],
  [61.6, 85.3],
  [61.6, 76.1],
  [52.1, 65.8],
  [50.7, 61.6],
  [52.1, 59.9],
  [66.5, 57.1],
  [76.5, 46.0],
  [80.4, 45.6],
  [82.6, 39.9],
  [83.2, 35.2],
  [74.0, 25.0],
];

export const ANUBIS_T_B: RadarPoint[] = [
  [47.9, 91.0],
  [35.6, 84.9],
  [32.9, 81.8],
  [46.0, 66.7],
  [49.9, 62.8],
  [49.3, 60.5],
  [45.8, 59.9],
  [41.7, 59.9],
  [37.4, 56.0],
  [31.9, 54.0],
  [30.9, 52.1],
];

export const ANUBIS_T_MID: RadarPoint[] = [
  [47.9, 91.0],
  [61.6, 85.3],
  [61.6, 76.1],
  [50.9, 64.4],
  [51.3, 46.0],
  [54.4, 45.4],
  [60.7, 37.8],
  [66.1, 37.4],
  [74.0, 25.0],
];
