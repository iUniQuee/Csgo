import { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { isSoundMuted, setSoundMuted, subscribeSoundMuted } from '../utils/sound';
import { mulberry32, type Rng } from '../matchEngine';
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
  type Dust2Point,
} from '../data/dust2Nav';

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

export type RadarMapId = 'Mirage' | 'Inferno' | 'Ancient' | 'Dust2' | 'Nuke' | 'Anubis' | 'Train';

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
const rect = (x: number, y: number, width: number, height: number): string => `M${x} ${y}H${x + width}V${y + height}H${x}Z`;
const poly = (...points: Array<[number, number]>): string => `M${points.map(([x, y]) => `${x} ${y}`).join('L')}Z`;
const zone = (d: string, kind: ZoneKind = 'room'): Zone => ({ d, kind });

const dust2Route = (points: Dust2Point[]): Point[] => points.map(([x, y]) => p(x, y));

/**
 * Join the Dust 2 lane polylines into one undirected waypoint graph. Shared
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

const DUST2_T_LONG_ROUTE = dust2Route(DUST2_T_LONG);
const DUST2_T_MID_ROUTE = dust2Route(DUST2_T_MID);
const DUST2_T_TUNNELS_ROUTE = dust2Route(DUST2_T_TUNNELS);
const DUST2_CT_A_ROUTE = dust2Route(DUST2_CT_A);
const DUST2_CT_B_ROUTE = dust2Route(DUST2_CT_B);
const DUST2_CT_MID_ROUTE = dust2Route(DUST2_CT_MID);
const DUST2_NAV = buildNavGraph(
  DUST2_T_LONG_ROUTE,
  DUST2_T_MID_ROUTE,
  DUST2_T_TUNNELS_ROUTE,
  DUST2_CT_A_ROUTE,
  DUST2_CT_B_ROUTE,
  DUST2_CT_MID_ROUTE,
);

const MAPS: Record<RadarMapId, RadarMap> = {
  Mirage: {
    name: 'Mirage',
    areas: [
      zone(rect(38, 3, 24, 11), 'spawn'),
      zone(rect(40, 14, 20, 18)),
      zone(rect(68, 12, 26, 22), 'site'),
      zone(rect(6, 14, 24, 20), 'site'),
      zone(rect(45, 32, 10, 54), 'corridor'),
      zone(rect(38, 88, 24, 10), 'spawn'),
      zone(poly([58, 44], [68, 34], [82, 40], [82, 62], [60, 62])),
      zone(rect(84, 36, 12, 28)),
      zone(rect(30, 38, 14, 26), 'corridor'),
      zone(rect(18, 34, 12, 14), 'corridor'),
      zone(rect(30, 64, 15, 10), 'corridor'),
      zone(rect(62, 14, 8, 14), 'corridor'),
    ],
    walls: ['M68 34H62', 'M82 40H84', 'M68 12V34', 'M30 14V22', 'M6 34H18', 'M45 32H40', 'M55 32H62', 'M55 58H60', 'M30 64H45', 'M68 62H82'],
    labels: [
      { x: 50, y: 58, text: 'MID', tone: 'muted', rotate: -90 },
      { x: 81, y: 18, text: 'A SITE', tone: 'site' },
      { x: 18, y: 19, text: 'B SITE', tone: 'site' },
      { x: 50, y: 8, text: 'CT SPAWN', tone: 'spawn' },
      { x: 50, y: 94, text: 'T SPAWN', tone: 'spawn' },
      { x: 90, y: 50, text: 'PALACE', tone: 'muted', rotate: -90 },
      { x: 37, y: 51, text: 'APPS', tone: 'muted' },
      { x: 71, y: 56, text: 'RAMP', tone: 'muted' },
    ],
    spawns: { ct: p(50, 9), t: p(50, 93) },
    sites: { A: p(81, 25), B: p(18, 26) },
    ctRoutes: {
      A: [p(50, 9), p(60, 18), p(70, 26), p(78, 29)],
      B: [p(50, 9), p(38, 18), p(26, 24), p(20, 30)],
      mid: [p(50, 9), p(50, 22), p(50, 40)],
    },
    tRoutes: {
      A: [p(50, 93), p(50, 76), p(53, 60), p(62, 48), p(72, 34), p(80, 28)],
      B: [p(50, 93), p(40, 80), p(34, 62), p(28, 46), p(18, 34), p(18, 27)],
      mid: [p(50, 93), p(50, 64), p(50, 42), p(58, 34), p(74, 27)],
    },
    holdAngles: { A: 140, B: 40, mid: 90 },
  },
  Inferno: {
    name: 'Inferno',
    areas: [
      zone(rect(38, 3, 24, 11), 'spawn'),
      zone(rect(64, 10, 30, 24), 'site'),
      zone(rect(4, 64, 26, 24), 'site'),
      zone(rect(36, 86, 22, 11), 'spawn'),
      zone(rect(42, 36, 16, 50), 'corridor'),
      zone(poly([8, 32], [24, 32], [30, 64], [18, 70], [8, 62]), 'corridor'),
      zone(rect(58, 36, 18, 18)),
      zone(rect(58, 54, 14, 20), 'corridor'),
      zone(rect(56, 28, 14, 10), 'corridor'),
      zone(rect(38, 20, 24, 12), 'corridor'),
      zone(rect(4, 44, 12, 14)),
      zone(rect(28, 72, 16, 14)),
      zone(rect(30, 76, 12, 14), 'corridor'),
    ],
    walls: ['M64 28H56', 'M72 28V10', 'M64 34H58', 'M42 36H38', 'M42 54H38', 'M58 64H56', 'M30 64H42', 'M30 40H24', 'M18 44V64', 'M12 64V72', 'M28 86H8'],
    labels: [
      { x: 79, y: 16, text: 'A SITE', tone: 'site' },
      { x: 17, y: 70, text: 'B SITE', tone: 'site' },
      { x: 50, y: 58, text: 'MID', tone: 'muted', rotate: -90 },
      { x: 17, y: 46, text: 'BANANA', tone: 'muted', rotate: -70 },
      { x: 50, y: 8, text: 'CT SPAWN', tone: 'spawn' },
      { x: 47, y: 91, text: 'T SPAWN', tone: 'spawn' },
      { x: 67, y: 45, text: 'APPS', tone: 'muted' },
      { x: 63, y: 32, text: 'ARCH', tone: 'muted' },
      { x: 10, y: 51, text: 'PIT', tone: 'muted' },
      { x: 36, y: 79, text: 'LIBRARY', tone: 'muted' },
    ],
    spawns: { ct: p(50, 9), t: p(47, 90) },
    sites: { A: p(78, 24), B: p(16, 76) },
    ctRoutes: {
      A: [p(50, 9), p(62, 18), p(72, 22), p(76, 29)],
      B: [p(50, 9), p(36, 30), p(24, 48), p(18, 68)],
      mid: [p(50, 9), p(50, 30), p(48, 44)],
    },
    tRoutes: {
      A: [p(44, 95), p(46, 78), p(54, 62), p(64, 46), p(72, 32), p(76, 24)],
      B: [p(44, 95), p(30, 88), p(24, 76), p(16, 68), p(14, 76)],
      mid: [p(44, 95), p(48, 72), p(50, 52), p(60, 40), p(70, 30), p(76, 24)],
    },
    holdAngles: { A: 155, B: 25, mid: 90 },
  },
  Ancient: {
    name: 'Ancient',
    areas: [
      zone(rect(38, 3, 24, 10), 'spawn'),
      zone(rect(66, 14, 28, 22), 'site'),
      zone(rect(6, 16, 26, 22), 'site'),
      zone(rect(38, 86, 24, 11), 'spawn'),
      zone(rect(44, 32, 12, 54), 'corridor'),
      zone(rect(62, 40, 16, 14)),
      zone(rect(20, 42, 18, 16)),
      zone(poly([58, 34], [68, 24], [84, 36], [84, 54], [66, 58])),
      zone(poly([6, 38], [22, 38], [30, 54], [18, 64], [6, 56])),
      zone(rect(40, 70, 20, 16), 'corridor'),
      zone(rect(38, 14, 10, 16), 'corridor'),
      zone(rect(52, 14, 10, 16), 'corridor'),
      zone(rect(30, 68, 14, 14), 'corridor'),
      zone(rect(72, 40, 14, 18)),
    ],
    walls: ['M66 24H58', 'M66 36H62', 'M78 36V40', 'M30 38V42', 'M20 58V64', 'M18 64V70', 'M38 30H30', 'M50 30H56', 'M40 70H30', 'M56 58V70'],
    labels: [
      { x: 80, y: 18, text: 'A SITE', tone: 'site' },
      { x: 18, y: 20, text: 'B SITE', tone: 'site' },
      { x: 50, y: 58, text: 'MID', tone: 'muted', rotate: -90 },
      { x: 70, y: 47, text: 'DONUT', tone: 'muted' },
      { x: 29, y: 50, text: 'CAVE', tone: 'muted' },
      { x: 50, y: 8, text: 'CT SPAWN', tone: 'spawn' },
      { x: 50, y: 93, text: 'T SPAWN', tone: 'spawn' },
      { x: 37, y: 75, text: 'RAMP', tone: 'muted' },
      { x: 79, y: 50, text: 'TEMPLE', tone: 'muted' },
    ],
    spawns: { ct: p(50, 9), t: p(50, 93) },
    sites: { A: p(80, 26), B: p(18, 28) },
    ctRoutes: {
      A: [p(50, 9), p(62, 18), p(72, 24), p(78, 30)],
      B: [p(50, 9), p(38, 18), p(26, 24), p(18, 32)],
      mid: [p(50, 9), p(50, 30), p(50, 44)],
    },
    tRoutes: {
      A: [p(50, 94), p(56, 78), p(64, 60), p(72, 46), p(78, 32)],
      B: [p(50, 94), p(42, 78), p(34, 58), p(22, 44), p(18, 30)],
      mid: [p(50, 94), p(50, 66), p(50, 44), p(62, 34), p(76, 27)],
    },
    holdAngles: { A: 160, B: 20, mid: 90 },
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
  Nuke: {
    name: 'Nuke',
    areas: [
      zone(rect(40, 3, 20, 10), 'spawn'),
      zone(rect(66, 16, 28, 24), 'site'),
      zone(rect(8, 54, 26, 24), 'site'),
      zone(rect(38, 86, 24, 11), 'spawn'),
      zone(rect(72, 40, 22, 44), 'corridor'),
      zone(rect(56, 58, 16, 20), 'corridor'),
      zone(rect(62, 30, 10, 10)),
      zone(rect(26, 24, 22, 14)),
      zone(rect(42, 44, 14, 10), 'corridor'),
      zone(rect(38, 34, 12, 48), 'corridor'),
      zone(rect(56, 14, 14, 18), 'corridor'),
      zone(rect(18, 44, 18, 14), 'corridor'),
      zone(rect(4, 36, 14, 14)),
    ],
    walls: ['M66 28H56', 'M72 40H66', 'M56 58H50', 'M72 58H56', 'M56 78H50', 'M42 54H38', 'M42 44H38', 'M38 34H26', 'M48 34V14', 'M36 44H18', 'M18 54H4'],
    labels: [
      { x: 80, y: 20, text: 'A SITE · UPPER', tone: 'site' },
      { x: 21, y: 60, text: 'B SITE · LOWER', tone: 'site' },
      { x: 83, y: 64, text: 'OUTSIDE', tone: 'muted', rotate: -90 },
      { x: 64, y: 66, text: 'RAMP', tone: 'muted' },
      { x: 67, y: 35, text: 'HUT', tone: 'muted' },
      { x: 37, y: 31, text: 'GARAGE', tone: 'muted' },
      { x: 49, y: 49, text: 'VENTS', tone: 'muted' },
      { x: 50, y: 70, text: 'LOWER MID', tone: 'muted', rotate: -90 },
      { x: 50, y: 8, text: 'CT SPAWN', tone: 'spawn' },
      { x: 50, y: 91, text: 'T SPAWN', tone: 'spawn' },
    ],
    spawns: { ct: p(50, 9), t: p(50, 91) },
    sites: { A: p(80, 28), B: p(21, 66) },
    ctRoutes: {
      A: [p(50, 9), p(62, 18), p(72, 24), p(78, 32)],
      B: [p(50, 9), p(40, 26), p(30, 44), p(22, 62)],
      mid: [p(50, 9), p(50, 30), p(50, 44)],
    },
    tRoutes: {
      A: [p(50, 94), p(72, 88), p(86, 76), p(88, 58), p(78, 44), p(78, 34)],
      B: [p(50, 94), p(44, 82), p(36, 74), p(28, 70), p(24, 62)],
      mid: [p(50, 94), p(58, 74), p(64, 58), p(72, 44), p(78, 36)],
    },
    holdAngles: { A: 160, B: 20, mid: 90 },
  },
  Anubis: {
    name: 'Anubis',
    areas: [
      zone(rect(38, 3, 24, 10), 'spawn'),
      zone(rect(68, 10, 28, 24), 'site'),
      zone(rect(4, 50, 26, 24), 'site'),
      zone(rect(38, 86, 24, 11), 'spawn'),
      // The canal cuts through mid and separates the two site approaches.
      zone(rect(45, 28, 10, 50), 'corridor'),
      zone(rect(56, 22, 12, 18), 'corridor'),
      zone(rect(72, 36, 14, 14)),
      zone(rect(26, 60, 14, 18), 'corridor'),
      zone(rect(30, 44, 16, 14), 'corridor'),
      zone(rect(54, 48, 14, 12), 'corridor'),
      zone(rect(60, 10, 8, 12), 'corridor'),
      zone(rect(20, 74, 14, 10), 'corridor'),
      zone(rect(70, 62, 16, 14)),
    ],
    walls: ['M68 24H60', 'M68 38H72', 'M60 22V34', 'M56 40H45', 'M55 48H54', 'M54 60H45', 'M30 44H28', 'M30 58H26', 'M40 60V74', 'M34 74H20', 'M70 62H60', 'M78 50V62'],
    labels: [
      { x: 82, y: 18, text: 'A SITE', tone: 'site' },
      { x: 17, y: 58, text: 'B SITE', tone: 'site' },
      { x: 50, y: 56, text: 'MID', tone: 'muted', rotate: -90 },
      { x: 51, y: 38, text: 'ANUBIS CANAL', tone: 'muted', rotate: -90 },
      { x: 79, y: 43, text: 'PALACE', tone: 'muted' },
      { x: 61, y: 54, text: 'BRIDGE', tone: 'muted' },
      { x: 33, y: 66, text: 'B MAIN', tone: 'muted' },
      { x: 78, y: 69, text: 'TEMPLE', tone: 'muted' },
      { x: 50, y: 8, text: 'CT SPAWN', tone: 'spawn' },
      { x: 50, y: 92, text: 'T SPAWN', tone: 'spawn' },
    ],
    spawns: { ct: p(50, 8), t: p(50, 92) },
    sites: { A: p(82, 22), B: p(17, 62) },
    ctRoutes: {
      A: [p(50, 8), p(62, 16), p(74, 22), p(80, 28)],
      B: [p(50, 8), p(38, 20), p(28, 40), p(22, 54), p(17, 60)],
      mid: [p(50, 8), p(50, 30), p(50, 46)],
    },
    tRoutes: {
      A: [p(50, 94), p(60, 78), p(68, 58), p(76, 42), p(82, 28)],
      B: [p(50, 94), p(38, 82), p(28, 76), p(22, 66), p(17, 58)],
      mid: [p(50, 94), p(50, 68), p(50, 48), p(60, 36), p(74, 24)],
    },
    holdAngles: { A: 160, B: 20, mid: 90 },
  },
  Train: {
    name: 'Train',
    areas: [
      zone(rect(38, 3, 24, 10), 'spawn'),
      zone(rect(66, 10, 28, 26), 'site'),
      zone(rect(6, 10, 28, 24), 'site'),
      zone(rect(38, 86, 24, 11), 'spawn'),
      zone(rect(40, 32, 20, 46), 'corridor'),
      zone(rect(22, 40, 14, 20), 'corridor'),
      zone(rect(60, 58, 16, 16), 'corridor'),
      zone(rect(66, 34, 14, 16), 'corridor'),
      zone(rect(28, 64, 22, 12), 'corridor'),
      zone(rect(52, 24, 12, 10), 'corridor'),
      zone(rect(54, 70, 12, 12), 'corridor'),
      zone(rect(18, 24, 14, 12), 'corridor'),
    ],
    walls: ['M66 24H52', 'M66 36H60', 'M80 36V10', 'M52 24H40', 'M40 32H34', 'M60 32V24', 'M56 58H54', 'M76 50V58', 'M60 70H54', 'M50 70V76', 'M28 64H22', 'M32 40V52', 'M40 78H28'],
    labels: [
      { x: 81, y: 18, text: 'A SITE', tone: 'site' },
      { x: 18, y: 18, text: 'B SITE', tone: 'site' },
      { x: 50, y: 48, text: 'MID', tone: 'muted', rotate: -90 },
      { x: 29, y: 50, text: 'IVY', tone: 'muted', rotate: -90 },
      { x: 68, y: 66, text: 'POP DOG', tone: 'muted' },
      { x: 72, y: 42, text: 'CONNECTOR', tone: 'muted' },
      { x: 39, y: 70, text: 'TRAIN WAGONS', tone: 'muted' },
      { x: 58, y: 29, text: 'Z', tone: 'muted' },
      { x: 50, y: 8, text: 'CT SPAWN', tone: 'spawn' },
      { x: 50, y: 92, text: 'T SPAWN', tone: 'spawn' },
    ],
    spawns: { ct: p(50, 8), t: p(50, 92) },
    sites: { A: p(82, 23), B: p(18, 23) },
    ctRoutes: {
      A: [p(50, 8), p(62, 16), p(74, 20), p(80, 28)],
      B: [p(50, 8), p(38, 16), p(26, 20), p(18, 28)],
      mid: [p(50, 8), p(50, 26), p(50, 42)],
    },
    tRoutes: {
      A: [p(50, 94), p(60, 80), p(68, 66), p(72, 48), p(80, 32)],
      B: [p(50, 94), p(38, 82), p(28, 68), p(18, 48), p(18, 30)],
      mid: [p(50, 94), p(50, 76), p(50, 52), p(60, 36), p(74, 24)],
    },
    holdAngles: { A: 160, B: 20, mid: 90 },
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
  utilityThrown: boolean;
};

type Marker = { id: string; x: number; y: number; side: Side; name: string };
type Ring = { id: string; x: number; y: number; at: number; side: Side };
type Weapon = 'AWP' | 'AK-47' | 'M4A1-S' | 'Desert Eagle' | 'USP-S' | 'Glock-18' | 'Knife';
type Tracer = { id: string; from: Point; to: Point; side: Side; type: 'front' | 'flank' | 'angle'; miss?: boolean; at: number; weapon?: Weapon };
type Kill = { id: string; killer: string; victim: string; killerSide: Side; victimSide: Side; weapon: Weapon; at: number };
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
type Fire = { id: string; x: number; y: number; radius: number; at: number; until: number };
type Flash = { id: string; x: number; y: number; at: number; until: number };
type Clutch = { side: Side; name: string; enemies: number } | null;
type C4 = { x: number; y: number; site: 'A' | 'B'; at: number; plantedElapsed: number } | null;
type RadarState = {
  /** The MR12 round this state belongs to, used to reject stale callbacks. */
  round: number;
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
  /** Active defuse attempt: who is on the bomb and when it completes. */
  defuse: { agentId: string; until: number } | null;
  kills: Kill[];
  fakeUsed: boolean;
  clutch: Clutch;
  event: string;
  respawnAt: number | null;
};

const ROUND_MS = 115_000;
const C4_FUSE_MS = 40_000;
const DEFUSE_MS = 1_200;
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

const powerOf = (agent: Agent): number => agent.aim * 0.55 + agent.ovr * 0.3 + agent.rfl * 0.15 + (agent.role === 'AWPer' ? 11 : 0);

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

const laneForRole = (role: string): Lane => role === 'IGL' ? 'mid' : role === 'Entry' || role === 'AWPer' ? 'A' : 'B';

const createAgent = (player: RadarDuelist, side: Side, map: RadarMap, index: number): Agent => {
  const lane = laneForRole(player.role);
  const path = (side === 'ct' ? map.ctRoutes : map.tRoutes)[lane];
  const start = path[0] ?? (side === 'ct' ? map.spawns.ct : map.spawns.t);
  const site = lane === 'B' ? map.sites.B : map.sites.A;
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
    angle: side === 'ct' ? map.holdAngles[lane] : angleTo(start, site),
    baseAngle: side === 'ct' ? map.holdAngles[lane] : angleTo(start, site),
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
    utilityThrown: false,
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
  return {
    round,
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

const canSee = (viewer: Agent, target: Agent, smokes: Smoke[], now: number): boolean => {
  if (!viewer.alive || !target.alive || now < viewer.blindUntil) return false;
  if (distance(viewer, target) > viewer.range) return false;
  if (angleGap(viewer.angle, angleTo(viewer, target)) > viewer.halfAngle) return false;
  return !smokes.some((smoke) => pointSegmentDistance({ x: smoke.x, y: smoke.y }, viewer, target) < smoke.radius);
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
  const smokes = state.smokes.filter((smoke) => now < smoke.until);
  const fires = state.fires.filter((fire) => now < fire.until);
  const flashes = state.flashes.filter((flash) => now < flash.until);
  let c4 = state.c4;
  let postPlant = state.postPlant;
  let defuse = state.defuse;
  let event = state.event;
  let fakeUsed = state.fakeUsed;
  let clutch = state.clutch;
  let respawnAt: number | null = null;

  agents.forEach((agent) => {
    if (!agent.alive) return;

    // Molotovs deny the corner: a holding defender is pushed out and must re-peek.
    if (agent.forcedOutUntil > now) {
      const fire = fires.find((zone) => distance(agent, zone) < zone.radius + 1.6);
      if (fire) {
        if (map.nav) {
          // Fall back along the route the agent already walked: never straight
          // through the wall behind the molotov.
          const retreat = agent.path
            .slice(0, Math.max(1, agent.waypoint))
            .reverse()
            .find((point) => distance(point, fire) > fire.radius + 2);
          agent.path = retreat ? [{ x: agent.x, y: agent.y }, retreat] : [{ x: agent.x, y: agent.y }];
          agent.waypoint = 1;
          agent.holding = false;
          agent.moving = Boolean(retreat);
          if (retreat) agent.angle = angleTo(agent, retreat);
          event = `MOLOTOV denies cover — ${agent.name} falls back along the lane.`;
          return;
        }
        const dx = agent.x - fire.x;
        const dy = agent.y - fire.y;
        const gap = Math.hypot(dx, dy) || 1;
        agent.x += (dx / gap) * 1.05;
        agent.y += (dy / gap) * 1.05;
        agent.angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        agent.holding = false;
        agent.moving = true;
        event = `MOLOTOV denies cover — ${agent.name} is forced out.`;
        return;
      }
      agent.forcedOutUntil = 0;
    }

    if (agent.waypoint < agent.path.length) {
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
      const step = Math.min(gap, agent.speed * (executing ? (tactic === 'Aggressive' ? 1.48 : 1.28) : 1) * tacticSpeed);
      agent.x += (dx / gap) * step;
      agent.y += (dy / gap) * step;
      agent.angle = angleTo(agent, target);
      agent.moving = true;
      if (agent.alertUntil > now && agent.alert) {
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
            other.alertUntil = now + 1800;
          }
        });
      }
      return;
    }

    agent.moving = false;
    if (!agent.holding) {
      agent.holding = true;
      if (agent.side === 't' && !c4) {
        const site = agent.lane === 'B' ? 'B' : 'A';
        const sitePoint = map.sites[site];
        c4 = { x: sitePoint.x, y: sitePoint.y, site, at: now, plantedElapsed: roundElapsed };
        event = `C4 PLANTED at ${site} · 0:40 fuse · defenders rotating to retake.`;
      }
    }
    if (agent.alertUntil > now && agent.alert) {
      agent.angle = turnToward(agent.angle, angleTo(agent, agent.alert), 15);
    } else {
      agent.angle = agent.baseAngle + Math.sin((tick + agent.sweep) * 0.12) * 24;
    }
  });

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
        // Keep the post-plant spread on the final approach so nobody cuts a
        // wall. CTs walk all the way onto the bomb so the defuse can start.
        const end = lane[lane.length - 1];
        const before = lane[lane.length - 2];
        const spread = isT ? Math.min(0.98, 0.86 + slot * 0.03) : 1;
        goal = { x: before.x + (end.x - before.x) * spread, y: before.y + (end.y - before.y) * spread };
        agent.path = [...lane.slice(0, -1), goal];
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
      agent.baseAngle = angleTo(goal, planted);
    });
    event = `C4 DOWN at ${site} · all ${tSlot} Ts collapse onto the site, ${ctSlot} CTs start the retake.`;
  }

  // Support sets up the execute: smoke the site, flash the defenders, molotov the anchor.
  const support = agents.find((agent) => agent.side === 't' && (agent.role === 'Support' || agent.role === 'Lurker') && agent.alive && !agent.utilityThrown);
  if (!c4 && support && support.waypoint >= support.path.length - 2) {
    const site = support.lane === 'B' ? 'B' : 'A';
    const sitePoint = map.sites[site];
    const holdRoute = map.ctRoutes[site];
    const holdPoint = holdRoute[holdRoute.length - 1] ?? sitePoint;
    const approachRoute = map.tRoutes[site];
    const flashPoint = approachRoute[approachRoute.length - 2] ?? sitePoint;
    support.utilityThrown = true;
    smokes.push({ id: `${now}-smoke`, x: sitePoint.x, y: sitePoint.y, radius: 6.4, at: now, until: now + 8000 });
    flashes.push({ id: `${now}-flash`, x: flashPoint.x, y: flashPoint.y, at: now, until: now + 460 });
    fires.push({ id: `${now}-fire`, x: holdPoint.x, y: holdPoint.y, radius: 5.6, at: now, until: now + 6500 });
    agents.filter((agent) => agent.side === 'ct' && agent.alive).forEach((agent) => {
      if (distance(agent, flashPoint) < 24 && angleGap(agent.angle, angleTo(agent, flashPoint)) < 85) {
        agent.blindUntil = now + 2000;
      }
    });
    event = `SUPPORT executes ${site}: smoke + flash + molotov. Entry is clear to push.`;
  }

  // IGL mid-round fake: the call pulls defenders toward the wrong site.
  if (!c4 && !fakeUsed && tick === 16) {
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
        agent.forcedOutUntil = now + 2400;
        agent.holding = false;
      }
    });
  });

  // Regulation time expires only when the bomb was never planted: a live C4
  // always plays out its 40-second fuse, even after every T is eliminated.
  if (!c4 && roundElapsed >= ROUND_MS) {
    event = 'TIME EXPIRED · no plant · Counter-Terrorists take the round.';
    return { round: state.round, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, postPlant, defuse, kills, fakeUsed, clutch, event, respawnAt: now + 1600 };
  }

  // Retake execution: a CT that reaches the bomb starts the fast 1.2s defuse.
  // Post-plant eliminations never end the round early — only the defuse or the
  // C4 fuse does — so surviving CTs can still win a 0vN retake.
  if (c4) {
    const planted = c4;
    const fuseLeft = Math.max(0, C4_FUSE_MS - (roundElapsed - planted.plantedElapsed));
    if (fuseLeft <= 0) {
      event = `C4 DETONATED at ${planted.site} · the Terrorists take the round.`;
      return { round: state.round, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, postPlant, defuse: null, kills, fakeUsed, clutch, event, respawnAt: now + 1600 };
    }
    if (postPlant === planted.site) {
      const defuser = agents.find((agent) => agent.alive && agent.side === 'ct' && distance(agent, planted) < 3.6);
      if (defuser) {
        defuser.holding = true;
        defuser.moving = false;
        defuser.path = [{ x: defuser.x, y: defuser.y }];
        defuser.waypoint = 1;
        if (!defuse || defuse.agentId !== defuser.id) defuse = { agentId: defuser.id, until: now + DEFUSE_MS };
        const left = Math.max(0, defuse.until - now);
        if (left <= 0) {
          event = `C4 DEFUSED! ${defuser.name} completes the retake for the CT side.`;
          return { round: state.round, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, postPlant, defuse: null, kills, fakeUsed, clutch, event, respawnAt: now + 1600 };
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
      const ctSees = canSee(pair.ct, pair.t, smokes, now);
      const tSees = canSee(pair.t, pair.ct, smokes, now);
      if (!ctSees && !tSees) continue;
      if (!ready(pair.ct) && !ready(pair.t)) continue;

      let winner: Agent;
      let loser: Agent;
      let type: Tracer['type'];
      let weapon: Weapon;

      if (ctSees && tSees) {
        const antiEco = tactic === 'Defensive' && economy.theirs === 'Eco' ? 7 : 0;
        const ctRating = (ready(pair.ct) ? powerOf(pair.ct) : 0) + (pair.ct.holding ? 9 : 2) + antiEco;
        const tRating = ready(pair.t) ? powerOf(pair.t) : 0;
        const ctChance = clamp(1 / (1 + Math.pow(10, -(ctRating - tRating) / 22)), 0.12, 0.88);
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
        const flankChance = 0.9 + rng() * 0.05;
        const attackerWins = rng() < flankChance;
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
      kills = [{
        id: `${now}-${loser.id}-feed`,
        killer: winner.name,
        victim: loser.name,
        killerSide: winner.side,
        victimSide: loser.side,
        weapon,
        at: now,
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
        respawnAt = now + 1500;
        return {
          round: state.round,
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

  return { round: state.round, tick, roundElapsed, agents, markers, rings, tracers, smokes, fires, flashes, c4, postPlant, defuse, kills, fakeUsed, clutch, event, respawnAt };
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
    const winnerSide: Side = state.event.includes('DETONATED') ? 't'
      : state.event.includes('DEFUSED') || state.event.includes('TIME EXPIRED') ? 'ct'
        : state.agents.some((agent) => agent.side === 'ct' && agent.alive) ? 'ct' : 't';
    const winnerKills = new Map<string, number>();
    state.kills.forEach((kill) => {
      if (kill.killerSide !== winnerSide) return;
      winnerKills.set(kill.killer, (winnerKills.get(kill.killer) ?? 0) + 1);
    });
    const winnerRoster = winnerSide === ourSide ? padRoster(rosterRef.current.ours) : padRoster(rosterRef.current.theirs);
    const mvp = [...winnerKills.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
      ?? winnerRoster[0]?.name ?? '910';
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
  }, [state.respawnAt, state.round, round, onRoundEnd, swapSides, state.agents, state.event, state.kills]);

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
            {state.agents.filter((agent) => agent.alive && now >= agent.blindUntil).map((agent) => (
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
                {now < agent.blindUntil && (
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
    </div>
  );
}
