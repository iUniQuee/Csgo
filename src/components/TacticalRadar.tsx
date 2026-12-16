import { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { isSoundMuted, setSoundMuted, subscribeSoundMuted } from '../utils/sound';
import {
  addLedgerKill,
  clearTabLedger,
  createTabLedger,
  ledgerFromTotals,
  ledgerTotals,
  readTabLedger,
  writeTabLedger,
  type TabLedger,
  type TabStatLine,
} from '../utils/radarTabLedger';
import { mulberry32, type Rng, type SimRole } from '../matchEngine';
import { adrFromDamage, roundMvp } from '../services/matchStats';
import {
  chanceFromPower,
  chemistryPower,
  coachPower,
  DUEL_POWER_SCALE,
  slotPower,
  stanceWinEdge,
} from '../utils/tacticalPower';
import {
  playRadarAwpShot,
  playRadarC4Beep,
  playRadarCrackle,
  playRadarDefuse,
  playRadarDetonation,
  playRadarFire,
  playRadarGunfire,
  playRadarPlant,
  playRadarSmoke,
} from '../utils/radarSound';
import {
  DUST2_CT_A,
  DUST2_CT_B,
  DUST2_CT_MID,
  DUST2_T_LONG,
  DUST2_T_MID,
  DUST2_T_TUNNELS,
} from '../data/dust2Nav';
import {
  ANCIENT_CT_A,
  ANCIENT_CT_B,
  ANCIENT_CT_MID,
  ANCIENT_T_A,
  ANCIENT_T_B,
  ANCIENT_T_MID,
  ANUBIS_CT_A,
  ANUBIS_CT_B,
  ANUBIS_CT_MID,
  ANUBIS_T_A,
  ANUBIS_T_B,
  ANUBIS_T_MID,
  MIRAGE_CT_A,
  MIRAGE_CT_B,
  MIRAGE_CT_MID,
  MIRAGE_T_A,
  MIRAGE_T_B,
  MIRAGE_T_MID,
  type RadarPoint,
} from '../data/radarNav';

export type RadarDuelist = {
  name: string;
  role: string;
  /** Slot the card occupies on the board; defaults to its own role. */
  slot?: string;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
};

export type RadarEconomy = { ours: string; theirs: string };
export type RadarTactic = 'Aggressive' | 'Balanced' | 'Defensive';

const stanceBeats = (mine: RadarTactic, theirs: RadarTactic): boolean => (mine === 'Aggressive' && theirs === 'Balanced')
  || (mine === 'Balanced' && theirs === 'Defensive')
  || (mine === 'Defensive' && theirs === 'Aggressive');

/**
 * The power inputs of a radar round. Stance and coach are no longer baked into
 * the roster: every duel reads the shared `slotPower` model (four stats, role
 * fit, chemistry, coach) plus the shared `stanceWinEdge`, so the radar, the
 * Skip simulation and the hourly league fixtures resolve a duel identically.
 */
type RadarPowerContext = {
  opponentTactic: RadarTactic;
  ourSide: Side;
  ourCounter: boolean;
  theirCounter: boolean;
  chemistry: number;
  coachTactical: number;
};

export type RadarMapId = 'Mirage' | 'Ancient' | 'Dust2' | 'Anubis';

type Point = { x: number; y: number };
type Lane = 'A' | 'B' | 'mid';
type Side = 'ct' | 't';
type ZoneKind = 'site' | 'spawn' | 'corridor' | 'room';

type Zone = { d: string; kind?: ZoneKind };
type MapLabel = { x: number; y: number; text: string; tone?: 'site' | 'spawn' | 'muted'; rotate?: number };
/** A walkable waypoint network; nodes are percentages of the square radar. */
type NavGraph = { nodes: Point[]; edges: Array<[number, number]> };
type RadarMap = {
  name: string;
  areas: Zone[];
  walls: string[];
  labels: MapLabel[];
  spawns: { ct: Point; t: Point };
  sites: { A: Point; B: Point };
  /** Yellow bomb-zone rectangles drawn on the radar artwork, in percent. */
  siteBoxes: Record<'A' | 'B', { x0: number; y0: number; x1: number; y1: number }>;
  ctRoutes: Record<Lane, Point[]>;
  tRoutes: Record<Lane, Point[]>;
  holdAngles: Record<Lane, number>;
  /** Official square radar artwork rendered as the exact map backdrop. */
  image?: string;
  /** Floor-aware lane network used for rotations and post-plant re-pathing. */
  nav?: NavGraph;
};

const p = (x: number, y: number): Point => ({ x, y });

const toRoute = (points: RadarPoint[]): Point[] => points.map(([x, y]) => p(x, y));

/**
 * Join a map's lane polylines into one undirected waypoint graph. Shared
 * endpoints (spawns and sites) connect the lanes, so a rotation can only walk
 * through floor that the radar itself shows as walkable.
 */
const buildNavGraph = (...routes: Point[][]): NavGraph => {
  const nodes: Point[] = [];
  const edges: Array<[number, number]> = [];
  const index = new Map<string, number>();
  const nodeFor = (point: Point): number => {
    const key = `${point.x.toFixed(2)},${point.y.toFixed(2)}`;
    const found = index.get(key);
    if (found !== undefined) return found;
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

const DUST2_T_LONG_ROUTE = toRoute(DUST2_T_LONG);
const DUST2_T_MID_ROUTE = toRoute(DUST2_T_MID);
const DUST2_T_TUNNELS_ROUTE = toRoute(DUST2_T_TUNNELS);
const DUST2_CT_A_ROUTE = toRoute(DUST2_CT_A);
const DUST2_CT_B_ROUTE = toRoute(DUST2_CT_B);
const DUST2_CT_MID_ROUTE = toRoute(DUST2_CT_MID);
const DUST2_NAV = buildNavGraph(
  DUST2_T_LONG_ROUTE,
  DUST2_T_MID_ROUTE,
  DUST2_T_TUNNELS_ROUTE,
  DUST2_CT_A_ROUTE,
  DUST2_CT_B_ROUTE,
  DUST2_CT_MID_ROUTE,
);

const MIRAGE_CT_A_ROUTE = toRoute(MIRAGE_CT_A);
const MIRAGE_CT_B_ROUTE = toRoute(MIRAGE_CT_B);
const MIRAGE_CT_MID_ROUTE = toRoute(MIRAGE_CT_MID);
const MIRAGE_T_A_ROUTE = toRoute(MIRAGE_T_A);
const MIRAGE_T_B_ROUTE = toRoute(MIRAGE_T_B);
const MIRAGE_T_MID_ROUTE = toRoute(MIRAGE_T_MID);
const MIRAGE_NAV = buildNavGraph(
  MIRAGE_CT_A_ROUTE,
  MIRAGE_CT_B_ROUTE,
  MIRAGE_CT_MID_ROUTE,
  MIRAGE_T_A_ROUTE,
  MIRAGE_T_B_ROUTE,
  MIRAGE_T_MID_ROUTE,
);

const ANCIENT_CT_A_ROUTE = toRoute(ANCIENT_CT_A);
const ANCIENT_CT_B_ROUTE = toRoute(ANCIENT_CT_B);
const ANCIENT_CT_MID_ROUTE = toRoute(ANCIENT_CT_MID);
const ANCIENT_T_A_ROUTE = toRoute(ANCIENT_T_A);
const ANCIENT_T_B_ROUTE = toRoute(ANCIENT_T_B);
const ANCIENT_T_MID_ROUTE = toRoute(ANCIENT_T_MID);
const ANCIENT_NAV = buildNavGraph(
  ANCIENT_CT_A_ROUTE,
  ANCIENT_CT_B_ROUTE,
  ANCIENT_CT_MID_ROUTE,
  ANCIENT_T_A_ROUTE,
  ANCIENT_T_B_ROUTE,
  ANCIENT_T_MID_ROUTE,
);

const ANUBIS_CT_A_ROUTE = toRoute(ANUBIS_CT_A);
const ANUBIS_CT_B_ROUTE = toRoute(ANUBIS_CT_B);
const ANUBIS_CT_MID_ROUTE = toRoute(ANUBIS_CT_MID);
const ANUBIS_T_A_ROUTE = toRoute(ANUBIS_T_A);
const ANUBIS_T_B_ROUTE = toRoute(ANUBIS_T_B);
const ANUBIS_T_MID_ROUTE = toRoute(ANUBIS_T_MID);
const ANUBIS_NAV = buildNavGraph(
  ANUBIS_CT_A_ROUTE,
  ANUBIS_CT_B_ROUTE,
  ANUBIS_CT_MID_ROUTE,
  ANUBIS_T_A_ROUTE,
  ANUBIS_T_B_ROUTE,
  ANUBIS_T_MID_ROUTE,
);

const MAPS: Record<RadarMapId, RadarMap> = {
  Mirage: {
    name: 'Mirage',
    image: '/maps/mirage.png',
    areas: [],
    walls: [],
    // Every point below is the CS2 overview coordinate, matched to the
    // yellow bomb zones and green spawn zones on the radar artwork.
    labels: [
      { x: 87.7, y: 29, text: 'T SPAWN', tone: 'spawn' },
      { x: 28.8, y: 61.6, text: 'CT SPAWN', tone: 'spawn' },
      { x: 54.3, y: 71.9, text: 'A SITE', tone: 'site' },
      { x: 22.9, y: 22.7, text: 'B SITE', tone: 'site' },
      { x: 59.9, y: 50.8, text: 'MID', tone: 'muted' },
      { x: 38.7, y: 54.7, text: 'WINDOW', tone: 'muted' },
      { x: 49.9, y: 57.4, text: 'CONNECTOR', tone: 'muted' },
      { x: 73.1, y: 65.2, text: 'A RAMP', tone: 'muted' },
      { x: 86.5, y: 60.1, text: 'PALACE', tone: 'muted', rotate: -90 },
      { x: 23.8, y: 18.6, text: 'B APARTMENTS', tone: 'muted' },
    ],
    spawns: { ct: p(28.8, 70.5), t: p(87.7, 36.4) },
    sites: { A: p(54.3, 76.3), B: p(22.9, 28.2) },
    siteBoxes: {
      A: { x0: 50.8, y0: 73.6, x1: 57.8, y1: 79.1 },
      B: { x0: 19.4, y0: 24.4, x1: 26.6, y1: 32.0 },
    },
    ctRoutes: { A: MIRAGE_CT_A_ROUTE, B: MIRAGE_CT_B_ROUTE, mid: MIRAGE_CT_MID_ROUTE },
    tRoutes: { A: MIRAGE_T_A_ROUTE, B: MIRAGE_T_B_ROUTE, mid: MIRAGE_T_MID_ROUTE },
    // Hold angles follow the swapped sites: A looks toward Palace, B toward apps.
    holdAngles: { A: 20, B: 160, mid: 90 },
    nav: MIRAGE_NAV,
  },
  Ancient: {
    name: 'Ancient',
    image: '/maps/ancient.png',
    areas: [],
    walls: [],
    labels: [
      { x: 48.4, y: 85, text: 'T SPAWN', tone: 'spawn' },
      { x: 50.6, y: 11, text: 'CT SPAWN', tone: 'spawn' },
      { x: 30.2, y: 27.2, text: 'A SITE', tone: 'site' },
      { x: 74.8, y: 41, text: 'B SITE', tone: 'site' },
      { x: 50, y: 50, text: 'MID', tone: 'muted' },
      { x: 62, y: 46, text: 'DONUT', tone: 'muted' },
      { x: 37, y: 28, text: 'A MAIN', tone: 'muted' },
      { x: 67, y: 50, text: 'B RAMP', tone: 'muted' },
      { x: 34, y: 44, text: 'CAVE', tone: 'muted' },
    ],
    spawns: { ct: p(50.6, 15.1), t: p(48.4, 86.5) },
    sites: { A: p(30.2, 26.0), B: p(74.8, 41.0) },
    siteBoxes: {
      A: { x0: 26.4, y0: 23.5, x1: 34.0, y1: 28.5 },
      B: { x0: 70.3, y0: 38.2, x1: 79.3, y1: 43.8 },
    },
    ctRoutes: { A: ANCIENT_CT_A_ROUTE, B: ANCIENT_CT_B_ROUTE, mid: ANCIENT_CT_MID_ROUTE },
    tRoutes: { A: ANCIENT_T_A_ROUTE, B: ANCIENT_T_B_ROUTE, mid: ANCIENT_T_MID_ROUTE },
    holdAngles: { A: 160, B: 20, mid: 90 },
    nav: ANCIENT_NAV,
  },
  Dust2: {
    name: 'Dust 2',
    // Official CS2 radar texture. The vector floor is deliberately omitted so
    // the image itself is the exact 1:1 backdrop and the two never disagree.
    image: '/maps/dust2.png',
    areas: [],
    walls: [],
    labels: [
      { x: 79.4, y: 11.4, text: 'A SITE', tone: 'site' },
      { x: 20.7, y: 6.2, text: 'B SITE', tone: 'site' },
      { x: 45, y: 54, text: 'MID', tone: 'muted', rotate: -90 },
      { x: 83, y: 58, text: 'LONG A', tone: 'muted', rotate: -90 },
      { x: 62, y: 32, text: 'CATWALK', tone: 'muted' },
      { x: 18, y: 60, text: 'TUNNELS', tone: 'muted', rotate: -90 },
      { x: 60.9, y: 12.4, text: 'CT SPAWN', tone: 'spawn' },
      { x: 38.1, y: 95.5, text: 'T SPAWN', tone: 'spawn' },
    ],
    spawns: { ct: p(60.9, 20.2), t: p(38.1, 89.5) },
    sites: { A: p(79.4, 16.8), B: p(20.7, 12.5) },
    siteBoxes: {
      A: { x0: 75.9, y0: 13.2, x1: 83.0, y1: 20.4 },
      B: { x0: 16.3, y0: 7.9, x1: 25.1, y1: 17.1 },
    },
    // Blue CTs hold A, B and Mid first. Orange Ts take Long A, Catwalk or B
    // Tunnels. Every point below was sampled from the radar's walkable floor.
    ctRoutes: { A: DUST2_CT_A_ROUTE, B: DUST2_CT_B_ROUTE, mid: DUST2_CT_MID_ROUTE },
    tRoutes: { A: DUST2_T_LONG_ROUTE, B: DUST2_T_TUNNELS_ROUTE, mid: DUST2_T_MID_ROUTE },
    holdAngles: { A: 160, B: 20, mid: 90 },
    nav: DUST2_NAV,
  },
  Anubis: {
    name: 'Anubis',
    image: '/maps/anubis.png',
    areas: [],
    walls: [],
    labels: [
      { x: 47.1, y: 87, text: 'T SPAWN', tone: 'spawn' },
      { x: 41.9, y: 20, text: 'CT SPAWN', tone: 'spawn' },
      { x: 75.3, y: 28.5, text: 'A SITE', tone: 'site' },
      { x: 32.8, y: 45.2, text: 'B SITE', tone: 'site' },
      { x: 51, y: 44, text: 'MID', tone: 'muted' },
      { x: 52, y: 57, text: 'CANAL', tone: 'muted' },
      { x: 61, y: 38, text: 'CONNECTOR', tone: 'muted' },
      { x: 69, y: 31, text: 'A MAIN', tone: 'muted' },
      { x: 37, y: 56, text: 'B MAIN', tone: 'muted' },
    ],
    spawns: { ct: p(41.9, 22.0), t: p(47.1, 90.3) },
    sites: { A: p(75.3, 25.0), B: p(32.8, 49.2) },
    siteBoxes: {
      A: { x0: 70.1, y0: 19.6, x1: 80.6, y1: 30.5 },
      B: { x0: 29.2, y0: 45.9, x1: 36.4, y1: 52.5 },
    },
    ctRoutes: { A: ANUBIS_CT_A_ROUTE, B: ANUBIS_CT_B_ROUTE, mid: ANUBIS_CT_MID_ROUTE },
    tRoutes: { A: ANUBIS_T_A_ROUTE, B: ANUBIS_T_B_ROUTE, mid: ANUBIS_T_MID_ROUTE },
    holdAngles: { A: 160, B: 20, mid: 90 },
    nav: ANUBIS_NAV,
  },
};

type Agent = {
  id: string;
  /**
   * The team slot this agent plays for the whole match (`us#0` … `them#4`).
   * It never changes when the sides swap or a player's name changes, so the
   * Tab scoreboard keys on it instead of on a name.
   */
  slotId?: string;
  side: Side;
  name: string;
  role: string;
  /** The board slot this agent plays, which decides its role-fit power. */
  slot: string;
  ovr: number;
  aim: number;
  rfl: number;
  sns: number;
  clt: number;
  x: number;
  y: number;
  angle: number;
  baseAngle: number;
  lane: Lane;
  path: Point[];
  waypoint: number;
  speed: number;
  moving: boolean;
  holding: boolean;
  alive: boolean;
  sweep: number;
  alert: Point | null;
  alertUntil: number;
  range: number;
  halfAngle: number;
  rechamberMs: number;
  nextShotAt: number;
  silent: boolean;
  forcedOutUntil: number;
  blindUntil: number;
  /** Agent id of the enemy whose flash blinded this agent (for the assist). */
  blindedBy: string;
  utilityThrown: boolean;
  /** The T carrying the bomb; only this agent can plant. */
  carrier: boolean;
  /** Bomb site this agent's lane attacks (T) or anchors (CT). */
  site: 'A' | 'B';
  /** True while the carrier waits at the standoff for the site to be opened. */
  staged: boolean;
  /** The point just short of the site where the carrier waits for the entry. */
  stageHold: Point;
};

type Marker = { id: string; x: number; y: number; side: Side; name: string };
type Ring = { id: string; x: number; y: number; at: number; side: Side };
type Weapon = 'AWP' | 'AK-47' | 'M4A1-S' | 'Desert Eagle' | 'USP-S' | 'Glock-18' | 'Knife';
type Tracer = { id: string; from: Point; to: Point; side: Side; type: 'front' | 'flank' | 'angle'; miss?: boolean; at: number; weapon?: Weapon };
type Kill = {
  id: string;
  killer: string;
  victim: string;
  killerSide: Side;
  victimSide: Side;
  /** Team slot of the killer and the victim, so the Tab table never keys on a name. */
  killerSlot?: string;
  victimSlot?: string;
  weapon: Weapon;
  at: number;
  /** The teammate whose flash/molly set up this kill, read from the round state. */
  assist?: { name: string; side: Side; slot?: string };
};
export type RadarRoundResult = {
  round: number;
  ourSide: Side;
  usWon: boolean;
  usAlive: number;
  themAlive: number;
  mvp: string;
  event: string;
  kills: Kill[];
};
type Smoke = { id: string; x: number; y: number; radius: number; at: number; until: number };
type Fire = { id: string; x: number; y: number; radius: number; at: number; until: number; owner: string };
type Flash = { id: string; x: number; y: number; at: number; until: number };
type Clutch = { side: Side; name: string; enemies: number } | null;
type C4 = { x: number; y: number; site: 'A' | 'B'; at: number; plantedElapsed: number; retakeFlashed?: boolean } | null;
/** A dead carrier's C4, lying where he fell until another T walks onto it. */
type BombDrop = { x: number; y: number; site: 'A' | 'B'; at: number } | null;
type RadarState = {
  /** The MR12 round this state belongs to, used to reject stale callbacks. */
  round: number;
  /** The side that actually won this round; null while it is still live. */
  winner: Side | null;
  tick: number;
  /** Game-clock milliseconds elapsed in this radar round (speed-scaled). */
  roundElapsed: number;
  agents: Agent[];
  markers: Marker[];
  rings: Ring[];
  tracers: Tracer[];
  smokes: Smoke[];
  fires: Fire[];
  flashes: Flash[];
  c4: C4;
  /** Unclaimed C4 on the floor; only an alive T can pick it up. */
  bombDrop: BombDrop;
  /** Site the surviving teams have rotated onto after the plant. */
  postPlant: 'A' | 'B' | null;
  /** Active defuse attempt: who is on the bomb and the game-clock start. */
  defuse: { agentId: string; startedAt: number } | null;
  kills: Kill[];
  fakeUsed: boolean;
  clutch: Clutch;
  event: string;
  respawnAt: number | null;
};

const ROUND_MS = 115_000;
const C4_FUSE_MS = 40_000;
const DEFUSE_MS = 4_500;
/**
 * Early defensive setup: the T side holds spawn for this long while the CTs
 * sprint to the A site, the B site and the mid hold, so a defender is always
 * anchored before the attackers leave their choke points.
 */
const CT_SETUP_MS = 9_000;
/** CT setup footspeed, sized so every anchor is reached inside the window. */
const SETUP_SPRINT = 1.35;
/** Defenders sprint this much faster once the C4 is down and the retake starts. */
const RETAKE_SPRINT = 1.35;
/**
 * C4 discipline. The carrier waits this far off the site until a teammate has
 * entered it, an attacker inside this radius of the site counts as having
 * opened it, the plant needs the carrier on the site, and a dropped bomb is
 * claimed by an alive T standing next to it.
 */
/*
 * Death-triggered re-decision. After every kill the living agents re-read the
 * board: which site the fight is on, how many of each side are left and whether
 * the bomb is down. The side that just lost a body sends its nearest spare man
 * onto that site; the side that won the duel sends one body in to finish the
 * fight. Everyone else keeps the lane he was called to, and a dead agent is
 * skipped here and in the movement pass, so his march stops where he fell.
 */
const SITE_CONTEST_RADIUS = 18;
const CARRIER_STANDOFF = 11;
const SITE_BREACH_RADIUS = 9;
const PLANT_RADIUS = 5.5;
const C4_PICKUP_RADIUS = 2.6;
const MAX_KILLS = 5;
const formatClock = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const angleTo = (from: Point, to: Point): number => (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
const angleGap = (first: number, second: number): number => Math.abs((((first - second) % 360) + 540) % 360 - 180);
const distance = (first: Point, second: Point): number => Math.hypot(first.x - second.x, first.y - second.y);
const turnToward = (current: number, target: number, maxStep: number): number => {
  const gap = ((target - current + 540) % 360) - 180;
  return current + clamp(gap, -maxStep, maxStep);
};

const nearestNavNode = (nav: NavGraph, point: Point): number => {
  let nearest = 0;
  let gap = Number.POSITIVE_INFINITY;
  nav.nodes.forEach((node, index) => {
    const next = distance(node, point);
    if (next < gap) { gap = next; nearest = index; }
  });
  return nearest;
};

/** Cached adjacency lists: the graph is static per map. */
const navAdjacencyCache = new WeakMap<NavGraph, number[][]>();
const navAdjacency = (nav: NavGraph): number[][] => {
  const cached = navAdjacencyCache.get(nav);
  if (cached) return cached;
  const list = nav.nodes.map((): number[] => []);
  nav.edges.forEach(([first, second]) => {
    if (!list[first] || !list[second]) return;
    list[first].push(second);
    list[second].push(first);
  });
  navAdjacencyCache.set(nav, list);
  return list;
};

/**
 * Wall-aware re-path. Rotations, post-plant collapses and molotov retreats use
 * Dijkstra over the map's waypoint graph, so they can only travel along lanes
 * that were verified against the radar floor. Maps without a graph keep their
 * existing vector routing.
 */
const navRoute = (map: RadarMap, from: Point, to: Point): Point[] | null => {
  const nav = map.nav;
  if (!nav || nav.nodes.length === 0) return null;
  const start = nearestNavNode(nav, from);
  const goal = nearestNavNode(nav, to);
  const adjacency = navAdjacency(nav);
  const costs = nav.nodes.map((): number => Number.POSITIVE_INFINITY);
  const previous = nav.nodes.map((): number => -1);
  const open = new Set<number>([start]);
  costs[start] = 0;
  while (open.size) {
    let current = -1;
    let best = Number.POSITIVE_INFINITY;
    open.forEach((candidate) => {
      if (costs[candidate] < best) { best = costs[candidate]; current = candidate; }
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
  const path: Point[] = [];
  for (let node = goal; node >= 0; node = previous[node]) {
    path.push(nav.nodes[node]);
    if (node === start) break;
  }
  const points = [from, ...path.reverse(), to];
  return points.filter((point, index) => index === 0 || distance(point, points[index - 1]) > 0.25);
};

/** The site a plant or execute belongs to: whichever bomb site the agent reached. */
const nearestSite = (map: RadarMap, point: Point): 'A' | 'B' =>
  distance(point, map.sites.A) <= distance(point, map.sites.B) ? 'A' : 'B';

/** True only inside that site's yellow bomb zone on the radar artwork. */
const insideSite = (map: RadarMap, site: 'A' | 'B', point: Point): boolean => {
  const box = map.siteBoxes[site];
  return point.x >= box.x0 && point.x <= box.x1 && point.y >= box.y0 && point.y <= box.y1;
};

/**
 * Every duel reads all four player stats through the shared `slotPower` model
 * (AIM + RFL + SNS + CLT + OVR, role fit, AWPer long-angle edge, last-man CLT
 * weight) plus the same `chemistryPower` and `coachPower` every other path
 * adds, so the radar and the league fixtures can never rank two clubs
 * differently. The pre-match stance is applied as `stanceWinEdge`.
 */

/** SNS scales utility: a 40-SNS player leaves gaps, a 99-SNS player covers the choke. */
const utilityFactor = (sns: number): number => 0.82 + clamp(Number.isFinite(sns) ? sns : 60, 40, 99) / 99 * 0.34;

/** Support/lurker throw first; the entry only throws if nobody else can. */
const utilityPriority = (role: string): number => role === 'Lurker' ? 0 : role === 'IGL' ? 1 : role === 'Rifler' ? 2 : role === 'AWPer' ? 3 : 4;

/**
 * Only the support (Lurker) or the IGL takes the bomb; the entry opens the site
 * first, so a rifler/AWPer is a last-resort carrier when neither is fielded.
 */
const carrierPriority = (role: string): number => role === 'Lurker' || role === 'Support' ? 0
  : role === 'IGL' ? 1
    : role === 'Rifler' ? 2
      : role === 'AWPer' ? 3
        : 4;

/**
 * The site the T side is actually executing: the bomb site most of the five
 * attack. The carrier follows that group in, so the C4 goes where the entry
 * goes instead of being stranded on a one-man lane.
 */
const executeSiteFor = (agents: Agent[], map: RadarMap): 'A' | 'B' => {
  const midEnd = map.tRoutes.mid[map.tRoutes.mid.length - 1] ?? map.sites.A;
  const midSite = nearestSite(map, midEnd);
  let a = 0;
  let b = 0;
  agents.filter((agent) => agent.side === 't').forEach((agent) => {
    const site = agent.lane === 'mid' ? midSite : agent.lane;
    if (site === 'A') a += 1;
    else if (site === 'B') b += 1;
  });
  return a >= b ? 'A' : 'B';
};

/** Weapon flavour for the kill feed; the AWP is the only loud sniper crack. */
const weaponFor = (agent: Agent, type: Tracer['type'], rng: Rng = Math.random): Weapon => {
  if (agent.role === 'AWPer' && rng() < 0.86) return 'AWP';
  if (type === 'flank' && rng() < 0.12) return 'Knife';
  if (agent.side === 't') return rng() < 0.84 ? 'AK-47' : 'Glock-18';
  return rng() < 0.82 ? 'M4A1-S' : 'USP-S';
};

function WeaponGlyph({ weapon }: { weapon: Weapon }) {
  if (weapon === 'Knife') return <svg viewBox="0 0 24 12" aria-hidden="true"><path d="M3 9l12-6 5 1-8 5z" /><path d="M3 9l3 2" /></svg>;
  if (weapon === 'AWP') return <svg viewBox="0 0 24 12" aria-hidden="true"><path d="M2 6h15" /><path d="M13 3v6" /><path d="M18 6h4" /><path d="M7 6v3" /></svg>;
  if (weapon === 'Desert Eagle' || weapon === 'USP-S' || weapon === 'Glock-18') return <svg viewBox="0 0 24 12" aria-hidden="true"><path d="M3 4h11v3H9l-2 4H4z" /><path d="M14 5h4" /></svg>;
  return <svg viewBox="0 0 24 12" aria-hidden="true"><path d="M2 4h14l3 2-2 3h-5l-2 2H7L6 8H2z" /><path d="M8 8v3" /><path d="M18 6h4" /></svg>;
}

/**
 * Role positioning per map and side. Both teams move at the same time:
 *
 *   • CT: the AWPer takes the map's long defensive sightline, ENTRY and RIFLER
 *     anchor the two bomb sites, the IGL backs the third angle and the Lurker
 *     holds the rotation lane.
 *   • T: ENTRY leads the A execute, the AWPer (Mirage) or IGL takes the long
 *     mid lane, and the support/lurker sets the B execute — so five attackers
 *     never stack one choke while the defenders are still rotating.
 */
const laneForRole = (role: string, mapName: string, side: Side): Lane => {
  const midLong = mapName === 'Mirage';
  if (side === 'ct') {
    if (role === 'AWPer') return midLong ? 'mid' : 'A';
    if (role === 'Entry') return 'A';
    if (role === 'Rifler') return 'B';
    if (role === 'IGL') return midLong ? 'A' : 'mid';
    return 'B';
  }
  if (role === 'Entry') return 'A';
  if (role === 'AWPer') return midLong ? 'mid' : 'A';
  if (role === 'IGL') return midLong ? 'A' : 'mid';
  return 'B';
};

/**
 * A defender holds the angle just off the site centre instead of standing on the
 * bomb spot: the plant is contested from a real position, and a CT still has to
 * walk onto the C4 to defuse it. The route is truncated (never back-tracked) so
 * the agent only ever walks along the radar's own lane.
 */
const CT_HOLD_BACK = 6.5;
const ctHoldPath = (route: Point[]): Point[] => {
  const path = [...route];
  let remaining = CT_HOLD_BACK;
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

const createAgent = (player: RadarDuelist, side: Side, map: RadarMap, index: number, slotId: string): Agent => {
  const lane = laneForRole(player.role, map.name, side);
  const rawPath = (side === 'ct' ? map.ctRoutes : map.tRoutes)[lane];
  const path = side === 'ct' ? ctHoldPath(rawPath) : rawPath;
  const start = path[0] ?? (side === 'ct' ? map.spawns.ct : map.spawns.t);
  const hold = path[path.length - 1] ?? (lane === 'B' ? map.sites.B : map.sites.A);
  const site = nearestSite(map, hold);
  // Attackers look at the site they are executing; defenders look down the lane
  // the attackers must walk in from, so every anchor is a real sightline.
  const approach = map.tRoutes[lane];
  const choke = approach[approach.length - 2] ?? approach[approach.length - 1] ?? hold;
  const facing = side === 'ct' ? angleTo(hold, choke) : angleTo(start, hold);
  const target = hold;
  // Image-backed lanes are narrow: spawn exactly on the lane point so nobody
  // starts inside a wall lip.
  const offset = map.nav ? 0 : (index - 2) * 0.85;
  const awp = player.role === 'AWPer';
  const entry = player.role === 'Entry';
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
    speed: (2.05 + clamp((player.ovr - 55) / 36, 0, 1.1)) * (entry ? 1.12 : 1),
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
    silent: player.role === 'Lurker' || player.role === 'Rifler',
    forcedOutUntil: 0,
    blindUntil: 0,
    blindedBy: '',
    utilityThrown: false,
    carrier: false,
  };
};

const RADAR_ROLES = ['Entry', 'AWPer', 'IGL', 'Rifler', 'Lurker'];
/**
 * The Tab scoreboard key of one player: the team he plays for plus his board
 * slot. A name is only a label, so a late roster fetch, a sold card or a
 * half-time side swap cannot move a player's line to another row.
 */
const slotKey = (team: 'us' | 'them', index: number): string => `${team}#${index}`;
/** Always start a complete five-a-side round, even when a lineup is missing a role. */
const padRoster = (roster: RadarDuelist[]): RadarDuelist[] => {
  const players = roster.filter(Boolean).slice(0, 5);
  while (players.length < 5) {
    const index = players.length;
    players.push({ name: `Stand-in ${index + 1}`, role: RADAR_ROLES[index], ovr: 60, aim: 60, rfl: 60, sns: 60, clt: 60 });
  }
  return players;
};

const createRadarRound = (map: RadarMap, ours: RadarDuelist[], theirs: RadarDuelist[], swapSides: boolean, round: number): RadarState => {
  const ourSide: Side = swapSides ? 't' : 'ct';
  const theirSide: Side = swapSides ? 'ct' : 't';
  // Stable CT-first ordering keeps both managers' seeded RNG consumption and
  // event order identical even when one client is the home or away side.
  const agents = [
    ...padRoster(ours).map((player, index) => createAgent(player, ourSide, map, index, slotKey('us', index))),
    ...padRoster(theirs).map((player, index) => createAgent(player, theirSide, map, index, slotKey('them', index))),
  ].sort((first, second) => first.side === second.side ? first.id.localeCompare(second.id) : first.side === 'ct' ? -1 : 1);
  // Exactly one T carries the C4 — the support/lurker first, then the IGL. He
  // starts parked at the site standoff: the entry has to open the site before
  // the bomb may follow, and a dropped bomb is recovered by a teammate.
  const carrier = agents
    .filter((agent) => agent.side === 't')
    .sort((first, second) => carrierPriority(first.role) - carrierPriority(second.role) || first.id.localeCompare(second.id))[0];
  if (carrier) {
    const executeSite = executeSiteFor(agents, map);
    const executeLane = map.tRoutes[executeSite];
    const sitePoint = map.sites[executeSite];
    const stageHold = backAlongRoute(executeLane, CARRIER_STANDOFF);
    carrier.carrier = true;
    carrier.staged = true;
    carrier.site = executeSite;
    carrier.lane = executeSite;
    carrier.stageHold = stageHold;
    const leadIn = executeLane.filter((point) => distance(point, sitePoint) > CARRIER_STANDOFF);
    carrier.path = [...(leadIn.length ? leadIn : [executeLane[0] ?? map.spawns.t]), stageHold]
      .filter((point, position, points) => position === 0 || distance(point, points[position - 1]) > 0.25);
    if (carrier.path.length < 2) carrier.path = [executeLane[0] ?? map.spawns.t, stageHold];
    carrier.x = carrier.path[0].x;
    carrier.y = carrier.path[0].y;
    carrier.waypoint = 1;
    carrier.angle = angleTo(carrier, carrier.path[1]);
    carrier.baseAngle = carrier.angle;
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
    event: 'Radar online. Vision cones active — utility and role perks enabled.',
    respawnAt: null,
  };
};

const conePath = (range = 18, halfAngle = 33): string => {
  const half = (halfAngle * Math.PI) / 180;
  const left = { x: range * Math.cos(-half), y: range * Math.sin(-half) };
  const right = { x: range * Math.cos(half), y: range * Math.sin(half) };
  return `M0 0L${left.x.toFixed(2)} ${left.y.toFixed(2)}A${range} ${range} 0 0 1 ${right.x.toFixed(2)} ${right.y.toFixed(2)}Z`;
};

const pointSegmentDistance = (point: Point, start: Point, end: Point): number => {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSq = dx * dx + dy * dy;
  if (!lengthSq) return distance(point, start);
  const t = clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq, 0, 1);
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
};

/**
 * A smoke is one-way: it cuts the sightline of anyone looking into it, while the
 * player standing inside it can still see out. Blanketing the bomb spot would
 * otherwise blind every duel on the site and hand out free defuses.
 */
const canSee = (viewer: Agent, target: Agent, smokes: Smoke[], clock: number): boolean => {
  if (!viewer.alive || !target.alive || clock < viewer.blindUntil) return false;
  if (distance(viewer, target) > viewer.range) return false;
  if (angleGap(viewer.angle, angleTo(viewer, target)) > viewer.halfAngle) return false;
  return !smokes.some((smoke) =>
    distance(viewer, smoke) >= smoke.radius
    && pointSegmentDistance({ x: smoke.x, y: smoke.y }, viewer, target) < smoke.radius,
  );
};

/** The point `back` units before the end of a polyline, walking the lane backwards. */
const backAlongRoute = (route: Point[], back: number): Point => {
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

/**
 * The radar's real utility assist.
 *
 * An enemy who dies while burning inside our molotov, or while blinded by our
 * flash, credits the teammate who threw it. The engine resolves every duel
 * lethally, so this is the one assist source that exists without inventing
 * damage: it is read from this round's own fire and blind state on the exact
 * tick the player dies, which is why the live table and the match report can
 * both trust it.
 */
const utilityAssist = (
  agents: Agent[],
  winner: Agent,
  loser: Agent,
  fires: Fire[],
  clock: number,
): { name: string; side: Side; slot?: string } | undefined => {
  const mateOf = (ownerId: string | undefined): Agent | undefined => {
    if (!ownerId) return undefined;
    const owner = agents.find((agent) => agent.id === ownerId);
    return owner && owner.id !== winner.id && owner.side === winner.side ? owner : undefined;
  };
  const burn = fires.find((fire) => distance(fire, loser) <= fire.radius);
  const burned = mateOf(burn?.owner);
  if (burned) return { name: burned.name, side: burned.side, slot: burned.slotId };
  if (clock < loser.blindUntil) {
    const flashed = mateOf(loser.blindedBy);
    if (flashed) return { name: flashed.name, side: flashed.side, slot: flashed.slotId };
  }
  return undefined;
};

const replanAfterDeath = (agents: Agent[], map: RadarMap, fallen: Agent, c4: C4): string | null => {
  if (c4) return null; // the post-plant pass owns every path once the C4 is down
  const site = nearestSite(map, fallen);
  const sitePoint = map.sites[site];
  const liveOf = (side: Side): Agent[] => agents.filter((agent) => agent.side === side && agent.alive);
  const nearSite = (side: Side): number => liveOf(side)
    .filter((agent) => distance(agent, sitePoint) <= SITE_CONTEST_RADIUS).length;
  const sendNearest = (side: Side): Agent | null => {
    const candidate = liveOf(side)
      .filter((agent) => !(agent.carrier && agent.staged))
      .filter((agent) => distance(agent, sitePoint) > SITE_CONTEST_RADIUS)
      .sort((first, second) => distance(first, sitePoint) - distance(second, sitePoint) || first.id.localeCompare(second.id))[0];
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
  const enemySide: Side = fallen.side === 'ct' ? 't' : 'ct';
  const fill = nearSite(fallen.side) === 0 ? sendNearest(fallen.side) : null;
  const press = nearSite(enemySide) < 2 ? sendNearest(enemySide) : null;
  const actor = fill ?? press;
  if (!actor) return null;
  return fill
    ? `ROTATE ${site} · ${actor.name} fills the gap left by ${fallen.name}.`
    : `PRESS ${site} · ${actor.name} pushes the fight after ${fallen.name} falls.`;
};

const advanceRadar = (state: RadarState, map: RadarMap, ours: RadarDuelist[], theirs: RadarDuelist[], economy: RadarEconomy, tactic: RadarTactic, swapSides = false, elapsedMs = 250, rng: Rng = Math.random, powerContext?: RadarPowerContext): RadarState => {
  const now = Date.now();
  const ourSideNow: Side = powerContext?.ourSide ?? (swapSides ? 't' : 'ct');
  /** One player's power, from the one shared model, chemistry and coach included. */
  const powerOf = (agent: Agent, lastMan: boolean): number => slotPower(agent, agent.slot, lastMan)
    + chemistryPower(powerContext?.chemistry ?? 0)
    + coachPower(powerContext?.coachTactical ?? 0);
  /** The stance edge of the side this agent plays for, in absolute win chance. */
  const edgeOf = (agent: Agent, clutch: boolean): number => {
    const ours = agent.side === ourSideNow;
    const stance = ours ? tactic : powerContext?.opponentTactic ?? 'Balanced';
    const counter = ours ? Boolean(powerContext?.ourCounter) : Boolean(powerContext?.theirCounter);
    return stanceWinEdge(stance, agent.role, clutch, counter);
  };
  // A settled round is frozen. Only the parent's round number may start the
  // next one, so nobody revives and no kill is replayed while this state is on
  // screen.
  if (state.respawnAt !== null) return state;

  const agents = state.agents.map((agent) => ({ ...agent, alert: agent.alert ? { ...agent.alert } : null }));
  const tick = state.tick + 1;
  const roundElapsed = state.roundElapsed + Math.max(0, elapsedMs);
  let kills = [...state.kills];
  const rings = state.rings.filter((ring) => now - ring.at < 1500);
  const tracers = state.tracers.filter((tracer) => now - tracer.at < 850);
  const markers = [...state.markers];
  // Utility lifetimes run on the round's game clock (not wall time), so 1x, 2x
  // and 4x speed all play the same smokes, molotovs and flashes.
  const smokes = state.smokes.filter((smoke) => roundElapsed < smoke.until);
  const fires = state.fires.filter((fire) => roundElapsed < fire.until);
  const flashes = state.flashes.filter((flash) => roundElapsed < flash.until);
  let c4 = state.c4;
  let bombDrop = state.bombDrop;
  let postPlant = state.postPlant;
  let defuse = state.defuse;
  let event = state.event;
  // Rule 2: the C4 never hops to a survivor. It lies where the carrier fell,
  // the closest living T walks over and stands on it to claim it, and only
  // then does that T push the bomb toward a site.
  let carrierAgent = agents.find((agent) => agent.side === 't' && agent.alive && agent.carrier);
  if (!c4 && bombDrop) {
    const drop = bombDrop;
    const aliveT = agents.filter((agent) => agent.side === 't' && agent.alive);
    const rescue = aliveT
      .sort((first, second) => distance(first, drop) - distance(second, drop) || first.id.localeCompare(second.id))[0];
    if (rescue) {
      if (distance(rescue, drop) <= C4_PICKUP_RADIUS) {
        const planSite = drop.site;
        rescue.carrier = true;
        rescue.staged = true;
        rescue.holding = false;
        // The recovery keeps the team's execute: the new carrier takes the
        // bomb to the same site, not back to his own role's lane.
        rescue.site = planSite;
        rescue.lane = planSite;
        rescue.stageHold = backAlongRoute(map.tRoutes[planSite], CARRIER_STANDOFF);
        carrierAgent = rescue;
        bombDrop = null;
        event = `${rescue.name} RECOVERS the dropped C4 · waits for the entry before pushing in.`;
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
  // Rule 3: the carrier does not lead the execute. He holds at the standoff
  // until an entry — or any other living T — has actually opened the site. If
  // he is the last T alive there is nobody left to open it, so he plants.
  if (!c4 && carrierAgent && carrierAgent.staged) {
    const stagedCarrier = carrierAgent;
    const sitePoint = map.sites[stagedCarrier.site];
    const livingTs = agents.filter((agent) => agent.side === 't' && agent.alive).length;
    // A teammate who reached the site opens it even if he traded on the spot:
    // his body on the site proves the entry got in, so the bomb may follow.
    const opened = livingTs <= 1 || agents.some((agent) => agent.side === 't'
      && agent.id !== stagedCarrier.id
      && distance(agent, sitePoint) <= SITE_BREACH_RADIUS);
    if (opened) {
      stagedCarrier.staged = false;
      stagedCarrier.holding = false;
      stagedCarrier.path = navRoute(map, stagedCarrier, sitePoint) ?? [{ x: stagedCarrier.x, y: stagedCarrier.y }, sitePoint];
      stagedCarrier.waypoint = 1;
      event = `SITE OPEN · ${stagedCarrier.name} carries the C4 into ${stagedCarrier.site} behind the entry.`;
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
  let roundWinner: Side | null = state.winner;
  let respawnAt: number | null = null;

  agents.forEach((agent) => {
    if (!agent.alive) return;

          // Molotovs deny the corner: a holding defender is pushed out and must re-peek.
    if (agent.forcedOutUntil > roundElapsed) {
      const fire = fires.find((zone) => distance(agent, zone) < zone.radius + 1.6);
      if (fire) {
        if (map.nav) {
          const clear = fire.radius + 2.6;
          // Fall back along the route the agent already walked first: never
          // straight through the wall behind the molotov. If every walked point
          // is still burning (an anchor that started inside the fire), pick the
          // nearest walkable node on the far side of the fire instead of freezing.
          const walked = agent.path
            .slice(0, Math.max(1, agent.waypoint))
            .reverse()
            .find((point) => distance(point, fire) >= clear);
          const safeNode = walked ?? map.nav.nodes
            .filter((node) => distance(node, agent) < 28 && distance(node, fire) >= clear)
            .sort((first, second) => distance(second, fire) - distance(first, fire))[0];
          const retreatLane = safeNode ? navRoute(map, agent, safeNode) : null;
          if (retreatLane && retreatLane.length > 1) {
            agent.path = retreatLane;
            agent.waypoint = 1;
            agent.holding = false;
            agent.moving = true;
            agent.angle = angleTo(agent, retreatLane[1]);
            event = `MOLOTOV denies cover — ${agent.name} falls back along the lane.`;
            return;
          }
          // Last resort: step straight out of the flame and re-check next tick.
          const dx = agent.x - fire.x;
          const dy = agent.y - fire.y;
          const gap = Math.hypot(dx, dy) || 1;
          agent.x = clamp(agent.x + (dx / gap) * 1.4, 6, 94);
          agent.y = clamp(agent.y + (dy / gap) * 1.4, 6, 94);
          agent.path = [{ x: agent.x, y: agent.y }];
          agent.waypoint = 1;
          agent.holding = false;
          agent.moving = true;
          agent.angle = (Math.atan2(dy, dx) * 180) / Math.PI;
          event = `MOLOTOV denies cover — ${agent.name} is burned out of the angle.`;
          return;
        }
        const dx = agent.x - fire.x;
        const dy = agent.y - fire.y;
        const gap = Math.hypot(dx, dy) || 1;
        agent.x = clamp(agent.x + (dx / gap) * 1.15, 6, 94);
        agent.y = clamp(agent.y + (dy / gap) * 1.15, 6, 94);
        agent.angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        agent.holding = false;
        agent.moving = true;
        event = `MOLOTOV denies cover — ${agent.name} is forced out.`;
        return;
      }
      agent.forcedOutUntil = 0;
    }

    if (agent.waypoint < agent.path.length) {
      // Simultaneous movement: both sides leave their spawns on the same tick.
      // The CTs get early footspeed (shorter rotations, anchors must be set), but
      // the T push is never frozen in spawn waiting for them.
      const target = agent.path[agent.waypoint];
      const dx = target.x - agent.x;
      const dy = target.y - agent.y;
      const gap = Math.hypot(dx, dy);
      if (gap < 1.1) {
        agent.waypoint += 1;
        return;
      }
      const executing = agent.role === 'Entry' && agent.waypoint >= agent.path.length - 2;
      const tacticSpeed = agent.side === 't' && tactic === 'Aggressive' ? 1.12 : agent.side === 'ct' && tactic === 'Defensive' ? 0.94 : 1;
      // CTs get setup footspeed, then a full sprint on the retake once the C4 is down.
      const setupSprint = agent.side === 'ct' && roundElapsed < CT_SETUP_MS ? SETUP_SPRINT : 1;
      const retakeSprint = c4 && agent.side === 'ct' ? RETAKE_SPRINT : 1;
      const step = Math.min(gap, agent.speed * (executing ? (tactic === 'Aggressive' ? 1.48 : 1.28) : 1) * tacticSpeed * setupSprint * retakeSprint);
      agent.x += (dx / gap) * step;
      agent.y += (dy / gap) * step;
      agent.angle = angleTo(agent, target);
      agent.moving = true;
      if (agent.alertUntil > roundElapsed && agent.alert) {
        agent.angle = turnToward(agent.angle, angleTo(agent, agent.alert), 13);
      }
      // Lurkers and riflers walk silently: no footstep ring and no sound alert.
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

    agent.moving = false;
    if (!agent.holding) {
      agent.holding = true;
      // Make the defensive setup visible: each anchor is called as it is taken
      // while the attacking side is already pushing the map.
      if (agent.side === 'ct' && roundElapsed < CT_SETUP_MS) {
        event = `CT ANCHOR · ${agent.name} holds ${agent.lane === 'mid' ? 'MID' : `${agent.lane} SITE`} as the T push arrives.`;
      }
      // Rule 1: only the C4 carrier plants, and only while he stands inside the
      // yellow bomb zone itself — never in a choke, a neighbouring room or at
      // his standoff behind the entry.
      if (agent.side === 't' && agent.carrier && !c4 && !agent.staged) {
        const site = nearestSite(map, agent);
        const sitePoint = map.sites[site];
        if (insideSite(map, site, agent) && distance(agent, sitePoint) <= PLANT_RADIUS) {
          c4 = { x: sitePoint.x, y: sitePoint.y, site, at: now, plantedElapsed: roundElapsed, retakeFlashed: false };
          event = `C4 PLANTED at ${site} by ${agent.name} · 0:40 fuse · defenders rotating to retake.`;
        }
      }
    }
    if (agent.alertUntil > roundElapsed && agent.alert) {
      agent.angle = turnToward(agent.angle, angleTo(agent, agent.alert), 15);
    } else {
      agent.angle = agent.baseAngle + Math.sin((tick + agent.sweep) * 0.12) * 24;
    }
  });

  // CT setup utility: both bomb sites get a smoke on the choke and a molotov
  // on the deep approach, while the mid player smokes the mid doors/window.
  // SNS scales radius and burn time, so a weak utility player leaves a gap.
  if (!c4) {
    const used = (id: string): boolean => smokes.some((smoke) => smoke.id === id) || fires.some((fire) => fire.id === id);
    agents
      .filter((agent) => agent.side === 'ct' && agent.alive && agent.holding && !agent.utilityThrown)
      .forEach((agent) => {
        const quality = utilityFactor(agent.sns);
        if (agent.lane === 'mid') {
          if (used('ct-mid-smoke')) return;
          const mid = map.ctRoutes.mid[map.ctRoutes.mid.length - 1] ?? map.spawns.ct;
          smokes.push({ id: 'ct-mid-smoke', x: mid.x, y: mid.y, radius: 4.6 * quality, at: now, until: roundElapsed + 7000 + agent.sns * 25 });
          agent.utilityThrown = true;
          event = `CT ${agent.name} smokes ${map.name} mid · SNS ${agent.sns} sets the smoke size.`;
          return;
        }
        const approach = map.tRoutes[agent.lane];
        const choke = approach[approach.length - 2] ?? map.sites[agent.lane];
        const deep = approach[approach.length - 3] ?? choke;
        if (!used(`ct-${agent.lane}-smoke`)) {
          smokes.push({ id: `ct-${agent.lane}-smoke`, x: choke.x, y: choke.y, radius: 4.6 * quality, at: now, until: roundElapsed + 7000 + agent.sns * 25 });
          agent.utilityThrown = true;
          event = `CT ${agent.name} smokes the ${agent.lane} choke · SNS ${agent.sns}.`;
          return;
        }
        if (!used(`ct-${agent.lane}-fire`)) {
          fires.push({ id: `ct-${agent.lane}-fire`, x: deep.x, y: deep.y, radius: 5.2 * quality, at: now, until: roundElapsed + 5500 + agent.sns * 30, owner: agent.id });
          agent.utilityThrown = true;
          event = `CT ${agent.name} molotovs the ${agent.lane} approach · SNS ${agent.sns}.`;
        }
      });
  }

  // Post-plant: every survivor abandons their lane and collapses onto the bomb.
  // Terrorists take defensive positions around the site, Counter-Terrorists
  // launch a coordinated retake from whichever route is closest to them.
  if (c4 && postPlant !== c4.site) {
    const site = c4.site;
    const planted = map.sites[site];
    postPlant = site;
    defuse = null;
    let tSlot = 0;
    let ctSlot = 0;
    agents.forEach((agent) => {
      if (!agent.alive) return;
      const isT = agent.side === 't';
      const slot = isT ? tSlot++ : ctSlot++;
      const lane = navRoute(map, agent, planted);
      let goal: Point;
      if (lane && lane.length > 2) {
        // The lane ends on the bomb. Ts hold the site around it instead of
        // standing on it; CTs walk all the way onto it so the defuse can start.
        const end = lane[lane.length - 1];
        const before = lane[lane.length - 2];
        if (isT) {
          // Ts hold the site entrance, not the bomb spot: the retake has to walk
          // into their crossfire instead of walking onto an uncontested C4.
          const spread = Math.min(0.72, 0.5 + slot * 0.055);
          goal = { x: before.x + (end.x - before.x) * spread, y: before.y + (end.y - before.y) * spread };
          agent.path = [...lane.slice(0, -1), goal];
        } else {
          goal = planted;
          agent.path = lane;
        }
      } else if (lane) {
        // Already on the site: stay on the lane instead of using the radial
        // ring, which can put a defender inside a wall.
        goal = planted;
        agent.path = lane;
      } else {
        const radius = isT ? 7 : 3.2;
        const step = isT ? 68 : 52;
        const deg = (slot - 2) * step;
        goal = {
          x: clamp(planted.x + Math.cos((deg * Math.PI) / 180) * radius, 6, 94),
          y: clamp(planted.y + Math.sin((deg * Math.PI) / 180) * radius, 6, 94),
        };
        const route = (isT ? map.tRoutes : map.ctRoutes)[site];
        let nearest = 0;
        let nearestGap = Number.POSITIVE_INFINITY;
        route.forEach((point, index) => {
          const gap = distance(agent, point);
          if (gap < nearestGap) { nearestGap = gap; nearest = index; }
        });
        agent.path = [{ x: agent.x, y: agent.y }, ...route.slice(Math.min(nearest + 1, route.length - 1)), goal];
      }
      agent.waypoint = 1;
      agent.holding = false;
      agent.moving = true;
      agent.alert = null;
      // Defenders face the bomb they must defuse; attackers face out of the site
      // toward the retaking CTs, because the C4 is already behind them.
      agent.baseAngle = isT ? angleTo(planted, goal) : angleTo(goal, planted);
    });
    event = `C4 DOWN at ${site} · all ${tSlot} Ts collapse onto the site, ${ctSlot} CTs sprint the retake.`;
  }

  // A retake always opens with a flash over the planted bomb. The highest-SNS
  // CT throws it, and the SNS-scaled blind hits every T holding the site.
  if (c4 && postPlant === c4.site && !c4.retakeFlashed) {
    const bomb = c4;
    const tosser = agents
      .filter((agent) => agent.side === 'ct' && agent.alive)
      .sort((first, second) => second.sns - first.sns || first.id.localeCompare(second.id))[0];
    if (tosser) {
      const quality = utilityFactor(tosser.sns);
      flashes.push({ id: 'retake-flash', x: bomb.x, y: bomb.y, at: now, until: roundElapsed + 520 });
      agents.filter((agent) => agent.side === 't' && agent.alive).forEach((agent) => {
        if (distance(agent, bomb) < 26 && angleGap(agent.angle, angleTo(agent, bomb)) < 100) {
          agent.blindUntil = roundElapsed + Math.round(1400 * quality);
          agent.blindedBy = tosser.id;
        }
      });
      c4 = { ...bomb, retakeFlashed: true };
      event = `RETAKE FLASH by ${tosser.name} on ${bomb.site} · SNS ${tosser.sns} extends the blind.`;
    }
  }

  // T execute utility: each site's support player (lurker/IGL first) throws a
  // smoke onto the site, a flash over the entry path and a molotov onto the CT
  // anchor. SNS scales every effect and a site never receives a duplicate set.
  if (!c4) {
    (['A', 'B'] as const).forEach((site) => {
      if (smokes.some((smoke) => smoke.id === `t-${site}-smoke`)) return;
      const thrower = agents
        .filter((agent) => agent.side === 't' && agent.alive && !agent.utilityThrown && nearestSite(map, agent) === site && agent.waypoint >= agent.path.length - 2)
        .sort((first, second) => utilityPriority(first.role) - utilityPriority(second.role) || first.id.localeCompare(second.id))[0];
      if (!thrower) return;
      const quality = utilityFactor(thrower.sns);
      const sitePoint = map.sites[site];
      const approachRoute = map.tRoutes[site];
      const flashPoint = approachRoute[approachRoute.length - 2] ?? sitePoint;
      const holdRoute = map.ctRoutes[site];
      const holdPoint = holdRoute[holdRoute.length - 1] ?? sitePoint;
      // Smoke the defenders' entry into the site, not the bomb spot: the Ts keep
      // their own sightline while the CT rotate is cut off.
      const seam = backAlongRoute(holdRoute, 9);
      thrower.utilityThrown = true;
      smokes.push({ id: `t-${site}-smoke`, x: seam.x, y: seam.y, radius: 4.8 * quality, at: now, until: roundElapsed + 8000 + thrower.sns * 25 });
      flashes.push({ id: `t-${site}-flash`, x: flashPoint.x, y: flashPoint.y, at: now, until: roundElapsed + 460 });
      fires.push({ id: `t-${site}-fire`, x: holdPoint.x, y: holdPoint.y, radius: 5.6 * quality, at: now, until: roundElapsed + 6500 + thrower.sns * 25, owner: thrower.id });
      agents.filter((agent) => agent.side === 'ct' && agent.alive).forEach((agent) => {
        if (distance(agent, flashPoint) < 24 && angleGap(agent.angle, angleTo(agent, flashPoint)) < 85) {
          agent.blindUntil = roundElapsed + Math.round(1200 + thrower.sns * 8);
          agent.blindedBy = thrower.id;
        }
      });
      event = `T ${site} execute by ${thrower.name} · smoke + flash + molotov · SNS ${thrower.sns}.`;
    });
  }

  // IGL mid-round fake: the call pulls defenders toward the wrong site. It only
  // fires once the CT anchors are set, so the setup phase is never interrupted.
  if (!c4 && !fakeUsed && tick >= 16 && roundElapsed >= CT_SETUP_MS) {
    const igl = agents.find((agent) => agent.side === 't' && agent.role === 'IGL' && agent.alive);
    if (igl) {
      const aCount = agents.filter((agent) => agent.side === 't' && agent.alive && agent.lane === 'A').length;
      const bCount = agents.filter((agent) => agent.side === 't' && agent.alive && agent.lane === 'B').length;
      const from = aCount >= bCount ? 'A' : 'B';
      const to: 'A' | 'B' = from === 'A' ? 'B' : 'A';
      agents.filter((agent) => agent.side === 'ct' && agent.alive).slice(0, 3).forEach((agent) => {
        agent.path = navRoute(map, agent, map.sites[to])
          ?? [{ x: agent.x, y: agent.y }, ...map.ctRoutes[to].slice(1)];
        agent.waypoint = 1;
        agent.holding = false;
        agent.baseAngle = map.holdAngles[to];
      });
      fakeUsed = true;
      event = `IGL calls FAKE ${from} → ROTATE ${to} · defenders pulled out of position.`;
    }
  }

  // Fire zones force any remaining angle-holder to move immediately.
  fires.forEach((fire) => {
    agents.forEach((agent) => {
      if (agent.side !== 'ct' || !agent.alive) return;
      if (distance(agent, fire) < fire.radius) {
        agent.forcedOutUntil = roundElapsed + 2400;
        agent.holding = false;
      }
    });
  });

  // The retake is re-issued every tick: a CT who fled a molotov, got pulled by a
  // fake, or whose first rotation was interrupted must still end up on the C4.
  if (c4) {
    const bomb = c4;
    agents.forEach((agent) => {
      if (!agent.alive || agent.side !== 'ct' || agent.forcedOutUntil > roundElapsed) return;
      if (distance(agent, bomb) < 3.6) return;
      const goal = agent.path[agent.path.length - 1];
      if (goal && distance(goal, bomb) < 5) return;
      const lane = navRoute(map, agent, bomb);
      if (!lane || lane.length < 2) return;
      agent.path = lane;
      agent.waypoint = 1;
      agent.holding = false;
      agent.moving = true;
      agent.angle = angleTo(agent, lane[1]);
    });
  }

  // Regulation time expires only when the bomb was never planted: a live C4
  // always plays out its 40-second fuse, even after every T is eliminated.
  if (!c4 && roundElapsed >= ROUND_MS) {
    event = 'TIME EXPIRED · no plant · Counter-Terrorists take the round.';
    roundWinner = 'ct';
    return { round: state.round, winner: roundWinner, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, bombDrop, postPlant, defuse, kills, fakeUsed, clutch, event, respawnAt: now + 1600 };
  }

  // Retake execution: a CT that reaches the bomb starts the fast 1.2s defuse.
  // Post-plant eliminations never end the round early — only the defuse or the
  // C4 fuse does — so surviving CTs can still win a 0vN retake.
  if (c4) {
    const planted = c4;
    const fuseLeft = Math.max(0, C4_FUSE_MS - (roundElapsed - planted.plantedElapsed));
    if (fuseLeft <= 0) {
      event = `C4 DETONATED at ${planted.site} · the Terrorists take the round.`;
      roundWinner = 't';
      return { round: state.round, winner: roundWinner, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, bombDrop, postPlant, defuse: null, kills, fakeUsed, clutch, event, respawnAt: now + 1600 };
    }
    if (postPlant === planted.site) {
      const defuser = agents.find((agent) => agent.alive && agent.side === 'ct' && distance(agent, planted) < 3.6);
      if (defuser) {
        defuser.holding = true;
        defuser.moving = false;
        defuser.path = [{ x: defuser.x, y: defuser.y }];
        defuser.waypoint = 1;
        // The defuse runs on the round's game clock, so 1x/2x/4x speed all need
        // the same 1.2s of game time and a fast-forward cannot skip a retake.
        if (!defuse || defuse.agentId !== defuser.id) defuse = { agentId: defuser.id, startedAt: roundElapsed };
        const left = Math.max(0, DEFUSE_MS - (roundElapsed - defuse.startedAt));
        if (left <= 0) {
          event = `C4 DEFUSED! ${defuser.name} completes the retake for the CT side.`;
          roundWinner = 'ct';
          return { round: state.round, winner: roundWinner, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, bombDrop, postPlant, defuse: null, kills, fakeUsed, clutch, event, respawnAt: now + 1600 };
        }
        event = `DEFUSE on ${planted.site} · ${defuser.name} on the bomb · ${(left / 1000).toFixed(1)}s left.`;
      } else {
        defuse = null;
      }
    }
  }

  if (tick % 2 === 0) {
    const pairs: Array<{ ct: Agent; t: Agent; gap: number }> = [];
    agents.forEach((ct) => {
      if (ct.side !== 'ct' || !ct.alive) return;
      agents.forEach((t) => {
        if (t.side !== 't' || !t.alive) return;
        const gap = distance(ct, t);
        if (gap <= 15) pairs.push({ ct, t, gap });
      });
    });
    pairs.sort((a, b) => a.gap - b.gap);

    // The AWP rechamber runs on the simulation step, not the wall clock, so
    // 1x, 4x, 8x speed and a throttled background tab resolve the same duel.
    const shotClock = tick * 250;
    const ready = (agent: Agent): boolean => agent.rechamberMs === 0 || agent.nextShotAt > 1e9 || shotClock >= agent.nextShotAt;

    for (const pair of pairs) {
      const ctSees = canSee(pair.ct, pair.t, smokes, roundElapsed);
      const tSees = canSee(pair.t, pair.ct, smokes, roundElapsed);
      if (!ctSees && !tSees) continue;
      if (!ready(pair.ct) && !ready(pair.t)) continue;

      let winner: Agent;
      let loser: Agent;
      let type: Tracer['type'];
      let weapon: Weapon;

      if (ctSees && tSees) {
        const antiEco = tactic === 'Defensive' && economy.theirs === 'Eco' ? 7 : 0;
        // CLT only gets the last-man weighting when this player is the side's
        // final survivor; otherwise the base AIM/RFL/SNS/CLT line decides it.
        const liveCt = agents.filter((agent) => agent.side === 'ct' && agent.alive).length;
        const liveT = agents.filter((agent) => agent.side === 't' && agent.alive).length;
        const ctRating = (ready(pair.ct) ? powerOf(pair.ct, liveCt === 1) : 0) + (pair.ct.holding ? 4 : 2) + antiEco;
        const tRating = ready(pair.t) ? powerOf(pair.t, liveT === 1) : 0;
        // Both sides bring their own stance edge; the power already carries
        // chemistry and the head coach.
        const ctChance = clamp(
          chanceFromPower(ctRating, tRating, DUEL_POWER_SCALE) + edgeOf(pair.ct, liveCt === 1) - edgeOf(pair.t, liveT === 1),
          0.12,
          0.88,
        );
        const ctWins = rng() < ctChance;
        winner = ctWins ? pair.ct : pair.t;
        loser = ctWins ? pair.t : pair.ct;
        type = 'front';
        weapon = weaponFor(winner, type, rng);
        pair.ct.nextShotAt = shotClock + pair.ct.rechamberMs;
        pair.t.nextShotAt = shotClock + pair.t.rechamberMs;
        tracers.push({ id: `${now}-win-${winner.id}`, from: { x: winner.x, y: winner.y }, to: { x: loser.x, y: loser.y }, side: winner.side, type, weapon, at: now });
        tracers.push({ id: `${now}-miss-${loser.id}`, from: { x: loser.x, y: loser.y }, to: { x: winner.x, y: winner.y }, side: loser.side, type, miss: true, at: now });
      } else {
        const attacker = ctSees ? pair.ct : pair.t;
        if (!ready(attacker)) continue;
        const victim = ctSees ? pair.t : pair.ct;
        const behind = angleGap(victim.angle, angleTo(victim, attacker)) > 100;
        // Even a one-way peek is a stat check: AIM/RFL/SNS/CLT decide whether
        // the off-angle shot lands, with CLT carrying the last-man retake.
        const attackerEdge = clamp(chanceFromPower(powerOf(attacker, false), powerOf(victim, false), DUEL_POWER_SCALE), 0.5, 0.94);
        const attackerWins = rng() < attackerEdge;
        winner = attackerWins ? attacker : victim;
        loser = attackerWins ? victim : attacker;
        type = behind ? 'flank' : 'angle';
        weapon = weaponFor(winner, type, rng);
        attacker.nextShotAt = shotClock + attacker.rechamberMs;
        tracers.push({ id: `${now}-${winner.id}`, from: { x: winner.x, y: winner.y }, to: { x: loser.x, y: loser.y }, side: winner.side, type, weapon, at: now });
        event = behind
          ? `${winner.name} catches ${loser.name} from behind · FLANK.`
          : `${winner.name} punishes ${loser.name} outside their cone.`;
      }

      loser.alive = false;
      markers.push({ id: `${now}-${loser.id}`, x: loser.x, y: loser.y, side: loser.side, name: loser.name });
      const assist = utilityAssist(agents, winner, loser, fires, roundElapsed);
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
      }, ...kills];

      if (type === 'front') {
        event = pair.ct.holding || pair.t.holding
          ? `${winner.name} wins the angle hold against ${loser.name}${winner.role === 'AWPer' ? ' with the AWP' : ''}.`
          : `${winner.name} wins the head-on duel against ${loser.name}.`;
      }

      // Rule 2: a carrier who dies drops the C4 exactly where he fell. Nobody
      // inherits it; a living T has to reach the drop and claim it first.
      if (!c4 && loser.side === 't' && loser.carrier) {
        loser.carrier = false;
        bombDrop = { x: loser.x, y: loser.y, site: loser.site, at: now };
        event = `C4 DROPPED · ${loser.name} fell with the bomb · the nearest T must recover it.`;
      }

      // Every death re-plans the living: the survivors rotate to the site the
      // fight is on or press the advantage, instead of running a lane that the
      // kill just made pointless.
      const rotation = replanAfterDeath(agents, map, loser, c4);
      if (rotation) event = `${event} · ${rotation}`;

      const ctAlive = agents.filter((agent) => agent.side === 'ct' && agent.alive);
      const tAlive = agents.filter((agent) => agent.side === 't' && agent.alive);
      if (!clutch) {
        if (ctAlive.length === 1 && tAlive.length > 1) clutch = { side: 'ct', name: ctAlive[0].name, enemies: tAlive.length };
        else if (tAlive.length === 1 && ctAlive.length > 1) clutch = { side: 't', name: tAlive[0].name, enemies: ctAlive.length };
      }

      // After the plant, wiping the T side does NOT end the round: the live C4
      // keeps ticking until a CT defuses it or it detonates.
      if (!ctAlive.length || (!tAlive.length && !c4)) {
        const hero = ctAlive[0] ?? tAlive[0];
        if (clutch && hero && clutch.side === hero.side) {
          event = `1v${clutch.enemies} CLUTCH! ${hero.name} closes it out.`;
        } else if (!ctAlive.length) {
          event = c4 ? `ALL CTs DOWN · ${c4.site} site lost · the C4 is still live.` : 'Round lost · defenders eliminated.';
        } else {
          event = 'Round secured · all attackers eliminated.';
        }
        roundWinner = ctAlive.length ? 'ct' : 't';
        respawnAt = now + 1500;
        return {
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
        };
      }
      break;
    }
  }

  return { round: state.round, winner: roundWinner, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, bombDrop, postPlant, defuse, kills, fakeUsed, clutch, event, respawnAt };
};

/**
 * The live round's own state, so a page reload continues it instead of starting
 * the map over: the same map, the same round, the same survivors, the same
 * clock. The parent snapshot carries the score; this carries the round itself.
 */
/**
 * Reads the saved Tab totals. An older save has no `tab` field, so a missing or
 * broken block is not an error: the table simply starts empty again.
 */
const parseSavedTab = (raw: unknown): Map<string, TabStatLine> | null => {
  if (!raw || typeof raw !== 'object') return null;
  const lines = new Map<string, TabStatLine>();
  Object.entries(raw as Record<string, unknown>).forEach(([key, value]) => {
    if (!value || typeof value !== 'object') return;
    const line = value as Partial<TabStatLine>;
    const kills = Number(line.kills);
    const deaths = Number(line.deaths);
    const assists = Number(line.assists);
    if (![kills, deaths, assists].every(Number.isFinite)) return;
    lines.set(key, { kills, deaths, assists });
  });
  return lines.size ? lines : null;
};

/**
 * Older saves keyed the table by player name. A name can change in the middle of
 * a match, which is exactly how a whole early period of kills went missing, so
 * every line is moved onto its team slot here. A name that is on neither roster
 * anymore is dropped, the same way the live table cannot show it.
 */
const migrateSavedTab = (tab: Map<string, TabStatLine> | null, ours: RadarDuelist[], theirs: RadarDuelist[]): Map<string, TabStatLine> | null => {
  if (!tab) return null;
  const slotOf = (team: 'us' | 'them', name: string): string | null => {
    const index = padRoster(team === 'us' ? ours : theirs).findIndex((player) => player.name === name);
    return index >= 0 ? slotKey(team, index) : null;
  };
  const next = new Map<string, TabStatLine>();
  tab.forEach((line, key) => {
    if (/^(us|them)#[0-4]$/.test(key)) {
      next.set(key, line);
      return;
    }
    const split = key.indexOf(':');
    if (split < 0) return;
    const team = key.slice(0, split);
    if (team !== 'us' && team !== 'them') return;
    const slot = slotOf(team, key.slice(split + 1));
    if (!slot) return;
    const existing = next.get(slot);
    next.set(slot, existing ? {
      kills: existing.kills + line.kills,
      deaths: existing.deaths + line.deaths,
      assists: existing.assists + line.assists,
    } : line);
  });
  return next;
};

const readSavedRadarState = (key: string | undefined, mapId: RadarMapId, round: number): { state: RadarState; tab: Map<string, TabStatLine> | null } | null => {
  if (!key || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { mapId?: RadarMapId; round?: number; state?: RadarState; tab?: unknown } | null;
    const state = saved?.state;
    if (!saved || saved.mapId !== mapId || saved.round !== round || !state) return null;
    if (!Array.isArray(state.agents) || state.agents.length !== 10) return null;
    if (state.round !== round || state.respawnAt !== null) return null;
    return { state, tab: parseSavedTab(saved.tab) };
  } catch {
    return null;
  }
};

export function TacticalRadar({ mapId, ours, theirs, opponentName, round, paused, speed, broadcast, economy, tactic, opponentTactic = 'Balanced',   coachTactical = 0, chemistry = 0, swapSides = false, seed, storageKey, onRoundEnd }: {
  mapId: RadarMapId;
  ours: RadarDuelist[];
  theirs: RadarDuelist[];
  opponentName: string;
  round: number;
  paused: boolean;
  speed: number;
  broadcast?: boolean;
  economy: RadarEconomy;
  tactic: RadarTactic;
  opponentTactic?: RadarTactic;
  /** Equipped head coach TACT: +0.8 power per point for every player. */
  coachTactical?: number;
  /** Team chemistry 0–100: +1 power per 25 points for every player. */
  chemistry?: number;
  swapSides?: boolean;
  /** Shared deterministic match seed: both clients replay the same radar beats. */
  seed?: number;
  /** Fires exactly once when this radar round resolves (elimination, defuse or C4). */
  onRoundEnd?: (result: RadarRoundResult) => void;
  /** Where the live round is saved, so a reload resumes it. */
  storageKey?: string;
}) {
  const map = MAPS[mapId];
  const foeStance = opponentTactic;
  const ourCounter = stanceBeats(tactic, foeStance);
  const theirCounter = stanceBeats(foeStance, tactic);
  const ourSide: Side = swapSides ? 't' : 'ct';
  const teamForSide = (side: Side): 'us' | 'them' => side === ourSide ? 'us' : 'them';
  // Stance, chemistry and coach stay out of the roster data: they are read per
  // duel from the shared power model, so the same five always score the same.
  const powerContext: RadarPowerContext = useMemo(() => ({
    opponentTactic: foeStance,
    ourSide,
    ourCounter,
    theirCounter,
    chemistry: chemistry ?? 0,
    coachTactical,
  }), [foeStance, ourSide, ourCounter, theirCounter, chemistry, coachTactical]);
  const powerRef = useRef(powerContext);
  powerRef.current = powerContext;
  const ourRoster = ours;
  const theirRoster = theirs;
  const rosterKey = `${ours.map((player) => player.name).join('|')}::${theirs.map((player) => player.name).join('|')}::${swapSides ? 'swap' : 'normal'}::${tactic}::${foeStance}::${coachTactical}::${chemistry ?? 0}`;
  const rosterRef = useRef({ ours: ourRoster, theirs: theirRoster });
  rosterRef.current = { ours: ourRoster, theirs: theirRoster };
  const economyRef = useRef(economy);
  economyRef.current = economy;
  const tacticRef = useRef(tactic);
  tacticRef.current = tactic;
  // League/challenge pass a shared seed; friendlies keep organic randomness.
  const rngFor = (nextRound: number): Rng => seed === undefined ? Math.random : mulberry32(seed + nextRound * 7919);
  const rngRef = useRef<Rng>(rngFor(round));
  useEffect(() => { rngRef.current = rngFor(round); }, [seed, round]);
  // The saved round comes back with its Tab totals, so a reload keeps the whole
  // match's K/D/A instead of only the round that is still live.
  const initial = useRef<{ state: RadarState; tab: Map<string, TabStatLine> | null; ledger: TabLedger } | null>(null);
  if (!initial.current) {
    const saved = readSavedRadarState(storageKey, mapId, round);
    let storedLedger: TabLedger | null = null;
    if (storageKey && typeof window !== 'undefined') {
      try {
        storedLedger = readTabLedger(window.localStorage, storageKey);
      } catch { storedLedger = null; }
    }
    const savedTab = saved ? migrateSavedTab(saved.tab, ourRoster, theirRoster) : null;
    const hasStoredLedger = Boolean(storedLedger && Object.keys(storedLedger.rounds).length);
    const ledger = hasStoredLedger
      ? (storedLedger as TabLedger)
      : savedTab && savedTab.size
        ? ledgerFromTotals(savedTab)
        : createTabLedger();
    const totals = ledgerTotals(ledger);
    const restoredTab = totals.size ? totals : savedTab;
    initial.current = {
      state: saved ? saved.state : createRadarRound(map, ourRoster, theirRoster, swapSides, round),
      tab: restoredTab && restoredTab.size ? restoredTab : null,
      ledger,
    };
  }
  const [state, setState] = useState<RadarState>(() => (initial.current as { state: RadarState }).state);
  const stateRef = useRef(state);
  stateRef.current = state;

  // A round is created by the round number, the map and the seed only. Stance,
  // chemistry, coach and a roster refresh are read through refs, so none of them
  // can restart a round that is already running.
  const roundKeyRef = useRef(`${mapId}|${seed ?? 'free'}|${round}`);
  useEffect(() => {
    const key = `${mapId}|${seed ?? 'free'}|${round}`;
    if (roundKeyRef.current === key) {
      // Same round: only a lineup that arrives before the first tick may replace
      // the board, so a late roster fetch can never rewind a live round.
      if (stateRef.current.tick !== 0) return;
    }
    roundKeyRef.current = key;
    const fresh = createRadarRound(MAPS[mapId], rosterRef.current.ours, rosterRef.current.theirs, swapSides, round);
    stateRef.current = fresh;
    setState(fresh);
  }, [mapId, round, seed, swapSides, rosterKey]);

  // Exactly one radar clock may exist. Recreating the effect or unmounting
  // always clears the previous timer, so a finished/closed match cannot leave
  // a ghost simulation ticking in the background.
  const radarTimerRef = useRef<number | null>(null);
  const radarActiveRef = useRef(false);
  // Closing the radar (exit, navigation, unmount) stops the simulation for good.
  useEffect(() => () => {
    radarActiveRef.current = false;
    if (radarTimerRef.current !== null) {
      window.clearInterval(radarTimerRef.current);
      radarTimerRef.current = null;
    }
  }, []);
  useEffect(() => {
    if (paused) {
      radarActiveRef.current = false;
      if (radarTimerRef.current !== null) {
        window.clearInterval(radarTimerRef.current);
        radarTimerRef.current = null;
      }
      return;
    }
    const interval = speed >= 4 ? 60 : speed === 2 ? 125 : 250;
    const gameStep = Math.round(interval * speed);
    radarActiveRef.current = true;
    const timer = window.setInterval(() => {
      if (!radarActiveRef.current) return;
      const next = advanceRadar(stateRef.current, MAPS[mapId], rosterRef.current.ours, rosterRef.current.theirs, economyRef.current, tacticRef.current, swapSides, gameStep, rngRef.current, powerRef.current);
      stateRef.current = next;
      setState(next);
    }, interval);
    radarTimerRef.current = timer;
    return () => {
      radarActiveRef.current = false;
      window.clearInterval(timer);
      if (radarTimerRef.current === timer) radarTimerRef.current = null;
    };
  }, [mapId, paused, speed, swapSides, round]);

  // Live Tab scoreboard: K/D/A come from the radar's own kill feed, one kill =
  // one K + one D, plus the utility assist carried by the kill event. Nothing
  // here reads a clock or invents a number, so the table only ever moves when
  // something actually happens on the map. Every number is keyed on the team
  // slot, never on a name: the opponent roster arrives a moment after the
  // match starts, sides swap at half-time and cards can change, and none of
  // that may move a line or leave a kill uncounted.
  const tabStatsRef = useRef<Map<string, TabStatLine>>(initial.current?.tab ?? new Map());
  const tabLedgerRef = useRef<TabLedger>((initial.current as { ledger: TabLedger }).ledger);
  // Every kill already inside the restored totals is marked as counted, so the
  // first effect pass can never count the restored round twice.
  const seenKillsRef = useRef<Set<string>>(new Set(
    (initial.current?.tab ? initial.current.state.kills.map((kill) => kill.id) : []),
  ));
  const lastRoundRef = useRef(round);
  const lastStorageKeyRef = useRef(storageKey);
  useEffect(() => {
    // A user id that becomes available after mount changes the storage key:
    // restore the ledger saved under the new key instead of showing zeros.
    if (storageKey === lastStorageKeyRef.current) return;
    lastStorageKeyRef.current = storageKey;
    if (!storageKey || typeof window === 'undefined') return;
    try {
      const stored = readTabLedger(window.localStorage, storageKey);
      if (stored && Object.keys(stored.rounds).length) {
        tabLedgerRef.current = stored;
        tabStatsRef.current = ledgerTotals(stored);
        seenKillsRef.current = new Set(stateRef.current.kills.map((kill) => kill.id));
      }
    } catch { /* storage unavailable */ }
  }, [storageKey]);
  useEffect(() => {
    // A new map restarts at round 1; a roster update mid-match keeps the totals.
    if (round < lastRoundRef.current) {
      tabLedgerRef.current = createTabLedger();
      tabStatsRef.current = new Map();
      seenKillsRef.current = new Set();
      if (storageKey && typeof window !== 'undefined') {
        try { clearTabLedger(window.localStorage, storageKey); } catch { /* storage unavailable */ }
      }
    }
    lastRoundRef.current = round;
  }, [round, storageKey]);
  useEffect(() => {
    const lines = tabStatsRef.current;
    const bump = (slot: string, metric: keyof TabStatLine): void => {
      const line = lines.get(slot) ?? { kills: 0, deaths: 0, assists: 0 };
      line[metric] += 1;
      lines.set(slot, line);
    };
    // A kill arrives with the two slots that own it. An older saved round has no
    // slot on its kills, so the name on the kill is matched against that team's
    // roster instead. Both rows always resolve, so the table's total kills and
    // total deaths stay exactly equal.
    const slotOf = (side: Side, slot: string | undefined, name: string): string => {
      if (slot) return slot;
      const team = teamForSide(side);
      const roster = padRoster(team === 'us' ? rosterRef.current.ours : rosterRef.current.theirs);
      const index = roster.findIndex((player) => player.name === name);
      return slotKey(team, index >= 0 ? index : 0);
    };
    let changed = false;
    state.kills.forEach((kill) => {
      if (seenKillsRef.current.has(kill.id)) return;
      seenKillsRef.current.add(kill.id);
      const killerSlot = slotOf(kill.killerSide, kill.killerSlot, kill.killer);
      const victimSlot = slotOf(kill.victimSide, kill.victimSlot, kill.victim);
      const assistSlot = kill.assist ? slotOf(kill.assist.side, kill.assist.slot, kill.assist.name) : undefined;
      bump(killerSlot, 'kills');
      bump(victimSlot, 'deaths');
      if (assistSlot) bump(assistSlot, 'assists');
      addLedgerKill(tabLedgerRef.current, state.round, killerSlot, victimSlot, assistSlot);
      changed = true;
    });
    // Save the per-round ledger right away: a refresh during the settled round
    // still shows the whole match's K/D/A, even before the next round starts.
    if (changed && storageKey && typeof window !== 'undefined') {
      try { writeTabLedger(window.localStorage, storageKey, tabLedgerRef.current); } catch { /* storage unavailable */ }
    }
  }, [state.kills, state.round, ourSide, storageKey]);

  // Persist the live round so a reload continues it instead of replaying R1.
  // A settled round is never stored: the parent scores it and advances the
  // round, and a reload must not replay a round that is already on the board.
  const lastRadarSaveRef = useRef(0);
  useEffect(() => {
    if (!storageKey || state.respawnAt !== null) return;
    const at = Date.now();
    if (at - lastRadarSaveRef.current < 800) return;
    lastRadarSaveRef.current = at;
    try {
      // The running Tab totals are saved beside the round: the round state alone
      // only knows its own kills, so without them a reload resets K/D/A to 0.
      const tab: Record<string, TabStatLine> = {};
      tabStatsRef.current.forEach((line, key) => { tab[key] = { ...line }; });
      window.localStorage.setItem(storageKey, JSON.stringify({ mapId, round, at, state, tab }));
    } catch { /* storage unavailable */ }
  }, [state, mapId, round, storageKey]);

  // The scoreboard is driven by the radar, never by a separate match timer.
  const settledRound = useRef<number | null>(null);
  useEffect(() => { settledRound.current = null; }, [mapId, round, seed]);
  useEffect(() => {
    if (state.respawnAt === null || settledRound.current === round) return;
    // A state object belongs to exactly one round. This guard blocks the
    // stale respawn state from firing a second callback after the parent has
    // already advanced to the next round.
    if (state.round !== round) return;
    settledRound.current = round;
    const ourSide: Side = swapSides ? 't' : 'ct';
    const ourAlive = state.agents.filter((agent) => agent.side === ourSide && agent.alive).length;
    const theirAlive = state.agents.filter((agent) => agent.side !== ourSide && agent.alive).length;
    // The radar resolves the winner exactly once, at the moment the round ends.
    // The round MVP is the highest HLTV Rating 2.1 line on that winning side,
    // built from the same kill feed the post-match scoreboard uses.
    const winnerSide: Side = state.winner
      ?? (state.agents.some((agent) => agent.side === 'ct' && agent.alive) ? 'ct' : 't');
    const winningAgents = state.agents.filter((agent) => agent.side === winnerSide);
    const mvp = roundMvp(
      state.kills.map((kill) => ({
        killer: kill.killer,
        victim: kill.victim,
        killerSide: kill.killerSide === winnerSide ? 'us' : 'them',
        victimSide: kill.victimSide === winnerSide ? 'us' : 'them',
      })),
      'us',
      winningAgents.map((agent) => ({ name: agent.name, role: agent.role as SimRole, skill: slotPower(agent, agent.slot) })),
    ).name;
    onRoundEnd?.({
      round,
      ourSide,
      usWon: winnerSide === ourSide,
      usAlive: ourAlive,
      themAlive: theirAlive,
      mvp,
      event: state.event,
      kills: state.kills,
    });
  }, [state.respawnAt, state.round, state.winner, round, onRoundEnd, swapSides, state.agents, state.event, state.kills]);

  // Keep the radar header toggle in sync with the app-wide mute flag.
  const [muted, setMuted] = useState(isSoundMuted);
  useEffect(() => subscribeSoundMuted(setMuted), []);
  const toggleRadarMute = (): void => {
    const next = !isSoundMuted();
    setSoundMuted(next);
    setMuted(next);
  };

  // Synthesized cues driven by the simulation state rather than the render pass:
  // new tracers = gunfire, new utility = whoosh / ignition, C4 = accelerating beep,
  // and the end-of-round outcome = defuse chime or detonation boom.
  const seenTracers = useRef<Set<string>>(new Set());
  const seenSmokes = useRef<Set<string>>(new Set());
  const seenFires = useRef<Set<string>>(new Set());
  const lastEvent = useRef(state.event);

  useEffect(() => {
    if (!paused) {
      const fresh = state.tracers.filter((tracer) => !seenTracers.current.has(tracer.id));
      const awpShots = fresh.filter((tracer) => tracer.weapon === 'AWP').length;
      const rifleShots = fresh.length - awpShots;
      if (rifleShots) playRadarGunfire(rifleShots);
      if (awpShots) playRadarAwpShot();
    }
    seenTracers.current = new Set(state.tracers.map((tracer) => tracer.id));
  }, [state.tracers, paused]);

  useEffect(() => {
    if (!paused) {
      if (state.smokes.some((smoke) => !seenSmokes.current.has(smoke.id))) playRadarSmoke();
      if (state.fires.some((fire) => !seenFires.current.has(fire.id))) playRadarFire();
    }
    seenSmokes.current = new Set(state.smokes.map((smoke) => smoke.id));
    seenFires.current = new Set(state.fires.map((fire) => fire.id));
  }, [state.smokes, state.fires, paused]);

  useEffect(() => {
    if (paused || state.fires.length === 0) return;
    const timer = window.setInterval(() => playRadarCrackle(), 1000);
    return () => window.clearInterval(timer);
  }, [paused, state.fires.length]);

  const c4At = state.c4?.at ?? null;
  const c4Site = state.c4?.site ?? null;
  const c4Key = state.c4 ? `${state.c4.site}:${state.c4.at}` : null;
  const lastC4Key = useRef<string | null>(null);
  useEffect(() => {
    if (!paused && c4Key && lastC4Key.current !== c4Key) playRadarPlant();
    lastC4Key.current = c4Key;
  }, [c4Key, paused]);
  useEffect(() => {
    if (c4At === null || paused || state.respawnAt !== null) return;
    let stopped = false;
    let timer = 0;
    const schedule = (): void => {
      if (stopped) return;
      const remaining = Math.max(0, c4At + C4_FUSE_MS - Date.now());
      playRadarC4Beep();
      // Tempo climbs from ~1.1s down to ~0.14s as the timer runs out.
      const interval = Math.max(140, Math.min(1100, remaining / 32));
      timer = window.setTimeout(schedule, interval);
    };
    schedule();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [c4At, c4Site, paused, state.respawnAt]);

  useEffect(() => {
    if (!paused && state.event !== lastEvent.current) {
      if (state.event.includes('DEFUSED')) playRadarDefuse();
      else if (state.event.includes('DETONATED')) playRadarDetonation();
    }
    lastEvent.current = state.event;
  }, [state.event, paused, map.name, state.round]);

  // ADR divides the damage the radar itself recorded (100 per kill, 40 per
  // utility assist) by the rounds completed so far — the same function the
  // post-match report uses, so the two tables always agree.
  const roundsPlayed = Math.max(1, round - 1);
  const aliveBySlot = new Map<string, boolean>();
  const aliveByName = new Map(state.agents.map((agent) => [`${agent.side}:${agent.name}`, agent.alive]));
  state.agents.forEach((agent) => {
    if (agent.slotId) aliveBySlot.set(agent.slotId, agent.alive);
  });
  const tabRows = (roster: RadarDuelist[], side: Side): Array<{ slot: string; name: string; role: string; alive: boolean; line: TabStatLine; adr: number }> =>
    padRoster(roster).map((player, index) => {
      const slot = slotKey(teamForSide(side), index);
      const line = tabStatsRef.current.get(slot) ?? { kills: 0, deaths: 0, assists: 0 };
      return {
        slot,
        name: player.name,
        role: player.role,
        alive: aliveBySlot.get(slot) ?? aliveByName.get(`${side}:${player.name}`) ?? true,
        line,
        adr: adrFromDamage(line.kills, line.assists, roundsPlayed),
      };
    });
  const tabTeams = [
    { key: 'us', label: 'YOUR FIVE', side: ourSide, rows: tabRows(ourRoster, ourSide) },
    { key: 'them', label: opponentName, side: (swapSides ? 'ct' : 't') as Side, rows: tabRows(theirRoster, swapSides ? 'ct' : 't') },
  ];

  const now = Date.now();
  const roundRemaining = Math.max(0, ROUND_MS - state.roundElapsed);
  const c4Remaining = state.c4 ? Math.max(0, C4_FUSE_MS - (state.roundElapsed - state.c4.plantedElapsed)) : 0;
  return (
    <div className="radar-shell">
      <div className="radar-topline">
        <span className="radar-live-tag"><i /> {broadcast ? 'LIVE BROADCAST RADAR' : 'LIVE TACTICAL RADAR'}</span>
        <strong>{map.name.toUpperCase()}</strong>
        <span className={`radar-economy ${economy.ours.toLowerCase().replace(/\s+/g, '-')}`}>{economy.ours} · {economy.theirs}</span>
        <span className="radar-tactic radar-stance"><span className="stance-tag">{tactic}</span><span className="stance-tag foe">{foeStance}</span>{ourCounter ? <span className="stance-counter">+3% COUNTER</span> : theirCounter ? <span className="stance-counter foe">−3%</span> : null}</span>
        <span className="radar-round">ROUND {Math.min(round, 24)}</span>
        <button className="sound-toggle radar-sound-toggle" onClick={toggleRadarMute} title={muted ? 'Radar sound off – click to unmute' : 'Radar sound on – click to mute'} aria-label={muted ? 'Unmute radar sound' : 'Mute radar sound'} aria-pressed={muted}>{muted ? <VolumeX size={13} /> : <Volume2 size={13} />}</button>
      </div>
      <div className="radar-map-wrap">
        <div className={`radar-clock ${state.c4 ? 'is-c4' : ''}`} role="timer" aria-live="off">
          {state.c4
            ? <b>💣 C4 · {formatClock(c4Remaining)}</b>
            : <><span>ROUND</span><b>{formatClock(roundRemaining)}</b></>}
        </div>
        <div className="radar-kill-feed" aria-live="polite">
          {state.kills.slice(0, MAX_KILLS).map((kill) => (
            <div className={`radar-feed-kill from-${kill.killerSide}`} key={kill.id}>
              <b>{kill.killer}</b>
              <span className={`radar-feed-weapon ${kill.weapon === 'AWP' ? 'is-awp' : ''}`} title={kill.weapon}><WeaponGlyph weapon={kill.weapon} /></span>
              <b className="victim">{kill.victim}</b>
            </div>
          ))}
        </div>
        <svg className={`radar-svg${map.image ? ' radar-svg--square' : ''}`} viewBox="0 0 100 100" role="img" aria-label={`${map.name} tactical radar${map.image ? ' · official map image' : ''}`}>
          <defs>
            <radialGradient id="radar-vignette" cx="50%" cy="50%" r="72%">
              <stop offset="0%" stopColor="#0b1a24" stopOpacity="0" />
              <stop offset="100%" stopColor="#020617" stopOpacity="0.78" />
            </radialGradient>
            <pattern id="radar-grid" width="5" height="5" patternUnits="userSpaceOnUse">
              <path d="M5 0H0V5" fill="none" stroke="rgba(94,234,212,.07)" strokeWidth="0.18" />
            </pattern>
            <filter id="radar-glow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="0.55" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <rect className="radar-bg" x="0" y="0" width="100" height="100" />
          {map.image && (
            <image
              className="radar-map-image"
              href={map.image}
              x="0"
              y="0"
              width="100"
              height="100"
              preserveAspectRatio="none"
            />
          )}
          <rect x="0" y="0" width="100" height="100" fill="url(#radar-grid)" />
          {!map.image && <rect x="0" y="0" width="100" height="100" fill="url(#radar-vignette)" />}
          {!map.image && (
            <g className="radar-floor">
              {map.areas.map((area, index) => <path key={`area-${index}`} className={`radar-area ${area.kind ?? 'room'}`} d={area.d} />)}
              {map.walls.map((wall, index) => <path key={`wall-${index}`} className="radar-wall" d={wall} />)}
            </g>
          )}
          <g className="radar-labels">
            {map.labels.map((label) => (
              <text
                key={label.text}
                className={`radar-label ${label.tone ?? 'muted'}`}
                x={label.x}
                y={label.y}
                textAnchor="middle"
                transform={label.rotate ? `rotate(${label.rotate} ${label.x} ${label.y})` : undefined}
              >
                {label.text}
              </text>
            ))}
          </g>
          <g className="radar-sites">
            {(['A', 'B'] as const).map((site) => {
              const point = map.sites[site];
              return <g key={site} className={`radar-site ${site.toLowerCase()}`} transform={`translate(${point.x} ${point.y})`}><circle r="4.2" /><text textAnchor="middle" y="1.25">{site}</text></g>;
            })}
          </g>
          <g className="radar-rings">
            {state.rings.map((ring) => <circle key={ring.id} className={`radar-sound ${ring.side}`} cx={ring.x} cy={ring.y} r="5" />)}
          </g>
          <g className="radar-cones">
            {state.agents.filter((agent) => agent.alive && state.roundElapsed >= agent.blindUntil).map((agent) => (
              <g key={`cone-${agent.id}`} className="radar-cone-unit" style={{ transform: `translate(${agent.x}px, ${agent.y}px)` }}>
                <g transform={`rotate(${agent.angle})`}>
                  <path className={`radar-cone ${agent.side} ${agent.role === 'AWPer' ? 'awp' : ''}`} d={conePath(agent.range, agent.halfAngle)} />
                </g>
              </g>
            ))}
          </g>
          <g className="radar-flashes">
            {state.flashes.map((flash) => (
              <g key={flash.id} className="radar-flash-burst" transform={`translate(${flash.x} ${flash.y})`}>
                <circle r="4.8" />
                <path d="M0 -5L1.1 -1.1L5 0L1.1 1.1L0 5L-1.1 1.1L-5 0L-1.1 -1.1Z" />
              </g>
            ))}
          </g>
          <g className="radar-utility">
            {state.smokes.map((smoke) => (
              <g key={smoke.id} className="radar-smoke-group" transform={`translate(${smoke.x} ${smoke.y})`}>
                <circle className="radar-smoke" r={smoke.radius} />
                <circle className="radar-smoke-ring" r={smoke.radius} />
                <text textAnchor="middle" y="-0.5">SMOKE</text>
              </g>
            ))}
            {state.fires.map((fire) => (
              <g key={fire.id} className="radar-fire-group" transform={`translate(${fire.x} ${fire.y})`}>
                <circle className="radar-fire" r={fire.radius} />
                {[0, 1, 2, 3, 4].map((index) => (
                  <path
                    key={index}
                    className="radar-flame"
                    d="M0 -1.7L1.15 1.35L-1.15 1.35Z"
                    transform={`rotate(${index * 72}) translate(0 -${(fire.radius * 0.62).toFixed(2)})`}
                  />
                ))}
                <text textAnchor="middle" y="-0.4">FIRE</text>
              </g>
            ))}
          </g>
          <g className="radar-tracers">
            {state.tracers.map((tracer) => (
              <g key={tracer.id} className={`radar-tracer ${tracer.side} ${tracer.type} ${tracer.miss ? 'miss' : ''}`} filter="url(#radar-glow)">
                <line x1={tracer.from.x} y1={tracer.from.y} x2={tracer.to.x} y2={tracer.to.y} />
                {!tracer.miss && <circle className="radar-muzzle" cx={tracer.from.x} cy={tracer.from.y} r="1.1" />}
              </g>
            ))}
          </g>
          {state.c4 && (
            <g className="radar-c4" transform={`translate(${state.c4.x} ${state.c4.y})`}>
              <circle className="c4-pulse" r="5.5" />
              <circle className="c4-core" r="2.4" />
              <text textAnchor="middle" y="-5.4">C4</text>
            </g>
          )}
          {state.bombDrop && !state.c4 && (
            <g className="radar-c4 radar-c4-drop" transform={`translate(${state.bombDrop.x} ${state.bombDrop.y})`}>
              <circle className="c4-pulse" r="4.6" />
              <rect className="c4-drop-core" x="-1.9" y="-1.4" width="3.8" height="2.8" rx="0.55" />
              <text textAnchor="middle" y="-5">C4 DROPPED</text>
            </g>
          )}
          <g className="radar-markers">
            {state.markers.map((marker) => (
              <g key={marker.id} className={`radar-kill ${marker.side}`} transform={`translate(${marker.x} ${marker.y})`}>
                <path d="M-1.8 -1.8L1.8 1.8M1.8 -1.8L-1.8 1.8" />
                <text textAnchor="middle" y="3.7">{marker.name}</text>
              </g>
            ))}
          </g>
          <g className="radar-agents">
            {state.agents.filter((agent) => agent.alive).map((agent) => (
              <g key={agent.id} className={`radar-agent ${agent.side}`} style={{ transform: `translate(${agent.x}px, ${agent.y}px)` }}>
                <circle className="radar-agent-glow" r="3.1" />
                <circle className="radar-dot" r="1.45" />
                {agent.carrier && !state.c4 && (
                  <g className="radar-c4-badge" transform="translate(2.7 2.1)">
                    <rect x="-1.9" y="-1.45" width="3.9" height="2.9" rx="0.6" />
                    <text textAnchor="middle" y="0.72">C4</text>
                  </g>
                )}
                <text className={`radar-name ${agent.side}`} textAnchor="middle" y="-2.8">{agent.name}</text>
                {state.roundElapsed < agent.blindUntil && (
                  <g className="radar-blind" transform="translate(0 -4.5)">
                    <circle r="1.7" />
                    <text textAnchor="middle" y="0.7">✦</text>
                  </g>
                )}
              </g>
            ))}
          </g>
          <g className="radar-compass" transform="translate(5 8)">
            <path d="M0 -3L1.6 2H-1.6Z" />
            <text textAnchor="middle" y="5.4">N</text>
          </g>
        </svg>
      </div>
      <div className="radar-foot">
        <div className="radar-legend">
          <span><i className={`legend-dot ${swapSides ? 't' : 'ct'}`} /> YOUR FIVE · {swapSides ? 'T' : 'CT'}</span>
          <span><i className={`legend-dot ${swapSides ? 'ct' : 't'}`} /> {opponentName.toUpperCase()} · {swapSides ? 'CT' : 'T'}</span>
          <span><i className="legend-cone" /> VISION</span>
          <span><i className="legend-ring" /> FOOTSTEPS</span>
          <span><i className="legend-smoke" /> SMOKE</span>
          <span><i className="legend-fire" /> FIRE</span>
          <span><i className="legend-flash" /> FLASH</span>
          <span><i className="legend-c4" /> C4</span>
        </div>
        <div className="radar-event">{state.event}</div>
      </div>
      <div className="radar-tab-board" aria-label="Live scoreboard">
        {tabTeams.map((team) => (
          <div className={`radar-tab-team ${team.side}`} key={team.key}>
            <div className="radar-tab-row radar-tab-head">
              <span className="radar-tab-state" aria-hidden="true" />
              <span className="radar-tab-name">{team.label}</span>
              <span>K</span>
              <span>D</span>
              <span>A</span>
              <span>ADR</span>
            </div>
            {team.rows.map((row) => (
              <div key={`${team.side}-${row.slot}`} className={`radar-tab-row${row.alive ? '' : ' is-dead'}`}>
                <span
                  className={`radar-tab-state ${row.alive ? 'is-alive' : 'is-down'}`}
                  title={row.alive ? 'Alive' : 'Eliminated'}
                  aria-label={row.alive ? 'Alive' : 'Eliminated'}
                >{row.alive ? '\u25CF' : '\u2620'}</span>
                <span className="radar-tab-name" title={`${row.name} \u00B7 ${row.role}`}>{row.name}</span>
                <b>{row.line.kills}</b>
                <b>{row.line.deaths}</b>
                <b>{row.line.assists}</b>
                <b className="radar-tab-adr">{row.adr}</b>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The radar's pure simulation surface, shared with the parity checks. A league
 * fixture, a live round and the scoreboard must resolve a round through the same
 * map, power model and winner, so the simulation is testable on its own.
 */
export const radarMapById = (id: RadarMapId): RadarMap => MAPS[id];
export { advanceRadar, createRadarRound };

