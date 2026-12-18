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
 * Anchors are the CS2 overview coordinates of each map, matched to the yellow
 * bomb-zone and green spawn-zone centres drawn on the radar artwork: Mirage
 * T (87.7,36.4), CT (28.8,70.5), A (54.3,76.3), B (22.9,28.2); Ancient T
 * (48,88), CT (50,14), A (30.2,26.0), B (74.8,41.0); Anubis T (48,91), CT
 * (41,22), A (75.3,25.0), B (32.8,49.2).
 */

export type RadarPoint = [number, number];

// Mirage: CT holds A, B and the Sniper's Nest window; T attacks A (T Ramp),
// B (Apartments) and A again through Mid → Connector. The yellow bomb zones
// on the artwork are the A and B sites, and the green zones are the spawns.
export const MIRAGE_CT_A: RadarPoint[] = [
  [28.8, 70.5],
  [35.5, 77.1],
  [45.1, 77.7],
  [48.8, 77.3],
  [54.3, 76.3],
];

export const MIRAGE_CT_B: RadarPoint[] = [
  [28.8, 70.5],
  [29.5, 65.6],
  [31.1, 47.1],
  [30.5, 46.7],
  [18.0, 42.4],
  [17.6, 41.2],
  [17.6, 38.1],
  [21.3, 32.2],
  [22.9, 28.2],
];

export const MIRAGE_CT_MID: RadarPoint[] = [
  [28.8, 70.5],
  [33.6, 56.1],
  [36.5, 52.7],
  [37.3, 52.9],
  [38.7, 54.7],
];

export const MIRAGE_T_A: RadarPoint[] = [
  [87.7, 36.4],
  [84.8, 52.7],
  [74.6, 62.1],
  [73.6, 64.1],
  [73.0, 65.0],
  [67.6, 64.3],
  [66.6, 64.3],
  [54.3, 76.3],
];

export const MIRAGE_T_B: RadarPoint[] = [
  [87.7, 36.4],
  [84.0, 24.0],
  [74.8, 19.5],
  [74.0, 18.0],
  [64.5, 17.4],
  [56.4, 18.2],
  [53.3, 21.1],
  [41.2, 21.1],
  [39.8, 19.9],
  [33.2, 19.1],
  [23.6, 18.6],
  [22.9, 28.2],
];

export const MIRAGE_T_MID: RadarPoint[] = [
  [87.7, 36.4],
  [84.6, 27.1],
  [82.2, 24.6],
  [81.8, 24.4],
  [72.7, 24.4],
  [71.1, 26.0],
  [70.7, 26.6],
  [70.9, 48.0],
  [72.3, 51.0],
  [59.8, 50.8],
  [55.3, 48.6],
  [51.0, 48.6],
  [50.8, 49.6],
  [49.8, 57.2],
  [54.3, 76.3],
];


// Ancient: CT holds A, B and mid; T attacks A, B and the mid route.
export const ANCIENT_CT_A: RadarPoint[] = [
  [50.1, 14.1],
  [43.8, 20.7],
  [36.8, 21.7],
  [34.2, 24.1],
  [30.2, 26.0],
];

export const ANCIENT_CT_B: RadarPoint[] = [
  [50.1, 14.1],
  [54.6, 26.0],
  [56.6, 27.2],
  [63.8, 25.8],
  [69.5, 26.4],
  [70.3, 28.4],
  [71.6, 42.1],
  [74.2, 42.2],
  [74.8, 41.0],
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
  [30.2, 26.0],
];

export const ANCIENT_T_B: RadarPoint[] = [
  [47.9, 88.1],
  [51.3, 83.2],
  [53.4, 77.9],
  [67.3, 77.7],
  [76.7, 65.8],
  [81.4, 52.8],
  [81.0, 47.6],
  [74.8, 41.0],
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
  [74.2, 42.2],
  [74.8, 41.0],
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
