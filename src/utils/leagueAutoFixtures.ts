/**
 * Server-side league fixture planner for the automatic :40 human replay job.
 *
 * Pure: no React, DOM, storage or browser APIs. The Edge Function bundles this
 * file into `supabase/functions/_shared/leagueAutoFixtures.js`. It mirrors the
 * canonical client schedule (`buildSchedule` + the rounds 16–24 ranked bracket
 * of `src/utils/leagueTable.ts`) from plain database rows so the automatic
 * replay uses exactly the same home/away pairs every client expects.
 */
import { leagueFixtureScores, storedFixtureScore, type FixtureScores } from './leagueTable';

export const AUTO_SLOTS_PER_DAY = 24;
export const AUTO_TWO_STAGE_START_DAY_KEY = '2026-12-17';
export const AUTO_TWO_STAGE_START_SLOT = 15;
const LEAGUE_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 86400000;

export type AutoStandingRow = {
  division: number;
  clubId: string;
  userId: string | null;
  kind: string | null;
  ovr: number;
  /** Club name from `league_standings`; bot sides read their real roster by it. */
  clubName?: string | null;
};

export type AutoFixtureRow = {
  division: number;
  round: number;
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
};

export type AutoPair = {
  division: number;
  round: number;
  homeId: string;
  awayId: string;
};

const clampInt = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, Math.floor(Number(value) || 0)));

/** True when the club is a real manager's team, never an AI seat. */
export const isHumanAutoClub = (row: AutoStandingRow): boolean =>
  Boolean(row.userId) || row.kind === 'human' || row.kind === 'player' || row.clubId.startsWith('online-');

/** Same :30–:40 live window and UTC+8 league day as `leagueTable.ts`. */
export const autoLeagueDayKey = (now = Date.now()): string => {
  const date = new Date(now + LEAGUE_UTC_OFFSET_MS);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
};

/** Completed :30 rounds of the current league day (same rule as the client). */
export const autoLeagueRoundsElapsed = (now = Date.now()): number => {
  const shifted = now + LEAGUE_UTC_OFFSET_MS;
  const dayStart = shifted - (shifted % DAY_MS) - LEAGUE_UTC_OFFSET_MS;
  const minutes = (now - dayStart) / 60000;
  const completed = clampInt((minutes - 30) / 60 + 1, 0, AUTO_SLOTS_PER_DAY);
  const hour = Math.floor(minutes / 60);
  const offset = minutes - hour * 60;
  const live = hour >= 0 && hour < AUTO_SLOTS_PER_DAY && offset >= 30 && offset < 40;
  return live ? Math.max(0, completed - 1) : completed;
};

export const isTwoStageAutoSlot = (dayKey: string, slot: number): boolean => {
  const value = Math.floor(Number(slot));
  return Boolean(dayKey) && dayKey >= AUTO_TWO_STAGE_START_DAY_KEY && value >= AUTO_TWO_STAGE_START_SLOT && value < AUTO_SLOTS_PER_DAY;
};

/** Round-robin schedule: every round pairs all seats exactly once. */
export function buildAutoSchedule(teamIds: string[]): [string, string][][] {
  const pool = [...teamIds].sort();
  const odd = pool.length % 2 === 1;
  if (odd) pool.push('bye');
  const rounds: [string, string][][] = [];
  for (let round = 0; round < pool.length - 1; round += 1) {
    const pairs: [string, string][] = [];
    for (let index = 0; index < pool.length / 2; index += 1) pairs.push([pool[index], pool[pool.length - 1 - index]]);
    if (odd) {
      const byeIndex = pairs.findIndex((pair) => pair.includes('bye'));
      const userBye = byeIndex >= 0 && pairs[byeIndex].includes('user');
      if (userBye && pairs.length > 1) {
        const otherIndex = pairs.findIndex((_, index) => index !== byeIndex);
        const opponent = pairs[otherIndex][0];
        pairs[byeIndex] = ['user', opponent];
        pairs.splice(otherIndex, 1);
      } else if (byeIndex >= 0) pairs.splice(byeIndex, 1);
    }
    rounds.push(pairs);
    pool.splice(1, 0, pool.pop() as string);
  }
  return rounds;
}

/** Same ranked second-stage pairs as `TWO_STAGE_RANK_PAIRS` in `leagueTable.ts`. */
const TWO_STAGE_RANK_PAIRS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[1, 10], [8, 12], [6, 14], [4, 16], [2, 15], [3, 13], [5, 11], [7, 9]],
  [[1, 9], [11, 7], [13, 5], [15, 3], [16, 2], [14, 4], [12, 6], [10, 8]],
  [[1, 8], [6, 10], [4, 12], [2, 14], [3, 16], [5, 15], [7, 13], [9, 11]],
  [[1, 7], [9, 5], [11, 3], [13, 2], [15, 4], [16, 6], [14, 8], [12, 10]],
  [[1, 6], [4, 8], [2, 10], [3, 12], [5, 14], [7, 16], [9, 15], [11, 13]],
  [[1, 5], [7, 3], [9, 2], [11, 4], [13, 6], [15, 8], [16, 10], [14, 12]],
  [[1, 4], [2, 6], [3, 8], [5, 10], [7, 12], [9, 14], [11, 16], [13, 15]],
  [[1, 3], [5, 2], [7, 4], [9, 6], [11, 8], [13, 10], [15, 12], [16, 14]],
  [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16]],
];

/**
 * Rank the clubs from every recorded fixture before `beforeSlot` (rounds
 * 0..beforeSlot-1, including earlier second-stage rounds) with the league
 * tie-break: points → round difference → wins → OVR → id.
 */
const rankedBeforeSlot = (teams: AutoStandingRow[], fixtures: AutoFixtureRow[], beforeSlot: number): string[] => {
  const table = new Map(teams.map((team) => [team.clubId, {
    id: team.clubId,
    ovr: Math.max(1, Math.min(99, Math.round(Number(team.ovr) || 50))),
    points: 0,
    roundDiff: 0,
    wins: 0,
  }]));
  fixtures
    .filter((fixture) => fixture.round >= 0 && fixture.round < beforeSlot)
    .slice()
    .sort((a, b) => a.round - b.round)
    .forEach((fixture) => {
      if (fixture.homeId === 'bye' || fixture.awayId === 'bye') return;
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
  return [...table.values()]
    .sort((a, b) => b.points - a.points
      || b.roundDiff - a.roundDiff
      || b.wins - a.wins
      || b.ovr - a.ovr
      || a.id.localeCompare(b.id))
    .map((team) => team.id);
};

/**
 * Light deterministic AI-vs-AI score: the same OVR-weighted fixture engine the
 * client auto-sim uses (`radar-series-v4`). It stores no radar replay row.
 */
export function autoFixtureScore(opts: {
  season: number;
  dayKey: string;
  division: number;
  round: number;
  homeId: string;
  awayId: string;
  homeOvr: number;
  awayOvr: number;
}): FixtureScores {
  return storedFixtureScore(leagueFixtureScores({
    season: opts.season,
    dayKey: opts.dayKey,
    division: opts.division,
    round: opts.round,
    homeId: opts.homeId,
    awayId: opts.awayId,
    homeStrength: opts.homeOvr,
    awayStrength: opts.awayOvr,
  }));
}

/**
 * The eight canonical fixtures of one division round.
 *
 * Rounds 0–14 use the unchanged round-robin schedule. Rounds 15–23 on/after
 * 2026-12-17 use the ranked two-stage bracket over every recorded fixture
 * before the slot (rounds 0..slot-1) from `league_rounds`.
 */
export function planAutoRoundFixtures(opts: {
  teams: AutoStandingRow[];
  fixtures: AutoFixtureRow[];
  dayKey: string;
  division: number;
  round: number;
}): AutoPair[] {
  const division = Math.max(0, Math.min(14, Math.floor(Number(opts.division) || 0)));
  const slot = clampInt(opts.round, 0, AUTO_SLOTS_PER_DAY - 1);
  const byId = new Map(opts.teams.map((team) => [team.clubId, team]));
  let pairs: [string, string][];
  let fallbackOrder: string[];
  if (isTwoStageAutoSlot(opts.dayKey, slot)) {
    const ranked = rankedBeforeSlot(opts.teams, opts.fixtures, slot);
    const pattern = TWO_STAGE_RANK_PAIRS[slot - AUTO_TWO_STAGE_START_SLOT] ?? [];
    pairs = pattern.flatMap(([homeRank, awayRank]) => {
      const homeId = ranked[homeRank - 1];
      const awayId = ranked[awayRank - 1];
      return homeId && awayId ? [[homeId, awayId] as [string, string]] : [];
    });
    fallbackOrder = ranked;
  } else {
    const schedule = buildAutoSchedule(opts.teams.map((team) => team.clubId));
    pairs = schedule[slot % Math.max(1, schedule.length)] ?? [];
    fallbackOrder = [...byId.keys()].sort();
  }
  // A club that already has a row in this round keeps it and is never paired
  // again. Only the clubs still missing a fixture are paired; any clubs left
  // over (a partial round recorded from an earlier ranking) are paired in rank
  // order so the round is complete and every club plays once.
  const used = new Set<string>();
  opts.fixtures.forEach((fixture) => {
    if (fixture.division !== division || fixture.round !== slot) return;
    if (fixture.homeId) used.add(fixture.homeId);
    if (fixture.awayId) used.add(fixture.awayId);
  });
  const planned: AutoPair[] = [];
  const paired = new Set<string>();
  const addPair = (homeId: string, awayId: string): void => {
    if (!homeId || !awayId || homeId === awayId) return;
    if (homeId === 'bye' || awayId === 'bye') return;
    if (!byId.has(homeId) || !byId.has(awayId)) return;
    if (used.has(homeId) || used.has(awayId)) return;
    if (paired.has(homeId) || paired.has(awayId)) return;
    paired.add(homeId);
    paired.add(awayId);
    planned.push({ division, round: slot, homeId, awayId });
  };
  pairs.forEach(([homeId, awayId]) => addPair(homeId, awayId));
  const remaining = fallbackOrder.filter((id) => !used.has(id) && !paired.has(id) && byId.has(id));
  for (let index = 0; index + 1 < remaining.length; index += 2) {
    addPair(remaining[index], remaining[index + 1]);
  }
  return planned;
}
