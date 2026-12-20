// supabase/functions/league-round-replay/index.ts
import { createClient } from "npm:@supabase/supabase-js@2";

// supabase/functions/_shared/radarReplay.js
var STAT_WEIGHTS = { aim: 0.38, rfl: 0.22, sns: 0.18, clt: 0.12, ovr: 0.1 };
var AWP_EDGE = 4;
var LAST_MAN_CLT_WEIGHT = 0.12;
var CHEM_POWER_PER_25 = 1;
var COACH_POWER_PER_POINT = 0.8;
var DUEL_POWER_SCALE = 22;
var clamp = (value, min, max) => Math.min(max, Math.max(min, value));
var ROLE_EDGE = { Entry: 0, AWPer: 0, IGL: 0, Rifler: 0, Lurker: 0 };
var slotForRole = (role) => {
  if (role === "AWPer" || role === "Entry" || role === "IGL" || role === "Rifler" || role === "Lurker") return role;
  if (role === "Support") return "Lurker";
  return "Rifler";
};
var ROLE_FIT = {
  Entry: { Entry: 1, AWPer: 0.88, IGL: 0.86, Rifler: 0.92, Lurker: 0.88 },
  AWPer: { Entry: 0.86, AWPer: 1, IGL: 0.82, Rifler: 0.9, Lurker: 0.84 },
  IGL: { Entry: 0.88, AWPer: 0.84, IGL: 1, Rifler: 0.9, Lurker: 0.9 },
  Rifler: { Entry: 0.94, AWPer: 0.88, IGL: 0.88, Rifler: 1, Lurker: 0.92 },
  Lurker: { Entry: 0.86, AWPer: 0.84, IGL: 0.86, Rifler: 0.92, Lurker: 1 }
};
var roleFit = (role, slot) => ROLE_FIT[slotForRole(role)][slotForRole(slot)] ?? 1;
var slotPower = (player, slot, lastMan = false) => {
  const position = slotForRole(slot);
  const fit = roleFit(player.role, position);
  const base = player.aim * STAT_WEIGHTS.aim + player.rfl * STAT_WEIGHTS.rfl + player.sns * STAT_WEIGHTS.sns + player.clt * STAT_WEIGHTS.clt + player.ovr * STAT_WEIGHTS.ovr;
  const roleEdge = fit === 1 ? ROLE_EDGE[slotForRole(player.role)] : 0;
  return base * fit + roleEdge + (lastMan ? clamp(player.clt, 0, 99) * LAST_MAN_CLT_WEIGHT : 0);
};
var chemistryPower = (chemistry) => clamp(Number.isFinite(chemistry) ? chemistry : 0, 0, 100) / 25 * CHEM_POWER_PER_25;
var coachPower = (coachTactical) => clamp(Number.isFinite(coachTactical) ? coachTactical : 0, 0, 20) * COACH_POWER_PER_POINT;
var chanceFromPower = (attacker, defender, scale = DUEL_POWER_SCALE) => 1 / (1 + Math.pow(10, -((attacker || 50) - (defender || 50)) / Math.max(1, scale)));
var SUPPORT_ROLES = ["IGL", "Lurker"];
var stanceWinEdge = (stance, role, clutch = false, counter = false) => {
  let edge = counter ? 0.03 : 0;
  if (stance === "Aggressive") edge += clutch ? -0.02 : 0.04;
  else if (stance === "Defensive") {
    edge += (clutch ? 0.04 : 0) + (SUPPORT_ROLES.includes(slotForRole(role)) ? 0.04 : 0);
  }
  return edge;
};
var hashString = (value) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};
var mulberry32 = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = state + 1831565813 >>> 0;
    let t = state;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
};
var matchSeed = (matchId, season, round, lineups = "") => hashString(`${matchId}|s${season}|r${round}|${lineups}`);
var DUST2_T_LONG = [
  [38, 90],
  [62.8, 82.5],
  [64.5, 81.5],
  [65.5, 81.5],
  [67.4, 80.4],
  [71.4, 56],
  [72.5, 53.7],
  [88.5, 40.5],
  [79.5, 19.5],
  [78, 18]
];
var DUST2_T_MID = [
  [38, 90],
  [45.5, 85.5],
  [46.5, 46.5],
  [56.5, 39.5],
  [62.5, 37.5],
  [65.5, 28.4],
  [65.5, 26.2],
  [78, 18]
];
var DUST2_T_TUNNELS = [
  [38, 90],
  [24.5, 80.5],
  [19.5, 67.5],
  [17.5, 48.5],
  [11.5, 40.5],
  [11.9, 32.5],
  [13.5, 31.4],
  [20, 12]
];
var DUST2_CT_A = [
  [57.5, 18.5],
  [78, 18]
];
var DUST2_CT_B = [
  [57.5, 18.5],
  [45.5, 27.5],
  [26.7, 13.5],
  [25.5, 12.9],
  [20, 12]
];
var DUST2_CT_MID = [
  [57.5, 18.5],
  [48.5, 27.3],
  [47.3, 28.5],
  [47, 45]
];
var MIRAGE_CT_A = [
  [28.8, 70.5],
  [35.5, 77.1],
  [45.1, 77.7],
  [48.8, 77.3],
  [54.3, 76.3]
];
var MIRAGE_CT_B = [
  [28.8, 70.5],
  [29.5, 65.6],
  [31.1, 47.1],
  [30.5, 46.7],
  [18, 42.4],
  [17.6, 41.2],
  [17.6, 38.1],
  [21.3, 32.2],
  [22.9, 28.2]
];
var MIRAGE_CT_MID = [
  [28.8, 70.5],
  [33.6, 56.1],
  [36.5, 52.7],
  [37.3, 52.9],
  [38.7, 54.7]
];
var MIRAGE_T_A = [
  [87.7, 36.4],
  [84.8, 52.7],
  [74.6, 62.1],
  [73.6, 64.1],
  [73, 65],
  [67.6, 64.3],
  [66.6, 64.3],
  [54.3, 76.3]
];
var MIRAGE_T_B = [
  [87.7, 36.4],
  [84, 24],
  [74.8, 19.5],
  [74, 18],
  [64.5, 17.4],
  [56.4, 18.2],
  [53.3, 21.1],
  [41.2, 21.1],
  [39.8, 19.9],
  [33.2, 19.1],
  [23.6, 18.6],
  [22.9, 28.2]
];
var MIRAGE_T_MID = [
  [87.7, 36.4],
  [84.6, 27.1],
  [82.2, 24.6],
  [81.8, 24.4],
  [72.7, 24.4],
  [71.1, 26],
  [70.7, 26.6],
  [70.9, 48],
  [72.3, 51],
  [59.8, 50.8],
  [55.3, 48.6],
  [51, 48.6],
  [50.8, 49.6],
  [49.8, 57.2],
  [54.3, 76.3]
];
var ANCIENT_CT_A = [
  [50.1, 14.1],
  [43.8, 20.7],
  [36.8, 21.7],
  [34.2, 24.1],
  [30.2, 26]
];
var ANCIENT_CT_B = [
  [50.1, 14.1],
  [54.6, 26],
  [56.6, 27.2],
  [63.8, 25.8],
  [69.5, 26.4],
  [70.3, 28.4],
  [71.6, 42.1],
  [74.8, 41]
];
var ANCIENT_CT_MID = [
  [50.1, 14.1],
  [52.8, 24.1],
  [48.3, 28.8],
  [47.6, 31.9],
  [49.1, 41.7],
  [49.5, 42.1]
];
var ANCIENT_T_A = [
  [47.9, 88.1],
  [51.3, 83.2],
  [50.3, 81.2],
  [34.8, 70.8],
  [35.2, 58.7],
  [36.2, 58.3],
  [45, 57.7],
  [44.8, 48.5],
  [41.7, 46],
  [34.8, 44.4],
  [31.3, 40.7],
  [30.2, 26]
];
var ANCIENT_T_B = [
  [47.9, 88.1],
  [51.3, 83.2],
  [53.4, 77.9],
  [67.3, 77.7],
  [76.7, 65.8],
  [81.4, 52.8],
  [81, 47.6],
  [74.8, 41]
];
var ANCIENT_T_MID = [
  [47.9, 88.1],
  [51.3, 83.2],
  [50.3, 81.2],
  [34.8, 70.8],
  [35.2, 58.7],
  [36.2, 58.3],
  [46.8, 57.5],
  [47.7, 30.3],
  [49.3, 27.4],
  [66.3, 26],
  [69.7, 26.6],
  [70.3, 29.9],
  [71.6, 42.1],
  [74.8, 41]
];
var ANUBIS_CT_A = [
  [41.1, 21.9],
  [51.1, 14.3],
  [56.2, 14.7],
  [57.1, 16.6],
  [59.7, 22.5],
  [65.9, 25.6],
  [74, 25]
];
var ANUBIS_CT_B = [
  [41.1, 21.9],
  [37.8, 28],
  [35, 33.9],
  [32.1, 34.6],
  [30.9, 36.6],
  [29.7, 49.1],
  [30.9, 52.1]
];
var ANUBIS_CT_MID = [
  [41.1, 21.9],
  [48.5, 26.8],
  [50.5, 33.7],
  [55, 33.5],
  [55.8, 35.2],
  [54.6, 45.2],
  [52.6, 46],
  [50.1, 46.2]
];
var ANUBIS_T_A = [
  [47.9, 91],
  [61.6, 85.3],
  [61.6, 76.1],
  [52.1, 65.8],
  [50.7, 61.6],
  [52.1, 59.9],
  [66.5, 57.1],
  [76.5, 46],
  [80.4, 45.6],
  [82.6, 39.9],
  [83.2, 35.2],
  [74, 25]
];
var ANUBIS_T_B = [
  [47.9, 91],
  [35.6, 84.9],
  [32.9, 81.8],
  [46, 66.7],
  [49.9, 62.8],
  [49.3, 60.5],
  [45.8, 59.9],
  [41.7, 59.9],
  [37.4, 56],
  [31.9, 54],
  [30.9, 52.1]
];
var ANUBIS_T_MID = [
  [47.9, 91],
  [61.6, 85.3],
  [61.6, 76.1],
  [50.9, 64.4],
  [51.3, 46],
  [54.4, 45.4],
  [60.7, 37.8],
  [66.1, 37.4],
  [74, 25]
];
var p = (x, y) => ({ x, y });
var toRoute = (points) => points.map(([x, y]) => p(x, y));
var buildNavGraph = (...routes) => {
  const nodes = [];
  const edges = [];
  const index = /* @__PURE__ */ new Map();
  const nodeFor = (point) => {
    const key = `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
    const found = index.get(key);
    if (found !== void 0) return found;
    const next = nodes.length;
    nodes.push(point);
    index.set(key, next);
    return next;
  };
  routes.forEach((route) => route.forEach((point, position) => {
    const current = nodeFor(point);
    if (position === 0) return;
    const previous = nodeFor(route[position - 1]);
    if (previous !== current) edges.push([previous, current]);
  }));
  return { nodes, edges };
};
var DUST2_T_LONG_ROUTE = toRoute(DUST2_T_LONG);
var DUST2_T_MID_ROUTE = toRoute(DUST2_T_MID);
var DUST2_T_TUNNELS_ROUTE = toRoute(DUST2_T_TUNNELS);
var DUST2_CT_A_ROUTE = toRoute(DUST2_CT_A);
var DUST2_CT_B_ROUTE = toRoute(DUST2_CT_B);
var DUST2_CT_MID_ROUTE = toRoute(DUST2_CT_MID);
var DUST2_NAV = buildNavGraph(
  DUST2_T_LONG_ROUTE,
  DUST2_T_MID_ROUTE,
  DUST2_T_TUNNELS_ROUTE,
  DUST2_CT_A_ROUTE,
  DUST2_CT_B_ROUTE,
  DUST2_CT_MID_ROUTE
);
var MIRAGE_CT_A_ROUTE = toRoute(MIRAGE_CT_A);
var MIRAGE_CT_B_ROUTE = toRoute(MIRAGE_CT_B);
var MIRAGE_CT_MID_ROUTE = toRoute(MIRAGE_CT_MID);
var MIRAGE_T_A_ROUTE = toRoute(MIRAGE_T_A);
var MIRAGE_T_B_ROUTE = toRoute(MIRAGE_T_B);
var MIRAGE_T_MID_ROUTE = toRoute(MIRAGE_T_MID);
var MIRAGE_NAV = buildNavGraph(
  MIRAGE_CT_A_ROUTE,
  MIRAGE_CT_B_ROUTE,
  MIRAGE_CT_MID_ROUTE,
  MIRAGE_T_A_ROUTE,
  MIRAGE_T_B_ROUTE,
  MIRAGE_T_MID_ROUTE
);
var ANCIENT_CT_A_ROUTE = toRoute(ANCIENT_CT_A);
var ANCIENT_CT_B_ROUTE = toRoute(ANCIENT_CT_B);
var ANCIENT_CT_MID_ROUTE = toRoute(ANCIENT_CT_MID);
var ANCIENT_T_A_ROUTE = toRoute(ANCIENT_T_A);
var ANCIENT_T_B_ROUTE = toRoute(ANCIENT_T_B);
var ANCIENT_T_MID_ROUTE = toRoute(ANCIENT_T_MID);
var ANCIENT_NAV = buildNavGraph(
  ANCIENT_CT_A_ROUTE,
  ANCIENT_CT_B_ROUTE,
  ANCIENT_CT_MID_ROUTE,
  ANCIENT_T_A_ROUTE,
  ANCIENT_T_B_ROUTE,
  ANCIENT_T_MID_ROUTE
);
var ANUBIS_CT_A_ROUTE = toRoute(ANUBIS_CT_A);
var ANUBIS_CT_B_ROUTE = toRoute(ANUBIS_CT_B);
var ANUBIS_CT_MID_ROUTE = toRoute(ANUBIS_CT_MID);
var ANUBIS_T_A_ROUTE = toRoute(ANUBIS_T_A);
var ANUBIS_T_B_ROUTE = toRoute(ANUBIS_T_B);
var ANUBIS_T_MID_ROUTE = toRoute(ANUBIS_T_MID);
var ANUBIS_NAV = buildNavGraph(
  ANUBIS_CT_A_ROUTE,
  ANUBIS_CT_B_ROUTE,
  ANUBIS_CT_MID_ROUTE,
  ANUBIS_T_A_ROUTE,
  ANUBIS_T_B_ROUTE,
  ANUBIS_T_MID_ROUTE
);
var MAPS = {
  Mirage: {
    name: "Mirage",
    image: "/maps/mirage.png",
    areas: [],
    walls: [],
    // Every point below is the CS2 overview coordinate, matched to the
    // yellow bomb zones and green spawn zones on the radar artwork.
    labels: [
      { x: 87.7, y: 29, text: "T SPAWN", tone: "spawn" },
      { x: 28.8, y: 61.6, text: "CT SPAWN", tone: "spawn" },
      { x: 54.3, y: 71.9, text: "A SITE", tone: "site" },
      { x: 22.9, y: 22.7, text: "B SITE", tone: "site" },
      { x: 59.9, y: 50.8, text: "MID", tone: "muted" },
      { x: 38.7, y: 54.7, text: "WINDOW", tone: "muted" },
      { x: 49.9, y: 57.4, text: "CONNECTOR", tone: "muted" },
      { x: 73.1, y: 65.2, text: "A RAMP", tone: "muted" },
      { x: 86.5, y: 60.1, text: "PALACE", tone: "muted", rotate: -90 },
      { x: 23.8, y: 18.6, text: "B APARTMENTS", tone: "muted" }
    ],
    spawns: { ct: p(28.8, 70.5), t: p(87.7, 36.4) },
    sites: { A: p(54.3, 76.3), B: p(22.9, 28.2) },
    siteBoxes: {
      A: { x0: 50.8, y0: 73.6, x1: 57.8, y1: 79.1 },
      B: { x0: 19.4, y0: 24.4, x1: 26.6, y1: 32 }
    },
    ctRoutes: { A: MIRAGE_CT_A_ROUTE, B: MIRAGE_CT_B_ROUTE, mid: MIRAGE_CT_MID_ROUTE },
    tRoutes: { A: MIRAGE_T_A_ROUTE, B: MIRAGE_T_B_ROUTE, mid: MIRAGE_T_MID_ROUTE },
    // Hold angles follow the swapped sites: A looks toward Palace, B toward apps.
    holdAngles: { A: 20, B: 160, mid: 90 },
    nav: MIRAGE_NAV
  },
  Ancient: {
    name: "Ancient",
    image: "/maps/ancient.png",
    areas: [],
    walls: [],
    labels: [
      { x: 48.4, y: 85, text: "T SPAWN", tone: "spawn" },
      { x: 50.6, y: 11, text: "CT SPAWN", tone: "spawn" },
      { x: 30.2, y: 27.2, text: "A SITE", tone: "site" },
      { x: 74.8, y: 41, text: "B SITE", tone: "site" },
      { x: 50, y: 50, text: "MID", tone: "muted" },
      { x: 62, y: 46, text: "DONUT", tone: "muted" },
      { x: 37, y: 28, text: "A MAIN", tone: "muted" },
      { x: 67, y: 50, text: "B RAMP", tone: "muted" },
      { x: 34, y: 44, text: "CAVE", tone: "muted" }
    ],
    spawns: { ct: p(50.6, 15.1), t: p(48.4, 86.5) },
    sites: { A: p(30.2, 26), B: p(74.8, 41) },
    siteBoxes: {
      A: { x0: 26.4, y0: 23.5, x1: 34, y1: 28.5 },
      B: { x0: 70.3, y0: 38.2, x1: 79.3, y1: 43.8 }
    },
    ctRoutes: { A: ANCIENT_CT_A_ROUTE, B: ANCIENT_CT_B_ROUTE, mid: ANCIENT_CT_MID_ROUTE },
    tRoutes: { A: ANCIENT_T_A_ROUTE, B: ANCIENT_T_B_ROUTE, mid: ANCIENT_T_MID_ROUTE },
    holdAngles: { A: 160, B: 20, mid: 90 },
    nav: ANCIENT_NAV
  },
  Dust2: {
    name: "Dust 2",
    // Official CS2 radar texture. The vector floor is deliberately omitted so
    // the image itself is the exact 1:1 backdrop and the two never disagree.
    image: "/maps/dust2.png",
    areas: [],
    walls: [],
    labels: [
      { x: 79.4, y: 11.4, text: "A SITE", tone: "site" },
      { x: 20.7, y: 6.2, text: "B SITE", tone: "site" },
      { x: 45, y: 54, text: "MID", tone: "muted", rotate: -90 },
      { x: 83, y: 58, text: "LONG A", tone: "muted", rotate: -90 },
      { x: 62, y: 32, text: "CATWALK", tone: "muted" },
      { x: 18, y: 60, text: "TUNNELS", tone: "muted", rotate: -90 },
      { x: 60.9, y: 12.4, text: "CT SPAWN", tone: "spawn" },
      { x: 38.1, y: 95.5, text: "T SPAWN", tone: "spawn" }
    ],
    spawns: { ct: p(60.9, 20.2), t: p(38.1, 89.5) },
    sites: { A: p(79.4, 16.8), B: p(20.7, 12.5) },
    siteBoxes: {
      A: { x0: 75.9, y0: 13.2, x1: 83, y1: 20.4 },
      B: { x0: 16.3, y0: 7.9, x1: 25.1, y1: 17.1 }
    },
    // Blue CTs hold A, B and Mid first. Orange Ts take Long A, Catwalk or B
    // Tunnels. Every point below was sampled from the radar's walkable floor.
    ctRoutes: { A: DUST2_CT_A_ROUTE, B: DUST2_CT_B_ROUTE, mid: DUST2_CT_MID_ROUTE },
    tRoutes: { A: DUST2_T_LONG_ROUTE, B: DUST2_T_TUNNELS_ROUTE, mid: DUST2_T_MID_ROUTE },
    holdAngles: { A: 160, B: 20, mid: 90 },
    nav: DUST2_NAV
  },
  Anubis: {
    name: "Anubis",
    image: "/maps/anubis.png",
    areas: [],
    walls: [],
    labels: [
      { x: 47.1, y: 87, text: "T SPAWN", tone: "spawn" },
      { x: 41.9, y: 20, text: "CT SPAWN", tone: "spawn" },
      { x: 75.3, y: 28.5, text: "A SITE", tone: "site" },
      { x: 32.8, y: 45.2, text: "B SITE", tone: "site" },
      { x: 51, y: 44, text: "MID", tone: "muted" },
      { x: 52, y: 57, text: "CANAL", tone: "muted" },
      { x: 61, y: 38, text: "CONNECTOR", tone: "muted" },
      { x: 69, y: 31, text: "A MAIN", tone: "muted" },
      { x: 37, y: 56, text: "B MAIN", tone: "muted" }
    ],
    spawns: { ct: p(41.9, 22), t: p(47.1, 90.3) },
    sites: { A: p(75.3, 25), B: p(32.8, 49.2) },
    siteBoxes: {
      A: { x0: 70.1, y0: 19.6, x1: 80.6, y1: 30.5 },
      B: { x0: 29.2, y0: 45.9, x1: 36.4, y1: 52.5 }
    },
    ctRoutes: { A: ANUBIS_CT_A_ROUTE, B: ANUBIS_CT_B_ROUTE, mid: ANUBIS_CT_MID_ROUTE },
    tRoutes: { A: ANUBIS_T_A_ROUTE, B: ANUBIS_T_B_ROUTE, mid: ANUBIS_T_MID_ROUTE },
    holdAngles: { A: 160, B: 20, mid: 90 },
    nav: ANUBIS_NAV
  }
};
var ROUND_MS = 115e3;
var C4_FUSE_MS = 4e4;
var DEFUSE_MS = 4500;
var CT_SETUP_MS = 9e3;
var SETUP_SPRINT = 1.35;
var RETAKE_SPRINT = 1.35;
var SITE_CONTEST_RADIUS = 18;
var CARRIER_STANDOFF = 11;
var THINK_INTERVAL_MS = 250;
var STUCK_LIMIT_MS = 200;
var JIGGLE_AMPLITUDE = 0.32;
var SITE_BREACH_RADIUS = 9;
var PLANT_RADIUS = 5.5;
var C4_PICKUP_RADIUS = 2.6;
var clamp2 = (value, min, max) => Math.min(max, Math.max(min, value));
var angleTo = (from, to) => Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI;
var angleGap = (first, second) => Math.abs(((first - second) % 360 + 540) % 360 - 180);
var distance = (first, second) => Math.hypot(first.x - second.x, first.y - second.y);
var turnToward = (current, target, maxStep) => {
  const gap = (target - current + 540) % 360 - 180;
  return current + clamp2(gap, -maxStep, maxStep);
};
var nearestNavNode = (nav, point) => {
  let nearest = 0;
  let gap = Number.POSITIVE_INFINITY;
  nav.nodes.forEach((node, index) => {
    const next = distance(node, point);
    if (next < gap) {
      gap = next;
      nearest = index;
    }
  });
  return nearest;
};
var navAdjacencyCache = /* @__PURE__ */ new WeakMap();
var navAdjacency = (nav) => {
  const cached = navAdjacencyCache.get(nav);
  if (cached) return cached;
  const list = nav.nodes.map(() => []);
  nav.edges.forEach(([first, second]) => {
    if (!list[first] || !list[second]) return;
    list[first].push(second);
    list[second].push(first);
  });
  navAdjacencyCache.set(nav, list);
  return list;
};
var navRoute = (map, from, to) => {
  const nav = map.nav;
  if (!nav || nav.nodes.length === 0) return null;
  const start = nearestNavNode(nav, from);
  const goal = nearestNavNode(nav, to);
  const adjacency = navAdjacency(nav);
  const costs = nav.nodes.map(() => Number.POSITIVE_INFINITY);
  const previous = nav.nodes.map(() => -1);
  const open = /* @__PURE__ */ new Set([start]);
  costs[start] = 0;
  while (open.size) {
    let current = -1;
    let best = Number.POSITIVE_INFINITY;
    open.forEach((candidate) => {
      if (costs[candidate] < best) {
        best = costs[candidate];
        current = candidate;
      }
    });
    if (current < 0) break;
    if (current === goal) break;
    open.delete(current);
    adjacency[current].forEach((next) => {
      const step = costs[current] + distance(nav.nodes[current], nav.nodes[next]);
      if (step < costs[next]) {
        costs[next] = step;
        previous[next] = current;
        open.add(next);
      }
    });
  }
  if (!Number.isFinite(costs[goal])) return null;
  const path = [];
  for (let node = goal; node >= 0; node = previous[node]) {
    path.push(nav.nodes[node]);
    if (node === start) break;
  }
  const points = [from, ...path.reverse(), to];
  return points.filter((point, index) => index === 0 || distance(point, points[index - 1]) > 0.25);
};
var nearestSite = (map, point) => distance(point, map.sites.A) <= distance(point, map.sites.B) ? "A" : "B";
var insideSite = (map, site, point) => {
  const box = map.siteBoxes[site];
  return point.x >= box.x0 && point.x <= box.x1 && point.y >= box.y0 && point.y <= box.y1;
};
var utilityFactor = (sns) => 0.82 + clamp2(Number.isFinite(sns) ? sns : 60, 40, 99) / 99 * 0.34;
var utilityPriority = (role) => role === "Lurker" ? 0 : role === "IGL" ? 1 : role === "Rifler" ? 2 : role === "AWPer" ? 3 : 4;
var carrierPriority = (role) => role === "Support" || role === "Rifler" ? 0 : role === "IGL" ? 1 : role === "Entry" ? 2 : role === "AWPer" ? 3 : 4;
var executeSiteFor = (agents, map) => {
  const midEnd = map.tRoutes.mid[map.tRoutes.mid.length - 1] ?? map.sites.A;
  const midSite = nearestSite(map, midEnd);
  let a = 0;
  let b = 0;
  agents.filter((agent) => agent.side === "t").forEach((agent) => {
    const site = agent.lane === "mid" ? midSite : agent.lane;
    if (site === "A") a += 1;
    else if (site === "B") b += 1;
  });
  return a >= b ? "A" : "B";
};
var weaponFor = (agent, type, rng = Math.random) => {
  if (agent.role === "AWPer" && rng() < 0.86) return "AWP";
  if (type === "flank" && rng() < 0.12) return "Knife";
  if (agent.side === "t") return rng() < 0.84 ? "AK-47" : "Glock-18";
  return rng() < 0.82 ? "M4A1-S" : "USP-S";
};
var laneForRole = (role, mapName, side) => {
  const midLong = mapName === "Mirage";
  if (side === "ct") {
    if (role === "AWPer") return midLong ? "mid" : "A";
    if (role === "Entry") return "A";
    if (role === "Rifler") return "B";
    if (role === "IGL") return midLong ? "A" : "mid";
    return "B";
  }
  if (role === "Entry") return "A";
  if (role === "AWPer") return midLong ? "mid" : "A";
  if (role === "IGL") return midLong ? "A" : "mid";
  return "B";
};
var CT_HOLD_BACK = 6.5;
var ctHoldPath = (route, back = CT_HOLD_BACK) => {
  const path = [...route];
  let remaining = back;
  while (path.length > 1 && remaining > 0) {
    const end = path[path.length - 1];
    const start = path[path.length - 2];
    const length = distance(start, end);
    if (length <= remaining) {
      path.pop();
      remaining -= length;
      continue;
    }
    const part = remaining / length;
    path[path.length - 1] = { x: end.x + (start.x - end.x) * part, y: end.y + (start.y - end.y) * part };
    remaining = 0;
  }
  return path;
};
var createAgent = (player, side, map, index, slotId) => {
  const lane = laneForRole(player.role, map.name, side);
  const rawPath = (side === "ct" ? map.ctRoutes : map.tRoutes)[lane];
  const path = side === "ct" ? ctHoldPath(rawPath) : rawPath;
  const start = path[0] ?? (side === "ct" ? map.spawns.ct : map.spawns.t);
  const hold = path[path.length - 1] ?? (lane === "B" ? map.sites.B : map.sites.A);
  const site = nearestSite(map, hold);
  const approach = map.tRoutes[lane];
  const choke = approach[approach.length - 2] ?? approach[approach.length - 1] ?? hold;
  const facing = side === "ct" ? angleTo(hold, choke) : angleTo(start, hold);
  const target = hold;
  const offset = map.nav ? 0 : (index - 2) * 0.85;
  const awp = player.role === "AWPer";
  const entry = player.role === "Entry";
  return {
    id: `${side}-${index}`,
    slotId,
    side,
    name: player.name,
    role: player.role,
    slot: player.slot ?? player.role,
    ovr: player.ovr,
    aim: player.aim,
    rfl: player.rfl,
    sns: player.sns,
    clt: player.clt,
    x: start.x + offset,
    y: start.y,
    angle: facing,
    baseAngle: facing,
    lane,
    site,
    staged: false,
    stageHold: backAlongRoute(path, CARRIER_STANDOFF),
    path,
    waypoint: 1,
    speed: (2.05 + clamp2((player.ovr - 55) / 36, 0, 1.1)) * (entry ? 1.12 : 1),
    moving: true,
    holding: false,
    alive: true,
    sweep: index * 1.9,
    alert: null,
    alertUntil: 0,
    range: awp ? 31 : 23,
    halfAngle: awp ? 15 : 33,
    rechamberMs: awp ? 1500 : 0,
    nextShotAt: 0,
    silent: player.role === "Lurker" || player.role === "Rifler",
    forcedOutUntil: 0,
    blindUntil: 0,
    blindedBy: "",
    utilityThrown: false,
    carrier: false,
    execRole: void 0,
    crossfire: false,
    ctInfoPush: false,
    awpRetreatUntil: 0,
    tradeFor: "",
    tradeUntil: 0,
    ctCheckUntil: 0,
    ctCheckTo: null,
    smokeWaitUntil: 0,
    smokeWaitedId: "",
    postPlantRole: null,
    postPlantWatch: null,
    postPlantFocus: null,
    postPlantSpot: null,
    postPlantReacting: false,
    thinkAt: 0,
    thinkEvery: THINK_INTERVAL_MS + index % 2 * THINK_INTERVAL_MS,
    stuckMs: 0,
    holdAnchor: null,
    retreatPending: false,
    retakeSpot: null
  };
};
var RADAR_ROLES = ["Entry", "AWPer", "IGL", "Rifler", "Lurker"];
var slotKey = (team, index) => `${team}#${index}`;
var padRoster = (roster) => {
  const players = roster.filter(Boolean).slice(0, 5);
  while (players.length < 5) {
    const index = players.length;
    players.push({ name: `Stand-in ${index + 1}`, role: RADAR_ROLES[index], ovr: 60, aim: 60, rfl: 60, sns: 60, clt: 60 });
  }
  return players;
};
var EXECUTE_STAGING = 12;
var EXECUTE_GATHER_RADIUS = 7;
var EXECUTE_MAX_WAIT_MS = 5e3;
var EXECUTE_FAST_WAIT_MS = 2e3;
var EXECUTE_DIVE_DELAY_MS = 500;
var EXECUTE_FOLLOW_DELAY_MS = 1500;
var EXECUTE_GROUP_DELAY_MS = 2200;
var TRADE_BONUS = 1.35;
var TRADE_WINDOW_MS = 3e3;
var AWP_RETREAT_MS = 1500;
var AWP_CLOSE_RANGE = 10;
var CT_CHECK_MS = 3e3;
var emptyMemory = () => ({
  recent: [],
  failStreak: { A: 0, B: 0 },
  attempts: { A: 0, B: 0 }
});
var emptyCtAdaptation = () => ({
  pressure: { A: 0, B: 0 },
  stackedSite: null,
  infoPush: false
});
var cloneMemory = (memory) => memory ? {
  recent: Array.isArray(memory.recent) ? memory.recent.map((entry) => ({ ...entry })) : [],
  failStreak: { A: memory.failStreak?.A ?? 0, B: memory.failStreak?.B ?? 0 },
  attempts: { A: memory.attempts?.A ?? 0, B: memory.attempts?.B ?? 0 }
} : emptyMemory();
var cloneCtAdaptation = (adaptation) => adaptation ? {
  pressure: { A: adaptation.pressure?.A ?? 0, B: adaptation.pressure?.B ?? 0 },
  stackedSite: adaptation.stackedSite ?? null,
  infoPush: Boolean(adaptation.infoPush)
} : emptyCtAdaptation();
var chooseExecuteSite = (memory, defaultSite) => {
  const other = (site) => site === "A" ? "B" : "A";
  if (memory.failStreak[defaultSite] >= 2) return other(defaultSite);
  if (memory.failStreak[other(defaultSite)] >= 2) return defaultSite;
  const recent = memory.recent;
  if (recent.length >= 2) {
    const last = recent[recent.length - 1];
    const previous = recent[recent.length - 2];
    if (previous.site === last.site && last.site === defaultSite && !previous.won && !last.won) return other(defaultSite);
  }
  return defaultSite;
};
var chooseExecuteTactic = (memory, coachTactical, iglSns, round, site) => {
  const rating = clamp2(((Number.isFinite(coachTactical) ? coachTactical : 0) * 2 + (Number.isFinite(iglSns) ? iglSns : 60)) / 3, 0, 100);
  const pool = rating >= 75 ? ["Default & Probe", "Fake Execute", "Split Attack", "Fast Execute"] : rating >= 55 ? ["Default & Probe", "Fast Execute", "Split Attack"] : ["Default & Probe", "Fast Execute"];
  const last = memory.recent[memory.recent.length - 1];
  const shift = Math.abs(round + (site === "A" ? 0 : 2) + memory.failStreak[site] + Math.round(rating / 25));
  let tactic = pool[shift % pool.length];
  if (last && !last.won && memory.failStreak[last.site] >= 2) {
    const index = pool.indexOf(last.tactic);
    const next = pool[(Math.max(index, 0) + 1) % pool.length];
    tactic = next === last.tactic ? pool[(pool.indexOf(next) + 1) % pool.length] : next;
  }
  return tactic;
};
var recordRoundOutcome = (state, roundWinner) => {
  const memory = cloneMemory(state.memory);
  const ctAdaptation = cloneCtAdaptation(state.ctAdaptation);
  const site = state.executeSite;
  const other = site === "A" ? "B" : "A";
  const tWon = roundWinner === "t";
  memory.recent = [
    ...memory.recent,
    { round: state.round, site, tactic: state.executeTactic, won: tWon }
  ].slice(-2);
  memory.attempts[site] += 1;
  if (tWon) memory.failStreak[site] = 0;
  else memory.failStreak[site] += 1;
  ctAdaptation.pressure[site] += 1;
  if (ctAdaptation.pressure[site] >= 2) ctAdaptation.stackedSite = site;
  const recent = memory.recent;
  const repeated = recent.length >= 2 && recent[0].site === recent[1].site;
  if (repeated && ctAdaptation.pressure[site] >= 2) ctAdaptation.stackedSite = site;
  const advancedCalls = recent.some((entry) => entry.tactic === "Fake Execute" || entry.tactic === "Split Attack");
  const totalAttempts = memory.attempts.A + memory.attempts.B;
  ctAdaptation.infoPush = ctAdaptation.infoPush || advancedCalls || totalAttempts >= 3 || ctAdaptation.pressure[other] >= 1;
  return { ...state, memory, ctAdaptation };
};
var stagePathFor = (map, site) => {
  const route = map.tRoutes[site];
  const sitePoint = map.sites[site];
  const entry = backAlongRoute(route, EXECUTE_STAGING);
  const lead = route.filter((point) => distance(point, sitePoint) > EXECUTE_STAGING);
  const points = [...lead.length ? lead : [route[0] ?? map.spawns.t], entry].filter((point, index, all) => index === 0 || distance(point, all[index - 1]) > 0.25);
  return points.length >= 2 ? points : [route[0] ?? map.spawns.t, entry];
};
var assignAgentPath = (agent, map, side, lane, path) => {
  agent.lane = lane;
  const route = (side === "ct" ? map.ctRoutes : map.tRoutes)[lane];
  const rawPath = path ?? (side === "ct" ? ctHoldPath(route) : route);
  agent.path = rawPath.map((point) => ({ x: point.x, y: point.y }));
  const start = agent.path[0] ?? (side === "ct" ? map.spawns.ct : map.spawns.t);
  const hold = agent.path[agent.path.length - 1] ?? (lane === "B" ? map.sites.B : map.sites.A);
  agent.x = start.x;
  agent.y = start.y;
  agent.waypoint = 1;
  agent.site = nearestSite(map, hold);
  agent.holding = false;
  agent.moving = true;
  const approach = map.tRoutes[lane];
  const choke = approach[approach.length - 2] ?? approach[approach.length - 1] ?? hold;
  agent.baseAngle = side === "ct" ? angleTo(hold, choke) : angleTo(start, hold);
  agent.angle = agent.baseAngle;
  agent.stageHold = backAlongRoute(agent.path, CARRIER_STANDOFF);
};
var rotateCt = (agent, site, map) => {
  const sitePoint = map.sites[site];
  const lane = navRoute(map, agent, sitePoint) ?? [{ x: agent.x, y: agent.y }, sitePoint];
  agent.path = lane;
  agent.waypoint = 1;
  agent.holding = false;
  agent.moving = true;
  agent.lane = site;
  agent.site = site;
  agent.angle = angleTo(agent, lane[1] ?? sitePoint);
  agent.baseAngle = map.holdAngles[site];
  agent.ctCheckTo = null;
  agent.ctCheckUntil = 0;
};
var executeGroupSite = (agents, map) => {
  const entry = agents.find((agent) => agent.side === "t" && agent.alive && agent.execRole === "entry") ?? agents.find((agent) => agent.side === "t" && agent.alive && (agent.execRole === "support" || agent.execRole === "igl"));
  if (entry) {
    const goal = entry.path[entry.path.length - 1] ?? entry;
    return nearestSite(map, goal);
  }
  return executeSiteFor(agents, map);
};
var createRadarRound = (map, ours, theirs, swapSides, round, options = {}) => {
  const ourSide = swapSides ? "t" : "ct";
  const theirSide = swapSides ? "ct" : "t";
  const memory = cloneMemory(options.memory);
  const ctAdaptation = cloneCtAdaptation(options.ctAdaptation);
  const agents = [
    ...padRoster(ours).map((player, index) => createAgent(player, ourSide, map, index, slotKey("us", index))),
    ...padRoster(theirs).map((player, index) => createAgent(player, theirSide, map, index, slotKey("them", index)))
  ].sort((first, second) => first.side === second.side ? first.id.localeCompare(second.id) : first.side === "ct" ? -1 : 1);
  const tAgents = agents.filter((agent) => agent.side === "t");
  const defaultSite = executeSiteFor(agents, map);
  const executeSite = chooseExecuteSite(memory, defaultSite);
  const iglAgent = tAgents.find((agent) => agent.role === "IGL");
  const executeTactic = chooseExecuteTactic(memory, options.coachTactical ?? 0, iglAgent?.sns ?? 60, round, executeSite);
  const otherSite = executeSite === "A" ? "B" : "A";
  const roleOf = (agent) => {
    if (agent.role === "Entry") return "entry";
    if (agent.role === "AWPer") return "awp";
    if (agent.role === "Lurker") return "lurker";
    if (agent.role === "IGL") return "igl";
    return "support";
  };
  let entryUsed = false;
  tAgents.forEach((agent) => {
    let role = roleOf(agent);
    if (role !== "entry" && role !== "awp" && role !== "lurker" && !entryUsed) {
      role = "entry";
      entryUsed = true;
    }
    if (role === "entry") entryUsed = true;
    agent.execRole = role;
    if (role === "lurker") {
      assignAgentPath(agent, map, "t", otherSite);
      agent.silent = true;
      agent.site = otherSite;
    } else if (role === "awp") {
      assignAgentPath(agent, map, "t", "mid");
      agent.silent = false;
    } else {
      const stage = stagePathFor(map, executeSite);
      assignAgentPath(agent, map, "t", executeSite, stage);
      if (role === "support" && executeTactic === "Split Attack") {
        const midRoute = map.tRoutes.mid;
        const midEnd = midRoute[midRoute.length - 1] ?? map.spawns.t;
        const entryPoint = stage[stage.length - 1];
        const cut = navRoute(map, midEnd, entryPoint);
        if (cut && cut.length > 1) {
          const splitPath = [...midRoute.slice(0, Math.max(1, midRoute.length - 1)), ...cut].filter((point, position, all) => position === 0 || distance(point, all[position - 1]) > 0.25);
          if (splitPath.length > 1) assignAgentPath(agent, map, "t", executeSite, splitPath);
        }
      }
    }
    if (agent.role === "Entry" || agent.role === "Rifler") agent.silent = false;
  });
  const ctAgents = agents.filter((agent) => agent.side === "ct");
  if (ctAdaptation.stackedSite) {
    const stacked = ctAdaptation.stackedSite;
    const weak = stacked === "A" ? "B" : "A";
    ctAgents.forEach((agent) => {
      const lane = agent.role === "Entry" || agent.role === "IGL" || agent.role === "Lurker" ? stacked : weak;
      assignAgentPath(agent, map, "ct", lane);
      agent.crossfire = false;
    });
  }
  if (ctAdaptation.infoPush) {
    const scout = ctAgents.find((agent) => agent.role === "Lurker") ?? ctAgents[ctAgents.length - 1];
    if (scout) {
      assignAgentPath(scout, map, "ct", "mid");
      scout.ctInfoPush = true;
    }
  }
  ["A", "B"].forEach((site) => {
    const defenders = ctAgents.filter((agent) => agent.lane === site);
    defenders.forEach((agent, order) => {
      if (order === 0) return;
      const route = map.ctRoutes[site];
      assignAgentPath(agent, map, "ct", site, ctHoldPath(route, CT_HOLD_BACK + 4 + order * 4));
      const approach = map.tRoutes[site];
      const choke = approach[approach.length - 2] ?? approach[approach.length - 1] ?? map.sites[site];
      agent.baseAngle = angleTo(agent.path[agent.path.length - 1], choke) + (order % 2 === 0 ? 32 : -32);
      agent.angle = agent.baseAngle;
      agent.crossfire = true;
    });
  });
  const carrier = tAgents.slice().sort((first, second) => carrierPriority(first.role) - carrierPriority(second.role) || first.id.localeCompare(second.id))[0];
  if (carrier) {
    const executeLane = map.tRoutes[executeSite];
    const sitePoint = map.sites[executeSite];
    const stageHold = backAlongRoute(executeLane, CARRIER_STANDOFF);
    carrier.carrier = true;
    carrier.staged = true;
    carrier.site = executeSite;
    carrier.lane = executeSite;
    carrier.stageHold = stageHold;
    const leadIn = executeLane.filter((point) => distance(point, sitePoint) > CARRIER_STANDOFF);
    carrier.path = [...leadIn.length ? leadIn : [executeLane[0] ?? map.spawns.t], stageHold].filter((point, position, points) => position === 0 || distance(point, points[position - 1]) > 0.25).map((point) => ({ x: point.x, y: point.y }));
    if (carrier.path.length < 2) carrier.path = [{ x: executeLane[0]?.x ?? map.spawns.t.x, y: executeLane[0]?.y ?? map.spawns.t.y }, { ...stageHold }];
    carrier.x = carrier.path[0].x;
    carrier.y = carrier.path[0].y;
    carrier.waypoint = 1;
    carrier.angle = angleTo(carrier, carrier.path[1]);
    carrier.baseAngle = carrier.angle;
    if (carrier.execRole === "lurker" || carrier.execRole === "awp") carrier.execRole = "support";
    carrier.silent = false;
  }
  return {
    round,
    winner: null,
    tick: 0,
    roundElapsed: 0,
    agents,
    markers: [],
    rings: [],
    tracers: [],
    smokes: [],
    fires: [],
    flashes: [],
    c4: null,
    bombDrop: null,
    postPlant: null,
    defuse: null,
    kills: [],
    fakeUsed: false,
    clutch: null,
    event: "Radar online. Vision cones active \u2014 utility and role perks enabled.",
    respawnAt: null,
    executeTactic,
    executeSite,
    executeStartedAt: null,
    memory,
    ctAdaptation
  };
};
var pointSegmentDistance = (point, start, end) => {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSq = dx * dx + dy * dy;
  if (!lengthSq) return distance(point, start);
  const t = clamp2(((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq, 0, 1);
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
};
var canSee = (viewer, target, smokes, clock) => {
  if (!viewer.alive || !target.alive || clock < viewer.blindUntil) return false;
  if (distance(viewer, target) > viewer.range) return false;
  if (angleGap(viewer.angle, angleTo(viewer, target)) > viewer.halfAngle) return false;
  return !smokes.some(
    (smoke) => distance(viewer, smoke) >= smoke.radius && pointSegmentDistance({ x: smoke.x, y: smoke.y }, viewer, target) < smoke.radius
  );
};
var openHoldAngle = (agent, map) => {
  const here = { x: agent.x, y: agent.y };
  if (agent.postPlantFocus && distance(here, agent.postPlantFocus) > 0.05) {
    return angleTo(here, agent.postPlantFocus);
  }
  const siteKey = agent.lane === "mid" ? nearestSite(map, here) : agent.lane;
  const sitePoint = map.sites[siteKey];
  if (agent.side === "ct") {
    const approach = map.tRoutes[agent.lane];
    const choke = approach[approach.length - 2] ?? approach[approach.length - 1] ?? sitePoint;
    if (distance(here, choke) > 0.05) return angleTo(here, choke);
  } else {
    const target = distance(here, sitePoint) > 0.6 ? sitePoint : backAlongRoute(map.ctRoutes[siteKey], 5);
    if (distance(here, target) > 0.05) return angleTo(here, target);
    const choke = map.ctRoutes[siteKey][map.ctRoutes[siteKey].length - 2] ?? sitePoint;
    if (distance(here, choke) > 0.05) return angleTo(here, choke);
  }
  return agent.baseAngle;
};
var postPlantDefensePlan = (map, site, slot) => {
  const planted = map.sites[site];
  const ctRoute = map.ctRoutes[site];
  const tRoute = map.tRoutes[site];
  const distances = [4.5, 3, 6.5, 2];
  const samples = distances.map((back) => backAlongRoute(slot % 2 === 0 ? tRoute : ctRoute, back));
  let spot = samples[Math.floor(slot / 2) % samples.length] ?? planted;
  if (distance(spot, planted) < 1) {
    const fallbackRoute = slot % 2 === 0 ? tRoute : ctRoute;
    spot = fallbackRoute[fallbackRoute.length - 2] ?? planted;
  }
  const ctEntry = backAlongRoute(ctRoute, 6);
  const flankEntry = backAlongRoute(tRoute, 6);
  const watchSlot = slot % 3;
  if (watchSlot === 0) return { spot, watch: "ct-entry", focus: ctEntry };
  if (watchSlot === 1) return { spot, watch: "bomb", focus: planted };
  return { spot, watch: "flank-entry", focus: flankEntry };
};
var assignPostPlantDefender = (agent, map, site, slot) => {
  const { spot, watch, focus } = postPlantDefensePlan(map, site, slot);
  agent.postPlantRole = "POST_PLANT_DEFEND";
  agent.postPlantWatch = watch;
  agent.postPlantFocus = focus;
  agent.postPlantSpot = spot;
  agent.postPlantReacting = false;
  agent.execRole = void 0;
  agent.lane = site;
  agent.site = site;
  agent.carrier = false;
  agent.staged = false;
  agent.holding = false;
  agent.moving = true;
  agent.alert = null;
  agent.alertUntil = 0;
  agent.holdAnchor = null;
  agent.stuckMs = 0;
  agent.silent = false;
  agent.retreatPending = false;
  let path = navRoute(map, agent, spot) ?? [{ x: agent.x, y: agent.y }, { x: spot.x, y: spot.y }];
  if (path.length < 2) path = [{ x: agent.x, y: agent.y }, { x: spot.x, y: spot.y }];
  agent.path = path;
  agent.waypoint = 1;
  const here = { x: spot.x, y: spot.y };
  agent.baseAngle = distance(here, focus) > 0.05 ? angleTo(here, focus) : angleTo(here, map.sites[site]);
  agent.angle = agent.baseAngle;
};
var applyHoldPose = (agent, map, tick, roundElapsed, thinking, defusing = false) => {
  const wasHolding = agent.holding;
  agent.moving = false;
  agent.holding = true;
  if (defusing) return;
  const naturalHold = agent.path.length > 1;
  if (!agent.holdAnchor || distance(agent.holdAnchor, agent) > 3) {
    agent.holdAnchor = { x: agent.x, y: agent.y };
  }
  if (naturalHold) {
    if (thinking || !wasHolding) agent.baseAngle = openHoldAngle(agent, map);
  } else if (!wasHolding) {
    return;
  }
  const anchor = agent.holdAnchor ?? { x: agent.x, y: agent.y };
  const radians = agent.baseAngle * Math.PI / 180;
  const phase = (tick + Math.floor(agent.sweep)) % 2 === 0 ? 1 : -1;
  const offset = phase * JIGGLE_AMPLITUDE;
  agent.x = clamp2(anchor.x + Math.cos(radians) * offset, 4, 96);
  agent.y = clamp2(anchor.y + Math.sin(radians) * offset, 4, 96);
  agent.angle = agent.baseAngle + Math.sin((tick + agent.sweep) * 0.08) * 8;
};
var slideDetour = (agent, target) => {
  const base = angleTo(agent, target);
  const candidate = (angle) => ({
    x: clamp2(agent.x + Math.cos(angle * Math.PI / 180) * 1.8, 4, 96),
    y: clamp2(agent.y + Math.sin(angle * Math.PI / 180) * 1.8, 4, 96)
  });
  const first = candidate(base + 65);
  const second = candidate(base - 65);
  const slide = distance(agent, first) >= distance(agent, second) ? first : second;
  const remaining = agent.path.slice(Math.max(1, agent.waypoint));
  agent.x = slide.x;
  agent.y = slide.y;
  agent.path = [{ x: agent.x, y: agent.y }, ...remaining.length ? remaining : [target]];
  agent.waypoint = 1;
  agent.holding = false;
  agent.moving = true;
  agent.holdAnchor = null;
  agent.stuckMs = 0;
  agent.baseAngle = angleTo(agent, agent.path[1] ?? target);
  agent.angle = agent.baseAngle;
};
var backAlongRoute = (route, back) => {
  let remaining = back;
  for (let index = route.length - 1; index > 0; index -= 1) {
    const end = route[index];
    const start = route[index - 1];
    const length = distance(start, end);
    if (length <= 0) continue;
    if (length >= remaining) {
      const part = remaining / length;
      return { x: end.x + (start.x - end.x) * part, y: end.y + (start.y - end.y) * part };
    }
    remaining -= length;
  }
  return route[0] ?? { x: 0, y: 0 };
};
var utilityAssist = (agents, winner, loser, fires, clock) => {
  const mateOf = (ownerId) => {
    if (!ownerId) return void 0;
    const owner = agents.find((agent) => agent.id === ownerId);
    return owner && owner.id !== winner.id && owner.side === winner.side ? owner : void 0;
  };
  const burn = fires.find((fire) => distance(fire, loser) <= fire.radius);
  const burned = mateOf(burn?.owner);
  if (burned) return { name: burned.name, side: burned.side, slot: burned.slotId };
  if (clock < loser.blindUntil) {
    const flashed = mateOf(loser.blindedBy);
    if (flashed) return { name: flashed.name, side: flashed.side, slot: flashed.slotId };
  }
  return void 0;
};
var replanAfterDeath = (agents, map, fallen, c4) => {
  if (c4) return null;
  const site = nearestSite(map, fallen);
  const sitePoint = map.sites[site];
  const liveOf = (side) => agents.filter((agent) => agent.side === side && agent.alive);
  const nearSite = (side) => liveOf(side).filter((agent) => distance(agent, sitePoint) <= SITE_CONTEST_RADIUS).length;
  const sendNearest = (side) => {
    const candidate = liveOf(side).filter((agent) => !(agent.carrier && agent.staged)).filter((agent) => distance(agent, sitePoint) > SITE_CONTEST_RADIUS).sort((first, second) => distance(first, sitePoint) - distance(second, sitePoint) || first.id.localeCompare(second.id))[0];
    if (!candidate) return null;
    const goal = candidate.path[candidate.path.length - 1];
    if (goal && distance(goal, sitePoint) < 10) return null;
    const lane = navRoute(map, candidate, sitePoint);
    if (!lane || lane.length < 2) return null;
    candidate.path = lane;
    candidate.waypoint = 1;
    candidate.holding = false;
    candidate.moving = true;
    candidate.alert = null;
    candidate.site = site;
    candidate.baseAngle = angleTo(sitePoint, candidate);
    candidate.angle = angleTo(candidate, lane[1]);
    return candidate;
  };
  const enemySide = fallen.side === "ct" ? "t" : "ct";
  const fill = nearSite(fallen.side) === 0 ? sendNearest(fallen.side) : null;
  const press = nearSite(enemySide) < 2 ? sendNearest(enemySide) : null;
  const actor = fill ?? press;
  if (!actor) return null;
  return fill ? `ROTATE ${site} \xB7 ${actor.name} fills the gap left by ${fallen.name}.` : `PRESS ${site} \xB7 ${actor.name} pushes the fight after ${fallen.name} falls.`;
};
var advanceRadar = (state, map, ours, theirs, economy, tactic, swapSides = false, elapsedMs = 250, rng = Math.random, powerContext, now = Date.now()) => {
  const ourSideNow = powerContext?.ourSide ?? (swapSides ? "t" : "ct");
  const sideAwarePower = powerContext?.opponentChemistry !== void 0 || powerContext?.opponentCoachTactical !== void 0;
  const powerOf = (agent, lastMan) => {
    const ours2 = agent.side === ourSideNow;
    const chemistry = sideAwarePower && !ours2 ? powerContext?.opponentChemistry ?? 0 : powerContext?.chemistry ?? 0;
    const coachTactical = sideAwarePower && !ours2 ? powerContext?.opponentCoachTactical ?? 0 : powerContext?.coachTactical ?? 0;
    return slotPower(agent, agent.slot, lastMan) + chemistryPower(chemistry) + coachPower(coachTactical);
  };
  const edgeOf = (agent, clutch2) => {
    const ours2 = agent.side === ourSideNow;
    const stance = ours2 ? tactic : powerContext?.opponentTactic ?? "Balanced";
    const counter = ours2 ? Boolean(powerContext?.ourCounter) : Boolean(powerContext?.theirCounter);
    return stanceWinEdge(stance, agent.role, clutch2, counter);
  };
  if (state.respawnAt !== null) return state;
  const agents = state.agents.map((agent) => ({ ...agent, alert: agent.alert ? { ...agent.alert } : null }));
  const tick = state.tick + 1;
  const roundElapsed = state.roundElapsed + Math.max(0, elapsedMs);
  const memory = cloneMemory(state.memory);
  const ctAdaptation = cloneCtAdaptation(state.ctAdaptation);
  const executeTactic = state.executeTactic ?? "Default & Probe";
  const executeSite = state.executeSite ?? executeGroupSite(agents, map);
  let executeStartedAt = state.executeStartedAt ?? null;
  let kills = [...state.kills];
  const rings = state.rings.filter((ring) => now - ring.at < 1500);
  const tracers = state.tracers.filter((tracer) => now - tracer.at < 850);
  const markers = [...state.markers];
  const smokes = state.smokes.filter((smoke) => roundElapsed < smoke.until);
  const fires = state.fires.filter((fire) => roundElapsed < fire.until);
  const flashes = state.flashes.filter((flash) => roundElapsed < flash.until);
  let c4 = state.c4;
  let bombDrop = state.bombDrop;
  let postPlant = state.postPlant;
  let defuse = state.defuse;
  let defuseReactionActive = false;
  let event = state.event;
  let carrierAgent = agents.find((agent) => agent.side === "t" && agent.alive && agent.carrier);
  let bombRescuerId = null;
  if (!c4 && bombDrop) {
    const drop = bombDrop;
    const aliveT = agents.filter((agent) => agent.side === "t" && agent.alive);
    const rescue = aliveT.sort((first, second) => distance(first, drop) - distance(second, drop) || first.id.localeCompare(second.id))[0];
    bombRescuerId = rescue?.id ?? null;
    if (rescue) {
      if (distance(rescue, drop) <= C4_PICKUP_RADIUS) {
        const planSite = drop.site;
        rescue.carrier = true;
        rescue.staged = true;
        rescue.holding = false;
        rescue.site = planSite;
        rescue.lane = planSite;
        rescue.stageHold = backAlongRoute(map.tRoutes[planSite], CARRIER_STANDOFF);
        carrierAgent = rescue;
        bombDrop = null;
        event = `${rescue.name} RECOVERS the dropped C4 \xB7 waits for the entry before pushing in.`;
      } else {
        const goal = rescue.path[rescue.path.length - 1];
        if (!goal || distance(goal, drop) > 1.5) {
          rescue.path = navRoute(map, rescue, drop) ?? [{ x: rescue.x, y: rescue.y }, { x: drop.x, y: drop.y }];
          rescue.waypoint = 1;
          rescue.holding = false;
          rescue.moving = true;
          rescue.angle = angleTo(rescue, rescue.path[1]);
        }
      }
    }
  }
  if (!c4 && carrierAgent && carrierAgent.staged) {
    const stagedCarrier = carrierAgent;
    const sitePoint = map.sites[stagedCarrier.site];
    const livingTs = agents.filter((agent) => agent.side === "t" && agent.alive).length;
    const opened = livingTs <= 1 || agents.some((agent) => agent.side === "t" && agent.id !== stagedCarrier.id && distance(agent, sitePoint) <= SITE_BREACH_RADIUS);
    if (opened) {
      stagedCarrier.staged = false;
      stagedCarrier.holding = false;
      stagedCarrier.path = navRoute(map, stagedCarrier, sitePoint) ?? [{ x: stagedCarrier.x, y: stagedCarrier.y }, sitePoint];
      stagedCarrier.waypoint = 1;
      event = `SITE OPEN \xB7 ${stagedCarrier.name} carries the C4 into ${stagedCarrier.site} behind the entry.`;
    } else {
      const standoff = stagedCarrier.stageHold;
      const goal = stagedCarrier.path[stagedCarrier.path.length - 1];
      if (!goal || distance(goal, standoff) > 1.5) {
        stagedCarrier.path = navRoute(map, stagedCarrier, standoff) ?? [{ x: stagedCarrier.x, y: stagedCarrier.y }, standoff];
        stagedCarrier.waypoint = 1;
        stagedCarrier.holding = false;
        stagedCarrier.moving = true;
        stagedCarrier.angle = angleTo(stagedCarrier, stagedCarrier.path[1]);
      }
    }
  }
  let fakeUsed = state.fakeUsed;
  let clutch = state.clutch;
  let roundWinner = state.winner;
  let respawnAt = null;
  const buildState = (extra) => ({
    round: state.round,
    winner: roundWinner,
    tick,
    roundElapsed,
    agents,
    markers,
    rings,
    tracers,
    smokes,
    fires,
    flashes,
    c4,
    bombDrop,
    postPlant,
    defuse,
    kills,
    fakeUsed,
    clutch,
    event,
    respawnAt,
    executeTactic,
    executeSite,
    executeStartedAt,
    memory,
    ctAdaptation,
    ...extra
  });
  const finalize = (result) => result.respawnAt === null ? result : recordRoundOutcome(result, result.winner ?? "ct");
  const stagePoint = backAlongRoute(map.tRoutes[executeSite], EXECUTE_STAGING);
  if (!c4 && executeStartedAt === null) {
    const group = agents.filter((agent) => agent.side === "t" && agent.alive && (agent.execRole === "entry" || agent.execRole === "support" || agent.execRole === "igl"));
    const gathered = group.length > 0 && group.every((agent) => distance(agent, stagePoint) <= EXECUTE_GATHER_RADIUS);
    const maxWait = executeTactic === "Fast Execute" ? EXECUTE_FAST_WAIT_MS : EXECUTE_MAX_WAIT_MS;
    if (gathered || roundElapsed >= maxWait || group.length <= 1) {
      executeStartedAt = roundElapsed;
      const sitePoint = map.sites[executeSite];
      const support = agents.find((agent) => agent.side === "t" && agent.alive && agent.execRole === "support") ?? agents.find((agent) => agent.side === "t" && agent.alive && agent.execRole === "igl");
      const tUtilityUsed = agents.some((agent) => agent.side === "t" && agent.utilityThrown);
      if (support && !tUtilityUsed) {
        const quality = utilityFactor(support.sns);
        const approachRoute = map.tRoutes[executeSite];
        const flashPoint = approachRoute[approachRoute.length - 2] ?? sitePoint;
        const holdRoute = map.ctRoutes[executeSite];
        const holdPoint = holdRoute[holdRoute.length - 1] ?? sitePoint;
        const seam = backAlongRoute(holdRoute, 9);
        if (!smokes.some((smoke) => smoke.id === `t-${executeSite}-smoke`)) {
          smokes.push({ id: `t-${executeSite}-smoke`, x: seam.x, y: seam.y, radius: 4.8 * quality, at: now, until: roundElapsed + 8e3 + support.sns * 25 });
        }
        if (!flashes.some((flash) => flash.id === `t-${executeSite}-flash`)) {
          flashes.push({ id: `t-${executeSite}-flash`, x: flashPoint.x, y: flashPoint.y, at: now, until: roundElapsed + 460 });
        }
        if (!fires.some((fire) => fire.id === `t-${executeSite}-fire`)) {
          fires.push({ id: `t-${executeSite}-fire`, x: holdPoint.x, y: holdPoint.y, radius: 5.6 * quality, at: now, until: roundElapsed + 6500 + support.sns * 25, owner: support.id });
        }
        agents.filter((agent) => agent.side === "ct" && agent.alive).forEach((agent) => {
          if (distance(agent, flashPoint) < 24 && angleGap(agent.angle, angleTo(agent, flashPoint)) < 85) {
            agent.blindUntil = roundElapsed + Math.round(1200 + support.sns * 8);
            agent.blindedBy = support.id;
          }
        });
        support.utilityThrown = true;
        event = `T ${executeSite} EXECUTE (${executeTactic}) \xB7 ${support.name} smokes + flashes the site.`;
      }
      const pinches = [];
      const awp = agents.find((agent) => agent.side === "t" && agent.alive && agent.execRole === "awp");
      if (awp) {
        const lane = navRoute(map, awp, sitePoint) ?? [{ x: awp.x, y: awp.y }, sitePoint];
        if (lane.length > 1) {
          awp.path = lane;
          awp.waypoint = 1;
          awp.holding = false;
          awp.moving = true;
          awp.angle = angleTo(awp, lane[1]);
          awp.baseAngle = awp.angle;
          pinches.push(`${awp.name} from mid`);
        }
      }
      const lurker = agents.find((agent) => agent.side === "t" && agent.alive && agent.execRole === "lurker");
      if (lurker) {
        const lane = navRoute(map, lurker, sitePoint) ?? [{ x: lurker.x, y: lurker.y }, sitePoint];
        if (lane.length > 1) {
          lurker.path = lane;
          lurker.waypoint = 1;
          lurker.holding = false;
          lurker.moving = true;
          lurker.silent = true;
          lurker.angle = angleTo(lurker, lane[1]);
          lurker.baseAngle = lurker.angle;
          pinches.push(`${lurker.name} from behind`);
        }
      }
      if (pinches.length) event = `${event} \xB7 PINCH \xB7 ${pinches.join(" + ")}.`;
    }
  }
  if (executeStartedAt !== null && !c4) {
    const sitePoint = map.sites[executeSite];
    const entry = agents.find((agent) => agent.side === "t" && agent.alive && agent.execRole === "entry");
    const follower = agents.find((agent) => agent.side === "t" && agent.alive && agent.execRole === "support" && agent.id !== entry?.id) ?? agents.find((agent) => agent.side === "t" && agent.alive && agent.execRole === "igl" && agent.id !== entry?.id);
    const drop = bombDrop;
    const rescuer = drop ? agents.filter((agent) => agent.side === "t" && agent.alive).sort((first, second) => distance(first, drop) - distance(second, drop) || first.id.localeCompare(second.id))[0] : null;
    const dive = (agent, delay) => {
      if (roundElapsed < executeStartedAt + delay) return;
      if (agent.carrier) return;
      if (rescuer && agent.id === rescuer.id) return;
      const goal = agent.path[agent.path.length - 1];
      if (goal && distance(goal, sitePoint) <= PLANT_RADIUS + 2) return;
      const lane = navRoute(map, agent, sitePoint) ?? [{ x: agent.x, y: agent.y }, sitePoint];
      agent.path = lane;
      agent.waypoint = 1;
      agent.holding = false;
      agent.moving = true;
      agent.angle = angleTo(agent, lane[1] ?? sitePoint);
    };
    if (entry) dive(entry, EXECUTE_DIVE_DELAY_MS);
    if (follower && follower !== entry) dive(follower, EXECUTE_FOLLOW_DELAY_MS);
    agents.filter((agent) => agent.side === "t" && agent.alive && (agent.execRole === "support" || agent.execRole === "igl") && agent.id !== follower?.id && agent.id !== entry?.id).forEach((agent) => dive(agent, EXECUTE_GROUP_DELAY_MS));
  }
  if (!c4) {
    ["A", "B"].forEach((site) => {
      const sitePoint = map.sites[site];
      const threats = agents.filter((agent) => agent.side === "t" && agent.alive && distance(agent, sitePoint) <= SITE_CONTEST_RADIUS + 4);
      if (threats.length < 2) return;
      const defenders = agents.filter((agent) => agent.side === "ct" && agent.alive && agent.lane === site);
      if (defenders.length >= 3) return;
      const offSite = agents.filter((agent) => agent.side === "ct" && agent.alive && agent.lane !== site && agent.lane !== "mid").sort((first, second) => distance(first, sitePoint) - distance(second, sitePoint) || first.id.localeCompare(second.id));
      const candidate = offSite[0] ?? agents.filter((agent) => agent.side === "ct" && agent.alive && agent.lane !== site && agent.role !== "AWPer").sort((first, second) => distance(first, sitePoint) - distance(second, sitePoint) || first.id.localeCompare(second.id))[0];
      if (!candidate || candidate.ctCheckTo === site) return;
      if (candidate.sns >= 75 && !candidate.ctCheckTo) {
        candidate.ctCheckTo = site;
        candidate.ctCheckUntil = roundElapsed + CT_CHECK_MS;
        candidate.path = [{ x: candidate.x, y: candidate.y }];
        candidate.waypoint = 1;
        candidate.holding = true;
        candidate.moving = false;
        candidate.baseAngle = angleTo(candidate, sitePoint) + 180;
        candidate.angle = candidate.baseAngle;
        event = `CT ${candidate.name} checks behind for 3s before rotating to ${site}.`;
        return;
      }
      const fromLane = candidate.lane;
      rotateCt(candidate, site, map);
      event = `CT ROTATE \xB7 ${candidate.name} leaves ${fromLane === "mid" ? "MID" : `${fromLane} SITE`} for ${site} \xB7 2+ attackers spotted.`;
    });
  }
  agents.forEach((agent) => {
    if (agent.side !== "ct" || !agent.alive || !agent.ctCheckTo) return;
    if (roundElapsed < (agent.ctCheckUntil ?? 0)) return;
    const to = agent.ctCheckTo;
    rotateCt(agent, to, map);
    event = `CT ${agent.name} completes the 3s check and rotates to ${to}.`;
  });
  ["ct", "t"].forEach((side) => {
    const live = agents.filter((agent) => agent.side === side && agent.alive);
    if (live.length !== 1 || c4) return;
    const hero = live[0];
    if (hero.clt < 70) return;
    if (side === "t" && (hero.carrier || hero.id === bombRescuerId)) return;
    hero.silent = true;
    if ((hero.awpRetreatUntil ?? 0) > roundElapsed) return;
    const enemies = agents.filter((agent) => agent.side !== side && agent.alive);
    if (!enemies.length || tick % 4 !== 0) return;
    const target = enemies.slice().sort((first, second) => distance(hero, first) - distance(hero, second) || first.id.localeCompare(second.id))[0];
    const goal = hero.path[hero.path.length - 1];
    if (goal && distance(goal, target) <= 6) return;
    const lane = navRoute(map, hero, target) ?? [{ x: hero.x, y: hero.y }, { x: target.x, y: target.y }];
    if (lane.length > 1) {
      hero.path = lane;
      hero.waypoint = 1;
      hero.holding = false;
      hero.moving = true;
      hero.angle = angleTo(hero, lane[1]);
      hero.baseAngle = hero.angle;
    }
    event = `1v${enemies.length} CLUTCH \xB7 ${hero.name} goes quiet and hunts the duel.`;
  });
  agents.forEach((agent) => {
    if (!agent.alive) return;
    const thinking = roundElapsed >= agent.thinkAt;
    if (thinking) agent.thinkAt = roundElapsed + agent.thinkEvery;
    if (agent.forcedOutUntil > roundElapsed) {
      const fire = fires.find((zone) => distance(agent, zone) < zone.radius + 1.6);
      if (fire) {
        if (map.nav) {
          const clear = fire.radius + 2.6;
          const walked = agent.path.slice(0, Math.max(1, agent.waypoint)).reverse().find((point) => distance(point, fire) >= clear);
          const safeNode = walked ?? map.nav.nodes.filter((node) => distance(node, agent) < 28 && distance(node, fire) >= clear).sort((first, second) => distance(second, fire) - distance(first, fire))[0];
          const retreatLane = safeNode ? navRoute(map, agent, safeNode) : null;
          if (retreatLane && retreatLane.length > 1) {
            agent.path = retreatLane;
            agent.waypoint = 1;
            agent.holding = false;
            agent.holdAnchor = null;
            agent.moving = true;
            agent.retreatPending = true;
            agent.angle = angleTo(agent, retreatLane[1]);
            event = `MOLOTOV denies cover \u2014 ${agent.name} falls back along the lane.`;
          } else {
            const dx2 = agent.x - fire.x;
            const dy2 = agent.y - fire.y;
            const gap2 = Math.hypot(dx2, dy2) || 1;
            agent.x = clamp2(agent.x + dx2 / gap2 * 1.4, 6, 94);
            agent.y = clamp2(agent.y + dy2 / gap2 * 1.4, 6, 94);
            const nextStep = {
              x: clamp2(agent.x + dx2 / gap2 * 1.5, 6, 94),
              y: clamp2(agent.y + dy2 / gap2 * 1.5, 6, 94)
            };
            agent.path = [{ x: agent.x, y: agent.y }, nextStep];
            agent.waypoint = 1;
            agent.holding = false;
            agent.holdAnchor = null;
            agent.moving = true;
            agent.retreatPending = true;
            agent.angle = Math.atan2(dy2, dx2) * 180 / Math.PI;
            event = `MOLOTOV denies cover \u2014 ${agent.name} is burned out of the angle.`;
            return;
          }
        }
        const dx = agent.x - fire.x;
        const dy = agent.y - fire.y;
        const gap = Math.hypot(dx, dy) || 1;
        agent.x = clamp2(agent.x + dx / gap * 1.15, 6, 94);
        agent.y = clamp2(agent.y + dy / gap * 1.15, 6, 94);
        agent.angle = Math.atan2(dy, dx) * 180 / Math.PI;
        agent.holding = false;
        agent.moving = true;
        agent.retreatPending = true;
        event = `MOLOTOV denies cover \u2014 ${agent.name} is forced out.`;
        return;
      }
      agent.forcedOutUntil = 0;
    }
    if (agent.role === "AWPer" && !(agent.side === "t" && !c4 && (agent.carrier || agent.id === bombRescuerId))) {
      const nearestEnemy = agents.filter((other) => other.side !== agent.side && other.alive).sort((first, second) => distance(agent, first) - distance(agent, second) || first.id.localeCompare(second.id))[0];
      const closeEnemy = Boolean(nearestEnemy && distance(agent, nearestEnemy) <= AWP_CLOSE_RANGE);
      const retreating = (agent.awpRetreatUntil ?? 0) > roundElapsed;
      if (closeEnemy || retreating) {
        if (closeEnemy) agent.awpRetreatUntil = Math.max(agent.awpRetreatUntil ?? 0, roundElapsed + AWP_RETREAT_MS);
        const goal = agent.path[agent.path.length - 1];
        const needsCover = !goal || distance(goal, agent) < 2 || Boolean(nearestEnemy && distance(goal, nearestEnemy) < 6 && distance(goal, agent) < 12);
        if (needsCover) {
          const mate = agents.filter((other) => other.side === agent.side && other.alive && other.id !== agent.id).sort((first, second) => distance(agent, first) - distance(agent, second) || first.id.localeCompare(second.id))[0];
          let assigned = false;
          if (closeEnemy && mate && distance(agent, mate) > 1.5) {
            const lane = navRoute(map, agent, mate) ?? [{ x: agent.x, y: agent.y }, { x: mate.x, y: mate.y }];
            agent.path = lane;
            event = `${agent.name} backs off toward a teammate.`;
            assigned = true;
          } else if (nearestEnemy) {
            const awayX = agent.x - nearestEnemy.x;
            const awayY = agent.y - nearestEnemy.y;
            const awayGap = Math.hypot(awayX, awayY) || 1;
            const cover = { x: clamp2(agent.x + awayX / awayGap * 8, 6, 94), y: clamp2(agent.y + awayY / awayGap * 8, 6, 94) };
            agent.path = [{ x: agent.x, y: agent.y }, cover];
            event = `${agent.name} repositions to cover after the shot.`;
            assigned = true;
          }
          if (assigned) {
            agent.waypoint = 1;
            agent.holding = false;
            agent.holdAnchor = null;
            agent.moving = true;
          }
        }
      }
    }
    if (agent.waypoint < agent.path.length) {
      let target = agent.path[agent.waypoint];
      const fireAhead = fires.find((fire) => distance(agent, fire) > fire.radius && (distance(target, fire) < fire.radius + 1 || pointSegmentDistance(fire, agent, target) < fire.radius * 0.9));
      if (fireAhead) {
        const awayX = agent.x - fireAhead.x;
        const awayY = agent.y - fireAhead.y;
        const awayGap = Math.hypot(awayX, awayY) || 1;
        const back = { x: clamp2(agent.x + awayX / awayGap * 3, 6, 94), y: clamp2(agent.y + awayY / awayGap * 3, 6, 94) };
        agent.path = [{ x: agent.x, y: agent.y }, back];
        agent.waypoint = 1;
        target = back;
        agent.holding = false;
        agent.moving = true;
        agent.retreatPending = true;
        agent.angle = angleTo(agent, back);
        agent.baseAngle = agent.angle;
        event = `MOLOTOV ahead \u2014 ${agent.name} backs off.`;
      }
      const smokeAhead = smokes.find((smoke) => distance(agent, smoke) >= smoke.radius && pointSegmentDistance(smoke, agent, target) < smoke.radius * 0.9);
      if (smokeAhead && agent.smokeWaitedId !== smokeAhead.id) {
        if ((agent.smokeWaitUntil ?? 0) <= roundElapsed) {
          agent.smokeWaitUntil = roundElapsed + 900;
          agent.smokeWaitedId = smokeAhead.id;
          event = `SMOKE ahead \u2014 ${agent.name} waits for it to clear.`;
        }
        if (roundElapsed < (agent.smokeWaitUntil ?? 0)) {
          applyHoldPose(agent, map, tick, roundElapsed, thinking);
          return;
        }
      }
      agent.holding = false;
      agent.holdAnchor = null;
      agent.moving = true;
      const dx = target.x - agent.x;
      const dy = target.y - agent.y;
      const gap = Math.hypot(dx, dy);
      if (gap < 1.1) {
        if (gap > 0.02) {
          agent.x = target.x;
          agent.y = target.y;
          agent.stuckMs = 0;
        }
        agent.waypoint += 1;
        return;
      }
      const executing = agent.role === "Entry" && agent.waypoint >= agent.path.length - 2;
      const tacticSpeed = agent.side === "t" && tactic === "Aggressive" ? 1.12 : agent.side === "ct" && tactic === "Defensive" ? 0.94 : 1;
      const setupSprint = agent.side === "ct" && roundElapsed < CT_SETUP_MS ? SETUP_SPRINT : 1;
      const retakeSprint = c4 && agent.side === "ct" ? RETAKE_SPRINT : 1;
      const diveBoost = agent.side === "t" && executeStartedAt !== null && (agent.execRole === "entry" || agent.execRole === "support" || agent.execRole === "igl") && roundElapsed >= executeStartedAt + EXECUTE_DIVE_DELAY_MS ? executeTactic === "Fast Execute" ? 1.45 : 1.25 : 1;
      const step = Math.min(gap, agent.speed * (executing ? tactic === "Aggressive" ? 1.48 : 1.28 : 1) * tacticSpeed * setupSprint * retakeSprint * diveBoost);
      const beforeX = agent.x;
      const beforeY = agent.y;
      agent.x += dx / gap * step;
      agent.y += dy / gap * step;
      agent.angle = angleTo(agent, target);
      agent.moving = true;
      if (Math.hypot(agent.x - beforeX, agent.y - beforeY) < 0.04) {
        agent.stuckMs += Math.max(0, elapsedMs);
        if (agent.stuckMs >= STUCK_LIMIT_MS) slideDetour(agent, target);
      } else {
        agent.stuckMs = 0;
      }
      if (agent.alertUntil > roundElapsed && agent.alert) {
        agent.angle = turnToward(agent.angle, angleTo(agent, agent.alert), 13);
      }
      if (!agent.silent && tick % 3 === 0) {
        rings.push({ id: `${now}-${agent.id}`, x: agent.x, y: agent.y, at: now, side: agent.side });
      }
      if (!agent.silent) {
        agents.forEach((other) => {
          if (other.side === agent.side || !other.alive) return;
          if (distance(other, agent) <= 24) {
            other.alert = { x: agent.x, y: agent.y };
            other.alertUntil = roundElapsed + 1800;
          }
        });
      }
      return;
    }
    if (agent.retreatPending) {
      const planted = c4 && postPlant === c4.site ? c4 : null;
      const prePlantGoal = () => {
        if (agent.carrier) return agent.staged ? agent.stageHold : map.sites[agent.site];
        if (executeStartedAt !== null) return map.sites[executeSite];
        if (agent.execRole === "lurker" || agent.execRole === "awp" || !agent.execRole) {
          const route = map.tRoutes[agent.lane];
          return route[route.length - 1] ?? null;
        }
        return stagePoint;
      };
      const target = planted ? agent.side === "t" ? agent.postPlantSpot : agent.retakeSpot : agent.side === "t" ? prePlantGoal() : null;
      if (!target) {
        agent.retreatPending = false;
      } else {
        const pathBlocked = fires.some((fire) => distance(target, fire) < fire.radius + 1 || pointSegmentDistance(fire, agent, target) < fire.radius * 0.9);
        if (!pathBlocked) {
          if (distance(agent, target) <= 1.2) {
            agent.retreatPending = false;
          } else {
            const lane = navRoute(map, agent, target) ?? [{ x: agent.x, y: agent.y }, { x: target.x, y: target.y }];
            if (lane.length > 1) {
              agent.path = lane;
              agent.waypoint = 1;
              agent.holding = false;
              agent.holdAnchor = null;
              agent.moving = true;
              agent.angle = angleTo(agent, lane[1] ?? target);
              agent.baseAngle = agent.angle;
              agent.retreatPending = false;
              return;
            }
            agent.retreatPending = false;
          }
        }
      }
    }
    if (!agent.holding) {
      agent.holdAnchor = null;
      if (agent.side === "ct" && roundElapsed < CT_SETUP_MS) {
        event = `CT ANCHOR \xB7 ${agent.name} holds ${agent.lane === "mid" ? "MID" : `${agent.lane} SITE`} as the T push arrives.`;
      }
      if (agent.side === "t" && agent.carrier && !c4 && !agent.staged) {
        const site = nearestSite(map, agent);
        const sitePoint = map.sites[site];
        if (insideSite(map, site, agent) && distance(agent, sitePoint) <= PLANT_RADIUS) {
          c4 = { x: sitePoint.x, y: sitePoint.y, site, at: now, plantedElapsed: roundElapsed, retakeFlashed: false };
          event = `C4 PLANTED at ${site} by ${agent.name} \xB7 0:40 fuse \xB7 defenders rotating to retake.`;
        }
      }
    }
    const defusing = Boolean(c4 && agent.side === "ct" && defuse?.agentId === agent.id && distance(agent, c4) < 3.6);
    applyHoldPose(agent, map, tick, roundElapsed, thinking, defusing);
    if (agent.alertUntil > roundElapsed && agent.alert) {
      agent.angle = turnToward(agent.angle, angleTo(agent, agent.alert), 15);
    } else if (agent.holding && agent.path.length > 1) {
      agent.angle = agent.baseAngle + Math.sin((tick + agent.sweep) * 0.08) * 8;
    } else {
      agent.angle = agent.baseAngle + Math.sin((tick + agent.sweep) * 0.12) * 24;
    }
  });
  if (!c4) {
    const used = (id) => smokes.some((smoke) => smoke.id === id) || fires.some((fire) => fire.id === id);
    agents.filter((agent) => agent.side === "ct" && agent.alive && agent.holding && !agent.utilityThrown).forEach((agent) => {
      const quality = utilityFactor(agent.sns);
      if (agent.lane === "mid") {
        if (used("ct-mid-smoke")) return;
        const mid = map.ctRoutes.mid[map.ctRoutes.mid.length - 1] ?? map.spawns.ct;
        smokes.push({ id: "ct-mid-smoke", x: mid.x, y: mid.y, radius: 4.6 * quality, at: now, until: roundElapsed + 7e3 + agent.sns * 25 });
        agent.utilityThrown = true;
        event = `CT ${agent.name} smokes ${map.name} mid \xB7 SNS ${agent.sns} sets the smoke size.`;
        return;
      }
      const approach = map.tRoutes[agent.lane];
      const choke = approach[approach.length - 2] ?? map.sites[agent.lane];
      const deep = approach[approach.length - 3] ?? choke;
      if (!used(`ct-${agent.lane}-smoke`)) {
        smokes.push({ id: `ct-${agent.lane}-smoke`, x: choke.x, y: choke.y, radius: 4.6 * quality, at: now, until: roundElapsed + 7e3 + agent.sns * 25 });
        agent.utilityThrown = true;
        event = `CT ${agent.name} smokes the ${agent.lane} choke \xB7 SNS ${agent.sns}.`;
        return;
      }
      if (!used(`ct-${agent.lane}-fire`)) {
        fires.push({ id: `ct-${agent.lane}-fire`, x: deep.x, y: deep.y, radius: 5.2 * quality, at: now, until: roundElapsed + 5500 + agent.sns * 30, owner: agent.id });
        agent.utilityThrown = true;
        event = `CT ${agent.name} molotovs the ${agent.lane} approach \xB7 SNS ${agent.sns}.`;
      }
    });
  }
  if (c4 && postPlant !== c4.site) {
    const site = c4.site;
    const planted = map.sites[site];
    postPlant = site;
    defuse = null;
    const aliveTs = agents.filter((agent) => agent.side === "t" && agent.alive).sort((first, second) => first.id.localeCompare(second.id));
    aliveTs.forEach((agent, slot) => assignPostPlantDefender(agent, map, site, slot));
    const ctDefuser = agents.filter((agent) => agent.side === "ct" && agent.alive).sort((first, second) => distance(first, planted) - distance(second, planted) || first.id.localeCompare(second.id))[0];
    let ctSlot = 0;
    agents.filter((agent) => agent.side === "ct" && agent.alive).forEach((agent) => {
      const slot = ctSlot++;
      const lane = navRoute(map, agent, planted);
      if (agent.id === ctDefuser?.id) {
        agent.path = lane && lane.length >= 2 ? lane : [{ x: agent.x, y: agent.y }, { x: planted.x, y: planted.y }];
        agent.retakeSpot = { x: planted.x, y: planted.y };
        agent.baseAngle = distance(agent, planted) > 0.1 ? angleTo(agent, planted) : map.holdAngles[site];
      } else {
        const route = lane && lane.length > 1 ? lane : map.ctRoutes[site];
        const guard = backAlongRoute(route, 4 + slot * 2);
        const guardLane = navRoute(map, agent, guard);
        agent.path = guardLane && guardLane.length >= 2 ? guardLane : [{ x: agent.x, y: agent.y }, { x: guard.x, y: guard.y }];
        agent.retakeSpot = { x: guard.x, y: guard.y };
        agent.baseAngle = angleTo(agent, guard);
      }
      agent.lane = site;
      agent.site = site;
      agent.waypoint = 1;
      agent.holding = false;
      agent.moving = true;
      agent.alert = null;
      agent.alertUntil = 0;
      agent.holdAnchor = null;
      agent.stuckMs = 0;
      agent.retreatPending = false;
      agent.angle = angleTo(agent, agent.path[1] ?? planted);
    });
    event = `C4 DOWN at ${site} \xB7 all ${aliveTs.length} Ts enter POST_PLANT_DEFEND crossfire, ${ctSlot} CTs sprint the retake.`;
  }
  if (c4 && postPlant === c4.site) {
    const site = c4.site;
    const missing = agents.filter((agent) => agent.side === "t" && agent.alive && agent.postPlantRole !== "POST_PLANT_DEFEND").sort((first, second) => first.id.localeCompare(second.id));
    if (missing.length) {
      const defenders = agents.filter((agent) => agent.side === "t" && agent.alive && agent.postPlantRole === "POST_PLANT_DEFEND").length;
      missing.forEach((agent, index) => assignPostPlantDefender(agent, map, site, defenders + index));
    }
  }
  if (c4 && postPlant === c4.site && !c4.retakeFlashed) {
    const bomb = c4;
    const tosser = agents.filter((agent) => agent.side === "ct" && agent.alive).sort((first, second) => second.sns - first.sns || first.id.localeCompare(second.id))[0];
    if (tosser) {
      const quality = utilityFactor(tosser.sns);
      flashes.push({ id: "retake-flash", x: bomb.x, y: bomb.y, at: now, until: roundElapsed + 520 });
      agents.filter((agent) => agent.side === "t" && agent.alive).forEach((agent) => {
        if (distance(agent, bomb) < 26 && angleGap(agent.angle, angleTo(agent, bomb)) < 100) {
          agent.blindUntil = roundElapsed + Math.round(1400 * quality);
          agent.blindedBy = tosser.id;
        }
      });
      c4 = { ...bomb, retakeFlashed: true };
      event = `RETAKE FLASH by ${tosser.name} on ${bomb.site} \xB7 SNS ${tosser.sns} extends the blind.`;
    }
  }
  if (!c4 && executeStartedAt !== null) {
    ["A", "B"].forEach((site) => {
      if (agents.some((agent) => agent.side === "t" && agent.utilityThrown)) return;
      if (smokes.some((smoke) => smoke.id === `t-${site}-smoke`)) return;
      const thrower = agents.filter((agent) => agent.side === "t" && agent.alive && !agent.utilityThrown && nearestSite(map, agent) === site && agent.waypoint >= agent.path.length - 2).sort((first, second) => utilityPriority(first.role) - utilityPriority(second.role) || first.id.localeCompare(second.id))[0];
      if (!thrower) return;
      const quality = utilityFactor(thrower.sns);
      const sitePoint = map.sites[site];
      const approachRoute = map.tRoutes[site];
      const flashPoint = approachRoute[approachRoute.length - 2] ?? sitePoint;
      const holdRoute = map.ctRoutes[site];
      const holdPoint = holdRoute[holdRoute.length - 1] ?? sitePoint;
      const seam = backAlongRoute(holdRoute, 9);
      thrower.utilityThrown = true;
      smokes.push({ id: `t-${site}-smoke`, x: seam.x, y: seam.y, radius: 4.8 * quality, at: now, until: roundElapsed + 8e3 + thrower.sns * 25 });
      flashes.push({ id: `t-${site}-flash`, x: flashPoint.x, y: flashPoint.y, at: now, until: roundElapsed + 460 });
      fires.push({ id: `t-${site}-fire`, x: holdPoint.x, y: holdPoint.y, radius: 5.6 * quality, at: now, until: roundElapsed + 6500 + thrower.sns * 25, owner: thrower.id });
      agents.filter((agent) => agent.side === "ct" && agent.alive).forEach((agent) => {
        if (distance(agent, flashPoint) < 24 && angleGap(agent.angle, angleTo(agent, flashPoint)) < 85) {
          agent.blindUntil = roundElapsed + Math.round(1200 + thrower.sns * 8);
          agent.blindedBy = thrower.id;
        }
      });
      event = `T ${site} execute by ${thrower.name} \xB7 smoke + flash + molotov \xB7 SNS ${thrower.sns}.`;
    });
  }
  const fakeReady = executeTactic === "Fake Execute" ? tick >= 8 && roundElapsed >= 1e3 : tick >= 16 && roundElapsed >= CT_SETUP_MS;
  if (!c4 && !fakeUsed && fakeReady) {
    const igl = agents.find((agent) => agent.side === "t" && agent.role === "IGL" && agent.alive);
    if (igl) {
      const aCount = agents.filter((agent) => agent.side === "t" && agent.alive && agent.lane === "A").length;
      const bCount = agents.filter((agent) => agent.side === "t" && agent.alive && agent.lane === "B").length;
      const from = executeTactic === "Fake Execute" ? executeSite : aCount >= bCount ? "A" : "B";
      const to = executeTactic === "Fake Execute" ? executeSite === "A" ? "B" : "A" : from === "A" ? "B" : "A";
      agents.filter((agent) => agent.side === "ct" && agent.alive).slice(0, 3).forEach((agent) => {
        agent.path = navRoute(map, agent, map.sites[to]) ?? [{ x: agent.x, y: agent.y }, ...map.ctRoutes[to].slice(1)];
        agent.waypoint = 1;
        agent.holding = false;
        agent.baseAngle = map.holdAngles[to];
      });
      fakeUsed = true;
      event = `IGL calls FAKE ${from} \u2192 ROTATE ${to} \xB7 defenders pulled out of position.`;
    }
  }
  fires.forEach((fire) => {
    agents.forEach((agent) => {
      if (agent.side !== "ct" || !agent.alive) return;
      if (distance(agent, fire) < fire.radius) {
        agent.forcedOutUntil = roundElapsed + 2400;
        agent.holding = false;
      }
    });
  });
  if (c4) {
    const bomb = c4;
    const aliveCts = agents.filter((agent) => agent.alive && agent.side === "ct").sort((first, second) => distance(first, bomb) - distance(second, bomb) || first.id.localeCompare(second.id));
    const defuser = aliveCts[0];
    if (defuse && !aliveCts.some((agent) => agent.id === defuse?.agentId)) defuse = null;
    agents.forEach((agent) => {
      if (!agent.alive || agent.side !== "ct" || agent.id !== defuser?.id) return;
      if (distance(agent, bomb) < 3.6) return;
      if (agent.forcedOutUntil > roundElapsed) return;
      if (agent.retreatPending) return;
      const goal = agent.path[agent.path.length - 1];
      if (goal && distance(goal, bomb) <= 0.6 && agent.waypoint < agent.path.length) return;
      const lane = navRoute(map, agent, bomb);
      agent.path = lane && lane.length >= 2 ? lane : [{ x: agent.x, y: agent.y }, { x: bomb.x, y: bomb.y }];
      agent.waypoint = 1;
      agent.holding = false;
      agent.holdAnchor = null;
      agent.moving = true;
      agent.angle = angleTo(agent, agent.path[1] ?? bomb);
      agent.baseAngle = agent.angle;
    });
  }
  if (!c4 && roundElapsed >= ROUND_MS) {
    event = "TIME EXPIRED \xB7 no plant \xB7 Counter-Terrorists take the round.";
    roundWinner = "ct";
    return finalize(buildState({ winner: roundWinner, respawnAt: now + 1600 }));
  }
  if (c4) {
    const planted = c4;
    const fuseLeft = Math.max(0, C4_FUSE_MS - (roundElapsed - planted.plantedElapsed));
    if (fuseLeft <= 0) {
      event = `C4 DETONATED at ${planted.site} \xB7 the Terrorists take the round.`;
      roundWinner = "t";
      return finalize(buildState({ winner: roundWinner, defuse: null, respawnAt: now + 1600 }));
    }
    if (postPlant === planted.site) {
      const nearestCt = agents.filter((agent) => agent.alive && agent.side === "ct").sort((first, second) => distance(first, planted) - distance(second, planted) || first.id.localeCompare(second.id))[0];
      const defuser = nearestCt && distance(nearestCt, planted) < 3.6 ? nearestCt : void 0;
      if (defuser) {
        defuser.holding = true;
        defuser.moving = false;
        defuser.holdAnchor = null;
        defuser.path = [{ x: defuser.x, y: defuser.y }];
        defuser.waypoint = 1;
        if (distance(defuser, planted) > 0.05) defuser.baseAngle = angleTo(defuser, planted);
        if (!defuse || defuse.agentId !== defuser.id) defuse = { agentId: defuser.id, startedAt: roundElapsed };
        const left = Math.max(0, DEFUSE_MS - (roundElapsed - defuse.startedAt));
        if (left <= 0) {
          event = `C4 DEFUSED! ${defuser.name} completes the retake for the CT side.`;
          roundWinner = "ct";
          return finalize(buildState({ winner: roundWinner, defuse: null, respawnAt: now + 1600 }));
        }
        event = `DEFUSE on ${planted.site} \xB7 ${defuser.name} on the bomb \xB7 ${(left / 1e3).toFixed(1)}s left.`;
      } else {
        defuse = null;
      }
    }
  }
  if (c4 && postPlant === c4.site && defuse) {
    const activeDefuse = defuse;
    const defuser = agents.find((agent) => agent.id === activeDefuse.agentId && agent.alive);
    if (defuser) {
      defuseReactionActive = true;
      const target = { x: defuser.x, y: defuser.y };
      agents.filter((agent) => agent.side === "t" && agent.alive).forEach((agent) => {
        agent.postPlantRole = "POST_PLANT_DEFEND";
        agent.postPlantReacting = true;
        agent.holding = false;
        agent.moving = true;
        agent.staged = false;
        agent.silent = false;
        agent.holdAnchor = null;
        agent.alert = { x: target.x, y: target.y };
        agent.alertUntil = roundElapsed + 1200;
        if (distance(agent, target) > 0.1) {
          agent.baseAngle = angleTo(agent, target);
          agent.angle = agent.baseAngle;
        }
        if (distance(agent, target) > 1.4) {
          const goal = agent.path[agent.path.length - 1];
          if (!goal || distance(goal, target) > 2) {
            const lane = navRoute(map, agent, target) ?? [{ x: agent.x, y: agent.y }, target];
            if (lane.length >= 2) {
              agent.path = lane;
              agent.waypoint = 1;
              agent.stuckMs = 0;
            }
          }
        }
      });
    }
  } else if (c4 && postPlant === c4.site) {
    agents.forEach((agent) => {
      if (agent.side === "t" && agent.alive && agent.postPlantReacting) agent.postPlantReacting = false;
    });
  }
  if (tick % 2 === 0 || defuseReactionActive) {
    const pairs = [];
    agents.forEach((ct) => {
      if (ct.side !== "ct" || !ct.alive) return;
      agents.forEach((t) => {
        if (t.side !== "t" || !t.alive) return;
        const gap = distance(ct, t);
        if (gap <= 15) pairs.push({ ct, t, gap });
      });
    });
    pairs.sort((a, b) => a.gap - b.gap);
    const shotClock = tick * 250;
    const ready = (agent) => agent.rechamberMs === 0 || agent.nextShotAt > 1e9 || shotClock >= agent.nextShotAt;
    const lastMan = (agent) => agents.filter((other) => other.side === agent.side && other.alive).length === 1;
    const tradeActive = (agent, opponent) => agent.tradeFor === opponent.id && (agent.tradeUntil ?? 0) >= roundElapsed;
    const duelRating = (agent, opponent, gap, surprise) => {
      if (!ready(agent)) return 0;
      const finalMan = lastMan(agent);
      let rating = powerOf(agent, finalMan);
      if (gap >= 9) rating += (agent.aim - 60) * 0.08 + (agent.role === "AWPer" ? 4 : 0);
      else if (gap <= 6) rating += (agent.rfl - 60) * 0.08 + (agent.role === "Entry" || agent.role === "Rifler" || agent.role === "Support" ? 3 : 0);
      if (finalMan) rating += (agent.clt - 60) * 0.12;
      if (tradeActive(agent, opponent)) rating *= TRADE_BONUS;
      if (roundElapsed < agent.blindUntil) rating *= 0.4;
      if (surprise) rating *= 1 + 0.25 * clamp2(agent.sns / 99, 0, 1);
      return rating;
    };
    for (const pair of pairs) {
      const ctSees = canSee(pair.ct, pair.t, smokes, roundElapsed);
      const tSees = canSee(pair.t, pair.ct, smokes, roundElapsed);
      if (!ctSees && !tSees) continue;
      if (!ready(pair.ct) && !ready(pair.t)) continue;
      let winner;
      let loser;
      let type;
      let weapon;
      if (ctSees && tSees) {
        const antiEco = sideAwarePower ? (ourSideNow === "ct" ? tactic : powerContext?.opponentTactic ?? "Balanced") === "Defensive" && (ourSideNow === "ct" ? economy.theirs : economy.ours) === "Eco" ? 7 : 0 : tactic === "Defensive" && economy.theirs === "Eco" ? 7 : 0;
        const liveCt = agents.filter((agent) => agent.side === "ct" && agent.alive).length;
        const liveT = agents.filter((agent) => agent.side === "t" && agent.alive).length;
        const ctRating = duelRating(pair.ct, pair.t, pair.gap, false) + (pair.ct.holding ? 4 : 2) + antiEco;
        const tRating = duelRating(pair.t, pair.ct, pair.gap, false);
        const ctChance = clamp2(
          chanceFromPower(ctRating, tRating, DUEL_POWER_SCALE) + edgeOf(pair.ct, liveCt === 1) - edgeOf(pair.t, liveT === 1),
          0.12,
          0.88
        );
        const ctWins = rng() < ctChance;
        winner = ctWins ? pair.ct : pair.t;
        loser = ctWins ? pair.t : pair.ct;
        type = "front";
        weapon = weaponFor(winner, type, rng);
        pair.ct.nextShotAt = shotClock + pair.ct.rechamberMs;
        pair.t.nextShotAt = shotClock + pair.t.rechamberMs;
        if (pair.ct.role === "AWPer") {
          pair.ct.awpRetreatUntil = roundElapsed + AWP_RETREAT_MS;
          pair.ct.path = [{ x: pair.ct.x, y: pair.ct.y }];
          pair.ct.waypoint = 1;
        }
        if (pair.t.role === "AWPer") {
          pair.t.awpRetreatUntil = roundElapsed + AWP_RETREAT_MS;
          pair.t.path = [{ x: pair.t.x, y: pair.t.y }];
          pair.t.waypoint = 1;
        }
        tracers.push({ id: `${now}-win-${winner.id}`, from: { x: winner.x, y: winner.y }, to: { x: loser.x, y: loser.y }, side: winner.side, type, weapon, at: now });
        tracers.push({ id: `${now}-miss-${loser.id}`, from: { x: loser.x, y: loser.y }, to: { x: winner.x, y: winner.y }, side: loser.side, type, miss: true, at: now });
      } else {
        const attacker = ctSees ? pair.ct : pair.t;
        if (!ready(attacker)) continue;
        const victim = ctSees ? pair.t : pair.ct;
        const behind = angleGap(victim.angle, angleTo(victim, attacker)) > 100;
        const attackerEdge = clamp2(chanceFromPower(
          duelRating(attacker, victim, pair.gap, true),
          duelRating(victim, attacker, pair.gap, false),
          DUEL_POWER_SCALE
        ), 0.5, 0.94);
        const attackerWins = rng() < attackerEdge;
        winner = attackerWins ? attacker : victim;
        loser = attackerWins ? victim : attacker;
        type = behind ? "flank" : "angle";
        weapon = weaponFor(winner, type, rng);
        attacker.nextShotAt = shotClock + attacker.rechamberMs;
        if (attacker.role === "AWPer") {
          attacker.awpRetreatUntil = roundElapsed + AWP_RETREAT_MS;
          attacker.path = [{ x: attacker.x, y: attacker.y }];
          attacker.waypoint = 1;
        }
        tracers.push({ id: `${now}-${winner.id}`, from: { x: winner.x, y: winner.y }, to: { x: loser.x, y: loser.y }, side: winner.side, type, weapon, at: now });
        event = behind ? `${winner.name} catches ${loser.name} from behind \xB7 FLANK.` : `${winner.name} punishes ${loser.name} outside their cone.`;
      }
      loser.alive = false;
      markers.push({ id: `${now}-${loser.id}`, x: loser.x, y: loser.y, side: loser.side, name: loser.name });
      const assist = utilityAssist(agents, winner, loser, fires, roundElapsed);
      const tradeKill = tradeActive(winner, loser);
      kills = [{
        id: `${now}-${loser.id}-feed`,
        killer: winner.name,
        victim: loser.name,
        killerSide: winner.side,
        victimSide: loser.side,
        killerSlot: winner.slotId,
        victimSlot: loser.slotId,
        weapon,
        at: now,
        assist,
        trade: tradeKill || void 0
      }, ...kills];
      if (loser.side === "t" && loser.execRole === "entry") {
        const follower = agents.find((agent) => agent.side === "t" && agent.alive && (agent.execRole === "support" || agent.execRole === "igl"));
        if (follower) {
          follower.tradeFor = winner.id;
          follower.tradeUntil = roundElapsed + TRADE_WINDOW_MS;
          event = `${event} \xB7 ${follower.name} has the TRADE window on ${winner.name}.`;
        }
      }
      if (type === "front") {
        event = pair.ct.holding || pair.t.holding ? `${winner.name} wins the angle hold against ${loser.name}${winner.role === "AWPer" ? " with the AWP" : ""}.` : `${winner.name} wins the head-on duel against ${loser.name}.`;
      }
      if (!c4 && loser.side === "t" && loser.carrier) {
        loser.carrier = false;
        bombDrop = { x: loser.x, y: loser.y, site: loser.site, at: now };
        event = `C4 DROPPED \xB7 ${loser.name} fell with the bomb \xB7 the nearest T must recover it.`;
      }
      const rotation = replanAfterDeath(agents, map, loser, c4);
      if (rotation) event = `${event} \xB7 ${rotation}`;
      const ctAlive = agents.filter((agent) => agent.side === "ct" && agent.alive);
      const tAlive = agents.filter((agent) => agent.side === "t" && agent.alive);
      if (!clutch) {
        if (ctAlive.length === 1 && tAlive.length > 1) clutch = { side: "ct", name: ctAlive[0].name, enemies: tAlive.length };
        else if (tAlive.length === 1 && ctAlive.length > 1) clutch = { side: "t", name: tAlive[0].name, enemies: ctAlive.length };
      }
      if (!ctAlive.length || !tAlive.length && !c4) {
        const hero = ctAlive[0] ?? tAlive[0];
        if (clutch && hero && clutch.side === hero.side) {
          event = `1v${clutch.enemies} CLUTCH! ${hero.name} closes it out.`;
        } else if (!ctAlive.length) {
          event = c4 ? `ALL CTs DOWN \xB7 ${c4.site} site lost \xB7 the C4 is still live.` : "Round lost \xB7 defenders eliminated.";
        } else {
          event = "Round secured \xB7 all attackers eliminated.";
        }
        roundWinner = ctAlive.length ? "ct" : "t";
        respawnAt = now + 1500;
        return finalize(buildState({ winner: roundWinner }));
      }
      break;
    }
  }
  return buildState({});
};
var radarMapById = (id) => MAPS[id];
var radarRngFor = (seed, round) => seed === void 0 ? Math.random : mulberry32(seed + round * 7919);
var clamp3 = (value, min, max) => Math.min(max, Math.max(min, value));
var adrFromKills = (kills, rounds, role, skill = 70) => Math.max(25, Math.min(165, Math.round(42 + kills / Math.max(1, rounds) * 72 + (role === "AWPer" ? 5 : 0) + (skill - 70) * 0.18)));
var ratingFor = (stats) => {
  const rounds = Math.max(1, stats.rounds);
  const kpr = stats.kills / rounds;
  const dpr = stats.deaths / rounds;
  const impact = (stats.assists * 0.12 + stats.multiKills * 0.35 + stats.openingKills * 0.22 + stats.clutches * 0.45) / rounds;
  const kast = clamp3(0.35 + (stats.kills + stats.assists) / (rounds * 2.6), 0, 0.95);
  const rating = 73e-4 * kast * 100 + 0.3591 * kpr - 0.5329 * dpr + 0.2372 * impact + 32e-4 * stats.adr + 0.1587;
  return Number(clamp3(rating, 0.3, 2).toFixed(2));
};
function roundMvp(kills, winnerSide, roster) {
  const scored = roster.map((player) => {
    const playerKills = kills.filter((kill) => kill.killerSide === winnerSide && kill.killer === player.name).length;
    const deaths = kills.filter((kill) => kill.victimSide === winnerSide && kill.victim === player.name).length;
    const openingKills = kills[0] && kills[0].killerSide === winnerSide && kills[0].killer === player.name ? 1 : 0;
    const multiKills = playerKills >= 2 ? 1 : 0;
    const adr = adrFromKills(playerKills, 1, player.role, player.skill);
    const rating = ratingFor({ kills: playerKills, deaths, assists: 0, openingKills, clutches: 0, multiKills, adr, rounds: 1 });
    return { name: player.name, rating, kills: playerKills };
  });
  scored.sort((a, b) => b.rating - a.rating || b.kills - a.kills || a.name.localeCompare(b.name));
  return scored[0] ? { name: scored[0].name, rating: scored[0].rating } : { name: roster[0]?.name ?? "910", rating: 0 };
}
var isLiveMatchDecided = (score) => score.us + score.them <= 24 ? score.us >= 13 || score.them >= 13 : Math.max(score.us, score.them) >= 16 && Math.abs(score.us - score.them) >= 2;
var tag = (name, color, min, max, gem, serialTotal, accent) => ({
  name,
  color,
  ...accent ? { accent } : {},
  soft: `${color}26`,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  min,
  max,
  gem,
  ...serialTotal ? { serialTotal } : {}
});
var CARD_TAGS = [
  tag("Common", "#b5703a", 40, 54, "Bronze"),
  tag("Uncommon", "#c3cbd9", 55, 69, "Silver"),
  tag("Rare", "#4ade80", 70, 79, "Emerald"),
  tag("Legendary", "#f5c451", 80, 84, "Gold"),
  tag("Epic", "#b91c1c", 85, 89, "Ruby", 149),
  tag("Mythic", "#a855f7", 90, 92, "Amethyst", 99),
  tag("Wonderkid", "#3b82f6", 93, 94, "Diamond", 75),
  tag("OTW", "#ef4444", 95, 96, "Pink Diamond", 25),
  tag("1 of 1", "#f8fafc", 99, 99, "Dark Matter", void 0, "#fbbf24")
];
var TAG_BY_NAME = new Map(CARD_TAGS.map((entry) => [entry.name, entry]));
var tagNamed = (name) => TAG_BY_NAME.get(name) ?? CARD_TAGS[0];
var cardTagFor = (ovr) => {
  const rating = Number.isFinite(ovr) ? Math.round(ovr) : CARD_TAGS[0].min;
  if (rating >= 99) return tagNamed("1 of 1");
  if (rating >= 97) return tagNamed("OTW");
  if (rating >= 95) return tagNamed("OTW");
  if (rating >= 93) return tagNamed("Wonderkid");
  if (rating >= 90) return tagNamed("Mythic");
  if (rating >= 85) return tagNamed("Epic");
  if (rating >= 80) return tagNamed("Legendary");
  if (rating >= 70) return tagNamed("Rare");
  if (rating >= 55) return tagNamed("Uncommon");
  return tagNamed("Common");
};
var isOneOfOneCard = (card) => Boolean(card.oneOfOne) || card.rarity === "1 of 1" || String(card.serial ?? "").toUpperCase() === "1 OF 1";
var cardTagForCard = (card) => {
  const rating = Number.isFinite(card.ovr) ? Math.round(card.ovr) : 40;
  if (card.myPro) return cardTagFor(Math.min(96, rating));
  if (isOneOfOneCard(card)) return tagNamed("1 of 1");
  if (rating >= 97) return tagNamed("OTW");
  return cardTagFor(rating);
};
var CARD_TAG_FILTER_ORDER = [...CARD_TAGS].reverse();
var CARD_STAT_AXES = ["aim", "rfl", "sns", "clt"];
var MIN_STAT_SPREAD = 12;
var MIN_STAT = 1;
var MAX_STAT = 99;
var ROLE_PROFILE = {
  AWPer: { aim: 10, rfl: -11, sns: -4, clt: 5 },
  Entry: { aim: 9, rfl: 6, sns: -8, clt: -7 },
  IGL: { aim: -9, rfl: -7, sns: 10, clt: 6 },
  Rifler: { aim: 8, rfl: 5, sns: -7, clt: -6 },
  Lurker: { aim: -7, rfl: 6, sns: 8, clt: -7 }
};
var normalizeCardRole = (role) => role === "Support" ? "Lurker" : role === "AWPer" || role === "Entry" || role === "IGL" || role === "Rifler" || role === "Lurker" ? role : "Rifler";
var profileFor = (role) => ROLE_PROFILE[normalizeCardRole(role)];
var hash32 = (value) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  return hash >>> 0;
};
var clampStat = (value) => Math.max(MIN_STAT, Math.min(MAX_STAT, Math.round(value)));
var spreadOf = (values) => Math.max(...values) - Math.min(...values);
var indexOfMax = (values) => values.indexOf(Math.max(...values));
var indexOfMin = (values) => values.indexOf(Math.min(...values));
var roleSubStats = (ovr, role, seed) => {
  const base = clampStat(Number(ovr) || 1);
  const profile = profileFor(role);
  const key = `${typeof seed === "number" ? "n" : "s"}:${seed}`;
  const offsets = CARD_STAT_AXES.map((axis) => profile[axis] + (hash32(`${key}#${axis}`) >>> 11) % 7 - 3);
  const drift = Math.round(offsets.reduce((sum, value) => sum + value, 0) / offsets.length);
  const wanted = offsets.map((offset) => base + offset - drift);
  const slide = Math.min(0, MAX_STAT - Math.max(...wanted)) + Math.max(0, MIN_STAT - Math.min(...wanted));
  const values = wanted.map((value) => clampStat(value + slide));
  for (let guard = 0; guard < 4 * MAX_STAT && spreadOf(values) < MIN_STAT_SPREAD; guard += 1) {
    const high = indexOfMax(values);
    const low = indexOfMin(values);
    if (values[high] < MAX_STAT) values[high] += 1;
    else if (values[low] > MIN_STAT) values[low] -= 1;
    else break;
  }
  const priority = CARD_STAT_AXES.map((_, index) => index).sort((left, right) => profile[CARD_STAT_AXES[right]] - profile[CARD_STAT_AXES[left]]);
  const fits = (next) => spreadOf(next) >= MIN_STAT_SPREAD && new Set(next).size === next.length;
  let difference = 4 * base - values.reduce((sum, value) => sum + value, 0);
  while (difference !== 0) {
    let changed = false;
    for (const index of priority) {
      if (difference > 0 && values[index] < MAX_STAT) {
        const next = [...values];
        next[index] += 1;
        if (!fits(next)) continue;
        values[index] += 1;
        difference -= 1;
        changed = true;
      } else if (difference < 0 && values[index] > MIN_STAT) {
        const next = [...values];
        next[index] -= 1;
        if (!fits(next)) continue;
        values[index] -= 1;
        difference += 1;
        changed = true;
      }
      if (difference === 0) break;
    }
    if (!changed) break;
  }
  for (let guard = 0; guard < 2 * MAX_STAT && new Set(values).size < values.length; guard += 1) {
    const index = [...priority].reverse().find((axis) => values.some((value, other) => other !== axis && value === values[axis]));
    if (index === void 0) break;
    let moved = false;
    for (const delta of [-1, 1]) {
      const candidate = values[index] + delta;
      if (candidate < MIN_STAT || candidate > MAX_STAT) continue;
      if (values.some((value, other) => other !== index && value === candidate)) continue;
      const next = [...values];
      next[index] = candidate;
      if (spreadOf(next) < MIN_STAT_SPREAD) continue;
      values[index] = candidate;
      moved = true;
      break;
    }
    if (!moved) break;
  }
  return { aim: values[0], rfl: values[1], sns: values[2], clt: values[3] };
};
var LEAGUE_ROLES = ["Entry", "AWPer", "IGL", "Rifler", "Lurker"];
var CHEM_ROLE_POINTS = 24;
var CHEM_LINK_POINTS = { team: 8, country: 5, region: 2, myPro: 5 };
var CHEM_REGION = {
  SK: "Europe/CIS",
  UA: "Europe/CIS",
  RU: "Europe/CIS",
  DE: "Europe/CIS",
  PL: "Europe/CIS",
  RO: "Europe/CIS",
  IL: "Europe/CIS",
  LT: "Europe/CIS",
  FI: "Europe/CIS",
  DK: "Europe/CIS",
  HU: "Europe/CIS",
  EE: "Europe/CIS",
  BA: "Europe/CIS",
  FR: "Europe/CIS",
  LV: "Europe/CIS",
  NO: "Europe/CIS",
  SE: "Europe/CIS",
  TR: "Europe/CIS",
  PT: "Europe/CIS",
  BY: "Europe/CIS",
  GB: "Europe/CIS",
  MK: "Europe/CIS",
  ES: "Europe/CIS",
  CZ: "Europe/CIS",
  GR: "Europe/CIS",
  RS: "Europe/CIS",
  XK: "Europe/CIS",
  MN: "Asia-Pacific",
  KZ: "Asia-Pacific",
  AU: "Asia-Pacific",
  CN: "Asia-Pacific",
  BR: "Americas",
  CA: "Americas",
  US: "Americas",
  AR: "Americas",
  GT: "Americas"
};
var clamp4 = (value, min, max) => Math.min(max, Math.max(min, value));
var finite = (value) => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : null;
};
var asRecord = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : null;
var normalizeRole = (role, fallback) => {
  if (role === "Support") return "Lurker";
  return LEAGUE_ROLES.includes(String(role)) ? role : fallback;
};
var regionFor = (country) => CHEM_REGION[country.trim().toUpperCase()] ?? "";
var MY_PRO_TRAIT_BONUS = {
  "Tactical Genius": { aim: 0, rfl: 0, sns: 0, clt: 0, chem: 5 },
  "Clutch Master": { aim: 0, rfl: 0, sns: 0, clt: 3, chem: 0 },
  "Entry Demon": { aim: 0, rfl: 3, sns: 0, clt: 0, chem: 0 },
  Deadeye: { aim: 3, rfl: 0, sns: 0, clt: 0, chem: 0 }
};
var myProTraitsFor = (card) => {
  const stored = Array.isArray(card.myProTraits) ? card.myProTraits.filter((trait) => typeof trait === "string") : [];
  const derived = [];
  if ((finite(card.wins) ?? 0) >= 100) derived.push("Tactical Genius");
  if ((finite(card.myProClutches) ?? 0) >= 50) derived.push("Clutch Master");
  if ((finite(card.myProPicks) ?? 0) >= 250) derived.push("Entry Demon");
  if ((finite(card.kills) ?? 0) >= 500) derived.push("Deadeye");
  return [.../* @__PURE__ */ new Set([...stored, ...derived])];
};
var myProBonuses = (traits) => traits.reduce((sum, trait) => {
  const bonus = MY_PRO_TRAIT_BONUS[trait];
  if (!bonus) return sum;
  return { aim: sum.aim + bonus.aim, rfl: sum.rfl + bonus.rfl, sns: sum.sns + bonus.sns, clt: sum.clt + bonus.clt, chem: sum.chem + bonus.chem };
}, { aim: 0, rfl: 0, sns: 0, clt: 0, chem: 0 });
var perkTier = (level, slot) => slot === 1 ? level >= 30 ? 3 : level >= 15 ? 2 : 1 : level >= 40 ? 3 : level >= 20 ? 2 : 1;
var perkScale = (level, slot, values) => values[perkTier(level, slot) - 1];
var readPerks = (row, saveData) => {
  if (Array.isArray(row.perks)) return row.perks.filter((perk) => typeof perk === "string");
  const profile = asRecord(saveData?.profile);
  const legacy = [profile?.perk, profile?.perk2].filter((perk) => typeof perk === "string");
  if (legacy.length) return legacy;
  return Array.isArray(saveData?.perks) ? (saveData?.perks).filter((perk) => typeof perk === "string") : [];
};
var readCards = (row, saveData) => {
  const lists = [
    row.owned_cards,
    saveData?.owned,
    saveData?.ownedCards,
    saveData?.cards
  ];
  const cards = [];
  const seen = /* @__PURE__ */ new Set();
  lists.forEach((list) => {
    if (!Array.isArray(list)) return;
    list.forEach((entry) => {
      const card = asRecord(entry);
      if (!card) return;
      const typed = card;
      const key = String(typed.instanceId ?? typed.id ?? typed.name ?? "");
      if (!key || seen.has(key)) return;
      seen.add(key);
      cards.push(typed);
    });
  });
  return cards;
};
var coachBonusesFor = (ovr) => ovr <= 54 ? { chemBonus: 1, tacticalBonus: 0 } : ovr <= 64 ? { chemBonus: 2, tacticalBonus: 0 } : ovr <= 79 ? { chemBonus: 3, tacticalBonus: 1 } : ovr <= 87 ? { chemBonus: 4, tacticalBonus: 1 } : { chemBonus: 5, tacticalBonus: 2 };
var readCoach = (saveData) => {
  if (!saveData) return { chemBonus: 0, tacticalBonus: 0 };
  const owned = Array.isArray(saveData.ownedCoaches) ? saveData.ownedCoaches : [];
  const copies = owned.flatMap((entry) => {
    if (typeof entry === "string") return [{ id: entry, instanceId: entry }];
    const record = asRecord(entry);
    return record ? [record] : [];
  });
  if (!copies.length) return { chemBonus: 0, tacticalBonus: 0 };
  const wanted = [saveData.coachCard, saveData.coachId, saveData.coach, saveData.activeCoach, saveData.equippedCoach].filter((value) => typeof value === "string" && Boolean(value.trim()));
  const copy = wanted.flatMap((key) => copies.filter((entry) => entry.instanceId === key || entry.id === key))[0] ?? copies[0];
  const copyId = typeof copy.instanceId === "string" ? copy.instanceId : "";
  const id = typeof copy.id === "string" ? copy.id : "";
  const starsMap = asRecord(saveData.coachStars ?? saveData.activeCoachStars) ?? {};
  const starsRaw = finite(starsMap[copyId]) ?? finite(starsMap[id]) ?? finite(copy.stars) ?? 1;
  const stars = clamp4(Math.floor(starsRaw), 1, 5);
  const extra = stars - 1;
  const baseChem = finite(copy.chemBonus);
  const baseTact = finite(copy.tacticalBonus);
  const baseOvr = finite(copy.ovr) ?? 42;
  const fallback = coachBonusesFor(baseOvr);
  const chemBonus = (baseChem ?? fallback.chemBonus) + extra;
  const tacticalBonus = (baseTact ?? fallback.tacticalBonus) + extra;
  return { chemBonus: Math.max(0, chemBonus), tacticalBonus: Math.max(0, tacticalBonus) };
};
var chemistryLink = (a, b) => {
  const tagA = cardTagForCard({ ovr: a.ovr, oneOfOne: a.oneOfOne, rarity: a.rarity, serial: a.serial, myPro: a.myPro });
  const tagB = cardTagForCard({ ovr: b.ovr, oneOfOne: b.oneOfOne, rarity: b.rarity, serial: b.serial, myPro: b.myPro });
  const universal = !a.myPro && tagA.min >= 90 || !b.myPro && tagB.min >= 90;
  const myPro = a.myPro || b.myPro;
  const team = a.team === b.team;
  const country = Boolean(a.country && a.country === b.country);
  const region = Boolean(regionFor(a.country) && regionFor(a.country) === regionFor(b.country));
  if (universal || team) return CHEM_LINK_POINTS.team;
  if (country) return CHEM_LINK_POINTS.country;
  if (region) return CHEM_LINK_POINTS.region;
  if (myPro) return CHEM_LINK_POINTS.myPro;
  return 0;
};
var calculateChemistry = (cards, perks, tactChemBonus, coachChemBonus, myProChemBonus) => {
  if (!cards.length) return 0;
  let pairPoints = 0;
  cards.forEach((card, index) => {
    cards.slice(index + 1).forEach((other) => {
      pairPoints += chemistryLink(card, other);
    });
  });
  const tactical = perks.includes("Tactical Genius") ? Math.max(3, tactChemBonus) : tactChemBonus;
  const raw = cards.length / 5 * CHEM_ROLE_POINTS + pairPoints + Math.max(0, tactical) + Math.max(0, coachChemBonus) + Math.max(0, myProChemBonus);
  return Math.min(100, Math.round(raw));
};
var resolveCard = (card, slot, perks, level) => {
  const name = typeof card.name === "string" ? card.name.trim() : "";
  if (!name) return null;
  const role = normalizeRole(card.role, slot);
  const baseOvr = clamp4(Math.round(finite(card.ovr) ?? 0), 1, 99);
  if (!(baseOvr >= 1)) return null;
  const levelBonus = card.myPro ? 0 : clamp4(Math.floor(finite(card.level) ?? 1), 1, 5) - 1;
  const generated = roleSubStats(baseOvr, role, name);
  const hasStoredStats = [card.aim, card.rfl, card.sns, card.clt].some((value) => finite(value) !== null);
  const stat = (value, key) => {
    const raw = finite(value);
    if (raw !== null) return raw;
    return hasStoredStats ? baseOvr : generated[key];
  };
  const mastery = card.myPro ? myProBonuses(myProTraitsFor(card)) : { aim: 0, rfl: 0, sns: 0, clt: 0, chem: 0 };
  const aimPerk = perks.includes("Aim Coach") ? perkScale(level, 1, [2, 4, 6]) : 0;
  const clutchPerk = perks.includes("Clutch Master") ? perkScale(level, 2, [3, 6, 9]) : 0;
  return {
    name,
    role,
    slot,
    ovr: Math.min(99, baseOvr + levelBonus),
    aim: Math.min(99, stat(card.aim, "aim") + levelBonus + mastery.aim + Math.max(0, aimPerk - 2)),
    rfl: Math.min(99, stat(card.rfl, "rfl") + levelBonus + mastery.rfl),
    sns: Math.min(99, stat(card.sns, "sns") + levelBonus + mastery.sns),
    clt: Math.min(99, stat(card.clt, "clt") + levelBonus + mastery.clt + clutchPerk),
    team: typeof card.team === "string" ? card.team : "",
    country: typeof card.country === "string" ? card.country : "",
    myPro: Boolean(card.myPro),
    oneOfOne: Boolean(card.oneOfOne) || card.serial === "1 OF 1" || card.rarity === "1 of 1",
    rarity: typeof card.rarity === "string" ? card.rarity : "",
    serial: typeof card.serial === "string" ? card.serial : "",
    level: clamp4(Math.floor(finite(card.level) ?? 1), 1, 5)
  };
};
var neutralReplaySide = (prefix) => ({
  source: "neutral",
  players: LEAGUE_ROLES.map((role, index) => ({
    name: `${prefix}${index + 1}`,
    role,
    slot: role,
    ovr: 70,
    aim: 70,
    rfl: 70,
    sns: 70,
    clt: 70
  })),
  chemistry: 0,
  coachTactical: 0
});
var WORLD_DB = {
  FURIA: [['KSCERATO', 'Support', 92, 'BR'], ['molodoy', 'AWPer', 93, 'KZ'], ['FalleN', 'IGL', 86, 'BR'], ['yuurih', 'Rifler', 87, 'BR'], ['YEKINDAR', 'Entry', 91, 'LV']],
  MOUZ: [['torzsi', 'AWPer', 90, 'HU'], ['xertioN', 'Support', 91, 'IL'], ['Spinx', 'Rifler', 92, 'IL'], ['xelex', 'Entry', 88, 'KZ'], ['PR', 'IGL', 86, 'PL']],
  'Team Vitality': [['ZywOo', 'AWPer', 96, 'FR'], ['ropz', 'Rifler', 94, 'EE'], ['flameZ', 'Entry', 93, 'IL'], ['mezii', 'IGL', 92, 'GB'], ['jL', 'Support', 87, 'LT']],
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
var SILVER_DB = {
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
var BRONZE_DB = {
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

var REAL_DB = { ...SILVER_DB, ...BRONZE_DB, ...WORLD_DB };

var WORLD_TEAMS = Object.keys(WORLD_DB);
var SILVER_TEAMS = Object.keys(SILVER_DB);
var BRONZE_TEAMS = Object.keys(BRONZE_DB);
var ALL_TEAMS = [...WORLD_TEAMS, ...SILVER_TEAMS, ...BRONZE_TEAMS];

const hashOf = (value) => {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

const rngOf = (seed) => {
  let state = seed || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
};

var ecoClamp = (value, min, max) => Math.max(min, Math.min(max, value));

const ROLE_SHAPE = {
  AWPer: [4, -3, 3, -1],
  Entry: [2, 4, -3, -2],
  IGL: [-2, -2, 2, 5],
  Rifler: [2, 2, -1, -1],
  Support: [-1, -2, 2, 3],
};
const OVR_SPREAD = [1, 0, 1, -1, -2];

var statLine = (team, name, role, index, fixedOvr) => {
  const rand = rngOf(hashOf(`${team.name}:${name}:${team.ovr}`));
  const ovr = ecoClamp(fixedOvr ?? team.ovr + OVR_SPREAD[index] + Math.round(rand() * 2) - 1, 50, 99);
  const [aim, rfl, sns, clt] = ROLE_SHAPE[role];
  const jitter = () => Math.round(rand() * 4) - 2;
  return {
    name,
    role,
    ovr,
    aim: ecoClamp(ovr + aim + jitter(), 50, 99),
    rfl: ecoClamp(ovr + rfl + jitter(), 50, 99),
    sns: ecoClamp(ovr + sns + jitter(), 50, 99),
    clt: ecoClamp(ovr + clt + jitter(), 50, 99),
  };
};

var ecoTeamRoster = (team) => {
  const real = REAL_DB[team.name];
  if (!real || real.length !== 5) return [];
  return real.map(([name, role, ovr], index) => statLine(team, name, role, index, ovr));
};

var botReplaySide = (ovr, prefix, clubName) => {
  const value = finite(ovr);
  if (value === null || value < 40) return null;
  const rating = clamp4(Math.round(value), 40, 99);
  const coachTactical = Math.min(6, Math.max(1, Math.round((rating - 50) / 8)));
  const name = typeof clubName === "string" ? clubName.trim() : "";
  const roster = name ? ecoTeamRoster({ name, ovr: rating }) : [];
  if (roster.length === 5) {
    const slotFor = (role) => role === "Support" ? "Lurker" : role;
    const pool = [...roster];
    const players2 = LEAGUE_ROLES.map((slot) => {
      let at = pool.findIndex((player2) => slotFor(player2.role) === slot);
      if (at < 0) at = 0;
      const [player] = pool.splice(at, 1);
      return { name: player.name, role: player.role, slot, ovr: player.ovr, aim: player.aim, rfl: player.rfl, sns: player.sns, clt: player.clt };
    });
    return {
      source: "bot",
      players: players2,
      chemistry: 60,
      coachTactical
    };
  }
  const players = LEAGUE_ROLES.map((role, index) => {
    const line = roleSubStats(rating, role, `${prefix}:bot:${role}:${index}`);
    return { name: `${prefix}${index + 1}`, role, slot: role, ovr: rating, aim: line.aim, rfl: line.rfl, sns: line.sns, clt: line.clt };
  });
  return {
    source: "bot",
    players,
    chemistry: 60,
    coachTactical
  };
};
var profileReplaySide = (row, prefix) => {
  const saveData = asRecord(row.save_data);
  const cards = readCards(row, saveData);
  const squad = asRecord(row.active_squad);
  const squadList = Array.isArray(row.active_squad) ? row.active_squad : null;
  if (!squad && !squadList) return null;
  const findCard = (entry) => {
    if (typeof entry === "string") {
      return cards.find((card) => card.instanceId === entry) ?? cards.find((card) => card.id === entry) ?? null;
    }
    const record = asRecord(entry);
    if (!record) return null;
    const key = [record.instanceId, record.id].find((value) => typeof value === "string" && Boolean(value));
    return (key ? cards.find((card) => card.instanceId === key) ?? cards.find((card) => card.id === key) : null) ?? (typeof record.name === "string" ? record : null);
  };
  const perks = readPerks(row, saveData);
  const level = clamp4(Math.floor(finite(row.level) ?? finite(asRecord(saveData?.profile)?.level) ?? finite(saveData?.level) ?? 1), 1, 100);
  const resolved = [];
  let myProChemBonus = 0;
  for (const slot of LEAGUE_ROLES) {
    const entry = squad ? squad[slot] : squadList ? squadList[LEAGUE_ROLES.indexOf(slot)] : void 0;
    const card = findCard(entry);
    if (!card) return null;
    const player = resolveCard(card, slot, perks, level);
    if (!player) return null;
    resolved.push(player);
    if (card.myPro && myProTraitsFor(card).includes("Tactical Genius")) myProChemBonus = 5;
  }
  const coach = readCoach(saveData);
  const tactChemBonus = perks.includes("Tactical Genius") ? perkScale(level, 1, [3, 6, 10]) : 0;
  const chemistry = calculateChemistry(resolved, perks, tactChemBonus, coach.chemBonus, myProChemBonus);
  const players = resolved.map((card) => ({
    name: card.name,
    role: card.role,
    slot: card.slot,
    ovr: card.ovr,
    aim: card.aim,
    rfl: card.rfl,
    sns: card.sns,
    clt: card.clt
  }));
  void prefix;
  return {
    source: "profile",
    players,
    chemistry,
    coachTactical: coach.tacticalBonus
  };
};
var isHumanStanding = (standing) => Boolean(standing.userId) || standing.kind === "human" || standing.kind === "player" || standing.clubId.startsWith("online-");
var profileUserId = (standing) => {
  if (standing.userId) return standing.userId;
  if (standing.clubId.startsWith("online-")) return standing.clubId.slice("online-".length) || null;
  return null;
};
var resolveReplaySide = async (standing, prefix, getProfile) => {
  if (isHumanStanding(standing)) {
    const userId = profileUserId(standing);
    if (userId && getProfile) {
      try {
        const row = await getProfile(userId);
        const side = row ? profileReplaySide(row, prefix) : null;
        if (side) return side;
      } catch {
      }
    }
    return neutralReplaySide(prefix);
  }
  return botReplaySide(standing.ovr ?? null, prefix, standing.clubName ?? null) ?? neutralReplaySide(prefix);
};
var resolveReplayMatchup = async (homeStanding, awayStanding, getProfile) => {
  const [home, away] = await Promise.all([
    resolveReplaySide(homeStanding, "H", getProfile),
    resolveReplaySide(awayStanding, "A", getProfile)
  ]);
  return { home, away };
};
var REPLAY_ENGINE = "radar-replay-v2";
var REPLAY_ROLES = ["Entry", "AWPer", "IGL", "Rifler", "Lurker"];
var REPLAY_TACTICS = ["Aggressive", "Balanced", "Defensive"];
var RADAR_MAPS = ["Mirage", "Dust2", "Ancient", "Anubis"];
var leagueReplayMatchId = (input) => `league:${Math.max(1, Math.floor(Number(input.season) || 1))}:${Math.max(0, Math.floor(Number(input.division) || 0))}:${input.dayKey}:${Math.floor(Number(input.round) || 0)}:${input.homeId}:${input.awayId}`;
var leagueReplaySeed = (input) => {
  const matchId = leagueReplayMatchId(input);
  return matchSeed(
    matchId,
    Math.max(1, Math.floor(Number(input.season) || 1)),
    Math.floor(Number(input.round) || 0),
    `${input.dayKey}|d${input.division}|${input.homeId}|${input.awayId}`
  );
};
var replayMapFor = (seed) => RADAR_MAPS[Math.abs(Math.floor(seed)) % RADAR_MAPS.length];
var replayTacticFor = (seed) => REPLAY_TACTICS[(seed >>> 0) % REPLAY_TACTICS.length];
var engineRoster = (side, prefix) => {
  const players = Array.isArray(side.players) ? side.players.slice(0, 5) : [];
  return LEAGUE_ROLES.map((role, index) => {
    const player = players[index];
    return {
      name: `${prefix}${index + 1}`,
      role: player?.role ?? role,
      slot: player?.slot ?? player?.role ?? role,
      ovr: Number.isFinite(Number(player?.ovr)) ? Number(player?.ovr) : 70,
      aim: Number.isFinite(Number(player?.aim)) ? Number(player?.aim) : 70,
      rfl: Number.isFinite(Number(player?.rfl)) ? Number(player?.rfl) : 70,
      sns: Number.isFinite(Number(player?.sns)) ? Number(player?.sns) : 70,
      clt: Number.isFinite(Number(player?.clt)) ? Number(player?.clt) : 70
    };
  });
};
var normalizeSide = (side, prefix) => {
  if (!side || !Array.isArray(side.players) || side.players.length < 5) return neutralReplaySide(prefix);
  return {
    source: side.source ?? "neutral",
    players: side.players.slice(0, 5).map((player, index) => {
      const role = LEAGUE_ROLES[index];
      const clampStat2 = (value, fallback) => {
        const number = Number(value);
        return Number.isFinite(number) ? Math.max(1, Math.min(99, Math.round(number))) : fallback;
      };
      return {
        name: typeof player.name === "string" && player.name.trim() ? player.name.trim() : `${prefix}${index + 1}`,
        role: player.role ?? role,
        slot: player.slot ?? player.role ?? role,
        ovr: clampStat2(player.ovr, 70),
        aim: clampStat2(player.aim, 70),
        rfl: clampStat2(player.rfl, 70),
        sns: clampStat2(player.sns, 70),
        clt: clampStat2(player.clt, 70)
      };
    }),
    chemistry: Math.max(0, Math.min(100, Math.round(Number(side.chemistry) || 0))),
    coachTactical: Math.max(0, Math.min(20, Math.round(Number(side.coachTactical) || 0)))
  };
};
var replayEconomyForRound = (round) => {
  const cycle = (Math.max(1, round) - 1) % 8 + 1;
  if (cycle === 1) return { ours: "Pistol", theirs: "Pistol" };
  if (cycle === 2) return { ours: "Eco", theirs: "Full Buy" };
  if (cycle === 3) return { ours: "Force Buy", theirs: "Full Buy" };
  if (cycle === 6) return { ours: "Full Buy", theirs: "Eco" };
  if (cycle === 7) return { ours: "Full Buy", theirs: "Force Buy" };
  return { ours: "Full Buy", theirs: "Full Buy" };
};
var decided = (home, away) => isLiveMatchDecided({ us: home, them: away });
var teamFromSlot = (slot, name, home, away) => {
  const raw = slot ?? "";
  const parsed = /^(us|them)#(\d+)$/.exec(raw);
  if (parsed) {
    const team = parsed[1] === "us" ? "home" : "away";
    const index = Math.max(0, Math.min(4, Number(parsed[2]) || 0));
    return { team, index, slot: slotKey(team === "home" ? "us" : "them", index) };
  }
  const homeIndex = home.findIndex((player) => player.name === name);
  if (homeIndex >= 0) return { team: "home", index: homeIndex, slot: slotKey("us", homeIndex) };
  const awayIndex = away.findIndex((player) => player.name === name);
  return { team: "away", index: Math.max(0, awayIndex), slot: slotKey("them", Math.max(0, awayIndex)) };
};
function runLeagueReplay(input, matchup) {
  const seed = leagueReplaySeed(input);
  const matchId = leagueReplayMatchId(input);
  const mapId = replayMapFor(seed);
  const map = radarMapById(mapId);
  const tactic = replayTacticFor(seed);
  const homeSnap = normalizeSide(matchup?.home, "H");
  const awaySnap = normalizeSide(matchup?.away, "A");
  const home = engineRoster(homeSnap, "H");
  const away = engineRoster(awaySnap, "A");
  const rounds = [];
  const kda = {
    home: REPLAY_ROLES.map((role, index) => ({ index, slot: index, name: `H${index + 1}`, role, kills: 0, deaths: 0, assists: 0 })),
    away: REPLAY_ROLES.map((role, index) => ({ index, slot: index, name: `A${index + 1}`, role, kills: 0, deaths: 0, assists: 0 }))
  };
  let homeScore = 0;
  let awayScore = 0;
  let elapsedMs = 0;
  let memory;
  let ctAdaptation;
  let round = 1;
  while (!decided(homeScore, awayScore) && round <= 80) {
    const homeSide = round <= 12 ? "ct" : "t";
    const swapSides = homeSide === "t";
    const economy = replayEconomyForRound(round);
    const powerContext = {
      opponentTactic: tactic,
      ourSide: homeSide,
      ourCounter: false,
      theirCounter: false,
      chemistry: homeSnap.chemistry,
      coachTactical: homeSnap.coachTactical,
      opponentChemistry: awaySnap.chemistry,
      opponentCoachTactical: awaySnap.coachTactical
    };
    const rng = radarRngFor(seed, round);
    const tCoachTactical = homeSide === "t" ? homeSnap.coachTactical : awaySnap.coachTactical;
    let state = createRadarRound(map, home, away, swapSides, round, { memory, ctAdaptation, coachTactical: tCoachTactical });
    let now = 0;
    for (let step = 0; step < 6e3 && state.respawnAt === null; step += 1) {
      state = advanceRadar(state, map, home, away, economy, tactic, swapSides, 250, rng, powerContext, now);
      now += 250;
    }
    if (state.respawnAt === null) throw new Error(`Replay round ${round} did not settle.`);
    memory = state.memory;
    ctAdaptation = state.ctAdaptation;
    const winnerSide = state.winner ?? (state.agents.some((agent) => agent.side === "ct" && agent.alive) ? "ct" : "t");
    const homeWon = winnerSide === homeSide;
    const homeAlive = state.agents.filter((agent) => agent.side === homeSide && agent.alive).length;
    const awayAlive = state.agents.filter((agent) => agent.side !== homeSide && agent.alive).length;
    const winningAgents = state.agents.filter((agent) => agent.side === winnerSide);
    const mvp = roundMvp(
      state.kills.map((kill) => ({
        killer: kill.killer,
        victim: kill.victim,
        killerSide: kill.killerSide === winnerSide ? "us" : "them",
        victimSide: kill.victimSide === winnerSide ? "us" : "them"
      })),
      "us",
      winningAgents.map((agent) => ({ name: agent.name, role: agent.role, skill: slotPower(agent, agent.slot) }))
    ).name;
    const mvpAgent = state.agents.find((agent) => agent.name === mvp);
    const mvpSlot = teamFromSlot(mvpAgent?.id, mvp, home, away);
    if (homeWon) homeScore += 1;
    else awayScore += 1;
    const replayKills = state.kills.map((kill) => {
      const killer = teamFromSlot(kill.killerSlot, kill.killer, home, away);
      const victim = teamFromSlot(kill.victimSlot, kill.victim, home, away);
      const assist = kill.assist ? (() => {
        const slot = teamFromSlot(kill.assist.slot, kill.assist.name, home, away);
        return { name: kill.assist.name, team: slot.team, index: slot.index, slot: slot.slot, side: kill.assist.side };
      })() : void 0;
      return {
        id: kill.id,
        killer: kill.killer,
        victim: kill.victim,
        killerTeam: killer.team,
        victimTeam: victim.team,
        killerIndex: killer.index,
        victimIndex: victim.index,
        killerSlot: killer.slot,
        victimSlot: victim.slot,
        killerSide: kill.killerSide,
        victimSide: kill.victimSide,
        weapon: kill.weapon,
        at: kill.at,
        ...typeof kill.trade === "boolean" ? { trade: kill.trade } : {},
        ...assist ? { assist } : {}
      };
    });
    replayKills.forEach((kill) => {
      kda[kill.killerTeam][kill.killerIndex].kills += 1;
      kda[kill.victimTeam][kill.victimIndex].deaths += 1;
      if (kill.assist) kda[kill.assist.team][kill.assist.index].assists += 1;
    });
    const roundElapsed = Math.max(0, Math.round(state.roundElapsed));
    elapsedMs += roundElapsed;
    rounds.push({
      round,
      homeSide,
      homeWon,
      homeAlive,
      awayAlive,
      mvp,
      mvpTeam: mvpSlot.team,
      mvpIndex: mvpSlot.index,
      event: state.event,
      kills: replayKills,
      score: { home: homeScore, away: awayScore },
      elapsedMs: roundElapsed
    });
    round += 1;
  }
  if (!decided(homeScore, awayScore)) throw new Error("Replay did not reach a final score.");
  const winnerId = homeScore > awayScore ? input.homeId : input.awayId;
  return {
    engine: REPLAY_ENGINE,
    matchId,
    seed,
    map: mapId,
    tactic,
    season: input.season,
    dayKey: input.dayKey,
    division: input.division,
    round: input.round,
    homeId: input.homeId,
    awayId: input.awayId,
    homeScore,
    awayScore,
    winnerId,
    elapsedMs,
    rounds,
    kda,
    matchups: { home: homeSnap, away: awaySnap }
  };
}

// supabase/functions/league-round-replay/handler.ts
var errorResult = (status, code, message) => ({
  status,
  body: { ok: false, error: { code, message } }
});
var toInt = (value) => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? Math.trunc(number) : NaN;
};
var toText = (value) => typeof value === "string" ? value.trim() : "";
var parseReplayInput = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw;
  const season = toInt(body.season ?? body.p_season);
  const division = toInt(body.division ?? body.p_division);
  const round = toInt(body.round ?? body.p_round);
  const dayKey = toText(body.dayKey ?? body.day_key ?? body.p_day_key);
  const homeId = toText(body.homeId ?? body.home_id ?? body.p_home_id);
  const awayId = toText(body.awayId ?? body.away_id ?? body.p_away_id);
  if (!Number.isFinite(season) || !Number.isFinite(division) || !Number.isFinite(round)) return null;
  if (season < 1 || season > 99) return null;
  if (division < 0 || division > 14) return null;
  if (round < 0 || round > 23) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return null;
  const [year, month, day] = dayKey.split("-").map(Number);
  const parsedDay = new Date(Date.UTC(year, month - 1, day));
  if (parsedDay.getUTCFullYear() !== year || parsedDay.getUTCMonth() !== month - 1 || parsedDay.getUTCDate() !== day) return null;
  if (!homeId || !awayId || homeId === awayId) return null;
  if (homeId.length > 120 || awayId.length > 120) return null;
  return { season, dayKey, division, round, homeId, awayId };
};
var isHumanStanding2 = (row) => Boolean(row && (row.user_id || row.kind === "human" || row.kind === "player" || row.club_id.startsWith("online-")));
var ownsFixture = (rows, userId) => {
  if (!userId) return false;
  const club = `online-${userId}`;
  return rows.some((row) => row.user_id === userId || row.club_id === club);
};
var normalizeKda = (value, fallback) => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const typed = value;
    if (Array.isArray(typed.home) && Array.isArray(typed.away)) return { home: typed.home, away: typed.away };
  }
  return fallback ?? { home: [], away: [] };
};
var replayFromRow = (row, created) => {
  const data = row.replay_data && typeof row.replay_data === "object" && !Array.isArray(row.replay_data) ? row.replay_data : {};
  const seed = Number(row.seed) >>> 0;
  const input = {
    season: Number(row.season),
    dayKey: String(row.day_key),
    division: Number(row.division),
    round: Number(row.round),
    homeId: String(row.home_id),
    awayId: String(row.away_id)
  };
  const rounds = Array.isArray(data.rounds) ? data.rounds : [];
  return {
    ok: true,
    created,
    engine: row.engine || data.engine || REPLAY_ENGINE,
    matchId: String(row.match_id),
    seed,
    map: data.map || replayMapFor(seed),
    tactic: data.tactic || replayTacticFor(seed),
    season: input.season,
    dayKey: input.dayKey,
    division: input.division,
    round: input.round,
    homeId: input.homeId,
    awayId: input.awayId,
    homeScore: Number(row.home_score),
    awayScore: Number(row.away_score),
    winnerId: String(row.winner_id),
    elapsedMs: Number(data.elapsedMs) || 0,
    rounds,
    kda: normalizeKda(row.kda, data.kda),
    ...data.matchups ? { matchups: data.matchups } : {}
  };
};
async function handleLeagueRoundReplay(rawBody, userId, deps) {
  try {
    if (!userId) return errorResult(401, "UNAUTHORIZED", "Sign in required.");
    const input = parseReplayInput(rawBody);
    if (!input) return errorResult(400, "INVALID_REQUEST", "season, dayKey, division, round, homeId and awayId are required.");
    const [homeStanding, awayStanding] = await Promise.all([
      deps.getStanding(input, input.homeId),
      deps.getStanding(input, input.awayId)
    ]);
    if (!homeStanding || !awayStanding) {
      return errorResult(404, "FIXTURE_NOT_FOUND", "The fixture is not part of this day/division.");
    }
    const rows = [homeStanding, awayStanding];
    if (!isHumanStanding2(homeStanding) && !isHumanStanding2(awayStanding)) {
      return errorResult(422, "AI_FIXTURE", "AI vs AI fixtures use the light auto-sim and store no replay.");
    }
    if (!ownsFixture(rows, userId)) {
      return errorResult(403, "NOT_FIXTURE_PARTICIPANT", "Your club does not play this fixture.");
    }
    const stored = await deps.getStoredReplay(input);
    if (stored) return { status: 200, body: replayFromRow(stored, false) };
    const matchup = await resolveReplayMatchup(
      { clubId: homeStanding.club_id, userId: homeStanding.user_id, kind: homeStanding.kind, ovr: homeStanding.ovr, clubName: homeStanding.club_name },
      { clubId: awayStanding.club_id, userId: awayStanding.user_id, kind: awayStanding.kind, ovr: awayStanding.ovr, clubName: awayStanding.club_name },
      deps.getClubProfile
    );
    const replay = runLeagueReplay(input, matchup);
    const saved = await deps.saveReplayAtomic(input, replay, userId);
    if (!saved.ok) {
      return errorResult(409, "SAVE_REFUSED", saved.reason || "The replay could not be saved.");
    }
    const row = saved.row ?? {
      season: replay.season,
      day_key: replay.dayKey,
      division: replay.division,
      round: replay.round,
      home_id: replay.homeId,
      away_id: replay.awayId,
      match_id: replay.matchId,
      seed: replay.seed,
      home_score: replay.homeScore,
      away_score: replay.awayScore,
      winner_id: replay.winnerId,
      replay_data: replay,
      kda: replay.kda,
      engine: replay.engine
    };
    return { status: 200, body: replayFromRow(row, saved.created) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? "Unknown error");
    return errorResult(500, "SERVER_ERROR", message);
  }
}

// supabase/functions/_shared/leagueAutoFixtures.js
var AUTO_SLOTS_PER_DAY = 24;
var AUTO_TWO_STAGE_START_DAY_KEY = "2026-12-17";
var AUTO_TWO_STAGE_START_SLOT = 15;
var LEAGUE_UTC_OFFSET_MS = 8 * 60 * 60 * 1e3;
var DAY_MS = 864e5;
var clampInt = (value, min, max) => Math.max(min, Math.min(max, Math.floor(Number(value) || 0)));
var isHumanAutoClub = (row) => Boolean(row.userId) || row.kind === "human" || row.kind === "player" || row.clubId.startsWith("online-");
var autoLeagueDayKey = (now = Date.now()) => {
  const date = new Date(now + LEAGUE_UTC_OFFSET_MS);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
};
var autoLeagueRoundsElapsed = (now = Date.now()) => {
  const shifted = now + LEAGUE_UTC_OFFSET_MS;
  const dayStart = shifted - shifted % DAY_MS - LEAGUE_UTC_OFFSET_MS;
  const minutes = (now - dayStart) / 6e4;
  const completed = clampInt((minutes - 30) / 60 + 1, 0, AUTO_SLOTS_PER_DAY);
  const hour = Math.floor(minutes / 60);
  const offset = minutes - hour * 60;
  const live = hour >= 0 && hour < AUTO_SLOTS_PER_DAY && offset >= 30 && offset < 40;
  return live ? Math.max(0, completed - 1) : completed;
};
var isTwoStageAutoSlot = (dayKey, slot) => {
  const value = Math.floor(Number(slot));
  return Boolean(dayKey) && dayKey >= AUTO_TWO_STAGE_START_DAY_KEY && value >= AUTO_TWO_STAGE_START_SLOT && value < AUTO_SLOTS_PER_DAY;
};
function buildAutoSchedule(teamIds) {
  const pool = [...teamIds].sort();
  const odd = pool.length % 2 === 1;
  if (odd) pool.push("bye");
  const rounds = [];
  for (let round = 0; round < pool.length - 1; round += 1) {
    const pairs = [];
    for (let index = 0; index < pool.length / 2; index += 1) pairs.push([pool[index], pool[pool.length - 1 - index]]);
    if (odd) {
      const byeIndex = pairs.findIndex((pair) => pair.includes("bye"));
      const userBye = byeIndex >= 0 && pairs[byeIndex].includes("user");
      if (userBye && pairs.length > 1) {
        const otherIndex = pairs.findIndex((_, index) => index !== byeIndex);
        const opponent = pairs[otherIndex][0];
        pairs[byeIndex] = ["user", opponent];
        pairs.splice(otherIndex, 1);
      } else if (byeIndex >= 0) pairs.splice(byeIndex, 1);
    }
    rounds.push(pairs);
    pool.splice(1, 0, pool.pop());
  }
  return rounds;
}
var TWO_STAGE_RANK_PAIRS = [
  [[1, 10], [8, 12], [6, 14], [4, 16], [2, 15], [3, 13], [5, 11], [7, 9]],
  [[1, 9], [11, 7], [13, 5], [15, 3], [16, 2], [14, 4], [12, 6], [10, 8]],
  [[1, 8], [6, 10], [4, 12], [2, 14], [3, 16], [5, 15], [7, 13], [9, 11]],
  [[1, 7], [9, 5], [11, 3], [13, 2], [15, 4], [16, 6], [14, 8], [12, 10]],
  [[1, 6], [4, 8], [2, 10], [3, 12], [5, 14], [7, 16], [9, 15], [11, 13]],
  [[1, 5], [7, 3], [9, 2], [11, 4], [13, 6], [15, 8], [16, 10], [14, 12]],
  [[1, 4], [2, 6], [3, 8], [5, 10], [7, 12], [9, 14], [11, 16], [13, 15]],
  [[1, 3], [5, 2], [7, 4], [9, 6], [11, 8], [13, 10], [15, 12], [16, 14]],
  [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16]]
];
var rankedBeforeSlot = (teams, fixtures, beforeSlot) => {
  const table = new Map(teams.map((team) => [team.clubId, {
    id: team.clubId,
    ovr: Math.max(1, Math.min(99, Math.round(Number(team.ovr) || 50))),
    points: 0,
    roundDiff: 0,
    wins: 0
  }]));
  fixtures.filter((fixture) => fixture.round >= 0 && fixture.round < beforeSlot).slice().sort((a, b) => a.round - b.round).forEach((fixture) => {
    if (fixture.homeId === "bye" || fixture.awayId === "bye") return;
    const home = table.get(fixture.homeId);
    const away = table.get(fixture.awayId);
    if (!home || !away || home === away) return;
    const homeScore = Math.max(0, Math.floor(Number(fixture.homeScore) || 0));
    const awayScore = Math.max(0, Math.floor(Number(fixture.awayScore) || 0));
    home.roundDiff += homeScore - awayScore;
    away.roundDiff += awayScore - homeScore;
    if (homeScore > awayScore) {
      home.wins += 1;
      home.points += 3;
    } else if (awayScore > homeScore) {
      away.wins += 1;
      away.points += 3;
    } else {
      home.points += 1;
      away.points += 1;
    }
  });
  return [...table.values()].sort((a, b) => b.points - a.points || b.roundDiff - a.roundDiff || b.wins - a.wins || b.ovr - a.ovr || a.id.localeCompare(b.id)).map((team) => team.id);
};
function planAutoRoundFixtures(opts) {
  const division = Math.max(0, Math.min(14, Math.floor(Number(opts.division) || 0)));
  const slot = clampInt(opts.round, 0, AUTO_SLOTS_PER_DAY - 1);
  const byId = new Map(opts.teams.map((team) => [team.clubId, team]));
  let pairs;
  if (isTwoStageAutoSlot(opts.dayKey, slot)) {
    const ranked = rankedBeforeSlot(opts.teams, opts.fixtures, slot);
    const pattern = TWO_STAGE_RANK_PAIRS[slot - AUTO_TWO_STAGE_START_SLOT] ?? [];
    pairs = pattern.flatMap(([homeRank, awayRank]) => {
      const homeId = ranked[homeRank - 1];
      const awayId = ranked[awayRank - 1];
      return homeId && awayId ? [[homeId, awayId]] : [];
    });
  } else {
    const schedule = buildAutoSchedule(opts.teams.map((team) => team.clubId));
    pairs = schedule[slot % Math.max(1, schedule.length)] ?? [];
  }
  return pairs.flatMap(([homeId, awayId]) => {
    if (homeId === "bye" || awayId === "bye" || homeId === awayId) return [];
    if (!byId.has(homeId) || !byId.has(awayId)) return [];
    return [{ division, round: slot, homeId, awayId }];
  });
}
export {
  AUTO_SLOTS_PER_DAY,
  AUTO_TWO_STAGE_START_DAY_KEY,
  AUTO_TWO_STAGE_START_SLOT,
  autoLeagueDayKey,
  autoLeagueRoundsElapsed,
  buildAutoSchedule,
  isHumanAutoClub,
  isTwoStageAutoSlot,
  planAutoRoundFixtures
};
// supabase/functions/league-round-replay/auto.ts
var isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
var toInt2 = (value) => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? Math.trunc(number) : NaN;
};
var validDayKey = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
};
var parseAutoOptions = (raw) => {
  if (raw === null || raw === void 0) return { dayKey: null, season: null, rounds: null, untilRound: null };
  if (!isRecord(raw)) return null;
  let dayKey = null;
  const rawDay = raw.dayKey ?? raw.day_key;
  if (rawDay !== void 0 && rawDay !== null && rawDay !== "") {
    if (typeof rawDay !== "string" || !validDayKey(rawDay.trim())) return null;
    dayKey = rawDay.trim();
  }
  let season = null;
  const rawSeason = raw.season;
  if (rawSeason !== void 0 && rawSeason !== null && rawSeason !== "") {
    const parsed = toInt2(rawSeason);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 99) return null;
    season = parsed;
  }
  let rounds = null;
  if (raw.rounds !== void 0 && raw.rounds !== null) {
    if (!Array.isArray(raw.rounds) || raw.rounds.length > AUTO_SLOTS_PER_DAY) return null;
    const parsed = raw.rounds.map(toInt2);
    if (parsed.some((round) => !Number.isFinite(round) || round < 0 || round >= AUTO_SLOTS_PER_DAY)) return null;
    rounds = [...new Set(parsed)].sort((a, b) => a - b);
  }
  let untilRound = null;
  if (raw.untilRound !== void 0 && raw.untilRound !== null && raw.untilRound !== "") {
    const parsed = toInt2(raw.untilRound);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > AUTO_SLOTS_PER_DAY) return null;
    untilRound = parsed;
  }
  return { dayKey, season, rounds, untilRound };
};
var errorResult2 = (status, code, message) => ({
  status,
  body: { ok: false, error: { code, message } }
});
var fixtureKey = (fixture) => [fixture.homeId, fixture.awayId].sort().join("|");
var replayInputFor = (season, dayKey, division, round, homeId, awayId) => ({
  season,
  dayKey,
  division,
  round,
  homeId,
  awayId
});
async function handleLeagueRoundAuto(rawBody, deps) {
  try {
    const options = parseAutoOptions(rawBody);
    if (!options) return errorResult2(400, "INVALID_REQUEST", "Invalid auto replay options.");
    const now = deps.now ? deps.now() : Date.now();
    const today = autoLeagueDayKey(now);
    const dayKey = options.dayKey ?? today;
    if (dayKey > today) {
      return {
        status: 200,
        body: { ok: true, season: options.season ?? await deps.getSeason(dayKey), dayKey, rounds: [], created: 0, skipped: 0, synced: false, fixtures: [] }
      };
    }
    const season = options.season ?? await deps.getSeason(dayKey);
    let targetRounds;
    if (options.rounds) {
      targetRounds = options.rounds;
    } else if (options.untilRound !== null) {
      targetRounds = Array.from({ length: options.untilRound }, (_, round) => round);
    } else if (dayKey === today) {
      targetRounds = Array.from({ length: autoLeagueRoundsElapsed(now) }, (_, round) => round);
    } else {
      targetRounds = Array.from({ length: AUTO_SLOTS_PER_DAY }, (_, round) => round);
    }
    const [standings, resets] = await Promise.all([
      deps.getStandings(season, dayKey),
      deps.getResets(season, dayKey)
    ]);
    let fixtures = await deps.getFixtures(season, dayKey);
    const teamsByDivision = /* @__PURE__ */ new Map();
    standings.forEach((row) => {
      if (!row.clubId) return;
      const division = Math.max(0, Math.min(14, Math.floor(Number(row.division) || 0)));
      const group = teamsByDivision.get(division);
      if (group) group.push(row);
      else teamsByDivision.set(division, [row]);
    });
    const resetByDivision = /* @__PURE__ */ new Map();
    resets.forEach((row) => {
      const division = Math.max(0, Math.min(14, Math.floor(Number(row.division) || 0)));
      const fromRound = Math.max(0, Math.min(AUTO_SLOTS_PER_DAY, Math.floor(Number(row.fromRound) || 0)));
      if (fromRound > 0) resetByDivision.set(division, fromRound);
    });
    const results = [];
    const warnings = [];
    let created = 0;
    let skipped = 0;
    let failed = 0;
    const existingByRound = (rows) => {
      const map = /* @__PURE__ */ new Map();
      rows.forEach((row) => {
        const key = `${row.division}|${row.round}`;
        const group = map.get(key);
        if (group) group.push(row);
        else map.set(key, [row]);
      });
      return map;
    };
    const processRounds = async (rounds) => {
      if (!rounds.length) return 0;
      const existing = existingByRound(fixtures);
      let createdInBatch = 0;
      const divisions = [...teamsByDivision.keys()].sort((a, b) => a - b);
      for (const division of divisions) {
        const teams = teamsByDivision.get(division) ?? [];
        if (teams.length < 2) continue;
        const humanIds = new Set(teams.filter(isHumanAutoClub).map((team) => team.clubId));
        if (!humanIds.size) continue;
        const fromRound = resetByDivision.get(division) ?? 0;
        for (const round of rounds) {
          if (round < fromRound) continue;
          const rows = existing.get(`${division}|${round}`) ?? [];
          const used = /* @__PURE__ */ new Set();
          rows.forEach((row) => {
            used.add(row.homeId);
            used.add(row.awayId);
          });
          const playedPairs = new Set(rows.map(fixtureKey));
          const pairs = planAutoRoundFixtures({ teams, fixtures, dayKey, division, round });
          for (const pair of pairs) {
            if (!humanIds.has(pair.homeId) && !humanIds.has(pair.awayId)) continue;
            if (used.has(pair.homeId) || used.has(pair.awayId)) {
              skipped += 1;
              continue;
            }
            if (playedPairs.has(fixtureKey(pair))) {
              skipped += 1;
              continue;
            }
            const input = replayInputFor(season, dayKey, division, round, pair.homeId, pair.awayId);
            const stored = await deps.getStoredReplay(input);
            if (stored) {
              skipped += 1;
              continue;
            }
            const homeRow = teams.find((team) => team.clubId === pair.homeId);
            const awayRow = teams.find((team) => team.clubId === pair.awayId);
            const matchup = homeRow && awayRow ? await resolveReplayMatchup(
              { clubId: homeRow.clubId, userId: homeRow.userId, kind: homeRow.kind, ovr: homeRow.ovr, clubName: homeRow.clubName ?? null },
              { clubId: awayRow.clubId, userId: awayRow.userId, kind: awayRow.kind, ovr: awayRow.ovr, clubName: awayRow.clubName ?? null },
              deps.getClubProfile
            ) : void 0;
            const replay = runLeagueReplay(input, matchup);
            const saved = await deps.saveReplayAtomic(input, replay, null);
            if (!saved.ok) {
              failed += 1;
              warnings.push(`save-refused ${division}/${round}/${pair.homeId}|${pair.awayId}: ${saved.reason ?? "unknown"}`);
              continue;
            }
            used.add(pair.homeId);
            used.add(pair.awayId);
            playedPairs.add(fixtureKey(pair));
            const row = saved.row;
            const homeScore = Number(row?.home_score ?? replay.homeScore);
            const awayScore = Number(row?.away_score ?? replay.awayScore);
            results.push({
              division,
              round,
              homeId: pair.homeId,
              awayId: pair.awayId,
              created: saved.created,
              homeScore,
              awayScore
            });
            fixtures.push({
              division,
              round,
              homeId: pair.homeId,
              awayId: pair.awayId,
              homeScore,
              awayScore
            });
            if (saved.created) {
              created += 1;
              createdInBatch += 1;
            } else {
              skipped += 1;
            }
          }
        }
      }
      return createdInBatch;
    };
    const earlyRounds = targetRounds.filter((round) => round < 15);
    const lateRounds = targetRounds.filter((round) => round >= 15);
    const earlyCreated = await processRounds(earlyRounds);
    if (earlyCreated > 0 && lateRounds.length) {
      fixtures = await deps.getFixtures(season, dayKey);
    }
    await processRounds(lateRounds);
    let synced = false;
    if (deps.syncStandings) {
      try {
        synced = await deps.syncStandings(season, dayKey);
      } catch (error) {
        warnings.push(`standings-sync: ${error instanceof Error ? error.message : String(error ?? "unknown")}`);
      }
    }
    return {
      status: 200,
      body: {
        ok: failed === 0,
        season,
        dayKey,
        rounds: targetRounds,
        created,
        skipped,
        failed,
        synced,
        fixtures: results,
        warnings
      }
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error ?? "Unknown error");
    return errorResult2(500, "SERVER_ERROR", message);
  }
}

// supabase/functions/league-round-replay/index.ts
var corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" }
});
var fetchAllPages = async (fetchPage, pageSize = 1e3) => {
  const size = Math.max(1, Math.floor(pageSize));
  const rows = [];
  for (let pageIndex = 0; pageIndex < 100; pageIndex += 1) {
    const from = pageIndex * size;
    const page = await fetchPage(from, from + size - 1);
    rows.push(...page);
    if (page.length < size) break;
  }
  return rows;
};
var toNumber = (value, fallback = 0) => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : fallback;
};
var toText2 = (value) => typeof value === "string" ? value.trim() : "";
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST." } }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ ok: false, error: { code: "CONFIG_MISSING", message: "Supabase function secrets are missing." } }, 500);
  }
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader) return json({ ok: false, error: { code: "UNAUTHORIZED", message: "Sign in required." } }, 401);
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: { code: "INVALID_REQUEST", message: "Request body must be valid JSON." } }, 400);
  }
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const getStoredReplay = async (input) => {
    const { data, error } = await admin.from("league_round_replay").select("*").eq("season", input.season).eq("day_key", input.dayKey).eq("division", input.division).eq("round", input.round).eq("home_id", input.homeId).eq("away_id", input.awayId).maybeSingle();
    if (error) throw error;
    if (data) return data;
    const reversed = await admin.from("league_round_replay").select("*").eq("season", input.season).eq("day_key", input.dayKey).eq("division", input.division).eq("round", input.round).eq("home_id", input.awayId).eq("away_id", input.homeId).maybeSingle();
    if (reversed.error) throw reversed.error;
    return reversed.data ?? null;
  };
  const getClubProfile = async (userId2) => {
    const id = toText2(userId2);
    if (!id) return null;
    for (const columns of [
      "id, active_squad, owned_cards, save_data, perks, level",
      "id, active_squad, owned_cards, save_data",
      "id, active_squad, owned_cards"
    ]) {
      try {
        const { data, error } = await admin.from("profiles").select(columns).eq("id", id).maybeSingle();
        if (!error) return data ?? null;
      } catch {
      }
    }
    return null;
  };
  const saveReplayAtomic = async (input, replay, lockedBy) => {
    const { data, error } = await admin.rpc("save_league_round_replay_atomic", {
      p_season: input.season,
      p_day_key: input.dayKey,
      p_division: input.division,
      p_round: input.round,
      p_home_id: input.homeId,
      p_away_id: input.awayId,
      p_match_id: replay.matchId,
      p_seed: replay.seed,
      p_home_score: replay.homeScore,
      p_away_score: replay.awayScore,
      p_winner_id: replay.winnerId,
      p_replay_data: replay,
      p_kda: replay.kda,
      p_engine: replay.engine,
      p_locked_by: lockedBy
    });
    if (error) {
      const message = error.message ?? "Replay transaction failed.";
      if (/save_league_round_replay_atomic|league_round_replay|relation .* does not exist|schema cache/i.test(message)) {
        throw new Error("Run supabase/league-round-replay.sql in the Supabase SQL editor first.");
      }
      throw error;
    }
    const payload = Array.isArray(data) ? data[0] : data;
    if (!payload || payload.ok !== true) {
      return { ok: false, reason: payload?.reason ?? "save-failed" };
    }
    return { ok: true, created: payload.created === true, row: payload.replay ?? null };
  };
  const bearer = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (bearer === serviceKey) {
    const autoDeps = {
      async getSeason(dayKey) {
        const { data, error } = await admin.from("league_standings").select("season").eq("day_key", dayKey).order("season", { ascending: false }).limit(1).maybeSingle();
        if (error) throw error;
        return Math.max(1, Math.trunc(toNumber(data?.season, 1)));
      },
      async getStandings(season, dayKey) {
        const rows = await fetchAllPages(async (from, to) => {
          const { data, error } = await admin.from("league_standings").select("division, club_id, club_name, user_id, kind, ovr").eq("season", season).eq("day_key", dayKey).order("division", { ascending: true }).order("club_id", { ascending: true }).range(from, to);
          if (error) throw error;
          return data ?? [];
        });
        return rows.flatMap((row) => {
          const clubId = toText2(row.club_id);
          if (!clubId) return [];
          return [{
            division: Math.max(0, Math.min(14, Math.trunc(toNumber(row.division)))),
            clubId,
            clubName: toText2(row.club_name) || null,
            userId: toText2(row.user_id) || null,
            kind: toText2(row.kind) || null,
            ovr: Math.max(1, Math.min(99, Math.round(toNumber(row.ovr, 50)) || 50))
          }];
        });
      },
      async getFixtures(season, dayKey) {
        const rows = await fetchAllPages(async (from, to) => {
          const { data, error } = await admin.from("league_rounds").select("division, round, home_id, away_id, home_score, away_score").eq("season", season).eq("day_key", dayKey).order("division", { ascending: true }).order("round", { ascending: true }).order("home_id", { ascending: true }).order("away_id", { ascending: true }).range(from, to);
          if (error) throw error;
          return data ?? [];
        });
        return rows.flatMap((row) => {
          const homeId = toText2(row.home_id);
          const awayId = toText2(row.away_id);
          if (!homeId || !awayId) return [];
          return [{
            division: Math.max(0, Math.min(14, Math.trunc(toNumber(row.division)))),
            round: Math.trunc(toNumber(row.round)),
            homeId,
            awayId,
            homeScore: Math.trunc(toNumber(row.home_score)),
            awayScore: Math.trunc(toNumber(row.away_score))
          }];
        });
      },
      async getResets(season, dayKey) {
        try {
          const { data, error } = await admin.from("league_day_resets").select("division, from_round").eq("season", season).eq("day_key", dayKey);
          if (error) throw error;
          return (data ?? []).map((row) => ({
            division: Math.trunc(toNumber(row.division)),
            fromRound: Math.trunc(toNumber(row.from_round))
          }));
        } catch (error) {
          console.warn("league-round-auto: league_day_resets not readable", error);
          return [];
        }
      },
      getStoredReplay,
      getClubProfile,
      saveReplayAtomic,
      async syncStandings(season, dayKey) {
        const { error } = await admin.rpc("sync_league_day_from_rounds", {
          p_season: season,
          p_day_key: dayKey
        });
        if (error) {
          const message = error.message ?? "";
          if (/sync_league_day_from_rounds|does not exist|schema cache/i.test(message)) {
            console.warn("league-round-auto: run supabase/league-round-auto.sql to install sync_league_day_from_rounds.");
            return false;
          }
          throw error;
        }
        return true;
      }
    };
    const result2 = await handleLeagueRoundAuto(body, autoDeps);
    return json(result2.body, result2.status);
  }
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } }
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  const userId = userData?.user?.id ?? null;
  if (userError || !userId) return json({ ok: false, error: { code: "UNAUTHORIZED", message: "Sign in required." } }, 401);
  const result = await handleLeagueRoundReplay(body, userId, {
    async getStanding(input, clubId) {
      const { data, error } = await admin.from("league_standings").select("season, day_key, division, club_id, club_name, user_id, kind, ovr").eq("season", input.season).eq("day_key", input.dayKey).eq("division", input.division).eq("club_id", clubId).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    getStoredReplay,
    getClubProfile,
    saveReplayAtomic
  });
  let status = result.status;
  let responseBody = result.body;
  const errorBody = responseBody?.error;
  if (errorBody?.message && /league_round_replay|save_league_round_replay_atomic|relation .* does not exist|schema cache/i.test(errorBody.message)) {
    status = 500;
    responseBody = {
      ok: false,
      error: {
        code: "CONFIG_MISSING",
        message: "Run supabase/league-round-replay.sql in the Supabase SQL editor first."
      }
    };
  }
  return json(responseBody, status);
});
