import { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { isSoundMuted, setSoundMuted, subscribeSoundMuted } from '../utils/sound';
import { mulberry32, type Rng, type SimRole } from '../matchEngine';
import { adrFromDamage, roundMvp } from '../services/matchStats';
import { agentPower, chanceFromPower } from '../utils/tacticalPower';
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
 * Stance applies +4% to its own lane (Aggressive aim, Defensive clutch/support)
 * and a further +3% when it counters the opposing stance.
 */
const adjustStance = (roster: RadarDuelist[], stance: RadarTactic, counters: boolean, coachTactical = 0): RadarDuelist[] => roster.map((player) => {
  const edge = counters ? 0.03 : 0;
  // +1.5% tactical effectiveness per equipped head-coach TACT point.
  const coachPct = clamp(Number(coachTactical) || 0, 0, 20) * 0.015;
  const aimPct = (stance === 'Aggressive' ? 0.04 : 0) + edge + coachPct;
  // Aggressive gives up 2% of the last-man clutch; Defensive buys 4% back.
  const cltPct = (stance === 'Defensive' ? 0.04 : stance === 'Aggressive' ? -0.02 : 0) + edge + coachPct;
  const snsPct = (stance === 'Defensive' ? 0.04 : 0) + edge + coachPct;
  const bump = (value: number, pct: number): number => Math.min(99, Math.round(value * (1 + pct)));
  return { ...player, aim: bump(player.aim, aimPct), clt: bump(player.clt, cltPct), sns: bump(player.sns, snsPct) };
});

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
    labels: [
      { x: 88, y: 33, text: 'T SPAWN', tone: 'spawn' },
      { x: 25, y: 69, text: 'CT SPAWN', tone: 'spawn' },
      // Bottom-right site, attacked from T Spawn through A Ramp / Palace.
      { x: 78, y: 71, text: 'A SITE', tone: 'site' },
      // Top site, attacked through B Apartments.
      { x: 46, y: 19, text: 'B SITE', tone: 'site' },
      { x: 52.5, y: 48, text: 'MID', tone: 'muted' },
      { x: 42.5, y: 36.5, text: 'WINDOW', tone: 'muted' },
      { x: 61.5, y: 38, text: 'CONNECTOR', tone: 'muted' },
      { x: 73, y: 63, text: 'A RAMP', tone: 'muted' },
      { x: 87.5, y: 50, text: 'PALACE', tone: 'muted', rotate: -90 },
      { x: 31, y: 61, text: 'B APARTMENTS', tone: 'muted' },
    ],
    spawns: { ct: p(11, 74), t: p(88, 36) },
    sites: { A: p(78, 74), B: p(46, 22) },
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
      { x: 48, y: 85, text: 'T SPAWN', tone: 'spawn' },
      { x: 50, y: 11, text: 'CT SPAWN', tone: 'spawn' },
      { x: 31, y: 27, text: 'A SITE', tone: 'site' },
      { x: 75, y: 41, text: 'B SITE', tone: 'site' },
      { x: 50, y: 50, text: 'MID', tone: 'muted' },
      { x: 62, y: 46, text: 'DONUT', tone: 'muted' },
      { x: 37, y: 28, text: 'A MAIN', tone: 'muted' },
      { x: 67, y: 50, text: 'B RAMP', tone: 'muted' },
      { x: 34, y: 44, text: 'CAVE', tone: 'muted' },
    ],
    spawns: { ct: p(50, 14), t: p(48, 88) },
    sites: { A: p(31, 25), B: p(75, 44) },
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
      { x: 82.5, y: 13, text: 'A SITE', tone: 'site' },
      { x: 15.5, y: 7, text: 'B SITE', tone: 'site' },
      { x: 45, y: 54, text: 'MID', tone: 'muted', rotate: -90 },
      { x: 83, y: 58, text: 'LONG A', tone: 'muted', rotate: -90 },
      { x: 62, y: 32, text: 'CATWALK', tone: 'muted' },
      { x: 18, y: 60, text: 'TUNNELS', tone: 'muted', rotate: -90 },
      { x: 50, y: 21, text: 'CT SPAWN', tone: 'spawn' },
      { x: 38, y: 95.5, text: 'T SPAWN', tone: 'spawn' },
    ],
    spawns: { ct: p(56, 18), t: p(38, 90) },
    sites: { A: p(78, 18), B: p(20, 12) },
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
      { x: 48, y: 87, text: 'T SPAWN', tone: 'spawn' },
      { x: 41, y: 19, text: 'CT SPAWN', tone: 'spawn' },
      { x: 74, y: 28, text: 'A SITE', tone: 'site' },
      { x: 31, y: 49, text: 'B SITE', tone: 'site' },
      { x: 51, y: 44, text: 'MID', tone: 'muted' },
      { x: 52, y: 57, text: 'CANAL', tone: 'muted' },
      { x: 61, y: 38, text: 'CONNECTOR', tone: 'muted' },
      { x: 69, y: 31, text: 'A MAIN', tone: 'muted' },
      { x: 37, y: 56, text: 'B MAIN', tone: 'muted' },
    ],
    spawns: { ct: p(41, 22), t: p(48, 91) },
    sites: { A: p(74, 25), B: p(31, 52) },
    ctRoutes: { A: ANUBIS_CT_A_ROUTE, B: ANUBIS_CT_B_ROUTE, mid: ANUBIS_CT_MID_ROUTE },
    tRoutes: { A: ANUBIS_T_A_ROUTE, B: ANUBIS_T_B_ROUTE, mid: ANUBIS_T_MID_ROUTE },
    holdAngles: { A: 160, B: 20, mid: 90 },
    nav: ANUBIS_NAV,
  },
};

type Agent = {
  id: string;
  side: Side;
  name: string;
  role: string;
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
};

type Marker = { id: string; x: number; y: number; side: Side; name: string };
type Ring = { id: string; x: number; y: number; at: number; side: Side };
type Weapon = 'AWP' | 'AK-47' | 'M4A1-S' | 'Desert Eagle' | 'USP-S' | 'Glock-18' | 'Knife';
type Tracer = { id: string; from: Point; to: Point; side: Side; type: 'front' | 'flank' | 'angle'; miss?: boolean; at: number; weapon?: Weapon };
type Kill = { id: string; killer: string; victim: string; killerSide: Side; victimSide: Side; weapon: Weapon; at: number; assist?: { name: string; side: Side } };
type TabStatLine = { kills: number; deaths: number; assists: number };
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

/**
 * Every duel reads all four player stats through the shared `agentPower` model
 * (AIM + RFL + SNS + CLT + OVR, AWPer long-angle edge, last-man CLT weight), so
 * the radar and the league fixtures can never rank two clubs differently.
 * Pre-match stance/coach bonuses were already folded into aim/sns/clt by
 * adjustStance before the round starts.
 */

/** SNS scales utility: a 40-SNS player leaves gaps, a 99-SNS player covers the choke. */
const utilityFactor = (sns: number): number => 0.82 + clamp(Number.isFinite(sns) ? sns : 60, 40, 99) / 99 * 0.34;

/** Support/lurker throw first; the entry only throws if nobody else can. */
const utilityPriority = (role: string): number => role === 'Lurker' ? 0 : role === 'IGL' ? 1 : role === 'Rifler' ? 2 : role === 'AWPer' ? 3 : 4;

/** The lurker/support carries the bomb; entry players take the first duel instead. */
const carrierPriority = (role: string): number => role === 'Lurker' ? 0 : role === 'Rifler' ? 1 : role === 'IGL' ? 2 : role === 'AWPer' ? 3 : 4;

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

const createAgent = (player: RadarDuelist, side: Side, map: RadarMap, index: number): Agent => {
  const lane = laneForRole(player.role, map.name, side);
  const rawPath = (side === 'ct' ? map.ctRoutes : map.tRoutes)[lane];
  const path = side === 'ct' ? ctHoldPath(rawPath) : rawPath;
  const start = path[0] ?? (side === 'ct' ? map.spawns.ct : map.spawns.t);
  const hold = path[path.length - 1] ?? (lane === 'B' ? map.sites.B : map.sites.A);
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
    side,
    name: player.name,
    role: player.role,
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
    ...padRoster(ours).map((player, index) => createAgent(player, ourSide, map, index)),
    ...padRoster(theirs).map((player, index) => createAgent(player, theirSide, map, index)),
  ].sort((first, second) => first.side === second.side ? first.id.localeCompare(second.id) : first.side === 'ct' ? -1 : 1);
  // Exactly one T carries the C4. A dead carrier hands it to the next survivor
  // in advanceRadar, so the plant can never be stranded on a corpse.
  const carrier = agents
    .filter((agent) => agent.side === 't')
    .sort((first, second) => carrierPriority(first.role) - carrierPriority(second.role) || first.id.localeCompare(second.id))[0];
  if (carrier) carrier.carrier = true;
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
): { name: string; side: Side } | undefined => {
  const mateOf = (ownerId: string | undefined): Agent | undefined => {
    if (!ownerId) return undefined;
    const owner = agents.find((agent) => agent.id === ownerId);
    return owner && owner.id !== winner.id && owner.side === winner.side ? owner : undefined;
  };
  const burn = fires.find((fire) => distance(fire, loser) <= fire.radius);
  const burned = mateOf(burn?.owner);
  if (burned) return { name: burned.name, side: burned.side };
  if (clock < loser.blindUntil) {
    const flashed = mateOf(loser.blindedBy);
    if (flashed) return { name: flashed.name, side: flashed.side };
  }
  return undefined;
};

const advanceRadar = (state: RadarState, map: RadarMap, ours: RadarDuelist[], theirs: RadarDuelist[], economy: RadarEconomy, tactic: RadarTactic, swapSides = false, elapsedMs = 250, rng: Rng = Math.random): RadarState => {
  const now = Date.now();
  if (state.respawnAt !== null) {
    if (now < state.respawnAt) return state;
    return createRadarRound(map, ours, theirs, swapSides, state.round);
  }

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
  let postPlant = state.postPlant;
  // C4 hand-off: if the carrier dies before the plant, the next surviving T
  // (support first) picks the bomb up instead of the round losing its objective.
  if (!c4 && !agents.some((agent) => agent.side === 't' && agent.alive && agent.carrier)) {
    const nextCarrier = agents
      .filter((agent) => agent.side === 't' && agent.alive)
      .sort((first, second) => carrierPriority(first.role) - carrierPriority(second.role) || first.id.localeCompare(second.id))[0];
    if (nextCarrier) {
      nextCarrier.carrier = true;
      // A survivor who already reached his hold must re-check the objective,
      // otherwise the bomb is inherited by a stationary player and never planted.
      nextCarrier.holding = false;
    }
  }
  let defuse = state.defuse;
  let event = state.event;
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
      if (agent.side === 't' && agent.carrier && !c4) {
        const site = nearestSite(map, agent);
        const sitePoint = map.sites[site];
        c4 = { x: sitePoint.x, y: sitePoint.y, site, at: now, plantedElapsed: roundElapsed, retakeFlashed: false };
        event = `C4 PLANTED at ${site} by ${agent.name} · 0:40 fuse · defenders rotating to retake.`;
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
    return { round: state.round, winner: roundWinner, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, postPlant, defuse, kills, fakeUsed, clutch, event, respawnAt: now + 1600 };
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
      return { round: state.round, winner: roundWinner, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, postPlant, defuse: null, kills, fakeUsed, clutch, event, respawnAt: now + 1600 };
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
          return { round: state.round, winner: roundWinner, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, postPlant, defuse: null, kills, fakeUsed, clutch, event, respawnAt: now + 1600 };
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

    const ready = (agent: Agent): boolean => agent.rechamberMs === 0 || now >= agent.nextShotAt;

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
        const ctRating = (ready(pair.ct) ? agentPower(pair.ct, liveCt === 1) : 0) + (pair.ct.holding ? 4 : 2) + antiEco;
        const tRating = ready(pair.t) ? agentPower(pair.t, liveT === 1) : 0;
        const ctChance = clamp(chanceFromPower(ctRating, tRating), 0.12, 0.88);
        const ctWins = rng() < ctChance;
        winner = ctWins ? pair.ct : pair.t;
        loser = ctWins ? pair.t : pair.ct;
        type = 'front';
        weapon = weaponFor(winner, type, rng);
        pair.ct.nextShotAt = now + pair.ct.rechamberMs;
        pair.t.nextShotAt = now + pair.t.rechamberMs;
        tracers.push({ id: `${now}-win-${winner.id}`, from: { x: winner.x, y: winner.y }, to: { x: loser.x, y: loser.y }, side: winner.side, type, weapon, at: now });
        tracers.push({ id: `${now}-miss-${loser.id}`, from: { x: loser.x, y: loser.y }, to: { x: winner.x, y: winner.y }, side: loser.side, type, miss: true, at: now });
      } else {
        const attacker = ctSees ? pair.ct : pair.t;
        if (!ready(attacker)) continue;
        const victim = ctSees ? pair.t : pair.ct;
        const behind = angleGap(victim.angle, angleTo(victim, attacker)) > 100;
        // Even a one-way peek is a stat check: AIM/RFL/SNS/CLT decide whether
        // the off-angle shot lands, with CLT carrying the last-man retake.
        const attackerEdge = clamp(0.62 + (agentPower(attacker) - agentPower(victim)) / 90, 0.5, 0.94);
        const attackerWins = rng() < attackerEdge;
        winner = attackerWins ? attacker : victim;
        loser = attackerWins ? victim : attacker;
        type = behind ? 'flank' : 'angle';
        weapon = weaponFor(winner, type, rng);
        attacker.nextShotAt = now + attacker.rechamberMs;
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
        weapon,
        at: now,
        assist,
      }, ...kills];

      if (type === 'front') {
        event = pair.ct.holding || pair.t.holding
          ? `${winner.name} wins the angle hold against ${loser.name}${winner.role === 'AWPer' ? ' with the AWP' : ''}.`
          : `${winner.name} wins the head-on duel against ${loser.name}.`;
      }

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

  return { round: state.round, winner: roundWinner, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, postPlant, defuse, kills, fakeUsed, clutch, event, respawnAt };
};

export function TacticalRadar({ mapId, ours, theirs, opponentName, round, paused, speed, broadcast, economy, tactic, opponentTactic = 'Balanced', coachTactical = 0, swapSides = false, seed, onRoundEnd }: {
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
  /** Equipped head coach TACT: +1.5% tactical effectiveness per point. */
  coachTactical?: number;
  swapSides?: boolean;
  /** Shared deterministic match seed: both clients replay the same radar beats. */
  seed?: number;
  /** Fires exactly once when this radar round resolves (elimination, defuse or C4). */
  onRoundEnd?: (result: RadarRoundResult) => void;
}) {
  const map = MAPS[mapId];
  const foeStance = opponentTactic;
  const ourCounter = stanceBeats(tactic, foeStance);
  const theirCounter = stanceBeats(foeStance, tactic);
  const ourRoster = useMemo(() => adjustStance(ours, tactic, ourCounter, coachTactical), [ours, tactic, ourCounter, coachTactical]);
  const theirRoster = useMemo(() => adjustStance(theirs, foeStance, theirCounter), [theirs, foeStance, theirCounter]);
  const rosterKey = `${ourRoster.map((player) => player.name).join('|')}::${theirRoster.map((player) => player.name).join('|')}::${swapSides ? 'swap' : 'normal'}::${tactic}::${foeStance}::${coachTactical}`;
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
  const initial = useRef<RadarState | null>(null);
  if (!initial.current) initial.current = createRadarRound(map, ourRoster, theirRoster, swapSides, round);
  const [state, setState] = useState<RadarState>(() => initial.current as RadarState);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const fresh = createRadarRound(MAPS[mapId], rosterRef.current.ours, rosterRef.current.theirs, swapSides, round);
    stateRef.current = fresh;
    setState(fresh);
  }, [mapId, rosterKey, swapSides, round]);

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
      const next = advanceRadar(stateRef.current, MAPS[mapId], rosterRef.current.ours, rosterRef.current.theirs, economyRef.current, tacticRef.current, swapSides, gameStep, rngRef.current);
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
  // something actually happens on the map.
  const tabStatsRef = useRef<Map<string, TabStatLine>>(new Map());
  const seenKillsRef = useRef<Set<string>>(new Set());
  const lastRoundRef = useRef(round);
  useEffect(() => {
    // A new map restarts at round 1; a roster update mid-match keeps the totals.
    if (round < lastRoundRef.current) {
      tabStatsRef.current = new Map();
      seenKillsRef.current = new Set();
    }
    lastRoundRef.current = round;
  }, [round]);
  useEffect(() => {
    const lines = tabStatsRef.current;
    const bump = (side: Side, name: string, metric: keyof TabStatLine): void => {
      const key = `${side}:${name}`;
      const line = lines.get(key) ?? { kills: 0, deaths: 0, assists: 0 };
      line[metric] += 1;
      lines.set(key, line);
    };
    state.kills.forEach((kill) => {
      if (seenKillsRef.current.has(kill.id)) return;
      seenKillsRef.current.add(kill.id);
      bump(kill.killerSide, kill.killer, 'kills');
      bump(kill.victimSide, kill.victim, 'deaths');
      if (kill.assist) bump(kill.assist.side, kill.assist.name, 'assists');
    });
  }, [state.kills]);

  // The scoreboard is driven by the radar, never by a separate match timer.
  const settledRound = useRef<number | null>(null);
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
      winningAgents.map((agent) => ({ name: agent.name, role: agent.role as SimRole, skill: agentPower(agent) })),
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
  }, [state.event, paused]);

  // ADR divides the damage the radar itself recorded (100 per kill, 40 per
  // utility assist) by the rounds completed so far.
  const roundsPlayed = Math.max(1, round - 1);
  const boardSide: Side = swapSides ? 't' : 'ct';
  const aliveBySide = new Map(state.agents.map((agent) => [`${agent.side}:${agent.name}`, agent.alive]));
  const tabRows = (roster: RadarDuelist[], side: Side): Array<{ name: string; role: string; alive: boolean; line: TabStatLine; adr: number }> =>
    padRoster(roster).map((player) => {
      const line = tabStatsRef.current.get(`${side}:${player.name}`) ?? { kills: 0, deaths: 0, assists: 0 };
      return {
        name: player.name,
        role: player.role,
        alive: aliveBySide.get(`${side}:${player.name}`) ?? true,
        line,
        adr: adrFromDamage(line.kills, line.assists, roundsPlayed),
      };
    });
  const tabTeams = [
    { key: 'us', label: 'YOUR FIVE', side: boardSide, rows: tabRows(ourRoster, boardSide) },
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
              <div key={`${team.side}-${row.name}`} className={`radar-tab-row${row.alive ? '' : ' is-dead'}`}>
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

