/**
 * Pure tactical radar simulation core.
 *
 * No React, DOM, timers, storage or sound live here: every step takes its
 * inputs (map, rosters, economy, tactic, power context, RNG and clock) and
 * returns the next state. The live radar and a headless run share this one
 * `advanceRadar` step, so both resolve the same round identically.
 */
import { mulberry32, type Rng } from './matchEngine';
import {
  ARMOR_PRICE,
  BOMB_PLANT_BONUS,
  BOMB_WIN_REWARD,
  HEADSHOT_CHANCE,
  HEADSHOT_MULTIPLIER,
  LOSS_REWARDS,
  MAX_MONEY,
  START_MONEY,
  WEAPONS,
  WIN_REWARD,
  weaponDamage,
  weaponFireRate,
  weaponKillReward,
  type WeaponId,
} from './radarWeapons';
import { isWalkable } from './data/radarFloor';
import {
  chanceFromPower,
  chemistryPower,
  coachPower,
  DUEL_POWER_SCALE,
  slotPower,
  stanceWinEdge,
} from './utils/tacticalPower';
import {
  DUST2_CT_A,
  DUST2_CT_B,
  DUST2_CT_MID,
  DUST2_T_LONG,
  DUST2_T_MID,
  DUST2_T_TUNNELS,
} from './data/dust2Nav';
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
} from './data/radarNav';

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
export type RadarHudGrenade = 'Flash' | 'Smoke' | 'HE';
/** Display-only side HUD values. Never read by any simulation or duel branch. */
export type RadarHudLoadout = {
  money: number;
  weapon: Weapon;
  armor: boolean;
  helmet: boolean;
  grenades: RadarHudGrenade[];
};
const radarHudTier = (label: string): 'Pistol' | 'Eco' | 'Force Buy' | 'Full Buy' => {
  const text = String(label || '').toLowerCase();
  if (text.includes('pistol')) return 'Pistol';
  if (text.includes('eco')) return 'Eco';
  if (text.includes('force')) return 'Force Buy';
  return 'Full Buy';
};
/** Pure, deterministic HUD loadout from side, role and the round economy label. */
export const radarHudLoadout = (side: Side, role: string, economyLabel: string, index: number): RadarHudLoadout => {
  const tier = radarHudTier(economyLabel);
  const slot = Math.max(0, Math.floor(Number(index) || 0)) % 5;
  const pistol = tier === 'Pistol' || tier === 'Eco';
  const awp = !pistol && role === 'AWPer';
  const weapon: Weapon = pistol
    ? (side === 't' ? 'Glock-18' : 'USP-S')
    : awp ? 'AWP' : (side === 't' ? 'AK-47' : 'M4A1-S');
  const money = tier === 'Pistol' ? 800
    : tier === 'Eco' ? 150 + slot * 150
      : tier === 'Force Buy' ? 1600 + slot * 180
        : 3050 + slot * 150;
  const armor = !pistol;
  const helmet = tier === 'Full Buy';
  const support = role === 'IGL' || role === 'Lurker' || role === 'Support';
  const grenades: RadarHudGrenade[] = tier === 'Full Buy'
    ? (support ? ['Flash', 'Smoke'] : role === 'Rifler' ? ['HE'] : ['Flash'])
    : tier === 'Force Buy' && support ? ['Flash'] : [];
  return { money, weapon, armor, helmet, grenades };
};

/** The four T-side calls chosen from match memory, coach TACT and IGL SNS. */
export type RadarExecuteTactic = 'Default & Probe' | 'Fake Execute' | 'Split Attack' | 'Fast Execute';
export type RadarExecuteRole = 'entry' | 'support' | 'igl' | 'lurker' | 'awp';
export type RadarMemoryEntry = {
  round: number;
  site: 'A' | 'B';
  tactic: RadarExecuteTactic;
  won: boolean;
};
/** Match Memory: the T side remembers its last two executes and site history. */
export type RadarMatchMemory = {
  recent: RadarMemoryEntry[];
  failStreak: { A: number; B: number };
  attempts: { A: number; B: number };
};
/** CT adaptation to the enemy's habits. */
export type RadarCtAdaptation = {
  pressure: { A: number; B: number };
  stackedSite: 'A' | 'B' | null;
  infoPush: boolean;
};
/**
 * CS2 match economy carried from round to round: every player's wallet (keyed
 * by stable team slot) and each team's current loss streak. `settled` lists the
 * rounds whose money has already been paid out, so a restored state can never
 * pay a round twice.
 */
export type RadarWallet = {
  money: Record<string, number>;
  lossStreak: { us: number; them: number };
  settled: number[];
  /** Weapon and armor carried out of the last round by each survivor. */
  equipment: Record<string, { weaponId: WeaponId; armor: boolean }>;
};

export type RadarRoundOptions = {
  memory?: RadarMatchMemory;
  ctAdaptation?: RadarCtAdaptation;
  coachTactical?: number;
  /** Display-only economy source for the side HUD loadouts. */
  economy?: RadarEconomy;
  /** Wallet and loss streaks carried from the previous settled round. */
  wallet?: RadarWallet;
};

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
  /** Optional per-side values (league replay). When omitted both sides use ours. */
  opponentChemistry?: number;
  opponentCoachTactical?: number;
};

export type RadarMapId = 'Mirage' | 'Ancient' | 'Dust2' | 'Anubis';

type Point = { x: number; y: number };
type Lane = 'A' | 'B' | 'mid';
type Side = 'ct' | 't';
type PostPlantRole = 'POST_PLANT_DEFEND';
type PostPlantWatch = 'bomb' | 'ct-entry' | 'flank-entry';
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
  /** Display-only HUD values: HP, money, weapon, armor and grenades. */
  hp: number;
  money: number;
  weapon: Weapon;
  /** Weapon table id of the gun this agent currently holds. */
  weaponId: WeaponId;
  armor: boolean;
  helmet: boolean;
  grenades: RadarHudGrenade[];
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
  /** Damage this round dealt to this agent, keyed by the shooter's agent id. */
  damageBy: Record<string, number>;
  utilityThrown: boolean;
  /** The T carrying the bomb; only this agent can plant. */
  carrier: boolean;
  /** Bomb site this agent's lane attacks (T) or anchors (CT). */
  site: 'A' | 'B';
  /** True while the carrier waits at the standoff for the site to be opened. */
  staged: boolean;
  /** The point just short of the site where the carrier waits for the entry. */
  stageHold: Point;
  /** T-side Execute Group role, set at round creation. */
  execRole?: RadarExecuteRole;
  /** CT: shares a crossfire angle with another defender on the same site. */
  crossfire?: boolean;
  /** CT: early info push on the mid lane. */
  ctInfoPush?: boolean;
  /** Game clock while the AWPer retreats after a shot or a close enemy. */
  awpRetreatUntil?: number;
  /** Trade-kill window: target killer id and the game clock it ends. */
  tradeFor?: string;
  tradeUntil?: number;
  /** CT: deep-check delay before a rotate ends. */
  ctCheckUntil?: number;
  ctCheckTo?: 'A' | 'B' | null;
  /** Game clock while an agent waits for a smoke to clear on its path. */
  smokeWaitUntil?: number;
  /** Smoke id the agent already waited out. */
  smokeWaitedId?: string;
  /** Global post-plant override: every alive T becomes a site defender. */
  postPlantRole: PostPlantRole | null;
  /** Which sightline this post-plant defender owns (bomb / CT entry / flank). */
  postPlantWatch: PostPlantWatch | null;
  /** Open choke or bomb point the defender faces; this is never a wall. */
  postPlantFocus: Point | null;
  /** Floor-verified crossfire spot assigned after the plant. */
  postPlantSpot: Point | null;
  /** True while a CT is defusing and this T has left cover to shoot. */
  postPlantReacting: boolean;
  /** Next game-clock time this agent re-decides (250-500 ms cadence). */
  thinkAt: number;
  thinkEvery: number;
  /** Time spent with zero speed while still trying to move. */
  stuckMs: number;
  /** Fixed anchor for the small back-and-forth jiggle peek on a hold. */
  holdAnchor: Point | null;
  /** True after a molotov pushed this agent off its post-plant route. */
  retreatPending: boolean;
  /** Post-plant guard point a CT returns to after a molotov retreat. */
  retakeSpot: Point | null;
};

type Marker = { id: string; x: number; y: number; side: Side; name: string };
type Ring = { id: string; x: number; y: number; at: number; side: Side };
type Weapon = 'AWP' | 'AK-47' | 'M4A1-S' | 'Galil AR' | 'FAMAS' | 'MAC-10' | 'MP9' | 'Desert Eagle' | 'USP-S' | 'Glock-18' | 'Knife';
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
  /** True when the killing shot was a headshot (2.5x damage). */
  headshot?: boolean;
  /** The teammate whose flash/molly set up this kill, read from the round state. */
  assist?: { name: string; side: Side; slot?: string };
  /** True when the kill was an entry trade inside the bonus window. */
  trade?: boolean;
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
  /** T-side call for this round: tactic and execute site. */
  executeTactic: RadarExecuteTactic;
  executeSite: 'A' | 'B';
  /** Game clock when the Execute Group started its dive; null while gathering. */
  executeStartedAt: number | null;
  /** CS2 wallet and loss streaks carried across rounds. */
  wallet: RadarWallet;
  /** Match Memory carried across rounds (JSON-safe, deterministic). */
  memory: RadarMatchMemory;
  /** CT adaptation carried across rounds (JSON-safe, deterministic). */
  ctAdaptation: RadarCtAdaptation;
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
/** Agents re-decide on a 250-500 ms cadence aligned to the fixed 250 ms tick. */
const THINK_INTERVAL_MS = 250;
/** A blocked mover may not stay at zero speed for more than 0.2 s. */
const STUCK_LIMIT_MS = 200;
/** Small jiggle peek distance while holding an angle. */
const JIGGLE_AMPLITUDE = 0.32;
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
const carrierPriority = (role: string): number => role === 'Support' || role === 'Rifler' ? 0
  : role === 'IGL' ? 1
    : role === 'Entry' ? 2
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
/**
 * CS2 buy phase with team economy.
 *
 * 1. Carry-over: a survivor keeps the gun and armor he finished the last round
 *    with, free of charge. Only a pistol, SMG or cheap rifle is upgraded when
 *    the wallet now reaches a main rifle (or the AWPer reaches the AWP).
 * 2. Team buy vs eco: a team fields a full buy only when at least 3 of its 5
 *    can hold a main rifle plus armor. Otherwise the whole team saves; only a
 *    player sitting on a big surplus ($4750+) may gamble on a Deagle.
 * 3. Weapon drop: in a full buy, a teammate still on a pistol receives a rifle
 *    paid for by the richest teammate who can spare it.
 * Round 1 and 13 (pistol rounds) keep the $800 and only the starting pistol.
 */
const isMainWeapon = (id: WeaponId | undefined): boolean => id === 'ak47' || id === 'm4a1s' || id === 'awp';

const radarBuyWeapons = (agents: Agent[], round: number, options: RadarRoundOptions, ourSide: Side): void => {
  const wallet = options.wallet;
  const pistolRound = round === 1 || round === 13;
  const equipment = pistolRound ? {} : (wallet?.equipment ?? {});
  agents.forEach((agent) => {
    const slot = agent.slotId ?? agent.id;
    const money = pistolRound ? START_MONEY : (wallet?.money?.[slot] ?? START_MONEY);
    const carried = equipment[slot];
    agent.money = money;
    agent.weaponId = carried?.weaponId ?? (agent.side === 't' ? 'glock' : 'usp');
    agent.weapon = WEAPONS[agent.weaponId].name as Weapon;
    agent.armor = Boolean(carried?.armor);
    agent.helmet = false;
    agent.grenades = [];
  });
  if (pistolRound) return;

  (['us', 'them'] as const).forEach((teamKey) => {
    const team = agents.filter((agent) => ((agent.slotId ?? '').split('#')[0] === 'them' ? 'them' : 'us') === teamKey);
    if (!team.length) return;
    const side = team[0].side;
    const rifleId: WeaponId = side === 't' ? 'ak47' : 'm4a1s';
    const cheapId: WeaponId = side === 't' ? 'galil' : 'famas';
    const rifleCost = WEAPONS[rifleId].price;
    const cheapCost = WEAPONS[cheapId].price;
    // How many of the five can hold a main rifle (plus armor when they lack it).
    const canField = team.filter((agent) => {
      if (isMainWeapon(agent.weaponId)) return true;
      const armorCost = agent.armor ? 0 : ARMOR_PRICE;
      return agent.money >= rifleCost + armorCost;
    }).length;
    const fullBuy = canField >= 3;

    if (!fullBuy) {
      // ECO: save the money; only a rich player gambles on a Deagle.
      team.forEach((agent) => {
        if ((agent.weaponId === 'glock' || agent.weaponId === 'usp') && agent.money >= 4750) {
          agent.money -= WEAPONS.deagle.price;
          agent.weaponId = 'deagle';
          agent.weapon = WEAPONS.deagle.name as Weapon;
        }
      });
    } else {
      team.forEach((agent) => {
        if (isMainWeapon(agent.weaponId)) {
          // Carry-over: the survivor keeps his gun; only missing armor is bought.
          if (!agent.armor && agent.money >= ARMOR_PRICE) {
            agent.armor = true;
            agent.money -= ARMOR_PRICE;
          }
          return;
        }
        if (agent.role === 'AWPer' && agent.money >= WEAPONS.awp.price) {
          agent.money -= WEAPONS.awp.price;
          agent.weaponId = 'awp';
          agent.weapon = WEAPONS.awp.name as Weapon;
          if (!agent.armor && agent.money >= ARMOR_PRICE) {
            agent.armor = true;
            agent.money -= ARMOR_PRICE;
          }
          return;
        }
        const armorCost = agent.armor ? 0 : ARMOR_PRICE;
        if (agent.money - armorCost >= rifleCost) {
          if (armorCost) { agent.armor = true; agent.money -= armorCost; }
          agent.money -= rifleCost;
          agent.weaponId = rifleId;
          agent.weapon = WEAPONS[rifleId].name as Weapon;
        } else if (agent.money - armorCost >= cheapCost) {
          if (armorCost) { agent.armor = true; agent.money -= armorCost; }
          agent.money -= cheapCost;
          agent.weaponId = cheapId;
          agent.weapon = WEAPONS[cheapId].name as Weapon;
        } else if (agent.money >= 1800 && agent.money - armorCost >= WEAPONS.deagle.price) {
          if (armorCost) { agent.armor = true; agent.money -= armorCost; }
          agent.money -= WEAPONS.deagle.price;
          agent.weaponId = 'deagle';
          agent.weapon = WEAPONS.deagle.name as Weapon;
        }
      });
      // Weapon drop: a teammate still on a pistol gets a gun from the richest teammate.
      const needsGun = team.filter((agent) => agent.weaponId === 'glock' || agent.weaponId === 'usp');
      needsGun.forEach((receiver) => {
        const donors = team
          .filter((agent) => agent !== receiver)
          .sort((first, second) => second.money - first.money);
        const donor = donors.find((agent) => agent.money >= rifleCost) ?? donors.find((agent) => agent.money >= cheapCost);
        if (!donor) return;
        const giftId: WeaponId = donor.money >= rifleCost ? rifleId : cheapId;
        donor.money -= WEAPONS[giftId].price;
        receiver.weaponId = giftId;
        receiver.weapon = WEAPONS[giftId].name as Weapon;
      });
    }

    team.forEach((agent) => {
      const label = agent.side === ourSide ? (options.economy?.ours ?? 'Full Buy') : (options.economy?.theirs ?? 'Full Buy');
      const tier = radarHudTier(label);
      const support = agent.role === 'IGL' || agent.role === 'Lurker' || agent.role === 'Support';
      agent.grenades = tier === 'Full Buy' && fullBuy
        ? (support ? ['Flash', 'Smoke'] : agent.role === 'Rifler' ? ['HE'] : ['Flash'])
        : [];
      agent.helmet = false;
      agent.money = Math.max(0, Math.round(agent.money));
    });
  });
};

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
const ctHoldPath = (route: Point[], back: number = CT_HOLD_BACK): Point[] => {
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
    hp: 100,
    money: 800,
    weapon: side === 't' ? 'Glock-18' : 'USP-S',
    weaponId: side === 't' ? 'glock' : 'usp',
    armor: false,
    helmet: false,
    grenades: [],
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
    damageBy: {},
    utilityThrown: false,
    carrier: false,
    execRole: undefined,
    crossfire: false,
    ctInfoPush: false,
    awpRetreatUntil: 0,
    tradeFor: '',
    tradeUntil: 0,
    ctCheckUntil: 0,
    ctCheckTo: null,
    smokeWaitUntil: 0,
    smokeWaitedId: '',
    postPlantRole: null,
    postPlantWatch: null,
    postPlantFocus: null,
    postPlantSpot: null,
    postPlantReacting: false,
    thinkAt: 0,
    thinkEvery: THINK_INTERVAL_MS + (index % 2) * THINK_INTERVAL_MS,
    stuckMs: 0,
    holdAnchor: null,
    retreatPending: false,
    retakeSpot: null,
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

const EXECUTE_STAGING = 12;
const EXECUTE_GATHER_RADIUS = 7;
const EXECUTE_MAX_WAIT_MS = 5000;
const EXECUTE_FAST_WAIT_MS = 2000;
const EXECUTE_DIVE_DELAY_MS = 500;
const EXECUTE_FOLLOW_DELAY_MS = 1500;
const EXECUTE_GROUP_DELAY_MS = 2200;
const TRADE_BONUS = 1.35;
const TRADE_WINDOW_MS = 3000;
const AWP_RETREAT_MS = 1500;
const AWP_CLOSE_RANGE = 10;
const CT_CHECK_MS = 3000;

const EXECUTE_TACTICS: RadarExecuteTactic[] = ['Default & Probe', 'Fake Execute', 'Split Attack', 'Fast Execute'];

const emptyMemory = (): RadarMatchMemory => ({
  recent: [],
  failStreak: { A: 0, B: 0 },
  attempts: { A: 0, B: 0 },
});

const emptyCtAdaptation = (): RadarCtAdaptation => ({
  pressure: { A: 0, B: 0 },
  stackedSite: null,
  infoPush: false,
});

const cloneMemory = (memory?: RadarMatchMemory): RadarMatchMemory => (memory
  ? {
    recent: Array.isArray(memory.recent) ? memory.recent.map((entry) => ({ ...entry })) : [],
    failStreak: { A: memory.failStreak?.A ?? 0, B: memory.failStreak?.B ?? 0 },
    attempts: { A: memory.attempts?.A ?? 0, B: memory.attempts?.B ?? 0 },
  }
  : emptyMemory());

const cloneCtAdaptation = (adaptation?: RadarCtAdaptation): RadarCtAdaptation => (adaptation
  ? {
    pressure: { A: adaptation.pressure?.A ?? 0, B: adaptation.pressure?.B ?? 0 },
    stackedSite: adaptation.stackedSite ?? null,
    infoPush: Boolean(adaptation.infoPush),
  }
  : emptyCtAdaptation());

/** Two failed executes in a row on one site: the next round hits the other site. */
const chooseExecuteSite = (memory: RadarMatchMemory, defaultSite: 'A' | 'B'): 'A' | 'B' => {
  const other = (site: 'A' | 'B'): 'A' | 'B' => (site === 'A' ? 'B' : 'A');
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

/**
 * The T-side call: coach TACT and IGL SNS unlock the four tactics, and a site
 * that just failed twice always changes the call.
 */
const chooseExecuteTactic = (
  memory: RadarMatchMemory,
  coachTactical: number,
  iglSns: number,
  round: number,
  site: 'A' | 'B',
): RadarExecuteTactic => {
  const rating = clamp(((Number.isFinite(coachTactical) ? coachTactical : 0) * 2 + (Number.isFinite(iglSns) ? iglSns : 60)) / 3, 0, 100);
  const pool: RadarExecuteTactic[] = rating >= 75
    ? ['Default & Probe', 'Fake Execute', 'Split Attack', 'Fast Execute']
    : rating >= 55
      ? ['Default & Probe', 'Fast Execute', 'Split Attack']
      : ['Default & Probe', 'Fast Execute'];
  const last = memory.recent[memory.recent.length - 1];
  const shift = Math.abs(round + (site === 'A' ? 0 : 2) + memory.failStreak[site] + Math.round(rating / 25));
  let tactic = pool[shift % pool.length];
  if (last && !last.won && memory.failStreak[last.site] >= 2) {
    const index = pool.indexOf(last.tactic);
    const next = pool[(Math.max(index, 0) + 1) % pool.length];
    tactic = next === last.tactic ? pool[(pool.indexOf(next) + 1) % pool.length] : next;
  }
  return tactic;
};

/** Update Match Memory and CT adaptation when a round settles. */
const recordRoundOutcome = (state: RadarState, roundWinner: Side): RadarState => {
  const memory = cloneMemory(state.memory);
  const ctAdaptation = cloneCtAdaptation(state.ctAdaptation);
  const site = state.executeSite;
  const other: 'A' | 'B' = site === 'A' ? 'B' : 'A';
  const tWon = roundWinner === 't';
  memory.recent = [
    ...memory.recent,
    { round: state.round, site, tactic: state.executeTactic, won: tWon },
  ].slice(-2);
  memory.attempts[site] += 1;
  if (tWon) memory.failStreak[site] = 0;
  else memory.failStreak[site] += 1;
  ctAdaptation.pressure[site] += 1;
  if (ctAdaptation.pressure[site] >= 2) ctAdaptation.stackedSite = site;
  const recent = memory.recent;
  const repeated = recent.length >= 2 && recent[0].site === recent[1].site;
  if (repeated && ctAdaptation.pressure[site] >= 2) ctAdaptation.stackedSite = site;
  const advancedCalls = recent.some((entry) => entry.tactic === 'Fake Execute' || entry.tactic === 'Split Attack');
  const totalAttempts = memory.attempts.A + memory.attempts.B;
  ctAdaptation.infoPush = ctAdaptation.infoPush || advancedCalls || totalAttempts >= 3 || ctAdaptation.pressure[other] >= 1;
  return { ...state, memory, ctAdaptation, wallet: settleRoundWallet(state, roundWinner) };
};

/**
 * CS2 round money: every killer earns their weapon's kill reward, the winning
 * team gets the round bonus (+ the bomb bonus when the C4 decided it), the
 * losing team gets the loss bonus that grows with their losing streak, and a
 * losing T side that still planted the bomb keeps +$800. The wallet is capped
 * at $16,000 and each round is paid exactly once.
 */
const settleRoundWallet = (state: RadarState, roundWinner: Side): RadarWallet => {
  const previous = state.wallet ?? { money: {}, lossStreak: { us: 0, them: 0 }, settled: [], equipment: {} };
  if (previous.settled.includes(state.round)) return previous;
  const teamOf = (agent: Agent): 'us' | 'them' => ((agent.slotId ?? '').split('#')[0] === 'them' ? 'them' : 'us');
  const winnerAgent = state.agents.find((agent) => agent.side === roundWinner);
  const winnerTeam = winnerAgent ? teamOf(winnerAgent) : 'us';
  const loserTeam: 'us' | 'them' = winnerTeam === 'us' ? 'them' : 'us';
  const lossStreak = { ...previous.lossStreak };
  lossStreak[loserTeam] = Math.min(5, (lossStreak[loserTeam] ?? 0) + 1);
  lossStreak[winnerTeam] = 0;
  const lossReward = LOSS_REWARDS[Math.min(LOSS_REWARDS.length - 1, lossStreak[loserTeam] - 1)];
  const bombPlanted = Boolean(state.c4 || state.postPlant || state.bombDrop || state.defuse);
  const winReward = bombPlanted ? BOMB_WIN_REWARD : WIN_REWARD;
  const killBonus: Record<string, number> = {};
  state.kills.forEach((kill) => {
    if (!kill.killerSlot) return;
    killBonus[kill.killerSlot] = (killBonus[kill.killerSlot] ?? 0) + weaponKillReward(kill.weapon);
  });
  const money: Record<string, number> = { ...previous.money };
  state.agents.forEach((agent) => {
    const slot = agent.slotId ?? agent.id;
    const team = teamOf(agent);
    let next = Number.isFinite(agent.money) ? agent.money : 0;
    next += killBonus[slot] ?? 0;
    if (team === winnerTeam) next += winReward;
    else {
      next += lossReward;
      if (agent.side === 't' && bombPlanted) next += BOMB_PLANT_BONUS;
    }
    money[slot] = Math.max(0, Math.min(MAX_MONEY, Math.round(next)));
  });
  // Carry-over: only the agents still alive keep their gun and armor next round.
  const equipment: RadarWallet['equipment'] = {};
  state.agents.forEach((agent) => {
    if (!agent.alive) return;
    equipment[agent.slotId ?? agent.id] = { weaponId: agent.weaponId, armor: agent.armor };
  });
  return { money, lossStreak, settled: [...previous.settled, state.round], equipment };
};

const stagePathFor = (map: RadarMap, site: 'A' | 'B'): Point[] => {
  const route = map.tRoutes[site];
  const sitePoint = map.sites[site];
  const entry = backAlongRoute(route, EXECUTE_STAGING);
  const lead = route.filter((point) => distance(point, sitePoint) > EXECUTE_STAGING);
  const points = [...(lead.length ? lead : [route[0] ?? map.spawns.t]), entry]
    .filter((point, index, all) => index === 0 || distance(point, all[index - 1]) > 0.25);
  return points.length >= 2 ? points : [route[0] ?? map.spawns.t, entry];
};

const assignAgentPath = (agent: Agent, map: RadarMap, side: Side, lane: Lane, path?: Point[]): void => {
  agent.lane = lane;
  const route = (side === 'ct' ? map.ctRoutes : map.tRoutes)[lane];
  const rawPath = path ?? (side === 'ct' ? ctHoldPath(route) : route);
  // Copy the points so two agents never share waypoint objects or contain themselves.
  agent.path = rawPath.map((point) => ({ x: point.x, y: point.y }));
  const start = agent.path[0] ?? (side === 'ct' ? map.spawns.ct : map.spawns.t);
  const hold = agent.path[agent.path.length - 1] ?? (lane === 'B' ? map.sites.B : map.sites.A);
  agent.x = start.x;
  agent.y = start.y;
  agent.waypoint = 1;
  agent.site = nearestSite(map, hold);
  agent.holding = false;
  agent.moving = true;
  const approach = map.tRoutes[lane];
  const choke = approach[approach.length - 2] ?? approach[approach.length - 1] ?? hold;
  agent.baseAngle = side === 'ct' ? angleTo(hold, choke) : angleTo(start, hold);
  agent.angle = agent.baseAngle;
  agent.stageHold = backAlongRoute(agent.path, CARRIER_STANDOFF);
};

const rotateCt = (agent: Agent, site: 'A' | 'B', map: RadarMap): void => {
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

const executeGroupSite = (agents: Agent[], map: RadarMap): 'A' | 'B' => {
  const entry = agents.find((agent) => agent.side === 't' && agent.alive && agent.execRole === 'entry')
    ?? agents.find((agent) => agent.side === 't' && agent.alive && (agent.execRole === 'support' || agent.execRole === 'igl'));
  if (entry) {
    const goal = entry.path[entry.path.length - 1] ?? entry;
    return nearestSite(map, goal);
  }
  return executeSiteFor(agents, map);
};

const createRadarRound = (map: RadarMap, ours: RadarDuelist[], theirs: RadarDuelist[], swapSides: boolean, round: number, options: RadarRoundOptions = {}): RadarState => {
  const ourSide: Side = swapSides ? 't' : 'ct';
  const theirSide: Side = swapSides ? 'ct' : 't';
  const memory = cloneMemory(options.memory);
  const ctAdaptation = cloneCtAdaptation(options.ctAdaptation);
  // Stable CT-first ordering keeps both managers' seeded RNG consumption and
  // event order identical even when one client is the home or away side.
  const agents = [
    ...padRoster(ours).map((player, index) => createAgent(player, ourSide, map, index, slotKey('us', index))),
    ...padRoster(theirs).map((player, index) => createAgent(player, theirSide, map, index, slotKey('them', index))),
  ].sort((first, second) => first.side === second.side ? first.id.localeCompare(second.id) : first.side === 'ct' ? -1 : 1);
  // CS2 buy phase: armor first, then the best weapon the wallet allows.
  radarBuyWeapons(agents, round, options, ourSide);

  // ---- T-side Execute Group: ENTRY + SUPPORT + IGL hit one site together ----
  const tAgents = agents.filter((agent) => agent.side === 't');
  const defaultSite = executeSiteFor(agents, map);
  const executeSite = chooseExecuteSite(memory, defaultSite);
  const iglAgent = tAgents.find((agent) => agent.role === 'IGL');
  const executeTactic = chooseExecuteTactic(memory, options.coachTactical ?? 0, iglAgent?.sns ?? 60, round, executeSite);
  const otherSite: 'A' | 'B' = executeSite === 'A' ? 'B' : 'A';
  const roleOf = (agent: Agent): RadarExecuteRole => {
    if (agent.role === 'Entry') return 'entry';
    if (agent.role === 'AWPer') return 'awp';
    if (agent.role === 'Lurker') return 'lurker';
    if (agent.role === 'IGL') return 'igl';
    return 'support';
  };
  let entryUsed = false;
  tAgents.forEach((agent) => {
    let role = roleOf(agent);
    if (role !== 'entry' && role !== 'awp' && role !== 'lurker' && !entryUsed) {
      role = 'entry';
      entryUsed = true;
    }
    if (role === 'entry') entryUsed = true;
    agent.execRole = role;
    if (role === 'lurker') {
      // LURKER sneaks down the opposite flank, silent.
      assignAgentPath(agent, map, 't', otherSite);
      agent.silent = true;
      agent.site = otherSite;
    } else if (role === 'awp') {
      // AWPER watches mid.
      assignAgentPath(agent, map, 't', 'mid');
      agent.silent = false;
    } else {
      // ENTRY, SUPPORT and IGL gather at the site entrance.
      const stage = stagePathFor(map, executeSite);
      assignAgentPath(agent, map, 't', executeSite, stage);
      if (role === 'support' && executeTactic === 'Split Attack') {
        const midRoute = map.tRoutes.mid;
        const midEnd = midRoute[midRoute.length - 1] ?? map.spawns.t;
        const entryPoint = stage[stage.length - 1];
        const cut = navRoute(map, midEnd, entryPoint);
        if (cut && cut.length > 1) {
          const splitPath = [...midRoute.slice(0, Math.max(1, midRoute.length - 1)), ...cut]
            .filter((point, position, all) => position === 0 || distance(point, all[position - 1]) > 0.25);
          if (splitPath.length > 1) assignAgentPath(agent, map, 't', executeSite, splitPath);
        }
      }
    }
    if (agent.role === 'Entry' || agent.role === 'Rifler') agent.silent = false;
  });

  // ---- CT adaptation: stack the site the Ts keep hitting, or push for info ----
  const ctAgents = agents.filter((agent) => agent.side === 'ct');
  if (ctAdaptation.stackedSite) {
    const stacked = ctAdaptation.stackedSite;
    const weak = stacked === 'A' ? 'B' : 'A';
    ctAgents.forEach((agent) => {
      const lane: Lane = agent.role === 'Entry' || agent.role === 'IGL' || agent.role === 'Lurker' ? stacked : weak;
      assignAgentPath(agent, map, 'ct', lane);
      agent.crossfire = false;
    });
  }
  if (ctAdaptation.infoPush) {
    const scout = ctAgents.find((agent) => agent.role === 'Lurker') ?? ctAgents[ctAgents.length - 1];
    if (scout) {
      assignAgentPath(scout, map, 'ct', 'mid');
      scout.ctInfoPush = true;
    }
  }
  // Crossfire: defenders sharing a site hold different depth and different angles.
  (['A', 'B'] as const).forEach((site) => {
    const defenders = ctAgents.filter((agent) => agent.lane === site);
    defenders.forEach((agent, order) => {
      if (order === 0) return;
      const route = map.ctRoutes[site];
      assignAgentPath(agent, map, 'ct', site, ctHoldPath(route, CT_HOLD_BACK + 4 + order * 4));
      const approach = map.tRoutes[site];
      const choke = approach[approach.length - 2] ?? approach[approach.length - 1] ?? map.sites[site];
      agent.baseAngle = angleTo(agent.path[agent.path.length - 1], choke) + (order % 2 === 0 ? 32 : -32);
      agent.angle = agent.baseAngle;
      agent.crossfire = true;
    });
  });

  // Exactly one T carries the C4 — the support first, then the IGL. He starts
  // parked at the execute site standoff until the entry opens the site.
  const carrier = tAgents
    .slice()
    .sort((first, second) => carrierPriority(first.role) - carrierPriority(second.role) || first.id.localeCompare(second.id))[0];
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
    carrier.path = [...(leadIn.length ? leadIn : [executeLane[0] ?? map.spawns.t]), stageHold]
      .filter((point, position, points) => position === 0 || distance(point, points[position - 1]) > 0.25)
      .map((point) => ({ x: point.x, y: point.y }));
    if (carrier.path.length < 2) carrier.path = [{ x: executeLane[0]?.x ?? map.spawns.t.x, y: executeLane[0]?.y ?? map.spawns.t.y }, { ...stageHold }];
    carrier.x = carrier.path[0].x;
    carrier.y = carrier.path[0].y;
    carrier.waypoint = 1;
    carrier.angle = angleTo(carrier, carrier.path[1]);
    carrier.baseAngle = carrier.angle;
    if (carrier.execRole === 'lurker' || carrier.execRole === 'awp') carrier.execRole = 'support';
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
    event: 'Radar online. Vision cones active — utility and role perks enabled.',
    respawnAt: null,
    executeTactic,
    executeSite,
    executeStartedAt: null,
    wallet: options.wallet
      ? { money: { ...options.wallet.money }, lossStreak: { ...options.wallet.lossStreak }, settled: [...(options.wallet.settled ?? [])], equipment: { ...(options.wallet.equipment ?? {}) } }
      : { money: {}, lossStreak: { us: 0, them: 0 }, settled: [], equipment: {} },
    memory,
    ctAdaptation,
  };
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
/**
 * The open corridor this agent must face while holding. A defender looks at the
 * choke the attackers enter from; an attacker looks into the site or at the CT
 * entry choke; a post-plant defender faces its assigned bomb/entry sightline.
 * This is always a walkable point, never a wall or its own position.
 */
const openHoldAngle = (agent: Agent, map: RadarMap): number => {
  const here = { x: agent.x, y: agent.y };
  if (agent.postPlantFocus && distance(here, agent.postPlantFocus) > 0.05) {
    return angleTo(here, agent.postPlantFocus);
  }
  const siteKey: 'A' | 'B' = agent.lane === 'mid' ? nearestSite(map, here) : agent.lane;
  const sitePoint = map.sites[siteKey];
  let holdTarget: Point | null = null;
  if (agent.side === 'ct') {
    const approach = map.tRoutes[agent.lane];
    const choke = approach[approach.length - 2] ?? approach[approach.length - 1] ?? sitePoint;
    if (distance(here, choke) > 0.05) holdTarget = choke;
  } else {
    const target = distance(here, sitePoint) > 0.6 ? sitePoint : backAlongRoute(map.ctRoutes[siteKey], 5);
    if (distance(here, target) > 0.05) holdTarget = target;
    else {
      const choke = map.ctRoutes[siteKey][map.ctRoutes[siteKey].length - 2] ?? sitePoint;
      if (distance(here, choke) > 0.05) holdTarget = choke;
    }
  }
  const fallback = holdTarget ? angleTo(here, holdTarget) : agent.baseAngle;
  if (!holdTarget || !map.nav || map.nav.nodes.length === 0) return fallback;
  // Only replace the old angle when the walkable path to the hold target
  // detours around a wall instead of running straight there.
  const lane = navRoute(map, here, holdTarget);
  if (!lane || lane.length < 2) return fallback;
  let pathLength = 0;
  for (let index = 1; index < lane.length; index += 1) pathLength += distance(lane[index - 1], lane[index]);
  if (pathLength <= distance(here, holdTarget) * 1.5 + 0.5) return fallback;
  const forward = angleTo(here, holdTarget);
  let best: Point | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  const consider = (point: Point): void => {
    const gap = distance(here, point);
    if (gap <= 0.6 || gap >= bestDistance) return;
    if (angleGap(angleTo(here, point), forward) > 90) return;
    best = point;
    bestDistance = gap;
  };
  const route = agent.side === 'ct' ? map.ctRoutes[agent.lane] : map.tRoutes[agent.lane];
  route?.forEach(consider);
  if (!best) map.nav?.nodes.forEach(consider);
  return best ? angleTo(here, best) : fallback;
};

/**
 * Crossfire plan after the plant: every defender gets a distinct floor-verified
 * spot on one of the site approaches, and watches either the bomb or one of the
 * entries the CT retake can come through. Sampling the verified route polylines
 * keeps every spot off the walls without needing a separate collision mask.
 */
const postPlantDefensePlan = (
  map: RadarMap,
  site: 'A' | 'B',
  slot: number,
): { spot: Point; watch: PostPlantWatch; focus: Point } => {
  const planted = map.sites[site];
  const ctRoute = map.ctRoutes[site];
  const tRoute = map.tRoutes[site];
  const distances = [4.5, 3.0, 6.5, 2.0];
  const samples = distances.map((back) => backAlongRoute(slot % 2 === 0 ? tRoute : ctRoute, back));
  let spot = samples[Math.floor(slot / 2) % samples.length] ?? planted;
  if (distance(spot, planted) < 1) {
    const fallbackRoute = slot % 2 === 0 ? tRoute : ctRoute;
    spot = fallbackRoute[fallbackRoute.length - 2] ?? planted;
  }
  const ctEntry = backAlongRoute(ctRoute, 6);
  const flankEntry = backAlongRoute(tRoute, 6);
  const watchSlot = slot % 3;
  if (watchSlot === 0) return { spot, watch: 'ct-entry', focus: ctEntry };
  if (watchSlot === 1) return { spot, watch: 'bomb', focus: planted };
  return { spot, watch: 'flank-entry', focus: flankEntry };
};

/** Cancel the old T role and send one survivor to its post-plant crossfire spot. */
const assignPostPlantDefender = (agent: Agent, map: RadarMap, site: 'A' | 'B', slot: number): void => {
  const { spot, watch, focus } = postPlantDefensePlan(map, site, slot);
  agent.postPlantRole = 'POST_PLANT_DEFEND';
  agent.postPlantWatch = watch;
  agent.postPlantFocus = focus;
  agent.postPlantSpot = spot;
  agent.postPlantReacting = false;
  agent.execRole = undefined;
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

/** Hold a choke-facing pose and jiggle a small step back and forth. */
const applyHoldPose = (
  agent: Agent,
  map: RadarMap,
  tick: number,
  roundElapsed: number,
  thinking: boolean,
  defusing = false,
): void => {
  const wasHolding = agent.holding;
  agent.moving = false;
  agent.holding = true;
  // A CT on the C4 to defuse stays put.
  if (defusing) return;
  const naturalHold = agent.path.length > 1;
  if (!agent.holdAnchor || distance(agent.holdAnchor, agent) > 3) {
    agent.holdAnchor = { x: agent.x, y: agent.y };
  }
  if (naturalHold) {
    if (thinking || !wasHolding) agent.baseAngle = openHoldAngle(agent, map);
  } else if (!wasHolding) {
    // Single-point hold: defer one tick so tests and callers that park an
    // agent with an explicit facing keep that exact facing for the first tick.
    return;
  }
  const anchor = agent.holdAnchor ?? { x: agent.x, y: agent.y };
  const radians = (agent.baseAngle * Math.PI) / 180;
  const phase = (tick + Math.floor(agent.sweep)) % 2 === 0 ? 1 : -1;
  const offset = phase * JIGGLE_AMPLITUDE;
  agent.x = clamp(anchor.x + Math.cos(radians) * offset, 4, 96);
  agent.y = clamp(anchor.y + Math.sin(radians) * offset, 4, 96);
  agent.angle = agent.baseAngle + Math.sin((tick + agent.sweep) * 0.08) * 8;
};

/** True when the walk from the agent's current spot to (x, y) stays on walkable floor. */
const stepWalkable = (map: RadarMap, agent: Agent, x: number, y: number): boolean => {
  // A restored/initial spot already off the floor keeps the old movement so it can walk out.
  if (!isWalkable(map.name, agent.x, agent.y)) return true;
  const dx = x - agent.x;
  const dy = y - agent.y;
  const length = Math.hypot(dx, dy);
  const samples = Math.max(1, Math.ceil(length / 0.2));
  for (let index = 1; index <= samples; index += 1) {
    const t = index / samples;
    if (!isWalkable(map.name, agent.x + dx * t, agent.y + dy * t)) return false;
  }
  return true;
};

/** First walkable step near `angle` (used only when a forced movement is blocked). */
const walkableStepNear = (map: RadarMap, agent: Agent, angle: number, dist: number): Point | null => {
  for (const offset of [0, 45, -45, 90, -90, 135, -135, 180]) {
    const rad = ((angle + offset) * Math.PI) / 180;
    const x = clamp(agent.x + Math.cos(rad) * dist, 6, 94);
    const y = clamp(agent.y + Math.sin(rad) * dist, 6, 94);
    if (stepWalkable(map, agent, x, y)) return { x, y };
  }
  return null;
};

/** Slide sideways and re-issue the rest of the path after a 0.2 s block. */
const slideDetour = (agent: Agent, target: Point, map: RadarMap): void => {
  const base = angleTo(agent, target);
  const candidate = (angle: number): Point => ({
    x: clamp(agent.x + Math.cos((angle * Math.PI) / 180) * 1.8, 4, 96),
    y: clamp(agent.y + Math.sin((angle * Math.PI) / 180) * 1.8, 4, 96),
  });
  let slide: Point | null = null;
  for (const offset of [65, -65, 90, -90, 45, -45, 120, -120, 180]) {
    const next = candidate(base + offset);
    if (stepWalkable(map, agent, next.x, next.y)) {
      slide = next;
      break;
    }
  }
  const remaining = agent.path.slice(Math.max(1, agent.waypoint));
  if (slide) {
    agent.x = slide.x;
    agent.y = slide.y;
  }
  agent.path = [{ x: agent.x, y: agent.y }, ...(remaining.length ? remaining : [target])];
  agent.waypoint = 1;
  agent.holding = false;
  agent.moving = true;
  agent.holdAnchor = null;
  agent.stuckMs = 0;
  agent.baseAngle = angleTo(agent, agent.path[1] ?? target);
  agent.angle = agent.baseAngle;
};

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

export const advanceRadar = (state: RadarState, map: RadarMap, ours: RadarDuelist[], theirs: RadarDuelist[], economy: RadarEconomy, tactic: RadarTactic, swapSides = false, elapsedMs = 250, rng: Rng = Math.random, powerContext?: RadarPowerContext, now: number = Date.now()): RadarState => {
  const ourSideNow: Side = powerContext?.ourSide ?? (swapSides ? 't' : 'ct');
  const sideAwarePower = powerContext?.opponentChemistry !== undefined || powerContext?.opponentCoachTactical !== undefined;
  /** One player's power, from the one shared model, chemistry and coach included. */
  const powerOf = (agent: Agent, lastMan: boolean): number => {
    const ours = agent.side === ourSideNow;
    const chemistry = sideAwarePower && !ours ? (powerContext?.opponentChemistry ?? 0) : (powerContext?.chemistry ?? 0);
    const coachTactical = sideAwarePower && !ours ? (powerContext?.opponentCoachTactical ?? 0) : (powerContext?.coachTactical ?? 0);
    return slotPower(agent, agent.slot, lastMan) + chemistryPower(chemistry) + coachPower(coachTactical);
  };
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

  // Elimination rule for every entry state (restored saves included): when no
  // CT is left the round goes to the T side at once, so no plant or defuse can
  // continue after all defenders are down.
  const standingCts = state.agents.filter((agent) => agent.side === 'ct' && agent.alive);
  const standingTs = state.agents.filter((agent) => agent.side === 't' && agent.alive);
  if (!standingCts.length || (!standingTs.length && !state.c4)) {
    const ctWon = standingCts.length > 0;
    const settled: RadarState = {
      ...state,
      winner: ctWon ? 'ct' : 't',
      defuse: null,
      respawnAt: now + 1500,
      event: ctWon
        ? 'Round secured · all attackers eliminated.'
        : (state.c4 ? `ALL CTs DOWN · ${state.c4.site} site lost · the C4 is still live.` : 'Round lost · defenders eliminated.'),
    };
    return recordRoundOutcome(settled, settled.winner ?? 't');
  }

  const agents = state.agents.map((agent) => ({ ...agent, alert: agent.alert ? { ...agent.alert } : null, damageBy: { ...(agent.damageBy ?? {}) } }));
  const tick = state.tick + 1;
  const roundElapsed = state.roundElapsed + Math.max(0, elapsedMs);
  // Match Memory and CT adaptation live inside the round state, so a reload
  // resumes the same plan and the next round inherits the same history.
  const memory = cloneMemory(state.memory);
  const ctAdaptation = cloneCtAdaptation(state.ctAdaptation);
  const executeTactic: RadarExecuteTactic = state.executeTactic ?? 'Default & Probe';
  const executeSite: 'A' | 'B' = state.executeSite ?? executeGroupSite(agents, map);
  let executeStartedAt: number | null = state.executeStartedAt ?? null;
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
  let defuseReactionActive = false;
  let event = state.event;
  // Rule 2: the C4 never hops to a survivor. It lies where the carrier fell,
  // the closest living T walks over and stands on it to claim it, and only
  // then does that T push the bomb toward a site.
  let carrierAgent = agents.find((agent) => agent.side === 't' && agent.alive && agent.carrier);
  let bombRescuerId: string | null = null;
  if (!c4 && bombDrop) {
    const drop = bombDrop;
    const aliveT = agents.filter((agent) => agent.side === 't' && agent.alive);
    const rescue = aliveT
      .sort((first, second) => distance(first, drop) - distance(second, drop) || first.id.localeCompare(second.id))[0];
    bombRescuerId = rescue?.id ?? null;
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
  // The T who carries the C4, or is walking to recover a dropped C4, must keep
  // his objective: an AWP shot or the lone-clutch block may not strand him.
  const lockObjective = (agent: Agent): boolean => agent.side === 't' && !c4 && (agent.carrier || agent.id === bombRescuerId);
  // Rule 3: the carrier does not lead the execute. He holds at the standoff
  // until an entry — or any other living T — has actually opened the site. If
  // he is the last T alive there is nobody left to open it, so he plants.
  if (!c4 && carrierAgent && carrierAgent.staged) {
    const stagedCarrier = carrierAgent;
    const sitePoint = map.sites[stagedCarrier.site];
    const livingTs = agents.filter((agent) => agent.side === 't' && agent.alive);
    // Only the entry group opens the site: an AWPer or lurker left alone with
    // the carrier never walks in, so the carrier plants instead of waiting.
    const openers = livingTs.filter((agent) => agent.id !== stagedCarrier.id
      && (agent.execRole === 'entry' || agent.execRole === 'support' || agent.execRole === 'igl'));
    // A teammate who reached the site opens it even if he traded on the spot:
    // his body on the site proves the entry got in, so the bomb may follow.
    const opened = livingTs.length <= 1 || openers.length === 0 || agents.some((agent) => agent.side === 't'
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
  const buildState = (extra: Partial<RadarState>): RadarState => ({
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
    wallet: state.wallet,
    ...extra,
  });
  const finalize = (result: RadarState): RadarState => (
    result.respawnAt === null ? result : recordRoundOutcome(result, result.winner ?? 'ct')
  );

  // ---- T Execute Group: gather at the site entrance, then dive within 5s ----
  const stagePoint = backAlongRoute(map.tRoutes[executeSite], EXECUTE_STAGING);
  if (!c4 && executeStartedAt === null) {
    const group = agents.filter((agent) => agent.side === 't' && agent.alive
      && (agent.execRole === 'entry' || agent.execRole === 'support' || agent.execRole === 'igl'));
    const gathered = group.length > 0 && group.every((agent) => distance(agent, stagePoint) <= EXECUTE_GATHER_RADIUS);
    const maxWait = executeTactic === 'Fast Execute' ? EXECUTE_FAST_WAIT_MS : EXECUTE_MAX_WAIT_MS;
    if (gathered || roundElapsed >= maxWait || group.length <= 1) {
      executeStartedAt = roundElapsed;
      const sitePoint = map.sites[executeSite];
      const support = agents.find((agent) => agent.side === 't' && agent.alive && agent.execRole === 'support')
        ?? agents.find((agent) => agent.side === 't' && agent.alive && agent.execRole === 'igl');
      const tUtilityUsed = agents.some((agent) => agent.side === 't' && agent.utilityThrown);
      if (support && !tUtilityUsed) {
        const quality = utilityFactor(support.sns);
        const approachRoute = map.tRoutes[executeSite];
        const flashPoint = approachRoute[approachRoute.length - 2] ?? sitePoint;
        const holdRoute = map.ctRoutes[executeSite];
        const holdPoint = holdRoute[holdRoute.length - 1] ?? sitePoint;
        const seam = backAlongRoute(holdRoute, 9);
        if (!smokes.some((smoke) => smoke.id === `t-${executeSite}-smoke`)) {
          smokes.push({ id: `t-${executeSite}-smoke`, x: seam.x, y: seam.y, radius: 4.8 * quality, at: now, until: roundElapsed + 8000 + support.sns * 25 });
        }
        if (!flashes.some((flash) => flash.id === `t-${executeSite}-flash`)) {
          flashes.push({ id: `t-${executeSite}-flash`, x: flashPoint.x, y: flashPoint.y, at: now, until: roundElapsed + 460 });
        }
        if (!fires.some((fire) => fire.id === `t-${executeSite}-fire`)) {
          fires.push({ id: `t-${executeSite}-fire`, x: holdPoint.x, y: holdPoint.y, radius: 5.6 * quality, at: now, until: roundElapsed + 6500 + support.sns * 25, owner: support.id });
        }
        agents.filter((agent) => agent.side === 'ct' && agent.alive).forEach((agent) => {
          if (distance(agent, flashPoint) < 24 && angleGap(agent.angle, angleTo(agent, flashPoint)) < 85) {
            agent.blindUntil = roundElapsed + Math.round(1200 + support.sns * 8);
            agent.blindedBy = support.id;
          }
        });
        support.utilityThrown = true;
        event = `T ${executeSite} EXECUTE (${executeTactic}) · ${support.name} smokes + flashes the site.`;
      }
      // Pinch: the AWPer pushes from mid and the Lurker pinches from behind.
      const pinches: string[] = [];
      const awp = agents.find((agent) => agent.side === 't' && agent.alive && agent.execRole === 'awp');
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
      const lurker = agents.find((agent) => agent.side === 't' && agent.alive && agent.execRole === 'lurker');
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
      if (pinches.length) event = `${event} · PINCH · ${pinches.join(' + ')}.`;
    }
  }
  // Entry dives after the flash, the second player comes 1s later, then the rest.
  if (executeStartedAt !== null && !c4) {
    const sitePoint = map.sites[executeSite];
    const entry = agents.find((agent) => agent.side === 't' && agent.alive && agent.execRole === 'entry');
    const follower = agents.find((agent) => agent.side === 't' && agent.alive && agent.execRole === 'support' && agent.id !== entry?.id)
      ?? agents.find((agent) => agent.side === 't' && agent.alive && agent.execRole === 'igl' && agent.id !== entry?.id);
    const drop = bombDrop;
    const rescuer = drop
      ? agents
        .filter((agent) => agent.side === 't' && agent.alive)
        .sort((first, second) => distance(first, drop) - distance(second, drop) || first.id.localeCompare(second.id))[0]
      : null;
    const dive = (agent: Agent, delay: number): void => {
      if (roundElapsed < executeStartedAt! + delay) return;
      if (agent.carrier) return; // the carrier follows the site-open / plant rule
      if (rescuer && agent.id === rescuer.id) return; // the rescuer walks to the dropped C4
      const goal = agent.path[agent.path.length - 1];
      if (drop && goal && distance(goal, drop) <= 1.5) return; // already on the way to the dropped C4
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
    agents
      .filter((agent) => agent.side === 't' && agent.alive && (agent.execRole === 'support' || agent.execRole === 'igl')
        && agent.id !== follower?.id && agent.id !== entry?.id)
      .forEach((agent) => dive(agent, EXECUTE_GROUP_DELAY_MS));
  }

  // ---- CT rotation when two or more attackers show on one site ----
  if (!c4) {
    (['A', 'B'] as const).forEach((site) => {
      const sitePoint = map.sites[site];
      const threats = agents.filter((agent) => agent.side === 't' && agent.alive && distance(agent, sitePoint) <= SITE_CONTEST_RADIUS + 4);
      if (threats.length < 2) return;
      const defenders = agents.filter((agent) => agent.side === 'ct' && agent.alive && agent.lane === site);
      if (defenders.length >= 3) return;
      const offSite = agents
        .filter((agent) => agent.side === 'ct' && agent.alive && agent.lane !== site && agent.lane !== 'mid')
        .sort((first, second) => distance(first, sitePoint) - distance(second, sitePoint) || first.id.localeCompare(second.id));
      const candidate = offSite[0] ?? agents
        .filter((agent) => agent.side === 'ct' && agent.alive && agent.lane !== site && agent.role !== 'AWPer')
        .sort((first, second) => distance(first, sitePoint) - distance(second, sitePoint) || first.id.localeCompare(second.id))[0];
      if (!candidate || candidate.ctCheckTo === site) return;
      if (candidate.sns >= 75 && !candidate.ctCheckTo) {
        // A high-SNS defender checks behind for 3 seconds before leaving the angle.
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
      event = `CT ROTATE · ${candidate.name} leaves ${fromLane === 'mid' ? 'MID' : `${fromLane} SITE`} for ${site} · 2+ attackers spotted.`;
    });
  }
  agents.forEach((agent) => {
    if (agent.side !== 'ct' || !agent.alive || !agent.ctCheckTo) return;
    if (roundElapsed < (agent.ctCheckUntil ?? 0)) return;
    const to = agent.ctCheckTo;
    rotateCt(agent, to, map);
    event = `CT ${agent.name} completes the 3s check and rotates to ${to}.`;
  });

  // ---- 1vX clutch: a high-CLT last man goes quiet and hunts the duel ----
  (['ct', 't'] as const).forEach((side) => {
    const live = agents.filter((agent) => agent.side === side && agent.alive);
    if (live.length !== 1 || c4) return;
    const hero = live[0];
    if (hero.clt < 70) return;
    // A lone T carrier (or bomb rescuer) must reach the C4, not hunt the duel.
    if (lockObjective(hero)) return;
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
    event = `1v${enemies.length} CLUTCH · ${hero.name} goes quiet and hunts the duel.`;
  });

  agents.forEach((agent) => {
    if (!agent.alive) return;
    const thinking = roundElapsed >= agent.thinkAt;
    if (thinking) agent.thinkAt = roundElapsed + agent.thinkEvery;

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
            agent.holdAnchor = null;
            agent.moving = true;
            agent.retreatPending = true;
            agent.angle = angleTo(agent, retreatLane[1]);
            event = `MOLOTOV denies cover — ${agent.name} falls back along the lane.`;
          } else {
            // Last resort: step straight out of the flame and re-check next tick.
            const dx = agent.x - fire.x;
            const dy = agent.y - fire.y;
            const gap = Math.hypot(dx, dy) || 1;
            const nextX = clamp(agent.x + (dx / gap) * 1.4, 6, 94);
            const nextY = clamp(agent.y + (dy / gap) * 1.4, 6, 94);
            if (stepWalkable(map, agent, nextX, nextY)) {
              agent.x = nextX;
              agent.y = nextY;
            } else {
              const slide = walkableStepNear(map, agent, (Math.atan2(dy, dx) * 180) / Math.PI, 1.4);
              if (slide) { agent.x = slide.x; agent.y = slide.y; }
            }
            const nextStep = {
              x: clamp(agent.x + (dx / gap) * 1.5, 6, 94),
              y: clamp(agent.y + (dy / gap) * 1.5, 6, 94),
            };
            agent.path = [{ x: agent.x, y: agent.y }, nextStep];
            agent.waypoint = 1;
            agent.holding = false;
            agent.holdAnchor = null;
            agent.moving = true;
            agent.retreatPending = true;
            agent.angle = (Math.atan2(dy, dx) * 180) / Math.PI;
            event = `MOLOTOV denies cover — ${agent.name} is burned out of the angle.`;
            return;
          }
        }
        const dx = agent.x - fire.x;
        const dy = agent.y - fire.y;
        const gap = Math.hypot(dx, dy) || 1;
        const nextX = clamp(agent.x + (dx / gap) * 1.15, 6, 94);
        const nextY = clamp(agent.y + (dy / gap) * 1.15, 6, 94);
        if (stepWalkable(map, agent, nextX, nextY)) {
          agent.x = nextX;
          agent.y = nextY;
        } else {
          const slide = walkableStepNear(map, agent, (Math.atan2(dy, dx) * 180) / Math.PI, 1.15);
          if (slide) { agent.x = slide.x; agent.y = slide.y; }
        }
        agent.angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        agent.holding = false;
        agent.moving = true;
        agent.retreatPending = true;
        event = `MOLOTOV denies cover — ${agent.name} is forced out.`;
        return;
      }
      agent.forcedOutUntil = 0;
    }

    // AWPer: after a shot, or with an enemy inside 10m, fall back to cover.
    // A T carrying the C4, or walking to recover a dropped C4, keeps going.
    if (agent.role === 'AWPer' && !lockObjective(agent) && !c4) {
      const nearestEnemy = agents
        .filter((other) => other.side !== agent.side && other.alive)
        .sort((first, second) => distance(agent, first) - distance(agent, second) || first.id.localeCompare(second.id))[0];
      const closeEnemy = Boolean(nearestEnemy && distance(agent, nearestEnemy) <= AWP_CLOSE_RANGE);
      const retreating = (agent.awpRetreatUntil ?? 0) > roundElapsed;
      if (closeEnemy || retreating) {
        if (closeEnemy) agent.awpRetreatUntil = Math.max(agent.awpRetreatUntil ?? 0, roundElapsed + AWP_RETREAT_MS);
        const goal = agent.path[agent.path.length - 1];
        const needsCover = !goal || distance(goal, agent) < 2
          || Boolean(nearestEnemy && distance(goal, nearestEnemy) < 6 && distance(goal, agent) < 12);
        if (needsCover) {
          const mate = agents
            .filter((other) => other.side === agent.side && other.alive && other.id !== agent.id)
            .sort((first, second) => distance(agent, first) - distance(agent, second) || first.id.localeCompare(second.id))[0];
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
            const cover = { x: clamp(agent.x + (awayX / awayGap) * 8, 6, 94), y: clamp(agent.y + (awayY / awayGap) * 8, 6, 94) };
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
      // Simultaneous movement: both sides leave their spawns on the same tick.
      // The CTs get early footspeed (shorter rotations, anchors must be set), but
      // the T push is never frozen in spawn waiting for them.
      let target = agent.path[agent.waypoint];
      // Molotov on the way: back off instead of walking into the fire.
      const fireAhead = fires.find((fire) => distance(agent, fire) > fire.radius
        && (distance(target, fire) < fire.radius + 1 || pointSegmentDistance(fire, agent, target) < fire.radius * 0.9));
      if (fireAhead) {
        const awayX = agent.x - fireAhead.x;
        const awayY = agent.y - fireAhead.y;
        const awayGap = Math.hypot(awayX, awayY) || 1;
        const back = { x: clamp(agent.x + (awayX / awayGap) * 3, 6, 94), y: clamp(agent.y + (awayY / awayGap) * 3, 6, 94) };
        agent.path = [{ x: agent.x, y: agent.y }, back];
        agent.waypoint = 1;
        target = back;
        agent.holding = false;
        agent.moving = true;
        agent.retreatPending = true;
        agent.angle = angleTo(agent, back);
        agent.baseAngle = agent.angle;
        event = `MOLOTOV ahead — ${agent.name} backs off.`;
      }
      // Smoke on the way: wait for it to clear once, then move on.
      const smokeAhead = smokes.find((smoke) => distance(agent, smoke) >= smoke.radius
        && pointSegmentDistance(smoke, agent, target) < smoke.radius * 0.9);
      if (smokeAhead && agent.smokeWaitedId !== smokeAhead.id) {
        if ((agent.smokeWaitUntil ?? 0) <= roundElapsed) {
          agent.smokeWaitUntil = roundElapsed + 900;
          agent.smokeWaitedId = smokeAhead.id;
          event = `SMOKE ahead — ${agent.name} waits for it to clear.`;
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
          if (!stepWalkable(map, agent, target.x, target.y)) {
            agent.stuckMs += Math.max(0, elapsedMs);
            if (agent.stuckMs >= STUCK_LIMIT_MS) slideDetour(agent, target, map);
            return;
          }
          agent.x = target.x;
          agent.y = target.y;
          agent.stuckMs = 0;
        }
        agent.waypoint += 1;
        return;
      }
      const executing = agent.role === 'Entry' && agent.waypoint >= agent.path.length - 2;
      const tacticSpeed = agent.side === 't' && tactic === 'Aggressive' ? 1.12 : agent.side === 'ct' && tactic === 'Defensive' ? 0.94 : 1;
      // CTs get setup footspeed, then a full sprint on the retake once the C4 is down.
      const setupSprint = agent.side === 'ct' && roundElapsed < CT_SETUP_MS ? SETUP_SPRINT : 1;
      const retakeSprint = c4 && agent.side === 'ct' ? RETAKE_SPRINT : 1;
      const diveBoost = agent.side === 't' && executeStartedAt !== null
        && (agent.execRole === 'entry' || agent.execRole === 'support' || agent.execRole === 'igl')
        && roundElapsed >= executeStartedAt + EXECUTE_DIVE_DELAY_MS
        ? (executeTactic === 'Fast Execute' ? 1.45 : 1.25)
        : 1;
      const step = Math.min(gap, agent.speed * (executing ? (tactic === 'Aggressive' ? 1.48 : 1.28) : 1) * tacticSpeed * setupSprint * retakeSprint * diveBoost);
      const beforeX = agent.x;
      const beforeY = agent.y;
      const nextX = agent.x + (dx / gap) * step;
      const nextY = agent.y + (dy / gap) * step;
      if (stepWalkable(map, agent, nextX, nextY)) {
        agent.x = nextX;
        agent.y = nextY;
      }
      agent.angle = angleTo(agent, target);
      agent.moving = true;
      if (Math.hypot(agent.x - beforeX, agent.y - beforeY) < 0.04) {
        agent.stuckMs += Math.max(0, elapsedMs);
        if (agent.stuckMs >= STUCK_LIMIT_MS) slideDetour(agent, target, map);
      } else {
        agent.stuckMs = 0;
      }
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

    // After a molotov retreat, go back to the post-plant spot (T) or retake
    // position (CT) once the fire clears instead of holding at the retreat point.
    if (agent.retreatPending) {
      const planted = c4 && postPlant === c4.site ? c4 : null;
      // Before the plant, a T pushed back by a molotov resumes the objective it
      // was walking to: the standoff / site as carrier, or the execute site /
      // stage as entry, support, IGL, AWPer or lurker.
      const prePlantGoal = (): Point | null => {
        if (agent.carrier) return agent.staged ? agent.stageHold : map.sites[agent.site];
        if (executeStartedAt !== null) return map.sites[executeSite];
        if (agent.execRole === 'lurker' || agent.execRole === 'awp' || !agent.execRole) {
          const route = map.tRoutes[agent.lane];
          return route[route.length - 1] ?? null;
        }
        return stagePoint;
      };
      const target = planted
        ? (agent.side === 't' ? agent.postPlantSpot : agent.retakeSpot)
        : (agent.side === 't' ? prePlantGoal() : null);
      if (!target) {
        agent.retreatPending = false;
      } else {
        const pathBlocked = fires.some((fire) => distance(target, fire) < fire.radius + 1
          || pointSegmentDistance(fire, agent, target) < fire.radius * 0.9);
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
    const defusing = Boolean(c4 && agent.side === 'ct' && defuse?.agentId === agent.id && distance(agent, c4) < 3.6);
    applyHoldPose(agent, map, tick, roundElapsed, thinking, defusing);
    if (agent.alertUntil > roundElapsed && agent.alert) {
      agent.angle = turnToward(agent.angle, angleTo(agent, agent.alert), 15);
    } else if (agent.holding && agent.path.length > 1) {
      agent.angle = agent.baseAngle + Math.sin((tick + agent.sweep) * 0.08) * 8;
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

  // Post-plant: every alive T immediately cancels its old role (lurker, AWPer,
  // entry, IGL, carrier) and becomes a POST_PLANT_DEFEND site defender.
  // Defenders spread over distinct crossfire spots and split the bomb sightline
  // from the CT retake entries. Counter-Terrorists launch the nearest retake.
  if (c4 && postPlant !== c4.site) {
    const site = c4.site;
    const planted = map.sites[site];
    postPlant = site;
    defuse = null;
    const aliveTs = agents
      .filter((agent) => agent.side === 't' && agent.alive)
      .sort((first, second) => first.id.localeCompare(second.id));
    aliveTs.forEach((agent, slot) => assignPostPlantDefender(agent, map, site, slot));
    const ctDefuser = agents
      .filter((agent) => agent.side === 'ct' && agent.alive)
      .sort((first, second) => distance(first, planted) - distance(second, planted) || first.id.localeCompare(second.id))[0];
    let ctSlot = 0;
    agents.filter((agent) => agent.side === 'ct' && agent.alive).forEach((agent) => {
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
        agent.path = guardLane && guardLane.length >= 2
          ? guardLane
          : [{ x: agent.x, y: agent.y }, { x: guard.x, y: guard.y }];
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
      agent.awpRetreatUntil = 0;
      agent.angle = angleTo(agent, agent.path[1] ?? planted);
    });
    event = `C4 DOWN at ${site} · all ${aliveTs.length} Ts enter POST_PLANT_DEFEND crossfire, ${ctSlot} CTs sprint the retake.`;
  }

  // Global safety net: even on a restored or mid-tick state, no alive T may sit
  // outside POST_PLANT_DEFEND once the C4 is down.
  if (c4 && postPlant === c4.site) {
    const site = c4.site;
    const missing = agents
      .filter((agent) => agent.side === 't' && agent.alive && agent.postPlantRole !== 'POST_PLANT_DEFEND')
      .sort((first, second) => first.id.localeCompare(second.id));
    if (missing.length) {
      const defenders = agents.filter((agent) => agent.side === 't' && agent.alive && agent.postPlantRole === 'POST_PLANT_DEFEND').length;
      missing.forEach((agent, index) => assignPostPlantDefender(agent, map, site, defenders + index));
    }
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
  if (!c4 && executeStartedAt !== null) {
    (['A', 'B'] as const).forEach((site) => {
      if (agents.some((agent) => agent.side === 't' && agent.utilityThrown)) return;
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
  // A Fake Execute call runs the fake early, off the real execute site.
  const fakeReady = executeTactic === 'Fake Execute'
    ? tick >= 8 && roundElapsed >= 1000
    : tick >= 16 && roundElapsed >= CT_SETUP_MS;
  if (!c4 && !fakeUsed && fakeReady) {
    const igl = agents.find((agent) => agent.side === 't' && agent.role === 'IGL' && agent.alive);
    if (igl) {
      const aCount = agents.filter((agent) => agent.side === 't' && agent.alive && agent.lane === 'A').length;
      const bCount = agents.filter((agent) => agent.side === 't' && agent.alive && agent.lane === 'B').length;
      const from = executeTactic === 'Fake Execute' ? executeSite : (aCount >= bCount ? 'A' : 'B');
      const to: 'A' | 'B' = executeTactic === 'Fake Execute' ? (executeSite === 'A' ? 'B' : 'A') : (from === 'A' ? 'B' : 'A');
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

  // The retake is re-issued every tick: the nearest alive CT is the defuser and
  // always walks onto the C4. If the defuser dies, the next nearest is chosen on
  // the very next tick and re-routed onto the bomb instead of holding cover.
  if (c4) {
    const bomb = c4;
    const aliveCts = agents
      .filter((agent) => agent.alive && agent.side === 'ct')
      .sort((first, second) => distance(first, bomb) - distance(second, bomb) || first.id.localeCompare(second.id));
    const defuser = aliveCts[0];
    if (defuse && !aliveCts.some((agent) => agent.id === defuse?.agentId)) defuse = null;
    agents.forEach((agent) => {
      if (!agent.alive || agent.side !== 'ct' || agent.id !== defuser?.id) return;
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

  // Regulation time expires only when the bomb was never planted: a live C4
  // always plays out its 40-second fuse, even after every T is eliminated.
  if (!c4 && roundElapsed >= ROUND_MS) {
    event = 'TIME EXPIRED · no plant · Counter-Terrorists take the round.';
    roundWinner = 'ct';
    return finalize(buildState({ winner: roundWinner, respawnAt: now + 1600 }));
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
      return finalize(buildState({ winner: roundWinner, defuse: null, respawnAt: now + 1600 }));
    }
    if (postPlant === planted.site) {
      const nearestCt = agents
        .filter((agent) => agent.alive && agent.side === 'ct')
        .sort((first, second) => distance(first, planted) - distance(second, planted) || first.id.localeCompare(second.id))[0];
      const defuser = nearestCt && distance(nearestCt, planted) < 3.6 ? nearestCt : undefined;
      if (defuser) {
        defuser.holding = true;
        defuser.moving = false;
        defuser.holdAnchor = null;
        defuser.path = [{ x: defuser.x, y: defuser.y }];
        defuser.waypoint = 1;
        if (distance(defuser, planted) > 0.05) defuser.baseAngle = angleTo(defuser, planted);
        // The defuse runs on the round's game clock, so 1x/2x/4x speed all need
        // the same 1.2s of game time and a fast-forward cannot skip a retake.
        if (!defuse || defuse.agentId !== defuser.id) defuse = { agentId: defuser.id, startedAt: roundElapsed };
        const left = Math.max(0, DEFUSE_MS - (roundElapsed - defuse.startedAt));
        if (left <= 0) {
          event = `C4 DEFUSED! ${defuser.name} completes the retake for the CT side.`;
          roundWinner = 'ct';
          return finalize(buildState({ winner: roundWinner, defuse: null, respawnAt: now + 1600 }));
        }
        event = `DEFUSE on ${planted.site} · ${defuser.name} on the bomb · ${(left / 1000).toFixed(1)}s left.`;
      } else {
        defuse = null;
      }
    }
  }

  // Defuse reaction: the moment a CT starts defusing, every living T leaves
  // cover, faces the defuser and fires on the same tick instead of hiding.
  if (c4 && postPlant === c4.site && defuse) {
    const activeDefuse = defuse;
    const defuser = agents.find((agent) => agent.id === activeDefuse.agentId && agent.alive);
    if (defuser) {
      defuseReactionActive = true;
      const target = { x: defuser.x, y: defuser.y };
      agents
        .filter((agent) => agent.side === 't' && agent.alive)
        .forEach((agent) => {
          agent.postPlantRole = 'POST_PLANT_DEFEND';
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
      if (agent.side === 't' && agent.alive && agent.postPlantReacting) agent.postPlantReacting = false;
    });
  }

  if (tick % 2 === 0 || defuseReactionActive) {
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
    const lastMan = (agent: Agent): boolean => agents.filter((other) => other.side === agent.side && other.alive).length === 1;
    const tradeActive = (agent: Agent, opponent: Agent): boolean => agent.tradeFor === opponent.id && (agent.tradeUntil ?? 0) >= roundElapsed;
    /**
     * Duel rating: OVR, AIM, RFL, SNS, CLT, role, stance, chemistry and coach
     * all feed the one shared power model, then distance, surprise, the trade
     * window, the flash blind and the 1vX last-man weight apply on top.
     */
    const duelRating = (agent: Agent, opponent: Agent, gap: number, surprise: boolean): number => {
      if (!ready(agent)) return 0;
      const finalMan = lastMan(agent);
      let rating = powerOf(agent, finalMan);
      if (gap >= 9) rating += (agent.aim - 60) * 0.08 + (agent.role === 'AWPer' ? 4 : 0);
      else if (gap <= 6) rating += (agent.rfl - 60) * 0.08 + (agent.role === 'Entry' || agent.role === 'Rifler' || agent.role === 'Support' ? 3 : 0);
      if (finalMan) rating += (agent.clt - 60) * 0.12;
      if (tradeActive(agent, opponent)) rating *= TRADE_BONUS;
      if (roundElapsed < agent.blindUntil) rating *= 0.4;
      if (surprise) rating *= 1 + 0.25 * clamp(agent.sns / 99, 0, 1);
      return rating;
    };

    for (const pair of pairs) {
      const ctSees = canSee(pair.ct, pair.t, smokes, roundElapsed);
      const tSees = canSee(pair.t, pair.ct, smokes, roundElapsed);
      if (!ctSees && !tSees) continue;
      if (!ready(pair.ct) && !ready(pair.t)) continue;

      let winner: Agent;
      let loser: Agent;
      let type: Tracer['type'];
      let weapon: Weapon = (ctSees ? pair.ct.weapon : pair.t.weapon);
      let headshot = false;
      /** One landed shot: the shooter's weapon damage, 25% headshot for 2.5x. */
      const landShot = (shooter: Agent, target: Agent): void => {
        weapon = shooter.weapon;
        headshot = rng() < HEADSHOT_CHANCE;
        const damage = Math.round(weaponDamage(weapon) * (headshot ? HEADSHOT_MULTIPLIER : 1));
        target.hp = Math.max(0, target.hp - damage);
        target.damageBy = { ...(target.damageBy ?? {}), [shooter.id]: (target.damageBy?.[shooter.id] ?? 0) + damage };
      };
      /** The AWP repositions after every shot, hit or miss. */
      const awpRetreat = (agent: Agent): void => {
        if (agent.role !== 'AWPer' || lockObjective(agent)) return;
        agent.awpRetreatUntil = roundElapsed + AWP_RETREAT_MS;
        agent.path = [{ x: agent.x, y: agent.y }];
        agent.waypoint = 1;
      };

      if (ctSees && tSees) {
        const antiEco = sideAwarePower
          ? ((ourSideNow === 'ct' ? tactic : (powerContext?.opponentTactic ?? 'Balanced')) === 'Defensive'
            && (ourSideNow === 'ct' ? economy.theirs : economy.ours) === 'Eco' ? 7 : 0)
          : (tactic === 'Defensive' && economy.theirs === 'Eco' ? 7 : 0);
        // CLT only gets the last-man weighting when this player is the side's
        // final survivor; otherwise the base AIM/RFL/SNS/CLT line decides it.
        const liveCt = agents.filter((agent) => agent.side === 'ct' && agent.alive).length;
        const liveT = agents.filter((agent) => agent.side === 't' && agent.alive).length;
        const ctRating = duelRating(pair.ct, pair.t, pair.gap, false) + (pair.ct.holding ? 4 : 2) + antiEco;
        const tRating = duelRating(pair.t, pair.ct, pair.gap, false);
        // Both sides bring their own stance edge; the power already carries
        // chemistry and the head coach.
        const ctChance = clamp(
          chanceFromPower(ctRating, tRating, DUEL_POWER_SCALE) + edgeOf(pair.ct, liveCt === 1) - edgeOf(pair.t, liveT === 1),
          0.12,
          0.88,
        );
        const ctWins = rng() < ctChance;
        const shooter = ctWins ? pair.ct : pair.t;
        const target = ctWins ? pair.t : pair.ct;
        type = 'front';
        landShot(shooter, target);
        pair.ct.nextShotAt = shotClock + weaponFireRate(pair.ct.weapon) + pair.ct.rechamberMs;
        pair.t.nextShotAt = shotClock + weaponFireRate(pair.t.weapon) + pair.t.rechamberMs;
        awpRetreat(pair.ct);
        awpRetreat(pair.t);
        tracers.push({ id: `${now}-win-${shooter.id}`, from: { x: shooter.x, y: shooter.y }, to: { x: target.x, y: target.y }, side: shooter.side, type, weapon, at: now });
        tracers.push({ id: `${now}-miss-${target.id}`, from: { x: target.x, y: target.y }, to: { x: shooter.x, y: shooter.y }, side: target.side, type, miss: true, at: now });
        // Wounded, not dead: the fight goes on and the HP bar shows the loss.
        if (target.hp > 0) continue;
        winner = shooter;
        loser = target;
      } else {
        const attacker = ctSees ? pair.ct : pair.t;
        if (!ready(attacker)) continue;
        const victim = ctSees ? pair.t : pair.ct;
        const behind = angleGap(victim.angle, angleTo(victim, attacker)) > 100;
        // Even a one-way peek is a stat check: AIM/RFL/SNS/CLT decide whether
        // the off-angle shot lands, with SNS boosting surprise/flank shots and
        // CLT carrying the last-man retake.
        const attackerEdge = clamp(chanceFromPower(
          duelRating(attacker, victim, pair.gap, true),
          duelRating(victim, attacker, pair.gap, false),
          DUEL_POWER_SCALE,
        ), 0.5, 0.94);
        const attackerWins = rng() < attackerEdge;
        const victimFacing = angleGap(victim.angle, angleTo(victim, attacker)) <= victim.halfAngle + 10;
        type = behind ? 'flank' : 'angle';
        attacker.nextShotAt = shotClock + weaponFireRate(attacker.weapon) + attacker.rechamberMs;
        if (!attackerWins) {
          // The attacker's shot misses.
          awpRetreat(attacker);
          tracers.push({ id: `${now}-miss-${attacker.id}`, from: { x: attacker.x, y: attacker.y }, to: { x: victim.x, y: victim.y }, side: attacker.side, type, miss: true, at: now });
          if (!victimFacing) {
            // The victim hears it, turns toward the attacker and can only fight
            // back once the attacker is inside its cone.
            victim.alert = { x: attacker.x, y: attacker.y };
            victim.alertUntil = roundElapsed + 1200;
            victim.angle = turnToward(victim.angle, angleTo(victim, attacker), 120);
            continue;
          }
          // The victim was already looking: they answer the missed shot.
          landShot(victim, attacker);
          victim.nextShotAt = shotClock + weaponFireRate(victim.weapon) + victim.rechamberMs;
          tracers.push({ id: `${now}-${victim.id}`, from: { x: victim.x, y: victim.y }, to: { x: attacker.x, y: attacker.y }, side: victim.side, type, weapon, at: now });
          if (attacker.hp > 0) {
            event = `${victim.name} returns fire on ${attacker.name} outside the cone.`;
            continue;
          }
          winner = victim;
          loser = attacker;
          event = behind
            ? `${winner.name} catches ${loser.name} from behind · FLANK.`
            : `${winner.name} punishes ${loser.name} outside their cone.`;
        } else {
          landShot(attacker, victim);
          awpRetreat(attacker);
          tracers.push({ id: `${now}-${attacker.id}`, from: { x: attacker.x, y: attacker.y }, to: { x: victim.x, y: victim.y }, side: attacker.side, type, weapon, at: now });
          if (victim.hp > 0) {
            victim.alert = { x: attacker.x, y: attacker.y };
            victim.alertUntil = roundElapsed + 1200;
            victim.angle = turnToward(victim.angle, angleTo(victim, attacker), 120);
            event = behind
              ? `${attacker.name} shoots ${victim.name} from behind · FLANK.`
              : `${attacker.name} wounds ${victim.name} outside their cone.`;
            continue;
          }
          winner = attacker;
          loser = victim;
          event = behind
            ? `${winner.name} catches ${loser.name} from behind · FLANK.`
            : `${winner.name} punishes ${loser.name} outside their cone.`;
        }
      }

      loser.alive = false;
      loser.hp = 0;
      markers.push({ id: `${now}-${loser.id}`, x: loser.x, y: loser.y, side: loser.side, name: loser.name });
      const damageAssist = (): { name: string; side: Side; slot?: string } | undefined => {
        const helper = agents
          .filter((agent) => agent.alive && agent.side === winner.side && agent.id !== winner.id)
          .map((agent) => ({ agent, damage: loser.damageBy?.[agent.id] ?? 0 }))
          .filter((entry) => entry.damage >= 40)
          .sort((first, second) => second.damage - first.damage || first.agent.id.localeCompare(second.agent.id))[0];
        return helper
          ? { name: helper.agent.name, side: helper.agent.side, slot: helper.agent.slotId }
          : undefined;
      };
      const assist = utilityAssist(agents, winner, loser, fires, roundElapsed) ?? damageAssist();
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
        headshot: headshot || undefined,
        assist,
        trade: tradeKill || undefined,
      }, ...kills];
      // ENTRY falls: the second player gets a +35% Trade Kill window on the killer.
      if (loser.side === 't' && loser.execRole === 'entry') {
        const follower = agents.find((agent) => agent.side === 't' && agent.alive
          && (agent.execRole === 'support' || agent.execRole === 'igl'));
        if (follower) {
          follower.tradeFor = winner.id;
          follower.tradeUntil = roundElapsed + TRADE_WINDOW_MS;
          event = `${event} · ${follower.name} has the TRADE window on ${winner.name}.`;
        }
      }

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
        return finalize(buildState({ winner: roundWinner }));
      }
      break;
    }
  }

  return buildState({});
};


export type {
  Agent,
  BombDrop,
  C4,
  Clutch,
  Fire,
  Flash,
  Kill,
  Marker,
  RadarMap,
  RadarPowerContext,
  RadarState,
  Ring,
  Side,
  Smoke,
  Tracer,
  Weapon,
};
export { createRadarRound, formatClock, MAX_KILLS, padRoster, slotKey, stanceBeats, ROUND_MS, C4_FUSE_MS };

/** The radar map definition for a map id. */
export const radarMapById = (id: RadarMapId): RadarMap => MAPS[id];

/** Shared seed derivation: the same seed and round always replay the same beats. */
export const radarRngFor = (seed: number | undefined, round: number): Rng =>
  seed === undefined ? Math.random : mulberry32(seed + round * 7919);

export type RadarHeadlessOptions = {
  map: RadarMap;
  ours: RadarDuelist[];
  theirs: RadarDuelist[];
  economy: RadarEconomy;
  tactic: RadarTactic;
  seed: number;
  round?: number;
  swapSides?: boolean;
  stepMs?: number;
  maxSteps?: number;
  powerContext?: RadarPowerContext;
  startNow?: number;
  memory?: RadarMatchMemory;
  ctAdaptation?: RadarCtAdaptation;
  coachTactical?: number;
};

/**
 * Headless round runner: creates a round and steps it with the exact same
 * `advanceRadar` used by the live radar until the round settles.
 */
export const runRadarHeadless = ({
  map,
  ours,
  theirs,
  economy,
  tactic,
  seed,
  round = 1,
  swapSides = false,
  stepMs = 250,
  maxSteps = 2000,
  powerContext,
  startNow = 0,
  memory,
  ctAdaptation,
  coachTactical,
}: RadarHeadlessOptions): RadarState => {
  const rng = radarRngFor(seed, round);
  let state = createRadarRound(map, ours, theirs, swapSides, round, { memory, ctAdaptation, coachTactical, economy });
  let now = startNow;
  for (let step = 0; step < maxSteps && state.respawnAt === null; step += 1) {
    state = advanceRadar(state, map, ours, theirs, economy, tactic, swapSides, stepMs, rng, powerContext, now);
    now += stepMs;
  }
  return state;
};
